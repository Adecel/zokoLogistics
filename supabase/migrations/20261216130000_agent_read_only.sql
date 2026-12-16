-- =====================================================================
-- Agent : lecture seule
--
--  - L'agent voit la majorité de ce que voit le gérant (flotte, chauffeurs,
--    partenaires, courses, clients, paramètres) et les réservations, mais
--    ne peut RIEN modifier. S'il faut changer quelque chose, il contacte le
--    gérant par la messagerie interne (Équipe & messages).
--  - Ce qu'il peut encore écrire : la messagerie interne, le service client
--    (répondre aux clients et chauffeurs), ses notifications (marquer lu),
--    son profil et sa présence.
--  - Réservations : confirmer, attribuer, démarrer, terminer, annuler
--    → Admin seulement (avant : Admin et Agent).
--  - Verrou en base : un déclencheur sur chaque table refuse toute écriture
--    faite par un agent, par l'API comme par les fonctions du serveur.
--    Les tables créées plus tard devront recevoir le même déclencheur
--    (voir public.add_agent_read_only_lock).
--  - Textes aux clients : « Un agent va confirmer » → « Zoko va confirmer ».
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Réservations : Admin seulement
-- ---------------------------------------------------------------------
create or replace function public.can_operate_reservations()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(public.current_user_role() = 'admin', false)
$$;


-- ---------------------------------------------------------------------
-- 2. Notifications : l'agent ne peut pas en envoyer directement
--    (celles du service client et de la messagerie viennent des déclencheurs)
-- ---------------------------------------------------------------------
drop policy if exists "notifications: envoi équipe" on public.notifications;
create policy "notifications: envoi équipe" on public.notifications
  for insert to authenticated
  with check (public.is_staff() and public.current_user_role() <> 'agent');


-- ---------------------------------------------------------------------
-- 3. Verrou : aucune écriture par un agent
-- ---------------------------------------------------------------------
create or replace function public.block_agent_writes()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if public.current_user_role() = 'agent' then
    raise exception 'Lecture seule : un agent ne peut rien modifier. Demandez au gérant via « Équipe & messages ».'
      using errcode = '42501';
  end if;
  return null;
end;
$$;

