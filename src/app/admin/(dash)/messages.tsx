import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import { RequirePermission } from '../../../components/admin/shell';
import { Avatar, Button, Empty, ui, useIsWide } from '../../../components/admin/ui';
import { LoadError, Loading } from '../../../components/load-state';
import { Colors, Fonts, Radius, Spacing } from '../../../constants/zoko';
import { PRESENCE_COLORS, presenceOf } from '../../../lib/admin/presence';
import { ROLE_LABELS } from '../../../lib/admin/roles';
import {
  fetchChatSummary,
  fetchMessages,
  fetchTeamDirectory,
  GENERAL,
  markRead,
  sendMessage,
  useTeamMessagesLive,
  type ChatSummary,
  type TeamMessage,
  type TeamPerson,
} from '../../../lib/admin/team-chat';
import { useAuth } from '../../../lib/auth';
import { phoneDigits } from '../../../lib/phone';

export default function MessagesScreen() {
  return (
    <RequirePermission permission="team_chat">
      <TeamChat />
    </RequirePermission>
  );
}

// Whole team with presence (green / yellow / red) + internal chat
function TeamChat() {
  const wide = useIsWide();
  const { session } = useAuth();
  const me = session?.user.id ?? '';
  const [people, setPeople] = useState<TeamPerson[] | null>(null);
  const [summary, setSummary] = useState<ChatSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  // ?channel=general|<member id>: opened from a notification
  const { channel: channelParam } = useLocalSearchParams<{ channel?: string }>();
  const [channel, setChannel] = useState<string | null>(channelParam ?? (wide ? GENERAL : null));
  const [fromParam, setFromParam] = useState(channelParam);
  // A new notification opens another conversation while the page is shown
  if (channelParam !== fromParam) {
    setFromParam(channelParam);
    if (channelParam) setChannel(channelParam);
  }
  const [now, setNow] = useState(() => Date.now());

  const loadPeople = useCallback(async () => {
    try {
      setPeople(await fetchTeamDirectory());
      setNow(Date.now());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  const loadSummary = useCallback(() => {
    fetchChatSummary().then(setSummary, () => {});
  }, []);

  // Presence changes every minute: refresh the list
  useEffect(() => {
    // First load after the render (state only changes when the answers arrive)
    Promise.resolve().then(() => {
      loadPeople();
      loadSummary();
    });
    const timer = setInterval(loadPeople, 30_000);
    return () => clearInterval(timer);
  }, [loadPeople, loadSummary]);
  useTeamMessagesLive(loadSummary);

  const others = useMemo(() => (people ?? []).filter((p) => p.id !== me), [people, me]);
  const byChannel = useMemo(() => new Map(summary.map((s) => [s.channel, s])), [summary]);
  const online = others.filter((p) => presenceOf(p.last_seen_at, now).tone === 'online').length;

  if (!people && !error) return <Loading />;
  if (!people) return <LoadError message={error ?? 'Chargement impossible.'} onRetry={loadPeople} />;

  const list = (
    <ScrollView style={wide ? styles.listWide : styles.flex} contentContainerStyle={styles.listContent}>
      <Text style={styles.listHint}>
        {online} membre{online > 1 ? 's' : ''} disponible{online > 1 ? 's' : ''} sur {others.length}
      </Text>
      <ChannelRow
        title="Toute l’équipe"
        subtitle={byChannel.get(GENERAL)?.last_body ?? 'Canal commun à toute l’équipe'}
        icon="people"
        unread={byChannel.get(GENERAL)?.unread ?? 0}
        active={channel === GENERAL}
        onPress={() => setChannel(GENERAL)}
      />
      <Text style={styles.section}>Membres</Text>
      {others.length === 0 && <Empty icon="people-outline" text="Personne d’autre dans l’équipe pour le moment." />}
      {others.map((p) => {
        const s = byChannel.get(p.id);
        return <PersonRow key={p.id} person={p} now={now} summary={s} active={channel === p.id} onPress={() => setChannel(p.id)} />;
      })}
      <View style={styles.legend}>
        <Legend tone="online" text="Disponible" />
        <Legend tone="recent" text="Vu il y a moins d’1 h" />
        <Legend tone="away" text="Plus d’1 h" />
      </View>
    </ScrollView>
  );

  const conversation = channel ? (
    <Conversation
      key={channel}
      channel={channel}
      me={me}
      people={people}
      now={now}
      onBack={wide ? undefined : () => setChannel(null)}
      onRead={loadSummary}
    />
  ) : null;

  return (
    <View style={styles.flex}>
      <View style={[styles.header, { paddingHorizontal: wide ? Spacing.xl : Spacing.md }]}>
        <Text style={[styles.title, !wide && { fontSize: 22 }]}>Équipe & messages</Text>
        <Text style={ui.muted}>Qui est disponible dans l’équipe, et messagerie interne. Appel interne : bientôt.</Text>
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

function ChannelRow({
  title,
  subtitle,
  icon,
  unread,
  active,
  onPress,
}: {
  title: string;
  subtitle: string;
  icon: 'people';
  unread: number;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={[styles.row, active && styles.rowActive]}>
      <View style={styles.channelIcon}>
        <Ionicons name={icon} size={20} color={Colors.white} />
      </View>
      <View style={ui.flex1}>
        <Text style={ui.strong}>{title}</Text>
        <Text style={ui.small} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      {unread > 0 && <UnreadBadge count={unread} />}
    </Pressable>
  );
}

function PersonRow({
  person: p,
  now,
  summary,
  active,
  onPress,
}: {
  person: TeamPerson;
  now: number;
  summary?: ChatSummary;
  active: boolean;
  onPress: () => void;
}) {
  const presence = presenceOf(p.last_seen_at, now);
  return (
    <Pressable onPress={onPress} style={[styles.row, active && styles.rowActive]}>
      <View>
        <Avatar name={p.full_name} size={40} />
        <View style={[styles.avatarDot, { backgroundColor: PRESENCE_COLORS[presence.tone] }]} />
      </View>
      <View style={ui.flex1}>
        <Text style={ui.strong} numberOfLines={1}>
          {p.full_name}
        </Text>
        <Text style={ui.small} numberOfLines={1}>
          {ROLE_LABELS[p.role]} · {presence.label}
        </Text>
        {summary ? (
          <Text style={ui.small} numberOfLines={1}>
            {summary.last_body}
          </Text>
        ) : null}
      </View>
      {summary && summary.unread > 0 ? <UnreadBadge count={summary.unread} /> : null}
    </Pressable>
  );
}

function Conversation({
  channel,
  me,
  people,
  now,
  onBack,
  onRead,
}: {
  channel: string;
  me: string;
  people: TeamPerson[];
  now: number;
  onBack?: () => void;
  onRead: () => void;
}) {
  const [messages, setMessages] = useState<TeamMessage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const peer = channel === GENERAL ? null : (people.find((p) => p.id === channel) ?? null);
  const names = useMemo(() => new Map(people.map((p) => [p.id, p.full_name])), [people]);

  const load = useCallback(async () => {
    try {
      setMessages(await fetchMessages(channel, me));
      setError(null);
      await markRead(channel);
      onRead();
    } catch (e) {
      setError((e as Error).message);
    }
  }, [channel, me, onRead]);

  useEffect(() => {
    Promise.resolve().then(load);
  }, [load]);
  useTeamMessagesLive(load);

  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      await sendMessage(channel, me, body);
      setText('');
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  const presence = peer ? presenceOf(peer.last_seen_at, now) : null;
  const phone = peer?.phone ? phoneDigits(peer.phone) : null;

  return (
    <View style={styles.flex}>
      <View style={styles.convHeader}>
        {onBack && (
          <Pressable onPress={onBack} hitSlop={10} accessibilityLabel="Retour" style={styles.back}>
            <Ionicons name="arrow-back" size={20} color={Colors.navy} />
          </Pressable>
        )}
        {peer ? (
          <View>
            <Avatar name={peer.full_name} size={38} />
            <View style={[styles.avatarDot, { backgroundColor: PRESENCE_COLORS[presence!.tone] }]} />
          </View>
        ) : (
          <View style={[styles.channelIcon, { width: 38, height: 38 }]}>
            <Ionicons name="people" size={18} color={Colors.white} />
          </View>
        )}
        <View style={ui.flex1}>
          <Text style={ui.strong} numberOfLines={1}>
            {peer ? peer.full_name : 'Toute l’équipe'}
          </Text>
          <Text style={ui.small} numberOfLines={1}>
            {peer ? `${ROLE_LABELS[peer.role]} · ${presence!.label}` : `${people.length} membres`}
          </Text>
        </View>
        {phone && (
          <View style={ui.wrap}>
            <Button title="Appeler" small variant="outline" icon="call-outline" onPress={() => Linking.openURL(`tel:+${phone}`)} />
            <Button title="WhatsApp" small variant="ghost" icon="logo-whatsapp" onPress={() => Linking.openURL(`https://wa.me/${phone}`)} />
          </View>
        )}
        {peer && (
          <View style={styles.soon}>
            <Ionicons name="headset-outline" size={14} color={Colors.textMuted} />
            <Text style={ui.small}>Appel interne bientôt</Text>
          </View>
        )}
      </View>

      <ScrollView
        ref={scroll}
        style={styles.flex}
        contentContainerStyle={styles.messages}
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
      >
        {!messages && !error && <Loading />}
        {messages && messages.length === 0 && (
          <Empty icon="chatbubbles-outline" text={peer ? `Écrivez le premier message à ${peer.full_name}.` : 'Écrivez le premier message à l’équipe.'} />
        )}
        {messages?.map((m, i) => {
          const mine = m.sender_id === me;
          const showName = !mine && channel === GENERAL && messages[i - 1]?.sender_id !== m.sender_id;
          return (
            <View key={m.id} style={[styles.bubbleRow, mine && styles.bubbleRowMine]}>
              <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleOther]}>
                {showName && <Text style={styles.sender}>{names.get(m.sender_id) ?? 'Membre'}</Text>}
                <Text style={[styles.body, mine && { color: Colors.white }]}>{m.body}</Text>
                <Text style={[styles.time, mine && { color: '#D6ECFB' }]}>{timeLabel(m.created_at)}</Text>
              </View>
            </View>
          );
        })}
      </ScrollView>

      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.composer}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={peer ? `Message à ${peer.full_name.split(' ')[0]}…` : 'Message à toute l’équipe…'}
          placeholderTextColor={Colors.textMuted}
          style={styles.input}
          multiline
          maxLength={2000}
          // Web: Entrée envoie, Maj + Entrée va à la ligne
          onKeyPress={(e) => {
            const ev = e.nativeEvent as { key: string; shiftKey?: boolean };
            if (Platform.OS === 'web' && ev.key === 'Enter' && !ev.shiftKey) {
              (e as unknown as { preventDefault: () => void }).preventDefault();
              send();
            }
          }}
        />
        <Pressable onPress={send} disabled={!text.trim() || sending} style={[styles.send, (!text.trim() || sending) && { opacity: 0.5 }]} accessibilityLabel="Envoyer">
          <Ionicons name="send" size={18} color={Colors.white} />
        </Pressable>
      </View>
    </View>
  );
}

function UnreadBadge({ count }: { count: number }) {
  return (
    <View style={styles.unread}>
      <Text style={styles.unreadText}>{count > 99 ? '99+' : count}</Text>
    </View>
  );
}

function Legend({ tone, text }: { tone: keyof typeof PRESENCE_COLORS; text: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.dot, { backgroundColor: PRESENCE_COLORS[tone] }]} />
      <Text style={ui.small}>{text}</Text>
    </View>
  );
}

