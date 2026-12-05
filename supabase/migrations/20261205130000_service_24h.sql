-- =====================================================================
-- Service 24 h/24, avec alerte de nuit
--
--  - Courses : plus de plage horaire (le paramètre ride_hours est retiré ;
--    reservations_before_write ne contrôle l'heure que s'il existe).
--  - Locations : départ possible à toute heure (booking_hours 00:00 → 23:30).
--  - Nuit (night_hours, 22:00 → 06:00 par défaut) : l'app prévient le client
--    que la confirmation peut prendre plus de temps (night_notice), et
--    l'équipe voit les demandes de nuit.
-- =====================================================================

delete from public.app_settings where key = 'ride_hours';

update public.app_settings
   set value = jsonb_build_object('start', '00:00', 'end', '23:30',
                                  'step_minutes', coalesce((value ->> 'step_minutes')::integer, 30))
 where key = 'booking_hours';

insert into public.app_settings (key, value, is_public, description) values
  ('night_hours', '{"start": "22:00", "end": "06:00"}', true,
   'Nuit : plage où le client est prévenu que la confirmation peut prendre plus de temps'),
  ('night_notice',
   '"Il est tard : moins de chauffeurs sont disponibles à cette heure. La confirmation peut prendre un peu plus de temps, nous cherchons le prochain chauffeur disponible et vous prévenons dès qu''il est attribué."',
   true, 'Nuit : message affiché au client (course ou location avec chauffeur)')
on conflict (key) do nothing;
