import { useEffect, useState } from 'react';
import type { MapData } from './map-html';
import type { Settings } from './settings';
import { supabase } from './supabase';

// Live trip tracking: the driver's phone and/or the client's phone send their position;
// the client (and anyone with the shared link) reads it with trip_tracking(token).

export type Tracking = {
  reference: string;
  status: 'pending' | 'confirmed' | 'in_progress' | 'completed' | 'cancelled' | 'rejected' | 'no_show';
  active: boolean;
  kind?: 'rental' | 'ride';
  with_driver?: boolean;
  from_zone?: string | null;
  to_zone?: string | null;
  pickup_address?: string;
  dropoff_address?: string | null;
  start_at?: string;
  started_at?: string | null;
  ended_at?: string | null;
  vehicle?: string | null;
  plate?: string | null;
  color?: string | null;
  driver?: string | null;
  last?: {
    lat: number;
    lng: number;
    heading: number | null;
    speed: number | null;
    recorded_at: string;
    source?: 'driver' | 'client';
  } | null;
  trail?: [number, number][];
};

export const TRACKING_POLL_MS = 5000;

export async function fetchTracking(token: string): Promise<Tracking | null> {
  const { data, error } = await supabase.rpc('trip_tracking', { p_token: token });
  if (error) throw new Error('Suivi indisponible. Vérifiez votre connexion.');
  return (data as Tracking | null) ?? null;
}

export function toMapData(t: Tracking | null): MapData {
  return {
    position: t?.last ? { lat: t.last.lat, lng: t.last.lng, heading: t.last.heading } : null,
    trail: t?.trail ?? [],
  };
}

// Public link anyone can open in a browser (no account needed)
// Words for the trip: a ride, a rental with a driver, or a rental the client drives
export function tripWords(t: Pick<Tracking, 'kind' | 'with_driver'>) {
  const ride = t.kind === 'ride';
  return {
    ride,
    noun: ride ? 'Course' : 'Réservation',
    title: ride ? 'Suivi de course en direct' : 'Suivi de trajet en direct',
  };
}

export function trackingUrl(settings: Pick<Settings, 'public_web_url'>, token: string) {
  const base = (settings.public_web_url || 'https://zoko.expo.app').replace(/\/+$/, '');
  return `${base}/suivi/${token}`;
}

// "il y a 12 s" / "il y a 3 min"
export function sinceLabel(iso: string | undefined | null, now: number) {
  if (!iso) return null;
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `il y a ${s} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `il y a ${m} min` : `il y a ${Math.round(m / 60)} h`;
}

// Poll the tracking every few seconds while the screen is shown (null token = nothing to follow)
export function useTracking(token: string | null | undefined) {
  const [tracking, setTracking] = useState<Tracking | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!token) return;
    let active = true;
    async function tick() {
      try {
        const t = await fetchTracking(token!);
        if (!active) return;
        setTracking(t);
        setError(null);
      } catch (e) {
        if (active) setError((e as Error).message);
      } finally {
        if (active) {
          setLoaded(true);
          setNow(Date.now());
        }
      }
    }
    tick();
    const timer = setInterval(tick, TRACKING_POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [token]);

  return { tracking, error, loaded, now };
}
