import Ionicons from '@expo/vector-icons/Ionicons';
import { router, type Href } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors, Fonts, Radius, Spacing } from '../../constants/zoko';
import { formatDateTime } from '../../lib/admin/labels';
import { fetchTeamPresence, PRESENCE_COLORS, presenceOf, type TeamMember } from '../../lib/admin/presence';
import { can, ROLE_LABELS } from '../../lib/admin/roles';
import { useAuth } from '../../lib/auth';
import { errorMessage } from '../../lib/admin/use-load';
import { chatData, useNotifications, type AppNotification, type DriverHelpData } from '../../lib/notifications';
import { phoneDigits } from '../../lib/phone';
import { supabase } from '../../lib/supabase';
import { Button, Empty, FormError, Notice, Sheet, ui } from './ui';

const isHelp = (n: AppNotification): n is AppNotification & { data: DriverHelpData } => n.data?.kind === 'driver_help';

// Finance and admins with their presence, refreshed while shown
function useTeam(active: boolean) {
  const [team, setTeam] = useState<TeamMember[] | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const load = useCallback(() => {
    fetchTeamPresence().then(
      (t) => {
        setTeam(t);
        setNow(Date.now());
      },
      () => setTeam((t) => t ?? []),
    );
  }, []);
  useEffect(() => {
    if (!active) return;
    load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [active, load]);
  return { team, now };
}

// Bell + notification list; a driver waiting for confirmation opens the help window
export function NotificationsBell({ color = Colors.navy }: { color?: string }) {
  const { items, unread, markRead, markAllRead } = useNotifications();
  const [open, setOpen] = useState(false);
  const [help, setHelp] = useState<(AppNotification & { data: DriverHelpData }) | null>(null);
  const [detail, setDetail] = useState<AppNotification | null>(null);
  const { team, now } = useTeam(open || !!help);
  // The manager has no access to reservations: the notification opens in a window instead
  const { profile } = useAuth();
  const canOpenReservation = can(profile?.role, 'reservations');

  function press(n: AppNotification) {
    markRead(n.id);
    setOpen(false);
    const chat = chatData(n);
    if (isHelp(n)) setHelp(n);
    // New message: open the conversation (internal chat or customer service)
    else if (chat?.kind === 'team_chat') router.navigate(`/admin/messages?channel=${encodeURIComponent(chat.channel ?? 'general')}` as Href);
    else if (chat?.kind === 'support_chat' && chat.conversation_id) router.navigate(`/admin/support?c=${chat.conversation_id}` as Href);
    else if (n.reservation_id && canOpenReservation) router.navigate(`/admin/reservations/${n.reservation_id}` as Href);
    else setDetail(n);
  }

  return (
    <>
      <Pressable onPress={() => setOpen(true)} hitSlop={8} accessibilityLabel={`Notifications${unread ? ` : ${unread} non lues` : ''}`} style={styles.bell}>
        <Ionicons name={unread ? 'notifications' : 'notifications-outline'} size={22} color={color} />
        {unread > 0 && (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{unread > 99 ? '99+' : unread}</Text>
          </View>
        )}
      </Pressable>

      <Sheet
        visible={open}
        title="Notifications"
        onClose={() => setOpen(false)}
        footer={unread > 0 ? <Button title="Tout marquer comme lu" variant="ghost" small onPress={markAllRead} /> : undefined}
      >
        {!items && <Text style={ui.muted}>Chargement…</Text>}
        {items && items.length === 0 && <Empty icon="notifications-off-outline" text="Aucune notification." />}
        {items?.map((n) => (
          <View key={n.id} style={[styles.item, !n.read_at && styles.itemUnread, isHelp(n) && styles.itemHelp]}>
            <Pressable onPress={() => press(n)} style={styles.itemMain}>
              <Ionicons
                name={
                  isHelp(n)
                    ? 'alert-circle'
                    : chatData(n)?.kind === 'support_chat'
                      ? 'headset-outline'
                      : chatData(n)
                        ? 'chatbubbles-outline'
                        : n.read_at
                          ? 'mail-open-outline'
                          : 'mail-unread-outline'
                }
                size={20}
                color={isHelp(n) ? Colors.danger : n.read_at ? Colors.textMuted : Colors.primary}
              />
              <View style={ui.flex1}>
                <Text style={[styles.itemTitle, !n.read_at && { fontFamily: Fonts.semibold }]}>{n.title}</Text>
                {n.body ? <Text style={ui.small}>{n.body}</Text> : null}
                <Text style={styles.time}>{formatDateTime(n.created_at)}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
            </Pressable>
            {isHelp(n) && <TeamDropdown team={team} now={now} />}
          </View>
        ))}
      </Sheet>

      <DriverHelpSheet notification={help} team={team} now={now} canOpenReservation={canOpenReservation} onClose={() => setHelp(null)} />

      <Sheet visible={!!detail} title={detail?.title ?? 'Notification'} onClose={() => setDetail(null)}>
        {detail?.body ? <Text style={ui.body}>{detail.body}</Text> : null}
        {detail ? <Text style={ui.small}>{formatDateTime(detail.created_at)}</Text> : null}
        {detail?.reservation_id && !canOpenReservation ? (
          <Notice text="Le détail des réservations est géré par l’admin et Finance. Contactez-les depuis « Équipe & messages » si besoin." />
        ) : null}
      </Sheet>
    </>
  );
}

// Finance and admins with a coloured status: green here now, yellow < 1 h, red > 1 h
function TeamDropdown({ team, now, startOpen = false }: { team: TeamMember[] | null; now: number; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const online = (team ?? []).filter((m) => presenceOf(m.last_seen_at, now).tone === 'online').length;

  return (
    <View style={styles.dropdown}>
      <Pressable onPress={() => setOpen((o) => !o)} style={styles.dropdownHead} accessibilityState={{ expanded: open }}>
        <Ionicons name="people-outline" size={16} color={Colors.navy} />
        <Text style={[ui.strong, ui.flex1]}>
          Finance et admins{team ? ` · ${online} disponible${online > 1 ? 's' : ''} sur ${team.length}` : ''}
        </Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={Colors.textMuted} />
      </Pressable>
      {open && (
        <View style={styles.members}>
          {!team && <Text style={ui.muted}>Chargement…</Text>}
          {team?.length === 0 && <Text style={ui.muted}>Aucun utilisateur Finance ou admin.</Text>}
          {team?.map((m) => (
            <MemberRow key={m.id} member={m} now={now} />
          ))}
          <View style={styles.legend}>
            <Legend tone="online" text="Disponible" />
            <Legend tone="recent" text="Moins d’1 h" />
            <Legend tone="away" text="Plus d’1 h" />
          </View>
        </View>
      )}
    </View>
  );
}

function MemberRow({ member: m, now }: { member: TeamMember; now: number }) {
  const p = presenceOf(m.last_seen_at, now);
  const phone = m.phone ? phoneDigits(m.phone) : null;
  return (
    <View style={styles.member}>
      <View style={[styles.dot, { backgroundColor: PRESENCE_COLORS[p.tone] }]} />
      <View style={ui.flex1}>
        <Text style={ui.strong} numberOfLines={1}>
          {m.full_name}
        </Text>
        <Text style={ui.small}>
          {ROLE_LABELS[m.role]} · {p.label}
        </Text>
      </View>
      {phone ? (
        <>
          <Button title="Appeler" small variant="outline" icon="call-outline" onPress={() => Linking.openURL(`tel:+${phone}`)} />
          <Button title="WhatsApp" small variant="ghost" icon="logo-whatsapp" onPress={() => Linking.openURL(`https://wa.me/${phone}`)} />
        </>
      ) : (
        <Text style={ui.small}>Pas de numéro</Text>
      )}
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

// Help window: a driver is stuck waiting for the confirmation of a reservation
function DriverHelpSheet({
  notification: n,
  team,
  now,
  canOpenReservation,
  onClose,
}: {
  notification: (AppNotification & { data: DriverHelpData }) | null;
  team: TeamMember[] | null;
  now: number;
  canOpenReservation: boolean;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [openedFor, setOpenedFor] = useState<string | null>(null);

  if (n && openedFor !== n.id) {
    setOpenedFor(n.id);
    setErr(null);
    setSent(false);
  }
  if (!n) return null;
  const d = n.data;
  const driverPhone = d.driver_phone ? phoneDigits(d.driver_phone) : null;

  async function relaunch() {
    if (!n) return;
    setBusy(true);
    setErr(null);
    const { error } = await supabase.rpc('staff_relaunch_confirmation', { p_reservation_id: n.reservation_id, p_driver_id: d.driver_id });
    setBusy(false);
    if (error) return setErr(errorMessage(error, 'Relance non envoyée.'));
    setSent(true);
  }

  return (
    <Sheet
      visible
      title="Un chauffeur a besoin de votre aide"
      onClose={onClose}
      footer={
        n.reservation_id && canOpenReservation ? (
          <Button
            title="Ouvrir la réservation"
            variant="ghost"
            icon="open-outline"
            onPress={() => {
              onClose();
              router.navigate(`/admin/reservations/${n.reservation_id}` as Href);
            }}
          />
        ) : undefined
      }
    >
      <Notice
        tone="warning"
        text={`${d.driver_name ?? 'Le chauffeur'} attend la confirmation de ${d.reference} pour partir chez le client. Tant que le paiement n’est pas vérifié et la réservation confirmée, il ne peut pas partir.`}
      />
      <View style={styles.details}>
        <Text style={ui.small}>
          {d.kind_label} {d.reference} · {formatDateTime(d.start_at)}
        </Text>
        <Text style={ui.body}>Client : {d.client_name}</Text>
        <Text style={ui.body}>Prise en charge : {d.pickup_address}</Text>
        <Text style={ui.body}>
          Chauffeur : {d.driver_name ?? '—'}
          {d.driver_phone ? ` · ${d.driver_phone}` : ''}
        </Text>
      </View>

      {/* Same button as the driver: ask Finance to confirm */}
      <Button title="Demander la confirmation à Finance" icon="notifications-outline" onPress={relaunch} loading={busy} disabled={sent} />
      {sent && <Notice tone="success" text="Relance envoyée à Finance et aux admins." />}
      <FormError message={err} />

      {driverPhone && (
        <View style={ui.wrap}>
          <Button title="Appeler le chauffeur" variant="outline" icon="call-outline" onPress={() => Linking.openURL(`tel:+${driverPhone}`)} />
          <Button
            title="WhatsApp chauffeur"
            variant="outline"
            icon="logo-whatsapp"
            onPress={() => Linking.openURL(`https://wa.me/${driverPhone}?text=${encodeURIComponent(`Course ${d.reference}`)}`)}
          />
        </View>
      )}

      <Text style={[ui.strong, { marginTop: Spacing.sm }]}>Contacter quelqu’un de Finance ou un admin</Text>
      <TeamDropdown team={team} now={now} startOpen />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  bell: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    top: 2,
    right: 0,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: Radius.pill,
    backgroundColor: Colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontFamily: Fonts.semibold, fontSize: 10, color: Colors.white },
  item: { gap: Spacing.sm, padding: Spacing.sm + 2, borderRadius: Radius.md, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.white },
  itemUnread: { backgroundColor: '#F2F8FD' },
  itemHelp: { borderColor: Colors.danger },
  itemMain: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  itemTitle: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.text },
  time: { fontFamily: Fonts.regular, fontSize: 11, color: Colors.textMuted, marginTop: 2 },
  dropdown: { borderRadius: Radius.md, backgroundColor: '#F6F8FB', overflow: 'hidden' },
  dropdownHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, padding: Spacing.sm + 2 },
  members: { gap: Spacing.sm, paddingHorizontal: Spacing.sm + 2, paddingBottom: Spacing.sm + 2 },
  member: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, flexWrap: 'wrap' },
  dot: { width: 10, height: 10, borderRadius: Radius.pill },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md, paddingTop: 4 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  details: { gap: 4, padding: Spacing.sm + 2, borderRadius: Radius.md, backgroundColor: '#F6F8FB' },
});
