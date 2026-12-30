import { supabase } from './supabase';
import { logDbError } from './dbError';
import type { Place } from './maps';
import { cancelMatch } from './match';
import { declineTarget, getIncoming, getMatchedPassengers } from './requests';
import { isUpcoming } from './format';

export type RideToken = {
  id: string;
  origin_label: string;
  dest_label: string;
  route_polyline: string;
  depart_at: string;
  seats_total: number;
  seats_left: number;
  price_per_seat: number;
  status: 'live' | 'matched' | 'expired' | 'cancelled';
  commute_routine_id: string | null;
};

// A daily routine's ride that nobody has joined. These are posted a day ahead,
// so they must not tie the driver down: only accepting a passenger does.
const isUnclaimedRoutine = (t: RideToken) => !!t.commute_routine_id && t.seats_left === t.seats_total;

// Keeps the driver in driver mode, with the other tabs locked. A ride for later
// is only a booking: it doesn't, until it is nearly time to leave.
export const locksDriver = (t: RideToken | null) => !!t && !isUnclaimedRoutine(t) && !isUpcoming(t.depart_at);

export type Vehicle = { id: string; type: 'car' | 'bike'; seats: number; make_model: string | null };

const ewkt = (p: Place) => `SRID=4326;POINT(${p.longitude} ${p.latitude})`;

export async function getMyVehicle(profileId: string): Promise<Vehicle | null> {
  const { data, error } = await supabase
    .from('vehicles')
    .select('id, type, seats, make_model')
    .eq('owner_id', profileId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  logDbError('getMyVehicle', error);
  if (error) throw new Error('Could not load your vehicle. Try again.');
  return (data as Vehicle) ?? null;
}

// `active` is the ride in progress; `upcoming` are the ones for later. The cold-start resume (lib/resume) and the driver
// tab-lock also key off this (through locksDriver), so a silent failure here quietly reopens the bug where a driver with a live
// ride relaunched onto Passenger with the other tabs unlocked.
export async function getMyRides(profileId: string): Promise<{ active: RideToken | null; upcoming: RideToken[] }> {
  const { data, error } = await supabase
    .from('ride_tokens')
    .select('id, origin_label, dest_label, route_polyline, depart_at, seats_total, seats_left, price_per_seat, status, commute_routine_id')
    .eq('driver_id', profileId)
    // A full ride changes to `matched` when its last seat is accepted, but it
    // is still the driver's active ride until every match is completed or the
    // driver cancels it. Cold-start restoration and the tab lock must include
    // both states.
    .in('status', ['live', 'matched'])
    .order('depart_at', { ascending: true });
  logDbError('getMyRides', error);
  if (error) throw new Error('Could not check your active ride.');
  const rides = (data as RideToken[]) ?? [];
  return {
    // The ride they are committed to, else a routine about to leave (so today's
    // can still be cancelled).
    active: rides.find(locksDriver) ?? rides.find((t) => !isUpcoming(t.depart_at)) ?? null,
    upcoming: rides.filter((t) => isUpcoming(t.depart_at) && !isUnclaimedRoutine(t)),
  };
}

export const getMyActiveToken = async (profileId: string) => (await getMyRides(profileId)).active;

export async function createRideToken(params: {
  driverId: string;
  vehicleId: string;
  origin: Place;
  dest: Place;
  routePolyline: string;
  departAt: Date;
  seats: number;
  pricePerSeat: number;
}): Promise<void> {
  const { error } = await supabase.from('ride_tokens').insert({
    driver_id: params.driverId,
    vehicle_id: params.vehicleId,
    origin_label: params.origin.label,
    origin: ewkt(params.origin),
    dest_label: params.dest.label,
    dest: ewkt(params.dest),
    route_polyline: params.routePolyline,
    depart_at: params.departAt.toISOString(),
    seats_total: params.seats,
    seats_left: params.seats,
    price_per_seat: params.pricePerSeat,
    status: 'live',
  });
  if (error) throw new Error('Could not post your ride. Try again.');
}

// Cancelling the token alone stranded everyone attached to it: matched
// passengers stayed matched to a dead ride and pending ones kept waiting, with
// no notice. Release them first through the RPCs that already notify them, then
// the token — if any step fails the ride is still active and Cancel can be
// tapped again.
// ponytail: several round trips, not one transaction. Move into a single
// cancel_ride_token RPC if partial cancels ever show up.
export async function cancelRideToken(tokenId: string, driverId: string): Promise<void> {
  const [passengers, incoming] = await Promise.all([getMatchedPassengers(tokenId), getIncoming(driverId)]);
  await Promise.all([
    ...passengers.map((p) => cancelMatch(p.match_id)),
    ...incoming.filter((i) => i.token_id === tokenId).map((i) => declineTarget(i.target_id)),
  ]);
  const { error } = await supabase
    .from('ride_tokens')
    .update({ status: 'cancelled' })
    .eq('id', tokenId);
  if (error) throw new Error('Could not cancel the ride. Try again.');
}
