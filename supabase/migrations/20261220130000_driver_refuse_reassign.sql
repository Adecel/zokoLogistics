-- =====================================================================
-- Le chauffeur peut refuser une course immédiate ou une réservation ;
-- Zoko choisit tout de suite un autre chauffeur.
--
--  - Refus d'une course immédiate proposée (fenêtre « Nouvelle course ») :
--    déjà en place, elle passe au chauffeur suivant.
--  - Refus d'une course ou réservation attribuée / acceptée, tant qu'il n'est
--    pas en route (driver_release_trip) :
--     * course immédiate : la recherche « à la Uber » repart (un chauffeur à
--       la fois, le plus proche d'abord) ; le client est prévenu qu'on lui
--       cherche un autre chauffeur, puis quand un nouveau accepte ;
--     * réservation (location avec chauffeur) : Zoko attribue directement le
--       prochain chauffeur libre habilité (même véhicule si possible) et le
--       prévient ; personne de libre : elle part dans « À prendre » et
--       l'équipe est alertée.
--  - Un chauffeur qui a refusé une course ne la reçoit plus (driver_refusals).
--  - Une course déjà confirmée (paiement vérifié) peut aussi être
--    réattribuée : la recherche accepte 'pending' et 'confirmed'.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Refus enregistrés
-- ---------------------------------------------------------------------
create table public.driver_refusals (
  reservation_id uuid not null references public.reservations (id) on delete cascade,
  driver_id      uuid not null references public.drivers (profile_id) on delete cascade,
  reason         text,
  refused_at     timestamptz not null default now(),
  primary key (reservation_id, driver_id)
);
comment on table public.driver_refusals is 'Chauffeurs qui ont refusé ou rendu une course : elle ne leur est plus proposée.';

alter table public.driver_refusals enable row level security;
create policy "driver refusals: lecture" on public.driver_refusals
  for select to authenticated using (driver_id = auth.uid() or public.is_staff());
grant select on public.driver_refusals to authenticated;
select public.add_agent_read_only_lock('driver_refusals');


-- ---------------------------------------------------------------------
-- 2. Candidats : sans les chauffeurs qui ont refusé
--    (reprise de 20261220120000_uber_style_dispatch.sql)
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
    where (not span.live or public.driver_is_online(c.position_driver))
      -- un chauffeur qui a refusé cette course ne la reçoit plus
      and not exists (select 1 from public.driver_refusals dr
                      where dr.reservation_id = p_exclude_reservation
                        and dr.driver_id in (c.driver_id, c.position_driver))
  )
  select c.vehicle_id, c.driver_id, c.by_owner, c.proximity_km, c.position_driver,
         row_number() over (order by c.proximity_km asc nulls last, c.fleet_rank, c.last_trip nulls first, random())
  from ranked c
$$;


-- ---------------------------------------------------------------------
-- 3. Recherche : aussi pour une course déjà confirmée
--    (reprises de 20261220120000_uber_style_dispatch.sql)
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
     and (new.status not in ('pending', 'confirmed') or new.vehicle_id is not null or new.driver_id is not null or new.driven_by_owner) then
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
  if v_res.status not in ('pending', 'confirmed') then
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
      and r.status in ('pending', 'confirmed') and r.dispatch_status = 'searching'
    order by o.offered_at desc
    limit 1;
end;
$$;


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

  if v_res.status not in ('pending', 'confirmed') or v_res.dispatch_status is distinct from 'searching' then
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


-- ---------------------------------------------------------------------
-- 4. Refuser / rendre une course (avant de partir) : un autre chauffeur
--    est choisi tout de suite (remplace 20261205150000_driver_space.sql)
-- ---------------------------------------------------------------------
drop function if exists public.driver_release_trip(uuid);
create function public.driver_release_trip(p_reservation_id uuid, p_reason text default null)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_res     public.reservations;
  v_mode    public.drive_mode;
  v_who     text;
  v_me      uuid := auth.uid();
  v_pick    record;
  v_route   text;
