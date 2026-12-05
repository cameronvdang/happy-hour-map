// The page. All rules (what is live, discounts, sorting, filtering, distance) live in logic.js; this file only
// holds state, draws it, and listens. The map and the venue list each sit behind an adapter (adapters/).
import {
  DAYS, SOON_MINUTES, TIER_LIMITS,
  pacificParts, pacificToEpoch, addDays,
  venueStatus, venueDiscount, itemDiscount, cheapestPrice, priceTier,
  distanceMiles, filterVenues, sortVenues, liveCountsBySlot,
  formatDuration, formatDistance, formatWindow, formatTime, formatMoney,
  placeLabel, countWithin, groupBySpot, parseListingName, venueLinks, countLive, recheckNote,
} from './logic.js';
import { handChecked, everyPlace, deliveryOffers, rechecks, shippedPicks, redditPicks } from './adapters/places.js';
import {
  parsePostLink, findPlaces, makePick, putPick, addCreator, mergePicks, picksForVenue, pickSpots, pickSummary, picksNote,
} from './picks.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Only http(s) links are ever written into the page, whatever the data file says.
const safeUrl = (u) => (/^https?:\/\//i.test(String(u ?? '')) ? u : '#');
const pad2 = (n) => String(n).padStart(2, '0');
const hm = (minutes) => `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;
const DAY_LABEL = { sun: 'Sun', mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Where distances start when the browser's location is off, and the other choices offered.
const START_POINTS = [
  { label: 'Union Square', lat: 37.7880, lng: -122.4075 },
  { label: 'Ferry Building', lat: 37.7955, lng: -122.3937 },
  { label: 'Mission, 16th St BART', lat: 37.7650, lng: -122.4197 },
  { label: 'Castro, Castro and Market', lat: 37.7626, lng: -122.4350 },
  { label: 'Hayes Valley, Patricia’s Green', lat: 37.7763, lng: -122.4243 },
  { label: 'North Beach, Washington Square', lat: 37.8008, lng: -122.4100 },
  { label: 'Marina, Chestnut and Fillmore', lat: 37.8007, lng: -122.4360 },
  { label: 'SoMa, 4th and King Caltrain', lat: 37.7765, lng: -122.3949 },
  { label: 'Inner Richmond, Clement and 6th', lat: 37.7830, lng: -122.4645 },
  { label: 'Inner Sunset, 9th and Irving', lat: 37.7640, lng: -122.4662 },
];
const SF_CENTER = { lat: 37.7749, lng: -122.4194 };
const TOO_FAR_MILES = 30;

const SORTS = [
  { key: 'best', label: 'Biggest discount', says: 'ranked by biggest published food discount, then drink-only discounts, then by distance' },
  { key: 'nearest', label: 'Nearest', says: 'nearest first' },
  { key: 'time', label: 'Time', says: 'what is on first, most time left at the top, then what starts next' },
  { key: 'cheapest', label: 'Lowest price', says: 'lowest happy hour price first' },
];
const DISCOUNT_STEPS = [0, 20, 30, 50];
const WHEN_OPTIONS = [
  { key: 'any', label: 'Any time' },
  { key: 'live', label: 'Live now' },
  { key: 'soon', label: 'Live or within 2 hours' },
  { key: 'today', label: 'Live or later today' },
];
const TIER_OPTIONS = [
  { key: null, label: 'Any price' },
  { key: 1, label: '$', hint: `typical item ${formatMoney(TIER_LIMITS[0])} or less` },
  { key: 2, label: '$$ or less', hint: `typical item ${formatMoney(TIER_LIMITS[1])} or less` },
];

const state = {
  venues: [],
  meta: {},
  sort: 'best',
  filters: { cuisines: [], minDiscount: 0, when: 'any', maxTier: null },
  openFilter: null,
  openId: null,
  scrub: null, // null = follow the clock; otherwise { dayOffset, minutes } on the Pacific calendar
  origin: { point: START_POINTS[0], kind: 'chosen', label: START_POINTS[0].label },
  locationNote: '',
  // The "every place" layer: every mapped food place, loaded the first time it is switched on.
  everyPlace: false,
  places: null,
  placeCard: null,
  // Delivery offers seen on Uber Eats: a local file, so this stays null anywhere but this computer.
  offers: null,
  offerSpots: [],
  offersOn: false,
  offerCard: null,
  // What a script found when it last re-read each deal's source page (data/recheck.json), or null.
  recheck: null,
  // Picks: tips from posts (picks.js). `given` came with the page or from a local file; `own` is this browser's.
  picksGiven: { creators: [], picks: [] },
  picksOwn: { creators: [], picks: [] },
  picks: { creators: [], picks: [] },
  pickSpots: [],
  picksOn: false,
  pickCard: null,
  pickDraft: null, // the place chosen in the Following form, before the pick is added
  locationOff: false,
  fittedToOrigin: false,
};

let map = null;
let lastMinuteKey = '';

// ---------- time ----------

const liveNow = () => Date.now();
const todayParts = () => pacificParts(liveNow());

/** The instant the page is showing: the clock, or wherever the ribbon was dragged to. */
function shownInstant() {
  if (!state.scrub) return liveNow();
  const t = todayParts();
  return pacificToEpoch({ ...addDays(t, state.scrub.dayOffset), minutes: state.scrub.minutes });
}

const clockFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit', second: '2-digit',
});
const dateText = (p) => `${DAY_LABEL[DAYS[p.dow]]}, ${MONTHS[p.month - 1]} ${p.day}`;
const isoDateText = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
};

function startPhrase(status, now) {
  if (status.startsInMin === null) return '';
  const a = pacificParts(now);
  const b = pacificParts(status.nextStartAt);
  const at = formatTime(hm(b.minutes));
  if (status.startsInMin <= 90) return `starts in ${formatDuration(status.startsInMin)}`;
  if (a.day === b.day && a.month === b.month) return `starts at ${at}`;
  const tomorrow = addDays(a, 1);
  if (tomorrow.day === b.day && tomorrow.month === b.month) return `tomorrow at ${at}`;
  return `${DAY_LABEL[DAYS[b.dow]]} at ${at}`;
}

// ---------- what to show ----------

const ctx = () => ({ now: shownInstant(), origin: state.origin.point });

function shownVenues() {
  const c = ctx();
  return sortVenues(filterVenues(state.venues, state.filters, c), state.sort, c);
}

const placeKey = (v) => `${v.name}|${v.address}`;
const placeCount = (venues) => new Set(venues.map(placeKey)).size;

const cuisineCounts = () => {
  const counts = new Map();
  for (const v of state.venues) counts.set(v.cuisine, (counts.get(v.cuisine) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};

// ---------- drawing ----------

function drawClock() {
  const now = liveNow();
  $('clock-time').textContent = clockFormat.format(now).toLowerCase();
  const p = pacificParts(now);
  $('clock-date').textContent = dateText(p);
  const minuteKey = `${p.day}-${p.minutes}`;
  if (minuteKey !== lastMinuteKey) {
    lastMinuteKey = minuteKey;
    if (state.venues.length) draw();
  }
}

function drawStatus() {
  const now = shownInstant();
  const live = countLive(state.venues, now);
  const then = state.scrub ? ' then' : '';
  if (live) {
    $('status').innerHTML = `<b>${live} ${live === 1 ? 'deal' : 'deals'} live${then}</b>`;
    return;
  }
  // Nothing live: say what starts next, so the line is never a dead end.
  let next = null;
  for (const v of state.venues) {
    const status = venueStatus(v, now);
    if (status.startsInMin !== null && (!next || status.startsInMin < next.status.startsInMin)) next = { v, status };
  }
  $('status').textContent = `No deals live${then}.${next ? ` Next: ${next.v.name}, ${startPhrase(next.status, now)}.` : ''}`;
}

function drawDays() {
  const t = todayParts();
  const selected = state.scrub ? state.scrub.dayOffset : 0;
  $('days').innerHTML = Array.from({ length: 7 }, (_, i) => {
    const d = addDays(t, i);
    const dow = new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
    const label = i === 0 ? 'Today' : `${DAY_LABEL[DAYS[dow]]} ${d.day}`;
    return `<button type="button" class="day" data-day="${i}" aria-pressed="${i === selected}">${label}</button>`;
  }).join('');
}

let ribbonCache = { key: '', counts: [] };
function drawRibbon() {
  const now = shownInstant();
  const p = pacificParts(now);
  // The bars count what is live through the day for the current cuisine, discount and price choices.
  const pool = filterVenues(state.venues, { ...state.filters, when: 'any' }, ctx());
  const key = `${p.year}-${p.month}-${p.day}|${JSON.stringify(state.filters)}|${state.venues.length}`;
  if (ribbonCache.key !== key) {
    ribbonCache = { key, counts: liveCountsBySlot(pool, { year: p.year, month: p.month, day: p.day }) };
  }
  const { counts } = ribbonCache;
  const max = Math.max(1, ...counts);
  const here = Math.floor(p.minutes / 30);
  $('ribbon-bars').innerHTML = counts
    .map((n, i) => `<i class="${i === here ? 'is-here' : ''}" style="height:${n ? Math.max(8, Math.round((n / max) * 100)) : 0}%"></i>`)
    .join('');
  const pct = (p.minutes / 1440) * 100;
  const head = $('ribbon-head');
  head.style.left = `${pct}%`;
  head.classList.toggle('is-right', pct > 72);
  const label = formatTime(hm(p.minutes));
  $('ribbon-label').textContent = state.scrub ? label : `now, ${label}`;
  const ribbon = $('ribbon');
  ribbon.classList.toggle('is-live', !state.scrub);
  ribbon.setAttribute('aria-valuenow', String(p.minutes));
  ribbon.setAttribute('aria-valuetext', `${dateText(p)}, ${label}, ${counts[here]} live`);

  // Following the clock needs no words; the line only appears when another time is being looked at.
  $('when-text').textContent = state.scrub ? `Showing ${dateText(p)} at ${label}.` : '';
  $('when-line').hidden = !state.scrub;
  $('back-to-now').hidden = !state.scrub;
}

function drawControls() {
  $('sort').innerHTML = SORTS
    .map((s) => `<button type="button" data-sort="${s.key}" aria-pressed="${state.sort === s.key}">${s.label}</button>`)
    .join('');

  const f = state.filters;
  const pills = [
    { key: 'discount', set: f.minDiscount > 0, label: f.minDiscount > 0 ? `${f.minDiscount}% off or more` : 'Any discount' },
    { key: 'cuisine', set: f.cuisines.length > 0, label: f.cuisines.length === 0 ? 'All cuisines' : f.cuisines.length === 1 ? f.cuisines[0] : `${f.cuisines[0]} + ${f.cuisines.length - 1}` },
    { key: 'time', set: f.when !== 'any', label: WHEN_OPTIONS.find((o) => o.key === f.when).label },
    { key: 'price', set: f.maxTier !== null, label: TIER_OPTIONS.find((o) => o.key === f.maxTier).label },
  ];
  $('filters').innerHTML = pills
    .map((p) => `<button type="button" data-filter="${p.key}" class="${p.set ? 'is-set' : ''}" aria-expanded="${state.openFilter === p.key}" aria-controls="filter-panel">${esc(p.label)}</button>`)
    .join('');

  const panel = $('filter-panel');
  panel.hidden = !state.openFilter;
  if (!state.openFilter) return;
  const chip = (attrs, label, on, small = '') => `<button type="button" class="chip" ${attrs} aria-pressed="${on}">${esc(label)}${small ? `<small>${esc(small)}</small>` : ''}</button>`;
  let title = '';
  let chips = '';
  if (state.openFilter === 'discount') {
    title = 'Only places whose published prices prove at least this much off food, or off a drink where no food price can be compared. Places that do not publish a regular price drop out.';
    chips = DISCOUNT_STEPS.map((n) => chip(`data-discount="${n}"`, n ? `${n}% or more` : 'Any discount', f.minDiscount === n)).join('');
  } else if (state.openFilter === 'cuisine') {
    title = 'Pick as many as you like.';
    chips = chip('data-cuisine=""', 'All cuisines', f.cuisines.length === 0)
      + cuisineCounts().map(([c, n]) => chip(`data-cuisine="${esc(c)}"`, c, f.cuisines.includes(c), String(n))).join('');
  } else if (state.openFilter === 'time') {
    title = state.scrub ? 'Counted from the time shown on the strip.' : 'Counted from the clock, Pacific time.';
    chips = WHEN_OPTIONS.map((o) => chip(`data-when="${o.key}"`, o.label, f.when === o.key)).join('');
  } else if (state.openFilter === 'price') {
    title = 'Based on the typical (median) happy hour price a place lists.';
    chips = TIER_OPTIONS.map((o) => chip(`data-tier="${o.key ?? ''}"`, o.label, f.maxTier === o.key, o.hint || '')).join('');
  }
  panel.innerHTML = `<p class="filterpanel__title">${esc(title)}</p><div class="filterpanel__chips">${chips}</div>`;
}

function saveBlock(v) {
  const d = venueDiscount(v);
  if (d.pct !== null) {
    // Food leads. When only a drink has a comparable price, the row says it is a drink.
    const what = d.kind === 'drink' ? `Drink: ${d.item}` : d.item;
    return `<span class="save__pct">${d.pct}<small>% off</small></span><span class="save__on">${esc(what)}</span>`;
  }
  const cheapest = cheapestPrice(v);
  const first = v.deals[0] || {};
  const lead = cheapest !== null ? `from ${formatMoney(cheapest)}`
    : first.amount_off_stated ? `${formatMoney(first.amount_off_stated)} off` : 'Deal';
  return `<span class="save__from">${esc(lead)}</span><span class="save__unknown">regular price not published</span>`;
}

function statusLine(status, now) {
  if (status.live) {
    const soon = status.endsInMin <= 30;
    return `<span class="tag tag--live">Live</span><span class="${soon ? 'ends-soon' : ''}">ends in ${formatDuration(status.endsInMin)}</span>`;
  }
  const phrase = startPhrase(status, now);
  if (!phrase) return '<span class="tag tag--off">No times listed</span>';
  const next = status.startsInMin <= SOON_MINUTES;
  return `<span class="tag ${next ? 'tag--next' : 'tag--off'}">${next ? 'Next' : 'Later'}</span><span>${esc(phrase)}</span>`;
}

function dealRow(deal) {
  const d = itemDiscount(deal);
  let price = '';
  if (deal.hh_price !== null && deal.hh_price !== undefined) {
    price = formatMoney(deal.hh_price);
    if (d.basis === 'prices') price += `<s>${formatMoney(deal.regular_price)}</s>`;
  } else if (deal.amount_off_stated) {
    price = `${formatMoney(deal.amount_off_stated)} off`;
  } else if (deal.regular_price !== null && deal.regular_price !== undefined) {
    price = `<s>${formatMoney(deal.regular_price)}</s>`;
  }
  let off = '<span>regular price not published</span>';
  if (d.basis === 'prices') off = `<b>${d.pct}% off</b>`;
  else if (d.basis === 'stated') off = `<b>${d.pct}% off</b><span class="deals__note">as the venue states it</span>`;
  const note = deal.note ? `<span class="deals__note">${esc(deal.note)}</span>` : '';
  return `<tr><td>${esc(deal.item)}${note}</td><td class="deals__price">${price}</td><td class="deals__off">${off}</td></tr>`;
}

function bodyBlock(v, dist) {
  const windows = v.windows
    .map((w) => `${esc(formatWindow(w))}${w.all_day ? ' (all day)' : ''}${w.note ? `, ${esc(w.note)}` : ''}`)
    .join('<br>');
  const directions = `https://www.openstreetmap.org/directions?to=${Number(v.lat)}%2C${Number(v.lng)}`;
  const where = `${esc(v.address)}${dist !== null ? ` (${formatDistance(dist)} in a straight line)` : ''}`;
  return `<div class="row__body">
    <table class="deals"><tbody>${v.deals.map(dealRow).join('')}</tbody></table>
    <div class="body__when"><span class="body__label">${v.kind === 'standing_deal' ? 'Weekly deal' : 'Happy hour'}, Pacific time</span><br>${windows}</div>
    <div class="body__where"><span class="body__label">Where</span><br>${where}</div>
    <div class="body__links">
      ${venueLinks(v).map((l) => `<a href="${esc(safeUrl(l.url))}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join('\n      ')}
      <a href="${directions}" target="_blank" rel="noopener">Directions</a>
    </div>
    <p class="body__source">Checked ${esc(isoDateText(v.checked))} against the venue's own page, which says: <q>${esc(v.source_quote)}</q>${v.confidence_note ? ` Note: ${esc(v.confidence_note)}` : ''}</p>
    ${recheckLine(v)}
    ${deliveryNote(v)}
    ${picksBlock(v)}
  </div>`;
}

// The re-check never changes a row's rank or its "live" tag: those come from the first read of the venue's page. It only adds
// what a script saw on the venue's page afterwards, and a warning when the page no longer shows the deal.
const recheckOf = (v) => state.recheck?.results?.[v.id];

function recheckLine(v) {
  const note = recheckNote(recheckOf(v));
  if (!note) return '';
  return `<p class="body__recheck body__recheck--${esc(recheckOf(v).status)}">${esc(note)}</p>`;
}

function recheckWarning(v) {
  const note = recheckNote(recheckOf(v), { short: true });
  return note ? `<span class="row__warn">${esc(note)}</span>` : '';
}

function drawList(list, now) {
  const sort = SORTS.find((s) => s.key === state.sort);
  const from = state.origin.kind === 'device' ? 'you' : state.origin.label;
  const says = sort.says.replace('by distance', `by distance from ${from}`).replace('nearest first', `nearest to ${from} first`);
  $('ranking').textContent = `Showing ${list.length} of ${state.venues.length} deals, ${says}.`;

  if (!list.length) {
    $('list').innerHTML = `<li class="empty">Nothing matches those choices at this time.<br><button type="button" class="btn" id="clear-filters">Clear the filters</button></li>`;
    return;
  }
  // In the default order the list has up to three parts. A short line marks where each of the later two starts,
  // so an 18% food deal sitting above a 50% drink deal reads as intended.
  const PART_STARTS = {
    drink: 'Drinks only from here: these places publish no food price to compare.',
    none: 'No regular price published from here, so no discount can be worked out.',
  };
  let part = 'food';
  $('list').innerHTML = list.map((v, i) => {
    let divider = '';
    if (state.sort === 'best') {
      const kind = venueDiscount(v).kind || 'none';
      if (kind !== part && PART_STARTS[kind]) divider = `<li class="part">${PART_STARTS[kind]}</li>`;
      part = kind;
    }
    const status = venueStatus(v, now);
    const dist = distanceMiles(state.origin.point, v);
    const tier = priceTier(v);
    const meta = [v.neighborhood, v.cuisine, tier ? '$'.repeat(tier) : '', formatDistance(dist)].filter(Boolean).join(', ');
    const open = state.openId === v.id;
    return `${divider}<li class="row${open ? ' is-open' : ''}" id="row-${esc(v.id)}">
      <button type="button" class="row__head" data-id="${esc(v.id)}" aria-expanded="${open}">
        <span class="row__rank">${i + 1}</span>
        <span class="row__main">
          <span class="row__name">${esc(v.name)}${v.offer ? `<small>${esc(v.offer)}</small>` : ''}</span>
          <span class="row__meta">${esc(meta)}</span>
          <span class="row__status">${statusLine(status, now)}</span>
          ${recheckWarning(v)}
          ${pickBadge(v)}
        </span>
        <span class="row__save">${saveBlock(v)}</span>
      </button>
      ${open ? bodyBlock(v, dist) : ''}
    </li>`;
  }).join('');
}

function drawPins(list, now) {
  if (!map) return;
  map.setPins(list.map((v) => {
    const status = venueStatus(v, now);
    const d = venueDiscount(v);
    const state_ = status.live ? 'live' : status.startsInMin !== null && status.startsInMin <= SOON_MINUTES ? 'soon' : 'off';
    return {
      id: v.id, lat: v.lat, lng: v.lng, state: state_,
      label: d.pct !== null ? `${d.pct}%` : '',
      title: `${v.name}${v.offer ? ` (${v.offer})` : ''}${d.pct !== null ? `, up to ${d.pct}% off ${d.kind === 'drink' ? 'a drink' : 'food'}` : ''}${status.live ? ', live' : ''}`,
    };
  }));
  map.select(state.openId);
}

function drawOrigin() {
  const o = state.origin;
  $('origin-text').textContent = o.kind === 'device' ? 'Distances from your location'
    : `${state.locationOff ? 'Location is off. ' : ''}Distances from ${o.label}`;
  $('origin-note').textContent = state.locationNote;
  if (map) map.setOrigin(o.point, o.kind);
}

function draw() {
  const now = shownInstant();
  const list = shownVenues();
  drawStatus();
  drawDays();
  drawRibbon();
  drawControls();
  drawList(list, now);
  drawPins(list, now);
  drawOrigin();
  drawEveryPlace();
  drawOffers();
  drawPicks();
}

// ---------- every place (OpenStreetMap) ----------

const NEAR_MILES = 0.5;
const number = (n) => n.toLocaleString('en-US');

/** The switch on the map, the line beside it, and the card for a tapped dot. */
function drawEveryPlace(view = map ? map.showBackground(state.everyPlace) : { on: false, zoomedIn: false }) {
  $('every-place').setAttribute('aria-pressed', String(state.everyPlace));
  const note = $('every-place-note');
  note.hidden = !state.everyPlace;
  if (state.everyPlace) {
    if (!state.places) {
      note.textContent = 'Loading every place…';
    } else if (!view.zoomedIn) {
      const more = state.places.filter((p) => !p.deal).length;
      note.innerHTML = `${number(more)} more places. <button type="button" class="link" id="every-place-zoom">Zoom in</button> to see them`;
    } else {
      const near = countWithin(state.places, state.origin.point, NEAR_MILES);
      const from = state.origin.kind === 'device' ? 'you' : state.origin.label;
      note.textContent = `${number(near.total)} places within half a mile of ${from}, ${near.withDeal} with a deal here`;
    }
  }
  drawCard();
}

/** The card over the map: a tapped delivery offer, or a tapped mapped place. */
function drawCard() {
  const card = $('place-card');
  const picked = state.picksOn ? state.pickSpots.find((s) => s.key === state.pickCard) : null;
  if (picked) { card.hidden = false; card.innerHTML = pickCard(picked); return; }
  const spot = state.offersOn ? state.offerSpots.find((s) => s.key === state.offerCard) : null;
  if (spot) { card.hidden = false; card.innerHTML = offerCard(spot); return; }
  const place = state.everyPlace && state.places ? state.places.find((p) => p.id === state.placeCard) : null;
  card.hidden = !place;
  if (!place) return;
  const osmType = { n: 'node', w: 'way', r: 'relation' }[place.id[0]];
  const dist = distanceMiles(state.origin.point, place);
  const meta = [placeLabel(place), place.addr, formatDistance(dist)].filter(Boolean).join(', ');
  card.innerHTML = `
    <button type="button" class="btn placecard__close" id="place-card-close">Close</button>
    <div class="placecard__name">${esc(place.name)}</div>
    <div class="placecard__meta">${esc(meta)}</div>
    ${place.hours ? `<div class="placecard__meta">Hours on OpenStreetMap: ${esc(place.hours)}</div>` : ''}
    ${place.happy_hours ? `<div class="placecard__flag">A volunteer listed a happy hour on OpenStreetMap: ${esc(place.happy_hours)}. Not checked with the venue.</div>` : ''}
    <div>No deal on file here.</div>
    <div class="placecard__links">
      ${place.website ? `<a href="${esc(safeUrl(place.website))}" target="_blank" rel="noopener">Website</a>` : ''}
      <a href="https://www.openstreetmap.org/${osmType}/${esc(place.id.slice(1))}" target="_blank" rel="noopener">On OpenStreetMap</a>
    </div>`;
}

// ---------- delivery offers (Uber Eats, this computer only) ----------

const LOCAL_ONLY = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || location.hostname.endsWith('.localhost');
const PLACED_BY = {
  address: 'a mapped place of that name at the street number in its listing',
  name: 'its name: the only place in the city mapped under it',
  street: 'the street in its listing name',
  area: 'the area in its listing name',
  lookup: 'looking up the street address in its listing name',
};
const offerLine = (o) => `<b>${esc(o.promo)}</b>${o.seen_also?.length ? ` (another search minutes apart showed ${esc(o.seen_also.join(', '))})` : ''}`;
const seenText = () => `${isoDateText(state.offers.seen)}, for an order sent to ${state.offers.delivering_to.split(' (')[0]}`;

function offerCard(spot) {
  const [first] = spot.offers;
  const many = spot.offers.length > 1;
  const title = many ? `${spot.offers.length} delivery listings at ${first.addr || 'this spot'}` : (first.place_name || first.name);
  const dist = distanceMiles(state.origin.point, spot);
  const rows = spot.offers.map((o) => `
    <div class="placecard__offer">${many ? `${esc(parseListingName(o.name).base)}: ` : ''}${offerLine(o)}
      <span class="placecard__meta">${esc(o.category)}.</span>
      <a href="${esc(safeUrl(o.url))}" target="_blank" rel="noopener">Open on Uber Eats</a>
    </div>`).join('');
  // The body scrolls inside the map, so a spot with several listings never pushes Close out of view.
  return `
    <button type="button" class="btn placecard__close" id="place-card-close">Close</button>
    <div class="placecard__name">${esc(title)}</div>
    <div class="placecard__meta">${esc([many ? '' : first.addr, formatDistance(dist)].filter(Boolean).join(', '))}</div>
    <div class="placecard__scroll">
      ${rows}
      <div class="placecard__flag">${many ? 'Delivery offers as Uber Eats showed them' : 'A delivery offer as Uber Eats showed it'} on ${esc(seenText())}. Not a happy hour and never ranked here. Offers differ from one search to the next.</div>
      <div class="placecard__meta">Placed by ${PLACED_BY[first.by]}.</div>
    </div>`;
}

/** The line added to a checked venue's row when that same place also showed a delivery offer. */
function deliveryNote(v) {
  if (!state.offersOn || !state.offers) return '';
  const here = state.offers.offers.filter((o) => o.deal === v.id);
  if (!here.length) return '';
  return `<p class="row__delivery">Also on Uber Eats on ${esc(seenText())}: ${here.map(offerLine).join('; ')}. A delivery offer, not part of the happy hour or the ranking. <a href="${esc(safeUrl(here[0].url))}" target="_blank" rel="noopener">Open on Uber Eats</a></p>`;
}

function drawOffers() {
  const button = $('offers');
  button.hidden = !state.offers;
  $('about-offers').hidden = !state.offers;
  if (!state.offers) return;
  button.setAttribute('aria-pressed', String(state.offersOn));
  const note = $('offers-note');
  note.hidden = !state.offersOn;
  const atDeals = state.offers.offers.filter((o) => o.deal).length;
  note.textContent = `${state.offers.placed} of ${state.offers.count} delivery offers placed, seen ${isoDateText(state.offers.seen)}${atDeals ? `. ${atDeals} at a checked happy hour place` : ''}. This computer only.`;
}

async function loadOffers() {
  if (!LOCAL_ONLY) return;
  try {
    const file = await deliveryOffers.load();
    if (!file) return;
    state.offers = file;
    // A checked venue keeps its own pin; its delivery offer is shown in its row instead of a second marker.
    state.offerSpots = groupBySpot(file.offers.filter((o) => !o.deal));
    map.setOffers(state.offerSpots.map((s) => ({
      id: s.key, lat: s.lat, lng: s.lng, count: s.offers.length,
      title: s.offers.length > 1 ? `${s.offers.length} delivery listings` : `${s.offers[0].place_name || s.offers[0].name}: ${s.offers[0].promo} (Uber Eats)`,
    })));
    drawOffers();
  } catch (error) {
    console.warn('The local Uber Eats file did not load; the page works without it.', error);
  }
}

function toggleOffers() {
  state.offersOn = !state.offersOn;
  state.offerCard = null;
  map.showOffers(state.offersOn);
  draw();
}

// ---------- picks (tips from posts) ----------

const PICKS_KEY = 'happyHour.picks';
const todayIso = () => { const t = todayParts(); return `${t.year}-${pad2(t.month)}-${pad2(t.day)}`; };
const SOURCE_NAME = { instagram: 'Instagram', reddit: 'Reddit' };
const openPost = (p) => `<a href="${esc(safeUrl(p.url))}" target="_blank" rel="noopener">Open on ${SOURCE_NAME[p.source] || 'the site'}</a>`;
const pickText = (p) => `${esc(p.by || (p.source === 'reddit' ? 'Reddit' : 'An Instagram post'))}${p.threads > 1 ? `, ${p.threads} threads` : ''}${p.said ? `: ${esc(p.said)}` : ''}`;
const isOwn = (id) => state.picksOwn.picks.some((p) => p.id === id);

/** Put the sets together again and redraw: after loading, and after every change made under Following. */
function setPicks() {
  state.picks = mergePicks(state.picksGiven, state.picksOwn);
  state.pickSpots = pickSpots(state.picks.picks);
  if (map) {
    map.setPicks(state.pickSpots.map((s) => ({ id: s.key, lat: s.lat, lng: s.lng, count: s.picks.length, title: `${s.place}: ${pickSummary(s.picks)}` })));
  }
}

function saveOwnPicks() {
  try { localStorage.setItem(PICKS_KEY, JSON.stringify(state.picksOwn)); } catch (error) { console.warn('Picks could not be saved in this browser.', error); }
  setPicks();
  draw();
  drawFollowing();
}

/** Whatever a stored or loaded file holds, rebuilt through the same rules as the form, so nothing else gets in. */
function cleanPicks(raw) {
  let creators = [];
  for (const c of Array.isArray(raw?.creators) ? raw.creators : []) creators = addCreator(creators, c?.handle, c?.added || todayIso()).creators || creators;
  const picks = [];
  for (const p of Array.isArray(raw?.picks) ? raw.picks : []) {
    const place = typeof p?.lat === 'number' && typeof p?.lng === 'number' && p.place
      ? { name: String(p.place), where: String(p.where ?? ''), lat: p.lat, lng: p.lng, venue: state.venues.some((v) => v.id === p.venue) ? p.venue : null } : null;
    const made = makePick({ link: p?.url, by: p?.by, said: p?.said, place }, /^\d{4}-\d{2}-\d{2}$/.test(p?.added) ? p.added : todayIso());
    if (!made.pick) continue;
    if (Number.isInteger(p.threads) && p.threads > 0) made.pick.threads = p.threads;
    picks.push(made.pick);
  }
  return { creators, picks };
}

async function loadPicks() {
  try { state.picksOwn = cleanPicks(JSON.parse(localStorage.getItem(PICKS_KEY) || 'null')); } catch { /* nothing saved, or not ours */ }
  try {
    const shipped = await shippedPicks.load();
    const local = LOCAL_ONLY ? await redditPicks.load() : null;
    state.picksGiven = mergePicks(cleanPicks(shipped), cleanPicks(local));
  } catch (error) {
    console.warn('The picks file did not load; the page works without it.', error);
  }
  setPicks();
  // Somebody with picks wants to see them; an empty layer stays off.
  state.picksOn = state.picks.picks.length > 0;
  map.showPicks(state.picksOn);
  draw();
}

function drawPicks() {
  $('picks').setAttribute('aria-pressed', String(state.picksOn));
  const note = $('picks-note');
  note.hidden = !state.picksOn;
  if (state.picksOn) note.textContent = picksNote(state.picks);
}

function togglePicks() {
  state.picksOn = !state.picksOn;
  state.pickCard = null;
  map.showPicks(state.picksOn);
  draw();
}

/** Under a checked venue's name: who picked it. Shown whether or not the layer is on, like a re-check warning. */
function pickBadge(v) {
  const here = picksForVenue(state.picks.picks, v, state.venues);
  return here.length ? `<span class="row__pick">${esc(pickSummary(here))}</span>` : '';
}

function picksBlock(v) {
  const here = picksForVenue(state.picks.picks, v, state.venues);
  if (!here.length) return '';
  return `<div class="row__picks"><span class="body__label">Picks</span>
    ${here.map((p) => `<p>${pickText(p)} ${openPost(p)}</p>`).join('')}
    <p class="row__picks-note">A tip from a post, not part of the checked deal above or the ranking.</p></div>`;
}

function pickCard(spot) {
  const dist = distanceMiles(state.origin.point, spot);
  return `
    <button type="button" class="btn placecard__close" id="place-card-close">Close</button>
    <div class="placecard__name">${esc(spot.place)}</div>
    <div class="placecard__meta">${esc([spot.where, formatDistance(dist)].filter(Boolean).join(', '))}</div>
    <div class="placecard__scroll">
      ${spot.picks.map((p) => `<div class="placecard__offer">${pickText(p)} ${openPost(p)}</div>`).join('')}
      <div class="placecard__flag">${spot.picks.length > 1 ? 'Tips from posts' : 'A tip from a post'}, not checked with the venue. No deal on file here, and picks are never ranked.</div>
    </div>`;
}

// The Following dialog: creators, the form for a new pick, and the list of picks.

function drawFollowing() {
  const { creators, picks } = state.picks;
  const count = (handle) => picks.filter((p) => p.by === `@${handle}`).length;
  $('creator-list').innerHTML = creators.length ? creators.map((c) => {
    const n = count(c.handle);
    const own = state.picksOwn.creators.some((o) => o.handle === c.handle);
    return `<li><span><a href="${esc(safeUrl(c.url))}" target="_blank" rel="noopener">@${esc(c.handle)}</a>
      <small>${n ? `${n} ${n === 1 ? 'pick' : 'picks'}` : 'no picks yet'}</small></span>
      ${own ? `<button type="button" class="link" data-unfollow="${esc(c.handle)}">Remove</button>` : ''}</li>`;
  }).join('') : '<li class="following__empty">Nobody yet. Add a creator above, then open their profile and paste the posts you want.</li>';

  const waiting = picks.filter((p) => typeof p.lat !== 'number');
  const ordered = [...waiting, ...picks.filter((p) => typeof p.lat === 'number')];
  $('pick-list').innerHTML = ordered.length ? ordered.map((p) => {
    const placedAt = typeof p.lat === 'number';
    return `<li><span><b>${placedAt ? esc(p.place) : 'Waiting for a place'}</b>
      <small>${pickText(p)}</small> ${openPost(p)}</span>
      <span class="following__acts">
        ${placedAt ? `<button type="button" class="link" data-show="${esc(p.id)}">Show</button>` : `<button type="button" class="link" data-place="${esc(p.id)}">Place it</button>`}
        ${isOwn(p.id) ? `<button type="button" class="link" data-remove="${esc(p.id)}">Remove</button>` : ''}
      </span></li>`;
  }).join('') : '<li class="following__empty">No picks yet.</li>';

  const own = state.picksOwn;
  $('picks-file-note').textContent = own.picks.length || own.creators.length
    ? `${own.creators.length} ${own.creators.length === 1 ? 'creator' : 'creators'} and ${own.picks.length} ${own.picks.length === 1 ? 'pick' : 'picks'} saved in this browser.`
    : 'Nothing saved in this browser yet.';
  $('picks-export').disabled = !(own.picks.length || own.creators.length);
}

function drawPlaceChoices() {
  const box = $('pick-places');
  if (state.pickDraft) {
    box.innerHTML = `<span class="following__chosen">${esc(state.pickDraft.name)}${state.pickDraft.where ? `, ${esc(state.pickDraft.where)}` : ''}${state.pickDraft.checked ? ' (has a checked deal)' : ''}</span>
      <button type="button" class="link" id="pick-place-clear">Change</button>`;
    return;
  }
  const typed = $('pick-place').value;
  const found = findPlaces(typed, state.venues, state.places || []);
  const loading = !state.places ? '<span class="following__hint">Loading more places…</span>' : '';
  box.innerHTML = found.map((f, i) => `<button type="button" class="chip" data-choice="${i}">${esc(f.name)}<small>${esc(f.checked ? 'checked deal' : f.where)}</small></button>`).join('')
    + (typed.trim().length >= 2 && !found.length && state.places ? '<span class="following__hint">No place by that name on the map. Try fewer letters.</span>' : loading);
  box.choices = found;
}

function fail(id, message) {
  $(id).hidden = !message;
  $(id).textContent = message || '';
}

async function openFollowing() {
  drawFollowing();
  drawPlaceChoices();
  $('following').showModal();
  // The place search covers every mapped place, so the list is fetched the first time the dialog opens.
  if (!state.places) {
    try {
      const { places } = await everyPlace.load();
      state.places = places;
      map.setBackground(places.filter((p) => !p.deal).map((p) => ({ id: p.id, lat: p.lat, lng: p.lng, flagged: Boolean(p.happy_hours) })));
    } catch (error) { console.error(error); state.places = []; }
    drawPlaceChoices();
  }
}

function wireFollowing() {
  const dialog = $('following');
  $('following-open').addEventListener('click', openFollowing);
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

  $('creator-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const result = addCreator(state.picksOwn.creators, $('creator-input').value, todayIso());
    fail('creator-error', result.error);
    if (result.error) return;
    state.picksOwn.creators = result.creators;
    $('creator-input').value = '';
    saveOwnPicks();
  });
  $('creator-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-unfollow]');
    if (!b) return;
    state.picksOwn.creators = state.picksOwn.creators.filter((c) => c.handle !== b.dataset.unfollow);
    saveOwnPicks();
  });

  // The "whose post" box only matters for an Instagram link that does not carry the handle.
  const syncBy = () => {
    const post = parsePostLink($('pick-link').value);
    const needed = !post || (post.source === 'instagram' && !post.by);
    $('pick-by').hidden = !needed;
    $('pick-by-label').hidden = !needed;
  };
  $('pick-link').addEventListener('input', syncBy);
  $('pick-place').addEventListener('input', () => { state.pickDraft = null; drawPlaceChoices(); });
  $('pick-places').addEventListener('click', (e) => {
    if (e.target.closest('#pick-place-clear')) { state.pickDraft = null; $('pick-place').value = ''; drawPlaceChoices(); $('pick-place').focus(); return; }
    const b = e.target.closest('[data-choice]');
    if (!b) return;
    state.pickDraft = $('pick-places').choices[Number(b.dataset.choice)];
    $('pick-place').value = state.pickDraft.name;
    drawPlaceChoices();
  });
  $('pick-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if ($('pick-place').value.trim() && !state.pickDraft) { fail('pick-error', 'Choose one of the places listed under the name, or clear the name to add the pick without a place.'); return; }
    // A second place from the same post keeps the creator typed for the first.
    const sameUrl = parsePostLink($('pick-link').value)?.url;
    const known = state.picks.picks.find((p) => p.url === sameUrl && p.by)?.by || '';
    const result = makePick({ link: $('pick-link').value, by: $('pick-by').value || known, said: $('pick-said').value, place: state.pickDraft }, todayIso());
    fail('pick-error', result.error);
    if (result.error) return;
    state.picksOwn.picks = putPick(state.picksOwn.picks, result.pick);
    // Adding a post by somebody new follows them too: that is who the pick is from.
    if (result.pick.source === 'instagram' && result.pick.by) state.picksOwn.creators = addCreator(state.picksOwn.creators, result.pick.by, todayIso()).creators;
    for (const id of ['pick-link', 'pick-by', 'pick-place', 'pick-said']) $(id).value = '';
    state.pickDraft = null;
    if (!state.picksOn) { state.picksOn = true; map.showPicks(true); }
    syncBy();
    drawPlaceChoices();
    saveOwnPicks();
  });

  $('pick-list').addEventListener('click', (e) => {
    const remove = e.target.closest('[data-remove]');
    const place = e.target.closest('[data-place]');
    const show = e.target.closest('[data-show]');
    if (remove) {
      state.picksOwn.picks = state.picksOwn.picks.filter((p) => p.id !== remove.dataset.remove);
      saveOwnPicks();
    } else if (place) {
      // Back into the form with what is known; adding it again replaces the waiting one.
      const p = state.picks.picks.find((x) => x.id === place.dataset.place);
      $('pick-link').value = p.url;
      $('pick-by').value = p.by;
      $('pick-said').value = p.said;
      syncBy();
      $('pick-place').focus();
      $('pick-form-title').scrollIntoView({ block: 'start' });
    } else if (show) {
      const p = state.picks.picks.find((x) => x.id === show.dataset.show);
      dialog.close();
      if (!state.picksOn) { state.picksOn = true; map.showPicks(true); }
      if (p.venue) { openVenue(p.venue, { scroll: true }); return; }
      state.pickCard = pickSpots([p])[0].key;
      state.placeCard = null; state.offerCard = null;
      map.panTo(p);
      draw();
    }
  });

  $('picks-export').addEventListener('click', () => {
    const blob = new Blob([`${JSON.stringify(state.picksOwn, null, 1)}\n`], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `happy-hour-picks-${todayIso()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('picks-import').addEventListener('change', async (e) => {
    const [file] = e.target.files;
    e.target.value = '';
    if (!file) return;
    try {
      const loaded = cleanPicks(JSON.parse(await file.text()));
      state.picksOwn = mergePicks(state.picksOwn, loaded);
      saveOwnPicks();
      $('picks-file-note').textContent = `Loaded ${loaded.picks.length} ${loaded.picks.length === 1 ? 'pick' : 'picks'} and ${loaded.creators.length} ${loaded.creators.length === 1 ? 'creator' : 'creators'} from the file.`;
    } catch {
      $('picks-file-note').textContent = 'That file could not be read as a picks file.';
    }
  });
  syncBy();
}

async function toggleEveryPlace() {
  state.everyPlace = !state.everyPlace;
  state.placeCard = null;
  if (state.everyPlace && !state.places) {
    drawEveryPlace();
    try {
      const { places } = await everyPlace.load();
      state.places = places;
      // Places that are one of the checked deals already have a pin, so they get no dot.
      map.setBackground(places.filter((p) => !p.deal).map((p) => ({ id: p.id, lat: p.lat, lng: p.lng, flagged: Boolean(p.happy_hours) })));
    } catch (error) {
      console.error(error);
      state.everyPlace = false;
      $('every-place-note').hidden = false;
      $('every-place-note').textContent = 'The list of places did not load. Check your connection and try again.';
      $('every-place').setAttribute('aria-pressed', 'false');
      return;
    }
  }
  drawEveryPlace();
}

// ---------- location ----------

function setOrigin(point, kind, label) {
  state.origin = { point, kind, label };
  draw();
}

function fitAroundOrigin() {
  if (!map || !state.venues.length) return;
  const nearest = sortVenues(state.venues, 'nearest', ctx()).slice(0, 8);
  map.fit([state.origin.point, ...nearest]);
}

function locate({ userAsked = false } = {}) {
  if (!('geolocation' in navigator)) {
    state.locationNote = 'This browser cannot share a location, so distances start from the point below.';
    drawOrigin();
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (position) => {
      const here = { lat: position.coords.latitude, lng: position.coords.longitude };
      const away = distanceMiles(SF_CENTER, here);
      if (away > TOO_FAR_MILES) {
        // Too far for distances to mean anything: fall back to a point in the city.
        if (state.origin.kind === 'device') state.origin = { point: START_POINTS[0], kind: 'chosen', label: START_POINTS[0].label };
        state.locationNote = `You are about ${Math.round(away)} miles from San Francisco, so distances start from ${state.origin.label}.`;
        if (userAsked) $('origin-panel').hidden = false;
        draw();
        return;
      }
      state.locationNote = '';
      state.locationOff = false;
      $('origin-panel').hidden = true;
      $('origin-change').setAttribute('aria-expanded', 'false');
      setOrigin(here, 'device', 'your location');
      fitAroundOrigin();
    },
    (error) => {
      state.locationOff = error.code === error.PERMISSION_DENIED;
      state.locationNote = error.code === error.PERMISSION_DENIED
        ? `Location is off for this page, so distances start from ${state.origin.label}. Pick another starting point below, or allow location in the browser and try again.`
        : `Could not get a location, so distances start from ${state.origin.label}.`;
      drawOrigin();
    },
    { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
  );
}

// ---------- listening ----------

function openVenue(id, { scroll = false } = {}) {
  state.openId = state.openId === id && !scroll ? null : id;
  draw();
  if (scroll && state.openId) {
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(`row-${id}`)?.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
  }
}

function scrubTo(minutes, dayOffset = state.scrub ? state.scrub.dayOffset : 0) {
  state.scrub = { dayOffset, minutes: Math.max(0, Math.min(1435, Math.round(minutes / 5) * 5)) };
  draw();
}

function wire() {
  $('sort').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sort]');
    if (!b) return;
    state.sort = b.dataset.sort;
    draw();
    $('panel').scrollTo({ top: 0 });
  });

  $('filters').addEventListener('click', (e) => {
    const b = e.target.closest('[data-filter]');
    if (!b) return;
    state.openFilter = state.openFilter === b.dataset.filter ? null : b.dataset.filter;
    draw();
  });

  $('filter-panel').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    const f = state.filters;
    if ('discount' in b.dataset) f.minDiscount = Number(b.dataset.discount);
    if ('when' in b.dataset) f.when = b.dataset.when;
    if ('tier' in b.dataset) f.maxTier = b.dataset.tier ? Number(b.dataset.tier) : null;
    if ('cuisine' in b.dataset) {
      const c = b.dataset.cuisine;
      if (!c) f.cuisines = [];
      else f.cuisines = f.cuisines.includes(c) ? f.cuisines.filter((x) => x !== c) : [...f.cuisines, c];
    }
    draw();
  });

  $('list').addEventListener('click', (e) => {
    if (e.target.closest('#clear-filters')) {
      state.filters = { cuisines: [], minDiscount: 0, when: 'any', maxTier: null };
      state.openFilter = null;
      draw();
      return;
    }
    const head = e.target.closest('.row__head');
    if (head) openVenue(head.dataset.id);
  });

  $('days').addEventListener('click', (e) => {
    const b = e.target.closest('[data-day]');
    if (!b) return;
    const offset = Number(b.dataset.day);
    if (offset === 0 && (!state.scrub || state.scrub.dayOffset !== 0)) { state.scrub = null; draw(); return; }
    scrubTo(state.scrub ? state.scrub.minutes : todayParts().minutes, offset);
  });

  $('back-to-now').addEventListener('click', () => { state.scrub = null; draw(); });

  const ribbon = $('ribbon');
  const minutesAt = (clientX) => {
    const box = ribbon.getBoundingClientRect();
    return ((clientX - box.left) / box.width) * 1440;
  };
  let dragging = false;
  ribbon.addEventListener('pointerdown', (e) => {
    dragging = true;
    ribbon.setPointerCapture(e.pointerId);
    scrubTo(minutesAt(e.clientX));
  });
  ribbon.addEventListener('pointermove', (e) => { if (dragging) scrubTo(minutesAt(e.clientX)); });
  const stop = () => { dragging = false; };
  ribbon.addEventListener('pointerup', stop);
  ribbon.addEventListener('pointercancel', stop);
  ribbon.addEventListener('keydown', (e) => {
    const current = pacificParts(shownInstant()).minutes;
    const step = e.shiftKey ? 60 : 15;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') scrubTo(current - step);
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') scrubTo(current + step);
    else if (e.key === 'Home' || e.key === 'Escape') { state.scrub = null; draw(); } else return;
    e.preventDefault();
  });

  $('origin-change').addEventListener('click', () => {
    const panel = $('origin-panel');
    panel.hidden = !panel.hidden;
    $('origin-change').setAttribute('aria-expanded', String(!panel.hidden));
  });
  $('origin-locate').addEventListener('click', () => locate({ userAsked: true }));
  const select = $('origin-select');
  select.innerHTML = START_POINTS.map((p, i) => `<option value="${i}">${esc(p.label)}</option>`).join('');
  select.addEventListener('change', () => {
    const p = START_POINTS[Number(select.value)];
    state.locationNote = '';
    setOrigin({ lat: p.lat, lng: p.lng }, 'chosen', p.label);
    fitAroundOrigin();
  });

  $('every-place').addEventListener('click', toggleEveryPlace);
  $('offers').addEventListener('click', toggleOffers);
  $('picks').addEventListener('click', togglePicks);
  wireFollowing();
  $('every-place-note').addEventListener('click', (e) => { if (e.target.closest('#every-place-zoom')) map.zoomIn(state.origin.point); });
  $('place-card').addEventListener('click', (e) => {
    if (e.target.closest('#place-card-close')) { state.placeCard = null; state.offerCard = null; state.pickCard = null; drawCard(); }
  });

  const about = $('about');
  $('about-open').addEventListener('click', () => about.showModal());
  about.addEventListener('click', (e) => { if (e.target === about) about.close(); });

  const keyState = () => { $('google-key-state').textContent = localStorage.getItem(GOOGLE_KEY) ? 'A key is saved in this browser.' : 'No key saved.'; };
  $('google-key-save').addEventListener('click', () => {
    const value = $('google-key').value.trim();
    if (value) localStorage.setItem(GOOGLE_KEY, value);
    $('google-key').value = '';
    keyState();
  });
  $('google-key-clear').addEventListener('click', () => { localStorage.removeItem(GOOGLE_KEY); keyState(); });
  keyState();

  new ResizeObserver(() => map && map.resize()).observe($('map'));
}

