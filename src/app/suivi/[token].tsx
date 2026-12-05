import { useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LiveTracking } from '../../components/live-tracking';
import { LoadError, Loading } from '../../components/load-state';
import { ZokoLogo } from '../../components/zoko-logo';
import { Colors, Fonts, Spacing } from '../../constants/zoko';
import { tripWords, useTracking } from '../../lib/tracking';

// Public tracking page (shared link, no account needed): /suivi/<token>
export default function PublicTrackingScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const { tracking, error, loaded, now } = useTracking(token);
  const words = tracking ? tripWords(tracking) : null;

  return (
    <SafeAreaView style={styles.flex} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={[styles.inner, styles.content]}>
        <View style={styles.header}>
          <ZokoLogo size={22} variant="mark" />
          <Text style={styles.title}>{words?.title ?? 'Suivi de trajet en direct'}</Text>
        </View>
        {!loaded && <Loading label="Chargement du suivi…" />}
        {loaded && error && !tracking && <LoadError message={error} />}
        {loaded && !error && !tracking && <LoadError message="Ce lien de suivi n’existe pas ou n’est plus valable." />}
        {tracking && (
          <>
            <Text style={styles.reference}>
              {words?.noun} {tracking.reference}
            </Text>
            <LiveTracking tracking={tracking} now={now} mapHeight={360} />
            <Text style={styles.note}>
              La position se met à jour toutes les quelques secondes. Ce lien a été partagé par le client pour sa sécurité ; il cesse
              d’afficher la position 1 h après la fin du trajet.
            </Text>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: Colors.background },
  inner: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: Spacing.lg },
  content: { gap: Spacing.md, paddingVertical: Spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  title: { fontFamily: Fonts.bold, fontSize: 18, color: Colors.navy },
  reference: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.textMuted },
  note: { fontFamily: Fonts.regular, fontSize: 12, lineHeight: 18, color: Colors.textMuted },
});
