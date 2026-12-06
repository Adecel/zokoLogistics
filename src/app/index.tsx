import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Redirect, router } from 'expo-router';
import { useEffect } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ZokoButton } from '../components/zoko-button';
import { ZokoLogo } from '../components/zoko-logo';
import { Colors, Fonts, Spacing } from '../constants/zoko';
import { isStaff } from '../lib/admin/roles';
import { useAuth } from '../lib/auth';
import { useSettings } from '../lib/settings';

// Password reset link that landed on the home page (Supabase falls back to the
// Site URL when the redirect address is not allowed): open reset-password.tsx
const recoveryLink =
  Platform.OS === 'web' && typeof window !== 'undefined' && /(^|[#&])type=recovery(&|$)/.test(window.location.hash);

export default function WelcomeScreen() {
  const { session, profile } = useAuth();
  const { settings } = useSettings();

  useEffect(() => {
    if (recoveryLink) window.location.replace(`/reset-password${window.location.hash}`);
  }, []);
  if (recoveryLink) return null;

  // Already logged in: team members go to the dashboard, drivers to their space, clients to the app
  if (session && !profile) return null; // wait for the role
  if (session && isStaff(profile)) return <Redirect href="/admin" />;
  if (session && profile?.role === 'driver') return <Redirect href="/driver" />;
  if (session) return <Redirect href="/home" />;

  return (
    <LinearGradient colors={['#D6F0FD', '#8FD0F5', '#1D7FC0']} style={styles.flex}>
      <SafeAreaView style={styles.flex}>
        <View style={styles.content}>
          {/* Logo + slogan */}
          <View style={styles.top}>
            <ZokoLogo size={84} centerOnText />
            {/* Slogan: app_settings.welcome_tagline */}
            <Text style={styles.tagline}>{settings?.welcome_tagline ?? ' '}</Text>
          </View>

          <View style={styles.hero}>
            <Ionicons name="car-sport" size={120} color={Colors.white} />
          </View>

          {/* Buttons */}
          <View style={styles.actions}>
            <ZokoButton title="Se connecter" onPress={() => router.push('/login')} />
            <ZokoButton title="Créer un compte" variant="outline" onPress={() => router.push('/register')} />
          </View>
        </View>
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: {
    flex: 1,
    width: '100%',
    maxWidth: 420, // stays nice on big computer screens
    alignSelf: 'center',
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.xl,
    justifyContent: 'space-between',
  },
  top: { alignItems: 'center', marginTop: Spacing.xl, gap: Spacing.md },
  tagline: {
    fontFamily: Fonts.semiboldItalic,
    fontSize: 18,
    lineHeight: 26,
    color: Colors.navy,
    textAlign: 'center',
  },
  hero: { alignItems: 'center' },
  actions: { gap: Spacing.md },
});