// Run: node lib/format.test.mjs
import assert from 'node:assert';
import { formatDepart, formatPickup, isUpcoming, pickupAt, ridesClash } from './format.ts';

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
const inMinutes = (m) => new Date(Date.now() + m * 60_000).toISOString();
assert.equal(isUpcoming(inMinutes(46)), true); // still a booking
assert.equal(isUpcoming(inMinutes(44)), false); // ride page
assert.equal(isUpcoming(inMinutes(-10)), false);
assert.equal(isUpcoming(null), false);
assert.equal(ridesClash(inMinutes(0), inMinutes(119)), true);
assert.equal(ridesClash(inMinutes(121), inMinutes(0)), false);
console.log('format checks passed');
