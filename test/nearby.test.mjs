import test from 'node:test';
import assert from 'node:assert/strict';
import { pacificToEpoch } from '../app/logic.js';
import { parsePoint, parseWhen, dealsNear, asText } from '../tools/nearby_rules.mjs';

const UNION_SQUARE = { lat: 37.788, lng: -122.4075 };
// Thursday Dec 3, 2026, 4:30 pm Pacific.
const THU_430 = pacificToEpoch({ year: 2026, month: 12, day: 3, minutes: 16 * 60 + 30 });

const venue = (over) => ({
  id: 'a', name: 'A', address: '1 Main Street, San Francisco, CA', lat: 37.788, lng: -122.4075,
  source_url: 'https://a.example/menu', checked: '2026-12-01',
  windows: [{ days: ['thu'], start: '15:00', end: '18:00' }],
  deals: [{ item: 'Tacos', category: 'food', hh_price: 5, regular_price: 10 }],
  ...over,
});

test('parsePoint reads "lat,lng" and refuses anything else', () => {
  assert.deepEqual(parsePoint('37.788, -122.4075'), UNION_SQUARE);
  assert.equal(parsePoint('Union Square'), null);
  assert.equal(parsePoint('95,10'), null);
  assert.equal(parsePoint(''), null);
});

test('parseWhen needs a UTC offset, so the answer never depends on the computer it runs on', () => {
  assert.equal(parseWhen('2026-12-03T16:30:00-08:00'), THU_430);
  assert.equal(parseWhen('2026-12-04T00:30:00Z'), THU_430);
  assert.equal(parseWhen('2026-12-03T16:30:00'), null);
  assert.equal(parseWhen('2026-12-03'), null);
  assert.equal(parseWhen('tomorrow'), null);
});

test('the price shown belongs to the discounted item, even when two items share a name', () => {
  const v = venue({ deals: [
    { item: 'Beer', category: 'drink', hh_price: 9, regular_price: 10 },
    { item: 'Beer', category: 'drink', hh_price: 5, regular_price: 10 },
  ] });
  assert.match(asText(dealsNear([v], { now: THU_430, origin: UNION_SQUARE }), { now: THU_430, miles: 0.5 }), /50% off Beer, \$5\./);
});

test('dealsNear keeps places that are on now or start soon, inside the distance, nearest first', () => {
  const venues = [
    venue({ id: 'far', name: 'Far', lat: 37.76, lng: -122.4075 }), // about 1.9 miles away
    venue({ id: 'later', name: 'Later', lat: 37.789, windows: [{ days: ['thu'], start: '17:00', end: '19:00' }] }),
    venue({ id: 'here', name: 'Here' }),
    venue({ id: 'tomorrow', name: 'Tomorrow', windows: [{ days: ['fri'], start: '15:00', end: '18:00' }] }),
  ];
  const found = dealsNear(venues, { now: THU_430, origin: UNION_SQUARE, miles: 0.5, soonMinutes: 60 });
  assert.deepEqual(found.map((f) => f.venue.id), ['here', 'later']);
  assert.equal(found[0].status.live, true);
  assert.equal(found[1].status.startsInMin, 30);
});

test('dealsNear stops at the limit', () => {
  const venues = [venue({ id: 'a' }), venue({ id: 'b', name: 'B' }), venue({ id: 'c', name: 'C' })];
  assert.equal(dealsNear(venues, { now: THU_430, origin: UNION_SQUARE, limit: 2 }).length, 2);
});

test('asText says when it ends, the proven discount, when it was checked and where it came from', () => {
  const found = dealsNear([venue({})], { now: THU_430, origin: UNION_SQUARE });
  const text = asText(found, { now: THU_430, miles: 0.5 });
  assert.match(text, /^1 happy hour within 0\.5 mi, Thu 4:30 pm PT/);
  assert.match(text, /A, 1 Main Street \(0 ft\): on now until 6 pm\. 50% off Tacos, \$5\./);
  assert.match(text, /Read from the venue's site on 2026-12-01: https:\/\/a\.example\/menu/);
});

test('asText shows a price without a discount when the venue publishes only one price', () => {
  const v = venue({ deals: [{ item: 'Wings', category: 'food', hh_price: 8, regular_price: null }] });
  const text = asText(dealsNear([v], { now: THU_430, origin: UNION_SQUARE }), { now: THU_430, miles: 0.5 });
  assert.match(text, /From \$8\./);
  assert.doesNotMatch(text, /% off/);
});

test('asText says so plainly when nothing is on', () => {
  assert.match(asText([], { now: THU_430, miles: 0.5 }), /^No happy hours within 0\.5 mi/);
});
