import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import { AuthScreen } from '../components/auth-screen';
import { PasswordRules } from '../components/password-rules';
import { ZokoButton } from '../components/zoko-button';
import { ZokoInput } from '../components/zoko-input';
import { Colors, Fonts, Radius, Spacing } from '../constants/zoko';
import { passwordError } from '../lib/password';
import { supabase } from '../lib/supabase';

type Errors = { next?: string; confirm?: string; form?: string };

// Session tokens from the e-mail link (#access_token=…&refresh_token=…&type=recovery),
// then removed from the address bar. Null when missing or when the link failed.
function readRecoveryLink() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  window.history.replaceState(null, '', window.location.pathname);
  const access_token = params.get('access_token');
  const refresh_token = params.get('refresh_token');
  if (!access_token || !refresh_token || params.get('error')) return null;
  return { access_token, refresh_token };
}

// Opened from the "reset your password" e-mail (Mot de passe oublié, or sent from Tableau de bord > Équipe).
// The link carries a one-time session in the URL hash: we open it, then the
// person chooses a new password.
export default function ResetPasswordScreen() {
  const [status, setStatus] = useState<'checking' | 'ready' | 'invalid' | 'done'>('checking');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const tokens = readRecoveryLink();
    const opened = tokens ? supabase.auth.setSession(tokens).then(({ error }) => !error) : Promise.resolve(false);
    opened.then((ok) => setStatus(ok ? 'ready' : 'invalid'));
  }, []);

  async function save() {
    const e: Errors = {};
    const weak = passwordError(next);
    if (weak) e.next = weak;
    if (confirm !== next) e.confirm = 'Les mots de passe ne correspondent pas';
    setErrors(e);
    if (Object.keys(e).length > 0) return;

    setSaving(true);
    const { error } = await supabase.auth.updateUser({ password: next });
    setSaving(false);
    if (error) {
      setErrors({
        form:
          error.code === 'same_password'
            ? 'Choisissez un mot de passe différent de l’ancien.'
            : error.code === 'weak_password'
              ? 'Mot de passe trop faible : choisissez-en un plus long ou plus varié.'
              : 'Changement impossible. Demandez un nouveau lien.',
      });
      return;
    }
    setStatus('done');
  }

  return (
    <AuthScreen title="Nouveau mot de passe" subtitle="Choisissez le mot de passe de votre compte Zoko.">
      {status === 'checking' && <ActivityIndicator color={Colors.primary} />}

      {status === 'invalid' && (
        <>
          <Text style={styles.error}>
            Ce lien n’est plus valable (déjà utilisé ou expiré). Demandez-en un nouveau.
          </Text>
          <ZokoButton title="Recevoir un nouveau lien" onPress={() => router.replace('/forgot-password')} />
        </>
      )}

      {status === 'ready' && (
        <>
          <View style={styles.form}>
            <ZokoInput
              label="Nouveau mot de passe"
              icon="lock-closed-outline"
              password
              textContentType="newPassword"
              value={next}
              onChangeText={setNext}
              error={errors.next}
            />
            <PasswordRules password={next} />
            <ZokoInput
              label="Confirmer le mot de passe"
              icon="lock-closed-outline"
              password
              textContentType="newPassword"
              value={confirm}
              onChangeText={setConfirm}
              onSubmitEditing={save}
              error={errors.confirm}
            />
          </View>
          {errors.form ? <Text style={styles.error}>{errors.form}</Text> : null}
          <ZokoButton title="Enregistrer" onPress={save} loading={saving} />
        </>
      )}

      {status === 'done' && (
        <>
          <Text style={styles.success}>Mot de passe enregistré. Vous êtes connecté.</Text>
          <ZokoButton title="Continuer" onPress={() => router.replace('/')} />
        </>
      )}
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  form: { gap: Spacing.md },
  error: {
    fontFamily: Fonts.medium,
    fontSize: 13,
    color: Colors.danger,
    backgroundColor: '#FDECEC',
    padding: Spacing.md,
    borderRadius: Radius.md,
    textAlign: 'center',
  },
  success: {
    fontFamily: Fonts.medium,
    fontSize: 14,
    color: Colors.success,
    padding: Spacing.md,
    borderRadius: Radius.md,
    textAlign: 'center',
  },
});
