-- =====================================================================
-- Attribution automatique du chauffeur
--
--  À la création d'une réservation avec chauffeur ou d'une course immédiate,
--  si le client n'a pas choisi de chauffeur, Zoko attribue tout de suite :
--   - un véhicule libre du modèle choisi (de la ville de départ pour une course) ;
--   - le prochain chauffeur libre habilité à conduire CE véhicule : celui qui
--     attend depuis le plus longtemps (dernière course la plus ancienne).
--  Si le client a choisi son chauffeur, on lui attribue un véhicule qu'il peut
--  conduire. La réservation reste « en attente » : l'agent la confirme
--  (paiement vérifié) et peut toujours changer l'attribution.
--  Personne de libre : rien n'est attribué, l'agent s'en charge comme avant.
--
--  Qui peut conduire quoi :
--   1. Un chauffeur Zoko peut conduire plusieurs véhicules : table
--      driver_vehicles, gérée dans Tableau de bord > Chauffeurs > fiche.
--      Au départ, chaque chauffeur Zoko est habilité sur tous les véhicules
--      existants qu'un chauffeur Zoko peut conduire (comportement d'avant).
--   2. Les partenaires sont liés à leurs véhicules : l'accès chauffeur d'un
--      partenaire conduit tous les véhicules de ce partenaire, sans réglage.
--      Véhicule partenaire « le propriétaire conduit » (ou « au choix ») :
--      c'est le partenaire qui est attribué (driven_by_owner).
--
--  Les ordres :
--   - véhicules Zoko d'abord, puis partenaire qui conduit son véhicule,
--     puis véhicule partenaire confié à un chauffeur Zoko ;
--   - un chauffeur ne peut être attribué / accepter / être choisi par l'agent
--     que s'il est habilité sur le véhicule.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Véhicules qu'un chauffeur Zoko peut conduire
-- ---------------------------------------------------------------------
create table public.driver_vehicles (
  driver_id   uuid not null references public.drivers (profile_id) on delete cascade,
  vehicle_id  uuid not null references public.vehicles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (driver_id, vehicle_id)
);
create index on public.driver_vehicles (vehicle_id);
comment on table public.driver_vehicles is 'Véhicules qu''un chauffeur Zoko est habilité à conduire (plusieurs par chauffeur).';

alter table public.driver_vehicles enable row level security;
create policy "driver_vehicles: lecture" on public.driver_vehicles
  for select to authenticated using (public.is_staff() or driver_id = auth.uid());
create policy "driver_vehicles: ajout" on public.driver_vehicles
  for insert to authenticated with check (public.is_manager());
create policy "driver_vehicles: suppression" on public.driver_vehicles
  for delete to authenticated using (public.is_manager());

-- Départ : chaque chauffeur Zoko garde les véhicules qu'il pouvait conduire
insert into public.driver_vehicles (driver_id, vehicle_id)
select d.profile_id, v.id
from public.drivers d
cross join public.vehicles v
where d.partner_id is null and v.drive_mode <> 'owner'
on conflict do nothing;

alter table public.reservations
  add column driver_auto_assigned boolean not null default false;
comment on column public.reservations.driver_auto_assigned is 'Chauffeur attribué automatiquement par Zoko (le client n''en avait pas choisi).';


-- ---------------------------------------------------------------------
-- 2. Ce chauffeur peut-il conduire ce véhicule ?
-- ---------------------------------------------------------------------
create or replace function public.can_drive(p_driver_id uuid, p_vehicle_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.drivers d
    join public.vehicles v on v.id = p_vehicle_id
    where d.profile_id = p_driver_id
      and (
        -- chauffeur Zoko habilité sur ce véhicule
        (d.partner_id is null and v.drive_mode <> 'owner'
         and exists (select 1 from public.driver_vehicles dv
                     where dv.driver_id = d.profile_id and dv.vehicle_id = v.id))
        -- accès chauffeur du partenaire : ses propres véhicules
        or (d.partner_id is not null and d.partner_id = v.owner_id)
      ))
$$;

