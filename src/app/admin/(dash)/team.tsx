import { useState } from 'react';
import { Text, View } from 'react-native';
import { RequirePermission } from '../../../components/admin/shell';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Choice,
  Empty,
  FieldRow,
  FormError,
  ListRow,
  Notice,
  Page,
  SearchBox,
  Sheet,
  TextField,
  ui,
  useConfirm,
} from '../../../components/admin/ui';
import { LoadError, Loading } from '../../../components/load-state';
import { PasswordRules } from '../../../components/password-rules';
import { PhoneField } from '../../../components/phone-field';
import { DEFAULT_COUNTRY } from '../../../lib/countries';
import { passwordError, resetPasswordUrl } from '../../../lib/password';
import { formatPhone, internationalDigits } from '../../../lib/phone';
import { formatDate } from '../../../lib/admin/labels';
import { ROLE_DESCRIPTIONS, ROLE_LABELS, STAFF_ROLES, type Role } from '../../../lib/admin/roles';
import { errorMessage, unwrap, useLoad } from '../../../lib/admin/use-load';
import { EMAIL_RE, useAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';

type Member = {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  role: Role;
  requested_role: Role | null;
  is_active: boolean;
  created_at: string;
};

const FIELDS = 'id, full_name, email, phone, role, requested_role, is_active, created_at';

export default function TeamScreen() {
  return (
    <RequirePermission permission="team">
      <Team />
    </RequirePermission>
  );
}

function Team() {
  const { profile } = useAuth();
  const confirm = useConfirm();
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<Member | null>(null);
  const [adding, setAdding] = useState(false);
  const [details, setDetails] = useState<Member | null>(null);

  const { data, error, loading, reload } = useLoad(async () => {
    const [requests, members] = await Promise.all([
      supabase.from('profiles').select(FIELDS).not('requested_role', 'is', null).eq('role', 'client').order('created_at').then(unwrap),
      supabase.from('profiles').select(FIELDS).in('role', STAFF_ROLES).order('full_name').then(unwrap),
    ]);
    return { requests: requests as Member[], members: members as Member[] };
  }, []);

  async function update(m: Member, values: Partial<Member>, success?: () => void) {
    setErr(null);
    const { error: e } = await supabase.from('profiles').update(values).eq('id', m.id);
    if (e) return setErr(errorMessage(e));
    success?.();
    reload();
  }

  async function approve(m: Member, role: Role) {
    const ok = await confirm({
      title: `Accepter ${m.full_name}`,
      message: `Rôle : ${ROLE_LABELS[role]} — ${ROLE_DESCRIPTIONS[role] ?? ''}`,
      confirmLabel: 'Accepter',
    });
    if (ok !== null) await update(m, { role, requested_role: null });
  }

  async function reject(m: Member) {
    const ok = await confirm({
      title: `Refuser la demande de ${m.full_name}`,
      message: 'Le compte reste un simple compte client, sans accès au tableau de bord.',
      danger: true,
      confirmLabel: 'Refuser',
    });
    if (ok !== null) await update(m, { requested_role: null });
  }

  async function remove(m: Member) {
    const ok = await confirm({
      title: `Supprimer le compte de ${m.full_name}`,
      message: 'Le compte et son accès sont supprimés définitivement.',
      danger: true,
      confirmLabel: 'Supprimer',
    });
    if (ok === null) return;
    const { error: e } = await supabase.rpc('admin_delete_user', { p_user_id: m.id });
    if (e) setErr(errorMessage(e, 'Suppression impossible.'));
    else reload();
  }

  return (
    <Page
      title="Équipe"
      subtitle="Qui a accès au tableau de bord, et avec quels droits"
      onRefresh={reload}
      refreshing={false}
      actions={<Button title="Ajouter un membre" icon="person-add-outline" onPress={() => setAdding(true)} />}
    >
      <FormError message={err} />
      {loading && <Loading />}
      {error && <LoadError message={error} onRetry={reload} />}
      {data && (
        <>
          <Card title={`Demandes d’accès (${data.requests.length})`}>
            {data.requests.length === 0 && <Text style={ui.muted}>Aucune demande en attente.</Text>}
            {data.requests.map((m) => (
              <ListRow key={m.id}>
                <Avatar name={m.full_name} />
                <View style={ui.flex1}>
                  <Text style={ui.strong}>{m.full_name}</Text>
                  <Text style={ui.small}>
                    {m.email} · {m.phone ?? '—'} · le {formatDate(m.created_at)}
                  </Text>
                  <Text style={ui.small}>Demande : {ROLE_LABELS[m.requested_role!]}</Text>
                </View>
                <View style={[ui.wrap, { justifyContent: 'flex-end' }]}>
                  <Button title={`Accepter (${ROLE_LABELS[m.requested_role!]})`} small variant="success" icon="checkmark" onPress={() => approve(m, m.requested_role!)} />
                  <Button title="Autre rôle" small variant="outline" onPress={() => setEditing({ ...m, role: m.requested_role! })} />
                  <Button title="Refuser" small variant="danger" icon="close" onPress={() => reject(m)} />
                </View>
              </ListRow>
            ))}
          </Card>

          <Card title={`Membres (${data.members.length})`}>
            {data.members.map((m) => {
              const me = m.id === profile?.id;
              return (
                <ListRow key={m.id}>
                  <Avatar name={m.full_name} />
                  <View style={ui.flex1}>
                    <Text style={ui.strong}>
                      {m.full_name}
                      {me ? ' (vous)' : ''}
                    </Text>
                    <Text style={ui.small}>
                      {m.email ?? '—'} · {m.phone ?? '—'}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 6 }}>
                    <Badge label={ROLE_LABELS[m.role]} tone={m.role === 'admin' ? 'danger' : m.role === 'accountant' ? 'success' : 'info'} />
                    {!m.is_active && <Badge label="Désactivé" tone="neutral" />}
                  </View>
                  <View style={[ui.wrap, { justifyContent: 'flex-end' }]}>
                    <Button title="Modifier" small variant="outline" icon="create-outline" onPress={() => setDetails(m)} />
                    {!me && (
                      <>
                        <Button title="Rôle" small variant="outline" icon="swap-horizontal-outline" onPress={() => setEditing(m)} />
                        <Button
                          title={m.is_active ? 'Désactiver' : 'Réactiver'}
                          small
                          variant="ghost"
                          onPress={() => update(m, { is_active: !m.is_active })}
                        />
                        <Button title="Supprimer" small variant="danger" icon="trash-outline" onPress={() => remove(m)} />
                      </>
                    )}
                  </View>
                </ListRow>
              );
            })}
          </Card>

          <Notice text="Admin : tous les droits et seul à pouvoir supprimer · Gérant : flotte, chauffeurs, réservations, clients, paramètres · Finance : paiements, remboursements, frais et rapports · Agent : réservations." />
        </>
      )}

      <RoleSheet
        key={editing ? `${editing.id}-${editing.role}` : 'none'}
        member={editing}
        onClose={() => setEditing(null)}
        onSave={(m, role) => update(m, { role, requested_role: null }, () => setEditing(null))}
      />
      <EditMemberSheet
        key={details?.id ?? 'none'}
        member={details}
        onClose={() => setDetails(null)}
        onDone={reload}
      />
      <AddMemberSheet visible={adding} onClose={() => setAdding(false)} onDone={reload} />
    </Page>
  );
}

