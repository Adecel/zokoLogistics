-- =====================================================================
-- Pénalité d'annulation tardive (courses)
--
--  - Le client qui annule une COURSE alors que son chauffeur est à
--    5 min ou moins (ou déjà arrivé) reçoit une pénalité de 500 FCFA,
--    ajoutée au prix de sa prochaine course.
--  - « À 5 min » : distance GPS entre la dernière position du chauffeur
--    (trip_locations, moins de 3 min) et la position du client quand il a
--    commandé (reservations.pickup_lat/lng), à 25 km/h en ville. Sans
--    position du client (adresse tapée, GPS refusé) ou sans position
--    récente du chauffeur : seulement si le chauffeur est déjà arrivé.
--  - Montant et seuil : Paramètres > Courses immédiates
--    (ride_late_cancel_penalty, ride_late_cancel_minutes), modifiables par
--    le gérant.
--  - Le gérant (ou l'admin) peut changer le montant d'une pénalité ou
--    l'annuler, depuis la fiche du client. L'agent la voit seulement.
--  - Appliquée : une ligne de frais (reservation_charges) sur la course
--    suivante ; amount_due l'inclut. Si cette course est annulée, refusée
--    ou le client absent, la pénalité revient « en attente » pour la
--    suivante.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Position GPS du client à la commande
-- ---------------------------------------------------------------------
alter table public.reservations
  add column pickup_lat double precision check (pickup_lat between -90 and 90),
  add column pickup_lng double precision check (pickup_lng between -180 and 180),
  add constraint reservations_pickup_coords check ((pickup_lat is null) = (pickup_lng is null));
comment on column public.reservations.pickup_lat is 'Course : position GPS du client quand il a commandé (pour l''arrivée du chauffeur).';


-- ---------------------------------------------------------------------
-- 2. Paramètres
-- ---------------------------------------------------------------------
insert into public.app_settings (key, value, description, is_public) values
  ('ride_late_cancel_penalty', '500'::jsonb,
   'Pénalité d''annulation tardive (FCFA), ajoutée à la prochaine course du client', true),
  ('ride_late_cancel_minutes', '5'::jsonb,
   'Annulation tardive : chauffeur à ce nombre de minutes ou moins du client (ou arrivé)', true)
on conflict (key) do nothing;


-- ---------------------------------------------------------------------
-- 3. Distance et temps d'arrivée du chauffeur
-- ---------------------------------------------------------------------
create or replace function public.geo_distance_km(p_lat1 double precision, p_lng1 double precision,
                                                  p_lat2 double precision, p_lng2 double precision)
returns double precision
language sql immutable set search_path = ''
as $$
  select 6371 * 2 * asin(sqrt(
    power(sin(radians(p_lat2 - p_lat1) / 2), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2)))
$$;

-- Minutes pour que le chauffeur rejoigne le client (null : inconnu)
create or replace function public.driver_eta_minutes(p_reservation_id uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select ceil(public.geo_distance_km(r.pickup_lat, r.pickup_lng, l.lat, l.lng) / 25.0 * 60)::integer
  from public.reservations r
  join lateral (
    select t.lat, t.lng from public.trip_locations t
    where t.reservation_id = r.id and t.recorded_at > now() - interval '3 minutes'
    order by t.recorded_at desc limit 1
  ) l on true
  where r.id = p_reservation_id and r.pickup_lat is not null
$$;

revoke execute on function public.driver_eta_minutes(uuid) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 4. Pénalités
-- ---------------------------------------------------------------------
create type public.penalty_status as enum (
  'pending',   -- sera ajoutée à la prochaine course
  'applied',   -- ajoutée à une course (frais)
  'waived'     -- annulée par le gérant
);

create table public.client_penalties (
  id                      uuid primary key default gen_random_uuid(),
  client_id               uuid not null references public.profiles (id) on delete cascade,
  reservation_id          uuid unique references public.reservations (id) on delete set null,  -- course annulée
  amount                  integer not null check (amount > 0),
  status                  public.penalty_status not null default 'pending',
  eta_minutes             integer,   -- chauffeur à … min au moment de l'annulation (0 = arrivé)
  applied_reservation_id  uuid references public.reservations (id) on delete set null,
  charge_id               uuid references public.reservation_charges (id) on delete set null,
  waived_by               uuid references public.profiles (id) on delete set null,
  waived_at               timestamptz,
  waive_reason            text,
  updated_by              uuid references public.profiles (id) on delete set null,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
comment on table public.client_penalties is 'Pénalités d''annulation tardive des clients, ajoutées à leur prochaine course.';
create index on public.client_penalties (client_id, status);
create index on public.client_penalties (applied_reservation_id);

create trigger set_updated_at before update on public.client_penalties
  for each row execute function public.set_updated_at();

alter table public.client_penalties enable row level security;
-- Le client voit les siennes ; l'équipe (gérant, agent, Finance, admin) les voit toutes.
-- Écriture : uniquement par les fonctions ci-dessous.
create policy "penalties: lecture" on public.client_penalties
  for select to authenticated using (client_id = auth.uid() or public.can_view_finance());
grant select on public.client_penalties to authenticated;

-- L'agent reste en lecture seule (cf. 20261216130000_agent_read_only.sql)
select public.add_agent_read_only_lock('client_penalties');


-- ---------------------------------------------------------------------
-- 5. Annulation par le client → pénalité ; course qui n'a pas lieu →
--    ses pénalités reviennent « en attente »
-- ---------------------------------------------------------------------
-- Annulation tardive ? Règle appliquée à l'état AVANT l'annulation :
-- chauffeur arrivé, ou parti et à ride_late_cancel_minutes ou moins
create or replace function public.late_cancel_check_row(p_res public.reservations)
returns table (late boolean, eta_minutes integer, amount integer)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_eta     integer;
  v_minutes integer := coalesce((public.setting('ride_late_cancel_minutes'))::integer, 5);
  v_amount  integer := coalesce((public.setting('ride_late_cancel_penalty'))::integer, 500);
begin
  if p_res.kind <> 'ride' or p_res.status not in ('pending', 'confirmed') or v_amount <= 0 then
    return query select false, null::integer, v_amount;
    return;
  end if;
  if p_res.driver_arrived_at is not null then
    return query select true, 0, v_amount;
    return;
  end if;
  if p_res.driver_en_route_at is null then
    return query select false, null::integer, v_amount;
    return;
  end if;
  v_eta := public.driver_eta_minutes(p_res.id);
  return query select coalesce(v_eta <= v_minutes, false), v_eta, v_amount;
end;
$$;
revoke execute on function public.late_cancel_check_row(public.reservations) from public, anon, authenticated;

create or replace function public.reservations_late_cancel()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_check  record;
  v_cur    text := coalesce(public.setting('currency_label') #>> '{}', 'FCFA');
begin
  if new.status = old.status then
    return null;
  end if;

  -- La course n'a pas lieu : ses pénalités repartent sur la suivante
  if new.status in ('cancelled', 'rejected', 'no_show') then
    delete from public.reservation_charges c
    using public.client_penalties p
    where p.applied_reservation_id = new.id and p.status = 'applied' and c.id = p.charge_id;
    update public.client_penalties
       set status = 'pending', applied_reservation_id = null, charge_id = null
     where applied_reservation_id = new.id and status = 'applied';
  end if;

  -- Annulée par le client alors que le chauffeur est tout près
  if new.status = 'cancelled' and new.kind = 'ride' and auth.uid() = new.client_id then
    select * into v_check from public.late_cancel_check_row(old);
    if v_check.late then
      insert into public.client_penalties (client_id, reservation_id, amount, eta_minutes)
      values (new.client_id, new.id, v_check.amount, v_check.eta_minutes)
      on conflict (reservation_id) do nothing;

      insert into public.notifications (user_id, type, title, body, reservation_id)
      values (new.client_id, 'other', 'Pénalité d''annulation tardive',
              'Vous avez annulé ' || new.reference || ' alors que votre chauffeur '
              || case when v_check.eta_minutes = 0 then 'était arrivé' else 'arrivait' end
              || ' : ' || v_check.amount || ' ' || v_cur || ' seront ajoutés à votre prochaine course.',
              new.id);
    end if;
  end if;
  return null;
end;
$$;


create trigger reservations_late_cancel
  after update of status on public.reservations
  for each row execute function public.reservations_late_cancel();


-- ---------------------------------------------------------------------
-- 6. Nouvelle course → les pénalités en attente s'y ajoutent (frais)
-- ---------------------------------------------------------------------
create or replace function public.reservations_apply_penalties()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  p        record;
  v_charge uuid;
  v_ref    text;
begin
  if new.kind <> 'ride' or new.status not in ('pending', 'confirmed') then
    return null;
  end if;
  for p in
    select * from public.client_penalties
    where client_id = new.client_id and status = 'pending'
    order by created_at
    for update
  loop
    select reference into v_ref from public.reservations where id = p.reservation_id;
    insert into public.reservation_charges (reservation_id, type, description, amount)
    values (new.id, 'other', 'Pénalité d''annulation tardive' || coalesce(' (' || v_ref || ')', ''), p.amount)
    returning id into v_charge;
    update public.client_penalties
       set status = 'applied', applied_reservation_id = new.id, charge_id = v_charge
     where id = p.id;
  end loop;
  return null;
end;
$$;

create trigger reservations_apply_penalties
  after insert on public.reservations
  for each row execute function public.reservations_apply_penalties();


-- ---------------------------------------------------------------------
-- 7. Fonctions pour l'application
-- ---------------------------------------------------------------------

-- Client : pénalités en attente (affichées avant de commander une course)
create or replace function public.my_pending_penalties()
returns table (total integer, count integer)
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(amount), 0)::integer, count(*)::integer
  from public.client_penalties
  where client_id = auth.uid() and status = 'pending'
$$;

-- Client : annuler maintenant coûterait-il une pénalité ?
create or replace function public.ride_cancel_penalty_preview(p_reservation_id uuid)
returns table (late boolean, eta_minutes integer, amount integer)
language sql stable security definer set search_path = ''
as $$
  select c.* from public.reservations r, public.late_cancel_check_row(r) c
  where r.id = p_reservation_id and r.client_id = auth.uid()
$$;

-- Équipe : pénalités d'un client, avec les références des courses
create or replace function public.client_penalties_for(p_client_id uuid)
returns table (
  id uuid,
  amount integer,
  status public.penalty_status,
  eta_minutes integer,
  created_at timestamptz,
  cancelled_reference text,
  applied_reference text,
  applied_status public.reservation_status,
  waived_at timestamptz,
  waived_by_name text,
  waive_reason text
)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.amount, p.status, p.eta_minutes, p.created_at,
         rc.reference, ra.reference, ra.status,
         p.waived_at, w.full_name, p.waive_reason
  from public.client_penalties p
  left join public.reservations rc on rc.id = p.reservation_id
  left join public.reservations ra on ra.id = p.applied_reservation_id
  left join public.profiles w on w.id = p.waived_by
  where p.client_id = p_client_id
    and (public.can_view_finance() or p_client_id = auth.uid())
  order by p.created_at desc
$$;

-- Gérant / admin : changer le montant (pas sur une course déjà terminée)
create or replace function public.manager_set_penalty_amount(p_penalty_id uuid, p_amount integer)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_pen public.client_penalties;
begin
  if not public.is_manager() then
    raise exception 'Action réservée au gérant et à l''administrateur';
  end if;
  if coalesce(p_amount, 0) <= 0 then
    raise exception 'Montant invalide : pour supprimer la pénalité, utilisez « Annuler la pénalité ».';
  end if;
  select * into v_pen from public.client_penalties where id = p_penalty_id for update;
  if v_pen.id is null then
    raise exception 'Pénalité introuvable';
  end if;
  if v_pen.status = 'waived' then
    raise exception 'Cette pénalité est annulée';
  end if;
  if v_pen.status = 'applied' then
    if exists (select 1 from public.reservations
               where id = v_pen.applied_reservation_id and status in ('in_progress', 'completed')) then
      raise exception 'La course qui porte cette pénalité a déjà eu lieu : voyez avec Finance.';
    end if;
    update public.reservation_charges set amount = p_amount where id = v_pen.charge_id;
  end if;
  update public.client_penalties set amount = p_amount, updated_by = auth.uid() where id = p_penalty_id;
end;
$$;

-- Gérant / admin : annuler (enlever) une pénalité
create or replace function public.manager_waive_penalty(p_penalty_id uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_pen public.client_penalties;
begin
  if not public.is_manager() then
    raise exception 'Action réservée au gérant et à l''administrateur';
  end if;
  select * into v_pen from public.client_penalties where id = p_penalty_id for update;
  if v_pen.id is null then
    raise exception 'Pénalité introuvable';
  end if;
  if v_pen.status = 'waived' then
    return;
  end if;
  if v_pen.status = 'applied' then
    if exists (select 1 from public.reservations
               where id = v_pen.applied_reservation_id and status in ('in_progress', 'completed')) then
      raise exception 'La course qui porte cette pénalité a déjà eu lieu : le remboursement passe par Finance.';
    end if;
    delete from public.reservation_charges where id = v_pen.charge_id;
  end if;
  update public.client_penalties
     set status = 'waived', applied_reservation_id = null, charge_id = null,
         waived_by = auth.uid(), waived_at = now(), waive_reason = nullif(trim(coalesce(p_reason, '')), ''),
         updated_by = auth.uid()
   where id = p_penalty_id;

  insert into public.notifications (user_id, type, title, body)
  values (v_pen.client_id, 'other', 'Pénalité annulée',
          'Zoko a retiré votre pénalité d''annulation tardive. Elle ne sera pas ajoutée à votre prochaine course.');
end;
$$;

revoke execute on function public.my_pending_penalties() from public, anon;
revoke execute on function public.ride_cancel_penalty_preview(uuid) from public, anon;
revoke execute on function public.client_penalties_for(uuid) from public, anon;
revoke execute on function public.manager_set_penalty_amount(uuid, integer) from public, anon;
revoke execute on function public.manager_waive_penalty(uuid, text) from public, anon;
grant execute on function public.my_pending_penalties() to authenticated;
grant execute on function public.ride_cancel_penalty_preview(uuid) to authenticated;
grant execute on function public.client_penalties_for(uuid) to authenticated;
grant execute on function public.manager_set_penalty_amount(uuid, integer) to authenticated;
grant execute on function public.manager_waive_penalty(uuid, text) to authenticated;