begin
  if not public.is_trip_driver(p_reservation_id) then
    raise exception 'Course introuvable';
  end if;
  perform pg_advisory_xact_lock(hashtext('zoko.pick_vehicle_and_driver'));
  select * into v_res from public.reservations where id = p_reservation_id for update;
  if v_res.status not in ('pending', 'confirmed') or v_res.driver_en_route_at is not null then
    raise exception 'Vous êtes déjà en route : appelez Zoko pour vous faire remplacer.';
  end if;
  select drive_mode into v_mode from public.vehicles where id = v_res.vehicle_id;
  if v_res.driven_by_owner and v_mode = 'owner' then
    raise exception 'Ce véhicule est toujours conduit par son propriétaire : appelez Zoko.';
  end if;
  select split_part(full_name, ' ', 1) into v_who from public.profiles where id = v_me;

  -- Il ne recevra plus cette course
  insert into public.driver_refusals (reservation_id, driver_id, reason)
  values (v_res.id, v_me, nullif(trim(p_reason), ''))
  on conflict (reservation_id, driver_id) do update set reason = excluded.reason, refused_at = now();

  perform set_config('zoko.driver_action', 'on', true);

  -- Course immédiate : la recherche « à la Uber » repart
  if v_res.kind = 'ride' then
    update public.reservations
       set driver_id = null,
           vehicle_id = null,
           driven_by_owner = false,
           partner_share_pct = null,
           driver_accepted_at = null,
           driver_auto_assigned = false,
           dispatch_status = 'searching',
           dispatch_started_at = now()
     where id = v_res.id;
    perform set_config('zoko.driver_action', '', true);

    insert into public.notifications (user_id, type, title, body, reservation_id)
    values (v_res.client_id, 'reservation_updated', 'Nous vous cherchons un autre chauffeur',
            'Votre chauffeur ne peut pas assurer la course ' || v_res.reference
            || '. Elle est proposée aux autres chauffeurs proches : vous êtes prévenu dès que l''un d''eux accepte.',
            v_res.id);
    perform public.notify_staff('Chauffeur remplacé · ' || v_res.reference,
                                coalesce(v_who, 'Le chauffeur') || ' a refusé la course ' || v_res.reference
                                || coalesce(' (' || nullif(trim(p_reason), '') || ')', '')
                                || '. Recherche d''un autre chauffeur en cours.',
                                v_res.id);
    perform public.ride_dispatch_step(v_res.id);
    return 'searching';
  end if;

  -- Réservation : le prochain chauffeur libre habilité (même véhicule si possible)
  select c.* into v_pick
  from public.ride_candidates(v_res.model_id, v_res.start_at, v_res.end_at, null, null, v_res.id) c
  where c.driver_id is not null
     or (c.by_owner and c.position_driver is distinct from v_me)
  order by (c.vehicle_id = v_res.vehicle_id) desc, c.rank
  limit 1;

  if found then
    update public.reservations
       set vehicle_id = v_pick.vehicle_id,
           driver_id = v_pick.driver_id,
           driven_by_owner = v_pick.by_owner,
           driver_accepted_at = null,
           partner_share_pct = case
             when exists (select 1 from public.vehicles v where v.id = v_pick.vehicle_id and v.owner_id is not null)
             then coalesce((public.setting(case when v_pick.by_owner then 'partner_share_pct_owner_drives'
                                                else 'partner_share_pct_zoko_drives' end))::integer, 0)
           end
     where id = v_res.id;
    perform set_config('zoko.driver_action', '', true);

    -- Le nouveau chauffeur (ou le partenaire) est prévenu
    if coalesce(v_pick.driver_id, v_pick.position_driver) is not null then
      insert into public.notifications (user_id, type, title, body, reservation_id)
      values (coalesce(v_pick.driver_id, v_pick.position_driver), 'reservation_updated',
              'Nouvelle location · ' || v_res.reference,
              'Zoko vous a attribué ' || v_res.reference || '. Ouvrez votre espace chauffeur pour l''accepter.',
              v_res.id);
    end if;
    insert into public.notifications (user_id, type, title, body, reservation_id)
    values (v_res.client_id, 'reservation_updated', 'Changement de chauffeur',
            'Un autre chauffeur assurera votre réservation ' || v_res.reference || '.', v_res.id);
    perform public.notify_staff('Chauffeur remplacé · ' || v_res.reference,
                                coalesce(v_who, 'Le chauffeur') || ' a rendu ' || v_res.reference
                                || coalesce(' (' || nullif(trim(p_reason), '') || ')', '')
                                || '. Zoko a attribué un autre chauffeur.',
                                v_res.id);
    return 'reassigned';
  end if;

  -- Personne de libre : « À prendre » et l'équipe s'en charge
  update public.reservations
     set driver_id = case when v_res.driven_by_owner then driver_id end,
         driven_by_owner = false,
         driver_accepted_at = null
   where id = v_res.id;
  perform set_config('zoko.driver_action', '', true);
  perform public.notify_staff('Chauffeur à remplacer · ' || v_res.reference,
                              coalesce(v_who, 'Le chauffeur') || ' ne peut pas assurer ' || v_res.reference
                              || coalesce(' (' || nullif(trim(p_reason), '') || ')', '')
                              || '. Aucun autre chauffeur libre : elle est dans « À prendre », attribuez-la si besoin.',
                              v_res.id);
  return 'open';
exception
  when exclusion_violation then
    raise exception 'Réattribution impossible pour le moment : réessayez ou appelez Zoko.';
end;
$$;

revoke execute on function public.driver_release_trip(uuid, text) from public, anon;
grant execute on function public.driver_release_trip(uuid, text) to authenticated;


-- ---------------------------------------------------------------------
-- 5. « À prendre » : pas une course que j'ai refusée
--    (reprise de 20261220120000_uber_style_dispatch.sql)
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
      and not exists (select 1 from public.driver_refusals dr
                      where dr.reservation_id = r.id and dr.driver_id = auth.uid())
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

