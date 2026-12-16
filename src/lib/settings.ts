import { offsetMinutes } from '../constants/dates';
import { NOT_CONFIGURED } from './catalog';
import { createCachedQuery } from './cached-query';
import { isSupabaseConfigured, supabase } from './supabase';

// Every value here comes from the app_settings table (is_public = true).
// The defaults only fill a key that is missing from the database.
export type Settings = {
  city: string;
  timezone: string;
  utc_offset: string;
  currency_label: string;
  support_phone: string;
  support_whatsapp: string;
  min_days_ahead: number;
  max_days_ahead: number;
  booking_hours: { start: string; end: string; step_minutes: number };
  included_fuel_liters: number;
  free_cancel_until_days_before: number;
  same_day_cancel_refund_pct: number;
  welcome_tagline: string;
  home_subtitle: string;
  home_banner: { title: string; subtitle: string };
  pricing_note: string;
  booking_conditions: string[];
  payment_methods: PaymentMethodSetting[];
  payment_note: string;
  rides_enabled: boolean;
  night_hours: { start: string; end: string }; // e.g. 22:00 → 06:00 (may cross midnight)
  night_notice: string;
  ride_pickup_minutes: number;
  ride_ai_estimates_enabled: boolean;
  ride_late_cancel_penalty: number; // FCFA added to the next ride after a late cancellation
  ride_late_cancel_minutes: number; // late = driver this many minutes away or less (or arrived)
  ride_max_pickup_minutes: number; // immediate ride refused when the closest free vehicle is farther (minutes)
  public_web_url: string;
  partners_enabled: boolean;
  partner_share_pct_owner_drives: number;
  partner_share_pct_zoko_drives: number;
  partner_fee_note: string;
};

export type PaymentMethodKey = 'cash' | 'airtel_money' | 'mtn_mobile_money' | 'bank_transfer';

export type PaymentMethodSetting = {
  method: PaymentMethodKey;
  label: string;
  enabled: boolean;
  account_name: string;
  account_number: string;
  bank_name?: string;
  instructions: string;
};

const DEFAULTS: Settings = {
  city: '',
  timezone: 'Africa/Brazzaville',
  utc_offset: '+01:00',
  currency_label: 'FCFA',
  support_phone: '',
  support_whatsapp: '',
  min_days_ahead: 1,
  max_days_ahead: 30,
  booking_hours: { start: '00:00', end: '23:30', step_minutes: 30 },
  included_fuel_liters: 0,
  free_cancel_until_days_before: 1,
  same_day_cancel_refund_pct: 0,
  welcome_tagline: '',
  home_subtitle: '',
  home_banner: { title: '', subtitle: '' },
  pricing_note: '',
  booking_conditions: [],
  payment_methods: [],
  payment_note: '',
  rides_enabled: false,
  night_hours: { start: '22:00', end: '06:00' },
  night_notice:
    'Il est tard : moins de chauffeurs sont disponibles à cette heure. La confirmation peut prendre un peu plus de temps, nous cherchons le prochain chauffeur disponible et vous prévenons dès qu’il est attribué.',
  ride_pickup_minutes: 20,
  ride_ai_estimates_enabled: true,
  ride_late_cancel_penalty: 500,
  ride_late_cancel_minutes: 5,
  ride_max_pickup_minutes: 15,
  public_web_url: 'https://zoko.expo.app',
  partners_enabled: false,
  partner_share_pct_owner_drives: 0,
  partner_share_pct_zoko_drives: 0,
  partner_fee_note: '',
};

async function fetchSettings(): Promise<Settings> {
  if (!isSupabaseConfigured) throw new Error(NOT_CONFIGURED);
  const { data, error } = await supabase.from('app_settings').select('key, value').eq('is_public', true);
  if (error) throw new Error('Impossible de charger les paramètres. Vérifiez votre connexion.');
  const settings: Record<string, unknown> = { ...DEFAULTS };
  for (const row of data as { key: string; value: unknown }[]) settings[row.key] = row.value;
  return settings as Settings;
}

const settings = createCachedQuery(fetchSettings);

export function useSettings() {
  const { data, ...rest } = settings.useQuery();
  return { settings: data, ...rest };
}

// Cash accepted? (Paramètres > Paiement > Espèces). When off, rides are paid in the app.
export function cashEnabled(settings: Pick<Settings, 'payment_methods'> | null | undefined) {
  return !!settings?.payment_methods.some((m) => m.method === 'cash' && m.enabled);
}

// Night (Paramètres > Nuit): rides and rentals stay open, but the client is told
// that finding a driver can take longer. "HH:MM" in the company's time zone.
export function isNightTime(time: string, night: Settings['night_hours'] | null | undefined) {
  if (!night?.start || !night?.end || night.start === night.end) return false;
  return night.start < night.end ? time >= night.start && time < night.end : time >= night.start || time < night.end;
}

// Is this moment (ISO timestamp, or now) at night, in the company's time zone?
export function isNightAt(settings: Pick<Settings, 'night_hours' | 'utc_offset'>, iso?: string | null) {
  const ms = (iso ? new Date(iso).getTime() : Date.now()) + offsetMinutes(settings.utc_offset) * 60_000;
  const d = new Date(ms);
  const time = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  return isNightTime(time, settings.night_hours);
}
