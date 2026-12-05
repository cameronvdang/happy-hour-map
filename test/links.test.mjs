// The links shown for a venue, the count in the header, and the rule for a stored Yelp link. Written before the
// implementation (2026-12-04: Yelp and website links on each restaurant, and a header that
// says only how many deals are live).
import test from 'node:test';
import assert from 'node:assert/strict';
import { venueLinks, countLive, pacificToEpoch } from '../app/logic.js';
import { validate } from '../tools/validate.mjs';

const venue = (over = {}) => ({
  id: 'example-cantina', name: 'Example Cantina',
  website: 'https://example-cantina.test/',
  source_url: 'https://example-cantina.test/happy-hour',
  windows: [{ days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '15:00', end: '18:00' }],
  ...over,
});

// ---------- links ----------

test('a venue links to the page its deal was read from, its website and its Yelp page, in that order', () => {
  const links = venueLinks(venue({ yelp_url: 'https://www.yelp.com/biz/example-cantina-san-francisco' }));
  assert.deepEqual(links.map((l) => l.kind), ['source', 'website', 'yelp']);
  assert.deepEqual(links.map((l) => l.url), [
    'https://example-cantina.test/happy-hour',
    'https://example-cantina.test/',
    'https://www.yelp.com/biz/example-cantina-san-francisco',
  ]);
  assert.deepEqual(links.map((l) => l.label), ["Read it on the venue's page", 'Website', 'Yelp']);
});

test('the source link is always first: it is how a deal is re-checked', () => {
  assert.equal(venueLinks(venue())[0].kind, 'source');
});

test('when the deal was read from the home page itself, the website is not listed twice', () => {
  const same = venueLinks(venue({ source_url: 'https://example-cantina.test' }));
  assert.deepEqual(same.map((l) => l.kind), ['source']);
});

test('a venue with no Yelp page on file gets no Yelp link, not a guessed one', () => {
  assert.equal(venueLinks(venue()).some((l) => l.kind === 'yelp'), false);
  assert.equal(venueLinks(venue({ yelp_url: null })).some((l) => l.kind === 'yelp'), false);
});

// ---------- how many deals are live ----------

const TUE_1600 = pacificToEpoch({ year: 2026, month: 12, day: 1, minutes: 16 * 60 });
const TUE_2000 = pacificToEpoch({ year: 2026, month: 12, day: 1, minutes: 20 * 60 });

test('the header counts deals that are live at that moment', () => {
  const list = [
    venue({ id: 'a' }),
    venue({ id: 'b', windows: [{ days: ['tue'], start: '17:00', end: '19:00' }] }),
    venue({ id: 'c', windows: [{ days: ['sat'], start: '15:00', end: '18:00' }] }),
  ];
  assert.equal(countLive(list, TUE_1600), 1);
  assert.equal(countLive(list, TUE_2000), 0);
});

test('two offers at one place that are both live are two deals', () => {
  const list = [venue({ id: 'a', offer: 'Happy hour' }), venue({ id: 'a-tacos', offer: 'Taco Tuesday', windows: [{ days: ['tue'], start: '15:00', end: '21:00' }] })];
  assert.equal(countLive(list, TUE_1600), 2);
});

// ---------- the stored Yelp link ----------

const record = (over = {}) => ({
  id: 'example-cantina', name: 'Example Cantina', address: '123 Example St, San Francisco, CA 94110',
  lat: 37.7599, lng: -122.4148, geocode: { source: 'nominatim', precision: 'house', checked: '2026-12-01' },
  neighborhood: 'Mission', cuisine: 'Mexican', kind: 'happy_hour', website: 'https://example-cantina.test/',
  windows: [{ days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '15:00', end: '18:00' }],
  deals: [{ item: 'House margarita', category: 'drink', hh_price: 8, regular_price: 14, regular_price_source_url: 'https://example-cantina.test/menu', pct_off_stated: null, amount_off_stated: null, note: '' }],
  source_url: 'https://example-cantina.test/happy-hour', source_quote: 'Happy hour Monday to Friday 3 to 6 pm',
  cross_check_url: null, checked: '2026-12-01', confidence_note: '', ...over,
});
const errorsOf = (over) => validate({ schema_version: 1, city: 'San Francisco, CA', time_zone: 'America/Los_Angeles', compiled: '2026-12-01', venues: [record(over)] }, { today: '2026-12-01' }).errors.join('\n');

test('a record may carry a Yelp business page, or none', () => {
  assert.equal(errorsOf({}), '');
  assert.equal(errorsOf({ yelp_url: null }), '');
  assert.equal(errorsOf({ yelp_url: 'https://www.yelp.com/biz/example-cantina-san-francisco-2' }), '');
});

test('a Yelp link must be a business page on yelp.com, not a search, a tracking link or another site', () => {
  assert.match(errorsOf({ yelp_url: 'https://www.yelp.com/search?find_desc=cantina' }), /yelp_url/);
  assert.match(errorsOf({ yelp_url: 'https://www.yelp.com/biz/example-cantina?utm_source=x' }), /yelp_url/);
  assert.match(errorsOf({ yelp_url: 'https://yelp.example.com/biz/example-cantina' }), /yelp_url/);
  assert.match(errorsOf({ yelp_url: 'http://www.yelp.com/biz/example-cantina' }), /yelp_url/);
});
