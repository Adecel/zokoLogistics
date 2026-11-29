import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LoadError, Loading } from '../../components/load-state';
import { ScreenHeader } from '../../components/screen-header';
import { formatBusinessDateTime } from '../../constants/dates';
import { Colors, Fonts, Radius, Spacing } from '../../constants/zoko';
import { fetchDriverTrips, tripTitle, type DriverTrip } from '../../lib/driver';
import { useSettings } from '../../lib/settings';

const STATUS: Record<DriverTrip['status'], { label: string; color: string; bg: string }> = {
  confirmed: { label: 'À venir', color: Colors.primary, bg: '#E3F2FC' },
  in_progress: { label: 'En cours', color: Colors.success, bg: Colors.successBg },
  completed: { label: 'Terminée', color: Colors.textMuted, bg: '#EEF1F5' },
};

// Driver space: the trips I drive
export default function DriverTripsScreen() {
  const { settings } = useSettings();
  const [trips, setTrips] = useState<DriverTrip[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setTrips(await fetchDriverTrips());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const offset = settings?.utc_offset ?? '+01:00';

  return (
    <SafeAreaView style={styles.flex} edges={['top', 'bottom']}>
      <View style={styles.inner}>
        <ScreenHeader title="Mes courses à conduire" fallback="/home" />
      </View>
      <ScrollView
        contentContainerStyle={[styles.inner, styles.content]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
            tintColor={Colors.primary}
          />
        }
      >
        <View style={styles.tip}>
          <Ionicons name="navigate-circle-outline" size={20} color={Colors.primary} />
          <Text style={styles.tipText}>
            Ouvrez une course et gardez l’écran allumé : votre position est partagée avec le client pour sa sécurité.
          </Text>
        </View>
        {!trips && !error && <Loading />}
        {error && !trips && <LoadError message={error} onRetry={load} />}
        {trips && trips.length === 0 && (
          <View style={styles.empty}>
            <Ionicons name="car-outline" size={40} color={Colors.textMuted} />
            <Text style={styles.emptyText}>Aucune course attribuée pour le moment.</Text>
          </View>
        )}
        {trips?.map((t) => {
          const st = STATUS[t.status];
          return (
            <Pressable
              key={t.id}
              onPress={() => router.push({ pathname: '/driver/[id]', params: { id: t.id } })}
              style={({ pressed }) => [styles.card, t.status === 'in_progress' && styles.cardActive, pressed && { opacity: 0.9 }]}
            >
              <View style={styles.rowBetween}>
                <Text style={styles.title} numberOfLines={1}>
                  {tripTitle(t)}
                </Text>
                <Text style={[styles.badge, { color: st.color, backgroundColor: st.bg }]}>{st.label}</Text>
              </View>
              <Text style={styles.muted}>
                {formatBusinessDateTime(t.start_at, offset)} · {t.model_name}
                {t.plate_number ? ` · ${t.plate_number}` : ''}
              </Text>
              <Text style={styles.muted} numberOfLines={1}>
                Prise en charge : {t.pickup_address}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: Colors.background },
  inner: { width: '100%', maxWidth: 520, alignSelf: 'center', paddingHorizontal: Spacing.lg },
  content: { gap: Spacing.md, paddingBottom: Spacing.xl },
  tip: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start', padding: Spacing.md, borderRadius: Radius.md, backgroundColor: '#E3F2FC' },
  tipText: { flex: 1, fontFamily: Fonts.regular, fontSize: 13, lineHeight: 19, color: Colors.primaryDark },
  empty: { alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.xl },
  emptyText: { fontFamily: Fonts.regular, fontSize: 14, color: Colors.textMuted },
  card: { gap: 4, padding: Spacing.md, borderRadius: Radius.lg, backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.border },
  cardActive: { borderColor: Colors.success, borderWidth: 1.5 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
  title: { flex: 1, fontFamily: Fonts.semibold, fontSize: 15, color: Colors.text },
  badge: { fontFamily: Fonts.semibold, fontSize: 11, paddingHorizontal: 8, paddingVertical: 2, borderRadius: Radius.pill, overflow: 'hidden' },
  muted: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.textMuted },
});
