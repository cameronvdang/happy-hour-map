// Pure rules for tools/recheck.mjs: turning a fetched page into text, deciding whether a deal's words and prices
// are still on it, and reading robots.txt. No network and no files here, so every rule is tested
// (test/recheck.test.mjs).
//
// What a re-check can and cannot say: it compares the venue's page today with the words the deal was read from.
// "confirmed" means the page still says it. It does not mean anyone asked the venue, and "not found" does not
// mean the deal is gone: menus are often images, files or drawn by JavaScript.

const ENTITIES = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '–', mdash: '—', bull: '•', middot: '·',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', frac12: '½', eacute: 'é', ntilde: 'ñ', atilde: 'ã',
};

/** The words a person would see on an HTML page: no scripts, styles or tags; common entities decoded. */
export function pageText(html) {
  return String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&([a-z0-9]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m)
    .replace(/[ \s]+/g, ' ')
    .trim();
}

/** Text with spacing, case, accents and punctuation taken out, so "3 – 5 PM" and "3-5pm" compare equal. */
export function squash(text) {
  return String(text ?? '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/(?<!\d)\.|\.(?!\d)/g, '') // keep the point in 12.50, drop full stops
    .replace(/[^a-z0-9$%.]+/g, '');
}

/**
 * Is this the short page a site shows a script instead of its content ("Just a moment...")? Such a page is the
 * site turning the script away, so the re-check reports "blocked". It never tries to get past one.
 */
export function looksLikeBotCheck(text) {
  const t = String(text ?? '').trim();
  if (!t || t.length > 1500) return false;
  return /^just a moment|attention required|verifying you are human|checking your browser|you have been blocked|access denied|enable javascript and cookies/i.test(t);
}

/** Under this many characters, the page gave a script nothing to read. */
export const MIN_READABLE = 300;
/** Share of a record's prices that must still be on the page for "partly". */
export const PARTLY_PRICES = 0.6;

const moneyPattern = (price) => {
  const whole = Number.isInteger(price);
  const cents = price.toFixed(2).replace('.', '\\.');
  // $9, $ 9, $9.00 (and $12.5 / $12.50), never the 9 in $90 or $9.50.
  const forms = whole ? `${price}(?:\\.00)?` : `(?:${cents}|${String(price).replace('.', '\\.')})`;
  return new RegExp(`\\$\\s?${forms}(?![\\d.]\\d|\\d)`);
};

/**
 * Is this record's deal still on the page it was read from?  -> { status, prices: { found, of } }
 *   confirmed   every piece of the quoted words is on the page
 *   partly      the words are not, but the page names a happy hour and most of the record's prices (as money)
 *   not_found   the page is readable and has neither
 *   unreadable  the page gave almost no text, or the record says a script cannot read this page
 *               (script_cannot_read: a picture menu, a menu behind a button) and the words were not found
 */
export function recheckVerdict(record, text) {
  const distinct = [...new Set((record.deals || []).map((d) => d.hh_price).filter((p) => typeof p === 'number' && p > 0))];
  const found = distinct.filter((p) => moneyPattern(p).test(text)).length;
  const prices = { found, of: distinct.length };
  if (String(text ?? '').trim().length < MIN_READABLE) return { status: 'unreadable', prices };
  const page = squash(text);
  const pieces = String(record.source_quote ?? '').split(/…|\.\.\./).map(squash).filter((p) => p.length >= 6);
  if (pieces.length && pieces.every((p) => page.includes(p))) return { status: 'confirmed', prices };
  // A person has said a script cannot read this page. Not finding the words there is expected, not a warning.
  if (record.script_cannot_read) return { status: 'unreadable', prices };
  const namesIt = /happy\s*hour/i.test(text);
  if (namesIt && prices.of >= 2 && found / prices.of >= PARTLY_PRICES) return { status: 'partly', prices };
  return { status: 'not_found', prices };
}

/** Does a robots.txt rule match a path? `*` is anything; a `$` at the very end means the path stops there.
 *  Matched piece by piece, so a rule full of stars cannot make it crawl. */
function ruleMatches(rule, path) {
  const anchored = rule.endsWith('$');
  const pieces = (anchored ? rule.slice(0, -1) : rule).split('*');
  if (!path.startsWith(pieces[0])) return false;
  let at = pieces[0].length;
  if (pieces.length === 1) return !anchored || at === path.length;
  for (let i = 1; i < pieces.length; i += 1) {
    const last = i === pieces.length - 1;
    if (last && anchored) return path.length - pieces[i].length >= at && path.endsWith(pieces[i]);
    const found = path.indexOf(pieces[i], at);
    if (found < 0) return false;
    at = found + pieces[i].length;
  }
  return true;
}

/** robots.txt: may this path be fetched? The group that names `agent` is used when there is one, otherwise the
 *  group for everyone ("User-agent: *"). The longest matching rule wins. */
export function robotsAllows(robots, path, agent = '') {
  const me = agent.toLowerCase();
  const groups = { own: [], all: [] };
  let into = [];
  let lastWasAgent = false;
  for (const raw of String(robots ?? '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const field = m[1].toLowerCase();
    const value = m[2].trim();
    if (field === 'user-agent') {
      if (!lastWasAgent) into = [];
      if (value === '*') into.push('all');
      else if (me && value.toLowerCase() === me) into.push('own');
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if ((field === 'allow' || field === 'disallow') && value) for (const g of into) groups[g].push({ allow: field === 'allow', value });
  }
  const named = me && new RegExp(`^\\s*user-agent\\s*:\\s*${me.replace(/[^a-z0-9-]/g, '')}\\s*(#.*)?$`, 'im').test(String(robots ?? ''));
  let best = null;
  for (const rule of named ? groups.own : groups.all) {
    if (!ruleMatches(rule.value, path)) continue;
    if (!best || rule.value.length > best.value.length || (rule.value.length === best.value.length && rule.allow)) best = rule;
  }
  return best ? best.allow : true;
}

/** Is this an http(s) address on the public internet? Keeps the re-check away from this computer and its network. */
export function isPublicUrl(text) {
  let url;
  try { url = new URL(text); } catch { return false; }
  if (!/^https?:$/.test(url.protocol)) return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || /\.(local|localhost|internal|lan|home)$/.test(host)) return false;
  if (host.includes(':')) return !/^(::1?$|f[cd]|fe[89ab]|::ffff:)/.test(host); // IPv6: loopback, private, link-local, mapped
  const ip = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!ip) return host.includes('.');
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return !(a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224);
}
