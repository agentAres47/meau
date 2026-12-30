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
