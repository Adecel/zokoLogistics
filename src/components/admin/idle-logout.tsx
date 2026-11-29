import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform, StyleSheet, Text, View } from 'react-native';
import { Colors, Fonts, Radius, Spacing } from '../../constants/zoko';
import { useAuth } from '../../lib/auth';
import { sessionStorage } from '../../lib/session-storage';
import { Button } from './ui';

// Dashboard security: sign out after 10 minutes without any activity.
// The time of the last activity is kept on the device, so it also works
// when the tab / app was closed, and activity in one tab keeps the others alive.
export const ADMIN_IDLE_MINUTES = 10;
const IDLE_MS = ADMIN_IDLE_MINUTES * 60_000;
const WARNING_MS = 60_000; // warning shown during the last minute
const CHECK_MS = 5_000;
const SAVE_EVERY_MS = 10_000; // avoid writing to storage on every mouse move

const LAST_ACTIVITY_KEY = 'zoko.admin.lastActivity';
const IDLE_FLAG_KEY = 'zoko.admin.idleLogout';

function readLastActivity() {
  const value = Number(sessionStorage?.getItem(LAST_ACTIVITY_KEY));
  return Number.isFinite(value) && value > 0 ? value : null;
}

// Login page: explain an automatic sign-out (cleared once the user signs in again)
export function wasIdleLoggedOut() {
  return sessionStorage?.getItem(IDLE_FLAG_KEY) === '1';
}

export function clearIdleLogoutNotice() {
  sessionStorage?.removeItem(IDLE_FLAG_KEY);
}

const WEB_EVENTS = ['mousedown', 'mousemove', 'keydown', 'wheel', 'scroll', 'touchstart'] as const;

export function IdleLogout({ children }: { children: ReactNode }) {
  const { signOut } = useAuth();
  const last = useRef(0); // set when the dashboard opens (effect below)
  const savedAt = useRef(0);
  const signingOut = useRef(false);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  const markActive = useCallback(() => {
    const now = Date.now();
    last.current = now;
    if (now - savedAt.current > SAVE_EVERY_MS) {
      savedAt.current = now;
      sessionStorage?.setItem(LAST_ACTIVITY_KEY, String(now));
    }
  }, []);

  const check = useCallback(() => {
    if (signingOut.current) return;
    // Most recent activity on this device (this tab or another one)
    const latest = Math.max(last.current, readLastActivity() ?? 0);
    const idle = Date.now() - latest;
    if (idle >= IDLE_MS) {
      signingOut.current = true;
      sessionStorage?.removeItem(LAST_ACTIVITY_KEY);
      sessionStorage?.setItem(IDLE_FLAG_KEY, '1');
      signOut();
      return;
    }
    setSecondsLeft(idle >= IDLE_MS - WARNING_MS ? Math.ceil((IDLE_MS - idle) / 1000) : null);
  }, [signOut]);

  useEffect(() => {
    // Coming back after a long absence (tab or app closed): sign out right away
    const stored = readLastActivity();
    if (stored !== null && Date.now() - stored >= IDLE_MS) {
      last.current = stored;
      check();
      return;
    }
    savedAt.current = 0;
    markActive();

    const timer = setInterval(check, CHECK_MS);
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });

    let removeWeb: (() => void) | undefined;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const onVisible = () => document.visibilityState === 'visible' && check();
      WEB_EVENTS.forEach((e) => window.addEventListener(e, markActive, { passive: true, capture: true }));
      document.addEventListener('visibilitychange', onVisible);
      removeWeb = () => {
        WEB_EVENTS.forEach((e) => window.removeEventListener(e, markActive, { capture: true }));
        document.removeEventListener('visibilitychange', onVisible);
      };
    }

    return () => {
      clearInterval(timer);
      appState.remove();
      removeWeb?.();
    };
  }, [check, markActive]);

  function stay() {
    savedAt.current = 0;
    markActive();
    setSecondsLeft(null);
  }

  return (
    // Phone / tablet: every touch counts as activity (without stealing it from the screen)
    <View
      style={styles.flex}
      onStartShouldSetResponderCapture={() => {
        markActive();
        return false;
      }}
    >
      {children}
      {secondsLeft !== null && (
        <View style={styles.overlay} pointerEvents="box-none">
          <View style={styles.banner} accessibilityRole="alert">
            <Ionicons name="time-outline" size={22} color={Colors.warning} />
            <View style={styles.flex}>
              <Text style={styles.title}>Toujours là ?</Text>
              <Text style={styles.text}>
                Par sécurité, vous serez déconnecté dans {secondsLeft} s faute d’activité.
              </Text>
            </View>
            <Button title="Rester connecté" small onPress={stay} />
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  overlay: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center', padding: Spacing.md },
  banner: {
    width: '100%',
    maxWidth: 560,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm + 4,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.warning,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  title: { fontFamily: Fonts.semibold, fontSize: 15, color: Colors.navy },
  text: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.textMuted },
});
