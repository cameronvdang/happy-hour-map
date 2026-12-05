// Rules for the two tools that bring picks in from outside: the Reddit counter and the reader for Instagram's own
// "download your information" file. Neither test touches the network. Written before the implementation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { candidates, mentioned, rankPlaces, toPicks, savedPosts, savedToPicks } from '../tools/picks_rules.mjs';

const venues = [
  { id: 'tacolicious-mission', name: 'Tacolicious Mission', address: '741 Valencia St, San Francisco, CA', lat: 37.76096, lng: -122.42138 },
  { id: 'tacolicious-marina', name: 'Tacolicious Marina', address: '2250 Chestnut St, San Francisco, CA', lat: 37.80043, lng: -122.44061 },
  { id: 'bar-49', name: 'Bar 49', address: '2295 Market St, San Francisco, CA', lat: 37.7641, lng: -122.4331 },
  { id: 'beretta', name: 'Beretta', address: '1199 Valencia St, San Francisco, CA', lat: 37.7539, lng: -122.4206 },
];
const places = [
  { id: 'n1', name: 'Beretta', lat: 37.7539, lng: -122.4206, deal: 'beretta' },
  { id: 'n2', name: 'Taqueria Cancún', lat: 37.7605, lng: -122.4196, addr: '2288 Mission Street' },
  { id: 'n3', name: 'Starbucks', lat: 37.78, lng: -122.41 },
  { id: 'n4', name: 'Starbucks', lat: 37.79, lng: -122.40 },
  { id: 'n5', name: 'Mission', lat: 37.76, lng: -122.42 },
  { id: 'n6', name: 'Zuni Café', lat: 37.7736, lng: -122.4216, addr: '1658 Market Street' },
  { id: 'n7', name: 'Local', lat: 37.77, lng: -122.41 },
];
const list = candidates(venues, places);
const names = (set) => [...set].map((key) => list.find((c) => c.key === key).name).sort();

test('only names that point at one place, and cannot be mistaken for an ordinary word, are searched for', () => {
  assert.deepEqual(list.map((c) => c.name).sort(), ['Beretta', 'Tacolicious Marina', 'Tacolicious Mission', 'Taqueria Cancún', 'Zuni Café']);
  // Two branches of one name, a neighbourhood's name, a common word and a name that is only a number are left out.
  assert.equal(list.find((c) => c.name === 'Beretta').venue, 'beretta');
  assert.equal(list.find((c) => c.name === 'Zuni Café').venue, null);
});

test('a place is mentioned when its whole name is in the text, whatever the accents or case', () => {
  assert.deepEqual(names(mentioned('zuni cafe has $2 oysters, and taqueria cancun after', list)), ['Taqueria Cancún', 'Zuni Café']);
  assert.deepEqual(names(mentioned('Tacolicious in the Mission', list)), [], 'which branch is not said');
  assert.deepEqual(names(mentioned('go to Tacolicious Marina', list)), ['Tacolicious Marina']);
});

test('a one-word name counts only when it is written as a name', () => {
  assert.deepEqual(names(mentioned('Beretta is great for happy hour', list)), ['Beretta']);
  assert.deepEqual(names(mentioned('i bought a beretta', list)), []);
});

const threads = [
  { id: 'a1', subreddit: 'AskSF', title: 'Best happy hours?', url: 'https://www.reddit.com/r/AskSF/comments/a1/best/', score: 120, text: '',
    comments: [{ text: 'Zuni Café, easily', score: 80 }, { text: 'Zuni Cafe again. Also Beretta.', score: 10 }, { text: 'Beretta', score: 30 }] },
  { id: 'b2', subreddit: 'sanfrancisco', title: 'Zuni Cafe oysters', url: 'https://www.reddit.com/r/sanfrancisco/comments/b2/zuni/', score: 40, text: 'worth it', comments: [] },
  { id: 'c3', subreddit: 'AskSF', title: 'Cheap eats', url: 'https://www.reddit.com/r/AskSF/comments/c3/cheap/', score: 15, text: 'Taqueria Cancún', comments: [{ text: 'this', score: 99 }] },
];

