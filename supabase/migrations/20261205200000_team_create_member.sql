-- =====================================================================
-- Équipe : l'admin crée directement le compte d'un membre
--
--  Tableau de bord > Équipe > Ajouter un membre > « Nouveau compte » :
--  nom, téléphone, e-mail, mot de passe et rôle (admin, gérant, finance,
--  agent). Le compte est actif tout de suite ; l'admin communique l'e-mail
--  et le mot de passe à la personne.
--  Mot de passe : mêmes règles que l'application (8 caractères minimum,
--  une lettre, un chiffre, un caractère spécial).
-- =====================================================================

create or replace function public.password_is_strong(p_password text)
returns boolean
language sql immutable set search_path = ''
as $$
  select length(coalesce(p_password, '')) >= 8
     and p_password ~ '[[:alpha:]]'
     and p_password ~ '[0-9]'
     and p_password ~ '[^[:alnum:][:space:]]'
$$;

create or replace function public.admin_create_team_member(
  p_full_name text,
  p_phone text,
  p_email text,
  p_password text,
  p_role public.user_role
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id    uuid := gen_random_uuid();
  v_email text := lower(trim(coalesce(p_email, '')));
  v_phone text := nullif(trim(coalesce(p_phone, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Action réservée à l''administrateur';
  end if;
  if p_role not in ('admin', 'manager', 'accountant', 'agent') then
    raise exception 'Rôle invalide pour un membre de l''équipe';
  end if;
  if length(trim(coalesce(p_full_name, ''))) < 2 then
    raise exception 'Indiquez le nom complet';
  end if;
  if v_phone is null or length(coalesce(public.phone_digits(v_phone), '')) < 8 then
    raise exception 'Indiquez un numéro de téléphone valide';
  end if;
  if exists (select 1 from public.profiles where public.phone_digits(phone) = public.phone_digits(v_phone)) then
    raise exception 'Ce numéro est déjà utilisé par un autre compte';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Adresse e-mail invalide';
  end if;
  if exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception 'Cette adresse e-mail est déjà utilisée par un autre compte : donnez-lui plutôt un rôle (« Compte existant »).';
  end if;
  if not public.password_is_strong(p_password) then
    raise exception 'Mot de passe trop faible : 8 caractères minimum, avec une lettre, un chiffre et un caractère spécial.';
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change
  ) values (
    '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
    v_email, extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider": "email", "providers": ["email"]}'::jsonb,
    jsonb_build_object('full_name', trim(p_full_name), 'phone', v_phone, 'email', v_email),
    now(), now(), '', '', '', ''
  );

  -- Le profil est créé par handle_new_user ; on lui donne son rôle
  perform set_config('zoko.admin_action', 'on', true);
  update public.profiles set role = p_role, requested_role = null where id = v_id;
  perform set_config('zoko.admin_action', 'off', true);

  return v_id;
end;
$$;

revoke execute on function public.admin_create_team_member(text, text, text, text, public.user_role) from public, anon;
grant execute on function public.admin_create_team_member(text, text, text, text, public.user_role) to authenticated;
