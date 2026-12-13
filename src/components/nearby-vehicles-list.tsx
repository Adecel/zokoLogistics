import { StyleSheet, Text, View, FlatList, Pressable, ActivityIndicator } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { VehicleImage } from './vehicle-image';
import { Colors, Fonts, Radius, Spacing } from '../constants/zoko';
import { formatDistance } from '../lib/location';
import { NearbyVehicle } from '../lib/rides';
import { formatPrice } from '../constants/vehicles';

type NearbyVehicleCardProps = {
  vehicle: NearbyVehicle;
  price?: number;
  estimatedMinutes?: number;
  selected?: boolean;
  onPress?: () => void;
  loading?: boolean;
};

// Estime le temps d'arrivée en minutes basé sur la distance
// Assume une vitesse moyenne de 25 km/h (urbain avec trafic)
function estimateArrivalMinutes(distanceKm: number): number {
  const averageSpeedKmh = 25;
  return Math.ceil(distanceKm / averageSpeedKmh * 60) + 2; // +2 min pour les feux
}

export function NearbyVehicleCard({
  vehicle,
  price,
  estimatedMinutes,
  selected,
  onPress,
  loading,
}: NearbyVehicleCardProps) {
  const arrivalTime = estimatedMinutes ?? estimateArrivalMinutes(vehicle.distance_km);

  return (
    <Pressable
      style={[styles.card, selected && styles.cardSelected]}
      onPress={onPress}
      disabled={loading}
    >
      <VehicleImage uri={vehicle.photos?.[0]} size={28} style={styles.image} />

      <View style={styles.info}>
        <Text style={styles.name}>{vehicle.brand} {vehicle.model_name}</Text>
        <View style={styles.detailsRow}>
          <Ionicons name="location" size={12} color={Colors.textMuted} />
          <Text style={styles.muted}>{formatDistance(vehicle.distance_km)} · environ {arrivalTime} min</Text>
        </View>
        <Text style={styles.muted}>
          {vehicle.seats} places
        </Text>
      </View>

      <View style={styles.rightCol}>
        {price !== undefined && (
          <Text style={styles.price}>{formatPrice(price, 'FCFA')}</Text>
        )}
        {loading && <ActivityIndicator size="small" color={Colors.primary} />}
        {selected && !loading && (
          <Ionicons name="checkmark-circle" size={20} color={Colors.primary} />
        )}
      </View>
    </Pressable>
  );
}

type NearbyVehiclesListProps = {
  vehicles: NearbyVehicle[];
  prices?: Record<string, number>;
  selectedVehicleId?: string;
  onSelectVehicle?: (vehicleId: string) => void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
};

export function NearbyVehiclesList({
  vehicles,
  prices,
  selectedVehicleId,
  onSelectVehicle,
  loading,
  error,
  onRetry,
}: NearbyVehiclesListProps) {
  if (loading && vehicles.length === 0) {
    return (
      <View style={styles.centerContent}>
        <ActivityIndicator size="large" color={Colors.primary} />
        <Text style={styles.muted}>Recherche des véhicules proches…</Text>
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.centerContent}>
        <Ionicons name="alert-circle-outline" size={44} color={Colors.warning} />
        <Text style={styles.errorText}>{error}</Text>
        {onRetry && (
          <Pressable style={styles.retryButton} onPress={onRetry}>
            <Text style={styles.retryText}>Réessayer</Text>
          </Pressable>
        )}
      </View>
    );
  }

  if (vehicles.length === 0) {
    return (
      <View style={styles.centerContent}>
        <Ionicons name="car-outline" size={44} color={Colors.textMuted} />
        <Text style={styles.muted}>Aucun véhicule disponible près de vous</Text>
      </View>
    );
  }

  return (
    <FlatList
      data={vehicles}
      keyExtractor={(v) => v.id}
      scrollEnabled={false}
      renderItem={({ item }) => (
        <NearbyVehicleCard
          vehicle={item}
          price={prices?.[item.id]}
          selected={selectedVehicleId === item.id}
          onPress={() => onSelectVehicle?.(item.id)}
        />
      )}
      ItemSeparatorComponent={() => <View style={styles.separator} />}
    />
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1.5,
    borderColor: Colors.border,
  },
  cardSelected: {
    borderColor: Colors.primary,
    backgroundColor: '#E3F2FC',
  },
  image: {
    width: 72,
    height: 52,
  },
  info: {
    flex: 1,
    gap: 4,
  },
  name: {
    fontFamily: Fonts.semibold,
    fontSize: 15,
    color: Colors.text,
  },
  detailsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  muted: {
    fontFamily: Fonts.regular,
    fontSize: 13,
    color: Colors.textMuted,
  },
  rightCol: {
    alignItems: 'flex-end',
    gap: Spacing.sm,
  },
  price: {
    fontFamily: Fonts.bold,
    fontSize: 15,
    color: Colors.primary,
  },
  centerContent: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    padding: Spacing.xl,
  },
  errorText: {
    fontFamily: Fonts.regular,
    fontSize: 14,
    color: Colors.warning,
    textAlign: 'center',
  },
  retryButton: {
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: Colors.primary,
  },
  retryText: {
    fontFamily: Fonts.semibold,
    fontSize: 14,
    color: Colors.white,
  },
  separator: {
    height: Spacing.sm,
  },
});
