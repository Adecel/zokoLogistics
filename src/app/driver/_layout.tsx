import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { DriverPositionPrompt } from '../../components/driver-position';
import { DriverColors } from '../../components/driver-ui';
import { DriverPositionProvider } from '../../lib/driver-position';
import { NotificationsProvider } from '../../lib/notifications';

// Driver space: its own dark green look, no client tabs.
// Notifications (Zoko's answers, trips) kept up to date live.
// The driver's position (GPS, or landmark asked every N minutes) is sent from here.
export default function DriverLayout() {
  return (
    <NotificationsProvider>
      <DriverPositionProvider>
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: DriverColors.bg } }} />
        <DriverPositionPrompt />
      </DriverPositionProvider>
    </NotificationsProvider>
  );
}
