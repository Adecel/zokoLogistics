import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { RequirePermission } from '../../../../components/admin/shell';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Empty,
  FieldRow,
  FormError,
  Grid,
  ListRow,
  Notice,
  Page,
  TextField,
  Toggle,
  ui,
  useConfirm,
} from '../../../../components/admin/ui';
import { LoadError, Loading } from '../../../../components/load-state';
import { assignVehicle, unassignVehicle } from '../../../../lib/admin/fleet';
import { formatDateTime, RESERVATION_STATUS, VEHICLE_STATUS, type ReservationStatus, type VehicleStatus } from '../../../../lib/admin/labels';
import { can } from '../../../../lib/admin/roles';
import { pickImage, uploadPublicImage } from '../../../../lib/admin/upload';
import { errorMessage, unwrap, useLoad } from '../../../../lib/admin/use-load';
import { useAuth } from '../../../../lib/auth';
import { supabase } from '../../../../lib/supabase';
import { passwordError } from '../../../../lib/password';
import { licenseState, type DriverRow } from '../../../../lib/admin/drivers';

type Ride = { id: string; reference: string; status: ReservationStatus; start_at: string; duration_hours: number; model_name: string; client_name: string };

// yyyy-mm-dd typed by hand (no native date picker on the web)
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export default function DriverScreen() {
  return (
    <RequirePermission permission="drivers">
      <DriverEditor />
    </RequirePermission>
  );
}

function DriverEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';

  const { data, error, loading, reload } = useLoad(async () => {
    if (isNew) return null;
    const [driver, rides] = await Promise.all([
      supabase
        .from('drivers')
        .select('profile_id, license_number, license_expires_on, is_available, notes, partner_id, profile:profiles!drivers_profile_id_fkey(full_name, phone, email, avatar_url, is_active)')
        .eq('profile_id', id)
        .maybeSingle()
        .then(unwrap),
      supabase
        .from('reservation_details')
        .select('id, reference, status, start_at, duration_hours, model_name, client_name')
        .eq('driver_id', id)
        .order('start_at', { ascending: false })
        .limit(30)
        .then(unwrap),
    ]);
    return { driver: driver as unknown as DriverRow | null, rides: rides as Ride[] };
  }, [id]);

  if (!isNew && loading) return <Loading />;
  if (error) return <LoadError message={error} onRetry={reload} />;
  if (!isNew && !data?.driver) return <LoadError message="Chauffeur introuvable." />;

  const driver = data?.driver ?? null;
  const upcoming = (data?.rides ?? []).filter((r) => ['pending', 'confirmed', 'in_progress'].includes(r.status));
  const past = (data?.rides ?? []).filter((r) => !upcoming.includes(r));

  return (
    <Page
      title={driver?.profile?.full_name ?? 'Nouveau chauffeur'}
      subtitle={driver ? 'Fiche chauffeur' : 'Le chauffeur sera proposé aux clients dès qu’il est disponible'}
      actions={<Button safe title="Retour" variant="ghost" icon="arrow-back" onPress={() => router.replace('/admin/drivers')} />}
    >
      <DriverForm key={driver?.profile_id ?? 'new'} driver={driver} onSaved={(newId) => (isNew ? router.replace(`/admin/drivers/${newId}`) : reload())} />
      {driver && <AppAccess key={`access-${driver.profile_id}`} driver={driver} onSaved={reload} />}
      {driver && !driver.partner_id && <DriverVehicles driverId={driver.profile_id} driverName={driver.profile?.full_name ?? 'Ce chauffeur'} />}
      {driver && (
        <Grid min={340}>
          <Card title={`Locations à venir (${upcoming.length})`}>
            {upcoming.length === 0 && <Empty icon="calendar-outline" text="Aucune location prévue." />}
            {upcoming.map((r) => (
              <RideRow key={r.id} ride={r} />
            ))}
          </Card>
          <Card title="Dernières locations">
            {past.length === 0 && <Text style={ui.muted}>Aucune.</Text>}
            {past.map((r) => (
              <RideRow key={r.id} ride={r} />
            ))}
          </Card>
        </Grid>
      )}
    </Page>
  );
}

