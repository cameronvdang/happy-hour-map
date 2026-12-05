// Pure rules for the happy hour map. No DOM, no network, no Date.now(): the clock is always an argument,
// so the same code answers "what is live right now" and "what is live Thursday at 5:30".
//
// All happy hours are San Francisco wall-clock times, so everything here works in America/Los_Angeles
// whatever time zone the phone or laptop is set to.

export const TIME_ZONE = 'America/Los_Angeles';
export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const MIN = 60_000;
const DAY_MIN = 1440;

const partsFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric', second: 'numeric',
});

/** The Pacific wall clock at an instant. dow: 0 = Sunday. minutes: minutes after midnight. */
export function pacificParts(epochMs) {
  const p = {};
  for (const { type, value } of partsFormat.formatToParts(new Date(epochMs))) {
    if (type !== 'literal') p[type] = Number(value);
  }
  const dow = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  return { year: p.year, month: p.month, day: p.day, dow, minutes: p.hour * 60 + p.minute, second: p.second };
}

/** Minutes Pacific time is behind UTC at an instant (480 in winter, 420 in summer). */
function offsetMinutes(epochMs) {
  const p = pacificParts(epochMs);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, 0, p.minutes, p.second);
  return Math.round((Math.floor(epochMs / 1000) * 1000 - asUtc) / MIN);
}

/**
 * The instant a Pacific wall clock reads {year, month, day, minutes}.
 * A time skipped by spring-forward moves to after the jump; a time repeated by fall-back is the first one.
 */
export function pacificToEpoch({ year, month, day, minutes }) {
  const guess = Date.UTC(year, month - 1, day, 0, minutes);
  const first = guess + offsetMinutes(guess) * MIN;
  const second = guess + offsetMinutes(first) * MIN;
  const reads = (t) => {
    const p = pacificParts(t);
    return p.day === day && p.minutes === minutes;
  };
  const matches = [first, second].filter(reads);
  if (matches.length) return Math.min(...matches);
  return Math.max(first, second); // skipped hour: land after the jump
}

export function parseHM(text) {
  const [h, m] = text.split(':').map(Number);
  return h * 60 + m;
}

