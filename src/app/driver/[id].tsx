import Ionicons from '@expo/vector-icons/Ionicons';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Location from 'expo-location';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LiveMap } from '../../components/live-map';
import { LoadError, Loading } from '../../components/load-state';
import { ScreenHeader } from '../../components/screen-header';
import { ZokoButton } from '../../components/zoko-button';
import { formatBusinessDateTime } from '../../constants/dates';
import { formatPrice } from '../../constants/vehicles';
import { Colors, Fonts, Radius, Spacing } from '../../constants/zoko';
import { fetchDriverTrips, tripTitle, type DriverTrip } from '../../lib/driver';
import type { MapData } from '../../lib/map-html';
import { phoneDigits } from '../../lib/phone';
import { cashEnabled, useSettings } from '../../lib/settings';
import { supabase } from '../../lib/supabase';
import { sinceLabel } from '../../lib/tracking';

const SEND_EVERY_MS = 5000;
const KEEP_AWAKE_TAG = 'zoko-trip';

type Sharing = 'off' | 'asking' | 'on' | 'denied' | 'error';

// One trip, driver side: share my position, start and finish the trip, call the client
export default function DriverTripScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { settings } = useSettings();
  const [trip, setTrip] = useState<DriverTrip | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const found = (await fetchDriverTrips()).find((t) => t.id === id);
      if (!found) return setError('Course introuvable : elle a peut-être été réattribuée.');
      setTrip(found);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  return (
    <SafeAreaView style={styles.flex} edges={['top', 'bottom']}>
      <View style={styles.inner}>
        <ScreenHeader title={trip ? trip.reference : 'Course'} fallback="/driver" />
      </View>
      {trip && settings ? (
        <TripView trip={trip} offset={settings.utc_offset} currency={settings.currency_label} collect={cashEnabled(settings)} onChanged={load} />
      ) : error ? (
        <LoadError message={error} onRetry={load} />
      ) : (
        <Loading />
      )}
    </SafeAreaView>
  );
}

