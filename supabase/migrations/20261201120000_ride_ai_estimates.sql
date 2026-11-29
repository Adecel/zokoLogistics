-- =====================================================================
-- Courses : estimation des prix par IA pour les trajets sans prix
--
--  - L'IA (Claude, via la fonction Edge « estimate-ride ») estime la distance
--    routière et la durée entre deux zones. Le résultat est gardé dans
--    ride_estimates : l'IA n'est appelée qu'une fois par trajet.
--  - Le prix n'est PAS inventé par l'IA : il est calculé à partir des prix
--    déjà fixés par l'équipe (droite prix / km apprise sur la grille, par
--    modèle). Sans assez de prix pour apprendre, on utilise le barème
--    ride_estimate_pricing × le rapport des tarifs de location du modèle.
--  - Une estimation ne sert que si le trajet n'a AUCUN prix fixé (un véhicule
--    laissé vide sur un trajet tarifé reste « non proposé »).
--  - La course commandée garde price_is_estimate = true ; l'agent confirme
--    ou ajuste le prix (le client le voit).
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Estimations (une par trajet A <-> B)
-- ---------------------------------------------------------------------
create table public.ride_estimates (
  zone_a            uuid not null references public.ride_zones (id) on delete cascade,
  zone_b            uuid not null references public.ride_zones (id) on delete cascade,
  distance_km       numeric(6, 1) not null check (distance_km > 0 and distance_km <= 300),
  duration_minutes  smallint not null check (duration_minutes between 3 and 600),
  confidence        text not null default 'medium' check (confidence in ('low', 'medium', 'high')),
  note              text,
  model             text,
  created_at        timestamptz not null default now(),
  primary key (zone_a, zone_b),
  check (zone_a <= zone_b)
);
comment on table public.ride_estimates is 'Distance et durée estimées par IA entre deux zones (cache).';

alter table public.ride_estimates enable row level security;
-- Lecture pour tous ; écriture par la fonction Edge (clé serveur) ; l'équipe peut effacer pour relancer
create policy "ride estimates: lecture" on public.ride_estimates
  for select to anon, authenticated using (true);
create policy "ride estimates: suppression équipe" on public.ride_estimates
  for delete to authenticated using (public.is_staff());
grant select on public.ride_estimates to anon, authenticated;
grant delete on public.ride_estimates to authenticated;

alter table public.reservations
  add column price_is_estimate     boolean not null default false,
  add column estimate_distance_km  numeric(6, 1);
comment on column public.reservations.price_is_estimate is 'Course : prix estimé (IA), à confirmer par l''agent.';


