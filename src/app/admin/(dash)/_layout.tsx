import { Stack } from 'expo-router';
import { IdleLogout } from '../../../components/admin/idle-logout';
import { AdminShell } from '../../../components/admin/shell';
import { ConfirmProvider } from '../../../components/admin/ui';

// Every dashboard page: sidebar (computer) or menu (phone) around a stack of pages.
// Signed out automatically after 10 minutes without activity (security).
export default function DashboardLayout() {
  return (
    <IdleLogout>
      <ConfirmProvider>
        <AdminShell>
          <Stack screenOptions={{ headerShown: false, animation: 'none' }} />
        </AdminShell>
      </ConfirmProvider>
    </IdleLogout>
  );
}
