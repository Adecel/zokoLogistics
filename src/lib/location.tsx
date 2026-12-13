import * as Location from 'expo-location';
import { useEffect, useState } from 'react';

export type Coordinates = {
  latitude: number;
  longitude: number;
};

// Hook pour obtenir la localisation actuelle du client
export function useClientLocation() {
  const [location, setLocation] = useState<Coordinates | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          setError('Permission de localisation refusée');
          setLoading(false);
          return;
        }

        const loc = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        setLocation({
          latitude: loc.coords.latitude,
          longitude: loc.coords.longitude,
        });
        setError(null);
      } catch (err) {
        setError((err as Error).message || 'Impossible de récupérer votre position');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return { location, error, loading, hasPermission: !error };
}

// Hook pour surveiller la localisation en continu (utile pour le suivi)
export function useLocationTracking(enabled: boolean = false) {
  const [location, setLocation] = useState<Coordinates | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;

    let unsubscribe: ((() => void) | null) = null;

    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          setError('Permission de localisation refusée');
          return;
        }

        const subscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            timeInterval: 5000, // 5 secondes
            distanceInterval: 10, // 10 mètres
          },
          (position) => {
            setLocation({
              latitude: position.coords.latitude,
              longitude: position.coords.longitude,
            });
            setError(null);
          }
        );
        unsubscribe = () => subscription.remove();
      } catch (err) {
        setError((err as Error).message || 'Erreur de localisation');
      }
    })();

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [enabled]);

  return { location, error };
}

// Calcul simple de distance entre deux points (en km) - Haversine
export function calculateDistance(from: Coordinates, to: Coordinates): number {
  const R = 6371; // Rayon de la Terre en km
  const dLat = ((to.latitude - from.latitude) * Math.PI) / 180;
  const dLon = ((to.longitude - from.longitude) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((from.latitude * Math.PI) / 180) *
      Math.cos((to.latitude * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Format la distance pour l'affichage
export function formatDistance(distanceKm: number): string {
  if (distanceKm < 1) {
    return `${Math.round(distanceKm * 1000)}m`;
  }
  return `${distanceKm.toFixed(1)}km`;
}
