import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LoadError, Loading } from '../../components/load-state';
import { NightNotice } from '../../components/night-notice';
import { Segmented } from '../../components/pickers';
import { ScreenHeader } from '../../components/screen-header';
import { VehicleImage } from '../../components/vehicle-image';
import { ZokoButton } from '../../components/zoko-button';
import { ZokoInput } from '../../components/zoko-input';
import { PlacePicker } from '../../components/place-picker';
import { ZonePicker } from '../../components/zone-picker';
import { NearbyDrivers } from '../../components/nearby-drivers';
import { formatPrice } from '../../constants/vehicles';
import { Colors, Fonts, Radius, Spacing } from '../../constants/zoko';
import { useAuth } from '../../lib/auth';
import { useCatalog } from '../../lib/catalog';
import { formatPhone, phoneDigits } from '../../lib/phone';
import {
  fetchMyPendingPenalties,
  citiesOf,
  EMPTY_PLACE,
  fetchNearbyDrivers,
  fetchRideOffer,
  placeAddress,
  requestRideEstimate,
  useRidePlaces,
  useRideZones,
  type PlaceChoice,
  type NearbyDriver,
  type RideOffer,
} from '../../lib/rides';
import { useClientLocation } from '../../lib/location';
import { cashEnabled, isNightAt, useSettings, type Settings } from '../../lib/settings';
import { supabase } from '../../lib/supabase';

type Field = 'from' | 'to' | 'pickup' | 'phone' | 'vehicle' | 'form';

// Immediate ride: departure zone -> arrival zone, flat price per vehicle model.
// The client does not choose the vehicle: Zoko proposes (and assigns) the free
// vehicle closest to them.
export default function RideScreen() {
  const { settings, error: settingsError, reload: reloadSettings } = useSettings();
  const { zones, error: zonesError, reload: reloadZones } = useRideZones();

  let body;
  if (settings && zones) {
    body =
      !settings.rides_enabled || zones.length === 0 ? (
        <View style={styles.closed}>
          <Ionicons name="time-outline" size={44} color={Colors.textMuted} />
          <Text style={styles.closedText}>Les courses ne sont pas disponibles pour le moment.</Text>
        </View>
      ) : (
        <RideForm settings={settings} zones={zones} />
      );
  } else if (settingsError || zonesError) {
    body = (
      <LoadError
        message={(settingsError ?? zonesError)!}
        onRetry={() => {
          reloadSettings();
          reloadZones();
        }}
      />
    );
  } else {
    body = <Loading />;
  }

  return (
    <SafeAreaView style={styles.flex} edges={['top', 'bottom']}>
      <View style={styles.inner}>
        <ScreenHeader title="Course immédiate" fallback="/home" />
      </View>
      {body}
    </SafeAreaView>
  );
}

