// Where the venues come from, behind one function so the source can change without touching the page.
//
// A places source is  async load() -> { venues, meta }  where each venue has the shape in docs/SCHEMA.md.
//
// Today: the checked list in data/deals.json (read from each venue's own page by an AI research pass).
// Later (docs/GOOGLE.md): Google Places can supply a venue's place id, coordinates, whether it is still
// operating, and the happy hour *times* its owner entered (regularSecondaryOpeningHours, type HAPPY_HOUR).
// Google does not publish what the deal is or what it costs, so the prices and the discount always come from
// the checked list. The Google source would therefore merge into these records, not replace them.

export const handChecked = {
  name: 'Checked list',
  async load(url = 'data/deals.json') {
    const response = await fetch(url, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`);
    const data = await response.json();
    const { venues, ...meta } = data;
    return { venues, meta };
  },
};

/** Every named food and drink place OpenStreetMap has in the city (tools/fetch_osm_places.mjs). No deals in it. */
export const everyPlace = {
  name: 'OpenStreetMap',
  async load(url = 'data/places-osm.json') {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`);
    const { places, ...meta } = await response.json();
    return { places, meta };
  },
};

/**
 * Delivery offers seen on Uber Eats: an optional local file (its format is in docs/SCHEMA.md). It is git-ignored and left out of
 * the built site, so on any other computer this answers null and the page shows no such layer.
 */
export const deliveryOffers = {
  name: 'Uber Eats',
  async load(url = 'data/offers-ubereats.json') {
    const response = await fetch(url, { cache: 'no-cache' });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`);
    return response.json();
  },
};

/**
 * What a script found when it last re-read each deal's source page (tools/recheck.mjs). Keyed by record id.
 * The page works without it: a missing file answers null and the rows simply carry no re-check line.
 */
export const rechecks = {
  name: 'Re-check of source pages',
  async load(url = 'data/recheck.json') {
    const response = await fetch(url, { cache: 'no-cache' });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`);
    return response.json();
  },
};

/**
 * Turn Google's happy hour periods into this app's windows. Pure, so it can be used and tested without a key.
 * `secondaryHours` is a Place's regularSecondaryOpeningHours (REST shape: periods[].open/close with day 0-6,
 * hour, minute; 0 is Sunday). Returns [] when the place has no HAPPY_HOUR entry.
 */
export function windowsFromGoogleHours(secondaryHours) {
  const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const hm = (p) => `${String(p.hour ?? 0).padStart(2, '0')}:${String(p.minute ?? 0).padStart(2, '0')}`;
  const grouped = new Map();
  for (const hours of secondaryHours || []) {
    if (hours.secondaryHoursType !== 'HAPPY_HOUR') continue;
    for (const period of hours.periods || []) {
      if (!period.open || !period.close) continue;
      const key = `${hm(period.open)}-${hm(period.close)}`;
      if (!grouped.has(key)) grouped.set(key, { days: [], start: hm(period.open), end: hm(period.close) });
      const day = DAYS[period.open.day];
      if (!grouped.get(key).days.includes(day)) grouped.get(key).days.push(day);
    }
  }
  return [...grouped.values()];
}

/**
 * Picks that ship with the page (data/picks.json), and picks a tool wrote on this computer from Reddit
 * (data/picks-reddit.json, git-ignored and left out of the built site). Either can be missing: null.
 */
const optional = (name, file) => ({
  name,
  async load(url = `data/${file}`) {
    const response = await fetch(url, { cache: 'no-cache' });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`);
    return response.json();
  },
});
export const shippedPicks = optional('Picks', 'picks.json');
export const redditPicks = optional('Reddit picks', 'picks-reddit.json');
