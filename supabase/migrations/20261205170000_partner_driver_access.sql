-- =====================================================================
-- Accès chauffeur des partenaires : notification et demande
--
--  - Quand le gérant crée (ou change) l'accès chauffeur d'un partenaire,
--     le compte client du partenaire reçoit une notification avec l'e-mail
--    de connexion (jamais le mot de passe : le gérant le lui communique).
--  - Depuis son compte client (onglet Partenaire), le partenaire qui conduit
--    peut demander son accès chauffeur, ou le redemander (mot de passe
--    oublié…) : le gérant est prévenu (partner_request_driver_access).
-- =====================================================================

alter table public.partners
  add column driver_access_requested_at timestamptz;
comment on column public.partners.driver_access_requested_at is 'Le partenaire a demandé (ou redemandé) son accès chauffeur ; effacé quand le gérant le crée ou le change.';


-- ---------------------------------------------------------------------
-- 1. Le partenaire : où en est mon accès chauffeur ?
-- ---------------------------------------------------------------------
create or replace function public.partner_driver_access()
returns table (has_access boolean, login_email text, requested_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select d.profile_id is not null, dp.email, pa.driver_access_requested_at
  from public.partners pa
  left join public.drivers d on d.partner_id = pa.profile_id
  left join public.profiles dp on dp.id = d.profile_id
  where pa.profile_id = auth.uid()
$$;


-- ---------------------------------------------------------------------
-- 2. Le partenaire demande (ou redemande) son accès chauffeur
-- ---------------------------------------------------------------------
create or replace function public.partner_request_driver_access()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_partner public.partners;
  v_name    text;
  v_has     boolean;
begin
  select * into v_partner from public.partners where profile_id = auth.uid();
  if v_partner.profile_id is null then
    raise exception 'Envoyez d''abord votre demande pour devenir partenaire.';
  end if;
  if v_partner.status not in ('pending', 'approved') then
    raise exception 'Votre compte partenaire n''est pas actif : contactez Zoko.';
  end if;
  if not v_partner.drives_self then
    raise exception 'Vous avez indiqué que Zoko conduit votre véhicule. Modifiez votre demande si vous conduisez vous-même.';
  end if;
  if v_partner.driver_access_requested_at > now() - interval '15 minutes' then
    raise exception 'Demande déjà envoyée il y a quelques minutes : le gérant va vous répondre.';
  end if;

  select full_name into v_name from public.profiles where id = auth.uid();
  v_has := exists (select 1 from public.drivers where partner_id = auth.uid());

  update public.partners set driver_access_requested_at = now() where profile_id = auth.uid();

  insert into public.notifications (user_id, type, title, body)
  select p.id, 'other',
         case when v_has then 'Accès chauffeur à renvoyer' else 'Accès chauffeur demandé' end,
         coalesce(v_name, 'Un partenaire')
         || case when v_has then ' redemande son accès chauffeur (mot de passe oublié ?).'
                 else ' demande son accès chauffeur.' end
         || case when v_partner.status = 'pending' then ' Sa demande de partenaire est encore à valider.' else '' end
         || ' Tableau de bord > Partenaires.'
  from public.profiles p
  where p.role in ('manager', 'admin') and p.is_active;
end;
$$;

revoke execute on function public.partner_driver_access() from public, anon;
revoke execute on function public.partner_request_driver_access() from public, anon;
grant execute on function public.partner_driver_access() to authenticated;
grant execute on function public.partner_request_driver_access() to authenticated;


-- ---------------------------------------------------------------------
-- 3. Accès créé ou changé par le gérant : prévenir le compte client
--    (création : admin_create_partner_driver ; changement : admin_set_driver_login,
--    qui met à jour drivers.access_granted_by)
-- ---------------------------------------------------------------------
create or replace function public.partner_driver_access_notify()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text;
begin
  if new.partner_id is null then
    return new;
  end if;
  select email into v_email from public.profiles where id = new.profile_id;

  insert into public.notifications (user_id, type, title, body)
  values (
    new.partner_id, 'other',
    case when tg_op = 'INSERT' then 'Votre accès chauffeur est prêt' else 'Votre accès chauffeur a été mis à jour' end,
    'Pour conduire, connectez-vous à l''app Zoko avec l''e-mail ' || coalesce(v_email, '(voir avec votre gérant)')
    || ' et le mot de passe que votre gérant vous communique : vous arrivez dans l''espace chauffeur. '
    || 'Ce compte client reste le vôtre pour gérer vos véhicules.'
  );

  update public.partners set driver_access_requested_at = null where profile_id = new.partner_id;
  return new;
end;
$$;

drop trigger if exists drivers_partner_access_created on public.drivers;
create trigger drivers_partner_access_created
  after insert on public.drivers
  for each row execute function public.partner_driver_access_notify();

drop trigger if exists drivers_partner_access_changed on public.drivers;
create trigger drivers_partner_access_changed
  after update of access_granted_by on public.drivers
  for each row execute function public.partner_driver_access_notify();
