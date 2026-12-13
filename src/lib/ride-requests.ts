import { supabase } from './supabase';
import { NOT_CONFIGURED } from './catalog';
import { RealtimeChannel } from '@supabase/realtime-js';

const isSupabaseConfigured = !!supabase;

export type RideRequestStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled' | 'expired';

export type RideRequest = {
  id: string;
  status: RideRequestStatus;
  base_price: number;
  estimated_price: number;
  created_at: string;
  expires_at: string;
  accepted_by: string | null;
  accepted_at: string | null;
  reservation_id: string | null;
  time_remaining_seconds: number;
};

export type NearbyDriver = {
  driver_id: string;
  full_name: string;
  avatar_url: string | null;
  rating: number;
  rides_count: number;
  vehicle_id: string;
  vehicle_model: string;
  vehicle_photo: string | null;
  distance_km: number;
  estimated_arrival_minutes: number;
};

// Créer une demande de course
export async function createRideRequest(
  modelId: string,
  pickupLat: number,
  pickupLng: number,
  dropoffLat: number,
  dropoffLng: number,
  pickupAddress: string,
  dropoffAddress: string | null,
  basePrice: number,
  estimatedPrice?: number
): Promise<string> {
  if (!isSupabaseConfigured) throw new Error(NOT_CONFIGURED);

  const { data, error } = await supabase.rpc('create_ride_request', {
    p_model_id: modelId,
    p_pickup_lat: pickupLat,
    p_pickup_lng: pickupLng,
    p_dropoff_lat: dropoffLat,
    p_dropoff_lng: dropoffLng,
    p_pickup_address: pickupAddress,
    p_dropoff_address: dropoffAddress,
    p_base_price: basePrice,
    p_estimated_price: estimatedPrice,
  });

  if (error) throw new Error('Impossible de créer la demande. Vérifiez votre connexion.');
  return data as string;
}

// Récupérer les chauffeurs proches pour une demande
export async function getNearbyDrivers(requestId: string): Promise<NearbyDriver[]> {
  if (!isSupabaseConfigured) throw new Error(NOT_CONFIGURED);

  const { data, error } = await supabase.rpc('nearby_drivers_for_request', {
    p_request_id: requestId,
  });

  if (error) throw new Error('Impossible de charger les chauffeurs. Vérifiez votre connexion.');
  return (data as NearbyDriver[]) || [];
}

// Récupérer le statut d'une demande
export async function getRideRequest(requestId: string): Promise<RideRequest | null> {
  if (!isSupabaseConfigured) throw new Error(NOT_CONFIGURED);

  const { data, error } = await supabase.rpc('get_ride_request', {
    p_request_id: requestId,
  });

  if (error) throw new Error('Impossible de charger la demande. Vérifiez votre connexion.');
  return ((data as RideRequest[]) || [])[0] || null;
}

// Chauffeur accepte une demande
export async function acceptRideRequest(requestId: string): Promise<string> {
  if (!isSupabaseConfigured) throw new Error(NOT_CONFIGURED);

  const { data, error } = await supabase.rpc('driver_accept_ride_request', {
    p_request_id: requestId,
  });

  if (error) throw new Error(error.message || 'Impossible d\'accepter la demande.');
  return data as string; // Returns reservation_id
}

// Chauffeur refuse une demande
export async function declineRideRequest(requestId: string): Promise<void> {
  if (!isSupabaseConfigured) throw new Error(NOT_CONFIGURED);

  const { error } = await supabase.rpc('driver_decline_ride_request', {
    p_request_id: requestId,
  });

  if (error) throw new Error('Impossible de refuser la demande.');
}

// Client annule une demande
export async function cancelRideRequest(requestId: string): Promise<void> {
  if (!isSupabaseConfigured) throw new Error(NOT_CONFIGURED);

  const { error } = await supabase.rpc('cancel_ride_request', {
    p_request_id: requestId,
  });

  if (error) throw new Error('Impossible d\'annuler la demande.');
}

// S'abonner aux mises à jour d'une demande en temps réel
export function subscribeToRideRequest(
  requestId: string,
  callback: (request: RideRequest) => void
): RealtimeChannel | null {
  if (!isSupabaseConfigured) return null;

  const channel = supabase
    .channel(`ride_request:${requestId}`)
    .on('postgres_changes', {
      event: 'UPDATE',
      schema: 'public',
      table: 'ride_requests',
      filter: `id=eq.${requestId}`,
    }, async () => {
      const request = await getRideRequest(requestId);
      if (request) callback(request);
    })
    .subscribe();

  return channel;
}

// S'abonner aux nouvelles demandes (pour les chauffeurs)
export function subscribeToRideRequests(
  callback: (notification: { request_id: string; model_id: string }) => void
): RealtimeChannel | null {
  if (!isSupabaseConfigured) return null;

  const channel = supabase.channel('ride_requests').on('broadcast', {
    event: 'ride_request',
  }, (payload) => {
    callback(payload.payload);
  }).subscribe();

  return channel;
}
