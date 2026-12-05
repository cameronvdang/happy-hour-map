// Rules for bringing picks in from outside (app/picks.js says what a pick is). No network in this file.
//
//  - Reddit: given threads somebody fetched, count which known places they name. tools/reddit_picks.mjs does
//    the fetching, through Agent Reach's public-web route (or Reddit's own API with --api).
//  - Instagram: read the "saved posts" file from Instagram's own "Download your information" export.
//
// Tests: test/picks-tools.test.mjs.
import { nameTokens, pacificParts } from '../app/logic.js';
import { parseInstagram, parseReddit, makePick, addCreator } from '../app/picks.js';

// ---------- Reddit: which places do the threads name? ----------

// One-word names that are also ordinary words, streets or neighbourhoods. A thread saying "in the Mission" is
// not naming a bar called Mission, so these are never searched for.
const ORDINARY = new Set(`mission castro marina sunset richmond haight market valencia polk fillmore divisadero
  chinatown soma dogpatch presidio embarcadero union square north beach local corner garden social public house
  kitchen tavern saloon lounge cafe coffee pizza sushi ramen tacos burger burgers grill diner bistro cantina
  happy hour cheap great amazing street place spot china japan thai india mexico italy france paris tokyo
  sunday monday tuesday wednesday thursday friday saturday golden gate ocean beach park church pearl royal
  starbucks subway chipotle the and for good luck best hole wall little big old new`.split(/\s+/));

const phrase = (tokens) => ` ${tokens.join(' ')} `;
const plain = (text) => String(text ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '');

/**
 * The names worth searching a thread for, as { key, name, tokens, where, lat, lng, venue }: checked venues and
 * mapped places whose name belongs to exactly one place in the city, and is either two words or more, or one
 * word of five letters or more that is not an ordinary word.
 */
export function candidates(venues = [], places = []) {
  const all = [];
  const seen = new Set();
  for (const v of venues) {
    const same = `${v.name}|${v.address}`;
    if (seen.has(same)) continue;
    seen.add(same);
    all.push({ key: `v:${v.id}`, name: v.name, where: String(v.address ?? '').split(',')[0], lat: v.lat, lng: v.lng, venue: v.id });
  }
  for (const p of places) {
    if (!p.deal) all.push({ key: `p:${p.id}`, name: p.name, where: p.addr || '', lat: p.lat, lng: p.lng, venue: null });
  }
  const count = new Map();
  for (const c of all) {
    c.tokens = nameTokens(c.name);
    const k = c.tokens.join(' ');
    count.set(k, (count.get(k) || 0) + 1);
  }
  return all.filter((c) => {
    if (!c.tokens.length || count.get(c.tokens.join(' ')) !== 1) return false;
    if (c.tokens.length >= 2) return c.tokens.some((t) => /[a-z]{3}/.test(t) && !ORDINARY.has(t));
    return /^[a-z]{5,}$/.test(c.tokens[0]) && !ORDINARY.has(c.tokens[0]);
  });
}

/** The keys of the candidates a text names. A one-word name has to be written with a capital, as a name. */
export function mentioned(text, list) {
  const raw = plain(text);
  let words = phrase(nameTokens(raw));
  const found = new Set();
  // Longest names first, and each one found is taken out of the text, so "Pancho Villa" does not also count
  // for a place called "Villa".
  for (const c of [...list].sort((a, b) => b.tokens.length - a.tokens.length)) {
    const name = phrase(c.tokens);
    if (!words.includes(name)) continue;
    if (c.tokens.length === 1) {
      const [t] = c.tokens;
      // "Beretta" or "BERETTA", not "beretta".
      if (!new RegExp(`(^|[^A-Za-z])${t[0].toUpperCase()}(${t.slice(1)}|${t.slice(1).toUpperCase()})([^A-Za-z]|$)`).test(raw)) continue;
    } else {
      words = words.split(name).join(' | ');
    }
    found.add(c.key);
  }
  return found;
}

