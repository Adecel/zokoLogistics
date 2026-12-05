import { useEffect } from 'react';
import { supabase } from '../supabase';

// Team presence: the open dashboard says "I'm here" every minute (profiles.last_seen_at).
// Green = here now, yellow = seen less than an hour ago, red = more than an hour (or never).

export type TeamMember = {
  id: string;
  full_name: string;
  role: 'accountant' | 'admin';
  phone: string | null;
  last_seen_at: string | null;
};

export type PresenceTone = 'online' | 'recent' | 'away';

const HEARTBEAT_MS = 60_000;
const ONLINE_MS = 3 * 60_000; // missed up to two heartbeats
const RECENT_MS = 60 * 60_000;

export const PRESENCE_COLORS: Record<PresenceTone, string> = { online: '#22A55B', recent: '#F59E0B', away: '#E5484D' };

export function presenceOf(lastSeen: string | null, now = Date.now()): { tone: PresenceTone; label: string } {
  if (!lastSeen) return { tone: 'away', label: 'Jamais connecté au tableau de bord' };
  const ago = now - new Date(lastSeen).getTime();
  if (ago < ONLINE_MS) return { tone: 'online', label: 'Disponible maintenant' };
  const min = Math.round(ago / 60_000);
  if (ago < RECENT_MS) return { tone: 'recent', label: `Vu il y a ${min} min` };
  const h = Math.round(min / 60);
  return { tone: 'away', label: h < 24 ? `Vu il y a ${h} h` : `Vu il y a ${Math.round(h / 24)} j` };
}

export async function fetchTeamPresence(): Promise<TeamMember[]> {
  const { data, error } = await supabase.rpc('team_presence');
  if (error) throw new Error('Impossible de charger l’équipe. Vérifiez votre connexion.');
  return data as TeamMember[];
}

// Keep "last seen" fresh while the dashboard is open
export function usePresenceHeartbeat(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const beat = () => {
      supabase.rpc('touch_presence').then(() => {});
    };
    beat();
    const timer = setInterval(beat, HEARTBEAT_MS);
    return () => clearInterval(timer);
  }, [enabled]);
}
