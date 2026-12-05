// Picks: tips from people. An Instagram post by a creator you follow, or a Reddit thread, about a place.
// They are kept apart from the deals in data/deals.json on purpose: a deal was read off the venue's own page and
// is ranked; a pick is what somebody said in a post, is never ranked, and is always labelled as not checked.
//
// Nothing here fetches Instagram or Reddit. A pick is a link plus what the person adding it wrote down; the page
// only links out to the post. Pure rules, no page access: test/picks.test.mjs.
import { nameTokens } from './logic.js';

const HANDLE = /^[a-z0-9._]{1,30}$/;
const POST_KINDS = { p: 'p', reel: 'reel', reels: 'reel', tv: 'tv' };
// First path segments on instagram.com that are pages of the site, not accounts.
const NOT_ACCOUNTS = new Set(['explore', 'accounts', 'stories', 'direct', 'about', 'developer', 'legal', 'privacy', 'web', 'api', 'challenge', ...Object.keys(POST_KINDS)]);
export const SAID_MAX = 280;

const asUrl = (text) => {
  const t = String(text ?? '').trim();
  if (!t || /\s/.test(t)) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch { return null; }
};
const hostIs = (url, site) => url.hostname.toLowerCase().replace(/^(www|m|old|new|np)\./, '') === site;
const profile = (handle) => ({ kind: 'profile', handle, url: `https://www.instagram.com/${handle}/` });

/**
 * What a piece of text points at on Instagram: { kind: 'profile', handle, url } for a handle or a profile link,
 * { kind: 'post', code, url[, handle] } for a post or reel, else null. Links are rewritten without their
 * tracking part, so two copies of the same post are the same pick.
 */
export function parseInstagram(text) {
  const bare = String(text ?? '').trim().replace(/^@/, '').toLowerCase();
  if (HANDLE.test(bare) && /[a-z0-9]/.test(bare)) return profile(bare);
  const url = asUrl(text);
  if (!url || !hostIs(url, 'instagram.com')) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  const at = POST_KINDS[parts[0]] ? 0 : POST_KINDS[parts[1]] ? 1 : -1;
  if (at >= 0 && /^[A-Za-z0-9_-]+$/.test(parts[at + 1] || '')) {
    const post = { kind: 'post', code: parts[at + 1], url: `https://www.instagram.com/${POST_KINDS[parts[at]]}/${parts[at + 1]}/` };
    const handle = at === 1 ? parts[0].toLowerCase() : '';
    return HANDLE.test(handle) && !NOT_ACCOUNTS.has(handle) ? { ...post, handle } : post;
  }
  const handle = (parts[0] || '').toLowerCase();
  return parts.length === 1 && HANDLE.test(handle) && !NOT_ACCOUNTS.has(handle) ? profile(handle) : null;
}

/** A Reddit thread link as { subreddit, id, url }, or null. Only threads count, not a subreddit's front page. */
export function parseReddit(text) {
  const url = asUrl(text);
  if (!url || !hostIs(url, 'reddit.com')) return null;
  const m = url.pathname.match(/^\/r\/([A-Za-z0-9_]{2,21})\/comments\/([a-z0-9]+)(?:\/([^/]+))?/);
  if (!m) return null;
  return { subreddit: m[1], id: m[2], url: `https://www.reddit.com/r/${m[1]}/comments/${m[2]}/${m[3] ? `${m[3]}/` : ''}` };
}

/** A link to a post on either site as { source, url, by }, or null. `by` is '' when the link does not say. */
export function parsePostLink(text) {
  const { key, ...rest } = postLink(text) || {};
  return key ? rest : null;
}
function postLink(text) {
  const ig = parseInstagram(text);
  if (ig?.kind === 'post') return { source: 'instagram', url: ig.url, by: ig.handle ? `@${ig.handle}` : '', key: ig.code };
  const rd = ig ? null : parseReddit(text);
  return rd ? { source: 'reddit', url: rd.url, by: `r/${rd.subreddit}`, key: rd.id } : null;
}

// ---------- finding the place a post is about ----------

/**
 * Places whose name matches what was typed, for pinning a pick: checked venues first, then mapped places
 * (OpenStreetMap) that are not already one of the checked venues. Every typed word has to start a word of the
 * name. Each result is { key, name, where, lat, lng, venue, checked }.
 */
export function findPlaces(query, venues = [], places = [], limit = 8) {
  const typed = nameTokens(query);
  if (typed.join('').length < 2) return [];
  const matches = (name) => {
    const words = nameTokens(name);
    return typed.every((t) => words.some((w) => w.startsWith(t)));
  };
  const startsWith = (name) => (nameTokens(name)[0] || '').startsWith(typed[0]);
  const byName = (a, b) => Number(startsWith(b.name)) - Number(startsWith(a.name)) || a.name.localeCompare(b.name);

  const seen = new Set();
  const checked = [];
  for (const v of venues) {
    const same = `${v.name}|${v.address}`;
    if (seen.has(same) || !matches(v.name)) continue;
    seen.add(same);
    checked.push({ key: `v:${v.id}`, name: v.name, where: String(v.address ?? '').split(',')[0], lat: v.lat, lng: v.lng, venue: v.id, checked: true });
  }
  const mapped = places
    .filter((p) => !p.deal && matches(p.name))
    .map((p) => ({ key: `p:${p.id}`, name: p.name, where: p.addr || '', lat: p.lat, lng: p.lng, venue: null, checked: false }));
  return [...checked.sort(byName), ...mapped.sort(byName)].slice(0, limit);
}

// ---------- making and keeping picks ----------

