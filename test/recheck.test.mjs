// Rules for re-checking a deal against the venue's own page (tools/recheck.mjs). Written before the
// implementation. A script cannot know a deal is "still on"; it can only say whether the page the deal was read
// from still has the same words and prices. These tests fix what each answer means.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pageText, squash, recheckVerdict, robotsAllows, isPublicUrl } from '../tools/recheck_rules.mjs';
import { recheckNote } from '../app/logic.js';

// ---------- reading a page ----------

test('page text leaves out scripts, styles and tags, and decodes the common entities', () => {
  const html = '<html><head><style>p{color:red}</style><script>var x = "Happy Hour 9-11pm";</script></head><body><h1>Happy&nbsp;Hour</h1><p>Monday &ndash; Friday &bull; 3&#8211;5pm &amp; late</p></body></html>';
  const text = pageText(html);
  assert.match(text, /Happy Hour/);
  assert.match(text, /Monday – Friday • 3–5pm & late/);
  assert.doesNotMatch(text, /9-11pm/);
  assert.doesNotMatch(text, /color/);
});

test('squashing makes spacing, dashes, case and accents not matter', () => {
  assert.equal(squash('Monday – Friday • 3:00 PM – 6:00 PM'), squash('monday-friday 3:00pm-6:00pm'));
  assert.equal(squash('Tropisueño'), squash('TROPISUENO'));
  assert.notEqual(squash('3-5pm'), squash('3-6pm'));
});

// ---------- the verdict ----------

const record = (over = {}) => ({
  source_quote: 'Happy Hour Tuesday - Friday: 4 - 6pm',
  deals: [
    { item: 'Margarita', hh_price: 9 }, { item: 'Draft beer', hh_price: 6 }, { item: 'Wings', hh_price: 12.5 }, { item: 'Fries', hh_price: 7 },
  ],
  ...over,
});
const filler = ' Our kitchen uses local produce and is open for lunch and dinner every day of the week. '.repeat(6);

test('confirmed: the page still has the words the deal was read from', () => {
  const v = recheckVerdict(record(), `${filler} HAPPY HOUR Tuesday – Friday: 4 – 6pm ${filler}`);
  assert.equal(v.status, 'confirmed');
});

test('a quote copied with odd spacing or punctuation still counts', () => {
  const v = recheckVerdict(record({ source_quote: 'Monday – Friday • 3:00 PM – 6:00 PM except holidays' }), `${filler} Monday - Friday · 3:00 PM - 6:00 PM except holidays ${filler}`);
  assert.equal(v.status, 'confirmed');
});

test('changed hours are not confirmed, even though most of the words are the same', () => {
  const v = recheckVerdict(record(), `${filler} Happy Hour Tuesday - Friday: 3 - 5pm ${filler}`);
  assert.notEqual(v.status, 'confirmed');
});

test('partly: the words changed but the page still names a happy hour and most of the prices', () => {
  const v = recheckVerdict(record(), `${filler} Happy hour runs weekdays in the bar. Margarita $9, draft beer $6, wings $12.50, fries $8 ${filler}`);
  assert.equal(v.status, 'partly');
  assert.deepEqual(v.prices, { found: 3, of: 4 });
});

test('prices are only counted when written as money, so a stray "9" does not count', () => {
  const v = recheckVerdict(record(), `${filler} Happy hour! Open 9 to 6, table for 12, call 415 555 0107 ${filler}`);
  assert.equal(v.status, 'not_found');
  assert.equal(v.prices.found, 0);
});

test('not found: a readable page with neither the words nor the prices', () => {
  assert.equal(recheckVerdict(record(), `${filler}${filler}`).status, 'not_found');
});

test('unreadable: almost no text came back, so nothing can be said (a menu drawn by JavaScript, or an image)', () => {
  assert.equal(recheckVerdict(record(), 'Loading… Enable JavaScript to view this site.').status, 'unreadable');
  assert.equal(recheckVerdict(record(), '').status, 'unreadable');
});

