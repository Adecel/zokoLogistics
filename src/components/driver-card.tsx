import { StyleSheet, Text, View, Pressable, Image, ActivityIndicator } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Colors, Fonts, Radius, Spacing } from '../constants/zoko';
import { NearbyDriver } from '../lib/ride-requests';

type DriverCardProps = {
  driver: NearbyDriver;
  selected?: boolean;
  onAccept?: () => void;
  onDecline?: () => void;
  loading?: boolean;
};

export function DriverCard({ driver, selected, onAccept, onDecline, loading }: DriverCardProps) {
  return (
    <View style={[styles.card, selected && styles.cardSelected]}>
      <View style={styles.header}>
        {driver.avatar_url && (
          <Image source={{ uri: driver.avatar_url }} style={styles.avatar} />
        )}

        <View style={styles.info}>
          <View style={styles.nameRow}>
            <Text style={styles.name}>{driver.full_name}</Text>
            <View style={styles.rating}>
              <Ionicons name="star" size={12} color={Colors.primary} />
              <Text style={styles.ratingText}>{driver.rating.toFixed(2)}</Text>
            </View>
          </View>
          <Text style={styles.muted}>{driver.rides_count.toLocaleString('fr-FR')} courses</Text>
        </View>

        <View style={styles.rightCol}>
          <Text style={styles.time}>{driver.estimated_arrival_minutes} min</Text>
          <Text style={styles.muted}>{driver.distance_km.toFixed(1)} km</Text>
        </View>
      </View>

      <View style={styles.vehicle}>
        {driver.vehicle_photo && (
          <Image source={{ uri: driver.vehicle_photo }} style={styles.vehicleImage} />
        )}
        <Text style={styles.vehicleModel}>{driver.vehicle_model}</Text>
      </View>

      {(onAccept || onDecline) && (
        <View style={styles.actions}>
          <Pressable
            style={[styles.button, styles.declineButton]}
            onPress={onDecline}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator size="small" color={Colors.text} />
            ) : (
              <Text style={styles.buttonText}>Refuser</Text>
            )}
          </Pressable>
          <Pressable
            style={[styles.button, styles.acceptButton]}
            onPress={onAccept}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator size="small" color={Colors.white} />
            ) : (
              <Text style={[styles.buttonText, styles.acceptButtonText]}>Accepter</Text>
            )}
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: Colors.white,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: Spacing.md,
    gap: Spacing.md,
    marginBottom: Spacing.md,
  },
  cardSelected: {
    borderColor: Colors.primary,
    backgroundColor: '#E3F2FC',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
  },
  info: {
    flex: 1,
    gap: 4,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  name: {
    fontFamily: Fonts.semibold,
    fontSize: 15,
    color: Colors.text,
  },
  rating: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
    borderRadius: Radius.sm,
    backgroundColor: '#FFF3E0',
  },
  ratingText: {
    fontFamily: Fonts.medium,
    fontSize: 11,
    color: Colors.primary,
  },
  muted: {
    fontFamily: Fonts.regular,
    fontSize: 12,
    color: Colors.textMuted,
  },
  rightCol: {
    alignItems: 'flex-end',
    gap: 2,
  },
  time: {
    fontFamily: Fonts.semibold,
    fontSize: 16,
    color: Colors.text,
  },
  vehicle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
    backgroundColor: Colors.background,
  },
  vehicleImage: {
    width: 40,
    height: 30,
    resizeMode: 'contain',
  },
  vehicleModel: {
    flex: 1,
    fontFamily: Fonts.regular,
    fontSize: 13,
    color: Colors.text,
  },
  actions: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  button: {
    flex: 1,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  declineButton: {
    borderWidth: 1,
    borderColor: Colors.border,
  },
  acceptButton: {
    backgroundColor: Colors.primary,
  },
  buttonText: {
    fontFamily: Fonts.semibold,
    fontSize: 14,
    color: Colors.text,
  },
  acceptButtonText: {
    color: Colors.white,
  },
});
