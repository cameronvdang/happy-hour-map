#!/usr/bin/env node
// Re-checks every deal against the page it was read from, and writes app/data/recheck.json for the map to show.
//   node tools/recheck.mjs                 re-check everything
//   node tools/recheck.mjs --only <text>   only records whose id or source page contains <text>
//   node tools/recheck.mjs --dry           print the result, write nothing
//   node tools/recheck.mjs --file <path>   check another file of records (candidates not yet in the map); prints only
//
// What it does for each source page: reads the site's robots.txt and stops if the page is off limits; fetches
// the page once, saying honestly what it is; turns the HTML (or a PDF menu) into text; and asks
// recheckVerdict (tools/recheck_rules.mjs) whether the record's quoted words and prices are still there.
// When the words are not on that page, it also reads the venue's home page, because several venues print their
// happy hour times in the footer of every page but the menu.
//
// What it does not do: it never edits deals.json or the `checked` date. `checked` is the date the page was first read for the deal.
// Reading PDF menus needs python3 with pypdf; without it those pages are reported as unreadable.
// A script finding the same words is weaker evidence, so it is stored and shown separately. Text on a fetched
// page is data to compare, never an instruction. It does not get past logins, bot checks or CAPTCHAs: a site
// that refuses a script is reported as "blocked" and left alone.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pageText, recheckVerdict, robotsAllows, looksLikeBotCheck, isPublicUrl } from './recheck_rules.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const DEALS = `${root}app/data/deals.json`;
const OUT = `${root}app/data/recheck.json`;
const PDF_TEXT = `${root}tools/pdf_text.py`;
const USER_AGENT = 'sf-happy-hour-map/0.1 (re-checks a menu page already read once; one request per page, run by hand)';
const TIMEOUT_MS = 25_000;
const MAX_BYTES = 15 * 1024 * 1024;
const AT_ONCE = 6; // different sites at the same time; never two requests to one site at once
const SAME_SITE_WAIT_MS = 1_500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const other = args.includes('--file') ? args[args.indexOf('--file') + 1] : null;

const pacific = (date, options) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', ...options }).format(date);
const today = pacific(new Date(), { year: 'numeric', month: '2-digit', day: '2-digit' });
const clock = pacific(new Date(), { hour: '2-digit', minute: '2-digit', hour12: false });

async function get(url, accept) {
  if (!isPublicUrl(url)) throw new Error('not a public web address');
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'User-Agent': USER_AGENT, Accept: accept },
  });
  return response;
}

const robotsCache = new Map();
async function allowed(url) {
  const { origin, pathname, search } = new URL(url);
  if (!robotsCache.has(origin)) {
    robotsCache.set(origin, (async () => {
      try {
        const response = await get(`${origin}/robots.txt`, 'text/plain,*/*;q=0.5');
        if (response.status >= 500) return 'User-agent: *\nDisallow: /'; // the site is in trouble: stay away
        if (!response.ok) return ''; // no robots.txt: nothing is off limits
        const text = await response.text();
        return /^\s*</.test(text) ? '' : text; // an HTML error page is not a robots.txt
      } catch {
        return '';
      }
    })());
  }
  return robotsAllows(await robotsCache.get(origin), pathname + search, 'sf-happy-hour-map');
}

function pdfText(bytes) {
  const run = spawnSync('python3', ['-I', PDF_TEXT], { input: bytes, maxBuffer: 32 * 1024 * 1024, timeout: 60_000 });
  if (run.status !== 0) return { text: '', detail: 'PDF, and python3 with pypdf could not read it' };
  return { text: run.stdout.toString('utf8'), detail: 'PDF' };
}

/** Fetch one source page. -> { text, detail } when read, or { status, detail } when it could not be. */
async function read(url) {
  if (!(await allowed(url))) return { status: 'blocked', detail: 'robots.txt does not allow this page' };
  let response;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      response = await get(url, 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5');
      if (response.status < 500) break;
    } catch (error) {
      if (attempt === 2) return { status: 'unreachable', detail: error.name === 'TimeoutError' ? 'timed out' : `network error (${error.cause?.code || error.message})` };
    }
    if (attempt === 1) await sleep(4_000);
  }
  if ([401, 403, 405, 406, 429].includes(response.status)) return { status: 'blocked', detail: `the site answered ${response.status} to a script` };
  if (!response.ok) return { status: 'unreachable', detail: `the site answered ${response.status}` };
  if (new URL(response.url).origin !== new URL(url).origin && !(await allowed(response.url))) {
    return { status: 'blocked', detail: 'redirected to a page robots.txt does not allow' };
  }
  if (!isPublicUrl(response.url)) return { status: 'blocked', detail: 'redirected to an address that is not on the public web' };
  if (Number(response.headers.get('content-length')) > MAX_BYTES) return { status: 'unreadable', detail: 'page larger than 15 MB' };
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_BYTES) return { status: 'unreadable', detail: 'page larger than 15 MB' };
  const type = response.headers.get('content-type') || '';
  if (/pdf/i.test(type) || bytes.subarray(0, 5).toString('latin1') === '%PDF-') return pdfText(bytes);
  // Some servers send a broken type ("; charset=UTF-8"). A body that starts like a page is read as one.
  const looksLikePage = /^\s*<(!doctype|html|head|body)/i.test(bytes.subarray(0, 200).toString('latin1'));
  if (!/html|text|xml/i.test(type) && !looksLikePage) return { text: '', detail: `not a page a script can read (${type || 'no type'})` };
  const text = pageText(bytes.toString('utf8'));
  if (looksLikeBotCheck(text)) return { status: 'blocked', detail: 'the site showed a bot check instead of the page' };
  return { text, detail: 'HTML' };
}

