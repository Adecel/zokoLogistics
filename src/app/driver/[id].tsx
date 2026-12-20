import Ionicons from '@expo/vector-icons/Ionicons';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Location from 'expo-location';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DriverBadge, DriverButton, DriverCard, DriverColors, DriverNotice, driverText } from '../../components/driver-ui';
import { LiveMap } from '../../components/live-map';
import { formatBusinessDateTime } from '../../constants/dates';
import { formatPrice } from '../../constants/vehicles';
import { Fonts, Radius, Spacing } from '../../constants/zoko';
import {
  acceptTrip,
  busyTrip,
  fetchDriverTrips,
  fetchManagerContact,
  isApproved,
  REFUSE_REASONS,
  releaseTrip,
  STAGE_LABELS,
  tripStage,
  tripStep,
  tripTitle,
  type DriverTrip,
  type ManagerContact,
  type TripStep,
} from '../../lib/driver';
import type { MapData } from '../../lib/map-html';
import { phoneDigits } from '../../lib/phone';
import { cashEnabled, useSettings, type Settings } from '../../lib/settings';
import { supabase } from '../../lib/supabase';
import { sinceLabel } from '../../lib/tracking';

type IconName = ComponentProps<typeof Ionicons>['name'];

const SEND_EVERY_MS = 5000;
const REFRESH_MS = 10_000; // see Zoko's payment confirmation without reopening
const KEEP_AWAKE_TAG = 'zoko-trip';

type Sharing = 'off' | 'asking' | 'on' | 'denied' | 'error';

// One trip, driver side: accept, go to the client, start, finish; GPS shared on the way
export default function DriverTripScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { settings } = useSettings();
  const [trip, setTrip] = useState<DriverTrip | null>(null);
  const [busyWith, setBusyWith] = useState<DriverTrip | null>(null);
  const [manager, setManager] = useState<ManagerContact | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchManagerContact().then(setManager);
  }, []);

  const load = useCallback(async () => {
    try {
      const all = await fetchDriverTrips();
      const found = all.find((t) => t.id === id);
      if (!found) return setError('Course introuvable : elle a peut-être été prise par un autre chauffeur ou réattribuée.');
      setTrip(found);
      setBusyWith(busyTrip(all, found.id));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      load();
      const timer = setInterval(load, REFRESH_MS);
      return () => clearInterval(timer);
    }, [load]),
  );

  return (
    <SafeAreaView style={styles.flex} edges={['top', 'bottom']}>
      <View style={[styles.inner, styles.header]}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/driver'))}
          hitSlop={10}
          style={styles.back}
          accessibilityLabel="Retour"
        >
          <Ionicons name="arrow-back" size={22} color={DriverColors.text} />
        </Pressable>
        <Text style={styles.headerTitle}>{trip ? trip.reference : 'Course'}</Text>
      </View>
      {trip && settings ? (
        <TripView trip={trip} settings={settings} busyWith={busyWith} manager={manager} onChanged={load} />
      ) : error ? (
        <View style={[styles.inner, styles.center]}>
          <Text style={driverText.error}>{error}</Text>
          <DriverButton title="Retour à mes courses" variant="outline" onPress={() => router.replace('/driver')} />
        </View>
      ) : (
        <ActivityIndicator color={DriverColors.accent} style={{ marginTop: Spacing.xl }} />
      )}
    </SafeAreaView>
  );
}

