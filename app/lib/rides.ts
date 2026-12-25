import { supabase } from './supabase';
import { logDbError } from './dbError';
import type { Place } from './maps';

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
};

export type Vehicle = { id: string; type: 'car' | 'bike'; seats: number; make_model: string | null };

const ewkt = (p: Place) => `SRID=4326;POINT(${p.longitude} ${p.latitude})`;

export async function getMyVehicle(profileId: string): Promise<Vehicle | null> {
  const { data } = await supabase
    .from('vehicles')
    .select('id, type, seats, make_model')
    .eq('owner_id', profileId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as Vehicle) ?? null;
}

// Both the cold-start resume (lib/resume) and the driver tab-lock key off this,
// so a silent failure here quietly reopens the bug where a driver with a live
// ride relaunched onto Passenger with the other tabs unlocked.
export async function getMyActiveToken(profileId: string): Promise<RideToken | null> {
  const { data, error } = await supabase
    .from('ride_tokens')
    .select('id, origin_label, dest_label, route_polyline, depart_at, seats_total, seats_left, price_per_seat, status')
    .eq('driver_id', profileId)
    // A full ride changes to `matched` when its last seat is accepted, but it
    // is still the driver's active ride until every match is completed or the
    // driver cancels it. Cold-start restoration and the tab lock must include
    // both states.
    .in('status', ['live', 'matched'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  logDbError('getMyActiveToken', error);
  if (error) throw new Error('Could not check your active ride.');
  return (data as RideToken) ?? null;
}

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

export async function cancelRideToken(tokenId: string): Promise<void> {
  const { error } = await supabase
    .from('ride_tokens')
    .update({ status: 'cancelled' })
    .eq('id', tokenId);
  if (error) throw new Error('Could not cancel the ride. Try again.');
}
