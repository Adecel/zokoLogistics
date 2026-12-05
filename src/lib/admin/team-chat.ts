import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../supabase';
import type { Role } from './roles';

// Team directory (with presence) and internal chat of the dashboard.
// channel = 'general' (toute l'équipe) or the id of the other member (private).

export type TeamPerson = {
  id: string;
  full_name: string;
  role: Role;
  phone: string | null;
  email: string | null;
  avatar_url: string | null;
  last_seen_at: string | null;
};

export type TeamMessage = { id: number; sender_id: string; recipient_id: string | null; body: string; created_at: string };

export type ChatSummary = { channel: string; last_body: string; last_at: string; last_sender_id: string; unread: number };

export const GENERAL = 'general';

export async function fetchTeamDirectory(): Promise<TeamPerson[]> {
  const { data, error } = await supabase.rpc('team_directory');
  if (error) throw new Error('Impossible de charger l’équipe. Vérifiez votre connexion.');
  return data as TeamPerson[];
}

export async function fetchChatSummary(): Promise<ChatSummary[]> {
  const { data, error } = await supabase.rpc('team_chat_summary');
  if (error) throw new Error('Impossible de charger les conversations. Vérifiez votre connexion.');
  return data as ChatSummary[];
}

export async function fetchMessages(channel: string, me: string): Promise<TeamMessage[]> {
  let q = supabase.from('team_messages').select('id, sender_id, recipient_id, body, created_at');
  q =
    channel === GENERAL
      ? q.is('recipient_id', null)
      : q.or(`and(sender_id.eq.${me},recipient_id.eq.${channel}),and(sender_id.eq.${channel},recipient_id.eq.${me})`);
  const { data, error } = await q.order('created_at', { ascending: false }).limit(200);
  if (error) throw new Error('Impossible de charger les messages. Vérifiez votre connexion.');
  return (data as TeamMessage[]).reverse();
}

export async function sendMessage(channel: string, me: string, body: string) {
  const { error } = await supabase
    .from('team_messages')
    .insert({ sender_id: me, recipient_id: channel === GENERAL ? null : channel, body: body.trim() });
  if (error) throw new Error('Message non envoyé. Vérifiez votre connexion.');
}

// Conversation read: the menu badge refreshes right away
const readListeners = new Set<() => void>();

export async function markRead(channel: string) {
  await supabase.rpc('team_chat_mark_read', { p_channel: channel });
  readListeners.forEach((l) => l());
}

// Calls `onMessage` for every new message I can see (RLS), live
export function useTeamMessagesLive(onMessage: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    // Unique name: a reused name returns an already-subscribed channel
    const channel = supabase
      .channel(`team-messages:${Date.now()}:${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'team_messages' }, () => onMessage())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [onMessage, enabled]);
}

// Unread messages, for the badge in the menu
export function useTeamChatUnread(enabled: boolean) {
  const [unread, setUnread] = useState(0);
  const load = useCallback(() => {
    fetchChatSummary().then(
      (s) => setUnread(s.reduce((n, c) => n + c.unread, 0)),
      () => {},
    );
  }, []);
  useEffect(() => {
    if (!enabled) return;
    load();
    const timer = setInterval(load, 30_000);
    readListeners.add(load);
    return () => {
      clearInterval(timer);
      readListeners.delete(load);
    };
  }, [enabled, load]);
  useTeamMessagesLive(load, enabled);
  return { unread, refresh: load };
}