function TripView({
  trip: t,
  settings,
  busyWith,
  manager,
  onChanged,
}: {
  trip: DriverTrip;
  settings: Settings;
  busyWith: DriverTrip | null; // another trip of mine under way: finish it first
  manager: ManagerContact | null;
  onChanged: () => void;
}) {
  const stage = tripStage(t);
  const approved = isApproved(t);
  const ride = t.kind === 'ride';
  // GPS shared from « je me rends chez le client » until the end of the trip
  const sharingActive = t.is_mine && (stage === 'en_route' || stage === 'arrived' || stage === 'in_progress');

  const [sharing, setSharing] = useState<Sharing>('off');
  const [map, setMap] = useState<MapData>({ position: null, trail: [] });
  const [sentAt, setSentAt] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const lastSent = useRef(0);

  useEffect(() => {
    if (!sharingActive) return;
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;

    (async () => {
      setSharing('asking');
      const perm = await Location.requestForegroundPermissionsAsync();
      if (cancelled) return;
      if (perm.status !== 'granted') return setSharing('denied');
      await activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
      try {
        const s = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.High, timeInterval: SEND_EVERY_MS, distanceInterval: 10 },
          (loc) => {
            const { latitude, longitude, accuracy, heading, speed } = loc.coords;
            setMap((m) => ({ position: { lat: latitude, lng: longitude, heading }, trail: [...m.trail.slice(-199), [latitude, longitude]] }));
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
                if (cancelled) return;
                if (error) {
                  setSharing('error');
                  setErr(error.code === 'P0001' ? error.message : 'Position non envoyée : vérifiez votre connexion.');
                } else {
                  setSharing('on');
                  setSentAt(new Date().toISOString());
                }
              });
          },
          () => setSharing('error'),
        );
        if (cancelled) s.remove();
        else {
          sub = s;
          setSharing('on');
        }
      } catch {
        if (!cancelled) setSharing('error');
      }
    })();

    const clock = setInterval(() => setNow(Date.now()), 5000);
    return () => {
      cancelled = true;
      sub?.remove();
      clearInterval(clock);
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    };
  }, [sharingActive, t.id]);

  // Returns true when the action went through
  async function run(key: string, action: () => Promise<void>, done?: string) {
    setBusy(key);
    setErr(null);
    setInfo(null);
    try {
      await action();
      if (done) setInfo(done);
      onChanged();
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    } finally {
      setBusy(null);
    }
  }

  const step = (s: TripStep, done?: string) => run(s, () => tripStep(t.id, s), done);

  const clientPhone = t.contact_phone ? phoneDigits(t.contact_phone) : null;
  const zokoPhone = phoneDigits(settings.support_phone);
  const zokoWhatsapp = phoneDigits(settings.support_whatsapp);
  const managerPhone = manager ? phoneDigits(manager.phone) : null;
  const managerName = manager?.full_name.split(' ')[0] ?? 'mon gérant';
  const collect = cashEnabled(settings) && ride && (t.balance ?? 0) > 0;
  const active = stage !== 'completed';

  const sharingText: Record<Sharing, string> = {
    off: 'Partage de position arrêté',
    asking: 'Activation de la localisation…',
    on: `Position partagée avec le client${sentAt ? ` (envoyée ${sinceLabel(sentAt, now)})` : ''}`,
    denied: 'Localisation refusée : autorisez-la dans les réglages du téléphone.',
    error: err ?? 'Position indisponible pour le moment.',
  };

  return (
    <ScrollView contentContainerStyle={[styles.inner, styles.content]}>
      {/* Trip */}
      <DriverCard highlight={stage === 'in_progress'}>
        <Text style={driverText.title}>{tripTitle(t)}</Text>
        <View style={styles.badges}>
          <DriverBadge label={STAGE_LABELS[stage]} tone={stage === 'open' ? 'info' : stage === 'to_accept' ? 'warning' : 'accent'} />
          {active && <DriverBadge label={approved ? 'Paiement confirmé' : 'Paiement en attente'} tone={approved ? 'accent' : 'warning'} />}
        </View>
        <Info icon="time-outline" label="Début" value={`${formatBusinessDateTime(t.start_at, settings.utc_offset)}${ride ? '' : ` · ${t.duration_hours} h`}`} />
        <Info icon="car-outline" label="Véhicule" value={`${t.model_name}${t.plate_number ? ` · ${t.plate_number}` : t.vehicle_assigned ? '' : ' · attribué par Zoko'}`} />
        <Info icon="location-outline" label="Prise en charge" value={t.pickup_address} />
        {t.dropoff_address ? <Info icon="flag-outline" label="Destination" value={t.dropoff_address} /> : null}
        <Info icon="person-outline" label="Client" value={t.client_name} />
        {t.client_notes ? <Info icon="chatbox-outline" label="Remarque" value={t.client_notes} /> : null}
        <Info icon="pricetag-outline" label="Prix" value={formatPrice(t.total_price, settings.currency_label)} />
        {collect ? <Info icon="cash-outline" label="À encaisser à l’arrivée" value={formatPrice(t.balance ?? 0, settings.currency_label)} /> : null}
      </DriverCard>

      {/* Payment not confirmed yet */}
      {t.is_mine && active && !approved && (
        <>
          <DriverNotice
            icon="hourglass-outline"
            tone="warning"
            title="Zoko n’a pas encore confirmé cette course"
            text="Ne partez pas encore chez le client : demandez la confirmation à Zoko ou appelez votre gérant. Le bouton « Je me rends chez le client » apparaît dès que la course est confirmée."
          />
          <DriverButton
            title="Demander la confirmation à Zoko"
            icon="notifications-outline"
            loading={busy === 'ask_confirmation'}
            onPress={() => step('ask_confirmation', 'Zoko est prévenu : la confirmation s’affichera ici.')}
          />
          {managerPhone && (
            <DriverButton title={`Appeler ${managerName}`} icon="call-outline" variant="outline" onPress={() => Linking.openURL(`tel:+${managerPhone}`)} />
          )}
        </>
      )}

      {/* Another trip under way: finish it first */}
      {t.is_mine && busyWith && (stage === 'to_accept' || stage === 'accepted' || stage === 'arrived') && (
        <>
          <DriverNotice
            icon="alert-circle-outline"
            tone="warning"
            title="Terminez d’abord votre course en cours"
            text={`Vous êtes déjà sur la course ${busyWith.reference}. Terminez-la avant de partir chez ce client.`}
          />
          <DriverButton
            title="Voir la course en cours"
            icon="arrow-forward"
            variant="outline"
            onPress={() => router.replace({ pathname: '/driver/[id]', params: { id: busyWith.id } })}
          />
        </>
      )}

      {err && sharing !== 'error' ? <DriverNotice icon="alert-circle-outline" tone="danger" text={err} /> : null}
      {info ? <DriverNotice icon="checkmark-circle-outline" tone="accent" text={info} /> : null}

      {/* Next action */}
      {stage === 'open' && (
        <>
          <DriverButton title="Accepter cette course" icon="hand-left-outline" loading={busy === 'accept'} onPress={() => run('accept', () => acceptTrip(t.id), 'Course acceptée : elle est dans « Mes courses ».')} />
          <Text style={driverText.small}>Le téléphone et le nom complet du client s’affichent une fois la course acceptée.</Text>
        </>
      )}
      {stage === 'to_accept' && (
        <DriverButton title="Accepter cette course" icon="checkmark-circle-outline" loading={busy === 'accept'} onPress={() => run('accept', () => acceptTrip(t.id))} />
      )}
      {(stage === 'to_accept' || stage === 'accepted') && approved && (
        <DriverButton
          title="Je me rends chez le client"
          icon="navigate-outline"
          variant={stage === 'accepted' ? 'primary' : 'outline'}
          disabled={!!busyWith}
          loading={busy === 'en_route'}
          onPress={() => step('en_route')}
        />
      )}
      {stage === 'en_route' && <DriverButton title="Je suis devant le client" icon="flag-outline" loading={busy === 'arrived'} onPress={() => step('arrived')} />}
      {stage === 'arrived' && (
        <DriverButton
          title={ride ? 'Client à bord : démarrer la course' : 'Client à bord : démarrer la location'}
          icon="play-circle-outline"
          disabled={!approved || !!busyWith}
          loading={busy === 'start'}
          onPress={() => step('start')}
        />
      )}
      {stage === 'in_progress' && (
        <DriverButton
          title={ride ? 'Arrivé : terminer la course' : 'Terminer la location'}
          icon="checkmark-done-outline"
          loading={busy === 'finish'}
          onPress={async () => (await run('finish', () => tripStep(t.id, 'finish'))) && router.replace('/driver')}
        />
      )}
      {stage === 'completed' && <DriverNotice icon="checkmark-done-outline" tone="accent" text="Course terminée. Merci !" />}

      {/* GPS */}
      {sharingActive && (
        <>
          <View style={[styles.sharing, sharing === 'on' ? styles.sharingOn : sharing === 'asking' ? null : styles.sharingOff]}>
            <Ionicons
              name={sharing === 'on' ? 'radio' : sharing === 'asking' ? 'hourglass-outline' : 'warning-outline'}
              size={18}
              color={sharing === 'on' ? DriverColors.accent : sharing === 'asking' ? DriverColors.info : DriverColors.danger}
            />
            <Text style={styles.sharingText}>{sharingText[sharing]}</Text>
          </View>
          <LiveMap data={map} />
          <Text style={driverText.small}>Gardez cet écran ouvert : le client et ses proches suivent votre position.</Text>
        </>
      )}

      {/* Contacts */}
      {t.is_mine && active && clientPhone && (
        <DriverCard>
          <Text style={driverText.strong}>Client</Text>
          <View style={styles.row}>
            <View style={styles.flex1}>
              <DriverButton title="Appeler" icon="call-outline" variant="outline" onPress={() => Linking.openURL(`tel:+${clientPhone}`)} />
            </View>
            <View style={styles.flex1}>
              <DriverButton title="WhatsApp" icon="logo-whatsapp" variant="outline" onPress={() => Linking.openURL(`https://wa.me/${clientPhone}`)} />
            </View>
          </View>
        </DriverCard>
      )}
      {managerPhone && (
        <DriverCard>
          <Text style={driverText.strong}>Mon gérant · {manager?.full_name}</Text>
          <View style={styles.row}>
            <View style={styles.flex1}>
              <DriverButton title="Appeler" icon="call-outline" variant="outline" onPress={() => Linking.openURL(`tel:+${managerPhone}`)} />
            </View>
            <View style={styles.flex1}>
              <DriverButton
                title="WhatsApp"
                icon="logo-whatsapp"
                variant="outline"
                onPress={() => Linking.openURL(`https://wa.me/${managerPhone}?text=${encodeURIComponent(`Course ${t.reference}`)}`)}
              />
            </View>
          </View>
        </DriverCard>
      )}
      {t.is_mine && active && (zokoPhone || zokoWhatsapp) && (
        <DriverCard>
          <Text style={driverText.strong}>Service client Zoko</Text>
          <View style={styles.row}>
            {zokoPhone && (
              <View style={styles.flex1}>
                <DriverButton title="Appeler Zoko" icon="call-outline" variant="outline" onPress={() => Linking.openURL(`tel:+${zokoPhone}`)} />
              </View>
            )}
            {zokoWhatsapp && (
              <View style={styles.flex1}>
                <DriverButton
                  title="WhatsApp"
                  icon="logo-whatsapp"
                  variant="outline"
                  onPress={() => Linking.openURL(`https://wa.me/${zokoWhatsapp}?text=${encodeURIComponent(`Course ${t.reference}`)}`)}
                />
              </View>
            )}
          </View>
        </DriverCard>
      )}

      {/* Refuse / give the trip back (before leaving): Zoko picks another driver */}
      {(stage === 'to_accept' || stage === 'accepted') && !refusing && (
        <DriverButton
          title={stage === 'to_accept' ? 'Refuser cette course' : 'Je ne peux plus assurer cette course'}
          variant="ghost"
          onPress={() => setRefusing(true)}
        />
      )}
      {(stage === 'to_accept' || stage === 'accepted') && refusing && (
        <DriverCard>
          <Text style={driverText.title}>{stage === 'to_accept' ? 'Refuser cette course ?' : 'Rendre cette course ?'}</Text>
          <Text style={driverText.muted}>
            {t.kind === 'ride'
              ? 'Elle sera proposée tout de suite aux autres chauffeurs proches. Vous ne la recevrez plus.'
              : 'Zoko l’attribue tout de suite à un autre chauffeur libre. Vous ne la recevrez plus.'}
          </Text>
          <View style={styles.reasons}>
            {REFUSE_REASONS.map((r) => (
              <Pressable
                key={r}
                onPress={() => setReason(reason === r ? null : r)}
                style={[styles.reason, reason === r && styles.reasonOn]}
                accessibilityState={{ selected: reason === r }}
              >
                <Text style={[styles.reasonText, reason === r && styles.reasonTextOn]}>{r}</Text>
              </Pressable>
            ))}
          </View>
          <DriverButton
            title="Confirmer le refus"
            icon="close-circle-outline"
            loading={busy === 'release'}
            onPress={async () =>
              (await run('release', async () => {
                await releaseTrip(t.id, reason ?? undefined);
              })) && router.replace('/driver')
            }
          />
          <DriverButton title="Garder la course" variant="ghost" disabled={busy === 'release'} onPress={() => setRefusing(false)} />
        </DriverCard>
      )}
    </ScrollView>
  );
}

