-- =====================================================================
-- Réservation : les créneaux déjà pris s'affichent « Occupé »
--
--  Sur l'écran de réservation, chaque heure de début est vérifiée pour le
--  modèle, la date et la durée choisis. Un créneau est :
--   - « occupied »    : le modèle a des véhicules utilisables, mais tous sont
--                       pris par une réservation confirmée (donc payée) ou en
--                       cours qui chevauche ce créneau ;
--   - « unavailable » : aucun véhicule du modèle n'est utilisable à ce moment
--                       (en maintenance, véhicule partenaire non disponible…).
--  Les créneaux libres ne sont pas renvoyés.
--  p_exclude_reservation : en modification, la réservation du client ne
--  bloque pas son propre créneau.
-- =====================================================================

create or replace function public.model_slot_states(
  p_model_id uuid,
  p_starts timestamptz[],
  p_duration smallint,
  p_exclude_reservation uuid default null
)
returns table (start_at timestamptz, state text)
language sql stable security definer set search_path = ''
as $$
  with slots as (
    select s, tstzrange(s, s + make_interval(hours => p_duration)) as span
    from unnest(p_starts) as s
  ),
  usable as (
    -- véhicules du modèle utilisables sur le créneau, et s'ils sont déjà réservés
    select sl.s,
           exists (
             select 1 from public.reservations r
             where r.vehicle_id = v.id
               and r.status in ('confirmed', 'in_progress')
               and r.id is distinct from p_exclude_reservation
               and tstzrange(r.start_at, r.end_at) && sl.span
           ) as booked
    from slots sl
    join public.vehicles v on v.model_id = p_model_id and v.status = 'available'
    where public.vehicle_free_for(v.id, sl.s, upper(sl.span))
  )
  select sl.s,
         case when exists (select 1 from usable u where u.s = sl.s) then 'occupied' else 'unavailable' end
  from slots sl
  where not exists (select 1 from usable u where u.s = sl.s and not u.booked)
$$;

revoke execute on function public.model_slot_states(uuid, timestamptz[], smallint, uuid) from public, anon;
grant execute on function public.model_slot_states(uuid, timestamptz[], smallint, uuid) to authenticated;
