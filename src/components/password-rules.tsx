import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Text, View } from 'react-native';
import { Colors, Fonts } from '../constants/zoko';
import { PASSWORD_RULES } from '../lib/password';

// Live checklist under a new password: each rule turns green when met
export function PasswordRules({ password }: { password: string }) {
  return (
    <View style={styles.list} accessibilityLabel="Règles du mot de passe">
      {PASSWORD_RULES.map((r) => {
        const ok = r.test(password);
        return (
          <View key={r.label} style={styles.row}>
            <Ionicons name={ok ? 'checkmark-circle' : 'ellipse-outline'} size={15} color={ok ? Colors.success : Colors.textMuted} />
            <Text style={[styles.text, ok && styles.ok]}>{r.label}</Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 3 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  text: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.textMuted },
  ok: { color: Colors.success },
});
