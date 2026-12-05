import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Text, View } from 'react-native';
import { Colors, Fonts, Radius, Spacing } from '../constants/zoko';
import type { Settings } from '../lib/settings';

// Night alert (Paramètres > Nuit): the service stays open, but finding a driver
// (or an agent to hand over the car) can take longer at this hour.
export function NightNotice({
  settings,
  withDriver = true,
}: {
  settings: Pick<Settings, 'night_hours' | 'night_notice'>;
  withDriver?: boolean;
}) {
  const text = withDriver
    ? settings.night_notice
    : 'Il est tard : moins d’agents sont disponibles à cette heure pour vous remettre le véhicule. La confirmation peut prendre un peu plus de temps ; nous vous prévenons dès que c’est confirmé.';
  return (
    <View style={styles.box} accessibilityRole="alert">
      <Ionicons name="moon" size={18} color={Colors.warning} />
      <View style={styles.flex1}>
        <Text style={styles.title}>
          Service de nuit ({settings.night_hours.start} – {settings.night_hours.end})
        </Text>
        <Text style={styles.text}>{text}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: Colors.warningBg,
    borderWidth: 1,
    borderColor: Colors.warning,
  },
  flex1: { flex: 1, gap: 2 },
  title: { fontFamily: Fonts.semibold, fontSize: 14, color: Colors.text },
  text: { fontFamily: Fonts.regular, fontSize: 13, lineHeight: 19, color: Colors.text },
});
