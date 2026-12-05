#!/usr/bin/env node
// Fetches every named food and drink place in San Francisco from OpenStreetMap (through the Overpass API) and
// writes app/data/places-osm.json: the "every place" layer under the checked deals.
//   node tools/fetch_osm_places.mjs            fetch, then write the file
//   node tools/fetch_osm_places.mjs raw.json   skip the fetch and build from a saved Overpass response
//
// One query, run by hand, a few times a year: that is within the public Overpass servers' intended use. The script
// identifies itself, waits and doubles the wait when a server is busy, and tries a second public server before
// giving up. Data © OpenStreetMap contributors, Open Database License (ODbL) 1.0; the app credits it on the map
// and in About.
//
// What OpenStreetMap knows here: that a place exists, where, what kind, its cuisine, and sometimes its opening
// hours, website and a `happy_hours` tag typed in by a volunteer. It knows nothing about prices or deals. So this
// layer is never ranked and never called a deal; a volunteer's happy_hours tag is shown as unchecked.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { matchDeal } from '../app/logic.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const OUT = `${root}app/data/places-osm.json`;
const DEALS = `${root}app/data/deals.json`;

const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const USER_AGENT = 'sf-happy-hour-map/0.1 (one-off places fetch, run by hand)';
const KINDS = ['restaurant', 'fast_food', 'cafe', 'bar', 'pub', 'biergarten', 'food_court'];
// San Francisco is Wikidata Q62. The city's area includes the Farallon Islands, so results are also boxed.
const QUERY = `[out:json][timeout:120];area["wikidata"="Q62"]->.sf;nwr["amenity"~"^(${KINDS.join('|')})$"]["name"](area.sf);out center tags;`;
const BOX = { south: 37.70, north: 37.84, west: -122.52, east: -122.35 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchRaw() {
  let wait = 15_000;
  for (let attempt = 1; attempt <= 8; attempt += 1) {
    const server = SERVERS[(attempt - 1) % SERVERS.length];
    try {
      const response = await fetch(server, {
        method: 'POST',
        headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(QUERY)}`,
      });
      const text = await response.text();
      if (response.ok && text.trimStart().startsWith('{')) return JSON.parse(text);
      console.log(`attempt ${attempt}: ${new URL(server).host} answered ${response.status}; waiting ${wait / 1000} s`);
    } catch (error) {
      console.log(`attempt ${attempt}: ${new URL(server).host} failed (${error.message}); waiting ${wait / 1000} s`);
    }
    await sleep(wait);
    wait = Math.min(wait * 2, 240_000);
  }
  throw new Error('Overpass did not answer. Try again later.');
}

const raw = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], 'utf8')) : await fetchRaw();
const deals = JSON.parse(readFileSync(DEALS, 'utf8')).venues;
const clean = (s) => (typeof s === 'string' && s.trim() ? s.trim().slice(0, 160) : undefined);
const web = (s) => (typeof s === 'string' && /^https?:\/\//i.test(s.trim()) ? s.trim().slice(0, 200) : undefined);

const places = [];
for (const el of raw.elements || []) {
  const t = el.tags || {};
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (!t.name || typeof lat !== 'number' || typeof lng !== 'number') continue;
  if (lat < BOX.south || lat > BOX.north || lng < BOX.west || lng > BOX.east) continue;
  if (t['disused:amenity'] || t.disused === 'yes' || t.abandoned === 'yes') continue;
  const place = {
    id: `${el.type[0]}${el.id}`,
    name: t.name.trim().slice(0, 80),
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    kind: t.amenity,
    cuisine: clean(t.cuisine),
    hours: clean(t.opening_hours),
    happy_hours: clean(t.happy_hours),
    website: web(t.website || t['contact:website']),
    addr: clean([t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ')),
  };
  place.deal = matchDeal(place, deals) || undefined;
  places.push(JSON.parse(JSON.stringify(place))); // drops the undefined fields
}
places.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

// A venue with two records (a happy hour and a taco night) is one place: count by name and address.
const placeOf = (v) => `${v.name}|${v.address}`;
const dealById = new Map(deals.map((v) => [v.id, v]));
const matched = new Set(places.map((p) => p.deal).filter(Boolean).map((id) => placeOf(dealById.get(id))));
const file = {
  source: 'OpenStreetMap, through the Overpass API',
  license: 'Open Database License (ODbL) 1.0. © OpenStreetMap contributors',
  fetched: new Date().toISOString().slice(0, 10),
  note: 'Every named restaurant, fast food place, cafe, bar, pub, beer garden and food court mapped in San Francisco. Existence and location only: no prices, no deals. happy_hours is a volunteer-entered tag and has not been checked.',
  count: places.length,
  places,
};
writeFileSync(OUT, `${JSON.stringify(file)}\n`);

const by = (k) => Object.entries(places.reduce((m, p) => ({ ...m, [p[k]]: (m[p[k]] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
console.log(`${places.length} places -> ${OUT} (${(JSON.stringify(file).length / 1024).toFixed(0)} KB)`);
console.log(by('kind').map(([k, n]) => `${k} ${n}`).join(', '));
console.log(`${places.filter((p) => p.hours).length} with opening hours, ${places.filter((p) => p.happy_hours).length} with a happy_hours tag, ${places.filter((p) => p.website).length} with a website`);
console.log(`${matched.size} of ${new Set(deals.map(placeOf)).size} checked places found in OpenStreetMap`);
const missing = [...new Set(deals.filter((v) => !matched.has(placeOf(v))).map((v) => v.name))];
if (missing.length) console.log(`not found there under their name: ${missing.join(', ')}`);
