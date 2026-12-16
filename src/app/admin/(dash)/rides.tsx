import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { RequirePermission } from '../../../components/admin/shell';
import {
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
  Sheet,
  TextField,
  Toggle,
  ui,
  useConfirm,
} from '../../../components/admin/ui';
import { LoadError, Loading } from '../../../components/load-state';
import { formatMoney } from '../../../lib/admin/labels';
import { errorMessage, unwrap, useLoad } from '../../../lib/admin/use-load';
import { supabase } from '../../../lib/supabase';

// Immediate rides: zones (arrondissements / quartiers) and the flat price of
// each route "zone A <-> zone B" for each vehicle model. Managers and admins edit it; agents only see it.

type Zone = { id: string; city: string; name: string; district: string | null; is_active: boolean; position: number };
type Route = { id: string; zone_a: string; zone_b: string; duration_minutes: number };
type Place = { id: string; zone_id: string; name: string; is_active: boolean; position: number };
type Fare = { id: string; route_id: string; model_id: string; price: number };
type Estimate = { zone_a: string; zone_b: string; distance_km: number; duration_minutes: number; confidence: 'low' | 'medium' | 'high'; note: string | null };
type Model = { id: string; brand: string; name: string };
type VehicleCity = { city: string; model_id: string };

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export default function RidesScreen() {
  return (
    <RequirePermission permission="rides">
      <RidesAdmin />
    </RequirePermission>
  );
}

function RidesAdmin() {
  const { data, error, loading, reload } = useLoad(async () => {
    const [zones, routes, fares, models, vehicles, estimates, places] = await Promise.all([
      supabase.from('ride_zones').select('id, city, name, district, is_active, position').order('position').order('name').then(unwrap),
      supabase.from('ride_routes').select('id, zone_a, zone_b, duration_minutes').then(unwrap),
      supabase.from('ride_fares').select('id, route_id, model_id, price').is('valid_to', null).then(unwrap),
      supabase.from('vehicle_models').select('id, brand, name').eq('is_active', true).order('name').then(unwrap),
      supabase.from('vehicles').select('city, model_id').neq('status', 'out_of_service').then(unwrap),
      supabase.from('ride_estimates').select('zone_a, zone_b, distance_km, duration_minutes, confidence, note').then(unwrap),
      supabase.from('ride_places').select('id, zone_id, name, is_active, position').order('position').order('name').then(unwrap),
    ]);
    return {
      zones: zones as Zone[],
      places: places as Place[],
      routes: routes as Route[],
      fares: fares as Fare[],
      models: models as Model[],
      vehicles: vehicles as VehicleCity[],
      estimates: estimates as Estimate[],
    };
  }, []);

  const cities = useMemo(() => [...new Set((data?.zones ?? []).map((z) => z.city))].sort(), [data]);
  const [chosenCity, setCity] = useState<string | null>(null);
  const city = chosenCity && cities.includes(chosenCity) ? chosenCity : (cities[0] ?? null);
  const [zoneSheet, setZoneSheet] = useState<{ zone: Zone | null; city: string } | null>(null);

  if (loading) return <Loading />;
  if (error || !data) return <LoadError message={error ?? 'Chargement impossible.'} onRetry={reload} />;

  const zones = data.zones.filter((z) => z.city === city);
  const vehiclesHere = data.vehicles.filter((v) => v.city === city).length;

  return (
    <Page
      title="Courses"
      subtitle="Zones et prix forfaitaires des courses immédiates"
      onRefresh={reload}
      refreshing={false}
      actions={<Button title="Nouvelle ville" small variant="outline" icon="add" onPress={() => setZoneSheet({ zone: null, city: '' })} />}
    >
      {cities.length === 0 ? (
        <Card>
          <Empty icon="map-outline" text="Aucune zone. Créez une ville et ses arrondissements." />
        </Card>
      ) : (
        <>
          <Card>
            <Choice label="Ville" options={cities.map((c) => ({ value: c, label: c }))} value={city!} onChange={setCity} />
            {vehiclesHere === 0 ? (
              <Notice
                tone="warning"
                text={`Aucun véhicule basé à ${city} : les clients verront « indisponible ». Indiquez la ville des plaques dans Véhicules.`}
              />
            ) : (
              <Text style={ui.muted}>
                {vehiclesHere} véhicule(s) basé(s) à {city}. Chaque course bloque un véhicule pendant l’approche du chauffeur et le
                trajet : il n’est pas proposé aux locations sur ce créneau.
              </Text>
            )}
          </Card>

          <Zones zones={zones} onAdd={() => setZoneSheet({ zone: null, city: city! })} onEdit={(z) => setZoneSheet({ zone: z, city: z.city })} />
          <Places zones={zones} places={data.places} onChanged={reload} />
          <Prices zones={zones} routes={data.routes} fares={data.fares} models={data.models} estimates={data.estimates} onChanged={reload} />
        </>
      )}

      <ZoneSheet
        state={zoneSheet}
        onClose={() => setZoneSheet(null)}
        onSaved={(savedCity) => {
          setZoneSheet(null);
          setCity(savedCity);
          reload();
        }}
      />
    </Page>
  );
}