/** Calendar arithmetic on a {year, month, day}; no time zone involved. */
export function addDays({ year, month, day }, n) {
  const d = new Date(Date.UTC(year, month - 1, day + n));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/**
 * Is one window live at an instant, when does it end, and when does it next start.
 * A window is { days: ['mon', ...], start: 'HH:MM', end: 'HH:MM' }. If end <= start the window runs past
 * midnight and belongs to the day it starts on: Friday 22:00 to 01:00 is live at 00:30 on Saturday.
 * The end minute is not part of the window.
 */
export function windowStatus(window, epochMs) {
  const now = pacificParts(epochMs);
  const date = { year: now.year, month: now.month, day: now.day };
  const start = parseHM(window.start);
  const end = parseHM(window.end);
  const crosses = end <= start;
  const runsOn = (dow) => window.days.includes(DAYS[(dow + 7) % 7]);

  let live = false;
  let endsAt = null;
  if (!crosses) {
    if (runsOn(now.dow) && now.minutes >= start && now.minutes < end) {
      live = true;
      endsAt = pacificToEpoch({ ...date, minutes: end });
    }
  } else if (runsOn(now.dow) && now.minutes >= start) {
    live = true;
    endsAt = pacificToEpoch({ ...addDays(date, 1), minutes: end });
  } else if (runsOn(now.dow - 1) && now.minutes < end) {
    live = true;
    endsAt = pacificToEpoch({ ...date, minutes: end });
  }
  // In the hour that repeats on the fall-back night, the end can resolve to the first pass of that hour.
  if (live && endsAt <= epochMs) endsAt += 60 * MIN;

  let nextStartAt = null;
  for (let offset = 0; offset <= 7 && nextStartAt === null; offset += 1) {
    if (!runsOn(now.dow + offset)) continue;
    const candidate = pacificToEpoch({ ...addDays(date, offset), minutes: start });
    if (candidate > epochMs) nextStartAt = candidate;
  }

  return { live, endsAt, nextStartAt };
}

/** A venue's status across all of its windows. `window` is the one that is live, or the next to start. */
export function venueStatus(venue, epochMs) {
  let liveEnd = null;
  let liveWindow = null;
  let nextStart = null;
  let nextWindow = null;
  for (const w of venue.windows || []) {
    const s = windowStatus(w, epochMs);
    if (s.live && (liveEnd === null || s.endsAt > liveEnd)) {
      liveEnd = s.endsAt;
      liveWindow = w;
    }
    if (s.nextStartAt !== null && (nextStart === null || s.nextStartAt < nextStart)) {
      nextStart = s.nextStartAt;
      nextWindow = w;
    }
  }
  const live = liveEnd !== null;
  return {
    live,
    endsAt: liveEnd,
    endsInMin: live ? Math.round((liveEnd - epochMs) / MIN) : null,
    nextStartAt: nextStart,
    startsInMin: nextStart === null ? null : Math.round((nextStart - epochMs) / MIN),
    window: live ? liveWindow : nextWindow,
  };
}

const isPrice = (n) => typeof n === 'number' && Number.isFinite(n);

/**
 * The discount on one deal item. Worked out only from what the venue publishes:
 * both prices ("prices"), or a percentage the venue states itself ("stated"). Otherwise unknown (null).
 */
export function itemDiscount(deal) {
  const { hh_price: hh, regular_price: regular, pct_off_stated: pct, amount_off_stated: amount } = deal;
  if (isPrice(hh) && isPrice(regular) && regular > 0 && hh <= regular) {
    return {
      pct: Math.round(((regular - hh) / regular) * 100),
      basis: 'prices',
      saves: Math.round((regular - hh) * 100) / 100,
    };
  }
  if (isPrice(pct) && pct > 0 && pct <= 100) return { pct, basis: 'stated', saves: null };
  return { pct: null, basis: null, saves: isPrice(amount) ? amount : null };
}

/**
 * A venue's headline discount, food first: its biggest verified discount on a food item, and the item it is on.
 * Only when no food item has a verified discount does the biggest drink discount stand in, marked kind 'drink'.
 * (The map is for eating: a place should not lead with a margarita when it also has half-price tacos.)
 */
export function venueDiscount(venue) {
  const none = { pct: null, basis: null, item: null, kind: null };
  let food = none;
  let drink = none;
  let verifiedItems = 0;
  for (const deal of venue.deals || []) {
    const d = itemDiscount(deal);
    if (d.pct === null) continue;
    verifiedItems += 1;
    const kind = deal.category === 'food' ? 'food' : 'drink';
    const best = kind === 'food' ? food : drink;
    if (best.pct !== null && d.pct <= best.pct) continue;
    const next = { pct: d.pct, basis: d.basis, item: deal.item, kind };
    if (kind === 'food') food = next; else drink = next;
  }
  return { ...(food.pct !== null ? food : drink), verifiedItems };
}

const happyHourPrices = (venue) => (venue.deals || []).map((d) => d.hh_price).filter(isPrice);

export function cheapestPrice(venue) {
  const prices = happyHourPrices(venue);
  return prices.length ? Math.min(...prices) : null;
}

/** Price bands for the median happy-hour item: tier 1 up to $7, tier 2 up to $12, tier 3 above. */
export const TIER_LIMITS = [7, 12];

export function priceTier(venue) {
  const prices = happyHourPrices(venue).sort((a, b) => a - b);
  if (!prices.length) return null;
  const mid = prices.length / 2;
  const median = prices.length % 2 ? prices[Math.floor(mid)] : (prices[mid - 1] + prices[mid]) / 2;
  if (median <= TIER_LIMITS[0]) return 1;
  if (median <= TIER_LIMITS[1]) return 2;
  return 3;
}

/** Straight-line (great-circle) distance in miles. Not walking distance. */
export function distanceMiles(a, b) {
  if (!a || !b) return null;
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(h));
}

