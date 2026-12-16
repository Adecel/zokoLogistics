-- =====================================================================
-- Démarrer une course avec chauffeur : le chauffeur seulement
--
--  - Une réservation AVEC chauffeur (course ou location avec chauffeur)
--    ne peut passer « en cours » que par le chauffeur, depuis l'Espace
--    chauffeur (driver_trip_step 'start' : devant le client, paiement
--    confirmé). Personne de l'Espace Zoko (gérant, admin, Finance, agent)
--    ne peut la démarrer.
--  - Location SANS chauffeur : il n'y a pas de chauffeur pour la démarrer ;
--    l'admin la démarre toujours quand le client prend le véhicule.
--  - Repère : driver_trip_step pose zoko.driver_action = 'on' pendant son
--    action ; ce réglage n'est pas accessible depuis l'API.
-- =====================================================================

create or replace function public.reservations_start_by_driver_only()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'in_progress'
     and old.status is distinct from 'in_progress'
     and new.with_driver
     and coalesce(current_setting('zoko.driver_action', true), '') <> 'on' then
    raise exception 'Seul le chauffeur peut démarrer la course, depuis l''Espace chauffeur, une fois devant le client.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger reservations_start_by_driver_only
  before update of status on public.reservations
  for each row execute function public.reservations_start_by_driver_only();
