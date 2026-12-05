// The rules behind tools/deals_now.mjs: which checked deals are on near a point, as a few plain sentences.
// Made for an assistant that texts (or a person in a terminal). Pure: test/nearby.test.mjs.
import {
  venueStatus, venueDiscount, itemDiscount, cheapestPrice, distanceMiles, pacificParts,
  formatDistance, formatMoney, formatTime,
} from '../app/logic.js';

/** A time with its UTC offset ("2026-12-10T17:00:00-08:00", or ending in Z) as epoch ms, or null. Without an
 *  offset the answer would depend on the clock of whichever computer runs this, so it is refused. */
export function parseWhen(text) {
  const t = String(text ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(t)) return null;
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? ms : null;
}

/** "37.788,-122.4075" as { lat, lng }, or null. */
export function parsePoint(text) {
  const m = String(text ?? '').trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/**
 * Venues within `miles` of `origin` that are on at `now` or start within `soonMinutes`, nearest first.
 * Each is { venue, miles, status }.
 */
export function dealsNear(venues, { now, origin, miles = 0.5, soonMinutes = 60, limit = 5 }) {
  return venues
    .map((venue) => ({ venue, miles: distanceMiles(origin, venue), status: venueStatus(venue, now) }))
    .filter((f) => f.miles !== null && f.miles <= miles)
    .filter((f) => f.status.live || (f.status.startsInMin !== null && f.status.startsInMin <= soonMinutes))
    .sort((a, b) => a.miles - b.miles || a.venue.name.localeCompare(b.venue.name))
    .slice(0, limit);
}

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const hm = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const clock = (epochMs) => formatTime(hm(pacificParts(epochMs).minutes));

function offer(venue) {
  const best = venueDiscount(venue);
  const price = cheapestPrice(venue);
  if (best.pct !== null) {
    const item = (venue.deals || []).find((d) => d.item === best.item && itemDiscount(d).pct === best.pct);
    const at = formatMoney(item?.hh_price);
    return `${best.pct}% off ${best.item}${at ? `, ${at}` : ''}.`;
  }
  return price !== null ? `From ${formatMoney(price)}.` : '';
}

/** The message: one line saying how many, then two lines a place. */
export function asText(found, { now, miles = 0.5 }) {
  const p = pacificParts(now);
  const when = `${DAY[p.dow]} ${clock(now)} PT`;
  const within = `within ${formatDistance(miles)}`;
  if (!found.length) return `No happy hours ${within}, ${when}.`;
  const lines = [`${found.length} happy hour${found.length === 1 ? '' : 's'} ${within}, ${when}. Not checked with the venues: open the link before you go.`];
  for (const { venue, miles: away, status } of found) {
    const street = String(venue.address ?? '').split(',')[0];
    const timing = status.live ? `on now until ${clock(status.endsAt)}` : `starts at ${clock(status.nextStartAt)}`;
    lines.push(`${venue.name}, ${street} (${formatDistance(away)}): ${timing}. ${offer(venue)}`.trim());
    lines.push(`  Read from the venue's site on ${venue.checked}: ${venue.source_url}`);
  }
  return lines.join('\n');
}