-- Pose le verrou sur une table (aussi pour les tables créées plus tard)
create or replace function public.add_agent_read_only_lock(p_table text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  execute format('drop trigger if exists agent_read_only on public.%I', p_table);
  execute format(
    'create trigger agent_read_only before insert or update or delete on public.%I '
    'for each statement execute function public.block_agent_writes()', p_table);
end;
$$;
revoke execute on function public.add_agent_read_only_lock(text) from public, anon, authenticated;

-- Toutes les tables, sauf celles que l'agent doit pouvoir écrire
do $$
declare
  t text;
begin
  for t in
    select c.relname from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
      and c.relname not in (
        'profiles',               -- son profil, sa présence (RLS : seulement le sien)
        'notifications',          -- marquer lu ; envois limités par la RLS ci-dessus
        'team_messages',          -- messagerie interne
        'team_chat_reads',
        'support_conversations',  -- service client
        'support_messages',
        'support_reads'
      )
  loop
    perform public.add_agent_read_only_lock(t);
  end loop;
end;
$$;


-- ---------------------------------------------------------------------
-- 4. Textes aux clients : c'est Zoko qui confirme (copie de
--    20261130120000_finance_access.sql, seuls les textes changent)
-- ---------------------------------------------------------------------
create or replace function public.reservations_after_write()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_tz    text := coalesce(public.setting('timezone') #>> '{}', 'Africa/Brazzaville');
  v_ride  boolean := new.kind = 'ride';
  v_title text;
  v_type  public.notification_type;
  v_when  text;
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.reservation_status_history (reservation_id, from_status, to_status, changed_by, note)
    values (
      new.id,
      case when tg_op = 'UPDATE' then old.status end,
      new.status,
      auth.uid(),
      case when new.status in ('cancelled', 'rejected') then new.cancellation_reason end
    );
  end if;

  if v_ride then
    select f.name || ' → ' || t.name into v_when
    from public.ride_zones f, public.ride_zones t
    where f.id = new.from_zone_id and t.id = new.to_zone_id;
    v_when := coalesce(v_when, 'Course') || ' · ' || to_char(new.start_at at time zone v_tz, 'HH24:MI');
  else
    v_when := to_char(new.start_at at time zone v_tz, 'DD/MM/YYYY à HH24:MI') || ' · ' || new.duration_hours || ' h';
  end if;

  -- Nouvelle demande : confirmer au client, prévenir l'équipe
  if tg_op = 'INSERT' then
    insert into public.notifications (user_id, type, title, body, reservation_id)
    values (
      new.client_id, 'reservation_created',
      case when v_ride then 'Demande de course envoyée' else 'Demande de réservation envoyée' end,
      new.reference || ' · ' || v_when || case when v_ride
        then '. Zoko vous attribue un véhicule et un chauffeur.'
        else '. Zoko va la vérifier et la confirmer.' end,
      new.id);

    insert into public.notifications (user_id, type, title, body, reservation_id)
    select p.id, 'reservation_created',
           case when v_ride then 'Nouvelle course immédiate ' else 'Nouvelle réservation ' end || new.reference,
           case when v_ride then v_when else 'Début le ' || v_when end,
           new.id
    from public.profiles p
    where p.role in ('agent', 'admin') and p.is_active and p.id <> new.client_id;
    return new;
  end if;

  -- Changement de statut : prévenir le client
  if new.status is distinct from old.status then
    v_type := case new.status
      when 'confirmed'   then 'reservation_confirmed'
      when 'rejected'    then 'reservation_rejected'
      when 'cancelled'   then 'reservation_cancelled'
      when 'in_progress' then 'rental_started'
      when 'completed'   then 'rental_ended'
      when 'pending'     then 'reservation_updated'
      else null
    end::public.notification_type;
    v_title := case
      when v_ride then case new.status
        when 'confirmed'   then 'Course confirmée : votre chauffeur arrive'
        when 'rejected'    then 'Course refusée'
        when 'cancelled'   then 'Course annulée'
        when 'in_progress' then 'Votre course a commencé'
        when 'completed'   then 'Course terminée'
        else null end
      else case new.status
        when 'confirmed'   then 'Réservation confirmée'
        when 'rejected'    then 'Réservation refusée'
        when 'cancelled'   then 'Réservation annulée'
        when 'in_progress' then 'Votre location a commencé'
        when 'completed'   then 'Location terminée'
        when 'pending'     then 'Réservation modifiée, en attente de confirmation'
        else null end
    end;
    if v_type is not null and v_title is not null then
      insert into public.notifications (user_id, type, title, body, reservation_id)
      values (new.client_id, v_type, v_title,
              case when v_ride then 'Course ' else 'Réservation ' end || new.reference || ' · ' || v_when, new.id);

      -- Début / fin, annulations et modifications : prévenir aussi l'équipe
      if new.status in ('in_progress', 'completed', 'cancelled', 'pending') then
        insert into public.notifications (user_id, type, title, body, reservation_id)
        select p.id, v_type, v_title || ' · ' || new.reference, v_when, new.id
        from public.profiles p
        where p.is_active and p.id <> new.client_id
          and (p.role = 'admin' or (p.role = 'agent' and new.status in ('cancelled', 'pending')));
      end if;
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.create_reminders()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_tz    text := coalesce(public.setting('timezone') #>> '{}', 'Africa/Brazzaville');
  v_total integer := 0;
  v_n     integer;
begin
  insert into public.notifications (user_id, type, title, body, reservation_id)
  select r.client_id, 'rental_reminder', 'Rappel : votre location approche',
         to_char(r.start_at at time zone v_tz, 'DD/MM à HH24:MI') || ' · ' || m.brand || ' ' || m.name
           || ' · ' || r.pickup_address,
         r.id
  from public.reservations r
  join public.vehicle_models m on m.id = r.model_id
  where r.kind = 'rental'
    and r.status = 'confirmed'
    and r.start_at between now() + interval '3 hours' and now() + interval '24 hours'
    and not exists (
      select 1 from public.notifications n
      where n.reservation_id = r.id and n.user_id = r.client_id and n.title = 'Rappel : votre location approche');
  get diagnostics v_n = row_count;
  v_total := v_total + v_n;

  insert into public.notifications (user_id, type, title, body, reservation_id)
  select r.client_id, 'rental_reminder', 'Départ dans moins de 2 heures',
         'Votre chauffeur vous retrouve à ' || to_char(r.start_at at time zone v_tz, 'HH24:MI')
           || ' · ' || r.pickup_address || '. Pensez à votre pièce d''identité.',
         r.id
  from public.reservations r
  where r.kind = 'rental'
    and r.status = 'confirmed'
    and r.start_at between now() and now() + interval '2 hours'
    and not exists (
      select 1 from public.notifications n
      where n.reservation_id = r.id and n.user_id = r.client_id and n.title = 'Départ dans moins de 2 heures');
  get diagnostics v_n = row_count;
  v_total := v_total + v_n;

  insert into public.notifications (user_id, type, title, body, reservation_id)
  select r.client_id, 'other', 'Paiement en attente',
         'Payez la réservation ' || r.reference || ' pour que Zoko puisse la confirmer.',
         r.id
  from public.reservations r
  where r.kind = 'rental'
    and r.status = 'pending'
    and r.total_price > 0
    and r.created_at < now() - interval '2 hours'
    and r.start_at > now()
    and not exists (
      select 1 from public.payments p
      where p.reservation_id = r.id and p.kind = 'payment' and p.status in ('pending', 'succeeded'))
    and not exists (
      select 1 from public.notifications n
      where n.reservation_id = r.id and n.user_id = r.client_id and n.title = 'Paiement en attente');
  get diagnostics v_n = row_count;
  v_total := v_total + v_n;

  insert into public.notifications (user_id, type, title, body, reservation_id)
  select p.id, 'other', 'Chauffeur à attribuer · ' || r.reference,
         'Départ le ' || to_char(r.start_at at time zone v_tz, 'DD/MM à HH24:MI') || ' · ' || r.pickup_address,
         r.id
  from public.reservations r
  cross join public.profiles p
  where r.status = 'confirmed'
    and r.with_driver
    and not r.driven_by_owner
    and r.driver_id is null
    and r.start_at between now() - interval '2 hours' and now() + interval '24 hours'
    -- Attribuer : l'Admin seulement (l'agent est en lecture seule)
    and p.role = 'admin' and p.is_active
    and not exists (
      select 1 from public.notifications n
      where n.reservation_id = r.id and n.user_id = p.id and n.title = 'Chauffeur à attribuer · ' || r.reference);
  get diagnostics v_n = row_count;
  v_total := v_total + v_n;

  return v_total;
end;
$$;