// Give the driver a login for the app (driver space: trips, GPS sharing)
function AppAccess({ driver, onSaved }: { driver: DriverRow; onSaved: () => void }) {
  const current = driver.profile?.email ?? '';
  const [email, setEmail] = useState(current.endsWith('.invalid') ? '' : current);
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const hasLogin = !!current && !current.endsWith('.invalid');

  async function save() {
    const weak = passwordError(password);
    if (weak) return setErr(weak);
    setSaving(true);
    setErr(null);
    setDone(false);
    const { error } = await supabase.rpc('admin_set_driver_login', { p_driver_id: driver.profile_id, p_email: email, p_password: password });
    setSaving(false);
    if (error) return setErr(errorMessage(error, 'Accès non enregistré.'));
    setPassword('');
    setDone(true);
    onSaved();
  }

  return (
    <Card title="Accès à l’application">
      <Text style={ui.muted}>
        Le chauffeur se connecte à l’app Zoko avec cet e-mail et ce mot de passe. Il y voit ses courses, les démarre et partage sa position
        pendant le trajet (suivi en direct pour le client).
      </Text>
      {hasLogin && <Badge label={`Accès ouvert : ${current}`} tone="success" />}
      <FieldRow>
        <TextField label="E-mail de connexion" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" placeholder="prenom@exemple.com" />
        <TextField label={hasLogin ? 'Nouveau mot de passe' : 'Mot de passe'} value={password} onChangeText={setPassword} secure placeholder="8 car., chiffre, caractère spécial" />
      </FieldRow>
      <FormError message={err} />
      {done && <Notice tone="success" text="Accès enregistré. Communiquez l’e-mail et le mot de passe au chauffeur." />}
      <View style={ui.row}>
        <Button title={hasLogin ? 'Changer l’accès' : 'Ouvrir l’accès'} icon="key-outline" onPress={save} loading={saving} disabled={!email.trim() || password.length < 8} />
      </View>
    </Card>
  );
}

type FleetVehicle = {
  id: string;
  model_id: string;
  plate_number: string;
  color: string | null;
  city: string;
  status: VehicleStatus;
  owner_id: string | null;
  model: { brand: string; name: string } | null;
  driver: { driver_id: string; name: string | null }[];
};

type FleetVehicleRow = Omit<FleetVehicle, 'driver'> & {
  // array, or one object when the API sees the 1:1 link
  driver: DriverLink[] | DriverLink | null;
};
type DriverLink = { driver_id: string; d: { profile: { full_name: string } | null } | null };
const asList = <T,>(x: T[] | T | null | undefined): T[] => (Array.isArray(x) ? x : x ? [x] : []);

const vehicleName = (v: FleetVehicle) => `${v.model ? `${v.model.brand} ${v.model.name} · ` : ''}${v.plate_number}`;

