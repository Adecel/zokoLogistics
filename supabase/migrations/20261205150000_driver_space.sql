-- =====================================================================
-- Espace chauffeur
--
--  Qui :
--   - Les chauffeurs Zoko (compte créé par le gérant, Tableau de bord > Chauffeurs).
--   - Les partenaires qui conduisent leur propre véhicule : une fois le
--     partenaire validé, le gérant leur crée un accès chauffeur à part
--     (admin_create_partner_driver) ; drivers.partner_id relie ce compte au
--     partenaire. Ils ne conduisent que les véhicules de ce partenaire et ne
--     sont jamais proposés aux clients (is_available = false).
--
--  Ce qu'ils voient (driver_trips) :
--   - leurs courses (chauffeur désigné, ou véhicule du partenaire qu'il conduit) ;
--   - les réservations avec chauffeur sans chauffeur choisi qu'ils peuvent prendre.
--
--  Étapes (driver_accept_trip, driver_trip_step) :
--   accepter → « je me rends chez le client » → « je suis arrivé » →
--   démarrer (seulement si Zoko a confirmé le paiement) → terminer.
--   Réservation pas encore confirmée : le chauffeur peut partir ; Zoko est
--   prévenu que le paiement reste à confirmer, et il ne démarre qu'après.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Colonnes
-- ---------------------------------------------------------------------
alter table public.drivers
  add column partner_id uuid unique references public.partners (profile_id) on delete cascade;
comment on column public.drivers.partner_id is 'Accès chauffeur d''un partenaire : il ne conduit que les véhicules de ce partenaire.';

alter table public.reservations
  add column driver_accepted_at  timestamptz,
  add column driver_en_route_at  timestamptz,
  add column driver_arrived_at   timestamptz;
comment on column public.reservations.driver_accepted_at is 'Le chauffeur a accepté la course.';
comment on column public.reservations.driver_en_route_at is 'Le chauffeur a indiqué qu''il se rend chez le client.';
comment on column public.reservations.driver_arrived_at is 'Le chauffeur a indiqué qu''il est devant le client.';


-- ---------------------------------------------------------------------
-- 2. Qui suis-je ?
-- ---------------------------------------------------------------------
-- Chauffeur Zoko (compte chauffeur actif, sans partenaire)
create or replace function public.is_zoko_driver()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.drivers d
    join public.profiles p on p.id = d.profile_id
    where d.profile_id = auth.uid() and d.partner_id is null and p.role = 'driver' and p.is_active)
$$;

-- Accès chauffeur d'un partenaire validé : renvoie le partenaire
create or replace function public.my_partner_driver_id()
returns uuid
language sql stable security definer set search_path = ''
as $$
  select d.partner_id from public.drivers d
  join public.profiles p on p.id = d.profile_id
  join public.partners pa on pa.profile_id = d.partner_id
  where d.profile_id = auth.uid() and p.role = 'driver' and p.is_active and pa.status = 'approved'
$$;

-- Qui conduit cette course ? (chauffeur désigné, propriétaire, ou accès chauffeur du propriétaire)
create or replace function public.is_trip_driver(p_reservation_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.reservations r
    left join public.vehicles v on v.id = r.vehicle_id
    where r.id = p_reservation_id
      and auth.uid() is not null
      and (r.driver_id = auth.uid()
           or (r.driven_by_owner and v.owner_id is not null
               and v.owner_id in (auth.uid(), public.my_partner_driver_id()))))
$$;

-- Réservation sans chauffeur que je peux prendre
create or replace function public.trip_open_for_me(p_reservation_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.reservations r
    left join public.vehicles v on v.id = r.vehicle_id
    where r.id = p_reservation_id
      and r.with_driver and r.driver_id is null and not r.driven_by_owner
      and r.status in ('pending', 'confirmed') and r.end_at > now()
      and (
        (public.is_zoko_driver() and (v.id is null or v.drive_mode <> 'owner'))
        or (v.owner_id is not null and v.owner_id = public.my_partner_driver_id() and v.drive_mode <> 'zoko')
      ))
$$;

-- Prévenir l'équipe (gérant, agents)
create or replace function public.notify_staff(p_title text, p_body text, p_reservation_id uuid)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.notifications (user_id, type, title, body, reservation_id)
  select p.id, 'reservation_updated', p_title, p_body, p_reservation_id
  from public.profiles p
  where p.role in ('manager', 'agent') and p.is_active
