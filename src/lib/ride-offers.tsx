import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { supabase } from './supabase';

// Uber style: an immediate ride is offered to one driver at a time (closest
// first), for a few seconds. Asking the server every few seconds also tells it
// the driver's app is open (« en ligne ») and moves pending searches forward.

export type RideOfferForDriver = {
  offer_id: string;
  reservation_id: string;
  reference: string;
  from_zone_name: string | null;
  to_zone_name: string | null;
  pickup_address: string;
  dropoff_address: string | null;
  total_price: number;
  model_name: string;
  plate_number: string | null;
  proximity_km: number | null;
  eta_minutes: number | null;
  ride_minutes: number;
  expires_at: string;
  seconds_left: number;
  client_first_name: string;
  client_notes: string | null;
};

const POLL_MS = 4000;

async function fetchOffer(): Promise<RideOfferForDriver | null> {
  const { data, error } = await supabase.rpc('driver_ride_offer');
  if (error) throw error;
  return (data as RideOfferForDriver[] | null)?.[0] ?? null;
}

export async function acceptRideOffer(offerId: string): Promise<string> {
  const { data, error } = await supabase.rpc('driver_accept_ride_offer', { p_offer_id: offerId });
  if (error) throw new Error(error.code === 'P0001' ? error.message : 'Acceptation impossible. Vérifiez votre connexion.');
  return data as string;
}

export async function declineRideOffer(offerId: string) {
  await supabase.rpc('driver_decline_ride_offer', { p_offer_id: offerId });
}

type Ctx = {
  offer: RideOfferForDriver | null;
  // local deadline (server seconds_left + time received), for the countdown
  deadline: number;
  duration: number; // seconds the offer had when it arrived (countdown bar)
  dismiss: () => void;
};

const OffersContext = createContext<Ctx | null>(null);

export function RideOffersProvider({ children }: { children: ReactNode }) {
  const [offer, setOffer] = useState<RideOfferForDriver | null>(null);
  const [deadline, setDeadline] = useState(0);
  const [duration, setDuration] = useState(1);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const lastId = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    const tick = () =>
      fetchOffer()
        .then((o) => {
          if (!active) return;
          // New offer: start its countdown from the server's remaining seconds
          if (o && o.offer_id !== lastId.current) {
            setDeadline(Date.now() + o.seconds_left * 1000);
            setDuration(Math.max(1, o.seconds_left));
          }
          lastId.current = o?.offer_id ?? null;
          setOffer(o);
        })
        .catch(() => {});
    tick();
    const timer = setInterval(tick, POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const dismiss = useCallback(() => setDismissed(offer?.offer_id ?? null), [offer]);
  const visible = offer && offer.offer_id !== dismissed ? offer : null;

  return <OffersContext.Provider value={{ offer: visible, deadline, duration, dismiss }}>{children}</OffersContext.Provider>;
}

export function useRideOffers() {
  const ctx = useContext(OffersContext);
  if (!ctx) throw new Error('useRideOffers must be used inside RideOffersProvider');
  return ctx;
}
