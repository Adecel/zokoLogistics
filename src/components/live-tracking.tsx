import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Text, View } from 'react-native';
import { Colors, Fonts, Radius, Spacing } from '../constants/zoko';
import { sinceLabel, toMapData, tripWords, type Tracking } from '../lib/tracking';
import { LiveMap } from './live-map';

function statusOf(t: Tracking): { label: string; color: string } {
  const { ride } = tripWords(t);
  switch (t.status) {
    case 'pending':
      return { label: 'En attente de confirmation', color: Colors.warning };
    case 'confirmed':
      return { label: ride || t.with_driver ? 'Le chauffeur arrive' : 'Location confirmée', color: Colors.primary };
    case 'in_progress':
      return { label: ride ? 'Course en cours' : 'Location en cours', color: Colors.success };
    case 'completed':
      return { label: ride ? 'Arrivé à destination' : 'Location terminée', color: Colors.textMuted };
    default:
      return { label: ride ? 'Course annulée' : 'Réservation annulée', color: Colors.danger };
  }
}

// Map + trip summary, shared by the client screen and the public tracking page
export function LiveTracking({ tracking, now, mapHeight = 280 }: { tracking: Tracking; now: number; mapHeight?: number }) {
  const st = statusOf(tracking);
  const since = sinceLabel(tracking.last?.recorded_at, now);
  const stale = tracking.last ? now - new Date(tracking.last.recorded_at).getTime() > 2 * 60_000 : false;

  return (
    <View style={styles.wrap}>
      <View style={styles.statusRow}>
        <View style={[styles.dot, { backgroundColor: st.color }]} />
        <Text style={[styles.status, { color: st.color }]}>{st.label}</Text>
        {tracking.active && since ? <Text style={styles.since}>Position {since}</Text> : null}
      </View>

      {tracking.active ? (
        <LiveMap data={toMapData(tracking)} style={{ height: mapHeight }} />
      ) : (
        <View style={styles.ended}>
          <Ionicons name="flag-outline" size={28} color={Colors.textMuted} />
          <Text style={styles.endedText}>Le suivi de ce trajet est terminé.</Text>
        </View>
      )}
      {tracking.active && stale && (
        <Text style={styles.warning}>Dernière position reçue {since} : le téléphone {tracking.last?.source === 'client' ? 'du client' : 'du chauffeur'} n’a peut-être plus de réseau, ou l’application est fermée.</Text>
      )}

      {tracking.active && (
        <View style={styles.card}>
          {tracking.from_zone ? (
            <Row icon="navigate-outline" text={`${tracking.from_zone} → ${tracking.to_zone ?? ''}`} />
          ) : null}
          {tracking.vehicle ? (
            <Row icon="car-outline" text={[tracking.vehicle, tracking.color, tracking.plate].filter(Boolean).join(' · ')} />
          ) : null}
          {tracking.driver ? <Row icon="person-outline" text={`Chauffeur : ${tracking.driver}`} /> : null}
        </View>
      )}
    </View>
  );
}

function Row({ icon, text }: { icon: 'navigate-outline' | 'car-outline' | 'person-outline'; text: string }) {
  return (
    <View style={styles.row}>
      <Ionicons name={icon} size={16} color={Colors.primary} />
      <Text style={styles.rowText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.sm + 2 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  dot: { width: 10, height: 10, borderRadius: Radius.pill },
  status: { flex: 1, fontFamily: Fonts.semibold, fontSize: 15 },
  since: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.textMuted },
  warning: { fontFamily: Fonts.medium, fontSize: 12, color: Colors.warning },
  ended: { alignItems: 'center', gap: Spacing.sm, padding: Spacing.lg, borderRadius: Radius.lg, backgroundColor: '#EEF2F7' },
  endedText: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.textMuted },
  card: { gap: 6, padding: Spacing.md, borderRadius: Radius.lg, backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.border },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  rowText: { flex: 1, fontFamily: Fonts.medium, fontSize: 14, color: Colors.text },
});
