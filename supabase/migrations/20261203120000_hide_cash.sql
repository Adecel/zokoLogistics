-- =====================================================================
-- Paiement en espèces masqué
--  - « Espèces » est désactivé dans les moyens de paiement (réactivable dans
--    Tableau de bord > Paramètres > Paiement).
--  - Un client ne peut plus déclarer un paiement avec un moyen désactivé.
--  - Les courses se paient alors dans l'app (Mobile Money, virement).
-- =====================================================================

update public.app_settings
   set value = (
     select jsonb_agg(case when m ->> 'method' = 'cash' then jsonb_set(m, '{enabled}', 'false'::jsonb) else m end)
     from jsonb_array_elements(value) m
   )
 where key = 'payment_methods' and jsonb_typeof(value) = 'array';

-- Règles des paiements déclarés par le client (reprise de 20261130120000_finance_access.sql + contrôle du moyen)
create or replace function public.payments_before_write()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.can_handle_money() and auth.uid() is not null then
    -- Le client déclare son paiement ; un agent le valide ensuite
    if tg_op = 'UPDATE' then
      raise exception 'Action non autorisée';
    end if;
    if not exists (select 1 from public.reservations r where r.id = new.reservation_id and r.client_id = auth.uid()) then
      raise exception 'Réservation introuvable';
    end if;
    -- La preuve doit être dans le dossier du client
    if new.proof_path is not null and split_part(new.proof_path, '/', 1) <> auth.uid()::text then
      raise exception 'Preuve de paiement invalide';
    end if;
    -- Le moyen choisi doit être proposé (ex. espèces désactivées dans les paramètres)
    if not exists (
      select 1 from jsonb_array_elements(coalesce(public.setting('payment_methods'), '[]'::jsonb)) m
      where m ->> 'method' = new.method::text and coalesce((m ->> 'enabled')::boolean, true)
    ) then
      raise exception 'Ce moyen de paiement n''est pas proposé. Choisissez-en un autre.';
    end if;
    new.kind := 'payment';
    new.status := 'pending';
    new.paid_at := null;
    new.verified_by := null;
    new.verified_at := null;
    if new.method::text = 'cash' then
      new.transaction_reference := null;  -- encaissé par le chauffeur, validé ensuite par l'équipe
    end if;
  end if;

  if tg_op = 'INSERT' then
    new.recorded_by := coalesce(new.recorded_by, auth.uid());
  end if;

  if new.status = 'succeeded' and (tg_op = 'INSERT' or old.status <> 'succeeded') then
    new.paid_at := coalesce(new.paid_at, now());
    new.verified_at := coalesce(new.verified_at, now());
    new.verified_by := coalesce(new.verified_by, auth.uid());
  end if;
  return new;
end;
$$;
