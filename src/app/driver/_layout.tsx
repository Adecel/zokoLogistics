import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { DriverColors } from '../../components/driver-ui';
import { NotificationsProvider } from '../../lib/notifications';

// Driver space: its own dark green look, no client tabs.
// Notifications (Zoko's answers, trips) kept up to date live.
export default function DriverLayout() {
  return (
    <NotificationsProvider>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: DriverColors.bg } }} />
    </NotificationsProvider>
  );
}
