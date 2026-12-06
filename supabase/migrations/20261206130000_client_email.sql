-- =====================================================================
-- Clients : le gérant ou l'admin change l'e-mail de connexion
--
--  Tableau de bord > Clients > fiche client > « E-mail de connexion ».
--  Le client se connecte ensuite avec la nouvelle adresse (même mot de passe).
--  Mot de passe oublié : bouton « Envoyer un lien » sur la même fiche
--  (supabase.auth.resetPasswordForEmail, côté application).
-- =====================================================================

create or replace function public.admin_set_client_email(p_user_id uuid, p_email text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  if not public.is_manager() then
    raise exception 'Action réservée au gérant et à l''administrateur';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id and role = 'client') then
    raise exception 'Client introuvable';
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
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('email', v_email),
         updated_at = now()
   where id = p_user_id;

  perform set_config('zoko.admin_action', 'on', true);
  update public.profiles set email = v_email where id = p_user_id;
  perform set_config('zoko.admin_action', 'off', true);
end;
$$;

revoke execute on function public.admin_set_client_email(uuid, text) from public, anon;
grant execute on function public.admin_set_client_email(uuid, text) to authenticated;
