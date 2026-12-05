// Tests for the pure rules in app/logic.js. Written before the implementation.
// Every time below is built from an explicit UTC instant so the tests do not depend on the machine's time zone.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DAYS,
  pacificParts,
  pacificToEpoch,
  parseHM,
  addDays,
  windowStatus,
  venueStatus,
  itemDiscount,
  venueDiscount,
  cheapestPrice,
  priceTier,
  distanceMiles,
  filterVenues,
  sortVenues,
  liveCountsBySlot,
  formatDuration,
  formatDistance,
} from '../app/logic.js';

const utc = (s) => Date.parse(s);
const MIN = 60_000;

// Reference instants (Pacific wall clock in the comment).
const TUE_1600 = utc('2026-12-02T00:00:00Z'); // Tue 2026-12-01 16:00 PST
const TUE_1000 = utc('2026-12-01T18:00:00Z'); // Tue 10:00 PST
const TUE_1900 = utc('2026-12-02T03:00:00Z'); // Tue 19:00 PST
const FRI_1900 = utc('2026-12-05T03:00:00Z'); // Fri 2026-12-04 19:00 PST
const FRI_2300 = utc('2026-12-05T07:00:00Z'); // Fri 23:00 PST
const SAT_0030 = utc('2026-12-05T08:30:00Z'); // Sat 2026-12-05 00:30 PST
const SAT_0100 = utc('2026-12-05T09:00:00Z'); // Sat 01:00 PST
const FRI_0030 = utc('2026-12-04T08:30:00Z'); // Fri 00:30 PST (Thursday night)
const SAT_2300 = utc('2026-12-06T07:00:00Z'); // Sat 23:00 PST

const weekdays = { days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '15:00', end: '18:00' };
const fridayLate = { days: ['fri'], start: '22:00', end: '01:00' };

// ---------- time zone ----------