function Info({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  return (
    <View style={styles.info}>
      <Ionicons name={icon} size={18} color={DriverColors.accent} />
      <View style={styles.flex1}>
        <Text style={driverText.small}>{label}</Text>
        <Text style={driverText.body}>{value}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  reasons: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  reason: { paddingHorizontal: Spacing.md, paddingVertical: 8, borderRadius: Radius.pill, borderWidth: 1, borderColor: DriverColors.cardBorder },
  reasonOn: { borderColor: DriverColors.accent, backgroundColor: DriverColors.accentBg },
  reasonText: { fontFamily: Fonts.medium, fontSize: 13, color: DriverColors.muted },
  reasonTextOn: { color: DriverColors.accent },
  flex: { flex: 1, backgroundColor: DriverColors.bg },
  flex1: { flex: 1 },
  inner: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: Spacing.lg },
  center: { gap: Spacing.md, paddingTop: Spacing.xl },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.md },
  back: { width: 42, height: 42, borderRadius: Radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: DriverColors.card },
  headerTitle: { fontFamily: Fonts.bold, fontSize: 20, color: DriverColors.text },
  content: { gap: Spacing.md, paddingBottom: Spacing.xl },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  row: { flexDirection: 'row', gap: Spacing.sm },
  info: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  sharing: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, padding: Spacing.sm + 4, borderRadius: Radius.md, backgroundColor: DriverColors.infoBg },
  sharingOn: { backgroundColor: DriverColors.accentBg },
  sharingOff: { backgroundColor: DriverColors.dangerBg },
  sharingText: { flex: 1, fontFamily: Fonts.medium, fontSize: 13, color: DriverColors.text },
});
