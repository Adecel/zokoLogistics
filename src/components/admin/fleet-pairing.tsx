import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { fetchPairingIssues, setVehicleInactive } from '../../lib/admin/fleet';
import { useLoad } from '../../lib/admin/use-load';
import { LoadError, Loading } from '../load-state';
import { Badge, Button, Card, FormError, ListRow, Notice, useConfirm, ui } from './ui';

// « À signaler »: Zoko drivers without a vehicle (they get no ride) and active
// vehicles without a driver (never offered). Manager: assign, or make inactive.
export function PairingIssuesCard({ hideWhenEmpty }: { hideWhenEmpty?: boolean }) {
  const { data, error, loading, reload } = useLoad(fetchPairingIssues, []);
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const drivers = (data ?? []).filter((i) => i.kind === 'driver_without_vehicle');
  const vehicles = (data ?? []).filter((i) => i.kind === 'vehicle_without_driver');
  if (hideWhenEmpty && data && drivers.length === 0 && vehicles.length === 0) return null;

  async function makeInactive(id: string, label: string) {
    const ok = await confirm({
      title: 'Rendre ce véhicule inactif ?',
      message: `${label} passe « Hors service » : il n’est plus proposé aux clients. Vous pourrez le remettre « Disponible » depuis sa fiche.`,
      confirmLabel: 'Rendre inactif',
      danger: true,
    });
    if (ok === null) return;
    setBusy(id);
    setErr(null);
    try {
      await setVehicleInactive(id);
      reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card title="À signaler · chauffeurs et véhicules">
      <Text style={ui.muted}>Un chauffeur conduit un seul véhicule. Le gérant attribue le véhicule depuis la fiche du chauffeur.</Text>
      {loading && !data && <Loading />}
      {error && <LoadError message={error} onRetry={reload} />}
      {data && drivers.length === 0 && vehicles.length === 0 && (
        <Notice tone="success" text="Chaque chauffeur a son véhicule et chaque véhicule actif a son chauffeur." />
      )}

      {drivers.length > 0 && (
        <>
          <Text style={ui.strong}>Chauffeurs sans véhicule ({drivers.length}) : ils ne reçoivent aucune course</Text>
          {drivers.map((d) => (
            <ListRow key={d.id} onPress={() => router.push(`/admin/drivers/${d.id}`)}>
              <View style={ui.flex1}>
                <Text style={ui.strong}>{d.label}</Text>
                {d.detail ? <Text style={ui.small}>{d.detail}</Text> : null}
              </View>
              <Badge label="Sans véhicule" tone="warning" />
              <Button title="Attribuer" small variant="outline" icon="car-outline" onPress={() => router.push(`/admin/drivers/${d.id}`)} />
            </ListRow>
          ))}
        </>
      )}

      {vehicles.length > 0 && (
        <>
          <Text style={ui.strong}>Véhicules sans chauffeur ({vehicles.length}) : jamais proposés</Text>
          {vehicles.map((v) => (
            <ListRow key={v.id} onPress={() => v.model_id && router.push(`/admin/vehicles/${v.model_id}?vehicle=${v.id}`)}>
              <View style={ui.flex1}>
                <Text style={ui.strong}>{v.label}</Text>
                {v.detail ? <Text style={ui.small}>{v.detail}</Text> : null}
              </View>
              <Badge label="Sans chauffeur" tone="warning" />
              <Button
                title="Rendre inactif"
                small
                variant="ghost"
                icon="pause-circle-outline"
                loading={busy === v.id}
                onPress={() => makeInactive(v.id, v.label)}
              />
            </ListRow>
          ))}
        </>
      )}
      <FormError message={err} />
    </Card>
  );
}