// ---------- start ----------

const GOOGLE_KEY = 'happyHour.googleMapsKey';

async function createMap() {
  const options = { center: state.origin.point, zoom: 13 };
  const wantsGoogle = new URLSearchParams(location.search).get('map') === 'google';
  if (wantsGoogle) {
    try {
      const google = await import('./adapters/map-google.js');
      return await google.create($('map'), { ...options, key: localStorage.getItem(GOOGLE_KEY) });
    } catch (error) {
      console.warn('Google Maps did not start, using OpenStreetMap instead.', error);
    }
  }
  const leaflet = await import('./adapters/map-leaflet.js');
  return leaflet.create($('map'), options);
}

function fillAbout() {
  const m = state.meta;
  const unknown = state.venues.filter((v) => venueDiscount(v).pct === null).length;
  $('about-tiers').textContent = `$ means the typical happy hour item a place lists is ${formatMoney(TIER_LIMITS[0])} or less, $$ is up to ${formatMoney(TIER_LIMITS[1])}, $$$ is more. It is worked out from the listed happy hour prices, not from a review site.`;
  $('about-method').textContent = `${state.venues.length} deals at ${placeCount(state.venues)} places, put together on ${isoDateText(m.compiled)}. ${m.method || ''} ${unknown} of them do not publish a regular price to compare against, so their discount is shown as not published.`;
  $('foot-data').textContent = `${state.venues.length} deals at ${placeCount(state.venues)} places, each read from the venue's own page. List put together ${isoDateText(m.compiled)}.`;
}

