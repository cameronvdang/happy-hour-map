#!/usr/bin/env node
// Turns research files (one per researcher, shape in docs/RESEARCH-BRIEF.md) into candidate records for
// app/data/deals.json: gives each venue an id, drops duplicates, keeps only the schema's fields.
// It does not add coordinates (tools/geocode.mjs does) and it does not decide what is true: a person or a
// second pass still reads the candidates before they go in.
//   node tools/import_research.mjs out.json research/a.json research/b.json ...
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const [out, ...inputs] = process.argv.slice(2);
if (!out || !inputs.length) {
  console.error('usage: node tools/import_research.mjs <out.json> <research.json>...');
  process.exit(2);
}

const slug = (s) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const streetKey = (address) => (address.match(/^\s*(\d+)\s+([A-Za-z0-9]+)/) || []).slice(1).join(' ').toLowerCase();
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// Pins already placed in an earlier run of this import are kept, so addresses are not looked up twice.
const placed = new Map();
if (existsSync(out)) {
  for (const v of JSON.parse(readFileSync(out, 'utf8')).venues || []) {
    if (typeof v.lat === 'number') placed.set(v.address, { lat: v.lat, lng: v.lng, geocode: v.geocode });
  }
}

const venues = [];
const dropped = [];
const seen = new Map();

for (const path of inputs) {
  const file = JSON.parse(readFileSync(path, 'utf8'));
  for (const d of file.dropped || []) dropped.push({ ...d, from: file.cluster });
  for (const v of file.venues || []) {
    // One record is one offer at one venue: the same place can have a happy hour and a separate weekly deal.
    const key = `${slug(v.name)}|${streetKey(v.address || '')}|${v.kind}`;
    const verified = (v.deals || []).filter((d) => num(d.regular_price) !== null || num(d.pct_off_stated) !== null).length;
    if (seen.has(key)) {
      const earlier = seen.get(key);
      if (verified <= earlier.verified) {
        dropped.push({ name: v.name, reason: `duplicate of a record from "${earlier.cluster}"`, from: file.cluster });
        continue;
      }
      // This copy has more comparable prices: it replaces the earlier one.
      dropped.push({ name: v.name, reason: `duplicate; the copy from "${file.cluster}" has more comparable prices and was kept`, from: earlier.cluster });
      venues.splice(venues.findIndex((x) => x.id === earlier.id), 1);
    }
    let id = slug(v.name);
    if (venues.some((x) => x.id === id)) id = `${id}-${slug(v.kind === 'standing_deal' && venues.some((x) => x.id === id && x.address === v.address) ? 'weekly' : v.neighborhood || 'sf')}`;
    seen.set(key, { cluster: file.cluster, verified, id });
    const sameAddress = venues.find((x) => x.address === v.address && slug(x.name) !== slug(v.name));
    if (sameAddress) console.log(`look: "${v.name}" and "${sameAddress.name}" share the address ${v.address}`);
    venues.push({
      id,
      name: v.name,
      address: v.address,
      lat: placed.get(v.address)?.lat ?? null,
      lng: placed.get(v.address)?.lng ?? null,
      geocode: placed.get(v.address)?.geocode ?? null,
      neighborhood: v.neighborhood,
      cuisine: v.cuisine,
      kind: v.kind,
      website: v.website,
      windows: (v.windows || []).map((w) => ({
        days: w.days, start: w.start, end: w.end,
        ...(w.all_day ? { all_day: true } : {}),
        ...(w.note ? { note: w.note } : {}),
      })),
      deals: (v.deals || []).map((d) => ({
        item: d.item,
        category: d.category,
        hh_price: num(d.hh_price),
        regular_price: num(d.regular_price),
        regular_price_source_url: num(d.regular_price) === null ? null : d.regular_price_source_url || null,
        pct_off_stated: num(d.pct_off_stated),
        amount_off_stated: num(d.amount_off_stated),
        ...(d.note ? { note: d.note } : {}),
      })),
      source_url: v.source_url,
      source_quote: v.source_quote,
      cross_check_url: v.cross_check_url || null,
      checked: v.checked,
      confidence_note: v.confidence_note || '',
      _research: { cluster: file.cluster, address_source_url: v.address_source_url || null, page_date_signal: v.page_date_signal || null },
    });
  }
}

writeFileSync(out, `${JSON.stringify({ venues, dropped }, null, 2)}\n`);
console.log(`${venues.length} candidate venues, ${dropped.length} dropped or duplicate -> ${out}`);