// ---------------------------------------------------------------------------

function Zones({ zones, onAdd, onEdit }: { zones: Zone[]; onAdd: () => void; onEdit: (z: Zone) => void }) {
  return (
    <Card title={`Zones (${zones.length})`} actions={<Button title="Ajouter une zone" small icon="add" onPress={onAdd} />}>
      <Text style={ui.muted}>Arrondissements ou quartiers connus. Une zone masquée n’est plus proposée aux clients.</Text>
      {zones.map((z) => (
        <ListRow key={z.id} onPress={() => onEdit(z)}>
          <View style={ui.flex1}>
            <Text style={ui.strong}>{z.name}</Text>
            {z.district ? <Text style={ui.small}>{z.district}</Text> : null}
          </View>
          <Badge label={z.is_active ? 'Proposée' : 'Masquée'} tone={z.is_active ? 'success' : 'neutral'} />
        </ListRow>
      ))}
    </Card>
  );
}

// Landmarks of each zone (market, hospital…): the client picks one as pickup / destination
function Places({ zones, places, onChanged }: { zones: Zone[]; places: Place[]; onChanged: () => void }) {
  const confirm = useConfirm();
  const [chosen, setChosen] = useState<string | null>(null);
  const zone = zones.find((z) => z.id === chosen) ?? zones[0];
  const list = places.filter((p) => p.zone_id === zone?.id);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!zone) return null;

  async function add() {
    const n = name.trim();
    if (!n) return setErr('Indiquez le nom du lieu.');
    setBusy(true);
    setErr(null);
    const position = list.reduce((m, p) => Math.max(m, p.position), 0) + 1;
    const { error } = await supabase.from('ride_places').insert({ zone_id: zone!.id, name: n, position });
    setBusy(false);
    if (error) return setErr(error.code === '23505' ? 'Ce lieu existe déjà dans cette zone.' : errorMessage(error));
    setName('');
    onChanged();
  }

  async function toggle(p: Place) {
    setErr(null);
    const { error } = await supabase.from('ride_places').update({ is_active: !p.is_active }).eq('id', p.id);
    if (error) return setErr(errorMessage(error));
    onChanged();
  }

  async function remove(p: Place) {
    const ok = await confirm({ title: `Supprimer ${p.name}`, message: 'Les courses déjà commandées gardent leur adresse.', danger: true, confirmLabel: 'Supprimer' });
    if (ok === null) return;
    setErr(null);
    const { error } = await supabase.from('ride_places').delete().eq('id', p.id);
    if (error) return setErr(errorMessage(error));
    onChanged();
  }

  return (
    <Card title="Lieux de repère">
      <Text style={ui.muted}>
        Lieux connus de chaque zone (marché, hôpital, mairie…). Le client les choisit dans une liste comme point de prise en charge ou
        destination ; il peut aussi saisir une autre adresse.
      </Text>
      <Choice
        label="Zone"
        options={zones.map((z) => ({ value: z.id, label: z.name, count: places.filter((p) => p.zone_id === z.id).length }))}
        value={zone.id}
        onChange={setChosen}
      />
      {list.length === 0 && <Empty icon="location-outline" text={`Aucun lieu à ${zone.name} : le client saisit son adresse.`} />}
      {list.map((p) => (
        <ListRow key={p.id}>
          <Text style={[ui.strong, ui.flex1, !p.is_active && { opacity: 0.5 }]}>{p.name}</Text>
          <Button title={p.is_active ? 'Masquer' : 'Proposer'} small variant="ghost" onPress={() => toggle(p)} />
          <Button title="Supprimer" small variant="ghost" icon="trash-outline" onPress={() => remove(p)} />
        </ListRow>
      ))}
      <FieldRow>
        <TextField label={`Ajouter un lieu à ${zone.name}`} placeholder="Marché Tié-Tié, Hôpital…" value={name} onChangeText={setName} />
      </FieldRow>
      <View style={ui.row}>
        <Button title="Ajouter" small icon="add" onPress={add} loading={busy} />
      </View>
      <FormError message={err} />
    </Card>
  );
}