function RoleSheet({ member, onClose, onSave }: { member: Member | null; onClose: () => void; onSave: (m: Member, role: Role) => void }) {
  // Remounted for each member (key), so the choice starts from their current role
  const [role, setRole] = useState<Role>(!member || member.role === 'client' ? 'manager' : member.role);
  const options: Role[] = [...STAFF_ROLES, 'client'];
  return (
    <Sheet
      visible={!!member}
      title={`Rôle de ${member?.full_name ?? ''}`}
      onClose={onClose}
      footer={
        <>
          <Button title="Annuler" variant="ghost" onPress={onClose} />
          <Button title="Enregistrer" onPress={() => member && onSave(member, role)} />
        </>
      }
    >
      <Choice options={options.map((r) => ({ value: r, label: r === 'client' ? 'Retirer l’accès (client)' : ROLE_LABELS[r] }))} value={role} onChange={setRole} />
      <Text style={ui.muted}>{ROLE_DESCRIPTIONS[role] ?? 'Plus d’accès au tableau de bord.'}</Text>
    </Sheet>
  );
}

// Edit a member: name, phone, login e-mail, and password (link by e-mail or new password)
function EditMemberSheet({ member, onClose, onDone }: { member: Member | null; onClose: () => void; onDone: () => void }) {
  // Remounted for each member (key), so the fields start from their current values
  const [fullName, setFullName] = useState(member?.full_name ?? '');
  const [phone, setPhone] = useState(member?.phone ?? '');
  const [email, setEmail] = useState(member?.email ?? '');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ fullName?: string; phone?: string; email?: string; password?: string }>({});
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'link' | 'password' | null>(null);

  async function save() {
    if (!member) return;
    const next: typeof errors = {};
    if (fullName.trim().length < 2) next.fullName = 'Entrez le nom complet';
    if (phone.replace(/\D/g, '').length < 8) next.phone = 'Numéro invalide (ex. +242 06 123 45 67)';
    if (!EMAIL_RE.test(email.trim())) next.email = 'Adresse e-mail invalide';
    setErrors(next);
    setErr(null);
    setDone(null);
    if (Object.keys(next).length) return;

    setBusy('save');
    const { error } = await supabase.rpc('admin_update_team_member', {
      p_user_id: member.id,
      p_full_name: fullName.trim(),
      p_phone: phone.trim(),
      p_email: email.trim(),
    });
    setBusy(null);
    if (error) return setErr(errorMessage(error, 'Modifications non enregistrées.'));
    setDone('Informations enregistrées.');
    onDone();
  }

  async function sendLink() {
    if (!member?.email) return setErr('Ce compte n’a pas d’adresse e-mail.');
    setErr(null);
    setDone(null);
    setBusy('link');
    const { error } = await supabase.auth.resetPasswordForEmail(member.email, { redirectTo: resetPasswordUrl() });
    setBusy(null);
    if (error) return setErr(errorMessage(error, 'E-mail non envoyé.'));
    setDone(`Lien envoyé à ${member.email}. La personne clique dessus pour choisir un nouveau mot de passe.`);
  }

  async function setNewPassword() {
    if (!member) return;
    const weak = passwordError(password);
    setErrors(weak ? { password: weak } : {});
    setErr(null);
    setDone(null);
    if (weak) return;

    setBusy('password');
    const { error } = await supabase.rpc('admin_set_team_password', { p_user_id: member.id, p_password: password });
    setBusy(null);
    if (error) return setErr(errorMessage(error, 'Mot de passe non changé.'));
    setPassword('');
    setDone(`Nouveau mot de passe enregistré. Communiquez-le à ${member.full_name}.`);
  }

  return (
    <Sheet visible={!!member} title={`Modifier ${member?.full_name ?? ''}`} onClose={onClose}>
      <TextField label="Nom complet" value={fullName} onChangeText={setFullName} error={errors.fullName} />
      <FieldRow>
        <TextField label="Téléphone" keyboardType="phone-pad" placeholder="+242 06 123 45 67" value={phone} onChangeText={setPhone} error={errors.phone} />
        <TextField
          label="E-mail de connexion"
          keyboardType="email-address"
          autoCapitalize="none"
          value={email}
          onChangeText={setEmail}
          error={errors.email}
        />
      </FieldRow>
      <View style={ui.row}>
        <Button title="Enregistrer" icon="checkmark" onPress={save} loading={busy === 'save'} />
      </View>

      <Text style={ui.strong}>Mot de passe</Text>
      <Text style={ui.muted}>
        Le mot de passe actuel ne peut pas être renvoyé (il est chiffré). Envoyez un lien pour que la personne en choisisse un
        nouveau, ou définissez-en un vous-même.
      </Text>
      <View style={ui.row}>
        <Button
          title="Envoyer un lien par e-mail"
          variant="outline"
          icon="mail-outline"
          onPress={sendLink}
          loading={busy === 'link'}
        />
      </View>
      <TextField label="Nouveau mot de passe" secure value={password} onChangeText={setPassword} error={errors.password} />
      <PasswordRules password={password} />
      <View style={ui.row}>
        <Button
          title="Définir ce mot de passe"
          variant="outline"
          icon="key-outline"
          onPress={setNewPassword}
          loading={busy === 'password'}
        />
      </View>

      <FormError message={err} />
      {done && <Notice tone="success" text={done} />}
    </Sheet>
  );
}

