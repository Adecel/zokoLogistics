-- =====================================================================
-- Suivi de course en temps réel
--
--  - Le chauffeur (compte chauffeur, ou partenaire qui conduit son véhicule)
--    ouvre sa course dans l'app : sa position GPS est envoyée toutes les
--    quelques secondes tant que l'écran est ouvert (driver_post_location).
--  - Il démarre puis termine la course lui-même (driver_set_trip_status).
--  - Le client suit le véhicule sur une carte et peut partager un lien secret
--    (reservations.tracking_token) : trip_tracking(token) ne renvoie que
--    l'essentiel, et plus rien de précis quelques heures après la course.
--  - Le gérant peut ouvrir l'accès à l'app d'un chauffeur (e-mail + mot de passe).
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Lien de suivi et positions
-- ---------------------------------------------------------------------
alter table public.reservations
  add column tracking_token uuid not null default gen_random_uuid();
create unique index reservations_tracking_token_key on public.reservations (tracking_token);
comment on column public.reservations.tracking_token is 'Lien de suivi secret, partageable par le client.';

create table public.trip_locations (
  id              bigint generated always as identity primary key,
  reservation_id  uuid not null references public.reservations (id) on delete cascade,
  lat             double precision not null check (lat between -90 and 90),
  lng             double precision not null check (lng between -180 and 180),
  accuracy        real,
  heading         real,
  speed           real,
  recorded_at     timestamptz not null default now()
);
create index on public.trip_locations (reservation_id, recorded_at desc);
comment on table public.trip_locations is 'Positions GPS envoyées par le chauffeur pendant une course.';

alter table public.trip_locations enable row level security;
-- Lecture : l'équipe et le client de la course ; écriture uniquement via driver_post_location
create policy "trip locations: lecture" on public.trip_locations
  for select to authenticated
  using (public.can_see_reservations() or exists (
    select 1 from public.reservations r where r.id = reservation_id and r.client_id = auth.uid()));
grant select on public.trip_locations to authenticated;


-- ---------------------------------------------------------------------
-- 2. Qui conduit cette course ? (chauffeur attribué, ou propriétaire qui conduit)
-- ---------------------------------------------------------------------
create or replace function public.is_trip_driver(p_reservation_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.reservations r
    left join public.vehicles v on v.id = r.vehicle_id
    where r.id = p_reservation_id
      and auth.uid() is not null
      and (r.driver_id = auth.uid() or (r.driven_by_owner and v.owner_id = auth.uid())))
$$;


