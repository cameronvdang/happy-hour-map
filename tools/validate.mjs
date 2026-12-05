#!/usr/bin/env node
// Checks app/data/deals.json against the schema in docs/SCHEMA.md.
//   node tools/validate.mjs app/data/deals.json
// Errors mean the file is wrong and must not ship. Warnings mean a person should look.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DAYS, parseHM, venueDiscount, itemDiscount } from '../app/logic.js';

export const CUISINES = [
  'American', 'Mexican', 'Japanese', 'Chinese', 'Korean', 'Thai', 'Vietnamese', 'Indian', 'Italian', 'French',
  'Spanish', 'Mediterranean', 'Seafood', 'Pizza', 'Burgers', 'Peruvian', 'Latin American', 'Filipino', 'Hawaiian',
  'German', 'Brewery', 'Wine bar', 'Cocktail bar', 'Pub', 'Other',
];
export const KINDS = ['happy_hour', 'standing_deal'];

// A generous box around the city and county of San Francisco (mainland).
const SF_BOX = { south: 37.70, north: 37.84, west: -122.52, east: -122.35 };
const STALE_DAYS = 30;
const BIG_DISCOUNT = 70;
const LONG_WINDOW_HOURS = 12;
const QUOTE_WORDS = 25;

const isHttp = (u) => typeof u === 'string' && /^https?:\/\/[^\s]+$/.test(u);
const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
const isHM = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const isMoney = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const blank = (v) => v === null || v === undefined;
const text = (v) => typeof v === 'string' && v.trim().length > 0;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** The registrable-ish part of a host: "www.menus.example.com" -> "example.com". Good enough for a warning. */
const site = (url) => new URL(url).hostname.split('.').slice(-2).join('.');

