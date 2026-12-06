-- =====================================================================
-- Équipe : l'admin modifie un membre
--
--  Tableau de bord > Équipe > Modifier :
--   - nom, téléphone et e-mail de connexion (admin_update_team_member) ;
--   - mot de passe : lien de réinitialisation envoyé par e-mail (côté
--     application, supabase.auth.resetPasswordForEmail), ou nouveau mot
--     de passe choisi par l'admin et communiqué à la personne
--     (admin_set_team_password).
--  Les mots de passe sont chiffrés : l'ancien ne peut jamais être renvoyé.
-- =====================================================================

create or replace function public.admin_update_team_member(
  p_user_id uuid,
  p_full_name text,
  p_phone text,
  p_email text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_phone text := nullif(trim(coalesce(p_phone, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Action réservée à l''administrateur';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = p_user_id and role in ('admin', 'manager', 'accountant', 'agent')
  ) then
    raise exception 'Membre de l''équipe introuvable';
  end if;
  if length(trim(coalesce(p_full_name, ''))) < 2 then
    raise exception 'Indiquez le nom complet';
  end if;
  if v_phone is null or length(coalesce(public.phone_digits(v_phone), '')) < 8 then
    raise exception 'Indiquez un numéro de téléphone valide';
  end if;
  if exists (
    select 1 from public.profiles
    where id <> p_user_id and public.phone_digits(phone) = public.phone_digits(v_phone)
  ) then
    raise exception 'Ce numéro est déjà utilisé par un autre compte';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Adresse e-mail invalide';
  end if;
  if exists (select 1 from auth.users where lower(email) = v_email and id <> p_user_id) then
    raise exception 'Cette adresse e-mail est déjà utilisée par un autre compte';
  end if;

  update auth.users
     set email = v_email,
         email_confirmed_at = coalesce(email_confirmed_at, now()),
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
           || jsonb_build_object('full_name', trim(p_full_name), 'phone', v_phone, 'email', v_email),
         updated_at = now()
   where id = p_user_id;

  perform set_config('zoko.admin_action', 'on', true);
  update public.profiles
     set full_name = trim(p_full_name), phone = v_phone, email = v_email
   where id = p_user_id;
  perform set_config('zoko.admin_action', 'off', true);
end;
$$;

revoke execute on function public.admin_update_team_member(uuid, text, text, text) from public, anon;
grant execute on function public.admin_update_team_member(uuid, text, text, text) to authenticated;


create or replace function public.admin_set_team_password(p_user_id uuid, p_password text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Action réservée à l''administrateur';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = p_user_id and role in ('admin', 'manager', 'accountant', 'agent')
  ) then
    raise exception 'Membre de l''équipe introuvable';
  end if;
  if not public.password_is_strong(p_password) then
    raise exception 'Mot de passe trop faible : 8 caractères minimum, avec une lettre, un chiffre et un caractère spécial.';
  end if;

  update auth.users
     set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
         updated_at = now()
   where id = p_user_id;
end;
$$;

revoke execute on function public.admin_set_team_password(uuid, text) from public, anon;
grant execute on function public.admin_set_team_password(uuid, text) to authenticated;
