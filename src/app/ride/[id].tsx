import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ZokoButton } from '../../components/zoko-button';
import { Colors, Fonts, Radius, Spacing } from '../../constants/zoko';
import { fetchRideSearch, type RideSearch } from '../../lib/rides';
import { supabase } from '../../lib/supabase';

const POLL_MS = 3000;

// Uber style: after ordering, the ride is offered to the closest drivers one
// at a time. This screen waits until one accepts, then opens the ride.
export default function RideSearchScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [search, setSearch] = useState<RideSearch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    const tick = async () => {
      try {
        const s = await fetchRideSearch(id);
        if (!active) return;
        setSearch(s);
        setError(null);
        setNow(Date.now());
        // A driver accepted (or the team assigned one): open the ride
        if (s && (s.dispatch_status === 'assigned' || (s.dispatch_status !== 'searching' && ['pending', 'confirmed', 'in_progress'].includes(s.status)))) {
          router.replace({ pathname: '/reservation/[id]', params: { id } });
        }
      } catch (e) {
        if (active) setError((e as Error).message);
      }
    };
    tick();
    const timer = setInterval(tick, POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [id]);

  async function cancel() {
    setCancelling(true);
    const { error: err } = await supabase
      .from('reservations')
      .update({ status: 'cancelled', cancellation_reason: 'Course annulée par le client' })
      .eq('id', id);
    setCancelling(false);
    if (err) return setError(err.code === 'P0001' ? err.message : 'Annulation impossible. Vérifiez votre connexion.');
    router.replace('/home');
  }

  const searching = !search || search.dispatch_status === 'searching';
  const failed = !!search && !searching && ['cancelled', 'rejected', 'no_show'].includes(search.status);
  const elapsed = search?.started_at ? Math.max(0, (now - Date.parse(search.started_at)) / 1000) : 0;
  const progress = search ? Math.min(1, elapsed / search.search_seconds) : 0;

  return (
    <SafeAreaView style={styles.flex} edges={['top', 'bottom']}>
      <View style={styles.inner}>
        {failed ? (
          <>
            <View style={[styles.circle, styles.circleOff]}>
              <Ionicons name="car-outline" size={44} color={Colors.warning} />
            </View>
            <Text style={styles.title}>{search?.dispatch_status === 'no_driver' ? 'Aucun chauffeur disponible' : 'Course annulée'}</Text>
            <Text style={styles.text}>
              {search?.dispatch_status === 'no_driver'
                ? 'Aucun chauffeur proche n’a pu accepter votre course. Réessayez dans quelques minutes.'
                : (search?.cancellation_reason ?? 'Cette course a été annulée.')}
            </Text>
            <View style={styles.actions}>
              <ZokoButton title="Réessayer" onPress={() => router.replace('/ride')} />
              <ZokoButton title="Retour à l’accueil" variant="outline" onPress={() => router.replace('/home')} />
            </View>
          </>
        ) : (
          <>
            <Pulse />
            <Text style={styles.title}>Recherche d’un chauffeur…</Text>
            <Text style={styles.text}>
              Votre demande est envoyée aux chauffeurs les plus proches de vous, un par un. Vous êtes prévenu dès que l’un d’eux accepte.
            </Text>
            {search && search.drivers_contacted > 0 && (
              <Text style={styles.count}>
                {search.drivers_contacted} chauffeur{search.drivers_contacted > 1 ? 's' : ''} contacté{search.drivers_contacted > 1 ? 's' : ''}
              </Text>
            )}
            <View style={styles.bar}>
              <View style={[styles.barFill, { width: `${Math.round(progress * 100)}%` }]} />
            </View>
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <View style={styles.actions}>
              <ZokoButton title="Annuler la demande" variant="outline" onPress={cancel} loading={cancelling} disabled={!searching} />
            </View>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

// Radar-like pulse around a car while searching
function Pulse() {
  const [scale] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(scale, { toValue: 1, duration: 1600, easing: Easing.out(Easing.ease), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [scale]);
  return (
    <View style={styles.pulseBox}>
      <Animated.View
        style={[
          styles.ring,
          { opacity: scale.interpolate({ inputRange: [0, 1], outputRange: [0.5, 0] }), transform: [{ scale: scale.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1.6] }) }] },
        ]}
      />
      <View style={styles.circle}>
        <Ionicons name="car-sport" size={44} color={Colors.white} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: Colors.background },
  inner: { flex: 1, width: '100%', maxWidth: 520, alignSelf: 'center', paddingHorizontal: Spacing.lg, alignItems: 'center', justifyContent: 'center', gap: Spacing.md },
  pulseBox: { width: 180, height: 180, alignItems: 'center', justifyContent: 'center', marginBottom: Spacing.md },
  ring: { position: 'absolute', width: 180, height: 180, borderRadius: 90, backgroundColor: Colors.primary },
  circle: { width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primary },
  circleOff: { backgroundColor: Colors.warningBg, marginBottom: Spacing.md },
  title: { fontFamily: Fonts.bold, fontSize: 22, color: Colors.navy, textAlign: 'center' },
  text: { fontFamily: Fonts.regular, fontSize: 14, lineHeight: 21, color: Colors.textMuted, textAlign: 'center' },
  count: { fontFamily: Fonts.semibold, fontSize: 14, color: Colors.primary },
  bar: { width: '100%', height: 6, borderRadius: Radius.pill, backgroundColor: Colors.border, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: Colors.primary },
  error: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.danger, textAlign: 'center' },
  actions: { width: '100%', gap: Spacing.sm, marginTop: Spacing.md },
});