revoke execute on function public.can_drive(uuid, uuid) from public, anon;
grant execute on function public.can_drive(uuid, uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 3. Choisir le véhicule et le prochain chauffeur libre
--    p_driver_id : chauffeur choisi par le client (sinon le prochain libre)
-- ---------------------------------------------------------------------
create or replace function public.pick_vehicle_and_driver(
  p_model_id uuid,
  p_start timestamptz,
  p_end timestamptz,
  p_city text default null,
  p_driver_id uuid default null,
  p_exclude_reservation uuid default null
)
returns table (vehicle_id uuid, driver_id uuid, by_owner boolean)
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
            where o.driver_id = d.profile_id and o.status not in ('cancelled', 'rejected')) as last_trip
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

    -- le partenaire conduit son propre véhicule
    select fv.id, null::uuid, true, 1, null::timestamptz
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
  )
  select c.vehicle_id, c.driver_id, c.by_owner
  from candidates c
  order by c.fleet_rank, c.last_trip nulls first, random()
  limit 1
$$;

revoke execute on function public.pick_vehicle_and_driver(uuid, timestamptz, timestamptz, text, uuid, uuid) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 4. Réservation : un client qui change de créneau perd l'ancien véhicule
--    (reprise de 20261202120000_trip_tracking.sql ; seul ajout : le bloc
--    « Créneau, modèle ou chauffeur changé »)
-- ---------------------------------------------------------------------
create or replace function public.reservations_before_write()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_rate        public.rates;
  v_promo       public.promotions;
  -- l'équipe, ou un partenaire qui refuse une mission (fonction partner_decline_mission)
  -- l'équipe, un partenaire qui refuse une mission, ou le chauffeur qui démarre / termine sa course
  -- (fonctions partner_decline_mission et driver_set_trip_status, qui vérifient elles-mêmes les droits)
  v_staff       boolean := public.is_staff()
                           or coalesce(current_setting('zoko.partner_decline', true), '') = 'on'
                           or coalesce(current_setting('zoko.driver_action', true), '') = 'on';
  v_min_days    integer := coalesce((public.setting('min_days_ahead'))::integer, 1);
  v_tz          text    := coalesce(public.setting('timezone') #>> '{}', 'Africa/Brazzaville');
  v_uses        integer;
  v_reprice     boolean;
  -- courses
  v_from        public.ride_zones;
  v_to          public.ride_zones;
  v_route       public.ride_routes;
  v_fare        public.ride_fares;
  v_pickup      integer := coalesce((public.setting('ride_pickup_minutes'))::integer, 20);
  v_hours       jsonb   := public.setting('ride_hours');
  v_time        time;
  v_reason      text;
  -- partenaires
  v_vehicle     public.vehicles;
  -- estimation IA (trajet sans aucun prix)
  v_est         public.ride_estimates;
begin
  if tg_op = 'UPDATE' and new.kind is distinct from old.kind then
    raise exception 'Le type de réservation ne peut pas changer';
  end if;

  -- Règles propres aux clients (l'équipe peut saisir une réservation pour un client)
  if not v_staff and auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.client_id := auth.uid();
      new.status := 'pending';
      new.vehicle_id := null;
      new.internal_notes := null;
      new.driven_by_owner := false;
      if new.kind = 'ride' then
        new.start_at := now();
        new.with_driver := true;
        new.driver_id := null;
        new.promotion_id := null;
        new.client_license_number := null;
      end if;
    elsif old.kind = 'ride' then
      if old.client_id <> auth.uid() then
        raise exception 'Course introuvable';
      end if;
      if old.status not in ('pending', 'confirmed') then
        raise exception 'Cette course ne peut plus être annulée';
      end if;
      if new.status <> 'cancelled' then
        raise exception 'Une course ne peut pas être modifiée. Annulez-la puis commandez-en une nouvelle.';
      end if;
      v_reason := new.cancellation_reason;
      new := old;
      new.status := 'cancelled';
      new.cancellation_reason := v_reason;
    else
      if old.client_id <> auth.uid() then
        raise exception 'Réservation introuvable';
      end if;
      if old.status not in ('pending', 'confirmed') or old.start_at <= now() then
        raise exception 'Cette réservation ne peut plus être modifiée';
      end if;
      if new.status <> old.status and new.status <> 'cancelled' then
        raise exception 'Action non autorisée';
      end if;
      new.client_id := old.client_id;
      new.vehicle_id := old.vehicle_id;
      new.internal_notes := old.internal_notes;
      new.confirmed_by := old.confirmed_by;
      new.confirmed_at := old.confirmed_at;
      new.actual_start_at := old.actual_start_at;
      new.actual_end_at := old.actual_end_at;
      new.promotion_id := old.promotion_id;
      new.driven_by_owner := old.driven_by_owner;
      new.partner_share_pct := old.partner_share_pct;
      if new.status <> 'cancelled' and old.status = 'confirmed'
         and (new.start_at, new.duration_hours, new.model_id, new.with_driver, new.driver_id)
             is distinct from (old.start_at, old.duration_hours, old.model_id, old.with_driver, old.driver_id) then
        new.status := 'pending';
        new.vehicle_id := null;
        new.confirmed_by := null;
        new.confirmed_at := null;
      end if;
      -- Créneau, modèle ou chauffeur changé : le véhicule est choisi à nouveau
      -- (reservations_choose_driver), l'ancien n'est peut-être plus libre
      if new.status <> 'cancelled'
         and (new.start_at, new.duration_hours, new.model_id, new.with_driver, new.driver_id)
             is distinct from (old.start_at, old.duration_hours, old.model_id, old.with_driver, old.driver_id) then
        new.vehicle_id := null;
        new.driven_by_owner := false;
      end if;
    end if;

    if new.kind = 'rental' and new.status <> 'cancelled'
       and (tg_op = 'INSERT' or new.start_at is distinct from old.start_at)
       and (new.start_at at time zone v_tz)::date < ((now() at time zone v_tz)::date + v_min_days) then
      raise exception 'La réservation doit être faite au moins % jour(s) à l''avance', v_min_days;
    end if;

    if new.kind = 'ride' and tg_op = 'INSERT' then
      if coalesce((public.setting('rides_enabled'))::boolean, true) is false then
        raise exception 'Les courses ne sont pas disponibles pour le moment';
      end if;
      if v_hours is not null then
        v_time := (now() at time zone v_tz)::time;
        if v_time < (v_hours ->> 'start')::time or v_time > (v_hours ->> 'end')::time then
          raise exception 'Les courses sont disponibles entre % et %', v_hours ->> 'start', v_hours ->> 'end';
        end if;
      end if;
    end if;
  end if;

  if tg_op = 'INSERT' then
    new.reference := 'ZK-' || to_char(now() at time zone v_tz, 'YYYY') || '-'
                     || lpad(nextval('public.reservation_number_seq')::text, 5, '0');
  end if;

  if new.vehicle_id is not null and not exists (
    select 1 from public.vehicles v where v.id = new.vehicle_id and v.model_id = new.model_id
  ) then
    raise exception 'Le véhicule attribué ne correspond pas au modèle réservé';
  end if;

  if new.kind = 'ride' then
    if tg_op = 'INSERT'
       or (new.model_id, new.from_zone_id, new.to_zone_id)
          is distinct from (old.model_id, old.from_zone_id, old.to_zone_id) then
      select * into v_from from public.ride_zones where id = new.from_zone_id;
      select * into v_to   from public.ride_zones where id = new.to_zone_id;
      if v_from.id is null or v_to.id is null then
        raise exception 'Choisissez la zone de départ et la zone d''arrivée';
      end if;
      if v_from.city <> v_to.city then
        raise exception 'Le départ et l''arrivée doivent être dans la même ville';
      end if;
      if not v_staff and not (v_from.is_active and v_to.is_active) then
        raise exception 'Cette zone n''est pas desservie pour le moment';
      end if;
      select * into v_route from public.ride_routes
      where zone_a = least(new.from_zone_id, new.to_zone_id)
        and zone_b = greatest(new.from_zone_id, new.to_zone_id);
      if v_route.id is not null then
        v_fare := public.current_ride_fare(v_route.id, new.model_id);
      end if;
      select * into v_est from public.ride_estimates
      where zone_a = least(new.from_zone_id, new.to_zone_id)
        and zone_b = greatest(new.from_zone_id, new.to_zone_id);
      new.rate_id := null;
      new.promotion_id := null;
      new.discount_amount := 0;
      new.estimate_distance_km := v_est.distance_km;
      if v_fare.id is not null then
        new.ride_fare_id := v_fare.id;
        new.base_price := v_fare.price;
        new.price_is_estimate := false;
        new.ride_minutes := v_route.duration_minutes + v_pickup;
      elsif v_est.zone_a is not null
            and not public.route_has_fares(v_route.id)
            and coalesce((public.setting('ride_ai_estimates_enabled'))::boolean, true) then
        -- Trajet sans aucun prix fixé : prix estimé (distance IA + grille de l'équipe)
        new.ride_fare_id := null;
        new.base_price := public.ride_estimate_price(new.model_id, v_est.distance_km);
        new.price_is_estimate := true;
        new.ride_minutes := coalesce(v_route.duration_minutes, v_est.duration_minutes) + v_pickup;
      else
        raise exception 'Aucun prix pour ce trajet avec ce véhicule';
      end if;
    elsif tg_op = 'UPDATE' and new.base_price is distinct from old.base_price then
      -- Prix ajusté à la main par l'équipe (ex. confirmation d'un prix estimé)
      if v_staff then
        new.price_is_estimate := false;
      else
        new.base_price := old.base_price;
      end if;
    end if;
    new.duration_hours := greatest(1, ceil(new.ride_minutes / 60.0))::smallint;
    new.end_at := new.start_at + make_interval(mins => new.ride_minutes);

    if new.vehicle_id is not null and not exists (
      select 1 from public.vehicles v
      join public.ride_zones z on z.id = new.from_zone_id
      where v.id = new.vehicle_id and v.city = z.city
    ) then
      raise exception 'Ce véhicule n''est pas basé dans la ville de la course';
    end if;

    if tg_op = 'INSERT' and not v_staff and auth.uid() is not null
       and coalesce((select q.available_count from public.ride_quote(new.from_zone_id, new.to_zone_id) q
                     where q.model_id = new.model_id), 0) <= 0 then
      raise exception 'Plus aucun véhicule de ce modèle n''est libre pour le moment. Choisissez-en un autre.';
    end if;
  else
    new.end_at := new.start_at + make_interval(hours => new.duration_hours);

    v_reprice := tg_op = 'INSERT'
      or (new.model_id, new.duration_hours, new.promotion_id)
         is distinct from (old.model_id, old.duration_hours, old.promotion_id);

    if v_reprice then
      v_rate := public.current_rate(new.model_id, new.duration_hours);
      if v_rate.id is null then
        raise exception 'Aucun tarif en vigueur pour ce véhicule et cette durée';
      end if;
      new.rate_id := v_rate.id;
      new.base_price := v_rate.price;
      new.discount_amount := 0;

      if new.promotion_id is not null then
        select * into v_promo from public.promotions p
        where p.id = new.promotion_id
          and p.is_active
          and p.starts_at <= now()
          and (p.ends_at is null or p.ends_at > now());
        if v_promo.id is null then
          raise exception 'Code promo invalide ou expiré';
        end if;
        if v_promo.max_uses is not null then
          select count(*) into v_uses from public.reservations r
          where r.promotion_id = v_promo.id
            and r.status not in ('cancelled', 'rejected')
            and r.id <> new.id;
          if v_uses >= v_promo.max_uses then
            raise exception 'Ce code promo a atteint sa limite d''utilisation';
          end if;
        end if;
        new.discount_amount := least(
          new.base_price,
          case v_promo.discount_type
            when 'percent' then (new.base_price * v_promo.discount_value) / 100
            else v_promo.discount_value
          end
        );
      end if;
    end if;
  end if;

  -- -------------------------------------------------------------------
  -- Véhicule partenaire : qui conduit, disponibilité, part du partenaire
  -- -------------------------------------------------------------------
  if new.vehicle_id is not null then
    select * into v_vehicle from public.vehicles where id = new.vehicle_id;
  end if;

  if v_vehicle.owner_id is null then
    new.driven_by_owner := false;
    new.partner_share_pct := null;
  else
    if v_vehicle.drive_mode = 'owner' then
      if not new.with_driver then
        raise exception 'Le propriétaire de ce véhicule le conduit lui-même : il ne peut pas être loué sans chauffeur';
      end if;
      new.driven_by_owner := true;
    elsif v_vehicle.drive_mode = 'zoko' or not new.with_driver then
      new.driven_by_owner := false;
    end if;
    if new.driven_by_owner then
      new.driver_id := null;
    end if;

    if new.status in ('pending', 'confirmed')
       and (tg_op = 'INSERT'
            or (new.vehicle_id, new.start_at, new.end_at)
               is distinct from (old.vehicle_id, old.start_at, old.end_at)
            or old.status not in ('pending', 'confirmed')) then
      if not public.vehicle_free_for(new.vehicle_id, new.start_at, new.end_at) then
        raise exception 'Ce véhicule partenaire n''est pas disponible sur ce créneau (voir ses disponibilités).';
      end if;
      -- Un propriétaire ne conduit pas deux véhicules en même temps
      if new.driven_by_owner and exists (
        select 1 from public.reservations o
        join public.vehicles ov on ov.id = o.vehicle_id
        where ov.owner_id = v_vehicle.owner_id
          and o.id <> new.id
          and o.driven_by_owner
          and o.status in ('confirmed', 'in_progress')
          and tstzrange(o.start_at, o.end_at) && tstzrange(new.start_at, new.end_at)
      ) then
        raise exception 'Le propriétaire conduit déjà un autre de ses véhicules sur ce créneau.';
      end if;
    end if;

    -- Part du partenaire figée à l'attribution (ou si le conducteur change)
    if tg_op = 'INSERT' or new.partner_share_pct is null
       or (new.vehicle_id, new.driven_by_owner) is distinct from (old.vehicle_id, old.driven_by_owner) then
      new.partner_share_pct := coalesce((public.setting(
        case when new.driven_by_owner then 'partner_share_pct_owner_drives' else 'partner_share_pct_zoko_drives' end
      ))::integer, 0);
    end if;
  end if;

  if tg_op = 'INSERT' or new.status is distinct from old.status then
    case new.status
      when 'confirmed' then
        new.confirmed_at := coalesce(new.confirmed_at, now());
        new.confirmed_by := coalesce(new.confirmed_by, auth.uid());
      when 'in_progress' then
        new.actual_start_at := coalesce(new.actual_start_at, now());
      when 'completed' then
        new.actual_end_at := coalesce(new.actual_end_at, now());
      when 'cancelled', 'rejected' then
        new.cancelled_at := coalesce(new.cancelled_at, now());
        new.cancelled_by := coalesce(new.cancelled_by, auth.uid());
      else null;
    end case;
  end if;

  return new;
end;
$$;


-- ---------------------------------------------------------------------
-- 5. Trigger : attribution automatique + habilitation du chauffeur
--    (s'exécute après reservations_before_write et reservations_check_window,
--    avant reservations_driver_choice qui vérifie le chauffeur)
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

    select * into v_pick
    from public.pick_vehicle_and_driver(new.model_id, new.start_at, new.end_at, v_city, v_wanted, new.id);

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

drop trigger if exists reservations_choose_driver on public.reservations;
create trigger reservations_choose_driver
  before insert or update on public.reservations
  for each row execute function public.reservations_choose_driver();


-- ---------------------------------------------------------------------
-- 6. Le chauffeur attribué est prévenu
-- ---------------------------------------------------------------------
create or replace function public.reservations_notify_assigned_driver()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.driver_auto_assigned and new.driver_id is not null
     and (tg_op = 'INSERT' or new.driver_id is distinct from old.driver_id) then
    insert into public.notifications (user_id, type, title, body, reservation_id)
    values (new.driver_id, 'reservation_updated',
            case when new.kind = 'ride' then 'Nouvelle course · ' else 'Nouvelle location · ' end || new.reference,
            'Zoko vous a attribué ' || new.reference || '. Ouvrez votre espace chauffeur pour l''accepter.',
            new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists reservations_notify_assigned_driver on public.reservations;
create trigger reservations_notify_assigned_driver
  after insert or update of driver_id on public.reservations
  for each row execute function public.reservations_notify_assigned_driver();


-- ---------------------------------------------------------------------
-- 7. Chauffeurs proposés (client et agent) : seulement ceux habilités
--    p_model_id : sur au moins un véhicule de ce modèle (écran client)
--    p_vehicle_id : sur ce véhicule (attribution par l'agent)
-- ---------------------------------------------------------------------
drop function if exists public.available_drivers(timestamptz, smallint, uuid);
create function public.available_drivers(
  p_start timestamptz,
  p_duration smallint,
  p_exclude_reservation uuid default null,
  p_model_id uuid default null,
  p_vehicle_id uuid default null
)
returns table (driver_id uuid, full_name text, avatar_url text)
language sql stable security definer set search_path = ''
as $$
  select d.profile_id, p.full_name, p.avatar_url
  from public.drivers d
  join public.profiles p on p.id = d.profile_id
  where d.is_available
    and d.partner_id is null
    and p.is_active
    and p.role = 'driver'
    and (d.license_expires_on is null
         or d.license_expires_on >= ((p_start + make_interval(hours => p_duration))
              at time zone coalesce(public.setting('timezone') #>> '{}', 'Africa/Brazzaville'))::date)
    and (p_vehicle_id is null or public.can_drive(d.profile_id, p_vehicle_id))
    and (p_model_id is null or exists (
      select 1 from public.driver_vehicles dv
      join public.vehicles v on v.id = dv.vehicle_id
      where dv.driver_id = d.profile_id and v.model_id = p_model_id
        and v.status = 'available' and v.drive_mode <> 'owner'))
    and not exists (
      select 1 from public.reservations r
      where r.driver_id = d.profile_id
        and r.status in ('pending', 'confirmed', 'in_progress')
        and r.id is distinct from p_exclude_reservation
        and tstzrange(r.start_at, r.end_at) && tstzrange(p_start, p_start + make_interval(hours => p_duration))
    )
  order by p.full_name
$$;

revoke execute on function public.available_drivers(timestamptz, smallint, uuid, uuid, uuid) from public, anon;
grant execute on function public.available_drivers(timestamptz, smallint, uuid, uuid, uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 8. Courses à prendre dans l'espace chauffeur : seulement si habilité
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

-- (reprise de 20261205150000_driver_space.sql ; les courses à prendre passent par trip_open_for_me)
drop function if exists public.driver_trips();
create function public.driver_trips()
returns table (
  id uuid, reference text, kind public.reservation_kind, status public.reservation_status,
  start_at timestamptz, end_at timestamptz, duration_hours smallint, model_name text, plate_number text,
  vehicle_assigned boolean, from_zone_name text, to_zone_name text, pickup_address text, dropoff_address text,
  client_name text, contact_phone text, client_notes text, total_price integer, balance integer,
  last_location_at timestamptz, is_mine boolean,
  accepted_at timestamptz, en_route_at timestamptz, arrived_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  with me as (
    select auth.uid() as uid, public.my_partner_driver_id() as partner, public.is_zoko_driver() as zoko
  )
  select r.id, r.reference, r.kind, r.status, r.start_at, r.end_at, r.duration_hours,
         m.brand || ' ' || m.name, v.plate_number, r.vehicle_id is not null,
         fz.name, tz.name, r.pickup_address, r.dropoff_address,
         -- Course à prendre : prénom seulement, téléphone après acceptation
         case when x.mine then c.full_name else split_part(c.full_name, ' ', 1) end,
         case when x.mine then r.contact_phone end,
         r.client_notes, r.total_price,
         (select b.balance from public.reservation_balances b where b.reservation_id = r.id),
         (select max(l.recorded_at) from public.trip_locations l where l.reservation_id = r.id),
         x.mine, r.driver_accepted_at, r.driver_en_route_at, r.driver_arrived_at
  from public.reservations r
  cross join me
  join public.vehicle_models m on m.id = r.model_id
  join public.profiles c on c.id = r.client_id
  left join public.vehicles v on v.id = r.vehicle_id
  left join public.ride_zones fz on fz.id = r.from_zone_id
  left join public.ride_zones tz on tz.id = r.to_zone_id
  cross join lateral (
    select coalesce(r.driver_id = me.uid, false)
           or coalesce(r.driven_by_owner and v.owner_id in (me.uid, me.partner), false) as mine
  ) x
  where me.uid is not null
    and (
      (x.mine and (r.status in ('pending', 'confirmed', 'in_progress')
                   or (r.status = 'completed' and r.actual_end_at > now() - interval '2 days')))
      or public.trip_open_for_me(r.id)
    )
  order by x.mine desc, (r.status = 'in_progress') desc, r.start_at
$$;

revoke execute on function public.driver_trips() from public, anon;
grant execute on function public.driver_trips() to authenticated;