async function loadRecheck() {
  try {
    state.recheck = await rechecks.load();
  } catch (error) {
    console.error(error); // the list is still right without it
    return;
  }
  if (!state.recheck) return;
  const c = state.recheck.counts || {};
  const n = (k) => c[k] || 0;
  const people = n('unreadable') + n('blocked');
  $('about-recheck').textContent = `On ${isoDateText(state.recheck.at)} a script re-read the page each deal came from. ${n('confirmed')} of ${state.venues.length} still had the words the deal was read from${n('partly') ? `, and ${n('partly')} more still named a happy hour with most of its prices` : ''}. ${n('not_found')} no longer showed it, ${n('unreachable')} did not load, and ${people} ${people === 1 ? 'is a page' : 'are pages'} a script cannot read, which a person re-reads instead. Open a row to see its result. A script reading a page is not a visit: a venue can change a deal without changing its website.`;
  $('about-recheck-block').hidden = false;
  draw();
}

async function start() {
  wire();
  drawClock();
  setInterval(drawClock, 1000);
  try {
    const { venues, meta } = await handChecked.load();
    state.venues = venues;
    state.meta = meta;
  } catch (error) {
    $('status').textContent = 'The deal list did not load. Check your connection and reload the page.';
    console.error(error);
    return;
  }
  map = await createMap();
  map.onSelect((id) => openVenue(id, { scroll: true }));
  map.onPickPoint((point) => {
    state.locationNote = '';
    setOrigin(point, 'chosen', 'the point you picked');
  });
  map.onBackgroundTap((id) => { state.placeCard = id; state.offerCard = null; state.pickCard = null; drawCard(); });
  map.onOfferTap((key) => { state.offerCard = key; state.placeCard = null; state.pickCard = null; drawCard(); });
  map.onPickTap((key) => { state.pickCard = key; state.placeCard = null; state.offerCard = null; drawCard(); });
  map.onViewChange((view) => drawEveryPlace(view));
  fillAbout();
  draw();
  // Fit once the layout has settled (the status line above the map can wrap and change the map's height).
  const fitAll = () => { map.resize(); if (state.origin.kind !== 'device') map.fit(state.venues); };
  fitAll();
  setTimeout(fitAll, 300);
  locate();
  loadOffers();
  loadRecheck();
  loadPicks();
}

start();
