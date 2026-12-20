-- =====================================================================
-- Écran de commande : les chauffeurs disponibles près du client
--
--  Pour le véhicule proposé (même prix), la liste des chauffeurs en ligne
--  et libres, du plus proche au plus éloigné, avec leur temps d'arrivée.
--  C'est l'ordre dans lequel la course leur sera proposée (le plus proche
--  d'abord) : le client ne choisit pas, il voit qui va recevoir sa demande.
--  Seuls le prénom, le véhicule (sans plaque) et la position sont montrés.
-- =====================================================================

create or replace function public.ride_nearby_drivers(
  p_model_id uuid,
  p_from uuid,
  p_lat double precision default null,
  p_lng double precision default null,
  p_minutes integer default 60
)
returns table (
  position_rank integer,
  driver_first_name text,
  avatar_url text,
  vehicle_label text,
  vehicle_color text,
  proximity_km double precision,
  eta_minutes integer,
  driver_lat double precision,
  driver_lng double precision,
  driver_place text
)
language sql stable security definer set search_path = ''
as $$
  with c as (
    -- un chauffeur = une ligne (un partenaire peut avoir plusieurs véhicules)
    select distinct on (x.position_driver) x.*
    from public.ride_candidates(
      p_model_id, now(), now() + make_interval(mins => greatest(15, coalesce(p_minutes, 60))),
      (select f.city from public.ride_zones f where f.id = p_from),
      null, null, p_lat, p_lng, p_from) x
    where x.position_driver is not null
      and (x.proximity_km is null
           or public.pickup_eta_minutes(x.proximity_km) <= coalesce((public.setting('ride_max_pickup_minutes'))::integer, 15))
    order by x.position_driver, x.rank
  )
  select
    (row_number() over (order by c.rank))::integer,
    split_part(p.full_name, ' ', 1),
    p.avatar_url,
    m.brand || ' ' || m.name,
    v.color,
    c.proximity_km,
    public.pickup_eta_minutes(c.proximity_km),
    case when d.gps_at > now() - public.driver_position_max_age() then d.gps_lat end,
    case when d.gps_at > now() - public.driver_position_max_age() then d.gps_lng end,
    case when d.landmark_at > now() - public.driver_position_max_age() then coalesce(pl.name, z.name) end
  from c
  join public.drivers d on d.profile_id = c.position_driver
  join public.profiles p on p.id = d.profile_id
  join public.vehicles v on v.id = c.vehicle_id
  join public.vehicle_models m on m.id = v.model_id
  left join public.ride_places pl on pl.id = d.landmark_place_id
  left join public.ride_zones z on z.id = d.landmark_zone_id
  where auth.uid() is not null
  order by c.rank
  limit 10
$$;

revoke execute on function public.ride_nearby_drivers(uuid, uuid, double precision, double precision, integer) from public, anon;
grant execute on function public.ride_nearby_drivers(uuid, uuid, double precision, double precision, integer) to authenticated;


-- ---------------------------------------------------------------------
-- Chauffeur : la proposition montre aussi la remarque du client (bagages,
-- passagers…) pour accepter ou refuser en connaissance de cause
-- (reprise de 20261220130000_driver_refuse_reassign.sql)
-- ---------------------------------------------------------------------
drop function if exists public.driver_ride_offer();
create function public.driver_ride_offer()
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
  client_first_name text,
  client_notes text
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
           split_part(c.full_name, ' ', 1),
           r.client_notes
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

revoke execute on function public.driver_ride_offer() from public, anon;
grant execute on function public.driver_ride_offer() to authenticated;
