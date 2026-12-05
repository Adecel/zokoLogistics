-- =====================================================================
-- Suivi de trajet par le client
--
--  - Le client (course ou location, avec ou sans chauffeur) peut partager
--    la position de SON téléphone pendant le trajet : client_post_location.
--    Utile pour une location sans chauffeur (personne d'autre n'envoie de
--    position) ou si le chauffeur n'a pas ouvert son écran.
--  - Fenêtre autorisée : réservation en cours, ou confirmée et qui commence
--    dans moins d'une heure (une course commence tout de suite).
--  - Les proches suivent avec le même lien secret (trip_tracking), qui
--    renvoie maintenant aussi with_driver et la source de la position.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Qui a envoyé la position
-- ---------------------------------------------------------------------
alter table public.trip_locations
  add column source text not null default 'driver' check (source in ('driver', 'client'));
comment on column public.trip_locations.source is 'Téléphone qui a envoyé la position : driver (chauffeur) ou client.';
comment on table public.trip_locations is 'Positions GPS envoyées pendant un trajet, par le chauffeur ou par le client.';


-- ---------------------------------------------------------------------
-- 2. Envoi de la position par le client
-- ---------------------------------------------------------------------
create or replace function public.client_post_location(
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
declare
  v_res public.reservations;
begin
  select * into v_res from public.reservations
  where id = p_reservation_id and client_id = auth.uid() and auth.uid() is not null;
  if v_res.id is null then
    raise exception 'Réservation introuvable';
  end if;
  if not (v_res.status = 'in_progress'
          or (v_res.status = 'confirmed' and v_res.start_at <= now() + interval '1 hour')) then
    raise exception 'Le partage de position est possible seulement pendant le trajet : il est arrêté.';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Position invalide';
  end if;
  -- Une position toutes les 3 secondes au plus (chauffeur et client confondus : même véhicule)
  if exists (
    select 1 from public.trip_locations
    where reservation_id = p_reservation_id and recorded_at > now() - interval '3 seconds'
  ) then
    return;
  end if;
  insert into public.trip_locations (reservation_id, lat, lng, accuracy, heading, speed, source)
  values (p_reservation_id, p_lat, p_lng, p_accuracy, p_heading, p_speed, 'client');
end;
$$;

revoke execute on function public.client_post_location(uuid, double precision, double precision, real, real, real) from public, anon;
grant execute on function public.client_post_location(uuid, double precision, double precision, real, real, real) to authenticated;


-- ---------------------------------------------------------------------
-- 3. Page de suivi (lien partagé) : + with_driver et source
--    (reprise de 20261202120000_trip_tracking.sql)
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

  -- Position visible pendant le trajet, et jusqu'à 1 h après la fin
  v_active := v_res.status in ('confirmed', 'in_progress')
              or (v_res.status = 'completed' and v_res.actual_end_at > now() - interval '1 hour');
  if not v_active then
    return jsonb_build_object('reference', v_res.reference, 'kind', v_res.kind, 'with_driver', v_res.with_driver,
                              'status', v_res.status, 'active', false);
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

  if v_res.with_driver then
    select split_part(p.full_name, ' ', 1) into v_driver from public.profiles p
    where p.id = case when v_res.driven_by_owner then v_vehicle.owner_id else v_res.driver_id end;
  end if;

  return jsonb_build_object(
    'reference', v_res.reference,
    'kind', v_res.kind,
    'with_driver', v_res.with_driver,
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
      'recorded_at', v_last.recorded_at, 'source', v_last.source) end,
    'trail', v_trail
  );
end;
$$;

revoke execute on function public.trip_tracking(uuid) from public;
grant execute on function public.trip_tracking(uuid) to anon, authenticated;