function TripView({
  trip: t,
  offset,
  currency,
  collect,
  onChanged,
}: {
  trip: DriverTrip;
  offset: string;
  currency: string;
  collect: boolean; // cash accepted: the driver collects the price at arrival
  onChanged: () => void;
}) {
  const active = t.status === 'confirmed' || t.status === 'in_progress';
  const [sharing, setSharing] = useState<Sharing>('off');
  const [map, setMap] = useState<MapData>({ position: null, trail: [] });
  const [sentAt, setSentAt] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const lastSent = useRef(0);

  // Share the position while the trip is active and this screen is open
  useEffect(() => {
    if (!active) return;
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;

    (async () => {
      setSharing('asking');
      const perm = await Location.requestForegroundPermissionsAsync();
      if (cancelled) return;
      if (perm.status !== 'granted') return setSharing('denied');
      await activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
      try {
        sub = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.High, timeInterval: SEND_EVERY_MS, distanceInterval: 10 },
          (loc) => {
            const { latitude, longitude, accuracy, heading, speed } = loc.coords;
            setMap((m) => ({
              position: { lat: latitude, lng: longitude, heading },
              trail: [...m.trail.slice(-199), [latitude, longitude]],
            }));
            const nowMs = Date.now();
            if (nowMs - lastSent.current < SEND_EVERY_MS) return;
            lastSent.current = nowMs;
            supabase
              .rpc('driver_post_location', {
                p_reservation_id: t.id,
                p_lat: latitude,
                p_lng: longitude,
                p_accuracy: accuracy,
                p_heading: heading,
                p_speed: speed,
              })
              .then(({ error }) => {
                if (error) {
                  setSharing('error');
                  setErr(error.code === 'P0001' ? error.message : 'Position non envoyée : vérifiez votre connexion.');
                } else {
                  setSharing('on');
                  setErr(null);
                  setSentAt(new Date().toISOString());
                }
              });
          },
          () => setSharing('error'),
        );
        if (cancelled) sub.remove();
        else setSharing('on');
      } catch {
        if (!cancelled) setSharing('error');
      }
    })();

    const clock = setInterval(() => setNow(Date.now()), 5000);
    return () => {
      cancelled = true;
      sub?.remove();
      clearInterval(clock);
      deactivateKeepAwake(KEEP_AWAKE_TAG);
    };
  }, [active, t.id]);

  async function setStatus(status: 'in_progress' | 'completed') {
    setBusy(true);
    setErr(null);
    const { error } = await supabase.rpc('driver_set_trip_status', { p_reservation_id: t.id, p_status: status });
    setBusy(false);
    if (error) return setErr(error.code === 'P0001' ? error.message : 'Action impossible. Vérifiez votre connexion.');
    onChanged();
    if (status === 'completed') router.replace('/driver');
  }

  const phone = phoneDigits(t.contact_phone);
  const sharingText: Record<Sharing, string> = {
    off: 'Partage de position arrêté',
    asking: 'Activation de la localisation…',
    on: `Position partagée${sentAt ? ` (envoyée ${sinceLabel(sentAt, now)})` : ''}`,
    denied: 'Localisation refusée : autorisez-la dans les réglages du téléphone pour partager votre position.',
    error: err ?? 'Position indisponible pour le moment.',
  };

  return (
    <ScrollView contentContainerStyle={[styles.inner, styles.content]}>
      <View style={styles.card}>
        <Text style={styles.title}>{tripTitle(t)}</Text>
        <Text style={styles.muted}>
          {formatBusinessDateTime(t.start_at, offset)} · {t.model_name}
          {t.plate_number ? ` · ${t.plate_number}` : ''}
        </Text>
        <Info icon="location-outline" label="Prise en charge" value={t.pickup_address} />
        {t.dropoff_address ? <Info icon="flag-outline" label="Destination" value={t.dropoff_address} /> : null}
        <Info icon="person-outline" label="Client" value={t.client_name} />
        {t.client_notes ? <Info icon="chatbox-outline" label="Remarque" value={t.client_notes} /> : null}
        {collect && t.kind === 'ride' && (t.balance ?? 0) > 0 ? (
          <Info icon="cash-outline" label="À encaisser à l’arrivée" value={formatPrice(t.balance ?? 0, currency)} />
        ) : null}
      </View>

      {phone && active && (
        <View style={styles.row}>
          <View style={styles.flex1}>
            <ZokoButton title="Appeler" variant="outline" onPress={() => Linking.openURL(`tel:+${phone}`)} />
          </View>
          <View style={styles.flex1}>
            <ZokoButton title="WhatsApp" variant="outline" onPress={() => Linking.openURL(`https://wa.me/${phone}`)} />
          </View>
        </View>
      )}

      {active && (
        <>
          <View style={[styles.sharing, sharing === 'on' ? styles.sharingOn : sharing === 'asking' ? null : styles.sharingOff]}>
            <Ionicons
              name={sharing === 'on' ? 'radio' : sharing === 'asking' ? 'hourglass-outline' : 'warning-outline'}
              size={18}
              color={sharing === 'on' ? Colors.success : sharing === 'asking' ? Colors.primary : Colors.danger}
            />
            <Text style={styles.sharingText}>{sharingText[sharing]}</Text>
          </View>
          <LiveMap data={map} />
          <Text style={styles.hint}>Gardez cet écran ouvert pendant la course : le client et ses proches suivent votre position.</Text>
        </>
      )}

      {err && sharing !== 'error' ? <Text style={styles.error}>{err}</Text> : null}

      {t.status === 'confirmed' && <ZokoButton title="Client à bord : démarrer la course" onPress={() => setStatus('in_progress')} loading={busy} />}
      {t.status === 'in_progress' && <ZokoButton title="Arrivé : terminer la course" onPress={() => setStatus('completed')} loading={busy} />}
      {t.status === 'completed' && <Text style={styles.muted}>Course terminée. Merci !</Text>}
    </ScrollView>
  );
}

function Info({ icon, label, value }: { icon: 'location-outline' | 'flag-outline' | 'person-outline' | 'chatbox-outline' | 'cash-outline'; label: string; value: string }) {
  return (
    <View style={styles.info}>
      <Ionicons name={icon} size={18} color={Colors.primary} />
      <View style={styles.flex1}>
        <Text style={styles.small}>{label}</Text>
        <Text style={styles.value}>{value}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: Colors.background },
  flex1: { flex: 1 },
  row: { flexDirection: 'row', gap: Spacing.sm },
  inner: { width: '100%', maxWidth: 520, alignSelf: 'center', paddingHorizontal: Spacing.lg },
  content: { gap: Spacing.md, paddingBottom: Spacing.xl },
  card: { gap: Spacing.sm + 2, padding: Spacing.md, borderRadius: Radius.lg, backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.border },
  title: { fontFamily: Fonts.semibold, fontSize: 16, color: Colors.navy },
  muted: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.textMuted },
  small: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.textMuted },
  value: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.text },
  info: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  sharing: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, padding: Spacing.sm + 4, borderRadius: Radius.md, backgroundColor: '#E3F2FC' },
  sharingOn: { backgroundColor: Colors.successBg },
  sharingOff: { backgroundColor: '#FDECEC' },
  sharingText: { flex: 1, fontFamily: Fonts.medium, fontSize: 13, color: Colors.text },
  hint: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.textMuted },
  error: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.danger },
});
