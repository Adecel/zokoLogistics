import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DriverButton, DriverColors, driverText } from '../../components/driver-ui';
import { formatBusinessDateTime } from '../../constants/dates';
import { Fonts, Radius, Spacing } from '../../constants/zoko';
import { chatData, useNotifications, type AppNotification } from '../../lib/notifications';
import { useSettings } from '../../lib/settings';

// Driver notifications: Zoko's answers open the chat, a trip opens the trip
export default function DriverNotificationsScreen() {
  const { items, unread, error, reload, markRead, markAllRead } = useNotifications();
  const { settings } = useSettings();
  const offset = settings?.utc_offset ?? '+01:00';
  const [refreshing, setRefreshing] = useState(false);

  function open(n: AppNotification) {
    markRead(n.id);
    if (chatData(n)?.kind === 'support_chat') router.push('/driver/chat');
    else if (n.reservation_id) router.push({ pathname: '/driver/[id]', params: { id: n.reservation_id } });
  }

  return (
    <SafeAreaView style={styles.flex} edges={['top', 'bottom']}>
      <View style={[styles.inner, styles.header]}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/driver'))}
          hitSlop={10}
          style={styles.back}
          accessibilityLabel="Retour"
        >
          <Ionicons name="chevron-back" size={22} color={DriverColors.text} />
        </Pressable>
        <Text style={styles.title}>Notifications</Text>
        {unread > 0 && (
          <Pressable onPress={markAllRead} hitSlop={8}>
            <Text style={styles.markAll}>Tout marquer comme lu</Text>
          </Pressable>
        )}
      </View>

      {!items && !error && <ActivityIndicator color={DriverColors.accent} style={{ marginTop: Spacing.xl }} />}
      {!items && error && (
        <View style={[styles.inner, styles.empty]}>
          <Text style={driverText.error}>{error}</Text>
          <DriverButton title="Réessayer" variant="outline" onPress={reload} />
        </View>
      )}

      {items && (
        <FlatList
          data={items}
          keyExtractor={(n) => n.id}
          contentContainerStyle={[styles.inner, styles.list]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await reload();
                setRefreshing(false);
              }}
              tintColor={DriverColors.accent}
            />
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="notifications-off-outline" size={40} color={DriverColors.muted} />
              <Text style={driverText.muted}>Aucune notification pour le moment.</Text>
            </View>
          }
          renderItem={({ item }) => {
            const isChat = chatData(item)?.kind === 'support_chat';
            const isUnread = !item.read_at;
            return (
              <Pressable onPress={() => open(item)} style={({ pressed }) => [styles.card, isUnread && styles.cardUnread, pressed && { opacity: 0.85 }]}>
                <View style={styles.icon}>
                  <Ionicons name={isChat ? 'chatbubbles' : item.reservation_id ? 'car-sport' : 'notifications'} size={20} color={DriverColors.accent} />
                </View>
                <View style={styles.body}>
                  <Text style={[styles.itemTitle, isUnread && { fontFamily: Fonts.semibold }]} numberOfLines={2}>
                    {item.title}
                  </Text>
                  {item.body ? (
                    <Text style={driverText.muted} numberOfLines={3}>
                      {item.body}
                    </Text>
                  ) : null}
                  <Text style={styles.date}>{formatBusinessDateTime(item.created_at, offset)}</Text>
                </View>
                {isUnread && <View style={styles.dot} />}
              </Pressable>
            );
          }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: DriverColors.bg },
  inner: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: Spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.md },
  back: { width: 40, height: 40, borderRadius: Radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: DriverColors.card },
  title: { flex: 1, fontFamily: Fonts.bold, fontSize: 20, color: DriverColors.text },
  markAll: { fontFamily: Fonts.semibold, fontSize: 13, color: DriverColors.accent },
  list: { gap: Spacing.sm + 2, paddingBottom: Spacing.xl, flexGrow: 1 },
  empty: { alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.xl },
  card: {
    flexDirection: 'row',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: DriverColors.card,
    borderWidth: 1,
    borderColor: DriverColors.cardBorder,
  },
  cardUnread: { borderColor: DriverColors.accent },
  icon: { width: 40, height: 40, borderRadius: Radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: DriverColors.accentBg },
  body: { flex: 1, gap: 2 },
  itemTitle: { fontFamily: Fonts.medium, fontSize: 14, color: DriverColors.text },
  date: { fontFamily: Fonts.regular, fontSize: 11, color: DriverColors.muted, marginTop: 2 },
  dot: { width: 8, height: 8, borderRadius: Radius.pill, backgroundColor: DriverColors.accent, marginTop: 6 },
});
