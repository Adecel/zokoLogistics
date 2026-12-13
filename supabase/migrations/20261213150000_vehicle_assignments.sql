-- =====================================================================
-- Gestion de l'assignation chauffeur ↔ véhicule (1:1 à la fois)
--
-- Chaque chauffeur ne peut conduire qu'UN seul véhicule à la fois
-- Le gérant peut réassigner un chauffeur à un autre véhicule
-- =====================================================================

-- =====================================================================
-- 1. Table pour l'assignation chauffeur ↔ véhicule
-- =====================================================================

create table public.vehicle_assignments (
  id              uuid primary key default gen_random_uuid(),
  vehicle_id      uuid not null references public.vehicles (id) on delete cascade,
  driver_id       uuid not null references public.drivers (profile_id) on delete cascade,

  -- Timestamps
  assigned_at     timestamptz not null default now(),
  unassigned_at   timestamptz,

  -- Notes (raison du changement, etc.)
  notes           text,

  created_by      uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

comment on table public.vehicle_assignments is 'Assignation de chauffeur à un véhicule (1:1 à la fois)';
create index on public.vehicle_assignments (driver_id, unassigned_at);
create index on public.vehicle_assignments (vehicle_id, unassigned_at);
create index on public.vehicle_assignments (assigned_at desc);

-- Indexes uniques partiels : garantir 1 assignation active par chauffeur et par véhicule
create unique index vehicle_assignments_one_active_per_driver
  on public.vehicle_assignments (driver_id)
  where unassigned_at is null;

create unique index vehicle_assignments_one_active_per_vehicle
  on public.vehicle_assignments (vehicle_id)
  where unassigned_at is null;

alter table public.vehicle_assignments enable row level security;

create trigger set_updated_at before update on public.vehicle_assignments
  for each row execute function public.set_updated_at();


-- =====================================================================
-- 2. Fonction pour assigner un chauffeur à un véhicule
-- =====================================================================

create or replace function public.assign_driver_to_vehicle(
  p_vehicle_id uuid,
  p_driver_id uuid,
  p_notes text default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_assignment_id uuid;
  v_old_assignment_id uuid;
begin
  if not public.is_staff() then
    raise exception 'Action réservée au gérant et à l''administrateur';
  end if;

  if not exists (select 1 from public.vehicles where id = p_vehicle_id) then
    raise exception 'Véhicule introuvable';
  end if;

  if not exists (select 1 from public.drivers where profile_id = p_driver_id) then
    raise exception 'Chauffeur introuvable';
  end if;

  -- Désassigner le chauffeur de son véhicule actuel (s'il en a un)
  select id into v_old_assignment_id from public.vehicle_assignments
  where driver_id = p_driver_id and unassigned_at is null;

  if v_old_assignment_id is not null then
    update public.vehicle_assignments
    set unassigned_at = now()
    where id = v_old_assignment_id;
  end if;

  -- Désassigner les autres chauffeurs de ce véhicule
  update public.vehicle_assignments
  set unassigned_at = now()
  where vehicle_id = p_vehicle_id and unassigned_at is null;

  -- Créer la nouvelle assignation
  insert into public.vehicle_assignments (vehicle_id, driver_id, notes, created_by)
  values (p_vehicle_id, p_driver_id, p_notes, auth.uid())
  returning id into v_assignment_id;

  return v_assignment_id;
end;
$$;

comment on function public.assign_driver_to_vehicle is 'Assigne un chauffeur à un véhicule (désassigne automatiquement l''ancienne assignation)';
revoke execute on function public.assign_driver_to_vehicle(uuid, uuid, text) from public, anon;
grant execute on function public.assign_driver_to_vehicle(uuid, uuid, text) to authenticated;


-- =====================================================================
-- 3. Fonction pour désassigner un chauffeur
-- =====================================================================

create or replace function public.unassign_driver_from_vehicle(p_assignment_id uuid, p_notes text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_assignment public.vehicle_assignments;
begin
  if not public.is_staff() then
    raise exception 'Action réservée au gérant et à l''administrateur';
  end if;

  select * into v_assignment from public.vehicle_assignments where id = p_assignment_id;
  if v_assignment.id is null then
    raise exception 'Assignation introuvable';
  end if;

  if v_assignment.unassigned_at is not null then
    raise exception 'Cette assignation est déjà terminée';
  end if;

  update public.vehicle_assignments
  set unassigned_at = now(),
      notes = coalesce(p_notes, notes)
  where id = p_assignment_id;
end;
$$;

comment on function public.unassign_driver_from_vehicle is 'Désassigne un chauffeur d''un véhicule';
revoke execute on function public.unassign_driver_from_vehicle(uuid, text) from public, anon;
grant execute on function public.unassign_driver_from_vehicle(uuid, text) to authenticated;


-- =====================================================================
-- 4. Fonction pour obtenir l'assignation active d'un chauffeur
-- =====================================================================

create or replace function public.get_driver_assignment(p_driver_id uuid)
returns table (
  id uuid,
  vehicle_id uuid,
  vehicle_model text,
  plate_number text,
  color text,
  assigned_at timestamptz,
  hours_assigned integer
)
language sql stable security definer set search_path = ''
as $$
  select
    a.id,
    a.vehicle_id,
    (m.brand || ' ' || m.name),
    v.plate_number,
    v.color,
    a.assigned_at,
    extract(epoch from (now() - a.assigned_at)) / 3600 | 0
  from public.vehicle_assignments a
  join public.vehicles v on v.id = a.vehicle_id
  join public.vehicle_models m on m.id = v.model_id
  where a.driver_id = p_driver_id and a.unassigned_at is null;
$$;

comment on function public.get_driver_assignment is 'Récupère l''assignation active du chauffeur';
revoke execute on function public.get_driver_assignment(uuid) from public, anon;
grant execute on function public.get_driver_assignment(uuid) to authenticated;


-- =====================================================================
-- 5. Fonction pour obtenir l'assignation active d'un véhicule
-- =====================================================================

create or replace function public.get_vehicle_assignment(p_vehicle_id uuid)
returns table (
  id uuid,
  driver_id uuid,
  full_name text,
  license_number text,
  assigned_at timestamptz,
  hours_assigned integer
)
language sql stable security definer set search_path = ''
as $$
  select
    a.id,
    a.driver_id,
    p.full_name,
    d.license_number,
    a.assigned_at,
    extract(epoch from (now() - a.assigned_at)) / 3600 | 0
  from public.vehicle_assignments a
  join public.drivers d on d.profile_id = a.driver_id
  join public.profiles p on p.id = d.profile_id
  where a.vehicle_id = p_vehicle_id and a.unassigned_at is null;
$$;

comment on function public.get_vehicle_assignment is 'Récupère l''assignation active du véhicule';
revoke execute on function public.get_vehicle_assignment(uuid) from public, anon;
grant execute on function public.get_vehicle_assignment(uuid) to authenticated;


-- =====================================================================
-- 6. Fonction pour lister l'historique des assignations
-- =====================================================================

create or replace function public.list_vehicle_assignments(
  p_vehicle_id uuid default null,
  p_driver_id uuid default null,
  p_limit integer default 50
)
returns table (
  id uuid,
  vehicle_id uuid,
  vehicle_model text,
  driver_id uuid,
  driver_name text,
  assigned_at timestamptz,
  unassigned_at timestamptz,
  duration_hours integer,
  notes text
)
language sql stable security definer set search_path = ''
as $$
  select
    a.id,
    a.vehicle_id,
    (m.brand || ' ' || m.name),
    a.driver_id,
    p.full_name,
    a.assigned_at,
    a.unassigned_at,
    case when a.unassigned_at is not null
      then extract(epoch from (a.unassigned_at - a.assigned_at)) / 3600 | 0
      else extract(epoch from (now() - a.assigned_at)) / 3600 | 0
    end,
    a.notes
  from public.vehicle_assignments a
  join public.vehicles v on v.id = a.vehicle_id
  join public.vehicle_models m on m.id = v.model_id
  join public.drivers d on d.profile_id = a.driver_id
  join public.profiles p on p.id = d.profile_id
  where (p_vehicle_id is null or a.vehicle_id = p_vehicle_id)
    and (p_driver_id is null or a.driver_id = p_driver_id)
  order by a.assigned_at desc
  limit p_limit;
$$;

comment on function public.list_vehicle_assignments is 'Liste les assignations (actuelles et passées) filtrées par véhicule/chauffeur';
revoke execute on function public.list_vehicle_assignments(uuid, uuid, integer) from public, anon;
grant execute on function public.list_vehicle_assignments(uuid, uuid, integer) to authenticated;