export function validate(data, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const errors = [];
  const warnings = [];
  const summary = { venues: 0, withVerifiedDiscount: 0, discountUnknown: 0, deals: 0 };

  if (data?.schema_version !== 1) errors.push('file: schema_version must be 1');
  if (data?.time_zone !== 'America/Los_Angeles') errors.push('file: time_zone must be America/Los_Angeles');
  if (!isDate(data?.compiled)) errors.push('file: compiled must be YYYY-MM-DD');
  const venues = Array.isArray(data?.venues) ? data.venues : [];
  if (!venues.length) errors.push('file: no venues');

  const seenIds = new Set();
  const seenPins = new Map();
  const seenPlaces = new Map(); // name + address -> the first record there

  for (const v of venues) {
    const tag = text(v.id) ? v.id : `(venue "${v.name ?? '?'}")`;
    const err = (m) => errors.push(`${tag}: ${m}`);
    const warn = (m) => warnings.push(`${tag}: ${m}`);

    if (!text(v.id) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v.id)) err('id must be a lowercase slug (letters, digits, hyphens)');
    else if (seenIds.has(v.id)) err(`duplicate id "${v.id}"`);
    seenIds.add(v.id);

    for (const field of ['name', 'neighborhood']) if (!text(v[field])) err(`${field} is missing`);
    if (!blank(v.offer) && !text(v.offer)) err('offer must be a short label or left out');
    if (!text(v.address) || !v.address.includes('San Francisco')) err('address must include "San Francisco"');
    if (!isHttp(v.website)) err('website must be an http(s) URL');
    // Optional. Only a plain business page: no search links, no tracking parameters, nothing but the link itself.
    if (!blank(v.yelp_url) && !/^https:\/\/www\.yelp\.com\/biz\/[^\s/?#]+$/.test(v.yelp_url)) {
      err('yelp_url must be a business page, https://www.yelp.com/biz/<name>, with nothing after it');
    }
    // Optional. A person's note that tools/recheck.mjs cannot read this venue's page, and why.
    if (v.script_cannot_read !== undefined && !text(v.script_cannot_read)) {
      err('script_cannot_read must be a sentence saying why a script cannot read the page, or be left out');
    }
    if (!CUISINES.includes(v.cuisine)) err(`cuisine "${v.cuisine}" is not in the list`);
    if (!KINDS.includes(v.kind)) err(`kind must be one of ${KINDS.join(', ')}`);

    if (typeof v.lat !== 'number' || typeof v.lng !== 'number') {
      err('lat and lng must be numbers');
    } else {
      if (v.lat < SF_BOX.south || v.lat > SF_BOX.north || v.lng < SF_BOX.west || v.lng > SF_BOX.east) {
        err(`pin ${v.lat}, ${v.lng} is outside San Francisco`);
      }
      // One venue can hold several records (one per offer); they share a pin and need labels to tell them apart.
      const place = `${v.name}|${v.address}`;
      const sibling = seenPlaces.get(place);
      if (sibling && sibling.id !== v.id) {
        if (!text(v.offer) || !text(sibling.offer) || v.offer === sibling.offer) {
          err(`shares its name and address with ${sibling.id}; give both an "offer" label`);
        }
      } else {
        seenPlaces.set(place, v);
        const pin = `${v.lat},${v.lng}`;
        if (seenPins.has(pin)) warn(`same coordinates as ${seenPins.get(pin)}`);
        else seenPins.set(pin, tag);
      }
    }

    // windows
    const windows = Array.isArray(v.windows) ? v.windows : [];
    if (!windows.length) err('no windows');
    windows.forEach((w, i) => {
      const at = `windows[${i}]`;
      const days = Array.isArray(w.days) ? w.days : [];
      if (!days.length) err(`${at} needs at least one day`);
      for (const d of days) if (!DAYS.includes(d)) err(`${at} has unknown day "${d}"`);
      if (new Set(days).size !== days.length) err(`${at} repeats a day`);
      const okStart = isHM(w.start);
      const okEnd = isHM(w.end);
      if (!okStart) err(`${at} start must be HH:MM (24-hour)`);
      if (!okEnd) err(`${at} end must be HH:MM (24-hour)`);
      if (okStart && okEnd) {
        const start = parseHM(w.start);
        const end = parseHM(w.end);
        if (start === end) err(`${at} start and end are the same`);
        const hours = ((end - start + 1440) % 1440) / 60;
        if (hours > LONG_WINDOW_HOURS && !w.all_day) warn(`${at} runs ${hours} hours; mark all_day if that is right`);
      }
    });

    // deals
    const deals = Array.isArray(v.deals) ? v.deals : [];
    if (!deals.length) err('no deals');
    deals.forEach((d, i) => {
      const at = `deals[${i}]${text(d.item) ? ` "${d.item}"` : ''}`;
      if (!text(d.item)) err(`${at} item is missing`);
      if (!['food', 'drink'].includes(d.category)) err(`${at} category must be food or drink`);
      for (const field of ['hh_price', 'regular_price', 'amount_off_stated']) {
        if (!blank(d[field]) && !isMoney(d[field])) err(`${at} ${field} must be a number, zero or more`);
      }
      if (!blank(d.pct_off_stated) && !(typeof d.pct_off_stated === 'number' && d.pct_off_stated >= 1 && d.pct_off_stated <= 100)) {
        err(`${at} pct_off_stated must be between 1 and 100`);
      }
      if (blank(d.hh_price) && blank(d.pct_off_stated) && blank(d.amount_off_stated)) {
        err(`${at} needs hh_price, pct_off_stated or amount_off_stated`);
      }
      if (!blank(d.regular_price) && !isHttp(d.regular_price_source_url)) {
        err(`${at} regular_price needs regular_price_source_url`);
      }
      if (isMoney(d.hh_price) && isMoney(d.regular_price) && d.hh_price > d.regular_price) {
        err(`${at} hh_price ${d.hh_price} is above regular_price ${d.regular_price}`);
      }
      const { pct } = itemDiscount(d);
      if (pct !== null && pct >= BIG_DISCOUNT) warn(`${pct}% off "${d.item}" is unusually large; re-read the menu`);
      summary.deals += 1;
    });

    // provenance
    if (!isHttp(v.source_url)) err('source_url must be an http(s) URL');
    if (!blank(v.cross_check_url) && !isHttp(v.cross_check_url)) err('cross_check_url must be an http(s) URL or null');
    if (!text(v.source_quote)) err('source_quote is missing');
    else if (v.source_quote.trim().split(/\s+/).length > QUOTE_WORDS) err(`source_quote is longer than ${QUOTE_WORDS} words`);
    if (!isDate(v.checked)) err('checked must be YYYY-MM-DD');
    else if (v.checked > today) err('checked is in the future');
    else if (daysBetween(v.checked, today) > STALE_DAYS) warn(`checked ${daysBetween(v.checked, today)} days ago; re-check the source`);
    if (isHttp(v.source_url) && isHttp(v.website) && site(v.source_url) !== site(v.website)) {
      warn(`source is on ${new URL(v.source_url).hostname}, not the venue's own site; confirm the venue links to it`);
    }

    summary.venues += 1;
    if (venueDiscount(v).pct === null) summary.discountUnknown += 1;
    else summary.withVerifiedDiscount += 1;
  }

  return { errors, warnings, summary };
}

// Command line
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = process.argv[2] || 'app/data/deals.json';
  const { errors, warnings, summary } = validate(JSON.parse(readFileSync(path, 'utf8')));
  for (const w of warnings) console.log(`warning  ${w}`);
  for (const e of errors) console.log(`ERROR    ${e}`);
  console.log(
    `\n${path}: ${summary.venues} records, ${summary.deals} deal items, `
    + `${summary.withVerifiedDiscount} with a verified discount, ${summary.discountUnknown} unknown. `
    + `${errors.length} errors, ${warnings.length} warnings.`,
  );
  process.exit(errors.length ? 1 : 0);
}
