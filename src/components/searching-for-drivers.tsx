import { StyleSheet, Text, View, FlatList, Pressable, ActivityIndicator } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { Colors, Fonts, Radius, Spacing } from '../constants/zoko';
import { NearbyDriver, RideRequest, getNearbyDrivers, getRideRequest } from '../lib/ride-requests';
import { DriverCard } from './driver-card';

type SearchingForDriversProps = {
  requestId: string;
  onDriverAccepted?: (reservationId: string) => void;
  onCancelled?: () => void;
  maxWaitTime?: number; // en secondes
};

export function SearchingForDrivers({
  requestId,
  onDriverAccepted,
  onCancelled,
  maxWaitTime = 300, // 5 minutes par défaut
}: SearchingForDriversProps) {
  const [drivers, setDrivers] = useState<NearbyDriver[]>([]);
  const [request, setRequest] = useState<RideRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(maxWaitTime);
  const [acceptingDriver, setAcceptingDriver] = useState<string | null>(null);

  // Charger les chauffeurs proches
  useEffect(() => {
    (async () => {
      try {
        setLoading(true);
        const nearby = await getNearbyDrivers(requestId);
        setDrivers(nearby);
        setError(null);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    })();
  }, [requestId]);

  // Charger et mettre à jour le statut de la demande
  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;

    (async () => {
      try {
        const req = await getRideRequest(requestId);
        if (req) {
          setRequest(req);

          // Si acceptée, trigger le callback
          if (req.status === 'accepted' && req.reservation_id) {
            onDriverAccepted?.(req.reservation_id);
            return;
          }

          // Si rejetée/annulée/expirée
          if (req.status !== 'pending') {
            onCancelled?.();
            return;
          }
        }
      } catch (err) {
        console.error('Erreur lors de la récupération du statut:', err);
      }
    })();

    // Mettre à jour le countdown
    interval = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          onCancelled?.();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [requestId, onDriverAccepted, onCancelled]);

  // Recharger les chauffeurs tous les 5 secondes
  useEffect(() => {
    const interval = setInterval(async () => {
      try {
        const nearby = await getNearbyDrivers(requestId);
        setDrivers(nearby);
      } catch (err) {
        console.error('Erreur lors de la réactualisation des chauffeurs:', err);
      }
    }, 5000);

    return () => clearInterval(interval);
  }, [requestId]);

  const formatCountdown = (seconds: number) => {
    const minutes = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${minutes}:${secs.toString().padStart(2, '0')}`;
  };

  if (loading && drivers.length === 0) {
    return (
      <View style={styles.container}>
        <View style={styles.centerContent}>
          <ActivityIndicator size="large" color={Colors.primary} />
          <Text style={styles.muted}>Recherche des chauffeurs proches…</Text>
        </View>
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.container}>
        <View style={styles.centerContent}>
          <Ionicons name="alert-circle-outline" size={44} color={Colors.warning} />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Recherche en cours…</Text>
          <Text style={styles.subtitle}>{drivers.length} chauffeur(s) trouvé(s)</Text>
        </View>
        <View style={styles.countdown}>
          <Text style={styles.countdownText}>{formatCountdown(countdown)}</Text>
        </View>
      </View>

      {drivers.length === 0 ? (
        <View style={styles.emptyState}>
          <Ionicons name="car-outline" size={44} color={Colors.textMuted} />
          <Text style={styles.muted}>Aucun chauffeur disponible pour le moment</Text>
          <Text style={styles.smallText}>Les chauffeurs trouvés apparaîtront ici</Text>
        </View>
      ) : (
        <FlatList
          data={drivers}
          keyExtractor={(d) => d.driver_id}
          renderItem={({ item }) => (
            <DriverCard
              driver={item}
              loading={acceptingDriver === item.driver_id}
              onAccept={async () => {
                // TODO: Appeler acceptRideRequest(requestId)
              }}
              onDecline={() => {
                // TODO: Appeler declineRideRequest(requestId)
              }}
            />
          )}
          contentContainerStyle={styles.listContent}
          scrollEnabled={true}
        />
      )}

      <Pressable
        style={[styles.cancelButton, countdown <= 10 && styles.cancelButtonWarning]}
        onPress={onCancelled}
      >
        <Ionicons
          name="close-circle"
          size={18}
          color={countdown <= 10 ? Colors.danger : Colors.textMuted}
        />
        <Text style={[styles.cancelText, countdown <= 10 && styles.cancelTextWarning]}>
          Annuler la recherche
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    backgroundColor: Colors.white,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  title: {
    fontFamily: Fonts.semibold,
    fontSize: 16,
    color: Colors.text,
  },
  subtitle: {
    fontFamily: Fonts.regular,
    fontSize: 12,
    color: Colors.textMuted,
    marginTop: 2,
  },
  countdown: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
    backgroundColor: Colors.background,
  },
  countdownText: {
    fontFamily: Fonts.bold,
    fontSize: 16,
    color: Colors.primary,
  },
  centerContent: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
  },
  muted: {
    fontFamily: Fonts.regular,
    fontSize: 14,
    color: Colors.textMuted,
    textAlign: 'center',
  },
  smallText: {
    fontFamily: Fonts.regular,
    fontSize: 12,
    color: Colors.textMuted,
    marginTop: Spacing.sm,
  },
  errorText: {
    fontFamily: Fonts.regular,
    fontSize: 14,
    color: Colors.warning,
    textAlign: 'center',
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
  },
  listContent: {
    padding: Spacing.md,
    gap: Spacing.md,
  },
  cancelButton: {
    marginHorizontal: Spacing.lg,
    marginBottom: Spacing.lg,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.lg,
    borderRadius: Radius.md,
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
  },
  cancelButtonWarning: {
    borderColor: Colors.danger,
    backgroundColor: '#FDECEC',
  },
  cancelText: {
    fontFamily: Fonts.semibold,
    fontSize: 14,
    color: Colors.textMuted,
  },
  cancelTextWarning: {
    color: Colors.danger,
  },
});