// Add a team member: create a new account, or give a role to an existing one
function AddMemberSheet({ visible, onClose, onDone }: { visible: boolean; onClose: () => void; onDone: () => void }) {
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  return (
    <Sheet visible={visible} title="Ajouter un membre" onClose={onClose}>
      <Choice
        options={[
          { value: 'new', label: 'Nouveau compte' },
          { value: 'existing', label: 'Compte existant' },
        ]}
        value={mode}
        onChange={setMode}
      />
      {mode === 'new' ? <NewMemberForm onDone={onDone} /> : <ExistingMember onClose={onClose} onDone={onDone} />}
    </Sheet>
  );
}

// Create the account directly: active at once, the admin gives the e-mail and password
function NewMemberForm({ onDone }: { onDone: () => void }) {
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [country, setCountry] = useState(DEFAULT_COUNTRY);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('manager');
  const [errors, setErrors] = useState<{ fullName?: string; phone?: string; email?: string; password?: string }>({});
  const [err, setErr] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    const digits = internationalDigits(country.dial, phone);
    const next: typeof errors = {};
    if (fullName.trim().length < 2) next.fullName = 'Entrez le nom complet';
    if (!digits) next.phone = `Numéro invalide (ex. ${country.example})`;
    if (!EMAIL_RE.test(email.trim())) next.email = 'Adresse e-mail invalide';
    const weak = passwordError(password);
    if (weak) next.password = weak;
    setErrors(next);
    setErr(null);
    setCreated(null);
    if (Object.keys(next).length || !digits) return;

    setBusy(true);
    const { error } = await supabase.rpc('admin_create_team_member', {
      p_full_name: fullName.trim(),
      p_phone: formatPhone(digits),
      p_email: email.trim(),
      p_password: password,
      p_role: role,
    });
    setBusy(false);
    if (error) return setErr(errorMessage(error, 'Compte non créé.'));
    setCreated(`${fullName.trim()} (${ROLE_LABELS[role]}) peut se connecter avec ${email.trim().toLowerCase()} et le mot de passe choisi.`);
    setFullName('');
    setPhone('');
    setEmail('');
    setPassword('');
    onDone();
  }

  return (
    <>
      <Text style={ui.muted}>Le compte est actif tout de suite. Communiquez l’e-mail et le mot de passe à la personne.</Text>
      <TextField label="Nom complet" placeholder="Prénom Nom" value={fullName} onChangeText={setFullName} error={errors.fullName} />
      <PhoneField label="Téléphone" variant="admin" country={country} onCountryChange={setCountry} value={phone} onChangeText={setPhone} error={errors.phone} />
      <FieldRow>
        <TextField
          label="E-mail de connexion"
          placeholder="prenom@zoko.cg"
          keyboardType="email-address"
          autoCapitalize="none"
          value={email}
          onChangeText={setEmail}
          error={errors.email}
        />
        <TextField label="Mot de passe" secure value={password} onChangeText={setPassword} error={errors.password} />
      </FieldRow>
      <PasswordRules password={password} />
      <Choice label="Rôle" options={STAFF_ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))} value={role} onChange={setRole} />
      <Text style={ui.muted}>{ROLE_DESCRIPTIONS[role]}</Text>
      <FormError message={err} />
      {created && <Notice tone="success" text={`Compte créé. ${created}`} />}
      <View style={ui.row}>
        <Button title="Créer le compte" icon="person-add-outline" onPress={create} loading={busy} />
      </View>
    </>
  );
}

