import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { AuthScreen } from '../components/auth-screen';
import { ZokoButton } from '../components/zoko-button';
import { ZokoInput } from '../components/zoko-input';
import { Colors, Fonts, Radius, Spacing } from '../constants/zoko';
import { EMAIL_RE } from '../lib/auth';
import { resetPasswordUrl } from '../lib/password';
import { supabase } from '../lib/supabase';

// "Mot de passe oublié ?": sends a link by e-mail; the link opens reset-password.tsx
export default function ForgotPasswordScreen() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function send() {
    const value = email.trim().toLowerCase();
    if (!EMAIL_RE.test(value)) return setError('Adresse e-mail invalide');
    setError(null);
    setSending(true);
    const { error: e } = await supabase.auth.resetPasswordForEmail(value, { redirectTo: resetPasswordUrl() });
    setSending(false);
    if (e) {
      return setError(
        e.code === 'over_email_send_rate_limit' || e.status === 429
          ? 'Trop de demandes. Patientez quelques minutes avant de réessayer.'
          : 'Envoi impossible. Vérifiez votre connexion et réessayez.',
      );
    }
    // Same message whether or not an account exists, so nobody can test addresses
    setSentTo(value);
  }

  return (
    <AuthScreen title="Mot de passe oublié" subtitle="Recevez un lien par e-mail pour choisir un nouveau mot de passe.">
      {sentTo ? (
        <>
          <Text style={styles.success}>
            Si un compte existe pour {sentTo}, un e-mail vient d’être envoyé. Ouvrez le lien qu’il contient pour choisir
            votre nouveau mot de passe. Pensez à regarder dans les courriers indésirables.
          </Text>
          <ZokoButton title="Retour à la connexion" onPress={() => router.replace('/login')} />
          <Pressable onPress={() => setSentTo(null)} hitSlop={8} style={styles.center}>
            <Text style={styles.link}>Renvoyer l’e-mail</Text>
          </Pressable>
        </>
      ) : (
        <>
          <View style={styles.form}>
            <ZokoInput
              label="E-mail du compte"
              icon="mail-outline"
              placeholder="exemple@mail.com"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="emailAddress"
              autoComplete="email"
              value={email}
              onChangeText={setEmail}
              onSubmitEditing={send}
              error={error ?? undefined}
            />
          </View>
          <ZokoButton title="Envoyer le lien" onPress={send} loading={sending} />
          <Pressable onPress={() => router.replace('/login')} hitSlop={8} style={styles.center}>
            <Text style={styles.link}>Retour à la connexion</Text>
          </Pressable>
        </>
      )}
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  form: { gap: Spacing.md },
  center: { alignSelf: 'center' },
  link: { fontFamily: Fonts.semibold, fontSize: 14, color: Colors.primary },
  success: {
    fontFamily: Fonts.medium,
    fontSize: 14,
    color: Colors.text,
    backgroundColor: '#E8F7EE',
    padding: Spacing.md,
    borderRadius: Radius.md,
    textAlign: 'center',
  },
});
