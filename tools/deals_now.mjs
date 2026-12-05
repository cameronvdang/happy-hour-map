#!/usr/bin/env node
// Which checked happy hours are on near a point, as a short message. Made for an assistant that texts you.
//   node tools/deals_now.mjs --near 37.788,-122.4075
//   node tools/deals_now.mjs --near 37.788,-122.4075 --miles 1 --soon 90 --at 2026-12-10T17:00:00-08:00
// --near   latitude,longitude (required)
// --miles  how far to look, in a straight line (default 0.5)
// --soon   also include ones starting within this many minutes (default 60)
// --at     a time instead of now, with its UTC offset
// --limit  most places to list (default 5)
// Reads app/data/deals.json only. Nothing is sent anywhere.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { parsePoint, parseWhen, dealsNear, asText } from './nearby_rules.mjs';

const fail = (message) => { console.error(message); process.exit(1); };
let values;
try {
  ({ values } = parseArgs({ options: {
  near: { type: 'string' }, miles: { type: 'string', default: '0.5' }, soon: { type: 'string', default: '60' },
    at: { type: 'string' }, limit: { type: 'string', default: '5' },
  } }));
} catch (error) {
  fail(`${error.message}\nUsage: node tools/deals_now.mjs --near 37.788,-122.4075 [--miles 0.5] [--soon 60] [--limit 5] [--at 2026-12-10T17:00:00-08:00]`);
}
const origin = parsePoint(values.near);
if (!origin) fail('Give a point: --near 37.788,-122.4075');
const now = values.at ? parseWhen(values.at) : Date.now();
if (now === null) fail('--at needs a time with its UTC offset, like 2026-12-10T17:00:00-08:00');
const miles = Number(values.miles);
const soonMinutes = Number(values.soon);
const limit = Number(values.limit);
if (!(miles > 0) || !(soonMinutes >= 0) || !Number.isInteger(limit) || limit < 1) fail('--miles needs a number above 0, --soon 0 or more, and --limit a whole number of 1 or more.');

const { venues } = JSON.parse(readFileSync(new URL('../app/data/deals.json', import.meta.url), 'utf8'));
console.log(asText(dealsNear(venues, { now, origin, miles, soonMinutes, limit }), { now, miles }));