// "14:05" today, "05/12 14:05" before
function timeLabel(iso: string) {
  const d = new Date(iso);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? hm
    : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${hm}`;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { paddingTop: Spacing.lg, paddingBottom: Spacing.md, gap: 4 },
  title: { fontFamily: Fonts.bold, fontSize: 26, color: Colors.navy },
  split: { flex: 1, flexDirection: 'row', borderTopWidth: 1, borderTopColor: Colors.border },
  listWide: { width: 340, flexGrow: 0, borderRightWidth: 1, borderRightColor: Colors.border, backgroundColor: Colors.white },
  listContent: { padding: Spacing.md, gap: Spacing.xs },
  listHint: { fontFamily: Fonts.medium, fontSize: 12, color: Colors.textMuted, marginBottom: Spacing.xs },
  section: { fontFamily: Fonts.semibold, fontSize: 12, color: Colors.textMuted, textTransform: 'uppercase', marginTop: Spacing.md, marginBottom: 4 },
  conversationWide: { flex: 1, backgroundColor: Colors.background },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, padding: Spacing.sm, borderRadius: Radius.md },
  rowActive: { backgroundColor: '#E3F2FC' },
  channelIcon: { width: 40, height: 40, borderRadius: Radius.pill, backgroundColor: Colors.primary, alignItems: 'center', justifyContent: 'center' },
  avatarDot: { position: 'absolute', right: -1, bottom: -1, width: 13, height: 13, borderRadius: Radius.pill, borderWidth: 2, borderColor: Colors.white },
  unread: { minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: Radius.pill, backgroundColor: Colors.danger, alignItems: 'center', justifyContent: 'center' },
  unreadText: { fontFamily: Fonts.semibold, fontSize: 11, color: Colors.white },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md, marginTop: Spacing.md },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 10, height: 10, borderRadius: Radius.pill },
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
  soon: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: Radius.pill, backgroundColor: '#EEF2F7' },
  messages: { padding: Spacing.md, gap: Spacing.sm },
  bubbleRow: { flexDirection: 'row' },
  bubbleRowMine: { justifyContent: 'flex-end' },
  bubble: { maxWidth: '78%', paddingHorizontal: Spacing.sm + 4, paddingVertical: Spacing.sm, borderRadius: Radius.lg, gap: 2 },
  bubbleMine: { backgroundColor: Colors.primary, borderBottomRightRadius: 4 },
  bubbleOther: { backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.border, borderBottomLeftRadius: 4 },
  sender: { fontFamily: Fonts.semibold, fontSize: 12, color: Colors.primaryDark },
  body: { fontFamily: Fonts.regular, fontSize: 14, lineHeight: 20, color: Colors.text },
  time: { fontFamily: Fonts.regular, fontSize: 10, color: Colors.textMuted, alignSelf: 'flex-end' },
  error: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.danger, paddingHorizontal: Spacing.md },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: Spacing.sm,
    padding: Spacing.sm + 2,
    backgroundColor: Colors.white,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm + 2,
    borderRadius: Radius.lg,
    borderWidth: 1.5,
    borderColor: Colors.border,
    fontFamily: Fonts.regular,
    fontSize: 14,
    color: Colors.text,
  },
  send: { width: 44, height: 44, borderRadius: Radius.pill, backgroundColor: Colors.primary, alignItems: 'center', justifyContent: 'center' },
});
