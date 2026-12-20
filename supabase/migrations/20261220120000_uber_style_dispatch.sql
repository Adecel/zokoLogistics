-- =====================================================================
-- Courses immédiates « à la Uber »
--
--  1. Le client commande : la course est créée « en recherche »
--     (reservations.dispatch_status = 'searching'), sans véhicule ni chauffeur.
--     Il n'est pas notifié : son écran affiche « Recherche d'un chauffeur… ».
--  2. Zoko propose la course à UN chauffeur à la fois, le plus proche
--     d'abord (ride_offers), pendant ride_offer_seconds (20 s par défaut).
--     Seuls les chauffeurs « en ligne » reçoivent des courses : application
--     chauffeur ouverte (signal toutes les quelques secondes) et interrupteur
--     « En ligne » activé.
--  3. Le chauffeur accepte : le véhicule et le chauffeur sont attribués, la
--     course passe 'assigned' et le client est notifié (« Chauffeur trouvé »).
--     Il refuse ou laisse passer le délai : le chauffeur suivant la reçoit.
--  4. Personne n'accepte en ride_search_minutes (3 par défaut) : la course
--     est annulée (« Aucun chauffeur disponible ») et le client est prévenu.
--
--  La recherche avance quand le client ou un chauffeur interroge le serveur
--  (toutes les quelques secondes), et par pg_cron en secours.
--  Les courses en recherche ne sont plus dans « À prendre » (diffusion à
--  tous) : chaque proposition est réservée à un chauffeur.
--  Les courses créées par l'équipe gardent l'attribution automatique.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Réglages
-- ---------------------------------------------------------------------
insert into public.app_settings (key, value, description, is_public) values
  ('ride_offer_seconds', '20'::jsonb,
   'Course immédiate : secondes laissées à un chauffeur pour accepter avant de proposer la course au suivant', true),
  ('ride_search_minutes', '3'::jsonb,
   'Course immédiate : durée maximale de recherche d''un chauffeur avant d''annuler (« aucun chauffeur disponible »)', true)
on conflict (key) do nothing;


-- ---------------------------------------------------------------------
-- 2. Chauffeur en ligne
-- ---------------------------------------------------------------------
alter table public.drivers
  add column accepting_rides boolean not null default true,
  add column online_at timestamptz;

comment on column public.drivers.accepting_rides is 'Interrupteur « En ligne » de l''application chauffeur.';
comment on column public.drivers.online_at is 'Dernier signal de l''application chauffeur ouverte.';

create or replace function public.driver_is_online(p_driver_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select d.accepting_rides and d.online_at > now() - interval '45 seconds'
                   from public.drivers d where d.profile_id = p_driver_id), false)
$$;
revoke execute on function public.driver_is_online(uuid) from public, anon, authenticated;

