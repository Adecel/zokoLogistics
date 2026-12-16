import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DriverButton, DriverColors, driverText } from '../../components/driver-ui';
import { SupportThread } from '../../components/support-thread';
import { Fonts, Radius, Spacing } from '../../constants/zoko';
import { fetchMyConversation } from '../../lib/support-chat';

// Driver ↔ Zoko customer service (answered by the agents)
export default function DriverChatScreen() {
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const open = useCallback(async () => {
    try {
      setConversationId((await fetchMyConversation()).id);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    Promise.resolve().then(open);
  }, [open]);

  return (
    <SafeAreaView style={styles.flex} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[styles.inner, styles.header]}>
          <Pressable
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/driver'))}
            hitSlop={10}
            style={styles.back}
            accessibilityLabel="Retour"
          >
            <Ionicons name="chevron-back" size={22} color={DriverColors.text} />
          </Pressable>
          <View style={styles.flex1}>
            <Text style={styles.title}>Discuter avec Zoko</Text>
            <Text style={driverText.muted}>Un souci, une réclamation ? Un agent vous répond ici.</Text>
          </View>
        </View>
        {conversationId ? (
          <View style={styles.thread}>
            <SupportThread
              conversationId={conversationId}
              viewer="customer"
              theme="dark"
              emptyText="Aucun message pour le moment. Décrivez votre problème, un agent Zoko vous répond au plus vite."
            />
          </View>
        ) : error ? (
          <View style={[styles.inner, styles.center]}>
            <Text style={driverText.error}>{error}</Text>
            <DriverButton title="Réessayer" variant="outline" onPress={open} />
          </View>
        ) : (
          <ActivityIndicator color={DriverColors.accent} style={{ marginTop: Spacing.xl }} />
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: DriverColors.bg },
  flex1: { flex: 1 },
  inner: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: Spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.md },
  back: { width: 40, height: 40, borderRadius: Radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: DriverColors.card },
  title: { fontFamily: Fonts.bold, fontSize: 20, color: DriverColors.text },
  thread: { flex: 1, width: '100%', maxWidth: 640, alignSelf: 'center' },
  center: { alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.xl },
});