/**
 * Threads as [{ id, subreddit, title, url, score, text, comments: [{ text, score }] }] -> places, most named
 * first: { ...candidate, threads, score, top, in }. `threads` is how many threads name the place; `score` adds
 * the votes on each comment that names it (or on the post, when the title or post itself does); `top` is the
 * thread where it collected the most.
 */
export function rankPlaces(threads, list) {
  const byKey = new Map(list.map((c) => [c.key, c]));
  const tally = new Map();
  for (const t of threads || []) {
    const here = new Map();
    const add = (text, score) => { for (const key of mentioned(text, list)) here.set(key, (here.get(key) || 0) + Math.max(0, Number(score) || 0)); };
    add(`${t.title ?? ''}\n${t.text ?? ''}`, t.score);
    for (const c of t.comments || []) add(c.text, c.score);
    for (const [key, score] of here) {
      if (!tally.has(key)) tally.set(key, { ...byKey.get(key), threads: 0, score: 0, top: null, topScore: -1, in: [] });
      const row = tally.get(key);
      row.threads += 1;
      row.score += score;
      row.in.push({ id: t.id, subreddit: t.subreddit, title: t.title, url: t.url, score });
      if (score > row.topScore) { row.topScore = score; row.top = { id: t.id, subreddit: t.subreddit, title: t.title, url: t.url }; }
    }
  }
  return [...tally.values()]
    .map(({ topScore, tokens, ...row }) => row)
    .sort((a, b) => b.threads - a.threads || b.score - a.score || a.name.localeCompare(b.name));
}

/** Ranked places named in at least `minThreads` threads, as picks that link to each one's top thread. */
export function toPicks(ranked, { minThreads = 2, today }) {
  const picks = [];
  for (const r of ranked) {
    if (r.threads < minThreads || !parseReddit(r.top?.url)) continue;
    const { pick } = makePick({ link: r.top.url, place: { name: r.name, where: r.where, lat: r.lat, lng: r.lng, venue: r.venue } }, today);
    const { id, ...rest } = pick; // the page gives every pick its id when it loads the file
    picks.push({ ...rest, threads: r.threads });
  }
  return picks;
}

// ---------- Instagram: the export of saved posts ----------

const isoDay = (seconds) => {
  const p = pacificParts(seconds * 1000);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
};

/**
 * Saved posts from Instagram's export (your_instagram_activity/saved/saved_posts.json) as
 * [{ handle, url, saved }], each post once, in the file's order. Entries that are not posts are skipped.
 */
export function savedPosts(exported) {
  const out = [];
  const seen = new Set();
  for (const entry of Array.isArray(exported?.saved_saved_media) ? exported.saved_saved_media : []) {
    const saved = entry?.string_map_data?.['Saved on'] || Object.values(entry?.string_map_data || {})[0];
    const post = parseInstagram(saved?.href);
    if (post?.kind !== 'post' || seen.has(post.url)) continue;
    seen.add(post.url);
    const who = parseInstagram(entry.title);
    out.push({ handle: who?.kind === 'profile' ? who.handle : '', url: post.url, saved: Number(saved.timestamp) > 0 ? isoDay(Number(saved.timestamp)) : '' });
  }
  return out;
}

/** Saved posts as a picks file: every post waiting for a place. `only` keeps just those creators' posts. */
export function savedToPicks(posts, { today, only = [] } = {}) {
  const wanted = new Set(only.map((h) => parseInstagram(h)?.handle).filter(Boolean));
  let creators = [];
  const picks = [];
  for (const post of posts) {
    if (wanted.size && !wanted.has(post.handle)) continue;
    const { pick } = makePick({ link: post.url, by: post.handle }, post.saved || today);
    if (!pick) continue;
    const { id, ...rest } = pick;
    picks.push(rest);
    if (post.handle) creators = addCreator(creators, post.handle, today).creators;
  }
  return { creators, picks };
}
