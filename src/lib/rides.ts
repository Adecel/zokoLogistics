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

// Landmarks of a zone (market, hospital, town hall…), managed by the team
export type RidePlace = { id: string; zone_id: string; name: string; position: number };

async function fetchPlaces(): Promise<RidePlace[]> {
  if (!isSupabaseConfigured) throw new Error(NOT_CONFIGURED);
  // RLS: clients only see active places
  const { data, error } = await supabase
    .from('ride_places')
    .select('id, zone_id, name, position')
    .eq('is_active', true)
    .order('position')
    .order('name');
  if (error) throw new Error('Impossible de charger les lieux. Vérifiez votre connexion.');
  return data as RidePlace[];
}

const places = createCachedQuery(fetchPlaces);

export function useRidePlaces() {
  const { data, ...rest } = places.useQuery();
  return { places: data, ...rest };
}

// What the client picked in a place field: a landmark (+ optional detail), or a free address
export type PlaceChoice = { placeId: string | null; other: boolean; detail: string };
export const EMPTY_PLACE: PlaceChoice = { placeId: null, other: false, detail: '' };

// Text saved in pickup_address / dropoff_address: "Marché Tié-Tié · devant l'entrée"
export function placeAddress(choice: PlaceChoice, list: RidePlace[]) {
  const detail = choice.detail.trim();
  if (choice.other || !choice.placeId) return detail;
  const place = list.find((p) => p.id === choice.placeId);
  if (!place) return detail;
  return detail ? `${place.name} · ${detail}` : place.name;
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

// =====================================================================
// Automatic vehicle: the client does not choose. For each model priced on the
// route, the server finds the closest free vehicle (driver GPS, or the landmark
// the driver reported). The first available row is the proposal; the same rule
// assigns the vehicle when the ride is ordered.
// =====================================================================

export type RideOffer = RideQuote & {
  proximity_km: number | null; // estimated distance driver -> client (null: unknown)
  eta_minutes: number | null;
  driver_lat: number | null; // recent GPS position of the proposed vehicle
  driver_lng: number | null;
  driver_place: string | null; // landmark the driver reported
  has_driver: boolean; // an online driver can take it now
};

export async function fetchRideOffer(
  from: string,
  to: string,
  at: { latitude: number; longitude: number } | null,
): Promise<RideOffer[]> {
  const { data, error } = await supabase.rpc('ride_auto_offer', {
    p_from: from,
    p_to: to,
    p_lat: at?.latitude ?? null,
    p_lng: at?.longitude ?? null,
  });
  if (error) throw new Error('Impossible de calculer le prix. Vérifiez votre connexion.');
  return data as RideOffer[];
}

// Available drivers near the client for the proposed vehicle, closest first
// (the order the ride will be offered in). First name, car and position only.
export type NearbyDriver = {
  position_rank: number;
  driver_first_name: string;
  avatar_url: string | null;
  vehicle_label: string;
  vehicle_color: string | null;
  proximity_km: number | null;
  eta_minutes: number | null;
  driver_lat: number | null;
  driver_lng: number | null;
  driver_place: string | null;
};

export async function fetchNearbyDrivers(
  modelId: string,
  from: string,
  at: { latitude: number; longitude: number } | null,
  minutes: number,
): Promise<NearbyDriver[]> {
  const { data, error } = await supabase.rpc('ride_nearby_drivers', {
    p_model_id: modelId,
    p_from: from,
    p_lat: at?.latitude ?? null,
    p_lng: at?.longitude ?? null,
    p_minutes: minutes,
  });
  if (error) return [];
  return data as NearbyDriver[];
}

// Uber-style search after ordering: the ride is offered to one driver at a
// time (closest first); the client is told when one accepts.
export type RideSearch = {
  dispatch_status: 'searching' | 'assigned' | 'no_driver' | 'stopped' | null;
  status: 'pending' | 'confirmed' | 'in_progress' | 'completed' | 'cancelled' | 'rejected' | 'no_show';
  drivers_contacted: number;
  started_at: string | null;
  search_seconds: number;
  cancellation_reason: string | null;
};

export async function fetchRideSearch(reservationId: string): Promise<RideSearch | null> {
  const { data, error } = await supabase.rpc('ride_search_status', { p_reservation_id: reservationId });
  if (error) throw new Error('Connexion perdue. Nouvelle tentative…');
  return (data as RideSearch[] | null)?.[0] ?? null;
}

// Late-cancellation penalties waiting for my next ride (added to its price as a charge)
export async function fetchMyPendingPenalties(): Promise<{ total: number; count: number }> {
  const { data, error } = await supabase.rpc('my_pending_penalties');
  if (error) return { total: 0, count: 0 };
  return (data as { total: number; count: number }[])[0] ?? { total: 0, count: 0 };
}

// Would cancelling this ride now cost a penalty? (driver close by or arrived)
export async function fetchCancelPenaltyPreview(reservationId: string): Promise<{ late: boolean; eta_minutes: number | null; amount: number }> {
  const { data } = await supabase.rpc('ride_cancel_penalty_preview', { p_reservation_id: reservationId });
  return (data as { late: boolean; eta_minutes: number | null; amount: number }[] | null)?.[0] ?? { late: false, eta_minutes: null, amount: 0 };
}