// 1 chauffeur = 1 véhicule: the manager assigns this driver's vehicle.
// Choosing a vehicle already driven by someone else leaves that driver without one.
function DriverVehicles({ driverId, driverName }: { driverId: string; driverName: string }) {
  const confirm = useConfirm();
  const { data, error, loading, reload } = useLoad(async () => {
    const vehicles = await supabase
      .from('vehicles')
      .select(
        'id, model_id, plate_number, color, city, status, owner_id, model:vehicle_models(brand, name), driver:driver_vehicles(driver_id, d:drivers(profile:profiles!drivers_profile_id_fkey(full_name)))',
      )
      .neq('drive_mode', 'owner') // partner drives it himself
      .order('plate_number')
      .then(unwrap);
    return (vehicles as unknown as FleetVehicleRow[]).map((v) => ({
      ...v,
      driver: asList(v.driver).map((x) => ({ driver_id: x.driver_id, name: x.d?.profile?.full_name ?? null })),
    })) as FleetVehicle[];
  }, [driverId]);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const vehicles = data ?? [];
  const mine = vehicles.find((v) => v.driver.some((d) => d.driver_id === driverId)) ?? null;
  const choices = vehicles.filter((v) => v.id !== mine?.id && v.status !== 'out_of_service');

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setErr(null);
    try {
      await action();
      setChoosing(false);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      reload();
    }
  }

  async function choose(v: FleetVehicle) {
    const other = v.driver[0];
    if (other) {
      const ok = await confirm({
        title: 'Changer le chauffeur de ce véhicule ?',
        message: `${vehicleName(v)} est conduit par ${other.name ?? 'un autre chauffeur'}. Il sera attribué à ${driverName}, et ${other.name ?? 'l’autre chauffeur'} se retrouvera sans véhicule.`,
        confirmLabel: 'Attribuer',
      });
      if (ok === null) return;
    }
    act(() => assignVehicle(driverId, v.id));
  }

  async function remove() {
    const ok = await confirm({
      title: 'Retirer le véhicule ?',
      message: `${driverName} n’aura plus de véhicule : il ne recevra plus de courses.`,
      confirmLabel: 'Retirer',
      danger: true,
    });
    if (ok !== null) act(() => unassignVehicle(driverId));
  }

  return (
    <Card
      title="Véhicule attribué"
      actions={
        data && !choosing ? (
          <View style={ui.row}>
            <Button title={mine ? 'Changer' : 'Attribuer un véhicule'} small icon="car-outline" onPress={() => setChoosing(true)} disabled={busy} />
            {mine && <Button title="Retirer" small variant="ghost" onPress={remove} disabled={busy} />}
          </View>
        ) : undefined
      }
    >
      <Text style={ui.muted}>Un chauffeur conduit un seul véhicule, et un véhicule n’a qu’un chauffeur. Zoko ne lui propose que des courses avec ce véhicule.</Text>
      {loading && !data && <Loading />}
      {error && <LoadError message={error} onRetry={reload} />}
      {data && !mine && <Notice tone="warning" text="Aucun véhicule attribué : ce chauffeur ne reçoit aucune course." />}
      {mine && (
        <ListRow onPress={() => router.push(`/admin/vehicles/${mine.model_id}?vehicle=${mine.id}`)}>
          <View style={ui.flex1}>
            <Text style={ui.strong}>{vehicleName(mine)}</Text>
            <Text style={ui.small}>{[mine.color, mine.city, mine.owner_id ? 'véhicule partenaire' : null].filter(Boolean).join(' · ')}</Text>
          </View>
          <Badge label={VEHICLE_STATUS[mine.status].label} tone={VEHICLE_STATUS[mine.status].tone} />
          <Button safe title="Voir le véhicule" small variant="outline" icon="car-outline" onPress={() => router.push(`/admin/vehicles/${mine.model_id}?vehicle=${mine.id}`)} />
        </ListRow>
      )}

      {choosing && (
        <>
          <View style={ui.between}>
            <Text style={ui.strong}>Choisir le véhicule</Text>
            <Button title="Fermer" small variant="ghost" safe onPress={() => setChoosing(false)} />
          </View>
          {choices.length === 0 && <Empty icon="car-outline" text="Aucun autre véhicule actif dans la flotte." />}
          {choices.map((v) => {
            const other = v.driver[0];
            return (
              <ListRow key={v.id} onPress={busy ? undefined : () => choose(v)}>
                <View style={ui.flex1}>
                  <Text style={ui.strong}>{vehicleName(v)}</Text>
                  <Text style={ui.small}>{[v.color, v.city, v.owner_id ? 'véhicule partenaire' : null].filter(Boolean).join(' · ')}</Text>
                </View>
                {v.status !== 'available' && <Badge label={VEHICLE_STATUS[v.status].label} tone={VEHICLE_STATUS[v.status].tone} />}
                <Badge label={other ? `Conduit par ${other.name ?? '—'}` : 'Sans chauffeur'} tone={other ? 'neutral' : 'success'} />
              </ListRow>
            );
          })}
        </>
      )}
      <FormError message={err} />
    </Card>
  );
}

function RideRow({ ride: r }: { ride: Ride }) {
  const st = RESERVATION_STATUS[r.status];
  return (
    <ListRow onPress={() => router.push(`/admin/reservations/${r.id}`)}>
      <View style={ui.flex1}>
        <Text style={ui.strong}>
          {r.reference} · {r.client_name}
        </Text>
        <Text style={ui.small}>
          {formatDateTime(r.start_at)} · {r.duration_hours} h · {r.model_name}
        </Text>
      </View>
      <Badge label={st.label} tone={st.tone} />
    </ListRow>
  );
}

