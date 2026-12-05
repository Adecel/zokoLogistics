-- =====================================================================
-- Espace chauffeur : règles de départ et contact du gérant
--
--  - « Je me rends chez le client » est refusé :
--      · tant que Zoko n'a pas confirmé la réservation (paiement vérifié) :
--        le chauffeur demande la confirmation ou appelle son gérant ;
--      · si le chauffeur a déjà une course en cours (ou est déjà en route
--        vers un autre client) : il termine d'abord celle-ci.
--  - drivers.access_granted_by : gérant qui a ouvert l'accès du chauffeur ;
--    son numéro s'affiche comme bouton dans l'espace chauffeur
--    (driver_manager_contact).
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Qui a ouvert l'accès
-- ---------------------------------------------------------------------
alter table public.drivers
  add column access_granted_by uuid references public.profiles (id) on delete set null;
comment on column public.drivers.access_granted_by is 'Gérant (ou admin) qui a ouvert l''accès du chauffeur : contact affiché dans l''espace chauffeur.';

-- Chauffeur créé par un gérant (admin_create_driver, admin_create_partner_driver)
create or replace function public.drivers_set_granted_by()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if public.is_manager() then
    new.access_granted_by := coalesce(new.access_granted_by, auth.uid());
  end if;
  return new;
end;
$$;

drop trigger if exists drivers_set_granted_by on public.drivers;
create trigger drivers_set_granted_by
  before insert on public.drivers
  for each row execute function public.drivers_set_granted_by();

-- Accès (e-mail + mot de passe) ouvert ou changé : ce gérant devient le contact
-- (reprise de 20261202120000_trip_tracking.sql)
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

  update public.drivers set access_granted_by = auth.uid() where profile_id = p_driver_id;
end;
$$;

revoke execute on function public.admin_set_driver_login(uuid, text, text) from public, anon;
grant execute on function public.admin_set_driver_login(uuid, text, text) to authenticated;


-- ---------------------------------------------------------------------
-- 2. Le chauffeur : contact de son gérant
--    (celui qui a ouvert l'accès ; à défaut, un gérant actif avec un numéro)
-- ---------------------------------------------------------------------
create or replace function public.driver_manager_contact()
returns table (full_name text, phone text)
language sql stable security definer set search_path = ''
as $$
  select p.full_name, p.phone
  from public.profiles p
  where p.is_active and p.role in ('manager', 'admin') and p.phone is not null
  order by (p.id = (select d.access_granted_by from public.drivers d where d.profile_id = auth.uid())) desc,
           (p.role = 'manager') desc,
           p.created_at desc
  limit 1
$$;

revoke execute on function public.driver_manager_contact() from public, anon;
grant execute on function public.driver_manager_contact() to authenticated;


-- ---------------------------------------------------------------------
-- 3. Le chauffeur est-il déjà occupé par une autre course ?
--    (en cours, ou déjà en route / devant un autre client)
-- ---------------------------------------------------------------------
create or replace function public.driver_busy_elsewhere(p_reservation_id uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select r.reference
  from public.reservations r
  left join public.vehicles v on v.id = r.vehicle_id
  where r.id <> p_reservation_id
    and auth.uid() is not null
    and (r.driver_id = auth.uid()
         or (r.driven_by_owner and v.owner_id is not null
             and v.owner_id in (auth.uid(), public.my_partner_driver_id())))
    and (r.status = 'in_progress'
         or (r.status in ('pending', 'confirmed') and r.driver_en_route_at is not null))
  limit 1
$$;

revoke execute on function public.driver_busy_elsewhere(uuid) from public, anon;
grant execute on function public.driver_busy_elsewhere(uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 4. Étapes de la course (reprise de 20261205150000_driver_space.sql ;
--    seul « en_route » change : réservation confirmée, chauffeur libre)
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
        perform public.notify_staff('Confirmation demandée · ' || v_res.reference,
                                    v_who || ' attend la confirmation de ' || v_res.reference
                                    || ' pour partir chez le client. Vérifiez le paiement et confirmez la réservation.',
                                    p_reservation_id);
      end if;

    else
      raise exception 'Action inconnue';
  end case;
  perform set_config('zoko.driver_action', '', true);
end;
$$;
