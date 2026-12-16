import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import { Colors, Fonts, Radius, Spacing } from '../constants/zoko';
import {
  chatTimeLabel,
  fetchThread,
  markSupportRead,
  sendSupportMessage,
  useSupportMessagesLive,
  type SupportMessage,
} from '../lib/support-chat';
import { DriverColors } from './driver-ui';

type Palette = {
  bg: string;
  text: string;
  muted: string;
  mine: string;
  onMine: string;
  onMineMuted: string;
  other: string;
  otherBorder: string;
  name: string;
  composer: string;
  input: string;
  inputBorder: string;
  send: string;
  onSend: string;
  danger: string;
};

const PALETTES: Record<'light' | 'dark', Palette> = {
  light: {
    bg: Colors.background,
    text: Colors.text,
    muted: Colors.textMuted,
    mine: Colors.primary,
    onMine: Colors.white,
    onMineMuted: '#D6ECFB',
    other: Colors.white,
    otherBorder: Colors.border,
    name: Colors.primaryDark,
    composer: Colors.white,
    input: Colors.white,
    inputBorder: Colors.border,
    send: Colors.primary,
    onSend: Colors.white,
    danger: Colors.danger,
  },
  dark: {
    bg: DriverColors.bg,
    text: DriverColors.text,
    muted: DriverColors.muted,
    mine: DriverColors.accent,
    onMine: DriverColors.onAccent,
    onMineMuted: '#0E5A40',
    other: DriverColors.card,
    otherBorder: DriverColors.cardBorder,
    name: DriverColors.accent,
    composer: DriverColors.card,
    input: DriverColors.bg,
    inputBorder: DriverColors.cardBorder,
    send: DriverColors.accent,
    onSend: DriverColors.onAccent,
    danger: DriverColors.danger,
  },
};

// One support conversation, live.
// viewer = 'customer': the client / driver (Zoko's messages on the left, signed « Zoko »)
// viewer = 'staff': an agent / admin (the customer on the left, colleagues' names shown)
export function SupportThread({
  conversationId,
  viewer,
  theme = 'light',
  emptyText,
  onRead,
}: {
  conversationId: string;
  viewer: 'customer' | 'staff';
  theme?: 'light' | 'dark';
  emptyText: string;
  onRead?: () => void;
}) {
  const c = PALETTES[theme];
  const [messages, setMessages] = useState<SupportMessage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);

  const load = useCallback(async () => {
    try {
      setMessages(await fetchThread(conversationId));
      setError(null);
      await markSupportRead(conversationId);
      onRead?.();
    } catch (e) {
      setError((e as Error).message);
    }
  }, [conversationId, onRead]);

  useEffect(() => {
    Promise.resolve().then(load);
  }, [load]);
  useSupportMessagesLive(load, conversationId);

  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      await sendSupportMessage(conversationId, body);
      setText('');
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  const mineOf = (m: SupportMessage) => (viewer === 'staff' ? m.from_staff : !m.from_staff);
  const disabled = !text.trim() || sending;

  return (
    <View style={[styles.flex, { backgroundColor: c.bg }]}>
      <ScrollView
        ref={scroll}
        style={styles.flex}
        contentContainerStyle={styles.messages}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
      >
        {!messages && !error && <ActivityIndicator color={c.send} style={{ marginTop: Spacing.xl }} />}
        {messages && messages.length === 0 && (
          <View style={styles.empty}>
            <Ionicons name="chatbubbles-outline" size={40} color={c.muted} />
            <Text style={[styles.emptyText, { color: c.muted }]}>{emptyText}</Text>
          </View>
        )}
        {messages?.map((m, i) => {
          const mine = mineOf(m);
          // Who wrote it, when it changes: « Zoko » for the customer, the colleague's name for staff
          const prev = messages[i - 1];
          const showName = !mine && (!prev || prev.sender_id !== m.sender_id);
          const name = viewer === 'customer' ? `Zoko${m.sender_name ? ` · ${m.sender_name.split(' ')[0]}` : ''}` : (m.sender_name ?? 'Utilisateur');
          const staffMate = viewer === 'staff' && mine && prev?.sender_id !== m.sender_id;
          return (
            <View key={m.id} style={[styles.bubbleRow, mine && styles.bubbleRowMine]}>
              <View
                style={[
                  styles.bubble,
                  mine
                    ? { backgroundColor: c.mine, borderBottomRightRadius: 4 }
                    : { backgroundColor: c.other, borderWidth: 1, borderColor: c.otherBorder, borderBottomLeftRadius: 4 },
                ]}
              >
                {showName && <Text style={[styles.sender, { color: c.name }]}>{name}</Text>}
                {staffMate && m.sender_name ? <Text style={[styles.sender, { color: c.onMineMuted }]}>{m.sender_name}</Text> : null}
                <Text style={[styles.body, { color: mine ? c.onMine : c.text }]}>{m.body}</Text>
                <Text style={[styles.time, { color: mine ? c.onMineMuted : c.muted }]}>{chatTimeLabel(m.created_at)}</Text>
              </View>
            </View>
          );
        })}
      </ScrollView>

      {error ? <Text style={[styles.error, { color: c.danger }]}>{error}</Text> : null}
      <View style={[styles.composer, { backgroundColor: c.composer, borderTopColor: c.otherBorder }]}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Écrire un message…"
          placeholderTextColor={c.muted}
          style={[styles.input, { backgroundColor: c.input, borderColor: c.inputBorder, color: c.text }]}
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
        <Pressable
          onPress={send}
          disabled={disabled}
          style={[styles.send, { backgroundColor: c.send }, disabled && { opacity: 0.5 }]}
          accessibilityLabel="Envoyer"
        >
          {sending ? <ActivityIndicator color={c.onSend} /> : <Ionicons name="send" size={18} color={c.onSend} />}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  messages: { padding: Spacing.md, gap: Spacing.sm, flexGrow: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.sm, paddingVertical: Spacing.xl, paddingHorizontal: Spacing.lg },
  emptyText: { fontFamily: Fonts.regular, fontSize: 14, lineHeight: 21, textAlign: 'center' },
  bubbleRow: { flexDirection: 'row' },
  bubbleRowMine: { justifyContent: 'flex-end' },
  bubble: { maxWidth: '80%', paddingHorizontal: Spacing.sm + 4, paddingVertical: Spacing.sm, borderRadius: Radius.lg, gap: 2 },
  sender: { fontFamily: Fonts.semibold, fontSize: 12 },
  body: { fontFamily: Fonts.regular, fontSize: 14, lineHeight: 20 },
  time: { fontFamily: Fonts.regular, fontSize: 10, alignSelf: 'flex-end' },
  error: { fontFamily: Fonts.medium, fontSize: 13, paddingHorizontal: Spacing.md, paddingVertical: 4 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.sm, padding: Spacing.sm + 2, borderTopWidth: 1 },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm + 2,
    borderRadius: Radius.lg,
    borderWidth: 1.5,
    fontFamily: Fonts.regular,
    fontSize: 14,
  },
  send: { width: 44, height: 44, borderRadius: Radius.pill, alignItems: 'center', justifyContent: 'center' },
});
