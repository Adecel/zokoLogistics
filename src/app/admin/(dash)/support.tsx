import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { RequirePermission } from '../../../components/admin/shell';
import { Avatar, Badge, Button, Choice, Empty, ui, useIsWide } from '../../../components/admin/ui';
import { LoadError, Loading } from '../../../components/load-state';
import { SupportThread } from '../../../components/support-thread';
import { Colors, Fonts, Radius, Spacing } from '../../../constants/zoko';
import { ROLE_LABELS } from '../../../lib/admin/roles';
import { phoneDigits } from '../../../lib/phone';
import { chatTimeLabel, fetchSupportInbox, useSupportMessagesLive, type SupportInboxItem } from '../../../lib/support-chat';

export default function SupportScreen() {
  return (
    <RequirePermission permission="support">
      <SupportInbox />
    </RequirePermission>
  );
}

type Filter = 'all' | 'unread' | 'client' | 'driver';

// Customer service: messages and complaints from clients and drivers (agents, admins)
function SupportInbox() {
  const wide = useIsWide();
  // ?c=<conversation id>: opened from a notification
  const { c } = useLocalSearchParams<{ c?: string }>();
  const [selected, setSelected] = useState<string | null>(c ?? null);
  const [fromParam, setFromParam] = useState(c);
  const [items, setItems] = useState<SupportInboxItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');

  // A new notification opens another conversation while the page is shown
  if (c !== fromParam) {
    setFromParam(c);
    if (c) setSelected(c);
  }

  const load = useCallback(async () => {
    try {
      setItems(await fetchSupportInbox());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    Promise.resolve().then(load);
  }, [load]);
  useSupportMessagesLive(load);

  const unreadTotal = (items ?? []).reduce((n, i) => n + i.unread, 0);
  const shown = useMemo(
    () =>
      (items ?? []).filter((i) =>
        filter === 'unread' ? i.unread > 0 : filter === 'client' ? i.role !== 'driver' : filter === 'driver' ? i.role === 'driver' : true,
      ),
    [items, filter],
  );
  const current = items?.find((i) => i.id === selected) ?? null;

  if (!items && !error) return <Loading />;
  if (!items) return <LoadError message={error ?? 'Chargement impossible.'} onRetry={load} />;

  const list = (
    <ScrollView style={wide ? styles.listWide : styles.flex} contentContainerStyle={styles.listContent}>
      <Choice
        options={[
          { value: 'all', label: 'Tous' },
          { value: 'unread', label: `Non lus${unreadTotal ? ` (${unreadTotal})` : ''}` },
          { value: 'client', label: 'Clients' },
          { value: 'driver', label: 'Chauffeurs' },
        ]}
        value={filter}
        onChange={setFilter}
      />
      {shown.length === 0 && (
        <Empty icon="chatbubbles-outline" text={items.length === 0 ? 'Aucun message de client ou de chauffeur pour le moment.' : 'Aucune conversation ici.'} />
      )}
      {shown.map((i) => (
        <Pressable key={i.id} onPress={() => setSelected(i.id)} style={[styles.row, selected === i.id && styles.rowActive]}>
          <Avatar name={i.full_name} size={40} />
          <View style={ui.flex1}>
            <View style={styles.rowTop}>
              <Text style={[ui.strong, ui.flex1]} numberOfLines={1}>
                {i.full_name}
              </Text>
              <Text style={styles.time}>{chatTimeLabel(i.last_at)}</Text>
            </View>
            <Text style={ui.small} numberOfLines={1}>
              {i.last_from_staff ? 'Zoko : ' : ''}
              {i.last_body}
            </Text>
            <View style={styles.rowBottom}>
              <Badge label={ROLE_LABELS[i.role]} tone={i.role === 'driver' ? 'success' : 'info'} />
              {i.unread > 0 && (
                <View style={styles.unread}>
                  <Text style={styles.unreadText}>{i.unread > 99 ? '99+' : i.unread}</Text>
                </View>
              )}
            </View>
          </View>
        </Pressable>
      ))}
    </ScrollView>
  );

  const conversation = selected ? (
    <View style={styles.flex}>
      <ConversationHeader item={current} onBack={wide ? undefined : () => setSelected(null)} />
      <SupportThread
        key={selected}
        conversationId={selected}
        viewer="staff"
        emptyText="Aucun message dans cette conversation."
        onRead={load}
      />
    </View>
  ) : wide ? (
    <Empty icon="chatbubbles-outline" text="Choisissez une conversation." />
  ) : null;

  return (
    <View style={styles.flex}>
      <View style={[styles.header, { paddingHorizontal: wide ? Spacing.xl : Spacing.md }]}>
        <Text style={[styles.title, !wide && { fontSize: 22 }]}>Service client</Text>
        <Text style={ui.muted}>
          Messages et réclamations des clients et des chauffeurs.
          {unreadTotal > 0 ? ` ${unreadTotal} message${unreadTotal > 1 ? 's' : ''} non lu${unreadTotal > 1 ? 's' : ''}.` : ''}
        </Text>
      </View>
      {wide ? (
        <View style={styles.split}>
          {list}
          <View style={styles.conversationWide}>{conversation}</View>
        </View>
      ) : (
        (conversation ?? list)
      )}
    </View>
  );
}

function ConversationHeader({ item, onBack }: { item: SupportInboxItem | null; onBack?: () => void }) {
  const phone = item?.phone ? phoneDigits(item.phone) : null;
  return (
    <View style={styles.convHeader}>
      {onBack && (
        <Pressable onPress={onBack} hitSlop={10} accessibilityLabel="Retour" style={styles.back}>
          <Ionicons name="arrow-back" size={20} color={Colors.navy} />
        </Pressable>
      )}
      <Avatar name={item?.full_name ?? '?'} size={38} />
      <View style={ui.flex1}>
        <Text style={ui.strong} numberOfLines={1}>
          {item?.full_name ?? 'Conversation'}
        </Text>
        <Text style={ui.small} numberOfLines={1}>
          {item ? ROLE_LABELS[item.role] : ''}
          {item?.phone ? ` · ${item.phone}` : ''}
        </Text>
      </View>
      {phone && (
        <View style={ui.wrap}>
          <Button title="Appeler" small variant="outline" icon="call-outline" onPress={() => Linking.openURL(`tel:+${phone}`)} />
          <Button title="WhatsApp" small variant="ghost" icon="logo-whatsapp" onPress={() => Linking.openURL(`https://wa.me/${phone}`)} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { paddingTop: Spacing.lg, paddingBottom: Spacing.md, gap: 4 },
  title: { fontFamily: Fonts.bold, fontSize: 26, color: Colors.navy },
  split: { flex: 1, flexDirection: 'row', borderTopWidth: 1, borderTopColor: Colors.border },
  listWide: { width: 360, flexGrow: 0, borderRightWidth: 1, borderRightColor: Colors.border, backgroundColor: Colors.white },
  listContent: { padding: Spacing.md, gap: Spacing.xs },
  conversationWide: { flex: 1, backgroundColor: Colors.background },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, padding: Spacing.sm, borderRadius: Radius.md },
  rowActive: { backgroundColor: '#E3F2FC' },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  rowBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  time: { fontFamily: Fonts.regular, fontSize: 11, color: Colors.textMuted },
  unread: { minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: Radius.pill, backgroundColor: Colors.danger, alignItems: 'center', justifyContent: 'center' },
  unreadText: { fontFamily: Fonts.semibold, fontSize: 11, color: Colors.white },
  convHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: Spacing.sm,
    padding: Spacing.md,
    backgroundColor: Colors.white,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
});