function DriverForm({ driver, onSaved }: { driver: DriverRow | null; onSaved: (id: string) => void }) {
  const { profile } = useAuth();
  const confirm = useConfirm();
  const [fullName, setFullName] = useState(driver?.profile?.full_name ?? '');
  const [phone, setPhone] = useState(driver?.profile?.phone ?? '');
  const [email, setEmail] = useState(driver?.profile?.email ?? '');
  const [license, setLicense] = useState(driver?.license_number ?? '');
  const [expires, setExpires] = useState(driver?.license_expires_on ?? '');
  const [notes, setNotes] = useState(driver?.notes ?? '');
  const [available, setAvailable] = useState(driver?.is_available ?? true);
  const [accountActive, setAccountActive] = useState(driver?.profile?.is_active ?? true);
  const [avatar, setAvatar] = useState<string | null>(driver?.profile?.avatar_url ?? null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function changePhoto() {
    const image = await pickImage();
    if (!image) return;
    setUploading(true);
    setErr(null);
    try {
      setAvatar(await uploadPublicImage(`drivers/${driver?.profile_id ?? 'new'}`, image));
    } catch (e) {
      setErr(errorMessage(e, 'Envoi de la photo impossible.'));
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    if (fullName.trim().length < 2) return setErr('Indiquez le nom du chauffeur.');
    if (!phone.trim()) return setErr('Indiquez le téléphone du chauffeur.');
    if (expires && !DATE_RE.test(expires)) return setErr('Date d’expiration au format AAAA-MM-JJ (ex. 2027-06-30).');
    setSaving(true);
    setErr(null);
    setSaved(false);

    if (!driver) {
      const { data, error } = await supabase.rpc('admin_create_driver', {
        p_full_name: fullName.trim(),
        p_phone: phone.trim(),
        p_email: email.trim() || null,
        p_license_number: license.trim() || null,
        p_license_expires_on: expires || null,
        p_notes: notes.trim() || null,
        p_avatar_url: avatar,
      });
      setSaving(false);
      if (error) return setErr(errorMessage(error, 'Création impossible.'));
      if (!available) await supabase.from('drivers').update({ is_available: false }).eq('profile_id', data as string);
      return onSaved(data as string);
    }

    const [p, d] = await Promise.all([
      supabase
        .from('profiles')
        .update({ full_name: fullName.trim(), phone: phone.trim(), avatar_url: avatar, is_active: accountActive })
        .eq('id', driver.profile_id),
      supabase
        .from('drivers')
        .update({ license_number: license.trim() || null, license_expires_on: expires || null, notes: notes.trim() || null, is_available: available })
        .eq('profile_id', driver.profile_id),
    ]);
    setSaving(false);
    const e = p.error ?? d.error;
    if (e) return setErr(errorMessage(e, 'Enregistrement impossible.'));
    setSaved(true);
    onSaved(driver.profile_id);
  }

  async function remove() {
    if (!driver) return;
    const ok = await confirm({
      title: 'Supprimer ce chauffeur',
      message:
        'Sans historique, le compte est supprimé. S’il a déjà conduit, il est anonymisé (les locations passées restent). Ses demandes en attente reviennent à « Zoko choisit ».',
      danger: true,
      confirmLabel: 'Supprimer',
    });
    if (ok === null) return;
    const { error } = await supabase.rpc('admin_delete_user', { p_user_id: driver.profile_id });
    if (error) setErr(errorMessage(error, 'Suppression impossible.'));
    else router.replace('/admin/drivers');
  }

  const lic = licenseState(expires && DATE_RE.test(expires) ? expires : null);

  return (
    <Card
      title="Informations"
      actions={driver && can(profile?.role, 'delete') ? <Button title="Supprimer" small variant="danger" icon="trash-outline" onPress={remove} /> : undefined}
    >
      <View style={ui.row}>
        {avatar ? <Image source={{ uri: avatar }} style={styles.avatar} contentFit="cover" /> : <Avatar name={fullName || '?'} size={72} />}
        <View style={ui.gapSm}>
          <Button title={avatar ? 'Changer la photo' : 'Ajouter une photo'} small variant="outline" icon="camera-outline" onPress={changePhoto} loading={uploading} />
          <Text style={ui.small}>Visible par les clients au moment de choisir.</Text>
        </View>
      </View>
      <FieldRow>
        <TextField label="Nom complet" value={fullName} onChangeText={setFullName} />
        <TextField label="Téléphone" keyboardType="phone-pad" value={phone} onChangeText={setPhone} placeholder="06 123 45 67" />
      </FieldRow>
      <FieldRow>
        <TextField
          label="E-mail (facultatif)"
          keyboardType="email-address"
          autoCapitalize="none"
          value={email}
          onChangeText={setEmail}
          editable={!driver}
          hint={driver ? 'L’e-mail de connexion ne se change pas ici.' : 'Pour une future app chauffeur'}
        />
        <TextField label="N° de permis" autoCapitalize="characters" value={license} onChangeText={setLicense} />
        <TextField label="Permis valable jusqu’au" placeholder="AAAA-MM-JJ" value={expires} onChangeText={setExpires} />
      </FieldRow>
      {expires ? <Badge label={lic.label} tone={lic.tone} /> : null}
      <TextField label="Notes internes" multiline value={notes} onChangeText={setNotes} placeholder="Langues parlées, zones connues…" />
      <Toggle label="Disponible" hint="Indisponible = n’apparaît plus dans la liste proposée aux clients" value={available} onChange={setAvailable} />
      {driver && <Toggle label="Compte actif" hint="Désactiver bloque le compte sans le supprimer" value={accountActive} onChange={setAccountActive} />}
      <FormError message={err} />
      {saved && <Notice tone="success" text="Enregistré." />}
      <View style={ui.row}>
        <Button title={driver ? 'Enregistrer' : 'Créer le chauffeur'} icon="save-outline" onPress={save} loading={saving} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  avatar: { width: 72, height: 72, borderRadius: 36 },
});
