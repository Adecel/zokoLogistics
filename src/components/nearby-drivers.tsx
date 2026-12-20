import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';
import { Colors, Fonts, Radius, Spacing } from '../constants/zoko';
import type { NearbyDriver } from '../lib/rides';
import { LiveMap } from './live-map';

function distanceLabel(km: number | null) {
  if (km == null) return null;
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km`;
}

// Available drivers near the client, closest first, with their arrival time.
// The client does not choose: this is the order in which the ride is offered.
export function NearbyDrivers({ drivers, me }: { drivers: NearbyDriver[]; me: { latitude: number; longitude: number } | null }) {
  const located = drivers.filter((d) => d.driver_lat != null && d.driver_lng != null);
  const [first, ...rest] = located;

  return (
    <View style={styles.box}>
      <View style={styles.row}>
        <Text style={styles.title}>
          {drivers.length > 1 ? `${drivers.length} chauffeurs disponibles près de vous` : '1 chauffeur disponible près de vous'}
        </Text>
      </View>

      {first && (
        <LiveMap
          style={styles.map}
          data={{
            position: { lat: first.driver_lat!, lng: first.driver_lng! },
            trail: [],
            others: rest.map((d) => ({ lat: d.driver_lat!, lng: d.driver_lng! })),
            me: me ? { lat: me.latitude, lng: me.longitude } : null,
          }}
        />
      )}

      {drivers.map((d, i) => {
        const where = [distanceLabel(d.proximity_km), d.driver_place ? `vers ${d.driver_place}` : null].filter(Boolean).join(' · ');
        return (
          <View key={`${d.position_rank}-${d.driver_first_name}`} style={[styles.item, i === 0 && styles.itemFirst]}>
            {d.avatar_url ? (
              <Image source={{ uri: d.avatar_url }} style={styles.avatar} contentFit="cover" />
            ) : (
              <View style={[styles.avatar, styles.avatarEmpty]}>
                <Ionicons name="person" size={18} color={Colors.textMuted} />
              </View>
            )}
            <View style={styles.flex1}>
              <Text style={styles.name}>
                {d.driver_first_name}
                {i === 0 ? <Text style={styles.firstTag}>  · le plus proche</Text> : null}
              </Text>
              <Text style={styles.muted} numberOfLines={1}>
                {[d.vehicle_label, d.vehicle_color].filter(Boolean).join(' · ')}
                {where ? ` · ${where}` : ''}
              </Text>
            </View>
            <View style={styles.eta}>
              <Text style={[styles.etaValue, i === 0 && styles.etaFirst]}>{d.eta_minutes != null ? `${d.eta_minutes} min` : '—'}</Text>
              <Text style={styles.etaLabel}>arrivée</Text>
            </View>
          </View>
        );
      })}

      <Text style={styles.muted}>
        {drivers.length > 1
          ? 'Votre demande est envoyée d’abord au chauffeur le plus proche ; s’il ne répond pas, au suivant.'
          : 'Votre demande lui est envoyée dès que vous commandez.'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontFamily: Fonts.semibold, fontSize: 14, color: Colors.navy },
  map: { height: 200 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  itemFirst: { borderColor: Colors.primary, backgroundColor: '#E3F2FC' },
  avatar: { width: 40, height: 40, borderRadius: 20 },
  avatarEmpty: { alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.border },
  flex1: { flex: 1 },
  name: { fontFamily: Fonts.semibold, fontSize: 15, color: Colors.text },
  firstTag: { fontFamily: Fonts.medium, fontSize: 12, color: Colors.primary },
  muted: { fontFamily: Fonts.regular, fontSize: 13, lineHeight: 19, color: Colors.textMuted },
  eta: { alignItems: 'flex-end' },
  etaValue: { fontFamily: Fonts.bold, fontSize: 16, color: Colors.text },
  etaFirst: { color: Colors.primary },
  etaLabel: { fontFamily: Fonts.regular, fontSize: 11, color: Colors.textMuted },
});
