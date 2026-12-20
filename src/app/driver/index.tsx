import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DriverPositionCard, MyVehicleCard } from '../../components/driver-position';
import { DriverBadge, DriverButton, DriverCard, DriverColors, DriverNotice, driverText } from '../../components/driver-ui';
import { formatBusinessDateTime } from '../../constants/dates';
import { formatPrice } from '../../constants/vehicles';
import { Fonts, Radius, Spacing } from '../../constants/zoko';
import { useAuth } from '../../lib/auth';
import { unreadSupportMessages, useNotifications } from '../../lib/notifications';
import { fetchDriverTrips, isApproved, STAGE_LABELS, tripStage, tripTitle, type DriverTrip, type TripStage } from '../../lib/driver';
import { useSettings } from '../../lib/settings';

const REFRESH_MS = 20_000;

const STAGE_TONE: Record<TripStage, 'accent' | 'warning' | 'info' | 'muted'> = {
  open: 'info',
  to_accept: 'warning',
  accepted: 'accent',
  en_route: 'accent',
  arrived: 'accent',
  in_progress: 'accent',
  completed: 'muted',
};

type Tab = 'mine' | 'open';

// Driver space home: my trips, and reservations without a driver I can take
export default function DriverHomeScreen() {
  const { profile, signOut } = useAuth();
  const { settings } = useSettings();
  const { items: notifications, unread } = useNotifications();
  const chatUnread = unreadSupportMessages(notifications);
  const [trips, setTrips] = useState<DriverTrip[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<Tab>('mine');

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

  // New reservations appear by themselves
  useEffect(() => {
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const mine = (trips ?? []).filter((t) => t.is_mine);
  const open = (trips ?? []).filter((t) => !t.is_mine);
  const list = tab === 'mine' ? mine : open;
  const offset = settings?.utc_offset ?? '+01:00';
  const currency = settings?.currency_label ?? 'FCFA';
  const firstName = profile?.full_name.split(' ')[0] ?? '';

  async function logout() {
    await signOut();
    router.replace('/');
  }

  return (
    <SafeAreaView style={styles.flex} edges={['top', 'bottom']}>
      <View style={[styles.inner, styles.header]}>
        <View style={styles.flex1}>
          <Text style={styles.kicker}>Espace chauffeur</Text>
          <Text style={styles.hello}>Bonjour {firstName}</Text>
        </View>
        <HeaderButton
          icon="chatbubbles-outline"
          label={`Discuter avec Zoko${chatUnread ? ` : ${chatUnread} non lus` : ''}`}
          count={chatUnread}
          onPress={() => router.push('/driver/chat')}
        />
        <HeaderButton
          icon={unread ? 'notifications' : 'notifications-outline'}
          label={`Notifications${unread ? ` : ${unread} non lues` : ''}`}
          count={unread}
          onPress={() => router.push('/driver/notifications')}
        />
        <Pressable onPress={logout} hitSlop={10} style={styles.iconButton} accessibilityLabel="Se déconnecter">
          <Ionicons name="log-out-outline" size={22} color={DriverColors.text} />
        </Pressable>
      </View>

      <View style={[styles.inner, styles.tabs]}>
        <TabButton label="Mes courses" count={mine.length} active={tab === 'mine'} onPress={() => setTab('mine')} />
        <TabButton label="À prendre" count={open.length} active={tab === 'open'} onPress={() => setTab('open')} />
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
            tintColor={DriverColors.accent}
          />
        }
      >
        {tab === 'mine' && <MyVehicleCard />}
        {tab === 'mine' && <DriverPositionCard />}
        {tab === 'open' && (
          <DriverNotice
            icon="hand-left-outline"
            tone="info"
            text="Réservations avec chauffeur pour lesquelles aucun chauffeur n’est encore choisi. Ouvrez-en une et acceptez-la pour la prendre."
          />
        )}
        {!trips && !error && <ActivityIndicator color={DriverColors.accent} style={{ marginTop: Spacing.xl }} />}
        {error && !trips && (
          <View style={styles.empty}>
            <Text style={driverText.error}>{error}</Text>
            <DriverButton title="Réessayer" variant="outline" onPress={load} />
          </View>
        )}
        {trips && list.length === 0 && (
          <View style={styles.empty}>
            <Ionicons name={tab === 'mine' ? 'car-outline' : 'checkmark-done-outline'} size={40} color={DriverColors.muted} />
            <Text style={driverText.muted}>
              {tab === 'mine'
                ? 'Aucune course pour le moment. Regardez l’onglet « À prendre ».'
                : 'Aucune réservation sans chauffeur pour le moment.'}
            </Text>
          </View>
        )}

        {list.map((t) => {
          const stage = tripStage(t);
          return (
            <Pressable
              key={t.id}
              onPress={() => router.push({ pathname: '/driver/[id]', params: { id: t.id } })}
              style={({ pressed }) => pressed && { opacity: 0.9 }}
            >
              <DriverCard highlight={stage === 'in_progress' || stage === 'en_route' || stage === 'arrived'}>
                <View style={styles.rowBetween}>
                  <Text style={[driverText.title, styles.flex1]} numberOfLines={1}>
                    {tripTitle(t)}
                  </Text>
                  <Ionicons name="chevron-forward" size={18} color={DriverColors.muted} />
                </View>
                <View style={styles.badges}>
                  <DriverBadge label={STAGE_LABELS[stage]} tone={STAGE_TONE[stage]} />
                  {stage !== 'completed' && (
                    <DriverBadge
                      label={isApproved(t) ? 'Paiement confirmé' : 'Paiement en attente'}
                      tone={isApproved(t) ? 'accent' : 'warning'}
                    />
                  )}
                </View>
                <Text style={driverText.muted}>
                  {formatBusinessDateTime(t.start_at, offset)} · {t.kind === 'ride' ? 'course' : `${t.duration_hours} h`} · {t.model_name}
                  {t.plate_number ? ` · ${t.plate_number}` : ''}
                </Text>
                <Text style={driverText.muted} numberOfLines={1}>
                  Prise en charge : {t.pickup_address}
                </Text>
                {!t.is_mine && <Text style={driverText.strong}>{formatPrice(t.total_price, currency)}</Text>}
              </DriverCard>
            </Pressable>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

function HeaderButton({
  icon,
  label,
  count,
  onPress,
}: {
  icon: 'chatbubbles-outline' | 'notifications' | 'notifications-outline';
  label: string;
  count: number;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} hitSlop={6} style={styles.iconButton} accessibilityLabel={label}>
      <Ionicons name={icon} size={21} color={DriverColors.text} />
      {count > 0 && (
        <View style={styles.headerBadge}>
          <Text style={styles.headerBadgeText}>{count > 99 ? '99+' : count}</Text>
        </View>
      )}
    </Pressable>
  );
}

function TabButton({ label, count, active, onPress }: { label: string; count: number; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.tab, active && styles.tabActive]} accessibilityState={{ selected: active }}>
      <Text style={[styles.tabText, active && styles.tabTextActive]}>{label}</Text>
      {count > 0 && (
        <View style={[styles.count, active && styles.countActive]}>
          <Text style={[styles.countText, active && styles.countTextActive]}>{count}</Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: DriverColors.bg },
  flex1: { flex: 1 },
  inner: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: Spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.md },
  headerBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: Radius.pill,
    backgroundColor: DriverColors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBadgeText: { fontFamily: Fonts.semibold, fontSize: 10, color: DriverColors.text },
  kicker: { fontFamily: Fonts.medium, fontSize: 13, color: DriverColors.accent },
  hello: { fontFamily: Fonts.bold, fontSize: 22, color: DriverColors.text },
  iconButton: { width: 42, height: 42, borderRadius: Radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: DriverColors.card },
  tabs: { flexDirection: 'row', gap: Spacing.sm, paddingBottom: Spacing.md },
  tab: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.md,
    backgroundColor: DriverColors.card,
  },
  tabActive: { backgroundColor: DriverColors.accent },
  tabText: { fontFamily: Fonts.semibold, fontSize: 14, color: DriverColors.muted },
  tabTextActive: { color: DriverColors.onAccent },
  count: { minWidth: 22, height: 22, paddingHorizontal: 6, borderRadius: Radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: DriverColors.cardBorder },
  countActive: { backgroundColor: DriverColors.onAccent },
  countText: { fontFamily: Fonts.semibold, fontSize: 12, color: DriverColors.text },
  countTextActive: { color: DriverColors.accent },
  content: { gap: Spacing.md, paddingBottom: Spacing.xl },
  empty: { alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.xl },
  rowBetween: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