function RideForm({ settings, zones }: { settings: Settings; zones: NonNullable<ReturnType<typeof useRideZones>['zones']> }) {
  const { profile } = useAuth();
  const { vehicles } = useCatalog();
  const cities = citiesOf(zones);
  const [city, setCity] = useState(cities.includes(settings.city) ? settings.city : cities[0]);
  const cityZones = zones.filter((z) => z.city === city);

  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const { places } = useRidePlaces();
  const [pickup, setPickup] = useState<PlaceChoice>(EMPTY_PLACE);
  const [dropoff, setDropoff] = useState<PlaceChoice>(EMPTY_PLACE);
  // Landmarks of the departure and arrival zones (managed in Tableau de bord > Courses)
  const fromPlaces = (places ?? []).filter((p) => p.zone_id === from);
  const toPlaces = (places ?? []).filter((p) => p.zone_id === to);
  const fromZone = cityZones.find((z) => z.id === from) ?? null;
  const toZone = cityZones.find((z) => z.id === to) ?? null;
  const [phoneInput, setPhoneInput] = useState<string | null>(null);
  const phone = phoneInput ?? profile?.phone ?? '';
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [submitting, setSubmitting] = useState(false);

  // Prices and the closest free vehicle for the chosen route (fetched again when it changes)
  const [quote, setQuote] = useState<{ key: string; items: RideOffer[] | null; error: string | null } | null>(null);
  const [quoteVersion, setQuoteVersion] = useState(0);
  const routeKey = from && to ? `${from}|${to}|${quoteVersion}` : null;

  // Route without any price: the AI estimates its distance once, then the quote shows estimated prices
  const [estimating, setEstimating] = useState<string | null>(null);

  // Where the client is: the closest vehicle is proposed (zone of departure if no GPS)
  const { location: clientLocation } = useClientLocation();
  const lat = clientLocation?.latitude ?? null;
  const lng = clientLocation?.longitude ?? null;
  // Late-cancellation penalty from a previous ride: added to this one
  const [penalty, setPenalty] = useState<{ total: number; count: number }>({ total: 0, count: 0 });
  useEffect(() => {
    let active = true;
    fetchMyPendingPenalties().then((p) => active && setPenalty(p));
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!from || !to || !routeKey) return;
    let active = true;
    (async () => {
      try {
        const at = lat != null && lng != null ? { latitude: lat, longitude: lng } : null;
        let items = await fetchRideOffer(from, to, at);
        if (items.length === 0 && settings.ride_ai_estimates_enabled !== false) {
          if (active) setEstimating(routeKey);
          if (await requestRideEstimate(from, to)) items = await fetchRideOffer(from, to, at);
        }
        if (active) setQuote({ key: routeKey, items, error: null });
      } catch (e) {
        if (active) setQuote({ key: routeKey, items: null, error: (e as Error).message });
      } finally {
        if (active) setEstimating((k) => (k === routeKey ? null : k));
      }
    })();
    return () => {
      active = false;
    };
  }, [from, to, routeKey, lat, lng, settings.ride_ai_estimates_enabled]);

  const current = quote && quote.key === routeKey ? quote : null;
  const options = current?.items ?? [];
  // The proposal: rows come closest first; only a vehicle an online driver can take now
  const chosen = options.find((o) => o.available_count > 0 && o.has_driver);
  const chosenModel = chosen ? vehicles?.find((x) => x.id === chosen.model_id) : undefined;
  // Closest free vehicle known to be too far: no ride (rows come closest first)
  const tooFar = !!chosen && chosen.eta_minutes != null && chosen.eta_minutes > settings.ride_max_pickup_minutes;
  const estimated = options.length > 0 && options.every((o) => o.is_estimate);
  // Trip fully described: pickup place and phone (destination and remark are optional)
  const detailsReady = !!from && !!to && !!placeAddress(pickup, fromPlaces) && !!phoneDigits(phone);

  // Every available driver nearby for the proposed vehicle, closest first, with arrival time
  const chosenModelId = chosen && !tooFar ? chosen.model_id : null;
  const chosenMinutes = chosen?.ride_minutes ?? 60;
  const nearbyKey = chosenModelId && from && detailsReady ? `${routeKey}|${chosenModelId}` : null;
  const [nearby, setNearby] = useState<{ key: string; items: NearbyDriver[] } | null>(null);
  useEffect(() => {
    if (!nearbyKey || !chosenModelId || !from) return;
    let active = true;
    const at = lat != null && lng != null ? { latitude: lat, longitude: lng } : null;
    fetchNearbyDrivers(chosenModelId, from, at, chosenMinutes).then((items) => active && setNearby({ key: nearbyKey, items }));
    return () => {
      active = false;
    };
  }, [nearbyKey, chosenModelId, chosenMinutes, from, lat, lng]);
  const nearbyDrivers = nearby && nearby.key === nearbyKey ? nearby.items : [];

  function changeCity(c: string) {
    setCity(c);
    setFrom(null);
    setTo(null);
    setPickup(EMPTY_PLACE);
    setDropoff(EMPTY_PLACE);
  }

  async function submit() {
    const next: Partial<Record<Field, string>> = {};
    if (!from) next.from = 'Choisissez la zone de départ';
    if (!to) next.to = 'Choisissez la zone d’arrivée';
    const pickupAddress = placeAddress(pickup, fromPlaces);
    const dropoffAddress = placeAddress(dropoff, toPlaces);
    if (!pickupAddress) next.pickup = pickup.other ? 'Indiquez l’adresse de prise en charge' : 'Choisissez où le chauffeur doit vous prendre';
    const digits = phoneDigits(phone);
    if (!digits) next.phone = 'Numéro invalide (ex. 06 123 45 67)';
    // No price for this route: the card already says so, no second message
    if (from && to && !chosen && options.length > 0) next.vehicle = 'Aucun chauffeur disponible près de vous pour le moment. Réessayez dans quelques minutes.';
    setErrors(next);
    if (Object.keys(next).length > 0 || !from || !to || !chosen || tooFar || !digits) return;

    setSubmitting(true);
    // The server sets the start (now), the price, the duration and the reference
    const { data, error } = await supabase
      .from('reservations')
      .insert({
        kind: 'ride',
        model_id: chosen.model_id,
        from_zone_id: from,
        to_zone_id: to,
        pickup_address: pickupAddress,
        dropoff_address: dropoffAddress || null,
        contact_phone: formatPhone(digits),
        client_notes: notes.trim() || null,
        start_at: new Date().toISOString(),
        duration_hours: 1,
        base_price: chosen.price,
        // Where the client is: tells when the driver is a few minutes away (late cancellation)
        pickup_lat: clientLocation?.latitude ?? null,
        pickup_lng: clientLocation?.longitude ?? null,
      })
      .select('id')
      .single();
    setSubmitting(false);
    if (error) {
      setErrors({ form: error.code === 'P0001' ? error.message : 'Commande impossible. Vérifiez votre connexion et réessayez.' });
      setQuoteVersion((v) => v + 1); // availability may have changed
      return;
    }
    // Uber style: the ride is offered to the closest drivers; the next screen waits for one to accept
    router.replace({ pathname: '/ride/[id]', params: { id: (data as { id: string }).id } });
  }

  return (
    <ScrollView contentContainerStyle={[styles.inner, styles.content]} keyboardShouldPersistTaps="handled">
      <View style={styles.intro}>
        <Ionicons name="flash" size={18} color={Colors.primary} />
        <Text style={styles.introText}>
          Un véhicule avec chauffeur, tout de suite. Prix fixe selon le quartier de départ et d’arrivée,
          {cashEnabled(settings) ? ' payé au chauffeur à l’arrivée.' : ' payé dans l’application (Mobile Money, virement).'}
        </Text>
      </View>

      {isNightAt(settings) && <NightNotice settings={settings} />}

      <View style={styles.card}>
        {cities.length > 1 && <Segmented options={cities.map((c) => ({ value: c, label: c }))} value={city} onChange={changeCity} />}
        <ZonePicker
          label="Départ"
          icon="radio-button-on"
          zones={cityZones}
          value={from}
          onChange={(id) => {
            if (id !== from) setPickup(EMPTY_PLACE);
            setFrom(id);
          }}
          error={errors.from}
        />
        <ZonePicker
          label="Arrivée"
          icon="flag"
          zones={cityZones}
          value={to}
          onChange={(id) => {
            if (id !== to) setDropoff(EMPTY_PLACE);
            setTo(id);
          }}
          error={errors.to}
        />
      </View>


      <View style={styles.card}>
        <PlacePicker
          label="Où le chauffeur vous prend-il ?"
          icon="location-outline"
          zoneName={fromZone?.name ?? null}
          places={fromPlaces}
          value={pickup}
          onChange={setPickup}
          required
          error={errors.pickup}
        />
        <PlacePicker
          label="Destination précise (facultatif)"
          icon="navigate-outline"
          zoneName={toZone?.name ?? null}
          places={toPlaces}
          value={dropoff}
          onChange={setDropoff}
        />
        <ZokoInput
          label="Téléphone"
          icon="call-outline"
          keyboardType="phone-pad"
          placeholder="06 123 45 67"
          value={phone}
          onChangeText={setPhoneInput}
          error={errors.phone}
        />
        <ZokoInput label="Remarque (facultatif)" icon="chatbox-outline" placeholder="Bagages, nombre de passagers…" value={notes} onChangeText={setNotes} />
      </View>

      {/* Vehicles and drivers only once the trip is fully described (the driver sees it all before accepting) */}
      {from && to && !detailsReady && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Votre véhicule</Text>
          <Text style={styles.muted}>
            Indiquez où le chauffeur vous prend et votre téléphone : nous vous montrons ensuite les chauffeurs disponibles près de vous.
          </Text>
        </View>
      )}
      {detailsReady && (
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>Votre véhicule</Text>
            <Pressable onPress={() => setQuoteVersion((v) => v + 1)} hitSlop={8} accessibilityLabel="Actualiser">
              <Ionicons name="refresh" size={18} color={Colors.primary} />
            </Pressable>
          </View>
          {!current && <Loading label={estimating === routeKey ? 'Estimation de la distance et du prix…' : 'Calcul du prix…'} />}
          {current?.error && <LoadError message={current.error} onRetry={() => setQuoteVersion((v) => v + 1)} />}
          {current?.items && options.length === 0 && (
            <Text style={styles.muted}>
              Pas encore de prix pour ce trajet. Appelez-nous depuis Profil &gt; Aide et support, ou choisissez la zone la plus
              proche.
            </Text>
          )}
          {estimated && (
            <View style={styles.estimate}>
              <Ionicons name="sparkles-outline" size={16} color={Colors.primary} />
              <Text style={styles.estimateText}>
                Prix estimé{options[0].distance_km ? ` pour environ ${Number(options[0].distance_km).toLocaleString('fr-FR')} km` : ''}, calculé
                d’après nos tarifs. Zoko le confirme avant le départ.
              </Text>
            </View>
          )}
          {current?.items && options.length > 0 && !chosen && (
            <View style={styles.farBox}>
              <Ionicons name="car-outline" size={22} color={Colors.warning} />
              <View style={styles.flex1}>
                <Text style={styles.farTitle}>Pas de chauffeur disponible près de vous</Text>
                <Text style={styles.muted}>Aucun chauffeur n’est en ligne près de vous pour le moment. Réessayez dans quelques minutes.</Text>
              </View>
            </View>
          )}
          {chosen && tooFar && (
            <View style={styles.farBox}>
              <Ionicons name="car-outline" size={22} color={Colors.warning} />
              <View style={styles.flex1}>
                <Text style={styles.farTitle}>Pas de véhicule disponible près de vous</Text>
                <Text style={styles.muted}>
                  Le véhicule libre le plus proche est à environ {chosen.eta_minutes} min de vous. Réessayez dans quelques minutes : nos
                  chauffeurs se déplacent souvent.
                </Text>
              </View>
            </View>
          )}
          {chosen && !tooFar && (
            <View style={[styles.option, styles.optionSelected]}>
              <VehicleImage uri={chosenModel?.photos[0]} size={28} style={styles.optionImage} />
              <View style={styles.flex1}>
                <Text style={styles.optionName}>{chosenModel ? `${chosenModel.brand} ${chosenModel.name}` : 'Véhicule'}</Text>
                <Text style={styles.muted}>
                  {chosenModel ? `${chosenModel.seats} places · ` : ''}
                  {chosen.eta_minutes != null ? `chez vous dans ~${chosen.eta_minutes} min` : `environ ${chosen.ride_minutes} min`}
                </Text>
                {chosen.driver_place ? <Text style={styles.muted}>Chauffeur vers {chosen.driver_place}</Text> : null}
              </View>
              <View style={styles.priceCol}>
                <Text style={styles.optionPrice}>
                  {chosen.is_estimate ? '≈ ' : ''}
                  {formatPrice(chosen.price, settings.currency_label)}
                </Text>
                {chosen.is_estimate && <Text style={styles.estimateTag}>estimé</Text>}
              </View>
            </View>
          )}
          {chosen && !tooFar && nearbyDrivers.length > 0 && <NearbyDrivers drivers={nearbyDrivers} me={clientLocation} />}
          {chosen && !tooFar && nearbyDrivers.length === 0 && (
            <Text style={styles.muted}>
              {chosen.proximity_km != null
                ? 'Le véhicule libre le plus proche de vous : votre demande lui est envoyée en premier.'
                : 'Votre demande est envoyée aux chauffeurs disponibles, le plus proche d’abord.'}
            </Text>
          )}
          {errors.vehicle ? <Text style={styles.error}>{errors.vehicle}</Text> : null}
        </View>
      )}

      {errors.form ? <Text style={styles.formError}>{errors.form}</Text> : null}

      {penalty.total > 0 && (
        <View style={styles.penalty}>
          <Ionicons name="alert-circle-outline" size={18} color={Colors.warning} />
          <Text style={styles.penaltyText}>
            Pénalité d’annulation tardive : {formatPrice(penalty.total, settings.currency_label)} s’ajoutent à cette course (vous avez annulé
            alors que votre chauffeur arrivait).
          </Text>
        </View>
      )}
      <View style={styles.summary}>
        <Text style={styles.muted}>{cashEnabled(settings) ? 'À payer au chauffeur' : 'Prix de la course'}</Text>
        <Text style={styles.summaryPrice}>
          {chosen && !tooFar ? `${chosen.is_estimate ? '≈ ' : ''}${formatPrice(chosen.price + penalty.total, settings.currency_label)}` : '—'}
        </Text>
      </View>
      <ZokoButton title="Commander la course" onPress={submit} loading={submitting} disabled={tooFar || (!!current?.items && options.length > 0 && !chosen)} />
      <Text style={styles.hint}>
        Courses 24 h/24, 7 j/7. Votre demande est envoyée aux chauffeurs les plus proches ; vous êtes prévenu dès que l’un d’eux accepte.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: Colors.background },
  flex1: { flex: 1 },
  inner: { width: '100%', maxWidth: 520, alignSelf: 'center', paddingHorizontal: Spacing.lg },
  content: { gap: Spacing.md, paddingBottom: Spacing.xl },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  muted: { fontFamily: Fonts.regular, fontSize: 13, lineHeight: 19, color: Colors.textMuted },
  warning: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.warning },
  error: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.danger },
  hint: { fontFamily: Fonts.regular, fontSize: 12, lineHeight: 18, color: Colors.textMuted, textAlign: 'center' },
  penalty: { flexDirection: 'row', gap: Spacing.sm, padding: Spacing.md, borderRadius: Radius.md, backgroundColor: Colors.warningBg },
  penaltyText: { flex: 1, fontFamily: Fonts.medium, fontSize: 13, lineHeight: 19, color: Colors.text },

  closed: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.sm, padding: Spacing.xl },
  closedText: { fontFamily: Fonts.regular, fontSize: 14, color: Colors.textMuted, textAlign: 'center' },

  intro: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' },
  introText: { flex: 1, fontFamily: Fonts.regular, fontSize: 13, lineHeight: 19, color: Colors.text },

  card: {
    padding: Spacing.md,
    gap: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  cardTitle: { fontFamily: Fonts.semibold, fontSize: 15, color: Colors.navy },

  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: 1.5,
    borderColor: Colors.border,
  },
  optionSelected: { borderColor: Colors.primary, backgroundColor: '#E3F2FC' },
  farBox: { flexDirection: 'row', gap: Spacing.sm, padding: Spacing.md, borderRadius: Radius.md, backgroundColor: Colors.warningBg },
  farTitle: { fontFamily: Fonts.semibold, fontSize: 14, color: Colors.text },
  optionImage: { width: 72, height: 52 },
  optionName: { fontFamily: Fonts.semibold, fontSize: 15, color: Colors.text },
  optionPrice: { fontFamily: Fonts.bold, fontSize: 15, color: Colors.primary },
  priceCol: { alignItems: 'flex-end' },
  estimateTag: { fontFamily: Fonts.medium, fontSize: 11, color: Colors.textMuted },
  estimate: {
    flexDirection: 'row',
    gap: Spacing.sm,
    alignItems: 'flex-start',
    padding: Spacing.sm + 2,
    borderRadius: Radius.md,
    backgroundColor: '#E3F2FC',
  },
  estimateText: { flex: 1, fontFamily: Fonts.regular, fontSize: 12, lineHeight: 18, color: Colors.primaryDark },

  summary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  summaryPrice: { fontFamily: Fonts.bold, fontSize: 20, color: Colors.navy },
  formError: {
    fontFamily: Fonts.medium,
    fontSize: 13,
    color: Colors.danger,
    backgroundColor: '#FDECEC',
    padding: Spacing.md,
    borderRadius: Radius.md,
    textAlign: 'center',
  },
});
