-- =====================================================================
-- Courses immédiates par localisation GPS
--
-- Permet aux clients de voir les véhicules disponibles proches de leur
-- localisation actuelle, triés par distance (style Bolt/inDriver).
--
-- - Stocke la position GPS de chaque véhicule disponible
-- - Fonction pour récupérer les véhicules proches du client
-- - Fonction pour mettre à jour la position d'un véhicule
-- =====================================================================

-- =====================================================================
-- 1. Ajouter colonnes GPS à la table vehicles
-- =====================================================================

alter table public.vehicles
  add column latitude double precision check (latitude between -90 and 90),
  add column longitude double precision check (longitude between -180 and 180),
  add column location_updated_at timestamptz;

comment on column public.vehicles.latitude is 'Position GPS du véhicule (pour courses immédiates).';
comment on column public.vehicles.longitude is 'Position GPS du véhicule (pour courses immédiates).';
comment on column public.vehicles.location_updated_at is 'Dernière mise à jour de la position GPS.';

-- Index pour les requêtes spatiales (localisation proche)
create index on public.vehicles (latitude, longitude)
  where latitude is not null and longitude is not null;


-- =====================================================================
-- 2. Fonction pour calculer la distance entre deux points GPS
-- Utilise la formule de Haversine (en km)
-- =====================================================================

create or replace function public.distance_km(
  lat1 double precision,
  lng1 double precision,
  lat2 double precision,
  lng2 double precision
)
returns double precision
language sql stable
as $$
  select 6371.0 * acos(
    cos(radians(90 - lat1)) * cos(radians(90 - lat2)) +
    sin(radians(90 - lat1)) * sin(radians(90 - lat2)) * cos(radians(lng1 - lng2))
  );
$$;

comment on function public.distance_km is 'Calcule la distance en km entre deux coordonnées GPS (formule Haversine).';


-- =====================================================================
-- 3. Fonction pour mettre à jour la position d'un véhicule
-- =====================================================================

