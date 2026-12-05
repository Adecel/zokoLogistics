import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps, ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Fonts, Radius, Spacing } from '../constants/zoko';

// Driver space look: mostly dark green, bright green for actions
export const DriverColors = {
  bg: '#0B3D2E',
  card: '#114A38',
  cardBorder: '#1D6049',
  text: '#FFFFFF',
  muted: '#A9C9BA',
  accent: '#34D399',
  onAccent: '#04281C',
  accentBg: 'rgba(52, 211, 153, 0.15)',
  warning: '#FBBF24',
  warningBg: 'rgba(251, 191, 36, 0.15)',
  danger: '#F87171',
  dangerBg: 'rgba(248, 113, 113, 0.15)',
  info: '#7DD3FC',
  infoBg: 'rgba(125, 211, 252, 0.15)',
};

type IconName = ComponentProps<typeof Ionicons>['name'];
type Tone = 'accent' | 'warning' | 'danger' | 'info' | 'muted';

const TONES: Record<Tone, { fg: string; bg: string }> = {
  accent: { fg: DriverColors.accent, bg: DriverColors.accentBg },
  warning: { fg: DriverColors.warning, bg: DriverColors.warningBg },
  danger: { fg: DriverColors.danger, bg: DriverColors.dangerBg },
  info: { fg: DriverColors.info, bg: DriverColors.infoBg },
  muted: { fg: DriverColors.muted, bg: 'rgba(255, 255, 255, 0.08)' },
};

export function DriverButton({
  title,
  onPress,
  variant = 'primary',
  icon,
  loading,
  disabled,
}: {
  title: string;
  onPress?: () => void;
  variant?: 'primary' | 'outline' | 'ghost';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
}) {
  const color = variant === 'primary' ? DriverColors.onAccent : DriverColors.accent;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      style={({ pressed }) => [
        styles.button,
        variant === 'primary' && styles.primary,
        variant === 'outline' && styles.outline,
        variant === 'ghost' && styles.ghost,
        pressed && { opacity: 0.85 },
        disabled && { opacity: 0.45 },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={color} />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={18} color={color} /> : null}
          <Text style={[styles.buttonText, { color }]}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

export function DriverBadge({ label, tone = 'muted' }: { label: string; tone?: Tone }) {
  const t = TONES[tone];
  return <Text style={[styles.badge, { color: t.fg, backgroundColor: t.bg }]}>{label}</Text>;
}

export function DriverCard({ children, highlight }: { children: ReactNode; highlight?: boolean }) {
  return <View style={[styles.card, highlight && styles.cardHighlight]}>{children}</View>;
}

// Coloured message box (payment waiting, error…)
export function DriverNotice({ icon, text, tone = 'info', title }: { icon: IconName; text: string; tone?: Tone; title?: string }) {
  const t = TONES[tone];
  return (
    <View style={[styles.notice, { backgroundColor: t.bg }]}>
      <Ionicons name={icon} size={18} color={t.fg} />
      <View style={styles.flex1}>
        {title ? <Text style={[styles.noticeTitle, { color: t.fg }]}>{title}</Text> : null}
        <Text style={styles.noticeText}>{text}</Text>
      </View>
    </View>
  );
}

export const driverText = StyleSheet.create({
  title: { fontFamily: Fonts.semibold, fontSize: 16, color: DriverColors.text },
  body: { fontFamily: Fonts.regular, fontSize: 14, color: DriverColors.text },
  muted: { fontFamily: Fonts.regular, fontSize: 13, lineHeight: 19, color: DriverColors.muted },
  small: { fontFamily: Fonts.regular, fontSize: 12, color: DriverColors.muted },
  strong: { fontFamily: Fonts.medium, fontSize: 14, color: DriverColors.text },
  error: { fontFamily: Fonts.medium, fontSize: 13, color: DriverColors.danger },
});

const styles = StyleSheet.create({
  flex1: { flex: 1, gap: 2 },
  button: {
    minHeight: 52,
    width: '100%',
    flexDirection: 'row',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: { backgroundColor: DriverColors.accent },
  outline: { borderWidth: 1.5, borderColor: DriverColors.accent },
  ghost: { minHeight: 40 },
  buttonText: { fontFamily: Fonts.semibold, fontSize: 15 },
  badge: { fontFamily: Fonts.semibold, fontSize: 11, paddingHorizontal: 8, paddingVertical: 3, borderRadius: Radius.pill, overflow: 'hidden' },
  card: {
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: DriverColors.card,
    borderWidth: 1,
    borderColor: DriverColors.cardBorder,
  },
  cardHighlight: { borderColor: DriverColors.accent, borderWidth: 1.5 },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, padding: Spacing.md, borderRadius: Radius.md },
  noticeTitle: { fontFamily: Fonts.semibold, fontSize: 14 },
  noticeText: { fontFamily: Fonts.regular, fontSize: 13, lineHeight: 19, color: DriverColors.text },
});
