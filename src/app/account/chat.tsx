import { useCallback, useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { accountStyles as s } from '../../components/account-styles';
import { LoadError, Loading } from '../../components/load-state';
import { ScreenHeader } from '../../components/screen-header';
import { SupportThread } from '../../components/support-thread';
import { Colors, Fonts, Spacing } from '../../constants/zoko';
import { fetchMyConversation } from '../../lib/support-chat';

// Client ↔ Zoko customer service (answered by the agents)
export default function ClientChatScreen() {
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
    <SafeAreaView style={s.flex} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={s.inner}>
          <ScreenHeader title="Discuter avec Zoko" fallback="/account/support" />
          <Text style={styles.hint}>Une question, un problème, une réclamation ? Écrivez-nous, un agent Zoko vous répond ici.</Text>
        </View>
        {conversationId ? (
          <View style={styles.thread}>
            <SupportThread
              conversationId={conversationId}
              viewer="customer"
              emptyText="Aucun message pour le moment. Décrivez votre demande, nous vous répondons au plus vite."
            />
          </View>
        ) : error ? (
          <LoadError message={error} onRetry={open} />
        ) : (
          <Loading />
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  hint: { fontFamily: Fonts.regular, fontSize: 13, lineHeight: 19, color: Colors.textMuted, paddingBottom: Spacing.sm },
  thread: { flex: 1, width: '100%', maxWidth: 640, alignSelf: 'center' },
});