create or replace function public.update_vehicle_location(
  p_vehicle_id uuid,
  p_latitude double precision,
  p_longitude double precision
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_vehicle public.vehicles;
begin
  if p_latitude is null or p_longitude is null then
    raise exception 'Position GPS invalide';
  end if;
  if p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
    raise exception 'Position GPS hors limites';
  end if;

  select * into v_vehicle from public.vehicles where id = p_vehicle_id;
  if v_vehicle.id is null then
    raise exception 'Véhicule introuvable';
  end if;

  -- Seul le propriétaire du véhicule (partenaire) ou l'équipe peut mettre à jour
  if v_vehicle.owner_id is not null and v_vehicle.owner_id <> auth.uid() and not public.is_staff() then
    raise exception 'Non autorisé';
  end if;

  update public.vehicles
    set latitude = p_latitude,
        longitude = p_longitude,
        location_updated_at = now()
    where id = p_vehicle_id;
end;
$$;

comment on function public.update_vehicle_location is 'Met à jour la position GPS d''un véhicule (partenaire ou équipe).';

revoke execute on function public.update_vehicle_location(uuid, double precision, double precision) from public, anon;
grant execute on function public.update_vehicle_location(uuid, double precision, double precision) to authenticated;


-- =====================================================================
-- 4. Fonction pour récupérer les véhicules disponibles proches du client
-- =====================================================================

create or replace function public.nearby_vehicles_for_ride(
  p_client_latitude double precision,
  p_client_longitude double precision,
  p_model_id uuid,
  p_max_distance_km double precision default 50
)
returns table (
  id uuid,
  model_id uuid,
  brand text,
  model_name text,
  plate_number text,
  color text,
  seats smallint,
  photos text[],
  latitude double precision,
  longitude double precision,
  distance_km double precision,
  owner_id uuid,
  available_now boolean
)
language sql stable security definer set search_path = ''
as $$
  select
    v.id,
    v.model_id,
    m.brand,
    m.name,
    v.plate_number,
    v.color,
    m.seats,
    array_agg(vp.url order by vp.position),
    v.latitude,
    v.longitude,
    public.distance_km(p_client_latitude, p_client_longitude, v.latitude, v.longitude),
    v.owner_id,
    v.available_now
  from public.vehicles v
  join public.vehicle_models m on m.id = v.model_id
  left join public.vehicle_photos vp on vp.model_id = m.id
  where v.model_id = p_model_id
    and v.status = 'available'
    and v.latitude is not null
    and v.longitude is not null
    and v.location_updated_at > now() - interval '5 minutes'  -- position récente
    and public.distance_km(p_client_latitude, p_client_longitude, v.latitude, v.longitude) <= p_max_distance_km
    -- Vérifier disponibilité du véhicule (Zoko ou partenaire disponible maintenant)
    and (v.owner_id is null or (
      exists (select 1 from public.partners p
              join public.profiles pr on pr.id = p.profile_id
              where p.profile_id = v.owner_id and p.status = 'approved' and pr.is_active)
      and v.available_now
    ))
  group by v.id, v.model_id, m.brand, m.name, v.plate_number, v.color, m.seats, v.latitude, v.longitude, v.owner_id, v.available_now
  order by public.distance_km(p_client_latitude, p_client_longitude, v.latitude, v.longitude) asc;
$$;

comment on function public.nearby_vehicles_for_ride is 'Récupère les véhicules disponibles proches du client, triés par distance.';

revoke execute on function public.nearby_vehicles_for_ride(double precision, double precision, uuid, double precision) from public, anon;
grant execute on function public.nearby_vehicles_for_ride(double precision, double precision, uuid, double precision) to authenticated;


-- =====================================================================
-- 5. Fonction pour obtenir les véhicules proches sans filtrer par modèle
-- (Utile pour afficher les options disponibles proches)
-- =====================================================================

create or replace function public.nearby_available_vehicles(
  p_client_latitude double precision,
  p_client_longitude double precision,
  p_max_distance_km double precision default 50
)
returns table (
  id uuid,
  model_id uuid,
  brand text,
  model_name text,
  plate_number text,
  color text,
  seats smallint,
  photos text[],
  latitude double precision,
  longitude double precision,
  distance_km double precision,
  owner_id uuid,
  available_now boolean
)
language sql stable security definer set search_path = ''
as $$
  select
    v.id,
    v.model_id,
    m.brand,
    m.name,
    v.plate_number,
    v.color,
    m.seats,
    array_agg(vp.url order by vp.position),
    v.latitude,
    v.longitude,
    public.distance_km(p_client_latitude, p_client_longitude, v.latitude, v.longitude),
    v.owner_id,
    v.available_now
  from public.vehicles v
  join public.vehicle_models m on m.id = v.model_id
  left join public.vehicle_photos vp on vp.model_id = m.id
  where v.status = 'available'
    and v.latitude is not null
    and v.longitude is not null
    and v.location_updated_at > now() - interval '5 minutes'
    and public.distance_km(p_client_latitude, p_client_longitude, v.latitude, v.longitude) <= p_max_distance_km
    and (v.owner_id is null or (
      exists (select 1 from public.partners p
              join public.profiles pr on pr.id = p.profile_id
              where p.profile_id = v.owner_id and p.status = 'approved' and pr.is_active)
      and v.available_now
    ))
  group by v.id, v.model_id, m.brand, m.name, v.plate_number, v.color, m.seats, v.latitude, v.longitude, v.owner_id, v.available_now
  order by public.distance_km(p_client_latitude, p_client_longitude, v.latitude, v.longitude) asc;
$$;

comment on function public.nearby_available_vehicles is 'Récupère tous les véhicules disponibles proches du client, triés par distance.';

revoke execute on function public.nearby_available_vehicles(double precision, double precision, double precision) from public, anon;
grant execute on function public.nearby_available_vehicles(double precision, double precision, double precision) to authenticated;