create or replace function public.driver_set_online(p_online boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.drivers set accepting_rides = p_online, online_at = case when p_online then now() end
  where profile_id = auth.uid();
  if not found then
    raise exception 'Réservé aux chauffeurs';
  end if;
  -- Hors ligne : ses propositions en cours passent au chauffeur suivant
  if not p_online then
    update public.ride_offers set status = 'declined', responded_at = now()
    where driver_id = auth.uid() and status = 'offered';
  end if;
end;
$$;
-- (droits plus bas, après la création de ride_offers)

-- Ce que l'application chauffeur affiche (ajout de accepting_rides)
drop function if exists public.my_driver_position();
create function public.my_driver_position()
returns table (
  reports_enabled boolean,
  report_minutes integer,
  gps_at timestamptz,
  landmark_at timestamptz,
  zone_name text,
  place_name text,
  accepting_rides boolean
)
language sql stable security definer set search_path = ''
as $$
  select
    coalesce((public.setting('driver_position_reports_enabled'))::boolean, true),
    coalesce((public.setting('driver_position_report_minutes'))::integer, 10),
    d.gps_at,
    d.landmark_at,
    z.name,
    pl.name,
    d.accepting_rides
  from public.drivers d
  left join public.ride_zones z on z.id = d.landmark_zone_id
  left join public.ride_places pl on pl.id = d.landmark_place_id
  where d.profile_id = auth.uid()
$$;
revoke execute on function public.my_driver_position() from public, anon;
grant execute on function public.my_driver_position() to authenticated;


-- ---------------------------------------------------------------------
-- 3. État de la recherche et propositions
-- ---------------------------------------------------------------------
alter table public.reservations
  add column dispatch_status text check (dispatch_status in ('searching', 'assigned', 'no_driver', 'stopped')),
  add column dispatch_started_at timestamptz;

comment on column public.reservations.dispatch_status is
  'Course immédiate commandée par le client : searching (proposée aux chauffeurs un par un), assigned (un chauffeur a accepté), no_driver (personne), stopped (annulée ou attribuée par l''équipe).';

create index reservations_dispatch_searching on public.reservations (id) where dispatch_status = 'searching';

create type public.ride_offer_status as enum ('offered', 'accepted', 'declined', 'expired', 'cancelled');

create table public.ride_offers (
  id              uuid primary key default gen_random_uuid(),
  reservation_id  uuid not null references public.reservations (id) on delete cascade,
  driver_id       uuid not null references public.drivers (profile_id) on delete cascade,  -- téléphone qui reçoit
  vehicle_id      uuid not null references public.vehicles (id) on delete cascade,
  by_owner        boolean not null default false,  -- le partenaire conduit son véhicule
  proximity_km    double precision,
  status          public.ride_offer_status not null default 'offered',
  offered_at      timestamptz not null default now(),
  expires_at      timestamptz not null,
  responded_at    timestamptz,
  unique (reservation_id, driver_id)
);
comment on table public.ride_offers is 'Course immédiate proposée à un chauffeur (un à la fois, le plus proche d''abord).';
create index on public.ride_offers (driver_id, status);
create index on public.ride_offers (reservation_id, status);

alter table public.ride_offers enable row level security;
create policy "ride offers: lecture" on public.ride_offers
  for select to authenticated using (driver_id = auth.uid() or public.is_staff());
grant select on public.ride_offers to authenticated;
-- Écritures : uniquement par les fonctions ci-dessous
select public.add_agent_read_only_lock('ride_offers');

revoke execute on function public.driver_set_online(boolean) from public, anon;
grant execute on function public.driver_set_online(boolean) to authenticated;


-- ---------------------------------------------------------------------
-- 4. Tous les véhicules + chauffeurs possibles, classés
--    (corps repris de pick_vehicle_and_driver, 20261216160000) ;
--    course immédiate avec point de départ : chauffeurs en ligne seulement.
-- ---------------------------------------------------------------------
create or replace function public.ride_candidates(
  p_model_id uuid,
  p_start timestamptz,
  p_end timestamptz,
  p_city text default null,
  p_driver_id uuid default null,
  p_exclude_reservation uuid default null,
  p_pickup_lat double precision default null,
  p_pickup_lng double precision default null,
  p_pickup_zone uuid default null
)
returns table (vehicle_id uuid, driver_id uuid, by_owner boolean, proximity_km double precision, position_driver uuid, rank bigint)
language sql stable security definer set search_path = ''
as $$
  with span as (
    select tstzrange(p_start, p_end) as r,
           (p_end at time zone coalesce(public.setting('timezone') #>> '{}', 'Africa/Brazzaville'))::date as end_day,
           p_start <= now() + interval '1 hour' as immediate,
           p_start <= now() + interval '1 hour' and (p_pickup_lat is not null or p_pickup_zone is not null) as live
  ),
  free_vehicles as (
    select v.id, v.owner_id, v.drive_mode
    from public.vehicles v, span
    where v.model_id = p_model_id
      and v.status = 'available'
      and (p_city is null or v.city = p_city)
      and public.vehicle_free_for(v.id, p_start, p_end)
      and not exists (
        select 1 from public.reservations o
        where o.vehicle_id = v.id
          and o.id is distinct from p_exclude_reservation
          and o.status in ('pending', 'confirmed', 'in_progress')
          and tstzrange(o.start_at, o.end_at) && span.r)
  ),
  candidates as (
    -- chauffeur Zoko habilité, libre sur le créneau
    select fv.id as vehicle_id,
           d.profile_id as driver_id,
           false as by_owner,
           case when fv.owner_id is null then 0 else 2 end as fleet_rank,
           (select max(o.created_at) from public.reservations o
            where o.driver_id = d.profile_id and o.status not in ('cancelled', 'rejected')) as last_trip,
           d.profile_id as position_driver
    from free_vehicles fv
    join public.driver_vehicles dv on dv.vehicle_id = fv.id
    join public.drivers d on d.profile_id = dv.driver_id and d.partner_id is null
    join public.profiles p on p.id = d.profile_id
    cross join span
    where fv.drive_mode <> 'owner'
      and d.is_available and p.is_active and p.role = 'driver'
      and (p_driver_id is null or d.profile_id = p_driver_id)
      and (d.license_expires_on is null or d.license_expires_on >= span.end_day)
      and not exists (
        select 1 from public.reservations o
        where o.driver_id = d.profile_id
          and o.id is distinct from p_exclude_reservation
          and o.status in ('pending', 'confirmed', 'in_progress')
          and (tstzrange(o.start_at, o.end_at) && span.r
               -- course immédiate : un chauffeur encore en course n'est pas libre
               or (span.immediate and o.status = 'in_progress')))

    union all

    -- le partenaire conduit son propre véhicule (position : son accès chauffeur)
    select fv.id, null::uuid, true, 1, null::timestamptz,
           (select pd.profile_id from public.drivers pd where pd.partner_id = fv.owner_id)
    from free_vehicles fv
    cross join span
    where p_driver_id is null
      and fv.owner_id is not null
      and fv.drive_mode in ('owner', 'either')
      and not exists (
        select 1 from public.reservations o
        join public.vehicles ov on ov.id = o.vehicle_id
        where ov.owner_id = fv.owner_id
          and o.driven_by_owner
          and o.id is distinct from p_exclude_reservation
          and o.status in ('pending', 'confirmed', 'in_progress')
          and (tstzrange(o.start_at, o.end_at) && span.r
               or (span.immediate and o.status = 'in_progress')))
  ),
  ranked as (
    select c.*,
           case when span.live
                then public.driver_proximity_km(c.position_driver, p_pickup_lat, p_pickup_lng, p_pickup_zone)
           end as proximity_km
    from candidates c cross join span
    where not span.live or public.driver_is_online(c.position_driver)
  )
  select c.vehicle_id, c.driver_id, c.by_owner, c.proximity_km, c.position_driver,
         row_number() over (order by c.proximity_km asc nulls last, c.fleet_rank, c.last_trip nulls first, random())
  from ranked c
$$;

revoke execute on function public.ride_candidates(uuid, timestamptz, timestamptz, text, uuid, uuid, double precision, double precision, uuid)
  from public, anon, authenticated;

-- Le meilleur candidat (même signature et même résultat qu'avant)
create or replace function public.pick_vehicle_and_driver(
  p_model_id uuid,
  p_start timestamptz,
  p_end timestamptz,
  p_city text default null,
  p_driver_id uuid default null,
  p_exclude_reservation uuid default null,
  p_pickup_lat double precision default null,
  p_pickup_lng double precision default null,
  p_pickup_zone uuid default null
)
returns table (vehicle_id uuid, driver_id uuid, by_owner boolean, proximity_km double precision, position_driver uuid)
language sql stable security definer set search_path = ''
as $$
  select c.vehicle_id, c.driver_id, c.by_owner, c.proximity_km, c.position_driver
  from public.ride_candidates(p_model_id, p_start, p_end, p_city, p_driver_id, p_exclude_reservation,
                              p_pickup_lat, p_pickup_lng, p_pickup_zone) c
  order by c.rank
  limit 1
$$;


-- ---------------------------------------------------------------------
-- 5. Commande du client : pas d'attribution, la recherche commence
--    (reprise de 20261216160000 ; seule la branche « course du client » change)
-- ---------------------------------------------------------------------
create or replace function public.reservations_choose_driver()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  -- le client lui-même (pas l'équipe, ni un chauffeur / partenaire qui agit sur la course)
  v_client boolean := auth.uid() is not null
                      and not public.is_staff()
                      and coalesce(current_setting('zoko.partner_decline', true), '') <> 'on'
                      and coalesce(current_setting('zoko.driver_action', true), '') <> 'on';
  v_run    boolean := false;
  v_wanted uuid;
  v_city   text;
  v_pick   record;
begin
  if tg_op = 'INSERT' then
    -- Nouvelle réservation avec chauffeur ou course : rien n'est encore attribué
    v_run := new.status = 'pending' and new.with_driver
             and new.vehicle_id is null and not new.driven_by_owner;
    v_wanted := new.driver_id;
  elsif v_client and new.client_id = auth.uid() and new.status = 'pending' and new.with_driver
        and new.kind <> 'ride'
        and (new.start_at, new.end_at, new.model_id, new.with_driver, new.driver_id)
            is distinct from (old.start_at, old.end_at, old.model_id, old.with_driver, old.driver_id) then
    -- Le client a modifié sa réservation : on attribue à nouveau
    v_run := true;
    v_wanted := case
      when old.driver_auto_assigned and new.driver_id is not distinct from old.driver_id then null
      else new.driver_id
    end;
  end if;

  if v_run then
    -- Deux réservations en même temps ne prennent pas le même chauffeur
    perform pg_advisory_xact_lock(hashtext('zoko.pick_vehicle_and_driver'));
    if new.kind = 'ride' then
      select z.city into v_city from public.ride_zones z where z.id = new.from_zone_id;
    end if;

    select * into v_pick
    from public.pick_vehicle_and_driver(
      new.model_id, new.start_at, new.end_at, v_city, v_wanted, new.id,
      case when new.kind = 'ride' then new.pickup_lat end,
      case when new.kind = 'ride' then new.pickup_lng end,
      case when new.kind = 'ride' then new.from_zone_id end);

    if tg_op = 'INSERT' and new.kind = 'ride' and v_client then
      -- Course du client : au moins un chauffeur en ligne, pas trop loin
      if v_pick.vehicle_id is null then
        raise exception 'Nous n''avons pas de chauffeur disponible près de vous pour le moment. Réessayez dans quelques minutes.';
      end if;
      if v_pick.proximity_km is not null
         and public.pickup_eta_minutes(v_pick.proximity_km)
             > coalesce((public.setting('ride_max_pickup_minutes'))::integer, 15) then
        raise exception 'Nous n''avons pas de véhicule disponible près de vous pour le moment (le plus proche est à environ % min). Réessayez dans quelques minutes.',
          public.pickup_eta_minutes(v_pick.proximity_km);
      end if;
      -- Rien n'est attribué : la course est proposée aux chauffeurs un par un
      new.vehicle_id := null;
      new.driver_id := null;
      new.driven_by_owner := false;
      new.partner_share_pct := null;
      new.driver_auto_assigned := false;
      new.dispatch_status := 'searching';
      new.dispatch_started_at := now();
    elsif v_pick.vehicle_id is not null then
      new.vehicle_id := v_pick.vehicle_id;
      new.driven_by_owner := v_pick.by_owner;
      new.driver_id := v_pick.driver_id;
      new.driver_auto_assigned := v_wanted is null and v_pick.driver_id is not null;
      -- Part du partenaire, comme à une attribution par l'agent
      new.partner_share_pct := case
        when exists (select 1 from public.vehicles v where v.id = new.vehicle_id and v.owner_id is not null)
        then coalesce((public.setting(case when new.driven_by_owner then 'partner_share_pct_owner_drives'
                                           else 'partner_share_pct_zoko_drives' end))::integer, 0)
      end;
    else
      -- Personne de libre : l'agent attribuera (le chauffeur choisi par le client est gardé)
      new.vehicle_id := null;
      new.driven_by_owner := false;
      new.partner_share_pct := null;
      if v_wanted is null then
        new.driver_id := null;
      end if;
      new.driver_auto_assigned := false;
    end if;
  elsif tg_op = 'UPDATE' and new.driver_id is distinct from old.driver_id then
    -- Chauffeur changé par l'agent ou course acceptée : plus une attribution automatique
    new.driver_auto_assigned := false;
  end if;

  if not new.with_driver then
    new.driver_auto_assigned := false;
  end if;

  -- Course en recherche annulée (client) ou attribuée par l'équipe : la recherche s'arrête
  if tg_op = 'UPDATE' and new.dispatch_status = 'searching'
     and (new.status <> 'pending' or new.vehicle_id is not null or new.driver_id is not null or new.driven_by_owner) then
    new.dispatch_status := 'stopped';
  end if;
  if tg_op = 'UPDATE' and old.dispatch_status = 'searching' and new.dispatch_status is distinct from 'searching' then
    update public.ride_offers set status = 'cancelled', responded_at = now()
    where reservation_id = new.id and status = 'offered';
  end if;

  -- Un chauffeur ne conduit que les véhicules sur lesquels il est habilité
  if new.driver_id is not null and new.vehicle_id is not null
     and new.status in ('pending', 'confirmed', 'in_progress')
     and (tg_op = 'INSERT' or (new.driver_id, new.vehicle_id) is distinct from (old.driver_id, old.vehicle_id))
     and not public.can_drive(new.driver_id, new.vehicle_id) then
    raise exception 'Ce chauffeur n''est pas habilité à conduire ce véhicule (Chauffeurs > fiche du chauffeur > Véhicules qu''il peut conduire).';
  end if;

  return new;
end;
$$;


-- ---------------------------------------------------------------------
-- 6. Faire avancer la recherche d'une course
-- ---------------------------------------------------------------------
create or replace function public.ride_dispatch_step(p_reservation_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_res     public.reservations;
  v_city    text;
  v_cand    record;
  v_secs    integer := greatest(5, coalesce((public.setting('ride_offer_seconds'))::integer, 20));
  v_search  integer := greatest(1, coalesce((public.setting('ride_search_minutes'))::integer, 3));
  v_max     integer := coalesce((public.setting('ride_max_pickup_minutes'))::integer, 15);
  v_route   text;
begin
  -- Un seul à la fois par course ; les autres appels passent leur tour
  select * into v_res from public.reservations
  where id = p_reservation_id and dispatch_status = 'searching'
  for update skip locked;
  if v_res.id is null then
    return;
  end if;

  update public.ride_offers set status = 'expired', responded_at = now()
  where reservation_id = v_res.id and status = 'offered' and expires_at <= now();

  -- (annulée ou attribuée par l'équipe : reservations_choose_driver l'a déjà sortie de la recherche)
  if v_res.status <> 'pending' then
    return;
  end if;

  -- Un chauffeur a encore la proposition sous les yeux
  if exists (select 1 from public.ride_offers where reservation_id = v_res.id and status = 'offered') then
    return;
  end if;

  -- Trop long : personne n'a accepté
  if v_res.dispatch_started_at < now() - make_interval(mins => v_search) then
    perform set_config('zoko.driver_action', 'on', true);
    update public.reservations
       set dispatch_status = 'no_driver',
           status = 'cancelled',
           cancellation_reason = 'Aucun chauffeur disponible pour le moment. Réessayez dans quelques minutes.'
     where id = v_res.id;
    perform set_config('zoko.driver_action', '', true);
    return;
  end if;

  -- Le plus proche qui ne l'a pas encore reçue, libre, en ligne, pas trop loin
  select z.city into v_city from public.ride_zones z where z.id = v_res.from_zone_id;
  select c.* into v_cand
  from public.ride_candidates(v_res.model_id, v_res.start_at, v_res.end_at, v_city, null, v_res.id,
                              v_res.pickup_lat, v_res.pickup_lng, v_res.from_zone_id) c
  where c.position_driver is not null
    and (c.proximity_km is null or public.pickup_eta_minutes(c.proximity_km) <= v_max)
    and not exists (select 1 from public.ride_offers o
                    where o.reservation_id = v_res.id and o.driver_id = c.position_driver)
    and not exists (select 1 from public.ride_offers o
                    where o.driver_id = c.position_driver and o.status = 'offered' and o.expires_at > now())
  order by c.rank
  limit 1;

  if not found then
    return;  -- personne pour l'instant : on réessaie au prochain passage
  end if;

  insert into public.ride_offers (reservation_id, driver_id, vehicle_id, by_owner, proximity_km, expires_at)
  values (v_res.id, v_cand.position_driver, v_cand.vehicle_id, v_cand.by_owner, v_cand.proximity_km,
          now() + make_interval(secs => v_secs));

  select f.name || ' → ' || t.name into v_route
  from public.ride_zones f, public.ride_zones t
  where f.id = v_res.from_zone_id and t.id = v_res.to_zone_id;
  insert into public.notifications (user_id, type, title, body, reservation_id)
  values (v_cand.position_driver, 'reservation_updated', 'Nouvelle course · ' || coalesce(v_route, v_res.reference),
          'Prise en charge : ' || v_res.pickup_address || '. Acceptez-la dans votre espace chauffeur.', v_res.id);
end;
$$;
revoke execute on function public.ride_dispatch_step(uuid) from public, anon, authenticated;

create or replace function public.ride_dispatch_tick_all()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  for v_id in select id from public.reservations where dispatch_status = 'searching' loop
    -- Une course en erreur ne bloque pas les autres (ni l'appel du chauffeur)
    begin
      perform public.ride_dispatch_step(v_id);
    exception when others then
      raise warning 'ride_dispatch_step %: %', v_id, sqlerrm;
    end;
  end loop;
end;
$$;
revoke execute on function public.ride_dispatch_tick_all() from public, anon, authenticated;

-- La recherche démarre dès la commande
create or replace function public.reservations_start_dispatch()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.ride_dispatch_step(new.id);
  return null;
end;
$$;

drop trigger if exists reservations_start_dispatch on public.reservations;
create trigger reservations_start_dispatch
  after insert on public.reservations
  for each row when (new.dispatch_status = 'searching')
  execute function public.reservations_start_dispatch();


-- ---------------------------------------------------------------------
-- 7. Client : où en est la recherche ?
-- ---------------------------------------------------------------------
create or replace function public.ride_search_status(p_reservation_id uuid)
returns table (
  dispatch_status text,
  status public.reservation_status,
  drivers_contacted integer,
  started_at timestamptz,
  search_seconds integer,
  cancellation_reason text
)
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.reservations where id = p_reservation_id and client_id = auth.uid()) then
    raise exception 'Course introuvable';
  end if;
  begin
    perform public.ride_dispatch_step(p_reservation_id);
  exception when others then
    raise warning 'ride_dispatch_step %: %', p_reservation_id, sqlerrm;
  end;
  return query
    select r.dispatch_status, r.status,
           (select count(*)::integer from public.ride_offers o where o.reservation_id = r.id),
           r.dispatch_started_at,
           greatest(1, coalesce((public.setting('ride_search_minutes'))::integer, 3)) * 60,
           r.cancellation_reason
    from public.reservations r
    where r.id = p_reservation_id;
end;
$$;
revoke execute on function public.ride_search_status(uuid) from public, anon;
grant execute on function public.ride_search_status(uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 8. Chauffeur : la course qu'on me propose (et signal « en ligne »)
-- ---------------------------------------------------------------------
create or replace function public.driver_ride_offer()
returns table (
  offer_id uuid,
  reservation_id uuid,
  reference text,
  from_zone_name text,
  to_zone_name text,
  pickup_address text,
  dropoff_address text,
  total_price integer,
  model_name text,
  plate_number text,
  proximity_km double precision,
  eta_minutes integer,
  ride_minutes integer,
  expires_at timestamptz,
  seconds_left integer,
  client_first_name text
)
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not exists (select 1 from public.drivers where profile_id = auth.uid()) then
    return;
  end if;

  update public.drivers set online_at = now()
  where profile_id = auth.uid() and accepting_rides
    and (online_at is null or online_at < now() - interval '10 seconds');

  perform public.ride_dispatch_tick_all();

  return query
    select o.id, r.id, r.reference, fz.name, tz.name, r.pickup_address, r.dropoff_address, r.total_price,
           m.brand || ' ' || m.name, v.plate_number,
           o.proximity_km, public.pickup_eta_minutes(o.proximity_km),
           (extract(epoch from (r.end_at - r.start_at)) / 60)::integer,
           o.expires_at,
           greatest(0, ceil(extract(epoch from (o.expires_at - now()))))::integer,
           split_part(c.full_name, ' ', 1)
    from public.ride_offers o
    join public.reservations r on r.id = o.reservation_id
    join public.vehicles v on v.id = o.vehicle_id
    join public.vehicle_models m on m.id = v.model_id
    join public.profiles c on c.id = r.client_id
    left join public.ride_zones fz on fz.id = r.from_zone_id
    left join public.ride_zones tz on tz.id = r.to_zone_id
    where o.driver_id = auth.uid() and o.status = 'offered' and o.expires_at > now()
      and r.status = 'pending' and r.dispatch_status = 'searching'
    order by o.offered_at desc
    limit 1;
end;
$$;
revoke execute on function public.driver_ride_offer() from public, anon;
grant execute on function public.driver_ride_offer() to authenticated;


-- Accepter : la course est à moi, le client est prévenu
create or replace function public.driver_accept_ride_offer(p_offer_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_offer public.ride_offers;
  v_res   public.reservations;
  v_city  text;
  v_who   text;
  v_car   text;
  v_eta   integer;
begin
  select * into v_offer from public.ride_offers where id = p_offer_id and driver_id = auth.uid();
  if v_offer.id is null then
    raise exception 'Course introuvable';
  end if;

  perform pg_advisory_xact_lock(hashtext('zoko.pick_vehicle_and_driver'));
  select * into v_res from public.reservations where id = v_offer.reservation_id for update;

  if v_res.status <> 'pending' or v_res.dispatch_status is distinct from 'searching' then
    raise exception 'Cette course n''est plus disponible : le client l''a annulée.';
  end if;
  if v_offer.status <> 'offered' or v_offer.expires_at <= now() then
    raise exception 'Trop tard : la course a été proposée à un autre chauffeur.';
  end if;

  -- Le véhicule et le chauffeur sont-ils toujours libres ?
  select z.city into v_city from public.ride_zones z where z.id = v_res.from_zone_id;
  if not exists (
    select 1 from public.ride_candidates(v_res.model_id, v_res.start_at, v_res.end_at, v_city, null, v_res.id) c
    where c.vehicle_id = v_offer.vehicle_id
      and c.by_owner = v_offer.by_owner
      and (c.by_owner or c.driver_id = auth.uid())
  ) then
    update public.ride_offers set status = 'expired', responded_at = now() where id = v_offer.id;
    raise exception 'Ce véhicule n''est plus libre : la course passe à un autre chauffeur.';
  end if;

  perform set_config('zoko.driver_action', 'on', true);
  update public.reservations
     set vehicle_id = v_offer.vehicle_id,
         driver_id = case when v_offer.by_owner then null else auth.uid() end,
         driven_by_owner = v_offer.by_owner,
         driver_accepted_at = now(),
         dispatch_status = 'assigned',
         partner_share_pct = case
           when exists (select 1 from public.vehicles v where v.id = v_offer.vehicle_id and v.owner_id is not null)
           then coalesce((public.setting(case when v_offer.by_owner then 'partner_share_pct_owner_drives'
                                              else 'partner_share_pct_zoko_drives' end))::integer, 0)
         end
   where id = v_res.id;
  perform set_config('zoko.driver_action', '', true);

  update public.ride_offers set status = 'accepted', responded_at = now() where id = v_offer.id;
  update public.ride_offers set status = 'cancelled', responded_at = now()
  where reservation_id = v_res.id and id <> v_offer.id and status = 'offered';

  select split_part(full_name, ' ', 1) into v_who from public.profiles where id = auth.uid();
  select m.brand || ' ' || m.name || coalesce(' · ' || v.plate_number, '') into v_car
  from public.vehicles v join public.vehicle_models m on m.id = v.model_id where v.id = v_offer.vehicle_id;
  v_eta := public.pickup_eta_minutes(v_offer.proximity_km);

  insert into public.notifications (user_id, type, title, body, reservation_id)
  values (v_res.client_id, 'reservation_updated', 'Chauffeur trouvé : il arrive',
          coalesce(v_who, 'Votre chauffeur') || ' a accepté votre course ' || v_res.reference
          || coalesce(' (' || v_car || ')', '')
          || case when v_eta is not null then '. Arrivée dans environ ' || v_eta || ' min.' else '.' end,
          v_res.id);
  perform public.notify_staff('Chauffeur trouvé · ' || v_res.reference,
                              coalesce(v_who, 'Un chauffeur') || ' a accepté la course ' || v_res.reference || '.',
                              v_res.id);
  return v_res.id;
exception
  when exclusion_violation then
    raise exception 'Vous avez déjà une course sur ce créneau.';
end;
$$;
revoke execute on function public.driver_accept_ride_offer(uuid) from public, anon;
grant execute on function public.driver_accept_ride_offer(uuid) to authenticated;


-- Refuser : le chauffeur suivant la reçoit tout de suite
create or replace function public.driver_decline_ride_offer(p_offer_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_res uuid;
begin
  update public.ride_offers set status = 'declined', responded_at = now()
  where id = p_offer_id and driver_id = auth.uid() and status = 'offered'
  returning reservation_id into v_res;
  if v_res is not null then
    perform public.ride_dispatch_step(v_res);
  end if;
end;
$$;
revoke execute on function public.driver_decline_ride_offer(uuid) from public, anon;
grant execute on function public.driver_decline_ride_offer(uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 9. Écran client avant commande : un véhicule n'est proposé que si un
--    chauffeur en ligne peut le conduire (has_driver)
-- ---------------------------------------------------------------------
drop function if exists public.ride_auto_offer(uuid, uuid, double precision, double precision);
create function public.ride_auto_offer(
  p_from uuid,
  p_to uuid,
  p_lat double precision default null,
  p_lng double precision default null
)
returns table (
  model_id uuid,
  price integer,
  ride_minutes integer,
  available_count integer,
  drivers_free integer,
  is_estimate boolean,
  distance_km numeric,
  proximity_km double precision,
  eta_minutes integer,
  driver_lat double precision,
  driver_lng double precision,
  driver_place text,
  has_driver boolean
)
language sql stable security definer set search_path = ''
as $$
  select
    q.model_id, q.price, q.ride_minutes, q.available_count, q.drivers_free, q.is_estimate, q.distance_km,
    pk.proximity_km,
    public.pickup_eta_minutes(pk.proximity_km),
    case when d.gps_at > now() - public.driver_position_max_age() then d.gps_lat end,
    case when d.gps_at > now() - public.driver_position_max_age() then d.gps_lng end,
    case when d.landmark_at > now() - public.driver_position_max_age() then coalesce(pl.name, z.name) end,
    pk.vehicle_id is not null
  from public.ride_quote(p_from, p_to) q
  left join lateral public.pick_vehicle_and_driver(
    q.model_id, now(), now() + make_interval(mins => q.ride_minutes),
    (select f.city from public.ride_zones f where f.id = p_from),
    null, null, p_lat, p_lng, p_from) pk on q.available_count > 0
  left join public.drivers d on d.profile_id = pk.position_driver
  left join public.ride_places pl on pl.id = d.landmark_place_id
  left join public.ride_zones z on z.id = d.landmark_zone_id
  order by (pk.vehicle_id is not null) desc, pk.proximity_km asc nulls last, q.price
$$;
revoke execute on function public.ride_auto_offer(uuid, uuid, double precision, double precision) from public, anon;
grant execute on function public.ride_auto_offer(uuid, uuid, double precision, double precision) to authenticated;


-- ---------------------------------------------------------------------
-- 10. « À prendre » : pas les courses en recherche (proposées une par une)
--     (reprise de 20261205220000_auto_assign_driver.sql)
-- ---------------------------------------------------------------------
create or replace function public.trip_open_for_me(p_reservation_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.reservations r
    left join public.vehicles v on v.id = r.vehicle_id
    where r.id = p_reservation_id
      and r.with_driver and r.driver_id is null and not r.driven_by_owner
      and r.status in ('pending', 'confirmed') and r.end_at > now()
      and r.dispatch_status is distinct from 'searching'
      and (
        (public.is_zoko_driver() and (
          -- véhicule déjà choisi : habilité dessus ; sinon : habilité sur ce modèle
          (v.id is not null and v.drive_mode <> 'owner' and public.can_drive(auth.uid(), v.id))
          or (v.id is null and exists (
            select 1 from public.driver_vehicles dv
            join public.vehicles mv on mv.id = dv.vehicle_id
            where dv.driver_id = auth.uid() and mv.model_id = r.model_id))))
        or (v.owner_id is not null and v.owner_id = public.my_partner_driver_id() and v.drive_mode <> 'zoko')
      ))
$$;


-- ---------------------------------------------------------------------
-- 11. Notifications : le client n'est prévenu qu'à l'acceptation
--     (reprise de 20261216130000_agent_read_only.sql ; changent : rien au
--     client quand la recherche commence, texte « aucun chauffeur »)
-- ---------------------------------------------------------------------
create or replace function public.reservations_after_write()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_tz    text := coalesce(public.setting('timezone') #>> '{}', 'Africa/Brazzaville');
  v_ride  boolean := new.kind = 'ride';
  v_title text;
  v_type  public.notification_type;
  v_when  text;
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.reservation_status_history (reservation_id, from_status, to_status, changed_by, note)
    values (
      new.id,
      case when tg_op = 'UPDATE' then old.status end,
      new.status,
      auth.uid(),
      case when new.status in ('cancelled', 'rejected') then new.cancellation_reason end
    );
  end if;

  if v_ride then
    select f.name || ' → ' || t.name into v_when
    from public.ride_zones f, public.ride_zones t
    where f.id = new.from_zone_id and t.id = new.to_zone_id;
    v_when := coalesce(v_when, 'Course') || ' · ' || to_char(new.start_at at time zone v_tz, 'HH24:MI');
  else
    v_when := to_char(new.start_at at time zone v_tz, 'DD/MM/YYYY à HH24:MI') || ' · ' || new.duration_hours || ' h';
  end if;

  -- Nouvelle demande : confirmer au client, prévenir l'équipe
  if tg_op = 'INSERT' then
    -- Course en recherche : le client suit la recherche à l'écran, il sera prévenu quand un chauffeur accepte
    if new.dispatch_status is distinct from 'searching' then
      insert into public.notifications (user_id, type, title, body, reservation_id)
      values (
        new.client_id, 'reservation_created',
        case when v_ride then 'Demande de course envoyée' else 'Demande de réservation envoyée' end,
        new.reference || ' · ' || v_when || case when v_ride
          then '. Zoko vous attribue un véhicule et un chauffeur.'
          else '. Zoko va la vérifier et la confirmer.' end,
        new.id);
    end if;

    insert into public.notifications (user_id, type, title, body, reservation_id)
    select p.id, 'reservation_created',
           case when v_ride then 'Nouvelle course immédiate ' else 'Nouvelle réservation ' end || new.reference,
           case when v_ride then v_when else 'Début le ' || v_when end,
           new.id
    from public.profiles p
    where p.role in ('agent', 'admin') and p.is_active and p.id <> new.client_id;
    return new;
  end if;

  -- Changement de statut : prévenir le client
  if new.status is distinct from old.status then
    v_type := case new.status
      when 'confirmed'   then 'reservation_confirmed'
      when 'rejected'    then 'reservation_rejected'
      when 'cancelled'   then 'reservation_cancelled'
      when 'in_progress' then 'rental_started'
      when 'completed'   then 'rental_ended'
      when 'pending'     then 'reservation_updated'
      else null
    end::public.notification_type;
    v_title := case
      when v_ride and new.dispatch_status = 'no_driver' and new.status = 'cancelled' then 'Aucun chauffeur disponible'
      when v_ride then case new.status
        when 'confirmed'   then 'Course confirmée : votre chauffeur arrive'
        when 'rejected'    then 'Course refusée'
        when 'cancelled'   then 'Course annulée'
        when 'in_progress' then 'Votre course a commencé'
        when 'completed'   then 'Course terminée'
        else null end
      else case new.status
        when 'confirmed'   then 'Réservation confirmée'
        when 'rejected'    then 'Réservation refusée'
        when 'cancelled'   then 'Réservation annulée'
        when 'in_progress' then 'Votre location a commencé'
        when 'completed'   then 'Location terminée'
        when 'pending'     then 'Réservation modifiée, en attente de confirmation'
        else null end
    end;
    if v_type is not null and v_title is not null then
      insert into public.notifications (user_id, type, title, body, reservation_id)
      values (new.client_id, v_type, v_title,
              case when v_ride then 'Course ' else 'Réservation ' end || new.reference || ' · ' || v_when, new.id);

      -- Début / fin, annulations et modifications : prévenir aussi l'équipe
      if new.status in ('in_progress', 'completed', 'cancelled', 'pending') then
        insert into public.notifications (user_id, type, title, body, reservation_id)
        select p.id, v_type, v_title || ' · ' || new.reference, v_when, new.id
        from public.profiles p
        where p.is_active and p.id <> new.client_id
          and (p.role = 'admin' or (p.role = 'agent' and new.status in ('cancelled', 'pending')));
      end if;
    end if;
  end if;

  return new;
end;
$$;


-- ---------------------------------------------------------------------
-- 12. Secours : la recherche avance même si personne n'a l'application ouverte
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.schedule('zoko-ride-dispatch', '15 seconds', 'select public.ride_dispatch_tick_all()');
    exception when others then
      -- pg_cron trop ancien pour les secondes : chaque minute
      perform cron.schedule('zoko-ride-dispatch', '* * * * *', 'select public.ride_dispatch_tick_all()');
    end;
  end if;
end;
$$;