export const SOON_MINUTES = 120;

/** Is the venue live at `now`, or does one of its windows still start before midnight Pacific that day? */
function onToday(status, now) {
  if (status.live) return true;
  if (status.nextStartAt === null) return false;
  const a = pacificParts(now);
  const b = pacificParts(status.nextStartAt);
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

/**
 * filters: { cuisines: string[], minDiscount: number, when: 'any'|'live'|'soon'|'today', maxTier: 1|2|3 }
 * ctx: { now: epochMs, origin: {lat, lng} | null }
 * A minimum discount keeps only venues whose published prices prove it; unknown discounts drop out.
 */
export function filterVenues(venues, filters = {}, ctx = {}) {
  const { cuisines = [], minDiscount = 0, when = 'any', maxTier = null } = filters;
  return venues.filter((v) => {
    if (cuisines.length && !cuisines.includes(v.cuisine)) return false;
    if (minDiscount > 0) {
      const { pct } = venueDiscount(v);
      if (pct === null || pct < minDiscount) return false;
    }
    if (maxTier !== null) {
      const tier = priceTier(v);
      if (tier === null || tier > maxTier) return false;
    }
    if (when !== 'any') {
      const s = venueStatus(v, ctx.now);
      if (when === 'live' && !s.live) return false;
      if (when === 'soon' && !(s.live || (s.startsInMin !== null && s.startsInMin <= SOON_MINUTES))) return false;
      if (when === 'today' && !onToday(s, ctx.now)) return false;
    }
    return true;
  });
}

const byNumber = (a, b) => {
  // nulls (unknown) always sort last
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
};

const negate = (n) => (n === null ? null : -n); // biggest first, unknown still last

/**
 * key: 'best'    biggest verified food discount; then places with only a drink discount; then nearest
 *      'nearest'  distance from ctx.origin
 *      'time'     live first (most time left), then soonest to start
 *      'cheapest' lowest happy-hour price
 * Returns a new array.
 */
export function sortVenues(venues, key, ctx = {}) {
  const rows = venues.map((v) => {
    const headline = venueDiscount(v);
    return {
      v,
      pct: headline.pct,
      tier: { food: 0, drink: 1 }[headline.kind] ?? 2,
      dist: distanceMiles(ctx.origin, v),
      status: key === 'time' ? venueStatus(v, ctx.now) : null,
      cheapest: cheapestPrice(v),
    };
  });
  const name = (a, b) => a.v.name.localeCompare(b.v.name);
  const compare = {
    // tier: 0 a verified food discount, 1 drinks only, 2 nothing verified
    best: (a, b) => a.tier - b.tier || byNumber(negate(a.pct), negate(b.pct)) || byNumber(a.dist, b.dist) || name(a, b),
    nearest: (a, b) => byNumber(a.dist, b.dist) || name(a, b),
    time: (a, b) => {
      if (a.status.live !== b.status.live) return a.status.live ? -1 : 1;
      if (a.status.live) return b.status.endsInMin - a.status.endsInMin || name(a, b);
      return byNumber(a.status.startsInMin, b.status.startsInMin) || name(a, b);
    },
    cheapest: (a, b) => byNumber(a.cheapest, b.cheapest) || byNumber(a.dist, b.dist) || name(a, b),
  }[key];
  if (!compare) throw new Error(`Unknown sort: ${key}`);
  return rows.sort(compare).map((r) => r.v);
}

/** How many venues are live at the start of each slot of a Pacific calendar day (48 half-hours by default). */
export function liveCountsBySlot(venues, date, slotMinutes = 30) {
  const counts = [];
  for (let m = 0; m < DAY_MIN; m += slotMinutes) {
    const at = pacificToEpoch({ ...date, minutes: m });
    counts.push(venues.reduce((n, v) => n + (venueStatus(v, at).live ? 1 : 0), 0));
  }
  return counts;
}

export function formatDuration(minutes) {
  if (minutes < 1) return 'under a minute';
  const days = Math.floor(minutes / DAY_MIN);
  const hours = Math.floor((minutes % DAY_MIN) / 60);
  minutes = Math.round(minutes);
  const mins = minutes % 60;
  const parts = [];
  if (days) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`);
  if (hours) parts.push(`${hours} hr`);
  if (mins && !days) parts.push(`${mins} min`);
  return parts.join(' ');
}

export function formatDistance(miles) {
  if (miles === null || miles === undefined) return '';
  if (miles < 0.1) return `${Math.round((miles * 5280) / 50) * 50} ft`;
  if (miles < 10) return `${miles.toFixed(1)} mi`;
  return `${Math.round(miles)} mi`;
}

const WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']; // how a week is read aloud
const DAY_NAMES = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };

/** ['mon','tue','wed'] -> "Mon to Wed". Runs of three or more become a range; shorter ones are listed. */
export function formatDays(days) {
  const on = WEEK.filter((d) => days.includes(d));
  if (on.length === 7) return 'Every day';
  const parts = [];
  for (let i = 0; i < on.length;) {
    let j = i;
    while (j + 1 < on.length && WEEK.indexOf(on[j + 1]) === WEEK.indexOf(on[j]) + 1) j += 1;
    if (j - i >= 2) parts.push(`${DAY_NAMES[on[i]]} to ${DAY_NAMES[on[j]]}`);
    else for (let k = i; k <= j; k += 1) parts.push(DAY_NAMES[on[k]]);
    i = j + 1;
  }
  return parts.join(', ');
}

function clock(hm) {
  const total = parseHM(hm);
  if (total === 0) return { text: 'midnight', period: null };
  if (total === 720) return { text: 'noon', period: null };
  const h = Math.floor(total / 60);
  const m = total % 60;
  const hour = h % 12 === 0 ? 12 : h % 12;
  return { text: m ? `${hour}:${String(m).padStart(2, '0')}` : `${hour}`, period: h < 12 ? 'am' : 'pm' };
}

export function formatTime(hm) {
  const c = clock(hm);
  return c.period ? `${c.text} ${c.period}` : c.text;
}

/** "Mon to Fri, 3 to 6 pm": am/pm is said once when both ends share it. */
export function formatWindow(window) {
  const a = clock(window.start);
  const b = clock(window.end);
  const times = a.period && a.period === b.period
    ? `${a.text} to ${b.text} ${b.period}`
    : `${formatTime(window.start)} to ${formatTime(window.end)}`;
  return `${formatDays(window.days)}, ${times}`;
}

export function formatMoney(n) {
  if (!isPrice(n)) return '';
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

// ---------- the header count and a venue's links ----------

/** How many deals (records) are live at an instant. Two offers at one place that are both live are two deals. */
export function countLive(venues, epoch) {
  return (venues || []).filter((v) => venueStatus(v, epoch).live).length;
}

const samePage = (a, b) => String(a ?? '').replace(/\/+$/, '') === String(b ?? '').replace(/\/+$/, '');

/**
 * The links shown for a venue, in order: the page the deal was read from (always first: it is how a deal is
 * re-checked), the venue's website when that is a different page, and its Yelp page when one is on file.
 */
export function venueLinks(venue) {
  const links = [{ kind: 'source', label: "Read it on the venue's page", url: venue.source_url }];
  if (venue.website && !samePage(venue.website, venue.source_url)) links.push({ kind: 'website', label: 'Website', url: venue.website });
  if (venue.yelp_url) links.push({ kind: 'yelp', label: 'Yelp', url: venue.yelp_url });
  return links;
}

// ---------- re-checks against the venue's page ----------

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const longDate = (iso) => { const [y, m, d] = String(iso).split('-').map(Number); return `${MONTH_NAMES[m - 1]} ${d}, ${y}`; };
const shortDate = (iso) => longDate(iso).split(',')[0];

/**
 * What to say about a script's re-check of a deal (tools/recheck.mjs), or '' when there is none.
 * It reports what the script saw on the venue's page and when; it never says a deal is guaranteed.
 * { short: true } gives the warning for the closed row: only when the page no longer shows the deal or did not
 * load. A page a script cannot read is not a reason to doubt the deal, so it gets no warning.
 */
export function recheckNote(result, { short = false } = {}) {
  if (!result || !result.status) return '';
  const on = longDate(result.at);
  if (short) {
    if (result.status === 'not_found') return `Not found on the venue's page ${shortDate(result.at)}. Check before you go.`;
    if (result.status === 'unreachable') return `The venue's page did not load ${shortDate(result.at)}. Check before you go.`;
    return '';
  }
  switch (result.status) {
    case 'confirmed': {
      // Prices are named only when every one was found. Menus often print them without a dollar sign, which
      // the script does not count, so a missing price says nothing either way.
      const { found = 0, of = 0 } = result.prices || {};
      const prices = of > 0 && found === of ? (of === 1 ? ' and the listed price' : ` and all ${of} listed prices`) : '';
      return `Re-checked ${on}: the venue's page still has these words${prices}.`;
    }
    case 'partly': return `Re-checked ${on}: the page still names a happy hour, but the wording has changed (${result.prices?.found ?? 0} of ${result.prices?.of ?? 0} prices found). Check before you go.`;
    case 'not_found': return `On ${on} a script could not find these words or prices on the venue's page. The deal may have changed, or the page may show its menu in a way a script cannot read. Check before you go.`;
    case 'unreadable': return `On ${on} a script could not read the venue's page (a picture menu, a file, or a menu that appears after a button is pressed). A script cannot re-check this one: the date above is when the page was last read.`;
    case 'unreachable': return `On ${on} the venue's page did not load. Check before you go.`;
    case 'blocked': return `On ${on} this was not re-checked: the venue's site does not allow scripts to read this page.`;
    default: return '';
  }
}

