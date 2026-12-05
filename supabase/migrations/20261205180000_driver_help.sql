-- =====================================================================
-- Chauffeur qui attend la confirmation : alerte d'aide
--
--  - Quand le chauffeur appuie sur « Demander la confirmation à Zoko »,
--    sont prévenus : son gérant (celui qui a ouvert son accès ; à défaut
--    tous les gérants) et tous les utilisateurs Finance.
--  - La notification porte ses détails (notifications.data, kind =
--    'driver_help') : le tableau de bord ouvre une fenêtre d'aide avec le
--    chauffeur, la réservation, et l'équipe Finance / admin avec son statut.
--  - Présence : profiles.last_seen_at, mis à jour toutes les minutes par le
--    tableau de bord ouvert (touch_presence) ; team_presence() renvoie
--    Finance et admins avec leur dernière présence.
--  - Le gérant peut relancer la confirmation (staff_relaunch_confirmation),
--    comme le bouton du chauffeur : Finance et admins sont prévenus.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Colonnes
-- ---------------------------------------------------------------------
alter table public.notifications
  add column data jsonb;
comment on column public.notifications.data is 'Détails pour l''app (ex. kind = driver_help : chauffeur, téléphone, réservation).';

alter table public.profiles
  add column last_seen_at timestamptz;
comment on column public.profiles.last_seen_at is 'Dernière présence sur le tableau de bord (mis à jour toutes les minutes tant qu''il est ouvert).';


-- ---------------------------------------------------------------------
-- 2. Présence de l'équipe
-- ---------------------------------------------------------------------
create or replace function public.touch_presence()
returns void
language sql security definer set search_path = ''
as $$
  update public.profiles set last_seen_at = now()
  where id = auth.uid() and role in ('admin', 'manager', 'accountant', 'agent')
$$;