function ZoneSheet({
  state,
  onClose,
  onSaved,
}: {
  state: { zone: Zone | null; city: string } | null;
  onClose: () => void;
  onSaved: (city: string) => void;
}) {
  const confirm = useConfirm();
  const zone = state?.zone ?? null;
  const [form, setForm] = useState({ city: '', name: '', district: '', position: '0', active: true });
  const [openedFor, setOpenedFor] = useState<object | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Fill the form each time the sheet opens
  if (state && openedFor !== state) {
    setOpenedFor(state);
    setErr(null);
    setForm({
      city: zone?.city ?? state.city,
      name: zone?.name ?? '',
      district: zone?.district ?? '',
      position: String(zone?.position ?? 0),
      active: zone?.is_active ?? true,
    });
  }

  async function save() {
    if (!form.city.trim()) return setErr('Indiquez la ville.');
    if (!form.name.trim()) return setErr('Indiquez le nom de la zone.');
    setSaving(true);
    setErr(null);
    const values = {
      city: form.city.trim(),
      name: form.name.trim(),
      district: form.district.trim() || null,
      position: parseInt(form.position, 10) || 0,
      is_active: form.active,
    };
    const { error } = zone
      ? await supabase.from('ride_zones').update(values).eq('id', zone.id)
      : await supabase.from('ride_zones').insert(values);
    setSaving(false);
    if (error) return setErr(errorMessage(error));
    onSaved(values.city);
  }

  async function remove() {
    if (!zone) return;
    const ok = await confirm({
      title: `Supprimer ${zone.name}`,
      message: 'Ses prix seront supprimés. Impossible si des courses l’ont déjà utilisée : masquez-la plutôt.',
      danger: true,
      confirmLabel: 'Supprimer',
    });
    if (ok === null) return;
    const { error } = await supabase.from('ride_zones').delete().eq('id', zone.id);
    if (error) return setErr(error.code === '23503' ? 'Des courses utilisent déjà cette zone : masquez-la plutôt.' : errorMessage(error));
    onSaved(zone.city);
  }

  return (
    <Sheet
      visible={!!state}
      title={zone ? `Modifier ${zone.name}` : 'Ajouter une zone'}
      onClose={onClose}
      footer={
        <>
          {zone && <Button title="Supprimer" variant="danger" icon="trash-outline" onPress={remove} />}
          <Button safe title="Annuler" variant="ghost" onPress={onClose} />
          <Button title="Enregistrer" onPress={save} loading={saving} />
        </>
      }
    >
      <FieldRow>
        <TextField
          label="Ville"
          placeholder="Pointe-Noire"
          value={form.city}
          onChangeText={(t) => setForm({ ...form, city: t })}
          editable={!zone}
          hint={zone ? 'La ville ne change pas une fois la zone créée.' : 'Écrivez-la toujours de la même façon.'}
        />
        <TextField label="Nom" placeholder="Tié-Tié, Grand Marché…" value={form.name} onChangeText={(t) => setForm({ ...form, name: t })} />
      </FieldRow>
      <FieldRow>
        <TextField
          label="Arrondissement (facultatif)"
          placeholder="3e arrondissement"
          value={form.district}
          onChangeText={(t) => setForm({ ...form, district: t })}
          hint="Aide le client à trouver un quartier"
        />
        <TextField label="Ordre d’affichage" keyboardType="number-pad" value={form.position} onChangeText={(t) => setForm({ ...form, position: t })} />
      </FieldRow>
      <Toggle label="Proposée aux clients" value={form.active} onChange={(v) => setForm({ ...form, active: v })} />
      <FormError message={err} />
    </Sheet>
  );
}

// ---------------------------------------------------------------------------