$$;
revoke execute on function public.notify_staff(text, text, uuid) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 3. Ce que voit le chauffeur : ses courses + les courses à prendre
--    (le type de retour change : la fonction est recréée)
-- ---------------------------------------------------------------------
drop function if exists public.driver_trips();
create function public.driver_trips()
returns table (
  id uuid, reference text, kind public.reservation_kind, status public.reservation_status,
  start_at timestamptz, end_at timestamptz, duration_hours smallint, model_name text, plate_number text,
  vehicle_assigned boolean, from_zone_name text, to_zone_name text, pickup_address text, dropoff_address text,
  client_name text, contact_phone text, client_notes text, total_price integer, balance integer,
  last_location_at timestamptz, is_mine boolean,
  accepted_at timestamptz, en_route_at timestamptz, arrived_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  with me as (
    select auth.uid() as uid, public.my_partner_driver_id() as partner, public.is_zoko_driver() as zoko
  )
  select r.id, r.reference, r.kind, r.status, r.start_at, r.end_at, r.duration_hours,
         m.brand || ' ' || m.name, v.plate_number, r.vehicle_id is not null,
         fz.name, tz.name, r.pickup_address, r.dropoff_address,
         -- Course à prendre : prénom seulement, téléphone après acceptation
         case when x.mine then c.full_name else split_part(c.full_name, ' ', 1) end,
         case when x.mine then r.contact_phone end,
         r.client_notes, r.total_price,
         (select b.balance from public.reservation_balances b where b.reservation_id = r.id),
         (select max(l.recorded_at) from public.trip_locations l where l.reservation_id = r.id),
         x.mine, r.driver_accepted_at, r.driver_en_route_at, r.driver_arrived_at
  from public.reservations r
  cross join me
  join public.vehicle_models m on m.id = r.model_id
  join public.profiles c on c.id = r.client_id
  left join public.vehicles v on v.id = r.vehicle_id
  left join public.ride_zones fz on fz.id = r.from_zone_id
  left join public.ride_zones tz on tz.id = r.to_zone_id
  cross join lateral (
    select coalesce(r.driver_id = me.uid, false)
           or coalesce(r.driven_by_owner and v.owner_id in (me.uid, me.partner), false) as mine
  ) x
  where me.uid is not null
    and (
      (x.mine and (r.status in ('pending', 'confirmed', 'in_progress')
                   or (r.status = 'completed' and r.actual_end_at > now() - interval '2 days')))
      or (r.with_driver and r.driver_id is null and not r.driven_by_owner
          and r.status in ('pending', 'confirmed') and r.end_at > now()
          and ((me.zoko and (v.id is null or v.drive_mode <> 'owner'))
               or (me.partner is not null and v.owner_id = me.partner and v.drive_mode <> 'zoko')))
    )
  order by x.mine desc, (r.status = 'in_progress') desc, r.start_at
$$;


-- ---------------------------------------------------------------------
-- 4. Accepter une course (la sienne, ou une course sans chauffeur)
-- ---------------------------------------------------------------------
create or replace function public.driver_accept_trip(p_reservation_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_res     public.reservations;
  v_partner uuid := public.my_partner_driver_id();
  v_who     text;
begin
  select * into v_res from public.reservations where id = p_reservation_id for update;
  if v_res.id is null then
    raise exception 'Course introuvable';
  end if;
  select split_part(full_name, ' ', 1) into v_who from public.profiles where id = auth.uid();

  if public.is_trip_driver(p_reservation_id) then
    -- Déjà désigné : il confirme qu'il assure la course
    if v_res.status not in ('pending', 'confirmed') then
      raise exception 'Cette course ne peut plus être acceptée';
    end if;
    if v_res.driver_accepted_at is not null then
      return;
    end if;
    perform set_config('zoko.driver_action', 'on', true);
    update public.reservations set driver_accepted_at = now() where id = p_reservation_id;
    perform set_config('zoko.driver_action', '', true);

  elsif public.trip_open_for_me(p_reservation_id) then
    perform set_config('zoko.driver_action', 'on', true);
    if v_partner is null then
      if not exists (select 1 from public.drivers where profile_id = auth.uid() and is_available) then
        raise exception 'Vous êtes indiqué comme indisponible. Contactez Zoko pour reprendre des courses.';
      end if;
      if exists (
        select 1 from public.reservations o
        where o.driver_id = auth.uid() and o.id <> p_reservation_id
          and o.status in ('pending', 'confirmed', 'in_progress')
          and tstzrange(o.start_at, o.end_at) && tstzrange(v_res.start_at, v_res.end_at)
      ) then
        raise exception 'Vous avez déjà une course sur ce créneau.';
      end if;
      update public.reservations set driver_id = auth.uid(), driver_accepted_at = now() where id = p_reservation_id;
    else
      -- Partenaire : il conduit son propre véhicule
      update public.reservations set driven_by_owner = true, driver_accepted_at = now() where id = p_reservation_id;
    end if;
    perform set_config('zoko.driver_action', '', true);
    perform public.notify_staff('Chauffeur trouvé · ' || v_res.reference,
                                coalesce(v_who, 'Un chauffeur') || ' a pris la réservation ' || v_res.reference || '.',
                                p_reservation_id);
  else
    raise exception 'Cette course n''est plus disponible : un autre chauffeur l''a peut-être prise.';
  end if;

  insert into public.notifications (user_id, type, title, body, reservation_id)
  values (v_res.client_id, 'reservation_updated', 'Votre chauffeur est désigné',
          coalesce(v_who, 'Votre chauffeur') || ' assurera ' || v_res.reference || '.', p_reservation_id);
exception
  when exclusion_violation then
    raise exception 'Vous avez déjà une course sur ce créneau.';
end;
$$;


-- ---------------------------------------------------------------------
-- 5. Rendre une course (avant de partir)
-- ---------------------------------------------------------------------
create or replace function public.driver_release_trip(p_reservation_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_res  public.reservations;
  v_mode public.drive_mode;
  v_who  text;
begin
  if not public.is_trip_driver(p_reservation_id) then
    raise exception 'Course introuvable';
  end if;
  select * into v_res from public.reservations where id = p_reservation_id for update;
  if v_res.status not in ('pending', 'confirmed') or v_res.driver_en_route_at is not null then
    raise exception 'Vous êtes déjà en route : appelez Zoko pour vous faire remplacer.';
  end if;
  select drive_mode into v_mode from public.vehicles where id = v_res.vehicle_id;
  if v_res.driven_by_owner and v_mode = 'owner' then
    raise exception 'Ce véhicule est toujours conduit par son propriétaire : appelez Zoko.';
  end if;
  select split_part(full_name, ' ', 1) into v_who from public.profiles where id = auth.uid();

  perform set_config('zoko.driver_action', 'on', true);
  update public.reservations
     set driver_id = case when v_res.driven_by_owner then driver_id end,
         driven_by_owner = false,
         driver_accepted_at = null
   where id = p_reservation_id;
  perform set_config('zoko.driver_action', '', true);

  perform public.notify_staff('Chauffeur à remplacer · ' || v_res.reference,
                              coalesce(v_who, 'Le chauffeur') || ' ne peut pas assurer ' || v_res.reference
                              || '. La course est de nouveau proposée aux chauffeurs.',
                              p_reservation_id);
end;
$$;


-- ---------------------------------------------------------------------
-- 6. Étapes de la course
--    en_route · arrived · start · finish · ask_confirmation
-- ---------------------------------------------------------------------
create or replace function public.driver_trip_step(p_reservation_id uuid, p_step text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_res public.reservations;
  v_who text;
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
      if v_res.status not in ('pending', 'confirmed') then
        raise exception 'Action impossible dans l''état actuel de la course';
      end if;
      if v_res.driver_en_route_at is null then
        update public.reservations
           set driver_accepted_at = coalesce(driver_accepted_at, now()), driver_en_route_at = now()
         where id = p_reservation_id;
        insert into public.notifications (user_id, type, title, body, reservation_id)
        values (v_res.client_id, 'reservation_updated', 'Votre chauffeur est en route',
                v_who || ' se rend au point de prise en charge (' || v_res.reference || ').', p_reservation_id);
        if v_res.status = 'pending' then
          perform public.notify_staff('Chauffeur parti · paiement à confirmer',
                                      v_who || ' est en route pour ' || v_res.reference
                                      || '. Le paiement n''est pas encore confirmé : confirmez la réservation pour qu''il puisse démarrer.',
                                      p_reservation_id);
        end if;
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
      update public.reservations set status = 'in_progress' where id = p_reservation_id;

    when 'finish' then
      if v_res.status <> 'in_progress' then
        raise exception 'Action impossible dans l''état actuel de la course';
      end if;
      update public.reservations set status = 'completed' where id = p_reservation_id;

    when 'ask_confirmation' then
      if v_res.status = 'pending' then
        perform public.notify_staff('Confirmation demandée · ' || v_res.reference,
                                    v_who || ' attend la confirmation du paiement de ' || v_res.reference || ' pour démarrer.',
                                    p_reservation_id);
      end if;

    else
      raise exception 'Action inconnue';
  end case;
  perform set_config('zoko.driver_action', '', true);
end;
$$;


-- L'ancienne fonction suit maintenant les mêmes règles (devant le client, paiement confirmé)
create or replace function public.driver_set_trip_status(p_reservation_id uuid, p_status public.reservation_status)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_status = 'in_progress' then
    perform public.driver_trip_step(p_reservation_id, 'start');
  elsif p_status = 'completed' then
    perform public.driver_trip_step(p_reservation_id, 'finish');
  else
    raise exception 'Action impossible dans l''état actuel de la course';
  end if;
end;
$$;


-- ---------------------------------------------------------------------
-- 7. Position GPS : aussi pendant le trajet vers un client dont le
--    paiement n'est pas encore confirmé (reprise de 20261202120000_trip_tracking.sql)
-- ---------------------------------------------------------------------
create or replace function public.driver_post_location(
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
begin
  if not public.is_trip_driver(p_reservation_id) then
    raise exception 'Course introuvable';
  end if;
  if not exists (
    select 1 from public.reservations
    where id = p_reservation_id
      and (status in ('confirmed', 'in_progress') or (status = 'pending' and driver_en_route_at is not null))
  ) then
    raise exception 'Cette course n''est plus en cours : le partage de position est arrêté.';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Position invalide';
  end if;
  -- Une position toutes les 3 secondes au plus
  if exists (
    select 1 from public.trip_locations
    where reservation_id = p_reservation_id and recorded_at > now() - interval '3 seconds'
  ) then
    return;
  end if;
  insert into public.trip_locations (reservation_id, lat, lng, accuracy, heading, speed, source)
  values (p_reservation_id, p_lat, p_lng, p_accuracy, p_heading, p_speed, 'driver');
end;
$$;


-- ---------------------------------------------------------------------
-- 8. Gérant : créer l'accès chauffeur d'un partenaire validé
-- ---------------------------------------------------------------------
create or replace function public.admin_create_partner_driver(p_partner_id uuid, p_email text, p_password text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id      uuid := gen_random_uuid();
  v_email   text := lower(trim(coalesce(p_email, '')));
  v_name    text;
  v_status  public.partner_status;
  v_license text;
begin
  if not public.is_manager() then
    raise exception 'Action réservée au gérant et à l''administrateur';
  end if;
  select pr.full_name, pa.status, pa.license_number into v_name, v_status, v_license
  from public.partners pa join public.profiles pr on pr.id = pa.profile_id
  where pa.profile_id = p_partner_id;
  if v_status is null then
    raise exception 'Partenaire introuvable';
  end if;
  if v_status <> 'approved' then
    raise exception 'Validez d''abord le partenaire';
  end if;
  if exists (select 1 from public.drivers where partner_id = p_partner_id) then
    raise exception 'Ce partenaire a déjà un accès chauffeur : changez son mot de passe si besoin.';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Adresse e-mail invalide';
  end if;
  if length(coalesce(p_password, '')) < 8 then
    raise exception 'Le mot de passe doit faire au moins 8 caractères';
  end if;
  if exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception 'Cette adresse e-mail est déjà utilisée par un autre compte : choisissez-en une autre pour l''accès chauffeur.';
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change
  ) values (
    '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
    v_email, extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider": "email", "providers": ["email"]}'::jsonb,
    jsonb_build_object('full_name', v_name, 'email', v_email),
    now(), now(), '', '', '', ''
  );

  -- Le profil est créé par handle_new_user ; on lui donne le rôle chauffeur
  perform set_config('zoko.admin_action', 'on', true);
  update public.profiles set role = 'driver' where id = v_id;
  perform set_config('zoko.admin_action', 'off', true);

  -- Jamais proposé aux clients ni aux autres véhicules : il conduit ses propres véhicules
  insert into public.drivers (profile_id, license_number, is_available, partner_id, notes)
  values (v_id,
          case when v_license is not null and not exists (select 1 from public.drivers where license_number = v_license) then v_license end,
          false, p_partner_id,
          'Accès chauffeur du partenaire : conduit uniquement ses propres véhicules.');

  return v_id;
end;
$$;


-- ---------------------------------------------------------------------
-- 9. Droits
-- ---------------------------------------------------------------------
revoke execute on function public.is_zoko_driver() from public, anon;
revoke execute on function public.my_partner_driver_id() from public, anon;
revoke execute on function public.trip_open_for_me(uuid) from public, anon;
revoke execute on function public.driver_trips() from public, anon;
revoke execute on function public.driver_accept_trip(uuid) from public, anon;
revoke execute on function public.driver_release_trip(uuid) from public, anon;
revoke execute on function public.driver_trip_step(uuid, text) from public, anon;
revoke execute on function public.admin_create_partner_driver(uuid, text, text) from public, anon;
grant execute on function public.is_zoko_driver() to authenticated;
grant execute on function public.my_partner_driver_id() to authenticated;
grant execute on function public.trip_open_for_me(uuid) to authenticated;
grant execute on function public.driver_trips() to authenticated;
grant execute on function public.driver_accept_trip(uuid) to authenticated;
grant execute on function public.driver_release_trip(uuid) to authenticated;
grant execute on function public.driver_trip_step(uuid, text) to authenticated;
grant execute on function public.admin_create_partner_driver(uuid, text, text) to authenticated;
