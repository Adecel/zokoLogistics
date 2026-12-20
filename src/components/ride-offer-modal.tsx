import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatPrice } from '../constants/vehicles';
import { Fonts, Radius, Spacing } from '../constants/zoko';
import { acceptRideOffer, declineRideOffer, useRideOffers } from '../lib/ride-offers';
import { useSettings } from '../lib/settings';
import { DriverButton, DriverColors, driverText } from './driver-ui';

// « Nouvelle course » with a countdown: accept, or let it go to the next driver
export function RideOfferModal() {
  const { offer, deadline, duration, dismiss } = useRideOffers();
  const { settings } = useSettings();
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<'accept' | 'decline' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!offer) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [offer]);

  const left = offer ? Math.max(0, Math.ceil((deadline - now) / 1000)) : 0;
  const expired = !!offer && left === 0;

  // Time is up: the ride goes to the next driver
  useEffect(() => {
    if (expired && !busy) dismiss();
  }, [expired, busy, dismiss]);

  if (!offer) return null;

  async function accept() {
    if (!offer) return;
    setBusy('accept');
    setError(null);
    try {
      const id = await acceptRideOffer(offer.offer_id);
      dismiss();
      router.push({ pathname: '/driver/[id]', params: { id } });
    } catch (e) {
      setError((e as Error).message);
      setTimeout(dismiss, 2500);
    } finally {
      setBusy(null);
    }
  }

  async function decline() {
    if (!offer) return;
    setBusy('decline');
    await declineRideOffer(offer.offer_id).catch(() => {});
    setBusy(null);
    dismiss();
  }

  const route = [offer.from_zone_name, offer.to_zone_name].filter(Boolean).join(' → ');
  const share = Math.min(1, left / duration);

  return (
    <Modal visible animationType="slide" transparent onRequestClose={decline}>
      <View style={styles.backdrop}>
        <SafeAreaView edges={['bottom']} style={styles.sheet}>
          <View style={styles.row}>
            <Text style={styles.kicker}>Nouvelle course</Text>
            <Text style={styles.timer}>{left} s</Text>
          </View>
          <View style={styles.bar}>
            <View style={[styles.barFill, { width: `${Math.round(share * 100)}%` }]} />
          </View>

          <Text style={styles.price}>{formatPrice(offer.total_price, settings?.currency_label ?? 'FCFA')}</Text>
          {route ? <Text style={driverText.title}>{route}</Text> : null}

          <View style={styles.line}>
            <Ionicons name="radio-button-on" size={16} color={DriverColors.accent} />
            <Text style={[driverText.body, styles.flex1]}>
              {offer.pickup_address}
              {offer.eta_minutes != null ? ` · à ~${offer.eta_minutes} min de vous` : ''}
            </Text>
          </View>
          {offer.dropoff_address ? (
            <View style={styles.line}>
              <Ionicons name="flag" size={16} color={DriverColors.muted} />
              <Text style={[driverText.body, styles.flex1]}>{offer.dropoff_address}</Text>
            </View>
          ) : null}
          {offer.client_notes ? (
            <View style={styles.line}>
              <Ionicons name="chatbox-ellipses-outline" size={16} color={DriverColors.warning} />
              <Text style={[driverText.body, styles.flex1]}>« {offer.client_notes} »</Text>
            </View>
          ) : null}
          <Text style={driverText.muted}>
            {offer.client_first_name} · {offer.model_name}
            {offer.plate_number ? ` · ${offer.plate_number}` : ''} · environ {offer.ride_minutes} min
          </Text>

          {error ? <Text style={driverText.error}>{error}</Text> : null}
          <DriverButton title="Accepter la course" icon="checkmark-circle" onPress={accept} loading={busy === 'accept'} disabled={!!busy || expired} />
          <DriverButton title="Refuser" variant="ghost" onPress={decline} loading={busy === 'decline'} disabled={!!busy} />
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    gap: Spacing.sm,
    padding: Spacing.lg,
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    backgroundColor: DriverColors.card,
    borderWidth: 1,
    borderColor: DriverColors.accent,
  },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  kicker: { fontFamily: Fonts.semibold, fontSize: 14, color: DriverColors.accent },
  timer: { fontFamily: Fonts.bold, fontSize: 18, color: DriverColors.warning },
  bar: { height: 6, borderRadius: Radius.pill, backgroundColor: DriverColors.cardBorder, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: DriverColors.accent },
  price: { fontFamily: Fonts.bold, fontSize: 30, color: DriverColors.text, marginTop: Spacing.xs },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  flex1: { flex: 1 },
});
