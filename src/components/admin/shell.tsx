import Ionicons from '@expo/vector-icons/Ionicons';
import { router, usePathname, type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Colors, Fonts, Radius, Spacing } from '../../constants/zoko';
import { can, isReadOnly, ROLE_LABELS, type Permission } from '../../lib/admin/roles';
import { useAuth } from '../../lib/auth';
import { ZokoLogo } from '../zoko-logo';
import { usePresenceHeartbeat } from '../../lib/admin/presence';
import { useTeamChatUnread } from '../../lib/admin/team-chat';
import { useSupportUnread } from '../../lib/support-chat';
import { NotificationsBell } from './notifications-panel';
import { Avatar, Button, Empty, ReadOnlyProvider, useIsWide, type IconName } from './ui';

type NavItem = { href: string; label: string; icon: IconName; permission: Permission };
type NavGroup = { title: string; items: NavItem[] };

// Menu grouped by theme; each role only sees the pages it is allowed to open
export const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Activité',
    items: [
      { href: '/admin', label: 'Tableau de bord', icon: 'grid-outline', permission: 'dashboard' },
      { href: '/admin/reservations', label: 'Réservations', icon: 'calendar-outline', permission: 'reservations' },
      { href: '/admin/payments', label: 'Paiements', icon: 'wallet-outline', permission: 'payments' },
      { href: '/admin/rides', label: 'Courses', icon: 'navigate-outline', permission: 'rides' },
      { href: '/admin/messages', label: 'Équipe & messages', icon: 'chatbubbles-outline', permission: 'team_chat' },
      { href: '/admin/support', label: 'Service client', icon: 'headset-outline', permission: 'support' },
    ],
  },
  {
    title: 'Flotte',
    items: [
      { href: '/admin/vehicles', label: 'Véhicules', icon: 'car-sport-outline', permission: 'fleet' },
      { href: '/admin/drivers', label: 'Chauffeurs', icon: 'id-card-outline', permission: 'drivers' },
      { href: '/admin/partners', label: 'Partenaires', icon: 'people-circle-outline', permission: 'partners' },
    ],
  },
  {
    title: 'Clients et ventes',
    items: [
      { href: '/admin/clients', label: 'Clients', icon: 'people-outline', permission: 'clients' },
      { href: '/admin/promotions', label: 'Promotions', icon: 'pricetag-outline', permission: 'promotions' },
      { href: '/admin/reports', label: 'Rapports', icon: 'bar-chart-outline', permission: 'reports' },
    ],
  },
  {
    title: 'Administration',
    items: [
      { href: '/admin/team', label: 'Équipe', icon: 'shield-checkmark-outline', permission: 'team' },
      { href: '/admin/settings', label: 'Paramètres', icon: 'settings-outline', permission: 'settings' },
    ],
  },
];

export const NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

function isActive(pathname: string, href: string) {
  return href === '/admin' ? pathname === '/admin' || pathname === '/admin/' : pathname.startsWith(href);
}

