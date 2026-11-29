import { supabase } from './supabase';

// Driver space: trips the signed-in user drives (Zoko driver, or partner driving their own vehicle)

export type DriverTrip = {
  id: string;
  reference: string;
  kind: 'rental' | 'ride';
  status: 'confirmed' | 'in_progress' | 'completed';
  start_at: string;
  end_at: string;
  model_name: string;
  plate_number: string | null;
  from_zone_name: string | null;
  to_zone_name: string | null;
  pickup_address: string;
  dropoff_address: string | null;
  client_name: string;
  contact_phone: string;
  client_notes: string | null;
  total_price: number;
  balance: number | null;
  last_location_at: string | null;
};

export async function fetchDriverTrips(): Promise<DriverTrip[]> {
  const { data, error } = await supabase.rpc('driver_trips');
  if (error) throw new Error('Impossible de charger vos courses. Vérifiez votre connexion.');
  return data as DriverTrip[];
}

export function tripTitle(t: Pick<DriverTrip, 'kind' | 'from_zone_name' | 'to_zone_name'>) {
  return t.kind === 'ride' ? `Course ${t.from_zone_name ?? ''} → ${t.to_zone_name ?? ''}` : 'Location avec chauffeur';
}
