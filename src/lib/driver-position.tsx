import * as Location from 'expo-location';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { supabase } from './supabase';

// Where the driver is, so Zoko assigns each ride to the closest free vehicle.
//  - GPS: sent by itself while the driver space is open and location is allowed.
//  - Landmark (zone → place): asked every N minutes when the manager turns on
//    « driver_position_reports_enabled » (Paramètres > Courses immédiates).

export type DriverPosition = {
  reports_enabled: boolean;
  report_minutes: number;
  gps_at: string | null;
  landmark_at: string | null;
  zone_name: string | null;
  place_name: string | null;
  accepting_rides: boolean; // « En ligne » switch: receives immediate rides
};

export type GpsState = 'pending' | 'on' | 'off';

const POLL_MS = 60_000;
const CHECK_MS = 30_000;
const SNOOZE_MS = 3 * 60_000;

export async function fetchMyPosition(): Promise<DriverPosition | null> {
  const { data, error } = await supabase.rpc('my_driver_position');
  if (error) throw new Error('Position indisponible. Vérifiez votre connexion.');
  return (data as DriverPosition[] | null)?.[0] ?? null;
}

export async function reportPosition(p: { lat: number; lng: number } | { zoneId: string; placeId: string | null }) {
  const args =
    'lat' in p
      ? { p_lat: p.lat, p_lng: p.lng }
      : { p_zone_id: p.zoneId, p_place_id: p.placeId };
  const { error } = await supabase.rpc('driver_report_position', args);
  if (error) throw new Error(error.code === 'P0001' ? error.message : 'Envoi impossible. Vérifiez votre connexion.');
}

// « En ligne / Hors ligne »: only online drivers (app open + switch on) are offered rides
export async function setOnline(online: boolean) {
  const { error } = await supabase.rpc('driver_set_online', { p_online: online });
  if (error) throw new Error(error.code === 'P0001' ? error.message : 'Changement impossible. Vérifiez votre connexion.');
}

// Is a landmark report due? (only when the manager asks for them)
export function landmarkDue(pos: DriverPosition | null, now = Date.now()) {
  if (!pos?.reports_enabled || !pos.accepting_rides) return false;
  if (!pos.landmark_at) return true;
  return now - Date.parse(pos.landmark_at) >= pos.report_minutes * 60_000;
}

type Ctx = {
  position: DriverPosition | null;
  gps: GpsState;
  promptOpen: boolean;
  openPrompt: () => void;
  closePrompt: (reported: boolean) => void;
  reload: () => Promise<void>;
  toggleOnline: (online: boolean) => Promise<void>;
};

const PositionContext = createContext<Ctx | null>(null);

export function DriverPositionProvider({ children }: { children: ReactNode }) {
  const [position, setPosition] = useState<DriverPosition | null>(null);
  const [gps, setGps] = useState<GpsState>('pending');
  const [promptOpen, setPromptOpen] = useState(false);
  const snoozeUntil = useRef(0);

  const reload = useCallback(async () => {
    try {
      setPosition(await fetchMyPosition());
    } catch {
      // keep the last known state; the next poll retries
    }
  }, []);

  // Manager's setting and last reports, kept fresh (the setting can change any time)
  useEffect(() => {
    let active = true;
    const tick = () =>
      fetchMyPosition()
        .then((p) => active && setPosition(p))
        .catch(() => {});
    tick();
    const timer = setInterval(tick, POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  // GPS sent by itself while the app is open (the server keeps one write every 20 s at most)
  useEffect(() => {
    let active = true;
    let sub: Location.LocationSubscription | null = null;
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (!active) return;
      if (status !== 'granted') return setGps('off');
      const s = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.Balanced, timeInterval: 60_000, distanceInterval: 50 },
        (loc) => {
          setGps('on');
          reportPosition({ lat: loc.coords.latitude, lng: loc.coords.longitude }).catch(() => {});
        },
      );
      if (active) sub = s;
      else s.remove();
    })().catch(() => active && setGps('off'));
    return () => {
      active = false;
      sub?.remove();
    };
  }, []);

  // Ask for the landmark every N minutes, when the manager wants it
  useEffect(() => {
    if (!position?.reports_enabled) return;
    const check = () => {
      if (landmarkDue(position) && Date.now() >= snoozeUntil.current) setPromptOpen(true);
    };
    check();
    const timer = setInterval(check, CHECK_MS);
    return () => clearInterval(timer);
  }, [position]);

  const value: Ctx = {
    position,
    gps,
    promptOpen,
    openPrompt: () => setPromptOpen(true),
    closePrompt: (reported) => {
      if (!reported) snoozeUntil.current = Date.now() + SNOOZE_MS;
      setPromptOpen(false);
      if (reported) reload();
    },
    reload,
    toggleOnline: async (online) => {
      await setOnline(online);
      await reload();
    },
  };

  return <PositionContext.Provider value={value}>{children}</PositionContext.Provider>;
}

export function useDriverPosition() {
  const ctx = useContext(PositionContext);
  if (!ctx) throw new Error('useDriverPosition must be used inside DriverPositionProvider');
  return ctx;
}