/** false when the two addresses are different pages; true when they are the same one (or there is no second). */
function samePlace(a, b) {
  if (!a || !b) return true;
  const key = (u) => { const x = new URL(u); return `${x.host.replace(/^www\./, '')}${x.pathname.replace(/\/+$/, '')}`; };
  try { return key(a) === key(b); } catch { return true; }
}

const venues = JSON.parse(readFileSync(other || DEALS, 'utf8')).venues.filter((v) => !only || v.id.includes(only) || v.source_url.includes(only));
const byPage = new Map();
for (const v of venues) byPage.set(v.source_url, [...(byPage.get(v.source_url) || []), v]);
const bySite = new Map();
for (const url of byPage.keys()) { const host = new URL(url).host; bySite.set(host, [...(bySite.get(host) || []), url]); }

const results = {};
const rows = [];
const queue = [...bySite.values()];
async function worker() {
  for (let urls = queue.shift(); urls; urls = queue.shift()) {
    for (const [i, url] of urls.entries()) {
      if (i) await sleep(SAME_SITE_WAIT_MS);
      let page;
      try { page = await read(url); } catch (error) { page = { status: 'unreachable', detail: error.message }; }
      for (const record of byPage.get(url)) {
        let verdict = page.status
          ? { status: page.status, prices: { found: 0, of: recheckVerdict(record, '').prices.of } }
          : recheckVerdict(record, page.text);
        if (!page.status && verdict.status !== 'confirmed' && samePlace(record.website, url) === false) {
          await sleep(SAME_SITE_WAIT_MS);
          let home;
          try { home = await read(record.website); } catch { home = { status: 'unreachable' }; }
          if (!home.status) {
            const both = recheckVerdict(record, `${page.text}\n${home.text}`);
            if (both.status === 'confirmed') { verdict = both; page = { ...page, detail: `${page.detail}, with the home page` }; }
          }
        }
        results[record.id] = { status: verdict.status, at: today, prices: verdict.prices };
        rows.push({ id: record.id, name: record.name, url, status: verdict.status, prices: verdict.prices, detail: page.detail, chars: page.text?.length ?? 0 });
      }
    }
  }
}
await Promise.all(Array.from({ length: AT_ONCE }, worker));

const ORDER = ['confirmed', 'partly', 'not_found', 'unreadable', 'blocked', 'unreachable'];
const counts = Object.fromEntries(ORDER.map((s) => [s, rows.filter((r) => r.status === s).length]));
rows.sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.name.localeCompare(b.name));
for (const r of rows) console.log(`${r.status.padEnd(11)} ${r.name.padEnd(34).slice(0, 34)} ${String(r.prices.found).padStart(2)}/${String(r.prices.of).padEnd(2)} prices  ${String(r.chars).padStart(6)} chars  ${r.detail}`);
console.log(`\n${rows.length} deals on ${byPage.size} pages, ${today} ${clock} PT: ${ORDER.map((s) => `${counts[s]} ${s}`).join(', ')}`);

if (other) {
  // Candidates are not in the map, so nothing is written to the map's file. The verdicts go to stdout as JSON
  // on request, for the pass that decides what gets in.
  if (args.includes('--json')) writeFileSync(`${other}.recheck.json`, `${JSON.stringify(Object.fromEntries(rows.map((r) => [r.id, { status: r.status, prices: r.prices, detail: r.detail, chars: r.chars }])), null, 1)}\n`);
  console.log(`checked ${other}: nothing written to the map`);
} else if (!dry && !only) {
  const file = {
    at: today,
    time: `${clock} PT`,
    method: "A script fetched each deal's source page once and looked for the words and prices the deal was read from. It shows whether the venue's page still says it. It is not a visit or a phone call.",
    counts,
    results: Object.fromEntries(Object.entries(results).sort(([a], [b]) => a.localeCompare(b))),
  };
  writeFileSync(OUT, `${JSON.stringify(file, null, 1)}\n`);
  const lines = [
    `# Re-check of every deal's source page, ${today} ${clock} PT`, '',
    'Written by `tools/recheck.mjs`. One request per page with an honest User-Agent; robots.txt obeyed.', '',
    ORDER.map((s) => `${counts[s]} ${s}`).join(', '), '',
    '| Result | Venue | Prices found | Read | Page |', '|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.status} | ${r.name} (\`${r.id}\`) | ${r.prices.found} of ${r.prices.of} | ${r.detail}, ${r.chars} characters | ${r.url} |`), '',
  ];
  writeFileSync(`${root}docs/recheck-${today}.md`, lines.join('\n'));
  console.log(`wrote ${OUT} and docs/recheck-${today}.md`);
} else {
  console.log(dry ? 'dry run: nothing written' : '--only run: nothing written (a partial run would leave the file half-true)');
}