function Prices({
  zones,
  routes,
  fares,
  models,
  estimates,
  onChanged,
}: {
  zones: Zone[];
  routes: Route[];
  fares: Fare[];
  models: Model[];
  estimates: Estimate[];
  onChanged: () => void;
}) {
  const [chosenFrom, setFrom] = useState<string | null>(null);
  const estimateByPair = useMemo(() => new Map(estimates.map((e) => [pairKey(e.zone_a, e.zone_b), e])), [estimates]);
  const from = zones.find((z) => z.id === chosenFrom) ?? zones[0];
  const [editing, setEditing] = useState<{ from: Zone; to: Zone } | null>(null);

  const routeByPair = useMemo(() => new Map(routes.map((r) => [pairKey(r.zone_a, r.zone_b), r])), [routes]);
  const faresByRoute = useMemo(() => {
    const map = new Map<string, Fare[]>();
    for (const f of fares) map.set(f.route_id, [...(map.get(f.route_id) ?? []), f]);
    return map;
  }, [fares]);

  // Completeness for this city: unordered pairs (including inside one zone) with at least one price
  const totalPairs = (zones.length * (zones.length + 1)) / 2;
  const pricedPairs = zones.reduce(
    (n, a, i) =>
      n +
      zones.slice(i).filter((b) => {
        const r = routeByPair.get(pairKey(a.id, b.id));
        return r && (faresByRoute.get(r.id)?.length ?? 0) > 0;
      }).length,
    0,
  );

  if (!from) return null;

  return (
    <Card title="Prix des trajets">
      <Text style={ui.muted}>
        Un prix par trajet et par véhicule. Le même prix s’applique dans les deux sens (A → B = B → A). Laissez vide un véhicule
        que vous ne proposez pas sur ce trajet.
      </Text>
      <Notice
        tone={pricedPairs === totalPairs ? 'success' : 'warning'}
        text={`${pricedPairs} trajet(s) sur ${totalPairs} ont un prix fixé. Pour les autres, le client voit un prix estimé par IA (distance) d’après cette grille, que l’admin confirme.`}
      />
      <Choice label="Départ" options={zones.map((z) => ({ value: z.id, label: z.name }))} value={from.id} onChange={setFrom} />

      {zones.map((to) => {
        const route = routeByPair.get(pairKey(from.id, to.id));
        const list = route ? (faresByRoute.get(route.id) ?? []) : [];
        const estimate = estimateByPair.get(pairKey(from.id, to.id));
        return (
          <ListRow key={to.id} onPress={() => setEditing({ from, to })}>
            <View style={ui.flex1}>
              <Text style={ui.strong}>
                → {to.name}
                {to.id === from.id ? ' (dans la zone)' : ''}
              </Text>
              <Text style={ui.small}>
                {list.length
                  ? models
                      .map((m) => {
                        const f = list.find((x) => x.model_id === m.id);
                        return f ? `${m.name} ${formatMoney(f.price)}` : null;
                      })
                      .filter(Boolean)
                      .join(' · ')
                  : estimate
                    ? `Estimation IA : ${formatKm(estimate.distance_km)} · ${estimate.duration_minutes} min`
                    : 'Pas de prix'}
                {route && list.length ? ` · ${route.duration_minutes} min` : ''}
              </Text>
            </View>
            {list.length === 0 && <Badge label={estimate ? 'Prix estimé' : 'À compléter'} tone={estimate ? 'info' : 'warning'} />}
          </ListRow>
        );
      })}

      <RouteSheet
        editing={editing}
        route={editing ? routeByPair.get(pairKey(editing.from.id, editing.to.id)) : undefined}
        estimate={editing ? estimateByPair.get(pairKey(editing.from.id, editing.to.id)) : undefined}
        onEstimated={onChanged}
        fares={fares}
        models={models}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          onChanged();
        }}
      />
    </Card>
  );
}

