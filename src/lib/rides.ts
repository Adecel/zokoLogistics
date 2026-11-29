import { NOT_CONFIGURED } from './catalog';
import { createCachedQuery } from './cached-query';
import { isSupabaseConfigured, supabase } from './supabase';

// Immediate rides: flat price per route "zone A <-> zone B" and per vehicle model.
// Zones are arrondissements or well-known quartiers, managed by the team.

export type RideZone = { id: string; city: string; name: string; district: string | null; position: number };

export type RideQuote = {
  model_id: string;
  price: number;
  ride_minutes: number; // driver pickup + trip
  available_count: number;
  drivers_free: number;
  is_estimate: boolean; // trajet sans prix fixé : prix estimé (distance IA + grille de l'équipe)
  distance_km: number | null;
};

async function fetchZones(): Promise<RideZone[]> {
  if (!isSupabaseConfigured) throw new Error(NOT_CONFIGURED);
  // RLS: clients only see active zones
  const { data, error } = await supabase
    .from('ride_zones')
    .select('id, city, name, district, position')
    .eq('is_active', true)
    .order('position')
    .order('name');
  if (error) throw new Error('Impossible de charger les zones. Vérifiez votre connexion.');
  return data as RideZone[];
}

const zones = createCachedQuery(fetchZones);

export function useRideZones() {
  const { data, ...rest } = zones.useQuery();
  return { zones: data, ...rest };
}

export function citiesOf(list: RideZone[]) {
  return [...new Set(list.map((z) => z.city))].sort();
}

export async function fetchRideQuote(from: string, to: string): Promise<RideQuote[]> {
  const { data, error } = await supabase.rpc('ride_quote', { p_from: from, p_to: to });
  if (error) throw new Error('Impossible de calculer le prix. Vérifiez votre connexion.');
  return data as RideQuote[];
}

// Ask the AI for the distance of a route that has no price yet (stored once per route).
// Returns false when the estimate could not be made; the screen then says "no price".
export async function requestRideEstimate(from: string, to: string): Promise<boolean> {
  const { data, error } = await supabase.functions.invoke('estimate-ride', { body: { from_zone_id: from, to_zone_id: to } });
  return !error && !!(data as { estimate?: unknown } | null)?.estimate;
}

// "Lumumba → Loandjili"
export function routeLabel(from: string | null | undefined, to: string | null | undefined) {
  return `${from ?? '?'} → ${to ?? '?'}`;
}
