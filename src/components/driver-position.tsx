import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Fonts, Radius, Spacing } from '../constants/zoko';
import { reportPosition, useDriverPosition, type DriverPosition, type GpsState } from '../lib/driver-position';
import { useRideOffers } from '../lib/ride-offers';
import { supabase } from '../lib/supabase';
import { useRidePlaces, useRideZones } from '../lib/rides';
import { DriverButton, DriverCard, DriverColors, DriverNotice, driverText } from './driver-ui';

function ago(iso: string | null) {
  if (!iso) return null;
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return min < 1 ? 'à l’instant' : min < 60 ? `il y a ${min} min` : `il y a ${Math.floor(min / 60)} h`;
}

// Driver home: last reported position, GPS state, button to report now
export function DriverPositionCard() {
  const { position, gps, openPrompt, toggleOnline } = useDriverPosition();
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  if (!position) return null;
  const landmark = position.place_name ?? position.zone_name;
  const online = position.accepting_rides;

  async function flip(next: boolean) {
    setSwitching(true);
    setSwitchError(null);
    try {
      await toggleOnline(next);
    } catch (e) {
      setSwitchError((e as Error).message);
    } finally {
      setSwitching(false);
    }
  }

  return (
    <DriverCard highlight={online}>
      <View style={styles.row}>
        <View style={[styles.dot, { backgroundColor: online ? DriverColors.accent : DriverColors.muted }]} />
        <View style={styles.flex1}>
          <Text style={driverText.title}>{online ? 'En ligne' : 'Hors ligne'}</Text>
          <Text style={driverText.small}>
            {online ? 'Vous recevez les courses des clients proches tant que l’application est ouverte.' : 'Vous ne recevez pas de courses immédiates.'}
          </Text>
        </View>
        <Switch
          value={online}
          onValueChange={flip}
          disabled={switching}
          trackColor={{ true: DriverColors.accent, false: DriverColors.cardBorder }}
          thumbColor={DriverColors.text}
          accessibilityLabel="En ligne"
        />
      </View>
      {switchError ? <Text style={driverText.error}>{switchError}</Text> : null}
      <View style={styles.row}>
        <Ionicons name="navigate-circle-outline" size={20} color={DriverColors.accent} />
        <Text style={[driverText.title, styles.flex1]}>Ma position</Text>
      </View>
      <Text style={driverText.muted}>{gpsLine(gps, position)}</Text>
      {position.reports_enabled && (
        <Text style={driverText.muted}>
          {landmark ? `Lieu signalé : ${landmark} · ${ago(position.landmark_at)}` : 'Aucun lieu signalé pour le moment.'}
        </Text>
      )}
      {gps === 'off' && !position.reports_enabled && (
        <DriverNotice
          icon="warning-outline"
          tone="warning"
          text="Activez la localisation de votre téléphone pour Zoko : sans elle, vous ne recevez pas les courses des clients proches."
        />
      )}
      {position.reports_enabled && online && <DriverButton title="Signaler ma position" icon="location-outline" variant="outline" onPress={openPrompt} />}
    </DriverCard>
  );
}

function gpsLine(gps: GpsState, p: DriverPosition) {
  if (gps === 'on') return `Localisation activée · envoyée ${ago(p.gps_at) ?? 'à l’instant'}. Les clients voient votre véhicule sur la carte.`;
  if (gps === 'off') return 'Localisation désactivée sur ce téléphone.';
  return 'Recherche de votre position…';
}