test('a record with no prices can be confirmed by its words, but can never be "partly"', () => {
  const r = record({ source_quote: 'Join us for Taco Tuesdays! $2 Off Tacos', deals: [{ item: 'Tacos', hh_price: null, amount_off_stated: 2 }] });
  assert.equal(recheckVerdict(r, `${filler} Join us for Taco Tuesdays! $2 off tacos ${filler}`).status, 'confirmed');
  assert.equal(recheckVerdict(r, `${filler} Happy hour every day ${filler}`).status, 'not_found');
});

// ---------- robots.txt ----------

test('a path the site disallows for everyone is not fetched', () => {
  const robots = 'User-agent: *\nDisallow: /private/\nDisallow: /menus/secret\n\nUser-agent: OtherBot\nDisallow: /';
  assert.equal(robotsAllows(robots, '/menus/'), true);
  assert.equal(robotsAllows(robots, '/private/page'), false);
  assert.equal(robotsAllows(robots, '/menus/secret-menu'), false);
});

test('a site that disallows everything is respected; an empty or missing file allows', () => {
  assert.equal(robotsAllows('User-agent: *\nDisallow: /', '/happy-hour'), false);
  assert.equal(robotsAllows('', '/happy-hour'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow:', '/happy-hour'), true);
});

test('a longer Allow beats a shorter Disallow', () => {
  assert.equal(robotsAllows('User-agent: *\nDisallow: /s/\nAllow: /s/menu.pdf', '/s/menu.pdf'), true);
});

test('robots wildcards: * matches anything, $ ends the path only at the end of a rule', () => {
  const robots = 'User-agent: *\nDisallow: /*.pdf$\nDisallow: /menu$/x';
  assert.equal(robotsAllows(robots, '/files/menu.pdf'), false);
  assert.equal(robotsAllows(robots, '/files/menu.pdf?x=1'), true);
  assert.equal(robotsAllows(robots, '/menu$/x'), false);
  assert.equal(robotsAllows(robots, '/menu'), true);
});

test('a rule with many stars is answered quickly (no runaway matching)', () => {
  const robots = `User-agent: *\nDisallow: /${'*a'.repeat(40)}$`;
  const started = Date.now();
  assert.equal(robotsAllows(robots, `/${'a'.repeat(4000)}b`), true);
  assert.ok(Date.now() - started < 500);
});

test('a group that names this script wins over the group for everyone', () => {
  const robots = 'User-agent: *\nDisallow:\n\nUser-agent: sf-happy-hour-map\nDisallow: /';
  assert.equal(robotsAllows(robots, '/menu'), true);
  assert.equal(robotsAllows(robots, '/menu', 'sf-happy-hour-map'), false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /', '/menu', 'sf-happy-hour-map'), false);
});

test('only public web addresses are fetched', () => {
  for (const ok of ['https://example.com/menu', 'http://8.8.8.8/']) assert.equal(isPublicUrl(ok), true, ok);
  for (const bad of ['http://localhost:8080/', 'http://127.0.0.1/', 'http://10.0.0.5/', 'http://192.168.1.1/', 'http://172.16.0.1/',
    'http://169.254.169.254/latest', 'http://[::1]/', 'http://printer.local/', 'file:///etc/passwd', 'http://0.0.0.0/', 'nonsense']) {
    assert.equal(isPublicUrl(bad), false, bad);
  }
});

// ---------- what the page says about it ----------

test('the note says what a script saw, with the date, and never that a deal is guaranteed', () => {
  assert.equal(recheckNote({ status: 'confirmed', at: '2026-12-04' }), "Re-checked Dec 4, 2026: the venue's page still has these words.");
  assert.match(recheckNote({ status: 'partly', at: '2026-12-04', prices: { found: 3, of: 4 } }), /Dec 4, 2026.*wording has changed.*3 of 4 prices/);
  assert.match(recheckNote({ status: 'not_found', at: '2026-12-04' }), /could not find/);
  assert.match(recheckNote({ status: 'unreadable', at: '2026-12-04' }), /could not read/);
  assert.match(recheckNote({ status: 'unreachable', at: '2026-12-04' }), /did not load/);
  assert.match(recheckNote({ status: 'blocked', at: '2026-12-04' }), /does not allow/);
});

test('no re-check on file means no note', () => {
  assert.equal(recheckNote(undefined), '');
  assert.equal(recheckNote(null), '');
});

test('only "not found" and "did not load" are worth a warning on the row', () => {
  const warn = (status) => recheckNote({ status, at: '2026-12-04' }, { short: true });
  assert.equal(warn('confirmed'), '');
  assert.equal(warn('unreadable'), '');
  assert.equal(warn('blocked'), '');
  assert.match(warn('not_found'), /Check before you go/);
  assert.match(warn('unreachable'), /Check before you go/);
});

// ---------- added after the first real run (2026-12-04) ----------
// Three venues came back "not found" although the deal was still on: two print the menu as a picture and one
// shows it only after a button is pressed. A warning there would be a false alarm every week.

const long = `${'Dinner menu. Open daily. Reservations. '.repeat(12)}`;

test('a record marked as one a script cannot read is "unreadable", never "not found"', () => {
  const record = { source_quote: 'Monday – Friday • 3:00 PM – 6:00 PM except holidays', script_cannot_read: 'The menu is a picture.', deals: [{ hh_price: 9 }, { hh_price: 11 }] };
  assert.equal(recheckVerdict(record, long).status, 'unreadable');
});

test('if such a venue starts printing the words as text, the record is confirmed like any other', () => {
  const record = { source_quote: 'Monday – Friday • 3:00 PM – 6:00 PM except holidays', script_cannot_read: 'The menu is a picture.', deals: [{ hh_price: 9 }] };
  assert.equal(recheckVerdict(record, `${long} Monday-Friday 3:00pm-6:00pm except holidays. Tater nachos $9`).status, 'confirmed');
});

test('a confirmed note adds the prices only when every one of them was found', () => {
  assert.equal(recheckNote({ status: 'confirmed', at: '2026-12-04', prices: { found: 4, of: 4 } }), "Re-checked Dec 4, 2026: the venue's page still has these words and all 4 listed prices.");
  assert.equal(recheckNote({ status: 'confirmed', at: '2026-12-04', prices: { found: 1, of: 1 } }), "Re-checked Dec 4, 2026: the venue's page still has these words and the listed price.");
  // Menus often print prices without a dollar sign, so a missing price says nothing and is not mentioned.
  assert.equal(recheckNote({ status: 'confirmed', at: '2026-12-04', prices: { found: 0, of: 5 } }), "Re-checked Dec 4, 2026: the venue's page still has these words.");
  assert.equal(recheckNote({ status: 'confirmed', at: '2026-12-04', prices: { found: 0, of: 0 } }), "Re-checked Dec 4, 2026: the venue's page still has these words.");
});

test('the note for a page a script cannot read points at the date it was last read', () => {
  assert.match(recheckNote({ status: 'unreadable', at: '2026-12-04' }), /could not read.*last read/);
});

test('a bot-check page is recognised, so it is reported as blocked and not as a missing deal', async () => {
  const { looksLikeBotCheck } = await import('../tools/recheck_rules.mjs');
  assert.equal(looksLikeBotCheck('Just a moment...'), true);
  assert.equal(looksLikeBotCheck('Attention Required! | Cloudflare Sorry, you have been blocked'), true);
  assert.equal(looksLikeBotCheck('Verifying you are human. This may take a few seconds.'), true);
  assert.equal(looksLikeBotCheck(`Happy hour, just a moment from the ballpark. ${'Menu. '.repeat(200)}`), false);
  assert.equal(looksLikeBotCheck(''), false);
});