-- ---------------------------------------------------------------------
-- 2. Le trajet a-t-il au moins un prix fixé par l'équipe ?
-- ---------------------------------------------------------------------
create or replace function public.route_has_fares(p_route_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_route_id is not null and exists (
    select 1 from public.ride_fares f
    where f.route_id = p_route_id and f.valid_from <= now() and (f.valid_to is null or f.valid_to > now()))
$$;


-- ---------------------------------------------------------------------
-- 3. Prix estimé d'une course pour un modèle et une distance
-- ---------------------------------------------------------------------
create or replace function public.ride_estimate_price(p_model_id uuid, p_distance_km numeric)
returns integer
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_cfg     jsonb   := coalesce(public.setting('ride_estimate_pricing'), '{}'::jsonb);
  v_base    numeric := coalesce((v_cfg ->> 'base')::numeric, 1000);
  v_per_km  numeric := coalesce((v_cfg ->> 'per_km')::numeric, 300);
  v_min     numeric := coalesce((v_cfg ->> 'min')::numeric, 1500);
  v_round   numeric := greatest(coalesce((v_cfg ->> 'round_to')::numeric, 500), 1);
  v_n       integer;
  v_a       float8;
  v_b       float8;
  v_model   numeric;
  v_ref     numeric;
  v_price   numeric;
begin
  -- Prix déjà fixés par l'équipe pour ce modèle, sur des trajets dont on connaît la distance
  select count(*), regr_intercept(f.price::float8, e.distance_km::float8), regr_slope(f.price::float8, e.distance_km::float8)
    into v_n, v_a, v_b
  from public.ride_fares f
  join public.ride_routes r on r.id = f.route_id
  join public.ride_estimates e on e.zone_a = r.zone_a and e.zone_b = r.zone_b
  where f.model_id = p_model_id
    and f.valid_from <= now() and (f.valid_to is null or f.valid_to > now());

  if v_n >= 3 and v_b is not null and v_b > 0 then
    v_price := v_a + v_b * p_distance_km;
  else
    -- Barème de départ, ajusté selon la gamme du véhicule (rapport de ses tarifs de location)
    select min(r.price) into v_model from public.rates r
    where r.model_id = p_model_id and r.valid_from <= now() and (r.valid_to is null or r.valid_to > now());
    select min(r.price) into v_ref from public.rates r
    join public.vehicle_models m on m.id = r.model_id and m.is_active
    where r.valid_from <= now() and (r.valid_to is null or r.valid_to > now());
    v_price := (v_base + v_per_km * p_distance_km)
               * coalesce(v_model / nullif(v_ref, 0), 1);
  end if;

  return (ceil(greatest(v_price, v_min) / v_round) * v_round)::integer;
end;
$$;


-- ---------------------------------------------------------------------
-- 4. Devis : prix fixés, sinon (trajet sans aucun prix) prix estimés
-- ---------------------------------------------------------------------
drop function if exists public.ride_quote(uuid, uuid);
create function public.ride_quote(p_from uuid, p_to uuid)
returns table (
  model_id uuid, price integer, ride_minutes integer, available_count integer, drivers_free integer,
  is_estimate boolean, distance_km numeric
)
language sql stable security definer set search_path = ''
as $$
  with z as (
    select f.city
    from public.ride_zones f
    join public.ride_zones t on t.id = p_to and t.city = f.city and t.is_active
    where f.id = p_from and f.is_active
  ),
  rt as (
    select r.* from public.ride_routes r
    where r.zone_a = least(p_from, p_to) and r.zone_b = greatest(p_from, p_to)
  ),
  est as (
    select e.* from public.ride_estimates e
    where e.zone_a = least(p_from, p_to) and e.zone_b = greatest(p_from, p_to)
      and coalesce((public.setting('ride_ai_estimates_enabled'))::boolean, true)
  ),
  ctx as (
    select z.city,
           (select r.id from rt r) as route_id,
           public.route_has_fares((select r.id from rt r)) as priced,
           coalesce((select r.duration_minutes from rt r), (select e.duration_minutes from est e))
             + coalesce((public.setting('ride_pickup_minutes'))::integer, 20) as minutes,
           (select e.distance_km from est e) as km
    from z
  ),
  win as (
    select ctx.*, now() as s, now() + make_interval(mins => ctx.minutes) as e,
           tstzrange(now(), now() + make_interval(mins => ctx.minutes)) as w
    from ctx where ctx.minutes is not null
  ),
  drv as (
    select count(*)::integer as n
    from public.drivers d
    join public.profiles pr on pr.id = d.profile_id
    cross join win
    where d.is_available and pr.is_active and pr.role = 'driver'
      and not exists (
        select 1 from public.reservations r
        where r.driver_id = d.profile_id
          and r.status in ('confirmed', 'in_progress')
          and tstzrange(r.start_at, r.end_at) && win.w)
  ),
  opts as (
    -- prix fixés par l'équipe
    select m.id as model_id, fa.price, false as is_estimate
    from win
    join public.ride_fares fa on fa.route_id = win.route_id
      and fa.valid_from <= now() and (fa.valid_to is null or fa.valid_to > now())
    join public.vehicle_models m on m.id = fa.model_id and m.is_active
    union all
    -- trajet sans aucun prix : estimation pour chaque modèle visible
    select m.id, public.ride_estimate_price(m.id, win.km), true
    from win
    cross join public.vehicle_models m
    where not win.priced and win.km is not null and m.is_active
  )
  select
    o.model_id,
    o.price,
    win.minutes,
    greatest(0,
      (select count(*) from public.vehicles v
       where v.model_id = o.model_id and v.city = win.city and v.status = 'available'
         and public.vehicle_free_for(v.id, win.s, win.e)
         and not exists (
           select 1 from public.reservations r
           where r.vehicle_id = v.id
             and r.status in ('confirmed', 'in_progress')
             and tstzrange(r.start_at, r.end_at) && win.w))
      - (select count(*) from public.reservations r
         left join public.ride_zones rz on rz.id = r.from_zone_id
         where r.model_id = o.model_id and r.status = 'pending'
           and tstzrange(r.start_at, r.end_at) && win.w
           and (r.kind = 'rental' or rz.city = win.city))
    )::integer,
    drv.n,
    o.is_estimate,
    win.km
  from opts o
  cross join win
  cross join drv
  order by o.price
$$;

revoke execute on function public.ride_quote(uuid, uuid) from public, anon;
grant execute on function public.ride_quote(uuid, uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 5. Règles de la réservation : prix estimé quand le trajet n'a aucun prix
--    (reprise de 20261129120000_partners.sql, seule la branche « prix de la course » change)
-- ---------------------------------------------------------------------
create or replace function public.reservations_before_write()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_rate        public.rates;
  v_promo       public.promotions;
  -- l'équipe, ou un partenaire qui refuse une mission (fonction partner_decline_mission)
  v_staff       boolean := public.is_staff() or coalesce(current_setting('zoko.partner_decline', true), '') = 'on';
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
-- 6. Vue détaillée : prix estimé et distance (colonnes ajoutées à la fin)
--    (reprise de 20261129120000_partners.sql)
-- ---------------------------------------------------------------------
create or replace view public.reservation_details with (security_invoker = true) as
select
  r.id,
  r.reference,
  r.status,
  r.start_at,
  r.end_at,
  (r.start_at at time zone 'Africa/Brazzaville')::date as start_date_local,
  r.duration_hours,
  r.pickup_address,
  r.dropoff_address,
  r.contact_phone,
  r.client_id,
  c.full_name   as client_name,
  c.phone       as client_phone,
  r.model_id,
  m.brand || ' ' || m.name as model_name,
  r.vehicle_id,
  v.plate_number,
  r.driver_id,
  d.full_name   as driver_name,
  r.base_price,
  r.discount_amount,
  pr.code       as promotion_code,
  b.extra_charges,
  b.amount_due,
  b.amount_paid,
  b.amount_refunded,
  b.balance,
  r.actual_start_at,
  r.actual_end_at,
  r.created_at,
  r.confirmed_at,
  r.cancelled_at,
  r.cancellation_reason,
  r.with_driver,
  r.client_license_number,
  d.phone       as driver_phone,
  d.avatar_url  as driver_avatar_url,
  r.kind,
  r.from_zone_id,
  fz.name       as from_zone_name,
  r.to_zone_id,
  tz.name       as to_zone_name,
  fz.city       as ride_city,
  r.ride_minutes,
  r.driven_by_owner,
  r.partner_share_pct,
  public.reservation_owner_contact(r.id) as owner_contact,
  r.price_is_estimate,
  r.estimate_distance_km
from public.reservations r
join public.profiles c        on c.id = r.client_id
join public.vehicle_models m  on m.id = r.model_id
left join public.vehicles v   on v.id = r.vehicle_id
left join public.profiles d   on d.id = r.driver_id
left join public.promotions pr on pr.id = r.promotion_id
left join public.reservation_balances b on b.reservation_id = r.id
left join public.ride_zones fz on fz.id = r.from_zone_id
left join public.ride_zones tz on tz.id = r.to_zone_id;

