// Tests for tools/validate.mjs, the gate every record passes before it is in the app. Written first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../tools/validate.mjs';

const TODAY = '2026-12-01';

const goodVenue = (over = {}) => ({
  id: 'example-cantina',
  name: 'Example Cantina',
  address: '123 Example St, San Francisco, CA 94110',
  lat: 37.7599,
  lng: -122.4148,
  geocode: { source: 'nominatim', precision: 'house', checked: '2026-12-01' },
  neighborhood: 'Mission',
  cuisine: 'Mexican',
  kind: 'happy_hour',
  website: 'https://example-cantina.test/',
  windows: [{ days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '15:00', end: '18:00' }],
  deals: [{
    item: 'House margarita', category: 'drink', hh_price: 8, regular_price: 14,
    regular_price_source_url: 'https://example-cantina.test/menu',
    pct_off_stated: null, amount_off_stated: null, note: '',
  }],
  source_url: 'https://example-cantina.test/happy-hour',
  source_quote: 'Happy hour Monday to Friday 3 to 6 pm',
  cross_check_url: null,
  checked: '2026-12-01',
  confidence_note: '',
  ...over,
});

const file = (venues = [goodVenue()], over = {}) => ({
  schema_version: 1,
  city: 'San Francisco, CA',
  time_zone: 'America/Los_Angeles',
  compiled: '2026-12-01',
  venues,
  ...over,
});

const run = (data) => validate(data, { today: TODAY });
const errorsOf = (venueOver) => run(file([goodVenue(venueOver)])).errors.join('\n');
const warningsOf = (venueOver) => run(file([goodVenue(venueOver)])).warnings.join('\n');

test('a complete record passes with no errors or warnings', () => {
  const r = run(file());
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
});

test('the file needs a schema version, a time zone and at least one venue', () => {
  assert.match(run(file([], {})).errors.join('\n'), /no venues/);
  assert.match(run(file(undefined, { schema_version: 2 })).errors.join('\n'), /schema_version/);
  assert.match(run(file(undefined, { time_zone: 'America/New_York' })).errors.join('\n'), /time_zone/);
});

test('ids must be unique slugs', () => {
  const r = run(file([goodVenue(), goodVenue()]));
  assert.match(r.errors.join('\n'), /duplicate id "example-cantina"/);
  assert.match(errorsOf({ id: 'Example Cantina' }), /id must be a lowercase slug/);
});

test('errors name the venue they are about', () => {
  assert.match(errorsOf({ cuisine: 'Tacos' }), /^example-cantina: /m);
});

test('a pin outside San Francisco is an error', () => {
  assert.match(errorsOf({ lat: 37.8044, lng: -122.2712 }), /outside San Francisco/); // Oakland
  assert.match(errorsOf({ lat: null }), /lat and lng must be numbers/);
});

test('the address must be a San Francisco address', () => {
  assert.match(errorsOf({ address: '1 Broadway, Oakland, CA' }), /address must include "San Francisco"/);
});

test('cuisine and kind come from fixed lists', () => {
  assert.match(errorsOf({ cuisine: 'Tacos' }), /cuisine "Tacos" is not in the list/);
  assert.match(errorsOf({ kind: 'special' }), /kind/);
});

test('a window needs known days and HH:MM times', () => {
  const w = (over) => ({ windows: [{ days: ['mon'], start: '15:00', end: '18:00', ...over }] });
  assert.match(errorsOf(w({ days: [] })), /at least one day/);
  assert.match(errorsOf(w({ days: ['monday'] })), /unknown day "monday"/);
  assert.match(errorsOf(w({ days: ['mon', 'mon'] })), /repeats a day/);
  assert.match(errorsOf(w({ start: '3pm' })), /start must be HH:MM/);
  assert.match(errorsOf(w({ end: '24:00' })), /end must be HH:MM/);
  assert.match(errorsOf(w({ start: '15:00', end: '15:00' })), /start and end are the same/);
  assert.match(errorsOf({ windows: [] }), /no windows/);
});

test('a window that crosses midnight is allowed', () => {
  assert.equal(errorsOf({ windows: [{ days: ['fri'], start: '22:00', end: '01:00' }] }), '');
});

test('a very long window is a warning unless it is marked all day', () => {
  const long = { days: ['mon'], start: '08:00', end: '23:00' };
  assert.match(warningsOf({ windows: [long] }), /runs 15 hours/);
  assert.equal(warningsOf({ windows: [{ ...long, all_day: true }] }), '');
});

