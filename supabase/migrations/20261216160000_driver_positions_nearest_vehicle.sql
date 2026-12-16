-- =====================================================================
-- Attribution automatique du véhicule le plus proche
--
--  - Le client ne choisit plus de véhicule : Zoko lui propose le véhicule
--    libre le plus proche de sa position (ride_auto_offer) et l'attribue
--    à la commande (pick_vehicle_and_driver, trié par proximité pour les
--    courses immédiates).
--  - Chaque chauffeur signale sa position :
--     * GPS du téléphone, envoyé automatiquement quand l'application chauffeur
--       est ouverte et que la localisation est autorisée ;
--     * lieu de repère (zone → lieu dans une liste), demandé par l'application
--       toutes les N minutes (10 par défaut) quand le gérant active
--       « driver_position_reports_enabled ». Le gérant la désactive quand la
--       géolocalisation fonctionne : le GPS suffit alors, et le client voit la
--       position du véhicule proposé sur la carte.
--  - Proximité : distance GPS (chauffeur ↔ client) si les deux sont connues,
--    sinon distance entre la zone du lieu de repère et la zone de départ
--    (même zone ≈ 1,5 km, sinon distance estimée du trajet entre les zones).
--    Une position trop ancienne n'est pas utilisée.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Réglages du gérant
-- ---------------------------------------------------------------------
insert into public.app_settings (key, value, description, is_public) values
  ('driver_position_reports_enabled', 'true'::jsonb,
   'Demander aux chauffeurs de signaler leur position (lieu de repère) à intervalle régulier. Désactivez quand la géolocalisation des téléphones fonctionne.', true),
  ('driver_position_report_minutes', '10'::jsonb,
   'Intervalle (minutes) entre deux demandes de position aux chauffeurs', true),
  ('ride_max_pickup_minutes', '15'::jsonb,
   'Course immédiate : refusée si le véhicule libre le plus proche est à plus de ce nombre de minutes du client', true)
on conflict (key) do nothing;

-- Minutes pour qu'un véhicule rejoigne le client (25 km/h en ville + 2 min)
create or replace function public.pickup_eta_minutes(p_km double precision)
returns integer
language sql immutable set search_path = ''
as $$
  select (ceil(p_km / 25.0 * 60) + 2)::integer
$$;


-- ---------------------------------------------------------------------
-- 2. Position du chauffeur (dernier GPS et dernier lieu de repère signalé)
-- ---------------------------------------------------------------------
alter table public.drivers
  add column gps_lat           double precision check (gps_lat between -90 and 90),
  add column gps_lng           double precision check (gps_lng between -180 and 180),
  add column gps_at            timestamptz,
  add column landmark_zone_id  uuid references public.ride_zones (id) on delete set null,
  add column landmark_place_id uuid references public.ride_places (id) on delete set null,
  add column landmark_at       timestamptz,
  add constraint drivers_gps_pair check ((gps_lat is null) = (gps_lng is null));

comment on column public.drivers.gps_at is 'Dernière position GPS envoyée par l''application chauffeur.';
comment on column public.drivers.landmark_at is 'Dernier lieu de repère signalé par le chauffeur (zone + lieu).';

-- Âge maximal d'une position utilisée pour l'attribution
create or replace function public.driver_position_max_age()
returns interval
language sql stable security definer set search_path = ''
as $$
  select make_interval(mins => greatest(15, 2 * coalesce((public.setting('driver_position_report_minutes'))::integer, 10)))
$$;

revoke execute on function public.driver_position_max_age() from public, anon;


