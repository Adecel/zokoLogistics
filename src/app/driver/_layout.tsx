import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { DriverColors } from '../../components/driver-ui';

// Driver space: its own dark green look, no client tabs
export default function DriverLayout() {
  return (
    <>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: DriverColors.bg } }} />
    </>
  );
}