function RouteSheet({
  editing,
  route,
  estimate,
  onEstimated,
  fares,
  models,
  onClose,
  onSaved,
}: {
  editing: { from: Zone; to: Zone } | null;
  route: Route | undefined;
  estimate: Estimate | undefined;
  onEstimated: () => void;
  fares: Fare[];
  models: Model[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [duration, setDuration] = useState('');
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [openedFor, setOpenedFor] = useState<object | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);

  // Ask the AI for this route's distance (again when refresh = true)
  async function estimateWithAi(refresh: boolean) {
    if (!editing) return;
    setAiBusy(true);
    setErr(null);
    const { data, error } = await supabase.functions.invoke('estimate-ride', {
      body: { from_zone_id: editing.from.id, to_zone_id: editing.to.id, refresh },
    });
    setAiBusy(false);
    if (error || !(data as { estimate?: unknown } | null)?.estimate) return setErr('Estimation impossible pour le moment. Réessayez plus tard.');
    onEstimated();
  }

  // Fill the form with the estimated duration and the prices computed from the grid
  async function fillFromEstimate() {
    if (!estimate) return;
    setAiBusy(true);
    setErr(null);
    const results = await Promise.all(
      models.map((m) => supabase.rpc('ride_estimate_price', { p_model_id: m.id, p_distance_km: estimate.distance_km })),
    );
    setAiBusy(false);
    if (results.some((r) => r.error)) return setErr('Calcul des prix impossible.');
    setDuration(String(estimate.duration_minutes));
    setPrices(Object.fromEntries(models.map((m, i) => [m.id, String(results[i].data)])));
  }

  // Fill the form each time the sheet opens
  if (editing && openedFor !== editing) {
    setOpenedFor(editing);
    setErr(null);
    setDuration(String(route?.duration_minutes ?? 30));
    setPrices(
      Object.fromEntries(
        models.map((m) => {
          const f = route && fares.find((x) => x.route_id === route.id && x.model_id === m.id);
          return [m.id, f ? String(f.price) : ''];
        }),
      ),
    );
  }

  async function save() {
    if (!editing) return;
    const minutes = parseInt(duration, 10);
    if (!minutes || minutes < 5 || minutes > 600) return setErr('Durée du trajet entre 5 et 600 minutes.');
    const payload: Record<string, number | null> = {};
    for (const m of models) {
      const digits = (prices[m.id] ?? '').replace(/\D/g, '');
      payload[m.id] = digits ? parseInt(digits, 10) : null;
      if (payload[m.id] === 0) return setErr(`Prix invalide pour ${m.name}.`);
    }
    setSaving(true);
    setErr(null);
    const { error } = await supabase.rpc('save_ride_route', {
      p_from: editing.from.id,
      p_to: editing.to.id,
      p_duration_minutes: minutes,
      p_prices: payload,
    });
    setSaving(false);
    if (error) return setErr(errorMessage(error));
    onSaved();
  }

  return (
    <Sheet
      visible={!!editing}
      title={editing ? (editing.from.id === editing.to.id ? `Dans ${editing.from.name}` : `${editing.from.name} ↔ ${editing.to.name}`) : ''}
      onClose={onClose}
      footer={
        <>
          <Button safe title="Annuler" variant="ghost" onPress={onClose} />
          <Button title="Enregistrer" onPress={save} loading={saving} />
        </>
      }
    >
      <View style={styles.aiBox}>
        <Text style={ui.strong}>Estimation par IA</Text>
        {estimate ? (
          <Text style={ui.small}>
            {formatKm(estimate.distance_km)} · {estimate.duration_minutes} min de trajet · confiance{' '}
            {estimate.confidence === 'high' ? 'élevée' : estimate.confidence === 'medium' ? 'moyenne' : 'faible'}
            {estimate.note ? `\n${estimate.note}` : ''}
          </Text>
        ) : (
          <Text style={ui.small}>Pas encore d’estimation pour ce trajet.</Text>
        )}
        <View style={ui.wrap}>
          {estimate && (
            <Button title="Remplir avec l’estimation" small icon="sparkles-outline" onPress={fillFromEstimate} loading={aiBusy} />
          )}
          <Button
            title={estimate ? 'Relancer l’estimation' : 'Estimer avec l’IA'}
            small
            variant="outline"
            icon="refresh"
            onPress={() => estimateWithAi(!!estimate)}
            loading={aiBusy}
          />
        </View>
        <Text style={ui.small}>Les prix proposés sont calculés d’après vos prix déjà fixés. Vérifiez-les avant d’enregistrer.</Text>
      </View>
      <TextField
        label="Durée estimée du trajet (minutes)"
        keyboardType="number-pad"
        value={duration}
        onChangeText={setDuration}
        hint="Le véhicule est bloqué pendant ce temps, plus le temps d’approche du chauffeur (Paramètres)."
      />
      <Text style={ui.strong}>Prix par véhicule (FCFA)</Text>
      <FieldRow>
        {models.map((m) => (
          <TextField
            key={m.id}
            label={`${m.brand} ${m.name}`}
            keyboardType="number-pad"
            placeholder="Non proposé"
            value={prices[m.id] ?? ''}
            onChangeText={(t) => setPrices({ ...prices, [m.id]: t })}
          />
        ))}
      </FieldRow>
      <Notice text="Un nouveau prix s’applique aux nouvelles courses. Les courses déjà commandées gardent leur prix." />
      <FormError message={err} />
    </Sheet>
  );
}

function formatKm(km: number) {
  return `${Number(km).toLocaleString('fr-FR')} km`;
}

const styles = StyleSheet.create({
  aiBox: { gap: 6, padding: 12, borderRadius: 12, backgroundColor: '#E3F2FC' },
});
