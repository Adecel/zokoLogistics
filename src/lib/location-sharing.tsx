import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Location from 'expo-location';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { supabase } from './supabase';

// The client shares the position of their own phone during a trip (ride or rental),
// so they and their relatives can follow it live (tracking link). Lives at the app
// root: sharing goes on while the client moves between screens, as long as the app
// is open. Stops by itself when the trip is over (the server refuses new positions).

const SEND_EVERY_MS = 5000;
const KEEP_AWAKE_TAG = 'zoko-client-share';

export type SharingState = 'off' | 'asking' | 'on' | 'denied' | 'error';

type LocationSharing = {
  reservationId: string | null; // trip being shared (null = none)
  state: SharingState;
  error: string | null;
  sentAt: string | null;
  start: (reservationId: string) => void;
  stop: () => void;
};

const Ctx = createContext<LocationSharing | null>(null);

export function LocationSharingProvider({ children }: { children: ReactNode }) {
  const [reservationId, setReservationId] = useState<string | null>(null);
  const [state, setState] = useState<SharingState>('off');
  const [error, setError] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState<string | null>(null);

  useEffect(() => {
    if (!reservationId) return;
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;
    let lastSent = 0;

    (async () => {
      setState('asking');
      setError(null);
      setSentAt(null);
      try {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (cancelled) return;
        if (perm.status !== 'granted') {
          setState('denied');
          setReservationId(null);
          return;
        }
        await activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
        const s = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.High, timeInterval: SEND_EVERY_MS, distanceInterval: 10 },
          (loc) => {
            const nowMs = Date.now();
            if (nowMs - lastSent < SEND_EVERY_MS) return;
            lastSent = nowMs;
            const { latitude, longitude, accuracy, heading, speed } = loc.coords;
            supabase
              .rpc('client_post_location', {
                p_reservation_id: reservationId,
                p_lat: latitude,
                p_lng: longitude,
                p_accuracy: accuracy,
                p_heading: heading,
                p_speed: speed,
              })
              .then(({ error: e }) => {
                if (cancelled) return;
                if (!e) {
                  setState('on');
                  setError(null);
                  setSentAt(new Date().toISOString());
                } else if (e.code === 'P0001') {
                  // Trip over (or not found): stop sharing
                  setState('error');
                  setError(e.message);
                  setReservationId(null);
                } else {
                  setState('error');
                  setError('Position non envoyée : vérifiez votre connexion.');
                }
              });
          },
          () => {
            if (!cancelled) setState('error');
          },
        );
        if (cancelled) s.remove();
        else {
          sub = s;
          setState('on');
        }
      } catch {
        if (!cancelled) {
          setState('error');
          setError('Localisation indisponible sur cet appareil.');
          setReservationId(null);
        }
      }
    })();

    return () => {
      cancelled = true;
      sub?.remove();
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    };
  }, [reservationId]);

  const start = useCallback((id: string) => setReservationId(id), []);
  const stop = useCallback(() => {
    setReservationId(null);
    setState('off');
    setError(null);
  }, []);

  const value = useMemo(
    () => ({ reservationId, state, error, sentAt, start, stop }),
    [reservationId, state, error, sentAt, start, stop],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLocationSharing() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useLocationSharing must be used inside LocationSharingProvider');
  return ctx;
}

// When the client can share their position: during the trip, or from 1 h before
// it starts (same rule as client_post_location on the server)
export function canShareLocation(r: { status: string; start_at: string }, now = Date.now()) {
  return r.status === 'in_progress' || (r.status === 'confirmed' && new Date(r.start_at).getTime() <= now + 60 * 60_000);
}
