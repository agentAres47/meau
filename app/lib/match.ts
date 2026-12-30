import { supabase, subscribeRows } from './supabase';
import { logDbError } from './dbError';
import { isUpcoming } from './format';

export type MatchStatus = {
  kind: 'ride' | 'autopool';
  my_role: 'driver' | 'passenger' | 'pooler';
  other_id: string;
  other_name: string | null;
  other_photo: string | null;
  other_role: 'driver' | 'passenger' | 'pooler';
  vehicle_type: 'car' | 'bike' | null;
  vehicle_seats_total: number | null;
  seats_occupied: number;
  my_seat_index: number | null;
  origin_label: string | null;
  dest_label: string | null;
  route_polyline: string | null;
  depart_at: string | null;
  price_per_seat: number | null;
  pickup_label: string | null;
  drop_label: string | null;
  pickup_lng: number | null;
  pickup_lat: number | null;
  drop_lng: number | null;
  drop_lat: number | null;
  ride_request_id: string | null;
  request_status: 'searching' | 'matched' | 'cancelled' | 'expired' | null;
  completed_at: string | null;
  matched_at: string | null;
};

export async function getMatchStatus(matchId: string): Promise<MatchStatus | null> {
  const [{ data, error }, match] = await Promise.all([
    supabase.rpc('match_status', { p_match_id: matchId }),
    supabase.from('matches').select('created_at').eq('id', matchId).maybeSingle(),
  ]);
  // The other person deleted their account, which removes the ride with it.
  if (error?.message.includes('match_not_found')) return null;
  logDbError('match_status', error);
  if (error) throw new Error('Could not load this ride.');
  if (!data?.[0]) return null;
  // Only the pickup time needs this, so a failed read isn't worth an error.
  return { ...data[0], matched_at: match.data?.created_at ?? null } as MatchStatus;
}

export type BookedRide = MatchStatus & { match_id: string };

// The passenger's accepted rides that are still for later. Only people on a match
// can read it, so no filter by person is needed.
export async function getBookedRides(): Promise<BookedRide[]> {
  const { data, error } = await supabase
    .from('matches')
    .select('id, ride_requests!inner(status)')
    .eq('ride_requests.status', 'matched')
    .eq('kind', 'ride')
    .eq('status', 'active')
    .is('completed_at', null)
    .order('created_at', { ascending: false })
    .limit(20);
  logDbError('getBookedRides', error);
  if (error) throw new Error('Could not load your booked rides.');
  const rides = await Promise.all(
    data.map(async ({ id }) => {
      const status = await getMatchStatus(id as string);
      return status && { ...status, match_id: id as string };
    })
  );
  return rides
    .filter((r): r is BookedRide => r?.my_role === 'passenger' && r.request_status === 'matched' && isUpcoming(r.depart_at))
    .sort((a, b) => a.depart_at!.localeCompare(b.depart_at!));
}

// Disbands THIS match only (other passengers matched to the same driver
// token, if any, are unaffected) and gives the driver's seat back.
export async function cancelMatch(matchId: string): Promise<void> {
  const { error } = await supabase.rpc('cancel_match', { p_match_id: matchId });
  if (error) throw new Error(error.message);
}

// F8 — ride completion + history. Manual end only (ponytail: no auto-complete
// timeout yet; add via expire_stale_rows if rides get stuck). Ratings were
// removed — the rate screen's post-ride navigation was never reliable.
export async function endRide(matchId: string): Promise<void> {
  const { error } = await supabase.rpc('end_ride', { p_match_id: matchId });
  if (error) throw new Error(error.message);
}

export type HistoryEntry = {
  match_id: string;
  kind: 'ride' | 'autopool';
  other_name: string | null;
  other_photo: string | null;
  origin_label: string;
  dest_label: string;
  fare: number | null;
  route_code: string | null; // autopool only — client resolves label/fare (see PRESET_ROUTES)
  pool_size: number;
  when_at: string;
  completed: boolean;
};

export async function getRideHistory(): Promise<HistoryEntry[]> {
  const { data, error } = await supabase.rpc('my_ride_history');
  if (error) throw new Error(error.message);
  return (data as HistoryEntry[]) ?? [];
}

// #13 — the passenger's offered price is the agreed fare. Readable by either
// participant via a security-definer fn (see migration 0022).
export async function getMatchOfferedPrice(matchId: string): Promise<number | null> {
  const { data, error } = await supabase.rpc('match_offered_price', { p_match_id: matchId });
  logDbError('match_offered_price', error);
  return (data as number | null) ?? null;
}

// Finished (someone tapped End ride), disbanded (someone left the pool), or gone
// (the other person deleted their account).
// Plain select — RLS matches_participant_select already permits this.
export async function isMatchOver(matchId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('matches')
    .select('status, completed_at')
    .eq('id', matchId)
    .maybeSingle();
  if (error) throw new Error('Could not check this ride.');
  return !data || !!data.completed_at || data.status === 'disbanded';
}

// Realtime on a match row (fires on completed_at set) — used so the party who
// didn't tap "End ride" leaves the ride view live, no refresh needed.
export function subscribeMatch(matchId: string, onChange: () => void): () => void {
  return subscribeRows(`match-${matchId}`, { event: 'UPDATE', table: 'matches', filter: `id=eq.${matchId}` }, onChange);
}