// Every N minutes (manager's setting): « Où êtes-vous ? » zone, then landmark
export function DriverPositionPrompt() {
  const { position, promptOpen, closePrompt } = useDriverPosition();
  const { offer } = useRideOffers();
  const { zones } = useRideZones();
  const { places } = useRidePlaces();
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const zone = zones?.find((z) => z.id === zoneId) ?? null;
  const multiCity = new Set((zones ?? []).map((z) => z.city)).size > 1;
  const q = search.trim().toLowerCase();
  const items = useMemo(() => {
    const list = zoneId
      ? (places ?? []).filter((p) => p.zone_id === zoneId).map((p) => ({ id: p.id, name: p.name, sub: null as string | null }))
      : (zones ?? []).map((z) => ({ id: z.id, name: z.name, sub: multiCity ? z.city : z.district }));
    return q ? list.filter((x) => x.name.toLowerCase().includes(q) || x.sub?.toLowerCase().includes(q)) : list;
  }, [zoneId, places, zones, q, multiCity]);

  function reset() {
    setZoneId(null);
    setSearch('');
    setError(null);
  }

  async function send(placeId: string | null) {
    if (!zoneId) return;
    setSending(true);
    setError(null);
    try {
      await reportPosition({ zoneId, placeId });
      reset();
      closePrompt(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal visible={promptOpen && !offer} animationType="slide" onRequestClose={() => closePrompt(false)}>
      <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
        <View style={styles.inner}>
          <View style={styles.row}>
            {zoneId ? (
              <Pressable onPress={reset} hitSlop={10} accessibilityLabel="Changer de zone">
                <Ionicons name="arrow-back" size={22} color={DriverColors.text} />
              </Pressable>
            ) : (
              <Ionicons name="location" size={22} color={DriverColors.accent} />
            )}
            <Text style={[styles.title, styles.flex1]}>{zone ? zone.name : 'Où êtes-vous ?'}</Text>
          </View>
          <Text style={driverText.muted}>
            {zoneId
              ? 'Choisissez le lieu de repère le plus proche de vous.'
              : `Zoko donne chaque course au véhicule le plus proche du client. Indiquez votre position (demandée toutes les ${position?.report_minutes ?? 10} min).`}
          </Text>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder={zoneId ? 'Rechercher un lieu…' : 'Rechercher un quartier…'}
            placeholderTextColor={DriverColors.muted}
            style={styles.search}
          />
          {error ? <Text style={driverText.error}>{error}</Text> : null}
        </View>

        <ScrollView contentContainerStyle={[styles.inner, styles.list]} keyboardShouldPersistTaps="handled">
          {zoneId && (
            <Pressable style={styles.item} onPress={() => send(null)} disabled={sending}>
              <Ionicons name="map-outline" size={18} color={DriverColors.accent} />
              <View style={styles.flex1}>
                <Text style={driverText.strong}>Ailleurs dans {zone?.name}</Text>
                <Text style={driverText.small}>Aucun lieu de la liste n’est proche</Text>
              </View>
            </Pressable>
          )}
          {items.map((x) => (
            <Pressable
              key={x.id}
              style={({ pressed }) => [styles.item, pressed && { opacity: 0.8 }]}
              disabled={sending}
              onPress={() => {
                if (zoneId) return send(x.id);
                setZoneId(x.id);
                setSearch('');
              }}
            >
              <Ionicons name={zoneId ? 'flag-outline' : 'radio-button-on'} size={18} color={DriverColors.accent} />
              <View style={styles.flex1}>
                <Text style={driverText.strong}>{x.name}</Text>
                {x.sub ? <Text style={driverText.small}>{x.sub}</Text> : null}
              </View>
              {!zoneId && <Ionicons name="chevron-forward" size={18} color={DriverColors.muted} />}
            </Pressable>
          ))}
          {items.length === 0 && <Text style={driverText.muted}>Aucun résultat.</Text>}
        </ScrollView>

        <View style={styles.inner}>
          <DriverButton
            title="Plus tard"
            variant="ghost"
            onPress={() => {
              reset();
              closePrompt(false);
            }}
          />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: DriverColors.bg },
  inner: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: Spacing.lg, gap: Spacing.sm, paddingTop: Spacing.sm },
  flex1: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  dot: { width: 12, height: 12, borderRadius: 6 },
  title: { fontFamily: Fonts.bold, fontSize: 20, color: DriverColors.text },
  search: {
    height: 46,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: DriverColors.card,
    borderWidth: 1,
    borderColor: DriverColors.cardBorder,
    color: DriverColors.text,
    fontFamily: Fonts.regular,
    fontSize: 15,
  },
  list: { paddingBottom: Spacing.lg },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: DriverColors.card,
  },
});

// 1 chauffeur = 1 véhicule: the vehicle the manager assigned, or a warning
type MyVehicle = { vehicle_id: string | null; label: string | null; plate_number: string | null; status: string | null; is_partner_driver: boolean };

export function MyVehicleCard() {
  const [vehicle, setVehicle] = useState<MyVehicle | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    supabase
      .rpc('my_vehicle')
      .then(({ data }) => active && setVehicle(((data as MyVehicle[] | null) ?? [])[0] ?? null));
    return () => {
      active = false;
    };
  }, []);

  // Partner access: drives the partner's own vehicles
  if (!vehicle || vehicle.is_partner_driver) return null;
  if (!vehicle.vehicle_id) {
    return (
      <DriverNotice
        icon="car-outline"
        tone="warning"
        title="Aucun véhicule attribué"
        text="Vous ne recevez pas de courses tant que votre gérant ne vous a pas attribué un véhicule. Contactez-le."
      />
    );
  }
  return (
    <DriverNotice
      icon="car-sport-outline"
      tone={vehicle.status === 'available' ? 'accent' : 'warning'}
      title={`Mon véhicule : ${vehicle.label ?? ''} · ${vehicle.plate_number ?? ''}`}
      text={vehicle.status === 'available' ? 'Les courses vous sont proposées avec ce véhicule.' : 'Ce véhicule est indisponible (entretien ou hors service) : vous ne recevez pas de courses.'}
    />
  );
}
