// Rules for "picks": tips from people (an Instagram post by a creator you follow, a Reddit thread), kept apart
// from the deals read off a venue's own page. Written before the implementation.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseInstagram, parseReddit, parsePostLink, findPlaces, makePick, putPick, mergePicks, addCreator,
  picksForVenue, pickSpots, pickSummary, picksNote,
} from '../app/picks.js';

// ---------- links ----------

test('an Instagram handle is read from a handle, an @handle or a profile link', () => {
  for (const text of ['sf.foodie', '@sf.foodie', ' @SF.Foodie ', 'https://www.instagram.com/sf.foodie/', 'instagram.com/sf.foodie?igsh=abc123']) {
    assert.deepEqual(parseInstagram(text), { kind: 'profile', handle: 'sf.foodie', url: 'https://www.instagram.com/sf.foodie/' }, text);
  }
});

test('an Instagram post link keeps its code and drops the tracking part', () => {
  assert.deepEqual(parseInstagram('https://www.instagram.com/reel/DgjLa_FueRK/?fqnt=ZjZ4NWtsdDB4Y3Rv'),
    { kind: 'post', code: 'DgjLa_FueRK', url: 'https://www.instagram.com/reel/DgjLa_FueRK/' });
  assert.equal(parseInstagram('https://instagram.com/p/Cabc-12_x/').url, 'https://www.instagram.com/p/Cabc-12_x/');
  // A post opened from a profile carries the handle in the path.
  assert.deepEqual(parseInstagram('https://www.instagram.com/sf.foodie/reel/Cabc12/'),
    { kind: 'post', code: 'Cabc12', url: 'https://www.instagram.com/reel/Cabc12/', handle: 'sf.foodie' });
});

test('what is not Instagram is not read as Instagram', () => {
  for (const text of ['', 'two words', 'https://example.com/sf.foodie', 'https://www.instagram.com/explore/', 'https://www.instagram.com/accounts/login/', 'javascript:alert(1)']) {
    assert.equal(parseInstagram(text), null, text);
  }
});

test('a Reddit thread link gives the subreddit and a clean link', () => {
  assert.deepEqual(parseReddit('https://old.reddit.com/r/AskSF/comments/1abc2d/best_happy_hours/?utm_source=share'),
    { subreddit: 'AskSF', id: '1abc2d', url: 'https://www.reddit.com/r/AskSF/comments/1abc2d/best_happy_hours/' });
  assert.equal(parseReddit('https://www.reddit.com/r/AskSF/'), null);
  assert.equal(parseReddit('https://example.com/r/AskSF/comments/1abc2d/x/'), null);
});

test('a post link says which source it is and who it is by, when the link shows it', () => {
  assert.deepEqual(parsePostLink('https://www.instagram.com/sf.foodie/p/Cabc12/'),
    { source: 'instagram', url: 'https://www.instagram.com/p/Cabc12/', by: '@sf.foodie' });
  assert.deepEqual(parsePostLink('https://www.instagram.com/p/Cabc12/'), { source: 'instagram', url: 'https://www.instagram.com/p/Cabc12/', by: '' });
  assert.equal(parsePostLink('https://www.reddit.com/r/sanfrancisco/comments/zz9/x/').by, 'r/sanfrancisco');
  assert.equal(parsePostLink('https://www.instagram.com/sf.foodie/'), null, 'a profile is not a post');
  assert.equal(parsePostLink('https://tiktok.com/@x/video/1'), null);
});

// ---------- finding the place a post is about ----------

const venues = [
  { id: 'tacolicious-mission', name: 'Tacolicious Mission', address: '741 Valencia St, San Francisco, CA', lat: 37.76096, lng: -122.42138, neighborhood: 'Mission' },
  { id: 'bar-49', name: 'Bar 49', offer: 'Happy hour', address: '2295 Market St, San Francisco, CA', lat: 37.7641, lng: -122.4331, neighborhood: 'Castro' },
  { id: 'bar-49-monday', name: 'Bar 49', offer: 'Monday', address: '2295 Market St, San Francisco, CA', lat: 37.7641, lng: -122.4331, neighborhood: 'Castro' },
];
const places = [
  { id: 'n1', name: 'Tacolicious', lat: 37.761, lng: -122.4214, addr: '741 Valencia Street', deal: 'tacolicious-mission' },
  { id: 'n2', name: 'Taqueria Cancún', lat: 37.7605, lng: -122.4196, addr: '2288 Mission Street' },
  { id: 'n3', name: 'Tartine Bakery', lat: 37.7614, lng: -122.4241, addr: '600 Guerrero Street' },
  { id: 'n4', name: 'The Barrel Room', lat: 37.7936, lng: -122.4031 },
];