test('places are ranked by how many threads name them, then by the votes on the comments that do', () => {
  const ranked = rankPlaces(threads, list);
  assert.deepEqual(ranked.map((r) => [r.name, r.threads, r.score]), [['Zuni Café', 2, 130], ['Beretta', 1, 40], ['Taqueria Cancún', 1, 15]]);
  assert.equal(ranked[0].top.url, 'https://www.reddit.com/r/AskSF/comments/a1/best/', 'the thread where it got the most votes');
  assert.deepEqual(ranked[0].in.map((t) => t.id), ['a1', 'b2']);
});

test('a ranked place becomes a pick only when enough threads name it', () => {
  const picks = toPicks(rankPlaces(threads, list), { minThreads: 2, today: '2026-12-04' });
  assert.equal(picks.length, 1);
  assert.deepEqual(picks[0], {
    source: 'reddit', url: 'https://www.reddit.com/r/AskSF/comments/a1/best/', by: 'r/AskSF', said: '', added: '2026-12-04',
    place: 'Zuni Café', where: '1658 Market Street', lat: 37.7736, lng: -122.4216, venue: null, threads: 2,
  });
  assert.equal(toPicks(rankPlaces(threads, list), { minThreads: 1, today: '2026-12-04' }).length, 3);
});

// ---------- Instagram's own export of saved posts ----------

const exported = {
  saved_saved_media: [
    { title: 'sf.foodie', string_map_data: { 'Saved on': { href: 'https://www.instagram.com/reel/Cabc12/', timestamp: 1796342400 } } },
    { title: 'Other.Eats', string_map_data: { 'Saved on': { href: 'https://www.instagram.com/p/Zz9_x/?igsh=1', timestamp: 1796256000 } } },
    { title: 'sf.foodie', string_map_data: { 'Saved on': { href: 'https://www.instagram.com/reel/Cabc12/', timestamp: 1796342400 } } },
    { title: 'broken', string_map_data: { 'Saved on': { href: 'https://example.com/x', timestamp: 1 } } },
  ],
};

test('saved posts are read from the export: who posted it, the link and the day it was saved', () => {
  assert.deepEqual(savedPosts(exported), [
    { handle: 'sf.foodie', url: 'https://www.instagram.com/reel/Cabc12/', saved: '2026-12-03' },
    { handle: 'other.eats', url: 'https://www.instagram.com/p/Zz9_x/', saved: '2026-12-02' },
  ]);
  assert.deepEqual(savedPosts({}), []);
  assert.deepEqual(savedPosts(null), []);
});

test('they become picks waiting for a place, for the chosen creators only when some are named', () => {
  const all = savedToPicks(savedPosts(exported), { today: '2026-12-04' });
  assert.deepEqual(all.creators.map((c) => c.handle), ['sf.foodie', 'other.eats']);
  assert.deepEqual(all.picks.map((p) => [p.url, p.by, p.added, p.place]), [
    ['https://www.instagram.com/reel/Cabc12/', '@sf.foodie', '2026-12-03', null],
    ['https://www.instagram.com/p/Zz9_x/', '@other.eats', '2026-12-02', null],
  ]);
  const some = savedToPicks(savedPosts(exported), { today: '2026-12-04', only: ['@SF.Foodie'] });
  assert.deepEqual(some.picks.map((p) => p.by), ['@sf.foodie']);
  assert.deepEqual(some.creators.map((c) => c.handle), ['sf.foodie']);
});

// Found on the first real run (49 threads, Dec 5, 2026).
test('a name inside a longer name the text also gives is not counted on its own', () => {
  const two = candidates([], [
    { id: 'a', name: 'Villa', lat: 37.76, lng: -122.42 },
    { id: 'b', name: 'Pancho Villa', lat: 37.765, lng: -122.42 },
  ]);
  const found = (text) => [...mentioned(text, two)].map((k) => two.find((c) => c.key === k).name).sort();
  assert.deepEqual(found('Pancho Villa has the best burrito'), ['Pancho Villa']);
  assert.deepEqual(found('Villa is fine, Pancho Villa is better'), ['Pancho Villa', 'Villa']);
});

test('a name made only of everyday words is not searched for', () => {
  const some = candidates([], [
    { id: 'a', name: 'Good Luck', lat: 37.76, lng: -122.42 },
    { id: 'b', name: 'Hole in the Wall', lat: 37.77, lng: -122.41 },
    { id: 'c', name: 'Good Luck Dim Sum', lat: 37.78, lng: -122.46 },
  ]);
  assert.deepEqual(some.map((c) => c.name), ['Good Luck Dim Sum']);
});