-- ---------------------------------------------------------------------
-- 3. Espace chauffeur : ses courses (à venir, en cours, récentes)
-- ---------------------------------------------------------------------
create or replace function public.driver_trips()
returns table (
  id uuid, reference text, kind public.reservation_kind, status public.reservation_status,
  start_at timestamptz, end_at timestamptz, model_name text, plate_number text,
  from_zone_name text, to_zone_name text, pickup_address text, dropoff_address text,
  client_name text, contact_phone text, client_notes text, total_price integer, balance integer,
  last_location_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select r.id, r.reference, r.kind, r.status, r.start_at, r.end_at,
         m.brand || ' ' || m.name, v.plate_number,
         fz.name, tz.name, r.pickup_address, r.dropoff_address,
         c.full_name, r.contact_phone, r.client_notes, r.total_price,
         (select b.balance from public.reservation_balances b where b.reservation_id = r.id),
         (select max(l.recorded_at) from public.trip_locations l where l.reservation_id = r.id)
  from public.reservations r
  join public.vehicle_models m on m.id = r.model_id
  join public.profiles c on c.id = r.client_id
  left join public.vehicles v on v.id = r.vehicle_id
  left join public.ride_zones fz on fz.id = r.from_zone_id
  left join public.ride_zones tz on tz.id = r.to_zone_id
  where auth.uid() is not null
    and (r.driver_id = auth.uid() or (r.driven_by_owner and v.owner_id = auth.uid()))
    and (r.status in ('confirmed', 'in_progress')
         or (r.status = 'completed' and r.actual_end_at > now() - interval '2 days'))
  order by (r.status = 'in_progress') desc, r.start_at
$$;


-- ---------------------------------------------------------------------
-- 4. Envoi de la position par le chauffeur
-- ---------------------------------------------------------------------
create or replace function public.driver_post_location(
  p_reservation_id uuid,
  p_lat double precision,
  p_lng double precision,
  p_accuracy real default null,
  p_heading real default null,
  p_speed real default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_trip_driver(p_reservation_id) then
    raise exception 'Course introuvable';
  end if;
  if not exists (select 1 from public.reservations where id = p_reservation_id and status in ('confirmed', 'in_progress')) then
    raise exception 'Cette course n''est plus en cours : le partage de position est arrêté.';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Position invalide';
  end if;
  -- Une position toutes les 3 secondes au plus
  if exists (
    select 1 from public.trip_locations
    where reservation_id = p_reservation_id and recorded_at > now() - interval '3 seconds'
  ) then
    return;
  end if;
  insert into public.trip_locations (reservation_id, lat, lng, accuracy, heading, speed)
  values (p_reservation_id, p_lat, p_lng, p_accuracy, p_heading, p_speed);
end;
$$;


-- ---------------------------------------------------------------------
-- 5. Le chauffeur démarre / termine sa course
-- ---------------------------------------------------------------------
create or replace function public.driver_set_trip_status(p_reservation_id uuid, p_status public.reservation_status)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_status public.reservation_status;
begin
  if not public.is_trip_driver(p_reservation_id) then
    raise exception 'Course introuvable';
  end if;
  select status into v_status from public.reservations where id = p_reservation_id;
  if not ((v_status = 'confirmed' and p_status = 'in_progress') or (v_status = 'in_progress' and p_status = 'completed')) then
    raise exception 'Action impossible dans l''état actuel de la course';
  end if;
  perform set_config('zoko.driver_action', 'on', true);
  update public.reservations set status = p_status where id = p_reservation_id;
  perform set_config('zoko.driver_action', '', true);
end;
$$;


-- ---------------------------------------------------------------------
-- 6. Page de suivi publique (lien partagé) : l'essentiel seulement
-- ---------------------------------------------------------------------
create or replace function public.trip_tracking(p_token uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_res     public.reservations;
  v_active  boolean;
  v_last    public.trip_locations;
  v_trail   jsonb;
  v_vehicle record;
  v_driver  text;
begin
  select * into v_res from public.reservations where tracking_token = p_token;
  if v_res.id is null then
    return null;
  end if;

  -- Position visible pendant la course, et jusqu'à 1 h après la fin
  v_active := v_res.status in ('confirmed', 'in_progress')
              or (v_res.status = 'completed' and v_res.actual_end_at > now() - interval '1 hour');
  if not v_active then
    return jsonb_build_object('reference', v_res.reference, 'status', v_res.status, 'active', false);
  end if;

  select * into v_last from public.trip_locations
  where reservation_id = v_res.id order by recorded_at desc limit 1;
  select coalesce(jsonb_agg(jsonb_build_array(t.lat, t.lng) order by t.recorded_at), '[]'::jsonb) into v_trail
  from (select lat, lng, recorded_at from public.trip_locations
        where reservation_id = v_res.id order by recorded_at desc limit 200) t;

  select m.brand || ' ' || m.name as model, v.plate_number, v.color, v.owner_id into v_vehicle
  from public.vehicle_models m
  left join public.vehicles v on v.id = v_res.vehicle_id
  where m.id = v_res.model_id;

  select split_part(p.full_name, ' ', 1) into v_driver from public.profiles p
  where p.id = case when v_res.driven_by_owner then v_vehicle.owner_id else v_res.driver_id end;

  return jsonb_build_object(
    'reference', v_res.reference,
    'kind', v_res.kind,
    'status', v_res.status,
    'active', true,
    'from_zone', (select name from public.ride_zones where id = v_res.from_zone_id),
    'to_zone', (select name from public.ride_zones where id = v_res.to_zone_id),
    'pickup_address', v_res.pickup_address,
    'dropoff_address', v_res.dropoff_address,
    'start_at', v_res.start_at,
    'started_at', v_res.actual_start_at,
    'ended_at', v_res.actual_end_at,
    'vehicle', v_vehicle.model,
    'plate', v_vehicle.plate_number,
    'color', v_vehicle.color,
    'driver', v_driver,
    'last', case when v_last.id is null then null else jsonb_build_object(
      'lat', v_last.lat, 'lng', v_last.lng, 'heading', v_last.heading, 'speed', v_last.speed,
      'recorded_at', v_last.recorded_at) end,
    'trail', v_trail
  );
end;
$$;

revoke execute on function public.trip_tracking(uuid) from public;
grant execute on function public.trip_tracking(uuid) to anon, authenticated;
revoke execute on function public.driver_trips() from public, anon;
revoke execute on function public.driver_post_location(uuid, double precision, double precision, real, real, real) from public, anon;
revoke execute on function public.driver_set_trip_status(uuid, public.reservation_status) from public, anon;
grant execute on function public.driver_trips() to authenticated;
grant execute on function public.driver_post_location(uuid, double precision, double precision, real, real, real) to authenticated;
grant execute on function public.driver_set_trip_status(uuid, public.reservation_status) to authenticated;


-- ---------------------------------------------------------------------
-- 7. Gérant : ouvrir l'accès à l'app d'un chauffeur (e-mail + mot de passe)
-- ---------------------------------------------------------------------
create or replace function public.admin_set_driver_login(p_driver_id uuid, p_email text, p_password text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  if not public.is_manager() then
    raise exception 'Action réservée au gérant et à l''administrateur';
  end if;
  if not exists (select 1 from public.drivers where profile_id = p_driver_id) then
    raise exception 'Chauffeur introuvable';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Adresse e-mail invalide';
  end if;
  if length(coalesce(p_password, '')) < 8 then
    raise exception 'Le mot de passe doit faire au moins 8 caractères';
  end if;
  if exists (select 1 from auth.users where lower(email) = v_email and id <> p_driver_id) then
    raise exception 'Cette adresse e-mail est déjà utilisée par un autre compte';
  end if;

  update auth.users
     set email = v_email,
         encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
         email_confirmed_at = coalesce(email_confirmed_at, now()),
         banned_until = null,
         updated_at = now()
   where id = p_driver_id;

  perform set_config('zoko.admin_action', 'on', true);
  update public.profiles set email = v_email where id = p_driver_id;
  perform set_config('zoko.admin_action', 'off', true);
end;
$$;

revoke execute on function public.admin_set_driver_login(uuid, text, text) from public, anon;
grant execute on function public.admin_set_driver_login(uuid, text, text) to authenticated;


-- ---------------------------------------------------------------------
-- 8. Règles de la réservation : le chauffeur peut démarrer / terminer
--    (reprise de 20261201120000_ride_ai_estimates.sql ; seule la déclaration de v_staff change)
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