-- ---------------------------------------------------------------------
-- 3. Le chauffeur signale sa position
--    GPS : p_lat / p_lng. Lieu de repère : p_place_id (ou p_zone_id seul).
-- ---------------------------------------------------------------------
create or replace function public.driver_report_position(
  p_lat double precision default null,
  p_lng double precision default null,
  p_zone_id uuid default null,
  p_place_id uuid default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_zone uuid := p_zone_id;
begin
  if not exists (select 1 from public.drivers where profile_id = auth.uid()) then
    raise exception 'Réservé aux chauffeurs';
  end if;

  if p_place_id is not null then
    select pl.zone_id into v_zone from public.ride_places pl where pl.id = p_place_id and pl.is_active;
    if v_zone is null then
      raise exception 'Lieu de repère introuvable';
    end if;
  elsif v_zone is not null and not exists (select 1 from public.ride_zones where id = v_zone and is_active) then
    raise exception 'Zone introuvable';
  end if;

  if (p_lat is null) <> (p_lng is null)
     or (p_lat is not null and (p_lat not between -90 and 90 or p_lng not between -180 and 180)) then
    raise exception 'Position invalide';
  end if;

  if v_zone is null and p_lat is null then
    raise exception 'Choisissez votre lieu de repère';
  end if;

  update public.drivers set
    gps_lat = coalesce(p_lat, gps_lat),
    gps_lng = coalesce(p_lng, gps_lng),
    gps_at = case when p_lat is not null then now() else gps_at end,
    landmark_zone_id = coalesce(v_zone, landmark_zone_id),
    landmark_place_id = case when v_zone is not null then p_place_id else landmark_place_id end,
    landmark_at = case when v_zone is not null then now() else landmark_at end
  where profile_id = auth.uid()
    -- GPS seul : au plus une écriture toutes les 20 secondes
    and (v_zone is not null or gps_at is null or gps_at < now() - interval '20 seconds');
end;
$$;

revoke execute on function public.driver_report_position(double precision, double precision, uuid, uuid) from public, anon;
grant execute on function public.driver_report_position(double precision, double precision, uuid, uuid) to authenticated;


-- Ce que l'application chauffeur affiche et quand elle redemande la position
create or replace function public.my_driver_position()
returns table (
  reports_enabled boolean,
  report_minutes integer,
  gps_at timestamptz,
  landmark_at timestamptz,
  zone_name text,
  place_name text
)
language sql stable security definer set search_path = ''
as $$
  select
    coalesce((public.setting('driver_position_reports_enabled'))::boolean, true),
    coalesce((public.setting('driver_position_report_minutes'))::integer, 10),
    d.gps_at,
    d.landmark_at,
    z.name,
    pl.name
  from public.drivers d
  left join public.ride_zones z on z.id = d.landmark_zone_id
  left join public.ride_places pl on pl.id = d.landmark_place_id
  where d.profile_id = auth.uid()
$$;

revoke execute on function public.my_driver_position() from public, anon;
grant execute on function public.my_driver_position() to authenticated;


-- ---------------------------------------------------------------------
-- 4. Distance estimée (km) entre un chauffeur et le point de départ
--    null : position inconnue ou trop ancienne
-- ---------------------------------------------------------------------
create or replace function public.driver_proximity_km(
  p_driver_id uuid,
  p_lat double precision,
  p_lng double precision,
  p_zone_id uuid
)
returns double precision
language sql stable security definer set search_path = ''
as $$
  select case
    when p_lat is not null and d.gps_at > now() - public.driver_position_max_age()
      then public.geo_distance_km(p_lat, p_lng, d.gps_lat, d.gps_lng)
    when p_zone_id is not null and d.landmark_at > now() - public.driver_position_max_age() then
      case when d.landmark_zone_id = p_zone_id then 1.5
           else (select e.distance_km::double precision from public.ride_estimates e
                 where e.zone_a = least(p_zone_id, d.landmark_zone_id)
                   and e.zone_b = greatest(p_zone_id, d.landmark_zone_id))
      end
  end
  from public.drivers d
  where d.profile_id = p_driver_id
$$;

revoke execute on function public.driver_proximity_km(uuid, double precision, double precision, uuid) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 5. Choix du véhicule et du chauffeur : le plus proche d'abord
--    (reprise de 20261205220000_auto_assign_driver.sql ; ajout du point de
--    départ et de proximity_km). Sans point de départ : ordre d'avant.
-- ---------------------------------------------------------------------
drop function if exists public.pick_vehicle_and_driver(uuid, timestamptz, timestamptz, text, uuid, uuid);

create function public.pick_vehicle_and_driver(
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
  with span as (
    select tstzrange(p_start, p_end) as r,
           (p_end at time zone coalesce(public.setting('timezone') #>> '{}', 'Africa/Brazzaville'))::date as end_day,
           p_start <= now() + interval '1 hour' as immediate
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
           case when span.immediate and (p_pickup_lat is not null or p_pickup_zone is not null)
                then public.driver_proximity_km(c.position_driver, p_pickup_lat, p_pickup_lng, p_pickup_zone)
           end as proximity_km
    from candidates c cross join span
  )
  select c.vehicle_id, c.driver_id, c.by_owner, c.proximity_km, c.position_driver
  from ranked c
  order by c.proximity_km asc nulls last, c.fleet_rank, c.last_trip nulls first, random()
  limit 1
$$;

revoke execute on function public.pick_vehicle_and_driver(uuid, timestamptz, timestamptz, text, uuid, uuid, double precision, double precision, uuid)
  from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 6. Trigger d'attribution : passe le point de départ de la course
--    (reprise de 20261205220000_auto_assign_driver.sql, seul l'appel change)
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

    -- Course : le véhicule libre le plus proche du point de départ
    select * into v_pick
    from public.pick_vehicle_and_driver(
      new.model_id, new.start_at, new.end_at, v_city, v_wanted, new.id,
      case when new.kind = 'ride' then new.pickup_lat end,
      case when new.kind = 'ride' then new.pickup_lng end,
      case when new.kind = 'ride' then new.from_zone_id end);

    -- Course immédiate : le véhicule libre le plus proche est trop loin du client
    if tg_op = 'INSERT' and new.kind = 'ride' and v_client
       and v_pick.proximity_km is not null
       and public.pickup_eta_minutes(v_pick.proximity_km)
           > coalesce((public.setting('ride_max_pickup_minutes'))::integer, 15) then
      raise exception 'Nous n''avons pas de véhicule disponible près de vous pour le moment (le plus proche est à environ % min). Réessayez dans quelques minutes.',
        public.pickup_eta_minutes(v_pick.proximity_km);
    end if;

    if v_pick.vehicle_id is not null then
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
-- 7. Écran client : le véhicule proposé pour un trajet
--    Une ligne par modèle (prix du trajet) avec le véhicule libre le plus
--    proche ; la première ligne disponible est la proposition.
--    driver_lat / driver_lng : position GPS récente du véhicule proposé
--    (affichée sur la carte), sinon le lieu de repère signalé.
-- ---------------------------------------------------------------------
create or replace function public.ride_auto_offer(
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
  driver_place text
)
language sql stable security definer set search_path = ''
as $$
  select
    q.model_id, q.price, q.ride_minutes, q.available_count, q.drivers_free, q.is_estimate, q.distance_km,
    pk.proximity_km,
    public.pickup_eta_minutes(pk.proximity_km),
    case when d.gps_at > now() - public.driver_position_max_age() then d.gps_lat end,
    case when d.gps_at > now() - public.driver_position_max_age() then d.gps_lng end,
    case when d.landmark_at > now() - public.driver_position_max_age() then coalesce(pl.name, z.name) end
  from public.ride_quote(p_from, p_to) q
  left join lateral public.pick_vehicle_and_driver(
    q.model_id, now(), now() + make_interval(mins => q.ride_minutes),
    (select f.city from public.ride_zones f where f.id = p_from),
    null, null, p_lat, p_lng, p_from) pk on q.available_count > 0
  left join public.drivers d on d.profile_id = pk.position_driver
  left join public.ride_places pl on pl.id = d.landmark_place_id
  left join public.ride_zones z on z.id = d.landmark_zone_id
  order by (q.available_count > 0 and pk.vehicle_id is not null) desc, pk.proximity_km asc nulls last, q.price
$$;

revoke execute on function public.ride_auto_offer(uuid, uuid, double precision, double precision) from public, anon;
grant execute on function public.ride_auto_offer(uuid, uuid, double precision, double precision) to authenticated;
