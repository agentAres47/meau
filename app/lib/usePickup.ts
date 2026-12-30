import { useEffect, useState } from 'react';
import { decodeRoute, getEta, type Eta } from './maps';
import { pickupAt } from './format';

// When the driver reaches the passenger's stop, worked out from the start of the
// driver's route. Null until it is known.
// ponytail: ignores the time spent collecting other passengers on the way and
// where the driver really is; needs live location to do better.
export function usePickup(ride: {
  route?: string | null;
  lat?: number | null;
  lng?: number | null;
  departAt?: string | null;
  agreedAt?: string | null; // when they matched; leave out if they haven't yet
}): { at: Date; meters: number } | null {
  const { route, lat, lng, departAt, agreedAt } = ride;
  const [eta, setEta] = useState<Eta | null>(null);

  useEffect(() => {
    setEta(null);
    if (!route || lat == null || lng == null) return;
    const start = decodeRoute(route)[0];
    if (!start) return;
    let alive = true;
    getEta(start, { latitude: lat, longitude: lng }).then((e) => {
      if (alive) setEta(e);
    });
    return () => {
      alive = false;
    };
  }, [route, lat, lng]);

  if (!eta || !departAt) return null;
  return { at: pickupAt(departAt, eta.seconds, agreedAt ?? new Date()), meters: eta.meters };
}