// Give a role to an existing account (found by e-mail, phone or name)
function ExistingMember({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Member[]>([]);
  const [role, setRole] = useState<Role>('manager');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function find() {
    const s = search.trim();
    if (s.length < 2) return;
    setBusy(true);
    setErr(null);
    const like = `%${s.replace(/[%,()]/g, '')}%`;
    const { data, error } = await supabase
      .from('profiles')
      .select(FIELDS)
      .eq('role', 'client')
      .or(`email.ilike.${like},phone.ilike.${like},full_name.ilike.${like}`)
      .limit(10);
    setBusy(false);
    if (error) return setErr(errorMessage(error));
    setResults(data as Member[]);
  }

  async function give(m: Member) {
    setErr(null);
    const { error } = await supabase.from('profiles').update({ role, requested_role: null }).eq('id', m.id);
    if (error) return setErr(errorMessage(error));
    setResults([]);
    setSearch('');
    onClose();
    onDone();
  }

  return (
    <>
      <Text style={ui.muted}>
        La personne a déjà un compte (application Zoko ou « Demander un accès ») : cherchez-la puis donnez-lui un rôle.
      </Text>
      <View style={ui.row}>
        <SearchBox value={search} onChangeText={setSearch} placeholder="E-mail, téléphone ou nom" />
        <Button title="Chercher" onPress={find} loading={busy} />
      </View>
      <Choice label="Rôle à donner" options={STAFF_ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))} value={role} onChange={setRole} />
      {results.length === 0 && search.length > 1 && !busy && <Empty icon="search" text="Lancez la recherche pour voir les comptes." />}
      {results.map((m) => (
        <ListRow key={m.id}>
          <Avatar name={m.full_name} size={34} />
          <View style={ui.flex1}>
            <Text style={ui.strong}>{m.full_name}</Text>
            <Text style={ui.small}>
              {m.email ?? '—'} · {m.phone ?? '—'}
            </Text>
          </View>
          <Button title={`Donner ${ROLE_LABELS[role]}`} small onPress={() => give(m)} />
        </ListRow>
      ))}
      <FormError message={err} />
    </>
  );
}
