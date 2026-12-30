// Run: node lib/format.test.mjs
import assert from 'node:assert';
import { formatDepart, formatPickup, pickupAt } from './format.ts';

const iso = (d) => d.toISOString();
// Booked ahead: counts from when the driver leaves.
assert.equal(iso(pickupAt('2027-01-05T03:30:00Z', 720, '2027-01-04T10:00:00Z')), '2027-01-05T03:42:00.000Z');
// Joined a "now" ride 15 minutes late: counts from the match, never in the past.
assert.equal(iso(pickupAt('2027-01-05T03:30:00Z', 720, '2027-01-05T03:45:00Z')), '2027-01-05T03:57:00.000Z');

const today = new Date();
today.setHours(9, 17, 0, 0);
assert.match(formatDepart(today), /^Today, 0?9:17/);
assert.match(formatPickup({ at: today, meters: 1840 }), /^Pickup: Today, ~0?9:17/);
assert.match(formatPickup({ at: today, meters: 1840 }, true), /· 1\.8 km$/);
assert.doesNotMatch(formatPickup({ at: today, meters: 20 }, true), /km/); // picked up where the driver starts
console.log('format checks passed');
