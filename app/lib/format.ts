export function formatDepart(input: Date | string, approx = ''): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const day =
    d.toDateString() === now.toDateString()
      ? 'Today'
      : d.toDateString() === tomorrow.toDateString()
        ? 'Tomorrow'
        : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  return `${day}, ${approx}${time}`;
}

// A ride is only a booking until 45 minutes before it leaves (the same moment a
// daily routine reminds its driver). Then it is the ride in progress.
export const rideOpensAt = (departAt: string): number => new Date(departAt).getTime() - 45 * 60_000;
export const isUpcoming = (departAt: string | null | undefined): boolean =>
  !!departAt && rideOpensAt(departAt) > Date.now();

// Two rides this close together can't both be made (0040 uses the same 2 hours).
export const ridesClash = (a: Date | string, b: Date | string): boolean =>
  Math.abs(new Date(a).getTime() - new Date(b).getTime()) < 2 * 60 * 60_000;

// The driver leaves at departAt, or when the match was agreed if that is later (a
// "now" ride can be joined up to 30 minutes after it was posted).
export function pickupAt(departAt: string, driveSeconds: number, agreedAt: Date | string): Date {
  const leaves = Math.max(new Date(departAt).getTime(), new Date(agreedAt).getTime());
  return new Date(leaves + driveSeconds * 1000);
}

// "Pickup: Today, ~9:17 AM". The "~" carries the estimate.
export function formatPickup(pickup: { at: Date; meters: number }, withDistance = false): string {
  const distance = withDistance && pickup.meters >= 100 ? ` · ${(pickup.meters / 1000).toFixed(1)} km` : '';
  return `Pickup: ${formatDepart(pickup.at, '~')}${distance}`;
}