export function AdminShell({ children }: { children: ReactNode }) {
  const wide = useIsWide();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const current = NAV.find((n) => isActive(pathname, n.href));
  const { profile } = useAuth();
  // "Last seen" for the team status (green / yellow / red)
  usePresenceHeartbeat(!!profile && profile.role !== 'client' && profile.role !== 'driver');

  if (wide) {
    return (
      <View style={styles.wide}>
        <View style={styles.sidebar}>
          <SidebarContent pathname={pathname} />
        </View>
        <View style={styles.page}>{children}</View>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.page} edges={['top']}>
      <View style={styles.topbar}>
        <Pressable onPress={() => setMenuOpen(true)} hitSlop={10} accessibilityLabel="Ouvrir le menu" style={styles.menuButton}>
          <Ionicons name="menu" size={22} color={Colors.navy} />
        </Pressable>
        <View style={styles.fill}>
          <Text style={styles.topTitle} numberOfLines={1}>
            {current?.label ?? 'Zoko'}
          </Text>
        </View>
        <NotificationsBell />
      </View>
      <View style={styles.page}>{children}</View>
      <Modal visible={menuOpen} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setMenuOpen(false)}>
        <View style={styles.drawerWrap}>
          <View style={styles.drawer}>
            <SidebarContent pathname={pathname} onNavigate={() => setMenuOpen(false)} onClose={() => setMenuOpen(false)} />
          </View>
          <Pressable style={styles.fill} onPress={() => setMenuOpen(false)} accessibilityLabel="Fermer le menu" />
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function SidebarContent({ pathname, onNavigate, onClose }: { pathname: string; onNavigate?: () => void; onClose?: () => void }) {
  const { profile, signOut } = useAuth();
  const groups = NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((n) => can(profile?.role, n.permission)) })).filter(
    (g) => g.items.length > 0,
  );
  // Unread internal messages: badge on « Équipe & messages »
  const { unread: chatUnread } = useTeamChatUnread(can(profile?.role, 'team_chat'));
  // Unread client / driver messages: badge on « Service client » (agents, admins)
  const { messages: supportUnread } = useSupportUnread(can(profile?.role, 'support'));
  const badges: Record<string, number> = { '/admin/messages': chatUnread, '/admin/support': supportUnread };

  return (
    <LinearGradient colors={[Colors.navy, '#103B6B']} style={styles.fill}>
      <SafeAreaView style={styles.fill} edges={onClose ? ['top', 'bottom'] : []}>
        <View style={styles.brand}>
          <View style={styles.fill}>
            <ZokoLogo size={26} color={Colors.white} />
            <View style={styles.brandPill}>
              <Text style={styles.brandPillText}>Espace équipe</Text>
            </View>
          </View>
          {onClose && (
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Fermer le menu" style={styles.closeButton}>
              <Ionicons name="close" size={20} color={Colors.white} />
            </Pressable>
          )}
        </View>

        <ScrollView style={styles.fill} contentContainerStyle={styles.nav} showsVerticalScrollIndicator={false}>
          {groups.map((group) => (
            <View key={group.title} style={styles.group}>
              <Text style={styles.groupTitle}>{group.title}</Text>
              {group.items.map((item) => {
                const active = isActive(pathname, item.href);
                return (
                  <Pressable
                    key={item.href}
                    onPress={() => {
                      onNavigate?.();
                      router.navigate(item.href as Href);
                    }}
                    accessibilityRole="link"
                    accessibilityState={{ selected: active }}
                    style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => [
                      styles.navItem,
                      (hovered || pressed) && !active && styles.navItemHover,
                      active && styles.navItemActive,
                    ]}
                  >
                    {active && <View style={styles.activeBar} />}
                    <View style={[styles.navIcon, active && styles.navIconActive]}>
                      <Ionicons name={item.icon} size={18} color={active ? Colors.white : '#9FB7D3'} />
                    </View>
                    <Text style={[styles.navText, active && styles.navTextActive]} numberOfLines={1}>
                      {item.label}
                    </Text>
                    {(badges[item.href] ?? 0) > 0 && (
                      <View style={styles.navBadge}>
                        <Text style={styles.navBadgeText}>{badges[item.href] > 99 ? '99+' : badges[item.href]}</Text>
                      </View>
                    )}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </ScrollView>

        <View style={styles.userCard}>
          <Avatar name={profile?.full_name ?? '?'} size={38} />
          <View style={styles.fill}>
            <Text style={styles.userName} numberOfLines={1}>
              {profile?.full_name}
            </Text>
            <Text style={styles.userRole}>{profile ? ROLE_LABELS[profile.role] : ''}</Text>
          </View>
          {!onClose && <NotificationsBell color={Colors.white} />}
          <Pressable onPress={signOut} hitSlop={8} accessibilityLabel="Se déconnecter" style={styles.logoutButton}>
            <Ionicons name="log-out-outline" size={20} color="#FFB4B6" />
          </Pressable>
        </View>
      </SafeAreaView>
    </LinearGradient>
  );
}

// Pages where a read-only role (agent) still writes: the internal chat and customer service
const WRITABLE_FOR_READ_ONLY: Permission[] = ['team_chat', 'support'];

// Shown instead of a page when the role does not allow it.
// Agent: the page is shown read-only, with a shortcut to ask the manager.
export function RequirePermission({ permission, children }: { permission: Permission; children: ReactNode }) {
  const { profile } = useAuth();
  const readOnly = isReadOnly(profile?.role) && !WRITABLE_FOR_READ_ONLY.includes(permission);
  if (!can(profile?.role, permission)) {
    return (
      <View style={[styles.page, { justifyContent: 'center' }]}>
        <Empty icon="lock-closed-outline" text="Cette section n’est pas accessible avec votre rôle." />
      </View>
    );
  }
  if (!readOnly) return <>{children}</>;
  return (
    <ReadOnlyProvider value>
      <View style={styles.readOnlyBar}>
        <Ionicons name="eye-outline" size={18} color={Colors.navy} />
        <Text style={styles.readOnlyText}>Lecture seule. Pour toute modification, demandez au gérant.</Text>
        <Button title="Écrire au gérant" small variant="outline" icon="chatbubbles-outline" safe onPress={() => router.navigate('/admin/messages' as Href)} />
      </View>
      <View style={styles.page}>{children}</View>
    </ReadOnlyProvider>
  );
}

const styles = StyleSheet.create({
  // fill: layout only; page: layout + page background (never inside the menu)
  fill: { flex: 1, minWidth: 0 },
  page: { flex: 1, minWidth: 0, backgroundColor: Colors.background },
  wide: { flex: 1, flexDirection: 'row' },
  sidebar: { width: 264, backgroundColor: Colors.navy },

  brand: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, paddingHorizontal: Spacing.lg, paddingTop: Spacing.lg, paddingBottom: Spacing.md },
  brandPill: {
    alignSelf: 'flex-start',
    marginTop: Spacing.sm,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: Radius.pill,
    backgroundColor: 'rgba(91, 192, 255, 0.16)',
  },
  brandPillText: { fontFamily: Fonts.semibold, fontSize: 11, color: '#8FD3FF', letterSpacing: 0.3 },
  closeButton: {
    width: 36,
    height: 36,
    borderRadius: Radius.pill,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },

  nav: { paddingHorizontal: Spacing.sm + 4, paddingBottom: Spacing.md, gap: Spacing.md },
  group: { gap: 2 },
  groupTitle: {
    fontFamily: Fonts.semibold,
    fontSize: 11,
    color: '#6F8AAB',
    textTransform: 'uppercase',
    letterSpacing: 1,
    paddingHorizontal: Spacing.sm + 4,
    marginBottom: 4,
  },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm + 4,
    paddingVertical: 7,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.md,
    overflow: 'hidden',
  },
  navItemHover: { backgroundColor: 'rgba(255,255,255,0.06)' },
  navItemActive: { backgroundColor: 'rgba(255,255,255,0.12)' },
  activeBar: { position: 'absolute', left: 0, top: 8, bottom: 8, width: 3, borderRadius: 2, backgroundColor: '#5BC0FF' },
  navIcon: { width: 32, height: 32, borderRadius: Radius.sm + 2, alignItems: 'center', justifyContent: 'center' },
  navIconActive: { backgroundColor: Colors.primary },
  navText: { flex: 1, fontFamily: Fonts.medium, fontSize: 14, color: '#D3DEEB' },
  navBadge: { minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: Radius.pill, backgroundColor: Colors.danger, alignItems: 'center', justifyContent: 'center' },
  navBadgeText: { fontFamily: Fonts.semibold, fontSize: 11, color: Colors.white },
  navTextActive: { fontFamily: Fonts.semibold, color: Colors.white },

  userCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm + 2,
    margin: Spacing.sm + 4,
    padding: Spacing.sm + 4,
    borderRadius: Radius.lg,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  userName: { fontFamily: Fonts.semibold, fontSize: 14, color: Colors.white },
  userRole: { fontFamily: Fonts.regular, fontSize: 12, color: '#9FB7D3' },
  logoutButton: {
    width: 36,
    height: 36,
    borderRadius: Radius.pill,
    backgroundColor: 'rgba(229, 72, 77, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },

  readOnlyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    backgroundColor: '#FFF7E0',
    borderBottomWidth: 1,
    borderBottomColor: '#F5DFA0',
  },
  readOnlyText: { flex: 1, minWidth: 180, fontFamily: Fonts.medium, fontSize: 13, color: Colors.navy },

  topbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm + 4,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    backgroundColor: Colors.white,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  menuButton: {
    width: 38,
    height: 38,
    borderRadius: Radius.md,
    backgroundColor: Colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitle: { fontFamily: Fonts.semibold, fontSize: 17, color: Colors.navy },
  drawerWrap: { flex: 1, flexDirection: 'row', backgroundColor: 'rgba(6, 20, 38, 0.55)' },
  drawer: {
    width: 296,
    maxWidth: '86%',
    borderTopRightRadius: Radius.xl,
    borderBottomRightRadius: Radius.xl,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 20,
    shadowOffset: { width: 6, height: 0 },
    elevation: 12,
  },
});