-- Finance et admins, avec leur dernière présence (pour l'équipe)
create or replace function public.team_presence()
returns table (id uuid, full_name text, role public.user_role, phone text, last_seen_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.full_name, p.role, p.phone, p.last_seen_at
  from public.profiles p
  where p.is_active and p.role in ('accountant', 'admin')
    and public.current_user_role() in ('admin', 'manager', 'accountant', 'agent')
  order by p.last_seen_at desc nulls last, p.full_name
$$;

revoke execute on function public.touch_presence() from public, anon;
revoke execute on function public.team_presence() from public, anon;
grant execute on function public.touch_presence() to authenticated;
grant execute on function public.team_presence() to authenticated;


-- ---------------------------------------------------------------------
-- 3. Alerte « chauffeur en attente de confirmation »
-- ---------------------------------------------------------------------
-- Détails communs : chauffeur (ou partenaire), son téléphone, la réservation
create or replace function public.driver_help_data(p_reservation_id uuid, p_driver_id uuid, p_asked_by text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'kind', 'driver_help',
    'asked_by', p_asked_by,
    'driver_id', p_driver_id,
    'driver_name', dp.full_name,
    -- Accès chauffeur d'un partenaire : pas de téléphone, on prend celui du partenaire
    'driver_phone', coalesce(dp.phone, pp.phone),
    'reference', r.reference,
    'kind_label', case when r.kind = 'ride' then 'Course' else 'Location' end,
    'start_at', r.start_at,
    'pickup_address', r.pickup_address,
    'client_name', c.full_name,
    'manager_id', d.access_granted_by
  )
  from public.reservations r
  join public.profiles c on c.id = r.client_id
  left join public.profiles dp on dp.id = p_driver_id
  left join public.drivers d on d.profile_id = p_driver_id
  left join public.profiles pp on pp.id = d.partner_id
  where r.id = p_reservation_id
$$;

-- Le chauffeur demande la confirmation : son gérant + Finance
create or replace function public.notify_driver_help(p_reservation_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_data    jsonb := public.driver_help_data(p_reservation_id, auth.uid(), 'driver');
  v_manager uuid;
begin
  select p.id into v_manager
  from public.drivers d join public.profiles p on p.id = d.access_granted_by
  where d.profile_id = auth.uid() and p.is_active and p.role in ('manager', 'admin');

  insert into public.notifications (user_id, type, title, body, reservation_id, data)
  select p.id, 'other',
         'Chauffeur en attente · ' || (v_data ->> 'reference'),
         coalesce(v_data ->> 'driver_name', 'Un chauffeur') || ' attend la confirmation de ' || (v_data ->> 'reference')
         || ' pour partir chez le client. Vérifiez le paiement et confirmez la réservation.',
         p_reservation_id, v_data
  from public.profiles p
  where p.is_active
    and (p.role = 'accountant'
         or p.id = v_manager
         or (v_manager is null and p.role = 'manager'));
end;
$$;
revoke execute on function public.notify_driver_help(uuid) from public, anon, authenticated;
revoke execute on function public.driver_help_data(uuid, uuid, text) from public, anon, authenticated;

-- Le gérant relance la confirmation (même bouton que le chauffeur) : Finance + admins
create or replace function public.staff_relaunch_confirmation(p_reservation_id uuid, p_driver_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_res  public.reservations;
  v_data jsonb;
  v_who  text;
begin
  if public.current_user_role() not in ('admin', 'manager', 'agent', 'accountant') then
    raise exception 'Action réservée à l''équipe';
  end if;
  select * into v_res from public.reservations where id = p_reservation_id;
  if v_res.id is null then
    raise exception 'Réservation introuvable';
  end if;
  if v_res.status <> 'pending' then
    raise exception 'Cette réservation est déjà confirmée (ou n''attend plus de confirmation).';
  end if;
  select full_name into v_who from public.profiles where id = auth.uid();
  v_data := public.driver_help_data(p_reservation_id, p_driver_id, 'staff');

  insert into public.notifications (user_id, type, title, body, reservation_id, data)
  select p.id, 'other',
         'Relance · chauffeur en attente · ' || v_res.reference,
         coalesce(v_who, 'Le gérant') || ' relance : ' || coalesce(v_data ->> 'driver_name', 'le chauffeur')
         || ' attend la confirmation de ' || v_res.reference || '. Vérifiez le paiement et confirmez la réservation.',
         p_reservation_id, v_data
  from public.profiles p
  where p.is_active and p.role in ('accountant', 'admin') and p.id <> auth.uid();
end;
$$;
revoke execute on function public.staff_relaunch_confirmation(uuid, uuid) from public, anon;
grant execute on function public.staff_relaunch_confirmation(uuid, uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 4. Étapes de la course (reprise de 20261205160000_driver_rules.sql ;
--    seule « ask_confirmation » change : gérant du chauffeur + Finance)
-- ---------------------------------------------------------------------
create or replace function public.driver_trip_step(p_reservation_id uuid, p_step text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_res   public.reservations;
  v_who   text;
  v_other text;
begin
  if not public.is_trip_driver(p_reservation_id) then
    raise exception 'Course introuvable';
  end if;
  select * into v_res from public.reservations where id = p_reservation_id for update;
  select split_part(full_name, ' ', 1) into v_who from public.profiles where id = auth.uid();
  v_who := coalesce(v_who, 'Votre chauffeur');

  perform set_config('zoko.driver_action', 'on', true);
  case p_step
    when 'en_route' then
      if v_res.status = 'pending' then
        raise exception 'Zoko n''a pas encore confirmé cette course. Demandez la confirmation ou appelez votre gérant avant de partir.';
      end if;
      if v_res.status <> 'confirmed' then
        raise exception 'Action impossible dans l''état actuel de la course';
      end if;
      v_other := public.driver_busy_elsewhere(p_reservation_id);
      if v_other is not null then
        raise exception 'Terminez d''abord votre course en cours (%).', v_other;
      end if;
      if v_res.driver_en_route_at is null then
        update public.reservations
           set driver_accepted_at = coalesce(driver_accepted_at, now()), driver_en_route_at = now()
         where id = p_reservation_id;
        insert into public.notifications (user_id, type, title, body, reservation_id)
        values (v_res.client_id, 'reservation_updated', 'Votre chauffeur est en route',
                v_who || ' se rend au point de prise en charge (' || v_res.reference || ').', p_reservation_id);
      end if;

    when 'arrived' then
      if v_res.status not in ('pending', 'confirmed') or v_res.driver_en_route_at is null then
        raise exception 'Indiquez d''abord que vous vous rendez chez le client.';
      end if;
      if v_res.driver_arrived_at is null then
        update public.reservations set driver_arrived_at = now() where id = p_reservation_id;
        insert into public.notifications (user_id, type, title, body, reservation_id)
        values (v_res.client_id, 'reservation_updated', 'Votre chauffeur est arrivé',
                v_who || ' vous attend au point de prise en charge (' || v_res.reference || ').', p_reservation_id);
      end if;

    when 'start' then
      if v_res.status = 'pending' then
        raise exception 'Le paiement n''est pas encore confirmé par Zoko : attendez la confirmation avant de démarrer.';
      end if;
      if v_res.status <> 'confirmed' then
        raise exception 'Action impossible dans l''état actuel de la course';
      end if;
      if v_res.driver_arrived_at is null then
        raise exception 'Indiquez d''abord que vous êtes devant le client.';
      end if;
      v_other := public.driver_busy_elsewhere(p_reservation_id);
      if v_other is not null then
        raise exception 'Terminez d''abord votre course en cours (%).', v_other;
      end if;
      update public.reservations set status = 'in_progress' where id = p_reservation_id;

    when 'finish' then
      if v_res.status <> 'in_progress' then
        raise exception 'Action impossible dans l''état actuel de la course';
      end if;
      update public.reservations set status = 'completed' where id = p_reservation_id;

    when 'ask_confirmation' then
      if v_res.status = 'pending' then
        perform public.notify_driver_help(p_reservation_id);
      end if;

    else
      raise exception 'Action inconnue';
  end case;
  perform set_config('zoko.driver_action', '', true);
end;
$$;