test('typing part of a name finds checked venues first, then mapped places, once each', () => {
  const found = findPlaces('ta', venues, places);
  assert.deepEqual(found.map((p) => p.name), ['Tacolicious Mission', 'Taqueria Cancún', 'Tartine Bakery']);
  assert.deepEqual(found[0], { key: 'v:tacolicious-mission', name: 'Tacolicious Mission', where: '741 Valencia St', lat: 37.76096, lng: -122.42138, venue: 'tacolicious-mission', checked: true });
  assert.deepEqual(found[1], { key: 'p:n2', name: 'Taqueria Cancún', where: '2288 Mission Street', lat: 37.7605, lng: -122.4196, venue: null, checked: false });
});

test('accents, case and filler words do not matter, and any word of the name can be typed', () => {
  assert.equal(findPlaces('cancun', venues, places)[0].name, 'Taqueria Cancún');
  assert.equal(findPlaces('BARREL', venues, places)[0].name, 'The Barrel Room');
  // A venue with two records (two offers) is one place.
  assert.deepEqual(findPlaces('bar 49', venues, places).map((p) => p.key), ['v:bar-49']);
  assert.deepEqual(findPlaces('t', venues, places), [], 'one letter is too little to search on');
  assert.equal(findPlaces('ta', venues, places, 2).length, 2);
});

// ---------- making and keeping picks ----------

const TODAY = '2026-12-04';
const tacos = findPlaces('tacolicious', venues, places)[0];

test('a pick needs a post link; the place and the note are optional', () => {
  const { pick, error } = makePick({ link: 'https://www.instagram.com/sf.foodie/reel/Cabc12/?x=1', place: tacos, said: '  $2 tacos on Tuesdays ' }, TODAY);
  assert.equal(error, undefined);
  assert.deepEqual(pick, {
    id: 'instagram:Cabc12@37.76096,-122.42138', source: 'instagram', url: 'https://www.instagram.com/reel/Cabc12/', by: '@sf.foodie',
    said: '$2 tacos on Tuesdays', added: TODAY,
    place: 'Tacolicious Mission', where: '741 Valencia St', lat: 37.76096, lng: -122.42138, venue: 'tacolicious-mission',
  });
  assert.match(makePick({ link: 'not a link' }, TODAY).error, /Instagram post or a Reddit thread/);
  const unplaced = makePick({ link: 'https://www.reddit.com/r/AskSF/comments/1abc2d/x/', by: 'ignored' }, TODAY).pick;
  assert.equal(unplaced.place, null);
  assert.equal(unplaced.by, 'r/AskSF');
  assert.equal(unplaced.id, 'reddit:1abc2d');
});

test('one post about two places is two picks, and placing a waiting post replaces it', () => {
  const link = 'https://www.instagram.com/p/Cabc12/';
  const [a, b] = findPlaces('ta', venues, places);
  const first = makePick({ link, place: a }, TODAY).pick;
  const second = makePick({ link, place: b }, TODAY).pick;
  assert.notEqual(first.id, second.id);
  const waiting = makePick({ link }, TODAY).pick;
  assert.deepEqual(putPick([waiting], first).map((p) => p.id), [first.id], 'the waiting copy goes');
  assert.deepEqual(putPick([first], second).map((p) => p.id), [first.id, second.id]);
  assert.deepEqual(putPick([first, second], { ...first, said: 'new note' }).map((p) => p.said), ['new note', ''], 'same post and place: replaced where it stood');
});

test('the creator can be typed when the link does not carry it, and a long note is cut', () => {
  const { pick } = makePick({ link: 'https://www.instagram.com/p/Cabc12/', by: 'sf.foodie', said: 'x'.repeat(400) }, TODAY);
  assert.equal(pick.by, '@sf.foodie');
  assert.equal(pick.said.length, 280);
});

