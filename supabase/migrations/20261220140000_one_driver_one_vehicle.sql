-- =====================================================================
-- 1 chauffeur = 1 véhicule
--
--  - Le gérant attribue UN véhicule à chaque chauffeur Zoko
--    (manager_assign_vehicle) ; un véhicule n'a qu'un chauffeur.
--    Réattribuer un véhicule déjà pris laisse l'ancien chauffeur sans véhicule.
--  - À signaler (fleet_pairing_issues) :
--     * chauffeur Zoko actif sans véhicule : il ne reçoit aucune course ;
--     * véhicule actif sans chauffeur : il n'est jamais proposé (sauf s'il est
--       conduit par son propriétaire partenaire). Le gérant lui attribue un
--       chauffeur ou le rend inactif (statut « Hors service »).
--  - Passage au 1:1 : chaque chauffeur garde le véhicule qu'il a conduit le
--    plus récemment (si un autre chauffeur ne l'a pas conduit plus récemment) ;
--    les autres habilitations sont retirées. Ceux qui n'ont rien sont signalés.
--  - Les accès chauffeur des partenaires conduisent toujours les véhicules de
--    leur partenaire (inchangé).
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Passage au 1:1
-- ---------------------------------------------------------------------
do $$
declare
  v_pair record;
begin
  create temporary table keep_pairs (driver_id uuid primary key, vehicle_id uuid unique) on commit drop;

  -- Couples (chauffeur, véhicule) habilités, du plus récemment conduit au plus ancien
  for v_pair in
    select dv.driver_id, dv.vehicle_id,
           (select max(r.start_at) from public.reservations r
            where r.driver_id = dv.driver_id and r.vehicle_id = dv.vehicle_id
              and r.status in ('confirmed', 'in_progress', 'completed')) as last_drive
    from public.driver_vehicles dv
    order by last_drive desc nulls last
  loop
    exit when v_pair.last_drive is null;  -- jamais conduit : pas de choix arbitraire
    insert into keep_pairs values (v_pair.driver_id, v_pair.vehicle_id) on conflict do nothing;
  end loop;

  -- Chauffeur qui n'a qu'un seul véhicule possible, lui-même sans autre chauffeur : on le garde
  insert into keep_pairs
  select dv.driver_id, dv.vehicle_id
  from public.driver_vehicles dv
  where (select count(*) from public.driver_vehicles x where x.driver_id = dv.driver_id) = 1
    and (select count(*) from public.driver_vehicles x where x.vehicle_id = dv.vehicle_id) = 1
  on conflict do nothing;

  delete from public.driver_vehicles dv
  where not exists (select 1 from keep_pairs k where k.driver_id = dv.driver_id and k.vehicle_id = dv.vehicle_id);
end;
$$;

create unique index driver_vehicles_one_per_driver on public.driver_vehicles (driver_id);
create unique index driver_vehicles_one_per_vehicle on public.driver_vehicles (vehicle_id);
comment on table public.driver_vehicles is 'Véhicule attribué à un chauffeur Zoko : un seul véhicule par chauffeur, un seul chauffeur par véhicule.';


-- ---------------------------------------------------------------------
-- 2. Le gérant attribue / retire le véhicule d'un chauffeur
-- ---------------------------------------------------------------------
create or replace function public.manager_assign_vehicle(p_driver_id uuid, p_vehicle_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_vehicle  public.vehicles;
  v_previous uuid;
  v_label    text;
begin
  if not public.is_manager() then
    raise exception 'Réservé au gérant';
  end if;
  if not exists (select 1 from public.drivers where profile_id = p_driver_id and partner_id is null) then
    raise exception 'Chauffeur Zoko introuvable';
  end if;
  select * into v_vehicle from public.vehicles where id = p_vehicle_id;
  if v_vehicle.id is null then
    raise exception 'Véhicule introuvable';
  end if;
  if v_vehicle.drive_mode = 'owner' then
    raise exception 'Ce véhicule est toujours conduit par son propriétaire : il ne peut pas être attribué à un chauffeur Zoko.';
  end if;
  if exists (select 1 from public.driver_vehicles where driver_id = p_driver_id and vehicle_id = p_vehicle_id) then
    return;
  end if;

  -- Le véhicule change de chauffeur : l'ancien est prévenu (il se retrouve sans véhicule)
  select driver_id into v_previous from public.driver_vehicles where vehicle_id = p_vehicle_id;
  delete from public.driver_vehicles where vehicle_id = p_vehicle_id or driver_id = p_driver_id;
  insert into public.driver_vehicles (driver_id, vehicle_id) values (p_driver_id, p_vehicle_id);

  select m.brand || ' ' || m.name || ' · ' || v_vehicle.plate_number into v_label
  from public.vehicle_models m where m.id = v_vehicle.model_id;

  insert into public.notifications (user_id, type, title, body)
  values (p_driver_id, 'reservation_updated', 'Véhicule attribué',
          'Zoko vous a attribué le véhicule ' || coalesce(v_label, v_vehicle.plate_number) || '.');
  if v_previous is not null and v_previous <> p_driver_id then
    insert into public.notifications (user_id, type, title, body)
    values (v_previous, 'reservation_updated', 'Véhicule retiré',
            'Le véhicule ' || coalesce(v_label, v_vehicle.plate_number)
            || ' a été attribué à un autre chauffeur. Contactez votre gérant pour en recevoir un autre.');
  end if;
end;
$$;
revoke execute on function public.manager_assign_vehicle(uuid, uuid) from public, anon;
grant execute on function public.manager_assign_vehicle(uuid, uuid) to authenticated;

create or replace function public.manager_unassign_vehicle(p_driver_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_manager() then
    raise exception 'Réservé au gérant';
  end if;
  delete from public.driver_vehicles where driver_id = p_driver_id;
  if found then
    insert into public.notifications (user_id, type, title, body)
    values (p_driver_id, 'reservation_updated', 'Véhicule retiré',
            'Vous n''avez plus de véhicule attribué. Contactez votre gérant.');
  end if;
end;
$$;
revoke execute on function public.manager_unassign_vehicle(uuid) from public, anon;
grant execute on function public.manager_unassign_vehicle(uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 3. À signaler : chauffeurs sans véhicule, véhicules sans chauffeur
-- ---------------------------------------------------------------------
create or replace function public.fleet_pairing_issues()
returns table (
  kind text,          -- 'driver_without_vehicle' | 'vehicle_without_driver'
  id uuid,            -- profile_id du chauffeur ou id du véhicule
  label text,
  detail text,
  model_id uuid
)
language sql stable security definer set search_path = ''
as $$
  select 'driver_without_vehicle', d.profile_id, p.full_name,
         coalesce(p.phone, '') || case when d.is_available then '' else ' · indisponible' end,
         null::uuid
  from public.drivers d
  join public.profiles p on p.id = d.profile_id
  where public.is_staff()
    and d.partner_id is null and p.is_active and p.role = 'driver'
    and p.full_name <> 'Compte supprimé'
    and not exists (select 1 from public.driver_vehicles dv where dv.driver_id = d.profile_id)

  union all

  select 'vehicle_without_driver', v.id, m.brand || ' ' || m.name || ' · ' || v.plate_number,
         v.city || case when v.owner_id is not null then ' · véhicule partenaire' else '' end,
         v.model_id
  from public.vehicles v
  join public.vehicle_models m on m.id = v.model_id
  where public.is_staff()
    and v.status = 'available'
    -- conduit par son propriétaire partenaire : il a déjà un chauffeur
    and not (v.owner_id is not null and v.drive_mode in ('owner', 'either'))
    and not exists (select 1 from public.driver_vehicles dv where dv.vehicle_id = v.id)
  order by 1, 3
$$;
revoke execute on function public.fleet_pairing_issues() from public, anon;
grant execute on function public.fleet_pairing_issues() to authenticated;


-- ---------------------------------------------------------------------
-- 4. Chauffeur : mon véhicule (espace chauffeur)
-- ---------------------------------------------------------------------
create or replace function public.my_vehicle()
returns table (vehicle_id uuid, label text, plate_number text, status public.vehicle_status, is_partner_driver boolean)
language sql stable security definer set search_path = ''
as $$
  select v.id, m.brand || ' ' || m.name, v.plate_number, v.status, d.partner_id is not null
  from public.drivers d
  left join public.driver_vehicles dv on dv.driver_id = d.profile_id
  left join public.vehicles v on v.id = dv.vehicle_id
  left join public.vehicle_models m on m.id = v.model_id
  where d.profile_id = auth.uid()
$$;
revoke execute on function public.my_vehicle() from public, anon;
grant execute on function public.my_vehicle() to authenticated;