// ---------- the "every place" layer (OpenStreetMap) ----------
// OpenStreetMap says a place exists and where. These rules tie that layer to the checked deals without ever
// treating a mapped place as a deal.

const FILLER = new Set(['the', 'restaurant', 'bar', 'and']);

/** A name as comparable words: lower case, no accents or punctuation, filler words dropped. */
export function nameTokens(name) {
  const words = String(name ?? '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/['\u2019]s\b/g, '').replace(/['\u2019]/g, '').replace(/[^a-z0-9]+/g, ' ')
    .trim().split(' ').filter(Boolean);
  const kept = words.filter((w) => !FILLER.has(w));
  return kept.length ? kept : words;
}

/**
 * How close a mapped place has to be to a checked venue to be the same place. About 60 metres for a name that
 * only partly agrees; about 150 metres for the very same name, because a geocoded pin can land on the far side
 * of a large building or a pier.
 */
export const SAME_PLACE_MILES = 0.0373;
export const SAME_NAME_MILES = 0.0932;

/** 'exact' when the names are the same, 'close' when they clearly mean the same place, else null. */
function nameAgreement(a, b) {
  if (!a.length || !b.length) return null;
  if (a.join('') === b.join('')) return 'exact'; // also "Horse Feather" and "Horsefeather"
  const setA = new Set(a);
  const setB = new Set(b);
  const shared = [...setA].filter((w) => setB.has(w)).length;
  const small = Math.min(setA.size, setB.size);
  // "Tacolicious" is "Tacolicious Mission": every word of the shorter name is in the longer, and they start alike.
  if (shared === small && a[0] === b[0]) return 'close';
  // A renamed place: most of the words agree.
  return shared / (setA.size + setB.size - shared) >= 0.5 ? 'close' : null;
}

/**
 * The id of the checked venue a mapped place is, or null. Same spot and the same name, allowing for a branch
 * word on one side or a partial rename (see the two distances above). The nearest wins.
 */
export function matchDeal(place, venues) {
  if (!place || typeof place.lat !== 'number' || typeof place.lng !== 'number') return null;
  const words = nameTokens(place.name);
  let best = null;
  for (const v of venues) {
    const d = distanceMiles(place, v);
    if (d === null || d > SAME_NAME_MILES) continue;
    const agreement = nameAgreement(words, nameTokens(v.name));
    if (!agreement || (agreement === 'close' && d > SAME_PLACE_MILES)) continue;
    if (!best || d < best.d) best = { id: v.id, d };
  }
  return best ? best.id : null;
}

const KIND_LABELS = {
  restaurant: 'Restaurant', fast_food: 'Fast food', cafe: 'Cafe', bar: 'Bar', pub: 'Pub',
  biergarten: 'Beer garden', food_court: 'Food court',
};

/** "Restaurant, mexican": the kind of place and the first cuisine OpenStreetMap lists for it. */
export function placeLabel(place) {
  const kind = KIND_LABELS[place.kind] || 'Place';
  const cuisine = String(place.cuisine ?? '').split(';')[0].replace(/_/g, ' ').trim().toLowerCase();
  return cuisine ? `${kind}, ${cuisine}` : kind;
}

/** How many mapped places are within a straight-line distance, and how many of those have a checked deal. */
export function countWithin(places, origin, miles) {
  const out = { total: 0, withDeal: 0 };
  if (!origin) return out;
  for (const p of places) {
    const d = distanceMiles(origin, p);
    if (d === null || d > miles) continue;
    out.total += 1;
    if (p.deal) out.withDeal += 1;
  }
  return out;
}

// ---------- the delivery-offers layer (Uber Eats) ----------
// A delivery listing is a name and an offer. It has no coordinates and no address field, so it goes on the map
// only when a mapped place agrees with it; anything else stays off the map and is counted as not placed.

const NOWHERE = /^san francisco$/i;

/**
 * Split a listing's name into the place's name and where it says it is.
 *   "Halal City (475 6th St)"    -> { base: 'Halal City',  number: '475', street: '6th St', area: null }
 *   "Shake Shack (Cow Hollow)"   -> { base: 'Shake Shack', number: null,  street: null,     area: 'Cow Hollow' }
 */
export function parseListingName(name) {
  let base = String(name ?? '').replace(/[®™]/g, '').trim().replace(/,+$/, '').trim();
  const notes = [];
  base = base.replace(/\(([^()]*)\)/g, (_, inner) => { notes.push(inner.trim()); return ' '; }).replace(/\s+/g, ' ').trim();
  if (!notes.length && base.includes(' - ')) {
    const cut = base.lastIndexOf(' - ');
    notes.push(base.slice(cut + 3).trim());
    base = base.slice(0, cut).trim();
  }
  const out = { base, number: null, street: null, area: null };
  for (const note of notes) {
    const m = note.split(',')[0].trim().match(/^(\d+)[A-Za-z]?\s+(.+?)\.?$/);
    if (m) { out.number = m[1]; out.street = m[2]; }
  }
  if (out.number === null) {
    const area = notes.filter((n) => n && !NOWHERE.test(n)).pop();
    if (area) out.area = area;
  }
  return out;
}

const ORDINALS = { first: '1st', second: '2nd', third: '3rd', fourth: '4th', fifth: '5th', sixth: '6th', seventh: '7th', eighth: '8th', ninth: '9th', tenth: '10th' };
/** The word a street is known by: "Third Street" and "3rd St" are both "3rd". */
const streetWord = (street) => {
  const first = nameTokens(street)[0] || '';
  return ORDINALS[first] || first;
};
/** A mapped place's address as { number, word }, or null when it has none. */
const addressOf = (place) => {
  const m = String(place.addr ?? '').match(/^(\d+)[A-Za-z]?\s+(.+)$/);
  return m ? { number: m[1], word: streetWord(m[2]) } : null;
};

const STREET_TYPE = /\b(st|street|ave|avenue|blvd|boulevard|way|plaza|rd|road|dr|drive)\.?$/i;
/** How near a branch must be to the middle of a named area, and how much nearer than the next branch. */
export const AREA_MILES = 1;
export const AREA_CLEARLY_NEARER = 2;

/**
 * The mapped place a delivery listing is, as { id, by }; or { id: null, why }.
 * Without coordinates there is no "nearby" to lean on, so the name has to carry more than it does in matchDeal:
 *   - by 'address': the listing has a street number, and a place with a name that starts alike is at that
 *     number on that street;
 *   - by 'name': no number, and it is the only place in the city with that name;
 *   - by 'street': several branches, the listing names a street ("Sutter St") and one branch is on it;
 *   - by 'area': several branches, the listing names an area, the caller says where that area is (areaPoint),
 *     and one branch is within AREA_MILES of it and clearly nearer than the next.
 * These rules would sooner leave a listing off the map than put it on the wrong branch.
 * why: 'not_mapped' (no such name), 'several' (branches, nothing to choose by), 'other_address' (the name is
 * mapped, at another address), 'no_address' (the name is mapped, but that place has no address to confirm).
 */
export function matchListing(listing, places, areaPoint = null) {
  const parsed = parseListingName(listing.name);
  const words = nameTokens(parsed.base);
  if (!words.length) return { id: null, why: 'not_mapped' };
  const wordSet = new Set(words);
  const sameName = [];
  const alike = [];
  for (const p of places) {
    const theirs = nameTokens(p.name);
    if (!theirs.length) continue;
    const exact = words.join('') === theirs.join('');
    // "Hinodeya Ramen Union Square" is "Hinodeya Ramen": the mapped name, in full, starts the listing's name.
    const startsWith = theirs.length >= 2 && theirs[0] === words[0] && theirs.every((w) => wordSet.has(w));
    if (exact || startsWith) sameName.push(p);
    if (exact || startsWith || theirs[0] === words[0] || nameAgreement(words, theirs)) alike.push(p);
  }
  if (parsed.number !== null) {
    const word = streetWord(parsed.street);
    const there = alike.filter((p) => { const a = addressOf(p); return a && a.number === parsed.number && a.word === word; });
    if (there.length) return { id: (there.find((p) => sameName.includes(p)) || there[0]).id, by: 'address' };
    if (!sameName.length) return { id: null, why: 'not_mapped' };
    return { id: null, why: sameName.some((p) => !addressOf(p)) ? 'no_address' : 'other_address' };
  }
  if (sameName.length === 1) return { id: sameName[0].id, by: 'name' };
  if (!sameName.length) return { id: null, why: 'not_mapped' };
  if (parsed.area && STREET_TYPE.test(parsed.area)) {
    const word = streetWord(parsed.area);
    const onIt = sameName.filter((p) => addressOf(p)?.word === word);
    if (onIt.length === 1) return { id: onIt[0].id, by: 'street' };
  } else if (parsed.area && areaPoint) {
    const byDistance = sameName.map((p) => ({ p, d: distanceMiles(areaPoint, p) })).filter((x) => x.d !== null).sort((a, b) => a.d - b.d);
    const [first, second] = byDistance;
    if (first && first.d <= AREA_MILES && (!second || second.d >= first.d * AREA_CLEARLY_NEARER)) return { id: first.p.id, by: 'area' };
  }
  return { id: null, why: 'several' };
}

/** One marker per spot: placed offers grouped by position, in the order given. Unplaced offers are left out. */
export function groupBySpot(offers) {
  const spots = new Map();
  for (const o of offers || []) {
    if (typeof o.lat !== 'number' || typeof o.lng !== 'number') continue;
    const key = `${o.lat.toFixed(5)},${o.lng.toFixed(5)}`;
    if (!spots.has(key)) spots.set(key, { key, lat: o.lat, lng: o.lng, offers: [] });
    spots.get(key).offers.push(o);
  }
  return [...spots.values()];
}
