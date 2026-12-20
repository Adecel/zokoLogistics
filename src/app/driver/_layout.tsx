import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { DriverPositionPrompt } from '../../components/driver-position';
import { RideOfferModal } from '../../components/ride-offer-modal';
import { DriverColors } from '../../components/driver-ui';
import { DriverPositionProvider } from '../../lib/driver-position';
import { NotificationsProvider } from '../../lib/notifications';
import { RideOffersProvider } from '../../lib/ride-offers';

// Driver space: its own dark green look, no client tabs.
// Notifications (Zoko's answers, trips) kept up to date live.
// The driver's position (GPS, or landmark asked every N minutes) is sent from here,
// and immediate rides offered to this driver pop up here (Uber style).
export default function DriverLayout() {
  return (
    <NotificationsProvider>
      <RideOffersProvider>
        <DriverPositionProvider>
          <StatusBar style="light" />
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: DriverColors.bg } }} />
          <DriverPositionPrompt />
          <RideOfferModal />
        </DriverPositionProvider>
      </RideOffersProvider>
    </NotificationsProvider>
  );
}
