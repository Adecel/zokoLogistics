import { useCallback, useEffect, useState } from 'react';
import type { Role } from './admin/roles';
import { supabase } from './supabase';

// Service client: one conversation per client / driver with Zoko, handled by
// agents (admins see and answer everything agents do). Not the team's internal chat.

export type SupportMessage = {
  id: number;
  sender_id: string | null;
  sender_name: string | null;
  from_staff: boolean; // written by an agent / admin
  body: string;
  created_at: string;
};

export type SupportInboxItem = {
  id: string;
  user_id: string;
  full_name: string;
  role: Role;
  phone: string | null;
  last_body: string;
  last_at: string;
  last_from_staff: boolean;
  unread: number;
};

// Client / driver: my conversation with Zoko (created on first access)
export async function fetchMyConversation(): Promise<{ id: string; unread: number }> {
  const { data, error } = await supabase.rpc('support_my_conversation');
  const row = (data as { id: string; unread: number }[] | null)?.[0];
  if (error || !row) throw new Error('Impossible d’ouvrir la conversation. Vérifiez votre connexion.');
  return row;
}

export async function fetchThread(conversationId: string): Promise<SupportMessage[]> {
  const { data, error } = await supabase.rpc('support_thread', { p_conversation_id: conversationId });
  if (error) throw new Error('Impossible de charger les messages. Vérifiez votre connexion.');
  return data as SupportMessage[];
}

export async function sendSupportMessage(conversationId: string, body: string) {
  const { error } = await supabase.rpc('support_send', { p_conversation_id: conversationId, p_body: body.trim() });
  if (error) throw new Error('Message non envoyé. Vérifiez votre connexion.');
}

// Conversation read: badges refresh right away
const readListeners = new Set<() => void>();

export async function markSupportRead(conversationId: string) {
  await supabase.rpc('support_mark_read', { p_conversation_id: conversationId });
  readListeners.forEach((l) => l());
}

// Agents / admins
export async function fetchSupportInbox(): Promise<SupportInboxItem[]> {
  const { data, error } = await supabase.rpc('support_inbox');
  if (error) throw new Error('Impossible de charger les conversations. Vérifiez votre connexion.');
  return data as SupportInboxItem[];
}

export async function fetchSupportUnread(): Promise<{ messages: number; conversations: number }> {
  const { data, error } = await supabase.rpc('support_unread_total');
  if (error) throw new Error('Impossible de charger les messages non lus.');
  return (data as { messages: number; conversations: number }[])[0] ?? { messages: 0, conversations: 0 };
}

// Calls `onMessage` for every new support message I can see (RLS), live.
// With a conversation id, only that conversation.
export function useSupportMessagesLive(onMessage: () => void, conversationId?: string | null, enabled = true) {
  useEffect(() => {
    if (!enabled || conversationId === null) return;
    // Unique name: a reused name returns an already-subscribed channel
    const channel = supabase
      .channel(`support-messages:${Date.now()}:${Math.random().toString(36).slice(2)}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'support_messages',
          ...(conversationId ? { filter: `conversation_id=eq.${conversationId}` } : {}),
        },
        () => onMessage(),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [onMessage, conversationId, enabled]);
}

// Agents / admins: unread support messages, for the menu badge and the dashboard
export function useSupportUnread(enabled: boolean) {
  const [unread, setUnread] = useState({ messages: 0, conversations: 0 });
  const load = useCallback(() => {
    fetchSupportUnread().then(setUnread, () => {});
  }, []);
  useEffect(() => {
    if (!enabled) return;
    Promise.resolve().then(load);
    const timer = setInterval(load, 30_000);
    readListeners.add(load);
    return () => {
      clearInterval(timer);
      readListeners.delete(load);
    };
  }, [enabled, load]);
  useSupportMessagesLive(load, undefined, enabled);
  return { ...unread, refresh: load };
}

// "14:05" today, "05/12 14:05" before
export function chatTimeLabel(iso: string) {
  const d = new Date(iso);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return d.toDateString() === new Date().toDateString()
    ? hm
    : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${hm}`;
}