test('a deal needs a price, a stated percentage or a stated amount off', () => {
  const d = (over) => ({ deals: [{ item: 'Beer', category: 'drink', hh_price: null, regular_price: null, ...over }] });
  assert.match(errorsOf(d({})), /needs hh_price, pct_off_stated or amount_off_stated/);
  assert.equal(errorsOf(d({ pct_off_stated: 50 })), '');
  assert.equal(errorsOf(d({ amount_off_stated: 2 })), '');
  assert.match(errorsOf({ deals: [] }), /no deals/);
});

test('a regular price must say where it was read', () => {
  const deal = { item: 'Beer', category: 'drink', hh_price: 6, regular_price: 9 };
  assert.match(errorsOf({ deals: [deal] }), /regular_price needs regular_price_source_url/);
});

test('a happy-hour price above the regular price is an error', () => {
  const deal = { item: 'Beer', category: 'drink', hh_price: 9, regular_price: 6,
    regular_price_source_url: 'https://example-cantina.test/menu' };
  assert.match(errorsOf({ deals: [deal] }), /hh_price 9 is above regular_price 6/);
});

test('prices must be plain non-negative numbers', () => {
  const d = (over) => ({ deals: [{ item: 'Beer', category: 'drink', ...over }] });
  assert.match(errorsOf(d({ hh_price: '$6' })), /hh_price must be a number/);
  assert.match(errorsOf(d({ hh_price: -1 })), /hh_price must be a number/);
  assert.match(errorsOf(d({ hh_price: 6, pct_off_stated: 150 })), /pct_off_stated must be between 1 and 100/);
  assert.match(errorsOf(d({ hh_price: 6, category: 'snack' })), /category/);
});

test('every record carries its source, a short quote and the date it was checked', () => {
  assert.match(errorsOf({ source_url: '' }), /source_url must be an http/);
  assert.match(errorsOf({ source_quote: '' }), /source_quote is missing/);
  assert.match(errorsOf({ source_quote: Array(30).fill('word').join(' ') }), /source_quote is longer than 25 words/);
  assert.match(errorsOf({ checked: 'yesterday' }), /checked must be YYYY-MM-DD/);
  assert.match(errorsOf({ checked: '2026-12-02' }), /checked is in the future/);
});

test('a record checked more than 30 days ago is a warning', () => {
  assert.match(warningsOf({ checked: '2026-10-15' }), /checked 47 days ago/);
});

test('a source on a different site from the venue is a warning to look at', () => {
  assert.match(warningsOf({ source_url: 'https://order.somemenus.test/example' }), /source is on order\.somemenus\.test/);
  // www and subdomains of the venue's own site are fine
  assert.equal(warningsOf({ source_url: 'https://www.example-cantina.test/hh.pdf' }), '');
});

test('a very large discount is a warning to re-read the menu', () => {
  const deal = { item: 'Oysters', category: 'food', hh_price: 1, regular_price: 5,
    regular_price_source_url: 'https://example-cantina.test/menu' };
  assert.match(warningsOf({ deals: [deal] }), /80% off "Oysters"/);
});

test('two venues on exactly the same pin are a warning', () => {
  const r = run(file([goodVenue(), goodVenue({ id: 'other-place', name: 'Other Place' })]));
  assert.match(r.warnings.join('\n'), /same coordinates as example-cantina/);
});

test('the summary counts venues and how many have a verified discount', () => {
  const unknown = goodVenue({ id: 'no-regular', name: 'No Regular',
    lat: 37.78, lng: -122.41,
    deals: [{ item: 'Beer', category: 'drink', hh_price: 6, regular_price: null }] });
  const r = run(file([goodVenue(), unknown]));
  assert.deepEqual(r.summary, { venues: 2, withVerifiedDiscount: 1, discountUnknown: 1, deals: 2 });
});

test('two offers at the same venue may share a pin when each has its own offer label', () => {
  const happy = goodVenue({ offer: 'Happy hour' });
  const tacos = goodVenue({ id: 'example-cantina-tacos', offer: 'Tuesday tacos', kind: 'standing_deal' });
  const r = run(file([happy, tacos]));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
});

test('two records for one venue with no offer label are an error, because the list could not tell them apart', () => {
  const r = run(file([goodVenue(), goodVenue({ id: 'example-cantina-two' })]));
  assert.match(r.errors.join('\n'), /shares its name and address with example-cantina; give both an "offer" label/);
});

test('script_cannot_read is optional, and when present it is a sentence saying why', () => {
  assert.equal(errorsOf({ script_cannot_read: 'The menu is a picture.' }), '');
  assert.match(errorsOf({ script_cannot_read: true }), /script_cannot_read/);
  assert.match(errorsOf({ script_cannot_read: '' }), /script_cannot_read/);
});