test('merging keeps one of each pick, the later source winning, and counts creators once', () => {
  const a = makePick({ link: 'https://www.instagram.com/p/A1/', by: 'one' }, TODAY).pick;
  const b = makePick({ link: 'https://www.instagram.com/p/B2/', by: 'two' }, TODAY).pick;
  const aPlaced = { ...a, place: 'Somewhere', lat: 37.7, lng: -122.4 };
  const merged = mergePicks({ creators: [{ handle: 'one' }], picks: [a] }, null, { creators: [{ handle: 'One' }, { handle: 'two' }], picks: [aPlaced, b] });
  assert.deepEqual(merged.picks.map((p) => [p.id, p.place]), [['instagram:A1', 'Somewhere'], ['instagram:B2', null]]);
  assert.deepEqual(merged.creators.map((c) => c.handle), ['one', 'two']);
});

test('following a creator stores the handle once, and refuses what is not a handle', () => {
  const one = addCreator([], '@SF.Foodie', TODAY);
  assert.deepEqual(one.creators, [{ handle: 'sf.foodie', url: 'https://www.instagram.com/sf.foodie/', added: TODAY }]);
  assert.equal(addCreator(one.creators, 'https://instagram.com/sf.foodie/', TODAY).creators.length, 1);
  assert.match(addCreator([], 'https://www.instagram.com/p/Cabc12/', TODAY).error, /handle/);
});

// ---------- showing them ----------

const picks = [
  { id: 'instagram:A1', source: 'instagram', by: '@one', url: 'u1', said: 'half off oysters', place: 'Tacolicious Mission', lat: 37.76096, lng: -122.42138, venue: 'tacolicious-mission' },
  { id: 'instagram:B2', source: 'instagram', by: '@two', url: 'u2', said: '', place: 'Tacolicious Mission', lat: 37.76096, lng: -122.42138, venue: 'tacolicious-mission' },
  { id: 'reddit:r1', source: 'reddit', by: 'r/AskSF', url: 'u3', said: '', place: 'Taqueria Cancún', lat: 37.7605, lng: -122.4196, venue: null, threads: 4 },
  { id: 'instagram:C3', source: 'instagram', by: '@one', url: 'u4', said: '', place: 'Taqueria Cancún', lat: 37.7605, lng: -122.4196, venue: null },
  { id: 'instagram:D4', source: 'instagram', by: '@one', url: 'u5', said: 'no place yet', place: null },
];

test('a checked venue shows the picks about it; every record of a two-offer venue shares them', () => {
  assert.deepEqual(picksForVenue(picks, { id: 'tacolicious-mission' }, venues).map((p) => p.id), ['instagram:A1', 'instagram:B2']);
  const bar = [{ id: 'x', source: 'instagram', by: '@one', place: 'Bar 49', venue: 'bar-49' }];
  assert.equal(picksForVenue(bar, venues[2], venues).length, 1);
  assert.equal(picksForVenue(picks, venues[1], venues).length, 0);
});

test('the map gets one marker per place that is not already a deal pin', () => {
  const spots = pickSpots(picks);
  assert.equal(spots.length, 1);
  assert.equal(spots[0].place, 'Taqueria Cancún');
  assert.deepEqual(spots[0].picks.map((p) => p.id), ['reddit:r1', 'instagram:C3']);
});

test('a short line says who picked a place', () => {
  assert.equal(pickSummary(picks.slice(0, 2)), 'Picked by @one and @two');
  assert.equal(pickSummary(picks.slice(2, 4)), 'Picked by @one, named in 4 Reddit threads');
  assert.equal(pickSummary([{ source: 'reddit', by: 'r/AskSF' }]), 'Named on r/AskSF');
  assert.equal(pickSummary([{ source: 'instagram', by: '' }]), 'Picked in an Instagram post');
  assert.equal(pickSummary([{ source: 'instagram', by: '@a' }, { source: 'instagram', by: '@b' }, { source: 'instagram', by: '@c' }, { source: 'instagram', by: '@a' }]), 'Picked by @a, @b and @c');
  assert.equal(pickSummary([]), '');
});

test('the line beside the switch counts picks, creators and what still has no place', () => {
  assert.equal(picksNote({ creators: [{ handle: 'one' }, { handle: 'two' }, { handle: 'three' }], picks }),
    '5 picks, 4 on the map, 1 waiting for a place. Following 3 creators. Tips from posts, not checked with the venue.');
  assert.equal(picksNote({ creators: [], picks: [] }), 'No picks yet. Open Following to add a creator or a post.');
  assert.equal(picksNote({ creators: [{ handle: 'one' }], picks: [] }), 'No picks yet. Following 1 creator. Open Following to add a post.');
});