/**
 * A pick from what the form holds: { pick } or { error }. `link` is required. `place` is a findPlaces result, or
 * nothing for a post that is waiting for a place. `said` is the adder's own note, cut to SAID_MAX characters.
 */
export function makePick({ link, place = null, said = '', by = '' } = {}, today) {
  const post = postLink(link);
  if (!post) return { error: 'Paste a link to an Instagram post or a Reddit thread.' };
  const typed = post.source === 'instagram' && !post.by ? parseInstagram(by) : null;
  return {
    pick: {
      // One post can be about several places, so a placed pick's id carries where it is.
      id: `${post.source}:${post.key}${place ? `@${place.lat.toFixed(5)},${place.lng.toFixed(5)}` : ''}`, source: post.source, url: post.url,
      by: post.by || (typed?.kind === 'profile' ? `@${typed.handle}` : ''),
      said: String(said ?? '').trim().replace(/\s+/g, ' ').slice(0, SAID_MAX),
      added: today,
      place: place ? place.name : null,
      where: place ? place.where || '' : '',
      lat: place ? place.lat : null,
      lng: place ? place.lng : null,
      venue: place ? place.venue || null : null,
    },
  };
}

/** A list of picks with one more: it replaces the same pick, and a copy of the same post still waiting for a place. */
export function putPick(picks, pick) {
  const waiting = (p) => p.url === pick.url && typeof p.lat !== 'number';
  const rest = picks.filter((p) => p.id !== pick.id && !waiting(p));
  // Changing a pick's note keeps its position in the list.
  const at = picks.findIndex((p) => p.id === pick.id);
  if (at >= 0) rest.splice(picks.slice(0, at).filter((p) => rest.includes(p)).length, 0, pick); else rest.push(pick);
  return rest;
}

/** Follow a creator: { creators } with the handle added once, or { error }. */
export function addCreator(creators, text, today) {
  const parsed = parseInstagram(text);
  if (parsed?.kind !== 'profile') return { error: 'Type an Instagram handle, like @name, or paste a link to a profile.' };
  if (creators.some((c) => c.handle.toLowerCase() === parsed.handle)) return { creators };
  return { creators: [...creators, { handle: parsed.handle, url: parsed.url, added: today }] };
}

/** Several sets of picks as one (the shipped file, a local file, this browser). A later set's pick replaces an
 *  earlier one with the same id; a creator is kept once. Missing sets are skipped. */
export function mergePicks(...sets) {
  const picks = new Map();
  const creators = new Map();
  for (const set of sets) {
    for (const c of set?.creators || []) {
      const handle = String(c.handle ?? '').toLowerCase();
      if (handle && !creators.has(handle)) creators.set(handle, { ...c, handle });
    }
    for (const p of set?.picks || []) if (p?.id) picks.set(p.id, p);
  }
  return { creators: [...creators.values()], picks: [...picks.values()] };
}

// ---------- showing them ----------

const placed = (p) => typeof p.lat === 'number' && typeof p.lng === 'number';

/** The picks about a checked venue. A venue with two records (two offers) shows them on both. */
export function picksForVenue(picks, venue, venues = []) {
  const same = venues.find((v) => v.id === venue.id) || venue;
  const ids = new Set(venues.filter((v) => v.name === same.name && v.address === same.address).map((v) => v.id));
  ids.add(venue.id);
  return picks.filter((p) => p.venue && ids.has(p.venue));
}

/** One map marker per picked place that is not a checked venue (those keep their own pin and show the pick in
 *  their row). Picks waiting for a place are left out. */
export function pickSpots(picks) {
  const spots = new Map();
  for (const p of picks) {
    if (!placed(p) || p.venue) continue;
    const key = `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
    if (!spots.has(key)) spots.set(key, { key, lat: p.lat, lng: p.lng, place: p.place, where: p.where || '', picks: [] });
    spots.get(key).picks.push(p);
  }
  return [...spots.values()];
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const listOf = (names) => (names.length <= 1 ? names.join('')
  : names.length <= 3 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
    : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`);

/** "Picked by @one and @two", "Picked by @one, named in 4 Reddit threads", "Named on r/AskSF". */
export function pickSummary(picks) {
  const posts = picks.filter((p) => p.source === 'instagram');
  const threads = picks.filter((p) => p.source === 'reddit');
  const handles = [...new Set(posts.map((p) => p.by).filter(Boolean))];
  const parts = [];
  if (handles.length) parts.push(`picked by ${listOf(handles)}`);
  else if (posts.length) parts.push(posts.length === 1 ? 'picked in an Instagram post' : `picked in ${posts.length} Instagram posts`);
  const count = threads.reduce((n, p) => n + (Number.isInteger(p.threads) && p.threads > 0 ? p.threads : 1), 0);
  if (count === 1) parts.push(`named on ${threads[0].by || 'Reddit'}`);
  else if (count > 1) parts.push(`named in ${count} Reddit threads`);
  const line = parts.join(', ');
  return line ? line[0].toUpperCase() + line.slice(1) : '';
}

/** The line beside the Picks switch. */
export function picksNote({ creators = [], picks = [] }) {
  const following = creators.length ? `Following ${plural(creators.length, 'creator')}.` : '';
  if (!picks.length) {
    return following ? `No picks yet. ${following} Open Following to add a post.` : 'No picks yet. Open Following to add a creator or a post.';
  }
  const onMap = picks.filter(placed).length;
  const waiting = picks.length - onMap;
  return [
    `${plural(picks.length, 'pick')}, ${onMap} on the map${waiting ? `, ${waiting} waiting for a place` : ''}.`,
    following,
    'Tips from posts, not checked with the venue.',
  ].filter(Boolean).join(' ');
}
