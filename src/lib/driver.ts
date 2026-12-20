import { supabase } from './supabase';

// Driver space: trips the signed-in driver drives (Zoko driver, or partner driving
// their own vehicle) + reservations without a driver that they can take.

export type DriverTrip = {
  id: string;
  reference: string;
  kind: 'rental' | 'ride';
  status: 'pending' | 'confirmed' | 'in_progress' | 'completed';
  start_at: string;
  end_at: string;
  duration_hours: number;
  model_name: string;
  plate_number: string | null;
  vehicle_assigned: boolean;
  from_zone_name: string | null;
  to_zone_name: string | null;
  pickup_address: string;
  dropoff_address: string | null;
  client_name: string; // first name only until the driver accepts
  contact_phone: string | null; // null until the driver accepts
  client_notes: string | null;
  total_price: number;
  balance: number | null;
  last_location_at: string | null;
  is_mine: boolean; // false = without a driver, open to take
  accepted_at: string | null;
  en_route_at: string | null;
  arrived_at: string | null;
};

export async function fetchDriverTrips(): Promise<DriverTrip[]> {
  const { data, error } = await supabase.rpc('driver_trips');
  if (error) throw new Error('Impossible de charger vos courses. Vérifiez votre connexion.');
  return data as DriverTrip[];
}

export function tripTitle(t: Pick<DriverTrip, 'kind' | 'from_zone_name' | 'to_zone_name'>) {
  return t.kind === 'ride' ? `Course ${t.from_zone_name ?? ''} → ${t.to_zone_name ?? ''}` : 'Location avec chauffeur';
}

// Where the trip stands, driver side
export type TripStage = 'open' | 'to_accept' | 'accepted' | 'en_route' | 'arrived' | 'in_progress' | 'completed';

export function tripStage(t: DriverTrip): TripStage {
  if (!t.is_mine) return 'open';
  if (t.status === 'in_progress') return 'in_progress';
  if (t.status === 'completed') return 'completed';
  if (t.arrived_at) return 'arrived';
  if (t.en_route_at) return 'en_route';
  if (t.accepted_at) return 'accepted';
  return 'to_accept';
}

export const STAGE_LABELS: Record<TripStage, string> = {
  open: 'Sans chauffeur',
  to_accept: 'À accepter',
  accepted: 'Acceptée',
  en_route: 'En route',
  arrived: 'Devant le client',
  in_progress: 'En cours',
  completed: 'Terminée',
};

// Payment confirmed by Zoko = reservation approved
export const isApproved = (t: Pick<DriverTrip, 'status'>) => t.status !== 'pending';

// Server actions. Business errors (P0001) are already in French.
async function call(fn: string, args: Record<string, unknown>) {
  const { error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.code === 'P0001' ? error.message : 'Action impossible. Vérifiez votre connexion.');
}

export const acceptTrip = (id: string) => call('driver_accept_trip', { p_reservation_id: id });
// Refuse / give back a trip (before leaving): Zoko picks another driver right away.
// 'searching': ride offered again to the closest drivers · 'reassigned': another
// driver was assigned · 'open': nobody free, the team takes over
export type ReleaseResult = 'searching' | 'reassigned' | 'open';
export async function releaseTrip(id: string, reason?: string): Promise<ReleaseResult> {
  const { data, error } = await supabase.rpc('driver_release_trip', { p_reservation_id: id, p_reason: reason ?? null });
  if (error) throw new Error(error.code === 'P0001' ? error.message : 'Action impossible. Vérifiez votre connexion.');
  return data as ReleaseResult;
}

export const REFUSE_REASONS = ['Trop loin', 'Véhicule indisponible', 'Empêchement personnel', 'Autre'];
export type TripStep = 'en_route' | 'arrived' | 'start' | 'finish' | 'ask_confirmation';
export const tripStep = (id: string, step: TripStep) => call('driver_trip_step', { p_reservation_id: id, p_step: step });

// The driver's manager (who opened their access): call / WhatsApp buttons
export type ManagerContact = { full_name: string; phone: string };

export async function fetchManagerContact(): Promise<ManagerContact | null> {
  const { data, error } = await supabase.rpc('driver_manager_contact');
  if (error) return null;
  return ((data as ManagerContact[] | null) ?? [])[0] ?? null;
}

// Another trip of mine already under way (in progress, or on my way / at another client)
export function busyTrip(trips: DriverTrip[], exceptId: string) {
  return trips.find((t) => t.id !== exceptId && t.is_mine && ['en_route', 'arrived', 'in_progress'].includes(tripStage(t))) ?? null;
}
