// =====================================================================
// Edge Function « estimate-ride » : distance et durée d'un trajet par IA
//
// Appelée par l'app quand un trajet n'a pas encore de prix. Elle estime,
// avec Claude, la distance routière et la durée en voiture entre deux zones
// (arrondissements / quartiers), puis l'enregistre dans ride_estimates.
// L'IA n'est appelée qu'une fois par trajet : ensuite le résultat est relu.
// Le PRIX est calculé par la base (ride_estimate_price), à partir de la
// grille de l'équipe : l'IA ne donne que la distance et la durée.
//
// Secrets (Supabase > Edge Functions > Secrets) :
//   ANTHROPIC_API_KEY   clé d'API Anthropic (obligatoire)
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY : fournis par Supabase
// =====================================================================
import Anthropic from 'npm:@anthropic-ai/sdk@1.14.0';
import { betaZodOutputFormat } from 'npm:@anthropic-ai/sdk@1.14.0/helpers/beta/zod';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'npm:zod@4';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type Zone = { id: string; city: string; name: string; district: string | null; is_active: boolean };

const Estimate = z.object({
  distance_km: z.number().describe('Distance routière estimée en kilomètres, trajet en voiture'),
  duration_minutes: z.number().describe('Durée de conduite typique en minutes, circulation de journée'),
  confidence: z.enum(['low', 'medium', 'high']).describe('Confiance dans l’estimation'),
  note: z.string().describe('Une phrase courte en français : itinéraire probable ou réserve'),
});

const SYSTEM = `Tu estimes des trajets en voiture dans les villes de la République du Congo (Pointe-Noire, Brazzaville) pour un service de transport avec chauffeur.

On te donne deux zones (arrondissements ou quartiers connus) d'une même ville. Estime :
- la distance ROUTIÈRE (pas à vol d'oiseau) entre le centre habituel de la zone de départ et celui de la zone d'arrivée ;
- la durée de conduite typique en journée, avec la circulation habituelle de la ville.

Si les deux zones sont identiques, estime une course typique à l'intérieur de cette zone.
Appuie-toi sur ta connaissance de la géographie de la ville et sur les trajets de référence fournis (durées fixées par l'équipe locale, plus fiables que toute estimation). Reste réaliste plutôt que précis à l'excès ; si tu connais mal une zone, dis-le avec une confiance « low ».`;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  // Connected users only (clients and team)
  const auth = req.headers.get('Authorization') ?? '';
  const asUser = createClient(url, anonKey, { global: { headers: { Authorization: auth } } });
  const { data: user } = await asUser.auth.getUser();
  if (!user?.user) return json({ error: 'Connexion requise' }, 401);

  let body: { from_zone_id?: string; to_zone_id?: string; refresh?: boolean };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Requête invalide' }, 400);
  }
  const from = body.from_zone_id ?? '';
  const to = body.to_zone_id ?? '';
  if (!UUID.test(from) || !UUID.test(to)) return json({ error: 'Zones invalides' }, 400);
  const [zoneA, zoneB] = from < to ? [from, to] : [to, from];

  const admin = createClient(url, serviceKey);

  // Already estimated: no new AI call
  const { data: cached } = await admin.from('ride_estimates').select('*').eq('zone_a', zoneA).eq('zone_b', zoneB).maybeSingle();
  if (cached && !body.refresh) return json({ estimate: cached, cached: true });

  const { data: pairZones, error: zErr } = await admin
    .from('ride_zones')
    .select('id, city, name, district, is_active')
    .in('id', [zoneA, zoneB]);
  const zones = (pairZones ?? []) as Zone[];
  const fromZone = zones.find((z) => z.id === from);
  const toZone = zones.find((z) => z.id === to);
  if (zErr || !fromZone || !toZone) return json({ error: 'Zone introuvable' }, 404);
  if (fromZone.city !== toZone.city) return json({ error: 'Les deux zones doivent être dans la même ville' }, 400);
  if (!fromZone.is_active || !toZone.is_active) return json({ error: 'Zone non desservie' }, 400);

  // Context: every zone of the city, and the trips whose duration the team already set
  const city = fromZone.city;
  const [{ data: cityZones }, { data: routes }] = await Promise.all([
    admin.from('ride_zones').select('id, name, district').eq('city', city).order('position'),
    admin.from('ride_routes').select('zone_a, zone_b, duration_minutes').limit(60),
  ]);
  const names = new Map((cityZones ?? []).map((z: { id: string; name: string }) => [z.id, z.name]));
  const references = (routes ?? [])
    .filter((r: { zone_a: string; zone_b: string }) => names.has(r.zone_a) && names.has(r.zone_b))
    .map((r: { zone_a: string; zone_b: string; duration_minutes: number }) => `- ${names.get(r.zone_a)} ↔ ${names.get(r.zone_b)} : ${r.duration_minutes} min`)
    .join('\n');
  const zoneList = (cityZones ?? [])
    .map((z: { name: string; district: string | null }) => `- ${z.name}${z.district ? ` (${z.district})` : ''}`)
    .join('\n');
  const label = (z: Zone) => `${z.name}${z.district ? ` (${z.district})` : ''}`;

  const prompt = `Ville : ${city}

Zones de la ville :
${zoneList}

Trajets de référence (durées fixées par l'équipe) :
${references || '- aucun pour le moment'}

Trajet à estimer : de ${label(fromZone)} à ${label(toZone)}${from === to ? ' (course à l’intérieur de la même zone)' : ''}.`;

  const client = new Anthropic({ apiKey: Deno.env.get('ANTHROPIC_API_KEY') });
  let parsed: z.infer<typeof Estimate> | null = null;
  try {
    const response = await client.beta.messages.parse({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default', // si le modèle refuse, Anthropic relance sur un autre modèle
      output_config: { effort: 'medium', format: betaZodOutputFormat(Estimate) },
      system: SYSTEM,
      messages: [{ role: 'user', content: prompt }],
    });
    if (response.stop_reason === 'refusal') return json({ error: 'Estimation indisponible pour ce trajet' }, 422);
    parsed = response.parsed_output;
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'Service d’estimation occupé, réessayez dans un instant' }, 429);
    if (e instanceof Anthropic.AuthenticationError) return json({ error: 'Estimation non configurée (clé API)' }, 500);
    if (e instanceof Anthropic.APIError) return json({ error: 'Estimation momentanément indisponible' }, 502);
    throw e;
  }
  if (!parsed) return json({ error: 'Estimation illisible, réessayez' }, 502);

  // Sanity limits: a city trip, at a believable average speed (5 to 60 km/h)
  const distance = Math.min(150, Math.max(0.5, Math.round(parsed.distance_km * 10) / 10));
  const minMinutes = Math.ceil((distance / 60) * 60);
  const maxMinutes = Math.ceil((distance / 5) * 60);
  const duration = Math.min(600, Math.max(3, minMinutes, Math.min(maxMinutes, Math.round(parsed.duration_minutes))));

  const estimate = {
    zone_a: zoneA,
    zone_b: zoneB,
    distance_km: distance,
    duration_minutes: duration,
    confidence: parsed.confidence,
    note: parsed.note.slice(0, 300),
    model: 'claude-opus-5-5',
  };
  const { data: saved, error: saveErr } = await admin.from('ride_estimates').upsert(estimate).select('*').single();
  if (saveErr) return json({ error: 'Enregistrement de l’estimation impossible' }, 500);
  return json({ estimate: saved, cached: false });
});
