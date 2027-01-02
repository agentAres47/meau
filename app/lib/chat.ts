import { supabase, subscribeRows } from './supabase';
import { logDbError } from './dbError';
import { formatDepart } from './format';
import { getMatchOfferedPrice, getMatchStatus } from './match';

export type ChatMeta = {
  kind: 'ride' | 'autopool';
  other_id: string;
  other_name: string | null;
  other_photo: string | null;
  other_role: 'driver' | 'passenger' | 'pooler' | null;
  origin_label: string | null;
  dest_label: string | null;
  depart_at: string | null;
  fare: number | null; // agreed fare = the passenger's offer, as on the matched screen
};

export type Message = {
  id: string;
  sender_id: string;
  body: string;
  kind: 'text' | 'system' | 'structured';
  created_at: string;
};

export async function getChatMeta(matchId: string): Promise<ChatMeta | null> {
  const { data, error } = await supabase.rpc('match_chat_meta', { p_match_id: matchId });
  logDbError('match_chat_meta', error);
  if (error) throw new Error('Could not open this chat.');
  const row = data?.[0];
  if (!row) return null;
  if (row.kind !== 'ride') return { ...row, fare: null } as ChatMeta;
  const [fare, ride] = await Promise.all([
    getMatchOfferedPrice(matchId),
    getMatchStatus(matchId).catch(() => null), // the chat still opens without it
  ]);
  // The passenger's own pickup and drop, not where the driver's trip starts and ends.
  return {
    ...row,
    fare,
    origin_label: ride?.pickup_label ?? row.origin_label,
    dest_label: ride?.drop_label ?? row.dest_label,
  } as ChatMeta;
}

export function matchSummary(meta: ChatMeta): string {
  if (meta.origin_label && meta.dest_label) {
    const when = meta.depart_at ? formatDepart(meta.depart_at) : 'soon';
    const fare = meta.fare != null ? ` Fare ₹${meta.fare}.` : '';
    return `You matched for ${meta.origin_label} → ${meta.dest_label} at ${when}.${fare}`;
  }
  return 'You matched! Say hi 👋';
}

export async function getMessages(matchId: string): Promise<Message[]> {
  const { data, error } = await supabase
    .from('messages')
    .select('id, sender_id, body, kind, created_at')
    .eq('match_id', matchId)
    .order('created_at', { ascending: true });
  logDbError('getMessages', error);
  if (error) throw new Error('Could not load messages.');
  return (data as Message[]) ?? [];
}

export async function sendMessage(
  matchId: string,
  senderId: string,
  body: string,
  kind: 'text' | 'structured' = 'text'
): Promise<void> {
  const { error } = await supabase
    .from('messages')
    .insert({ match_id: matchId, sender_id: senderId, body, kind });
  if (error) throw new Error(error.message);
}

// Insert the one system summary if it isn't there yet. The partial unique index
// (migration 0007) makes a concurrent double-open a no-op (23505 → ignore).
// Best-effort: a missing summary line must not stop someone opening the chat.
export async function ensureSystemMessage(matchId: string, senderId: string, body: string): Promise<void> {
  const { error } = await supabase
    .from('messages')
    .insert({ match_id: matchId, sender_id: senderId, body, kind: 'system' });
  if (error?.code !== '23505') logDbError('ensureSystemMessage', error);
}

// Realtime: new messages in this match -> callback (refetch).
// ponytail: refetches the whole thread per message; fetch only newer rows if
// chats ever outgrow a single ride's worth of coordination.
export function subscribeMessages(matchId: string, onChange: () => unknown): () => void {
  return subscribeRows(`messages-${matchId}`, { event: 'INSERT', table: 'messages', filter: `match_id=eq.${matchId}` }, onChange);
}
