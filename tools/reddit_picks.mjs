#!/usr/bin/env node
// Finds the places San Francisco food threads on Reddit name most, and writes them as picks for this computer.
//
//   node tools/reddit_picks.mjs --from threads.json     count places in threads you already have (no network)
//   node tools/reddit_picks.mjs                         fetch through Reddit's API, then count
//   options: --min-threads 2   --dry (print, write nothing)
//
// Fetching uses Reddit's own Data API and nothing else: no page scraping, no logged-in cookies. It needs an app
// you register yourself at https://www.reddit.com/prefs/apps (type "script"), given to this tool as environment
// variables, never written into a file in this repo:
//   REDDIT_CLIENT_ID, REDDIT_CLIENT_SECRET, and REDDIT_USERNAME (Reddit asks for it in the User-Agent).
// Reddit's free tier is for personal, non-commercial use; read its Data API terms before using this for more.
//
// --from takes [{ id, subreddit, title, url, score, text, comments: [{ text, score }] }], so threads gathered
// another way can be counted by the same rules.
//
// Writes app/data/picks-reddit.json (git-ignored, left out of the built site) and local/reddit-picks-<date>.md,
// a list to read. A count of mentions is a lead, not a deal: nothing here is checked with a venue.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pacificParts } from '../app/logic.js';
import { candidates, rankPlaces, toPicks } from './picks_rules.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const option = (name, fallback = null) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const dry = args.includes('--dry');
const minThreads = Number(option('--min-threads', 2));

const SUBREDDITS = ['AskSF', 'sanfrancisco', 'bayarea', 'SFFood'];
const SEARCHES = ['happy hour', 'best food deals', 'cheap eats'];
const PER_SEARCH = 25;
const PAUSE_MS = 1100; // under 60 requests a minute, well inside the free tier's limit

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = (() => { const p = pacificParts(Date.now()); return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`; })();

async function fetchThreads() {
  const { REDDIT_CLIENT_ID: id, REDDIT_CLIENT_SECRET: secret, REDDIT_USERNAME: user } = process.env;
  if (!id || !secret || !user) {
    console.error('No Reddit app set up. Register a "script" app at https://www.reddit.com/prefs/apps, then run this with\n'
      + 'REDDIT_CLIENT_ID, REDDIT_CLIENT_SECRET and REDDIT_USERNAME set in the environment. Or pass --from <threads.json>.');
    process.exit(2);
  }
  const agent = `node:sf-happy-hour-map:0.1 (by /u/${user})`;
  const tokenResponse = await fetch('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`, 'User-Agent': agent, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  });
  if (!tokenResponse.ok) throw new Error(`Reddit did not give a token (${tokenResponse.status}). Check the app's id and secret.`);
  const { access_token: token } = await tokenResponse.json();
  const get = async (path) => {
    await sleep(PAUSE_MS);
    const response = await fetch(`https://oauth.reddit.com${path}`, { headers: { Authorization: `Bearer ${token}`, 'User-Agent': agent } });
    if (!response.ok) throw new Error(`${path} answered ${response.status}`);
    return response.json();
  };

  const threads = new Map();
  for (const sub of SUBREDDITS) {
    for (const q of SEARCHES) {
      try {
        const found = await get(`/r/${sub}/search?q=${encodeURIComponent(q)}&restrict_sr=1&sort=top&t=year&limit=${PER_SEARCH}&raw_json=1`);
        for (const { data: d } of found?.data?.children || []) {
          if (!threads.has(d.id)) threads.set(d.id, { id: d.id, subreddit: d.subreddit, title: d.title, url: `https://www.reddit.com${d.permalink}`, score: d.score, text: d.selftext || '', comments: [] });
        }
      } catch (error) { console.warn(`skipped r/${sub} "${q}": ${error.message}`); }
    }
  }
  console.log(`${threads.size} threads found; reading their comments…`);
  const walk = (children, into) => {
    for (const c of children || []) {
      if (c.kind !== 't1') continue;
      into.push({ text: c.data.body || '', score: c.data.score });
      walk(c.data.replies?.data?.children, into);
    }
  };
  for (const t of threads.values()) {
    try {
      const [, comments] = await get(`/comments/${t.id}?limit=200&depth=3&sort=top&raw_json=1`);
      walk(comments?.data?.children, t.comments);
    } catch (error) { console.warn(`comments skipped for ${t.id}: ${error.message}`); }
  }
  return [...threads.values()];
}

const from = option('--from');
const threads = from ? JSON.parse(readFileSync(from, 'utf8')) : await fetchThreads();
const { venues } = JSON.parse(readFileSync(`${root}app/data/deals.json`, 'utf8'));
const { places } = JSON.parse(readFileSync(`${root}app/data/places-osm.json`, 'utf8'));
const ranked = rankPlaces(threads, candidates(venues, places));
const picks = toPicks(ranked, { minThreads, today });

console.log(`\n${threads.length} threads, ${ranked.length} known places named, ${picks.length} named in ${minThreads} or more threads:\n`);
for (const r of ranked.slice(0, 40)) console.log(`${String(r.threads).padStart(3)} threads  ${String(r.score).padStart(5)} votes  ${r.name}${r.venue ? '  (has a checked deal)' : ''}`);
if (dry) process.exit(0);

writeFileSync(`${root}app/data/picks-reddit.json`, `${JSON.stringify({
  note: 'Places that Reddit threads name, counted by tools/reddit_picks.mjs. Leads, not deals. This computer only.',
  fetched: today, threads: threads.length, min_threads: minThreads, creators: [], picks,
}, null, 1)}\n`);
mkdirSync(`${root}local`, { recursive: true });
writeFileSync(`${root}local/reddit-picks-${today}.md`, [
  `# Places named in Reddit threads, ${today}`, '',
  `${threads.length} threads read. A place is listed when its whole name appears; ${minThreads} threads or more puts it on the map as a pick.`, '',
  ...ranked.map((r) => `- **${r.name}**${r.venue ? ' (checked deal)' : ''}: ${r.threads} threads, ${r.score} votes\n${r.in.map((t) => `  - [${t.title}](${t.url}) in r/${t.subreddit}`).join('\n')}`),
  '',
].join('\n'));
console.log(`\nWrote app/data/picks-reddit.json (${picks.length} picks) and local/reddit-picks-${today}.md. Both stay on this computer.`);