test('DAYS starts on Sunday so it lines up with Date#getDay', () => {
  assert.deepEqual(DAYS, ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
});

test('pacificParts reads a winter instant as Pacific standard time', () => {
  assert.deepEqual(pacificParts(TUE_1600), {
    year: 2026, month: 12, day: 1, dow: 2, minutes: 16 * 60, second: 0,
  });
});

test('pacificParts reads a summer instant as Pacific daylight time', () => {
  const p = pacificParts(utc('2027-07-01T19:30:15Z'));
  assert.deepEqual(p, { year: 2027, month: 7, day: 1, dow: 4, minutes: 12 * 60 + 30, second: 15 });
});

test('pacificParts rolls the date back when UTC is already tomorrow', () => {
  const p = pacificParts(utc('2027-01-01T05:00:00Z')); // Dec 31, 21:00 PST
  assert.equal(p.year, 2026);
  assert.equal(p.month, 12);
  assert.equal(p.day, 31);
});

test('pacificToEpoch turns a winter wall clock into the right instant', () => {
  assert.equal(pacificToEpoch({ year: 2026, month: 12, day: 1, minutes: 16 * 60 }), TUE_1600);
});

test('pacificToEpoch turns a summer wall clock into the right instant', () => {
  assert.equal(
    pacificToEpoch({ year: 2027, month: 7, day: 1, minutes: 12 * 60 + 30 }),
    utc('2027-07-01T19:30:00Z'),
  );
});

test('pacificToEpoch moves a time skipped by spring-forward to after the jump', () => {
  // 2027-03-14 02:30 does not exist; clocks go 01:59 PST -> 03:00 PDT.
  assert.equal(
    pacificToEpoch({ year: 2027, month: 3, day: 14, minutes: 2 * 60 + 30 }),
    utc('2027-03-14T10:30:00Z'), // 03:30 PDT
  );
});

test('pacificToEpoch picks the first of the two 01:30s on the fall-back night', () => {
  assert.equal(
    pacificToEpoch({ year: 2027, month: 11, day: 7, minutes: 90 }),
    utc('2027-11-07T08:30:00Z'), // 01:30 PDT, before the clocks go back
  );
});

test('parseHM reads HH:MM as minutes after midnight', () => {
  assert.equal(parseHM('00:00'), 0);
  assert.equal(parseHM('15:30'), 930);
  assert.equal(parseHM('23:59'), 1439);
});

test('addDays crosses a month and a year end', () => {
  assert.deepEqual(addDays({ year: 2026, month: 12, day: 31 }, 1), { year: 2027, month: 1, day: 1 });
  assert.deepEqual(addDays({ year: 2027, month: 3, day: 1 }, -1), { year: 2027, month: 2, day: 28 });
});

// ---------- is it live ----------

test('a weekday window is live in the middle of it', () => {
  assert.equal(windowStatus(weekdays, TUE_1600).live, true);
});

test('a window is live on its first minute and over on its end minute', () => {
  const start = utc('2026-12-01T23:00:00Z'); // Tue 15:00
  const lastMinute = utc('2026-12-02T01:59:00Z'); // Tue 17:59
  const end = utc('2026-12-02T02:00:00Z'); // Tue 18:00
  assert.equal(windowStatus(weekdays, start).live, true);
  assert.equal(windowStatus(weekdays, lastMinute).live, true);
  assert.equal(windowStatus(weekdays, end).live, false);
});

test('a weekday window is not live at the same hour on Saturday', () => {
  const sat1600 = utc('2026-12-06T00:00:00Z'); // Sat 2026-12-05 16:00 PST
  assert.equal(windowStatus(weekdays, sat1600).live, false);
});

test('a live window reports when it ends', () => {
  const s = windowStatus(weekdays, TUE_1600);
  assert.equal(s.endsAt, utc('2026-12-02T02:00:00Z'));
});

test('a window that crosses midnight is live late on its own day', () => {
  assert.equal(windowStatus(fridayLate, FRI_2300).live, true);
});

test('a window that crosses midnight is still live after midnight, on the next calendar day', () => {
  const s = windowStatus(fridayLate, SAT_0030);
  assert.equal(s.live, true);
  assert.equal(s.endsAt, SAT_0100);
});

test('a window that crosses midnight ends at its end time', () => {
  assert.equal(windowStatus(fridayLate, SAT_0100).live, false);
});

test('the early-morning tail belongs to the listed day, not the day before it', () => {
  // Friday 00:30 is Thursday night. Thursday is not listed, so it is not live.
  assert.equal(windowStatus(fridayLate, FRI_0030).live, false);
});

test('a Friday-night window is not live on Saturday night', () => {
  assert.equal(windowStatus(fridayLate, SAT_2300).live, false);
});

test('a late window reports its end on the next calendar day', () => {
  assert.equal(windowStatus(fridayLate, FRI_2300).endsAt, SAT_0100);
});

test('a Saturday-night window is live early Sunday, across the week boundary', () => {
  const satLate = { days: ['sat'], start: '22:00', end: '02:00' };
  const sun0100 = utc('2026-12-06T09:00:00Z'); // Sun 01:00 PST
  const s = windowStatus(satLate, sun0100);
  assert.equal(s.live, true);
  assert.equal(s.endsAt, utc('2026-12-06T10:00:00Z')); // Sun 02:00
});

test('a window ending at midnight is live at 23:59 and over at 00:00', () => {
  const tilMidnight = { days: ['mon'], start: '20:00', end: '00:00' };
  const mon2359 = utc('2026-12-01T07:59:00Z'); // Mon 2026-11-30 23:59 PST
  const tue0000 = utc('2026-12-01T08:00:00Z'); // Tue 00:00 PST
  assert.equal(windowStatus(tilMidnight, mon2359).live, true);
  assert.equal(windowStatus(tilMidnight, mon2359).endsAt, tue0000);
  assert.equal(windowStatus(tilMidnight, tue0000).live, false);
});

// ---------- what starts next ----------

test('before today\'s window, the next start is later today', () => {
  const s = windowStatus(weekdays, TUE_1000);
  assert.equal(s.live, false);
  assert.equal(s.nextStartAt, utc('2026-12-01T23:00:00Z')); // Tue 15:00
});

test('after today\'s window, the next start is tomorrow', () => {
  const s = windowStatus(weekdays, TUE_1900);
  assert.equal(s.nextStartAt, utc('2026-12-02T23:00:00Z')); // Wed 15:00
});

test('after Friday\'s window, the next start skips the weekend', () => {
  const s = windowStatus(weekdays, FRI_1900);
  assert.equal(s.nextStartAt, utc('2026-12-07T23:00:00Z')); // Mon 2026-12-07 15:00
});

test('a once-a-week window that just ended next starts seven days later', () => {
  const mondays = { days: ['mon'], start: '17:00', end: '19:00' };
  const mon1930 = utc('2026-12-01T03:30:00Z'); // Mon 2026-11-30 19:30 PST
  assert.equal(windowStatus(mondays, mon1930).nextStartAt, utc('2026-12-08T01:00:00Z')); // Mon Dec 7 17:00
});

test('while live, the next start is the following occurrence, not this one', () => {
  const s = windowStatus(weekdays, TUE_1600);
  assert.equal(s.nextStartAt, utc('2026-12-02T23:00:00Z')); // Wed 15:00
});

// ---------- daylight saving ----------

test('spring forward: the wait until Sunday 15:00 is an hour shorter than the clocks suggest', () => {
  const sundays = { days: ['sun'], start: '15:00', end: '18:00' };
  const sat2300 = utc('2027-03-14T07:00:00Z'); // Sat 2027-03-13 23:00 PST
  const s = windowStatus(sundays, sat2300);
  assert.equal(s.nextStartAt, utc('2027-03-14T22:00:00Z')); // Sun 15:00 PDT
  assert.equal((s.nextStartAt - sat2300) / MIN, 15 * 60);
});

test('fall back: the wait until Sunday 15:00 is an hour longer than the clocks suggest', () => {
  const sundays = { days: ['sun'], start: '15:00', end: '18:00' };
  const sat2300 = utc('2027-11-07T06:00:00Z'); // Sat 2027-11-06 23:00 PDT
  const s = windowStatus(sundays, sat2300);
  assert.equal(s.nextStartAt, utc('2027-11-07T23:00:00Z')); // Sun 15:00 PST
  assert.equal((s.nextStartAt - sat2300) / MIN, 17 * 60);
});

test('fall back: in the repeated hour a late window is still live and its end is ahead of now', () => {
  const satLate = { days: ['sat'], start: '22:00', end: '01:30' };
  const second0115 = utc('2027-11-07T09:15:00Z'); // the second 01:15, now PST
  const s = windowStatus(satLate, second0115);
  assert.equal(s.live, true);
  assert.equal((s.endsAt - second0115) / MIN, 15);
});

test('spring forward: a window ending inside the skipped hour ends at the jump', () => {
  const sunEarly = { days: ['sun'], start: '01:00', end: '02:30' };
  const sun0130 = utc('2027-03-14T09:30:00Z'); // 01:30 PST, half an hour before the jump
  const s = windowStatus(sunEarly, sun0130);
  assert.equal(s.live, true);
  // 02:30 does not exist; the wall clock next reads 03:00, by which time the window is over.
  assert.equal(windowStatus(sunEarly, utc('2027-03-14T10:00:00Z')).live, false);
  assert.ok(s.endsAt > sun0130);
});

test('a window keeps working in summer time', () => {
  const thu1600pdt = utc('2027-07-01T23:00:00Z'); // Thu 16:00 PDT
  const s = windowStatus(weekdays, thu1600pdt);
  assert.equal(s.live, true);
  assert.equal(s.endsAt, utc('2027-07-02T01:00:00Z')); // 18:00 PDT
});

// ---------- venue status ----------

const venue = (over = {}) => ({
  id: 'v', name: 'V', lat: 37.78, lng: -122.41, cuisine: 'Mexican',
  windows: [weekdays], deals: [], ...over,
});

test('a venue is live when any of its windows is live', () => {
  const v = venue({ windows: [{ days: ['sat'], start: '12:00', end: '14:00' }, weekdays] });
  const s = venueStatus(v, TUE_1600);
  assert.equal(s.live, true);
  assert.equal(s.endsInMin, 120);
  assert.deepEqual(s.window, weekdays);
});

test('a venue that is not live reports the soonest start across its windows', () => {
  const late = { days: ['tue'], start: '21:00', end: '23:00' };
  const v = venue({ windows: [weekdays, late] });
  const s = venueStatus(v, TUE_1900);
  assert.equal(s.live, false);
  assert.equal(s.startsInMin, 120);
  assert.deepEqual(s.window, late);
});

test('back-to-back windows report the end of the later one while live', () => {
  const a = { days: ['tue'], start: '15:00', end: '17:00' };
  const b = { days: ['tue'], start: '16:00', end: '19:00' };
  const s = venueStatus(venue({ windows: [a, b] }), TUE_1600);
  assert.equal(s.endsInMin, 180);
});

test('a venue with no windows is never live and has no next start', () => {
  const s = venueStatus(venue({ windows: [] }), TUE_1600);
  assert.equal(s.live, false);
  assert.equal(s.nextStartAt, null);
  assert.equal(s.startsInMin, null);
});

// ---------- discount ----------

test('discount is worked out from the two published prices', () => {
  assert.deepEqual(itemDiscount({ hh_price: 8, regular_price: 14 }), { pct: 43, basis: 'prices', saves: 6 });
});

test('discount is unknown when the regular price is not published', () => {
  assert.deepEqual(itemDiscount({ hh_price: 8, regular_price: null }), { pct: null, basis: null, saves: null });
});

test('a discount the venue states itself is used when prices are missing', () => {
  assert.deepEqual(
    itemDiscount({ hh_price: null, regular_price: null, pct_off_stated: 50 }),
    { pct: 50, basis: 'stated', saves: null },
  );
});

test('published prices win over a stated percentage', () => {
  assert.equal(itemDiscount({ hh_price: 9, regular_price: 12, pct_off_stated: 50 }).pct, 25);
});

test('a stated dollar amount off gives savings but no percentage without a regular price', () => {
  assert.deepEqual(
    itemDiscount({ hh_price: null, regular_price: null, amount_off_stated: 2 }),
    { pct: null, basis: null, saves: 2 },
  );
});

test('a happy-hour price above the regular price is treated as unknown, never as a negative discount', () => {
  assert.equal(itemDiscount({ hh_price: 15, regular_price: 12 }).pct, null);
});

test('equal prices are a known discount of zero', () => {
  assert.equal(itemDiscount({ hh_price: 12, regular_price: 12 }).pct, 0);
});

test('a zero or missing regular price never divides', () => {
  assert.equal(itemDiscount({ hh_price: 0, regular_price: 0 }).pct, null);
  assert.equal(itemDiscount({}).pct, null);
});

test('a venue\'s discount is its biggest verified food item, and names it', () => {
  const v = venue({ deals: [
    { item: 'Beer', category: 'drink', hh_price: 6, regular_price: 8 },
    { item: 'Oysters', category: 'food', hh_price: 2, regular_price: 4 },
    { item: 'Wine', category: 'drink', hh_price: 9, regular_price: null },
  ] });
  assert.deepEqual(venueDiscount(v), { pct: 50, basis: 'prices', item: 'Oysters', kind: 'food', verifiedItems: 2 });
});

test('a venue with no comparable prices has an unknown discount', () => {
  const v = venue({ deals: [{ item: 'Wine', hh_price: 9, regular_price: null }] });
  assert.deepEqual(venueDiscount(v), { pct: null, basis: null, item: null, kind: null, verifiedItems: 0 });
});

// Food first: the map is for eating, so a food deal is a venue's headline even when a drink is cheaper.

test('a food deal is the headline even when a drink has the bigger discount', () => {
  const v = venue({ deals: [
    { item: 'Margarita', category: 'drink', hh_price: 8, regular_price: 17 }, // 53%
    { item: 'Two tacos', category: 'food', hh_price: 8, regular_price: 16 }, // 50%
    { item: 'Guacamole', category: 'food', hh_price: 9, regular_price: 14 }, // 36%
  ] });
  assert.deepEqual(venueDiscount(v), { pct: 50, basis: 'prices', item: 'Two tacos', kind: 'food', verifiedItems: 3 });
});

test('a venue with no verified food discount falls back to its best drink, and says it is a drink', () => {
  const v = venue({ deals: [
    { item: 'Fries', category: 'food', hh_price: 6, regular_price: null },
    { item: 'Pimm\'s Cup', category: 'drink', hh_price: 9, regular_price: 16 },
    { item: 'Beer', category: 'drink', hh_price: 6, regular_price: 8 },
  ] });
  assert.deepEqual(venueDiscount(v), { pct: 44, basis: 'prices', item: 'Pimm\'s Cup', kind: 'drink', verifiedItems: 2 });
});

test('a food discount the venue states itself counts as food', () => {
  const v = venue({ deals: [
    { item: 'Pizza', category: 'food', hh_price: null, regular_price: null, pct_off_stated: 50 },
    { item: 'Spritz', category: 'drink', hh_price: 5, regular_price: 15 },
  ] });
  assert.equal(venueDiscount(v).item, 'Pizza');
  assert.equal(venueDiscount(v).kind, 'food');
});

// ---------- price ----------

test('cheapest price is the lowest happy-hour price listed', () => {
  const v = venue({ deals: [{ hh_price: 9 }, { hh_price: 4.5 }, { hh_price: null }] });
  assert.equal(cheapestPrice(v), 4.5);
});

test('cheapest price is unknown when no happy-hour price is listed', () => {
  assert.equal(cheapestPrice(venue({ deals: [{ pct_off_stated: 50 }] })), null);
});

test('price tier comes from the median happy-hour price', () => {
  const tier = (...prices) => priceTier(venue({ deals: prices.map((p) => ({ hh_price: p })) }));
  assert.equal(tier(5, 6, 7), 1); // median 6
  assert.equal(tier(7), 1); // $7 is still tier 1
  assert.equal(tier(6, 10), 2); // median of two = 8
  assert.equal(tier(8, 12, 30), 2); // median 12 is still tier 2
  assert.equal(tier(12, 14, 18), 3);
  assert.equal(priceTier(venue({ deals: [] })), null);
});

// ---------- distance ----------

test('distance between a point and itself is zero', () => {
  assert.equal(distanceMiles({ lat: 37.78, lng: -122.41 }, { lat: 37.78, lng: -122.41 }), 0);
});

test('one degree of latitude is about 69.1 miles', () => {
  const d = distanceMiles({ lat: 37, lng: -122 }, { lat: 38, lng: -122 });
  assert.ok(Math.abs(d - 69.09) < 0.1, `got ${d}`);
});

test('Ferry Building to the Castro Theatre is about 3 miles', () => {
  const d = distanceMiles({ lat: 37.7955, lng: -122.3937 }, { lat: 37.762, lng: -122.4348 });
  assert.ok(d > 3.0 && d < 3.5, `got ${d}`);
});

test('distance is unknown without an origin', () => {
  assert.equal(distanceMiles(null, { lat: 37, lng: -122 }), null);
});

// ---------- filter ----------

const set = [
  venue({ id: 'taco', cuisine: 'Mexican', lat: 37.76, lng: -122.42,
    deals: [{ item: 'Margarita', category: 'drink', hh_price: 8, regular_price: 14 }] }), // 43% on a drink, tier 2, live Tue 16:00
  venue({ id: 'oyster', cuisine: 'Seafood', lat: 37.80, lng: -122.40,
    windows: [{ days: ['tue'], start: '17:00', end: '19:00' }],
    deals: [{ item: 'Oyster', category: 'food', hh_price: 2, regular_price: 4 }] }), // 50% on food, tier 1, starts in 60 min
  venue({ id: 'wine', cuisine: 'Wine bar', lat: 37.77, lng: -122.43,
    windows: [{ days: ['sat'], start: '14:00', end: '17:00' }],
    deals: [{ item: 'Glass', hh_price: 15, regular_price: null }] }), // unknown, tier 3, not today
];
const ctx = { now: TUE_1600, origin: { lat: 37.76, lng: -122.42 } };
const ids = (list) => list.map((v) => v.id);

test('no filters keeps everything', () => {
  assert.deepEqual(ids(filterVenues(set, {}, ctx)), ['taco', 'oyster', 'wine']);
});

test('cuisine filter keeps only the chosen cuisines', () => {
  assert.deepEqual(ids(filterVenues(set, { cuisines: ['Seafood', 'Wine bar'] }, ctx)), ['oyster', 'wine']);
});

test('a minimum discount drops smaller discounts and unknown ones', () => {
  assert.deepEqual(ids(filterVenues(set, { minDiscount: 45 }, ctx)), ['oyster']);
  assert.deepEqual(ids(filterVenues(set, { minDiscount: 20 }, ctx)), ['taco', 'oyster']);
});

test('"live" keeps only what is live at the chosen instant', () => {
  assert.deepEqual(ids(filterVenues(set, { when: 'live' }, ctx)), ['taco']);
});

test('"soon" keeps what is live or starts within two hours', () => {
  assert.deepEqual(ids(filterVenues(set, { when: 'soon' }, ctx)), ['taco', 'oyster']);
});

test('"today" keeps anything with a window that is live or still to start on the chosen date', () => {
  assert.deepEqual(ids(filterVenues(set, { when: 'today' }, ctx)), ['taco', 'oyster']);
});

test('"today" drops a venue whose window already ended today', () => {
  assert.deepEqual(ids(filterVenues(set, { when: 'today' }, { ...ctx, now: TUE_1900 })), []);
});

test('price filter keeps venues at or under the chosen tier', () => {
  assert.deepEqual(ids(filterVenues(set, { maxTier: 1 }, ctx)), ['oyster']);
  assert.deepEqual(ids(filterVenues(set, { maxTier: 2 }, ctx)), ['taco', 'oyster']);
});

test('filters combine', () => {
  assert.deepEqual(ids(filterVenues(set, { when: 'soon', cuisines: ['Seafood'], minDiscount: 30 }, ctx)), ['oyster']);
});

// ---------- sort ----------

test('"best" ranks by biggest verified discount, unknown last', () => {
  assert.deepEqual(ids(sortVenues(set, 'best', ctx)), ['oyster', 'taco', 'wine']);
});

test('"best" puts any verified food discount ahead of a bigger drink discount', () => {
  const drinkBig = venue({ id: 'drink-big', deals: [{ item: 'Margarita', category: 'drink', hh_price: 8, regular_price: 17 }] }); // 53%
  const foodSmall = venue({ id: 'food-small', deals: [{ item: 'Fries', category: 'food', hh_price: 8, regular_price: 10 }] }); // 20%
  const foodBig = venue({ id: 'food-big', deals: [{ item: 'Oysters', category: 'food', hh_price: 2, regular_price: 4 }] }); // 50%
  const none = venue({ id: 'none', deals: [{ item: 'Wine', category: 'drink', hh_price: 9, regular_price: null }] });
  assert.deepEqual(ids(sortVenues([none, drinkBig, foodSmall, foodBig], 'best', ctx)), ['food-big', 'food-small', 'drink-big', 'none']);
});

test('"best" ranks drink-only venues among themselves by discount', () => {
  const a = venue({ id: 'a', deals: [{ item: 'Beer', category: 'drink', hh_price: 6, regular_price: 8 }] }); // 25%
  const b = venue({ id: 'b', deals: [{ item: 'Spritz', category: 'drink', hh_price: 8, regular_price: 16 }] }); // 50%
  assert.deepEqual(ids(sortVenues([a, b], 'best', ctx)), ['b', 'a']);
});

test('a minimum discount is judged on the headline: a food deal under the bar drops the venue even if a drink clears it', () => {
  const v = venue({ id: 'mixed', deals: [
    { item: 'Margarita', category: 'drink', hh_price: 8, regular_price: 17 }, // 53%
    { item: 'Guacamole', category: 'food', hh_price: 9, regular_price: 14 }, // 36%
  ] });
  assert.deepEqual(ids(filterVenues([v], { minDiscount: 50 }, ctx)), []);
  assert.deepEqual(ids(filterVenues([v], { minDiscount: 30 }, ctx)), ['mixed']);
});

test('"best" breaks a tie on discount by distance', () => {
  const far = venue({ id: 'far', lat: 37.80, lng: -122.40, deals: [{ item: 'A', hh_price: 5, regular_price: 10 }] });
  const near = venue({ id: 'near', lat: 37.761, lng: -122.42, deals: [{ item: 'A', hh_price: 5, regular_price: 10 }] });
  assert.deepEqual(ids(sortVenues([far, near], 'best', ctx)), ['near', 'far']);
});

test('"nearest" ranks by distance from the origin', () => {
  assert.deepEqual(ids(sortVenues(set, 'nearest', ctx)), ['taco', 'wine', 'oyster']);
});

test('"time" puts live first, then the soonest to start', () => {
  assert.deepEqual(ids(sortVenues(set, 'time', ctx)), ['taco', 'oyster', 'wine']);
});

test('"time" orders live venues by most time left', () => {
  const short = venue({ id: 'short', windows: [{ days: ['tue'], start: '15:00', end: '16:30' }] });
  const long = venue({ id: 'long', windows: [{ days: ['tue'], start: '15:00', end: '19:00' }] });
  assert.deepEqual(ids(sortVenues([short, long], 'time', ctx)), ['long', 'short']);
});

test('"cheapest" ranks by the lowest happy-hour price, unknown last', () => {
  const noPrice = venue({ id: 'none', deals: [{ pct_off_stated: 50 }] });
  assert.deepEqual(ids(sortVenues([...set, noPrice], 'cheapest', ctx)), ['oyster', 'taco', 'wine', 'none']);
});

test('sorting does not change the list it was given', () => {
  const before = ids(set);
  sortVenues(set, 'best', ctx);
  assert.deepEqual(ids(set), before);
});

// ---------- the day ribbon ----------

test('live counts cover the whole day in half-hour slots', () => {
  const counts = liveCountsBySlot(set, { year: 2026, month: 12, day: 1 });
  assert.equal(counts.length, 48);
  assert.equal(counts[29], 0); // 14:30
  assert.equal(counts[30], 1); // 15:00 taco
  assert.equal(counts[34], 2); // 17:00 taco + oyster
  assert.equal(counts[36], 1); // 18:00 oyster only
  assert.equal(counts[38], 0); // 19:00
});

// ---------- words ----------

test('durations read the way a person would say them', () => {
  assert.equal(formatDuration(0), 'under a minute');
  assert.equal(formatDuration(1), '1 min');
  assert.equal(formatDuration(45), '45 min');
  assert.equal(formatDuration(60), '1 hr');
  assert.equal(formatDuration(135), '2 hr 15 min');
  assert.equal(formatDuration(26 * 60), '1 day 2 hr');
  assert.equal(formatDuration(48 * 60), '2 days');
});

test('distances read in feet when close and miles otherwise', () => {
  assert.equal(formatDistance(0.05), '250 ft');
  assert.equal(formatDistance(0.44), '0.4 mi');
  assert.equal(formatDistance(3.25), '3.3 mi');
  assert.equal(formatDistance(12.4), '12 mi');
  assert.equal(formatDistance(null), '');
});

// ---------- words for days, times and money ----------
import { formatDays, formatTime, formatWindow, formatMoney } from '../app/logic.js';

test('consecutive days read as a range', () => {
  assert.equal(formatDays(['mon', 'tue', 'wed', 'thu', 'fri']), 'Mon to Fri');
  assert.equal(formatDays(['fri', 'mon', 'wed', 'tue', 'thu']), 'Mon to Fri'); // order in the file does not matter
});

test('all seven days read as every day', () => {
  assert.equal(formatDays(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']), 'Every day');
});

test('scattered days are listed, and a pair is not called a range', () => {
  assert.equal(formatDays(['sat', 'sun']), 'Sat, Sun');
  assert.equal(formatDays(['mon', 'wed', 'fri']), 'Mon, Wed, Fri');
  assert.equal(formatDays(['tue']), 'Tue');
});

test('a mix of a run and a single day keeps both', () => {
  assert.equal(formatDays(['mon', 'tue', 'wed', 'thu', 'sun']), 'Mon to Thu, Sun'); // weeks read Monday first
  assert.equal(formatDays(['tue', 'wed', 'thu', 'fri', 'sat']), 'Tue to Sat');
  assert.equal(formatDays(['fri', 'sat', 'sun']), 'Fri to Sun');
});

test('times read on a 12-hour clock with noon and midnight named', () => {
  assert.equal(formatTime('15:00'), '3 pm');
  assert.equal(formatTime('17:30'), '5:30 pm');
  assert.equal(formatTime('09:05'), '9:05 am');
  assert.equal(formatTime('12:00'), 'noon');
  assert.equal(formatTime('00:00'), 'midnight');
  assert.equal(formatTime('00:30'), '12:30 am');
});

test('a window reads as days then times, sharing am or pm when it can', () => {
  assert.equal(formatWindow({ days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '15:00', end: '18:00' }), 'Mon to Fri, 3 to 6 pm');
  assert.equal(formatWindow({ days: ['fri'], start: '22:00', end: '01:00' }), 'Fri, 10 pm to 1 am');
  assert.equal(formatWindow({ days: ['sat', 'sun'], start: '11:00', end: '14:30' }), 'Sat, Sun, 11 am to 2:30 pm');
  assert.equal(formatWindow({ days: ['mon'], start: '20:00', end: '00:00' }), 'Mon, 8 pm to midnight');
});

test('money drops the cents only when there are none', () => {
  assert.equal(formatMoney(8), '$8');
  assert.equal(formatMoney(8.5), '$8.50');
  assert.equal(formatMoney(1.25), '$1.25');
  assert.equal(formatMoney(null), '');
});
