-- =====================================================================
-- Système de matching chauffeur-client en temps réel
--
-- Flux :
--  1. Client place une demande de course (ride_requests)
--  2. Système envoie la demande aux chauffeurs proches (via notify)
--  3. Chauffeurs voient une notification et peuvent accept/decline
--  4. Premier chauffeur à accepter = course confirmée
--  5. Autres demandes sont rejetées automatiquement
-- =====================================================================

-- =====================================================================
-- 1. Table pour les demandes de course en temps réel
-- =====================================================================

create type public.ride_request_status as enum (
  'pending',      -- en attente de réponse des chauffeurs
  'accepted',     -- un chauffeur a accepté
  'rejected',     -- tous les chauffeurs ont refusé
  'cancelled',    -- client a annulé
  'expired'       -- timeout sans réponse
);

create table public.ride_requests (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references public.profiles (id) on delete cascade,
  model_id        uuid not null references public.vehicle_models (id) on delete restrict,

  -- Localisation et destination
  pickup_lat      double precision not null check (pickup_lat between -90 and 90),
  pickup_lng      double precision not null check (pickup_lng between -180 and 180),
  dropoff_lat     double precision not null check (dropoff_lat between -90 and 90),
  dropoff_lng     double precision not null check (dropoff_lng between -180 and 180),
  pickup_address  text not null,
  dropoff_address text,

  -- Détails de la course
  estimated_price integer not null check (estimated_price > 0),
  base_price      integer not null check (base_price > 0),
  currency_label  text default 'FCFA',

  -- Statut et timing
  status          public.ride_request_status not null default 'pending',
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null default now() + interval '5 minutes',
  accepted_at     timestamptz,
  accepted_by     uuid references public.profiles (id) on delete set null,

  -- Réservation associée (créée quand acceptée)
  reservation_id  uuid unique references public.reservations (id) on delete set null,

  created_by      uuid references public.profiles (id) on delete set null
);

comment on table public.ride_requests is 'Demandes de courses en temps réel : matching chauffeur-client';
create index on public.ride_requests (client_id);
create index on public.ride_requests (status, expires_at);
create index on public.ride_requests (created_at desc);

alter table public.ride_requests enable row level security;


-- =====================================================================
-- 2. Table pour les réponses des chauffeurs
-- =====================================================================

create type public.driver_response as enum ('accepted', 'declined', 'expired');

create table public.ride_request_responses (
  id              uuid primary key default gen_random_uuid(),
  request_id      uuid not null references public.ride_requests (id) on delete cascade,
  driver_id       uuid not null references public.profiles (id) on delete cascade,
  response        public.driver_response not null,
  responded_at    timestamptz not null default now(),

  unique (request_id, driver_id)
);

comment on table public.ride_request_responses is 'Réponses des chauffeurs aux demandes de course';
create index on public.ride_request_responses (request_id);
create index on public.ride_request_responses (driver_id);


-- =====================================================================
-- 3. Fonction pour créer une demande de course
-- =====================================================================

