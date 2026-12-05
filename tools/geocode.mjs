#!/usr/bin/env node
// Adds lat/lng to venues that have none, using OpenStreetMap's Nominatim search.
//   node tools/geocode.mjs app/data/deals.json          (fills only missing pins, rewrites the file)
//   node tools/geocode.mjs app/data/deals.json --all    (re-places every pin)
//
// Nominatim's usage policy (https://operations.osmfoundation.org/policies/nominatim/): at most one request a
// second, a User-Agent that identifies the application, results cached (they are saved into the file), and
// attribution to OpenStreetMap (in the app's About panel and on the map). This script sleeps 1.2 s between calls.
// Data © OpenStreetMap contributors, ODbL.
//
// A result is only trusted when Nominatim matched the house number. Anything else is reported and left without
// a pin so a person can place it (set lat/lng by hand and geocode.precision to "manual").
import { readFileSync, writeFileSync } from 'node:fs';


const ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const USER_AGENT = 'sf-happy-hour-map/0.1 (one-off address lookup script)';
const VIEWBOX = '-122.52,37.84,-122.35,37.70'; // left,top,right,bottom around San Francisco
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** "550 Barneveld Ave, Suite 100, San Francisco, CA 94124" -> { number: "550", street: "Barneveld Ave" } */
export function streetOf(address) {
  const first = address.split(',')[0].replace(/\s+(ste|suite|unit|#)\.?\s*\S+$/i, '').trim();
  const m = first.match(/^(\d+)[A-Za-z]?(?:\s*-\s*\d+)?\s+(.+)$/);
  return m ? { number: m[1], street: m[2] } : null;
}

/** One address -> { lat, lng, matched } or { error }. Callers wait 1.2 s between calls (Nominatim's limit). */
export async function lookup(address) {
  const parts = streetOf(address);
  if (!parts) return { error: 'address has no street number' };
  const zip = (address.match(/\b(94\d{3})\b/) || [])[1];
  const params = new URLSearchParams({
    street: `${parts.number} ${parts.street}`, city: 'San Francisco', state: 'CA', country: 'USA',
    format: 'jsonv2', addressdetails: '1', limit: '3', viewbox: VIEWBOX, bounded: '1',
  });
  if (zip) params.set('postalcode', zip);
  const response = await fetch(`${ENDPOINT}?${params}`, { headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' } });
  if (!response.ok) return { error: `Nominatim answered ${response.status}` };
  const results = await response.json();
  const exact = results.find((r) => r.address?.house_number
    && r.address.house_number.split(/[-;,]/).some((n) => n.trim().replace(/[A-Za-z]$/, '') === parts.number));
  if (!exact) {
    const near = results[0];
    return { error: near ? `no house-number match (closest: ${near.display_name})` : 'no result' };
  }
  return { lat: Number(Number(exact.lat).toFixed(6)), lng: Number(Number(exact.lon).toFixed(6)), matched: exact.display_name };
}

/**
 * The middle of a named area ("Cow Hollow") -> { lat, lng, matched } or { error }. Same waiting rule as lookup.
 * Asks for a neighbourhood first (featureType=settlement), because a plain search for "Marina" can return a
 * business of that name; only if there is none does it take whatever carries the name.
 */
export async function lookupArea(area) {
  for (const featureType of ['settlement', null]) {
    const params = new URLSearchParams({ q: `${area}, San Francisco, California`, format: 'jsonv2', limit: '1', viewbox: VIEWBOX, bounded: '1' });
    if (featureType) params.set('featureType', featureType);
    const response = await fetch(`${ENDPOINT}?${params}`, { headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' } });
    if (!response.ok) return { error: `Nominatim answered ${response.status}` };
    const [hit] = await response.json();
    if (hit) return { lat: Number(Number(hit.lat).toFixed(6)), lng: Number(Number(hit.lon).toFixed(6)), matched: hit.display_name, kind: `${hit.category}/${hit.type}` };
    await sleep(1200);
  }
  return { error: 'no result' };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const path = process.argv[2];
  const redoAll = process.argv.includes('--all');
  if (!path) {
    console.error('usage: node tools/geocode.mjs <deals.json> [--all]');
    process.exit(2);
  }
  const data = JSON.parse(readFileSync(path, 'utf8'));
  const today = new Date().toISOString().slice(0, 10);
  let placed = 0;
  const failed = [];
  for (const v of data.venues) {
    if (!redoAll && typeof v.lat === 'number' && typeof v.lng === 'number') continue;
    const result = await lookup(v.address);
    if (result.error) {
      failed.push(`${v.id}: ${v.address} -> ${result.error}`);
    } else {
      v.lat = result.lat;
      v.lng = result.lng;
      v.geocode = { source: 'nominatim', precision: 'house', matched: result.matched, checked: today };
      placed += 1;
      console.log(`${v.id}: ${result.lat}, ${result.lng}  (${result.matched.split(',').slice(0, 3).join(',')})`);
    }
    writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
    await sleep(1200);
  }
  console.log(`\nplaced ${placed}, could not place ${failed.length}`);
  for (const f of failed) console.log(`  ${f}`);
}