create or replace function public.create_ride_request(
  p_model_id uuid,
  p_pickup_lat double precision,
  p_pickup_lng double precision,
  p_dropoff_lat double precision,
  p_dropoff_lng double precision,
  p_pickup_address text,
  p_dropoff_address text,
  p_base_price integer,
  p_estimated_price integer default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_request_id uuid;
  v_estimated_price integer;
begin
  if auth.uid() is null then
    raise exception 'Non authentifié';
  end if;

  if not exists (select 1 from public.vehicle_models where id = p_model_id and is_active) then
    raise exception 'Véhicule invalide';
  end if;

  v_estimated_price := coalesce(p_estimated_price, p_base_price);

  insert into public.ride_requests (
    client_id, model_id,
    pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
    pickup_address, dropoff_address,
    base_price, estimated_price
  ) values (
    auth.uid(), p_model_id,
    p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng,
    p_pickup_address, p_dropoff_address,
    p_base_price, v_estimated_price
  )
  returning id into v_request_id;

  -- Notify drivers nearby
  perform pg_notify('ride_request', json_build_object(
    'request_id', v_request_id,
    'client_id', auth.uid(),
    'model_id', p_model_id,
    'pickup_lat', p_pickup_lat,
    'pickup_lng', p_pickup_lng
  )::text);

  return v_request_id;
end;
$$;

comment on function public.create_ride_request is 'Crée une demande de course et notifie les chauffeurs proches';
revoke execute on function public.create_ride_request(uuid, double precision, double precision, double precision, double precision, text, text, integer, integer) from public, anon;
grant execute on function public.create_ride_request(uuid, double precision, double precision, double precision, double precision, text, text, integer, integer) to authenticated;


-- =====================================================================
-- 4. Fonction pour obtenir les chauffeurs proches pour une demande
-- =====================================================================

create or replace function public.nearby_drivers_for_request(p_request_id uuid)
returns table (
  driver_id uuid,
  full_name text,
  avatar_url text,
  rating numeric,
  rides_count integer,
  vehicle_id uuid,
  vehicle_model text,
  vehicle_photo text,
  distance_km double precision,
  estimated_arrival_minutes integer
)
language sql stable security definer set search_path = ''
as $$
  select
    p.id,
    p.full_name,
    p.avatar_url,
    0::numeric,  -- Placeholder pour rating (à implémenter avec table reviews)
    (select count(*) from public.reservations where driver_id = p.id and status = 'completed')::integer,  -- Nombre de courses complétées
    v.id,
    (m.brand || ' ' || m.name),
    vp.url,
    public.distance_km(r.pickup_lat, r.pickup_lng, v.latitude, v.longitude),
    ceil(public.distance_km(r.pickup_lat, r.pickup_lng, v.latitude, v.longitude) / 25.0 * 60) + 2
  from public.ride_requests r
  join public.vehicles v on v.model_id = r.model_id
  join public.vehicle_models m on m.id = v.model_id
  left join public.vehicle_photos vp on vp.model_id = m.id and vp.position = 0
  join public.drivers d on d.profile_id = v.owner_id
  join public.profiles p on p.id = d.profile_id
  where r.id = p_request_id
    and v.status = 'available'
    and v.latitude is not null
    and v.longitude is not null
    and v.location_updated_at > now() - interval '5 minutes'
    and p.is_active
    and d.is_available
    and public.distance_km(r.pickup_lat, r.pickup_lng, v.latitude, v.longitude) <= 20
  order by public.distance_km(r.pickup_lat, r.pickup_lng, v.latitude, v.longitude) asc
  limit 15;
$$;

comment on function public.nearby_drivers_for_request is 'Récupère les chauffeurs proches pour une demande de course';
revoke execute on function public.nearby_drivers_for_request(uuid) from public, anon;
grant execute on function public.nearby_drivers_for_request(uuid) to authenticated;


-- =====================================================================
-- 5. Fonction pour l'acceptation d'une course par un chauffeur
-- =====================================================================

create or replace function public.driver_accept_ride_request(p_request_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_request public.ride_requests;
  v_reservation_id uuid;
  v_vehicle_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Non authentifié';
  end if;

  if not exists (select 1 from public.drivers where profile_id = auth.uid()) then
    raise exception 'Vous n''êtes pas chauffeur';
  end if;

  select * into v_request from public.ride_requests where id = p_request_id;
  if v_request.id is null then
    raise exception 'Demande introuvable';
  end if;

  if v_request.status != 'pending' then
    raise exception 'Cette demande n''est plus disponible';
  end if;

  if v_request.expires_at < now() then
    raise exception 'Cette demande a expiré';
  end if;

  -- Trouver le premier véhicule disponible du chauffeur du bon modèle
  select v.id into v_vehicle_id from public.vehicles v
  where v.model_id = v_request.model_id
    and v.owner_id = auth.uid()
    and v.status = 'available'
  limit 1;

  if v_vehicle_id is null then
    raise exception 'Aucun véhicule disponible';
  end if;

  -- Créer la réservation associée
  insert into public.reservations (
    kind, model_id, vehicle_id, driver_id, client_id,
    from_zone_id, to_zone_id,
    pickup_address, dropoff_address,
    contact_phone,
    start_at, duration_hours,
    base_price, total_price,
    status
  ) values (
    'ride',
    v_request.model_id,
    v_vehicle_id,
    auth.uid(),
    v_request.client_id,
    null, null,
    v_request.pickup_address,
    v_request.dropoff_address,
    null,
    now(),
    1,
    v_request.base_price,
    v_request.estimated_price,
    'confirmed'
  )
  returning id into v_reservation_id;

  -- Mettre à jour la demande
  update public.ride_requests
  set status = 'accepted',
      accepted_at = now(),
      accepted_by = auth.uid(),
      reservation_id = v_reservation_id
  where id = p_request_id;

  -- Enregistrer la réponse
  insert into public.ride_request_responses (request_id, driver_id, response)
  values (p_request_id, auth.uid(), 'accepted')
  on conflict do nothing;

  -- Rejeter automatiquement les autres demandes si le client en avait plusieurs
  update public.ride_requests
  set status = 'rejected'
  where client_id = v_request.client_id
    and id != p_request_id
    and status = 'pending'
    and created_at = v_request.created_at;

  return v_reservation_id;
end;
$$;

comment on function public.driver_accept_ride_request is 'Chauffeur accepte une demande de course';
revoke execute on function public.driver_accept_ride_request(uuid) from public, anon;
grant execute on function public.driver_accept_ride_request(uuid) to authenticated;


-- =====================================================================
-- 6. Fonction pour refuser une course
-- =====================================================================

create or replace function public.driver_decline_ride_request(p_request_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Non authentifié';
  end if;

  insert into public.ride_request_responses (request_id, driver_id, response)
  values (p_request_id, auth.uid(), 'declined')
  on conflict do nothing;
end;
$$;

revoke execute on function public.driver_decline_ride_request(uuid) from public, anon;
grant execute on function public.driver_decline_ride_request(uuid) to authenticated;


-- =====================================================================
-- 7. Fonction pour annuler une demande (client)
-- =====================================================================

create or replace function public.cancel_ride_request(p_request_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_request public.ride_requests;
begin
  if auth.uid() is null then
    raise exception 'Non authentifié';
  end if;

  select * into v_request from public.ride_requests where id = p_request_id;
  if v_request.id is null then
    raise exception 'Demande introuvable';
  end if;

  if v_request.client_id != auth.uid() then
    raise exception 'Accès refusé';
  end if;

  if v_request.status not in ('pending', 'expired') then
    raise exception 'Cette course ne peut pas être annulée';
  end if;

  update public.ride_requests
  set status = 'cancelled'
  where id = p_request_id;
end;
$$;

revoke execute on function public.cancel_ride_request(uuid) from public, anon;
grant execute on function public.cancel_ride_request(uuid) to authenticated;


-- =====================================================================
-- 8. Fonction pour obtenir le statut d'une demande
-- =====================================================================

create or replace function public.get_ride_request(p_request_id uuid)
returns table (
  id uuid,
  status public.ride_request_status,
  base_price integer,
  estimated_price integer,
  created_at timestamptz,
  expires_at timestamptz,
  accepted_by uuid,
  accepted_at timestamptz,
  reservation_id uuid,
  time_remaining_seconds integer
)
language sql stable security definer set search_path = ''
as $$
  select
    r.id,
    r.status,
    r.base_price,
    r.estimated_price,
    r.created_at,
    r.expires_at,
    r.accepted_by,
    r.accepted_at,
    r.reservation_id,
    extract(epoch from (r.expires_at - now()))::integer
  from public.ride_requests r
  where r.id = p_request_id
    and (r.client_id = auth.uid() or exists (
      select 1 from public.drivers d
      where d.profile_id = auth.uid()
    ));
$$;

revoke execute on function public.get_ride_request(uuid) from public, anon;
grant execute on function public.get_ride_request(uuid) to authenticated;


-- =====================================================================
-- 9. Trigger pour expirer les demandes
-- =====================================================================

create or replace function public.expire_old_ride_requests()
returns void
language sql
as $$
  update public.ride_requests
  set status = 'expired'
  where status = 'pending'
    and expires_at < now();
$$;

comment on function public.expire_old_ride_requests is 'Expire les demandes de course anciennes (à appeler périodiquement)';
