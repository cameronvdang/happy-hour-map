// Rules for the "every place" layer (OpenStreetMap): recognising a checked venue among the mapped places, naming
// a place's kind, and counting what is near. Written before the implementation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nameTokens, matchDeal, placeLabel, countWithin } from '../app/logic.js';

// About 111 m per 0.001 of latitude; 0.0003 is roughly 33 m.
const at = (lat, lng) => ({ lat, lng });
const deal = (id, name, lat, lng) => ({ id, name, lat, lng, address: `${id} St, San Francisco, CA` });

const deals = [
  deal('tacolicious-mission', 'Tacolicious Mission', 37.76096, -122.42138),
  deal('tacolicious-marina', 'Tacolicious Marina', 37.80043, -122.44061),
  deal('la-mar', 'La Mar Cocina Peruana', 37.79738, -122.39524),
  deal('the-bird-soma', 'The Bird SoMa', 37.78724, -122.40007),
  deal('epic-steak', 'Epic Steak', 37.79081, -122.38902),
  deal('scomas', 'Scoma\'s', 37.80895, -122.41843),
];

// ---------- names ----------

test('names are compared without case, accents, punctuation or filler words', () => {
  assert.deepEqual(nameTokens('Scoma\'s Restaurant'), ['scoma']); // a possessive s is dropped
  assert.deepEqual(nameTokens('Ace Wasabi\'s'), ['ace', 'wasabi']);
  assert.deepEqual(nameTokens('EPIC Steak'), ['epic', 'steak']);
  assert.deepEqual(nameTokens('Santería'), ['santeria']);
  assert.deepEqual(nameTokens('The Bird'), ['bird']);
  assert.deepEqual(nameTokens('Harborview Restaurant & Bar'), ['harborview']);
});

test('a name that is only filler words keeps them, so it still has something to compare', () => {
  assert.deepEqual(nameTokens('The Bar'), ['the', 'bar']);
});

// ---------- recognising a checked venue ----------

test('a mapped place with the same name on the same spot is the checked venue', () => {
  assert.equal(matchDeal({ name: 'EPIC Steak', ...at(37.79085, -122.38905) }, deals), 'epic-steak');
});

test('a branch name on our side still matches the plain name on the map', () => {
  assert.equal(matchDeal({ name: 'Tacolicious', ...at(37.76100, -122.42140) }, deals), 'tacolicious-mission');
  assert.equal(matchDeal({ name: 'The Bird', ...at(37.78720, -122.40010) }, deals), 'the-bird-soma');
});

test('the nearer branch wins when two share a name', () => {
  assert.equal(matchDeal({ name: 'Tacolicious', ...at(37.80040, -122.44060) }, deals), 'tacolicious-marina');
});

test('a renamed venue matches when most of the words agree', () => {
  assert.equal(matchDeal({ name: 'La Mar Cebicheria Peruana', ...at(37.79740, -122.39520) }, deals), 'la-mar');
});

test('a name that repeats a word still matches itself', () => {
  const chaChaCha = [deal('cha-cha-cha', 'Cha Cha Cha', 37.76918, -122.45206)];
  assert.equal(matchDeal({ name: 'Cha Cha Cha', ...at(37.76922, -122.45210) }, chaChaCha), 'cha-cha-cha');
});

test('one word written as two is the same name', () => {
  const horsefeather = [deal('horsefeather', 'Horsefeather', 37.77436, -122.43781)];
  assert.equal(matchDeal({ name: 'Horse Feather', ...at(37.77450, -122.43790) }, horsefeather), 'horsefeather');
});

test('a possessive on the map side matches the plain name', () => {
  const ace = [deal('ace-wasabi', 'Ace Wasabi', 37.80018, -122.43810)];
  assert.equal(matchDeal({ name: 'Ace Wasabi\'s', ...at(37.80025, -122.43815) }, ace), 'ace-wasabi');
});

test('an identical name may sit a little further off, because a pin can be on the wrong side of a big building', () => {
  const waterbar = [deal('waterbar', 'Waterbar', 37.79030, -122.38880)];
  // about 90 m away: too far for a partial match, fine for the very same name
  assert.equal(matchDeal({ name: 'Waterbar', ...at(37.79110, -122.38890) }, waterbar), 'waterbar');
  assert.equal(matchDeal({ name: 'Waterbar Annex', ...at(37.79110, -122.38890) }, waterbar), null);
});

test('an identical name stops matching beyond about 150 metres', () => {
  const waterbar = [deal('waterbar', 'Waterbar', 37.79030, -122.38880)];
  assert.equal(matchDeal({ name: 'Waterbar', ...at(37.79230, -122.38880) }, waterbar), null); // ~220 m
});

test('the same name far away is another branch, not the checked venue', () => {
  // A Tacolicious a kilometre from either checked one.
  assert.equal(matchDeal({ name: 'Tacolicious', ...at(37.7750, -122.4300) }, deals), null);
});

test('a different place next door is not the checked venue', () => {
  assert.equal(matchDeal({ name: 'Boulevard', ...at(37.79083, -122.38903) }, deals), null);
  assert.equal(matchDeal({ name: 'Pier Market Seafood', ...at(37.80896, -122.41844) }, deals), null);
});

test('sharing one common word is not enough', () => {
  // "Steak" alone must not tie a neighbouring steakhouse to Epic Steak.
  assert.equal(matchDeal({ name: 'Osso Steakhouse', ...at(37.79082, -122.38903) }, deals), null);
  assert.equal(matchDeal({ name: 'House of Steak', ...at(37.79082, -122.38903) }, deals), null);
});

test('a place with no name or no position matches nothing', () => {
  assert.equal(matchDeal({ name: '', ...at(37.79085, -122.38905) }, deals), null);
  assert.equal(matchDeal({ name: 'Epic Steak' }, deals), null);
});

// ---------- what kind of place ----------

test('a place is labelled by its kind and its first cuisine', () => {
  assert.equal(placeLabel({ kind: 'restaurant', cuisine: 'mexican;tacos' }), 'Restaurant, mexican');
  assert.equal(placeLabel({ kind: 'fast_food', cuisine: 'burger' }), 'Fast food, burger');
  assert.equal(placeLabel({ kind: 'cafe', cuisine: 'coffee_shop' }), 'Cafe, coffee shop');
  assert.equal(placeLabel({ kind: 'biergarten' }), 'Beer garden');
  assert.equal(placeLabel({ kind: 'food_court' }), 'Food court');
  assert.equal(placeLabel({ kind: 'bar' }), 'Bar');
  assert.equal(placeLabel({ kind: 'pub' }), 'Pub');
});

test('an unknown kind is shown as a plain place rather than a raw tag', () => {
  assert.equal(placeLabel({ kind: 'nightclub_x' }), 'Place');
});

// ---------- what is near ----------

test('counting within a distance splits places with a checked deal from the rest', () => {
  const origin = at(37.7880, -122.4075);
  const places = [
    { name: 'A', ...at(37.7881, -122.4076) }, // a few metres away
    { name: 'B', ...at(37.7890, -122.4080), deal: 'chotto-matte' }, // ~120 m
    { name: 'C', ...at(37.7950, -122.4075) }, // ~780 m, just under half a mile
    { name: 'D', ...at(37.8100, -122.4075) }, // ~2.4 km
  ];
  assert.deepEqual(countWithin(places, origin, 0.5), { total: 3, withDeal: 1 });
  assert.deepEqual(countWithin(places, origin, 0.05), { total: 1, withDeal: 0 });
});

test('counting needs an origin', () => {
  assert.deepEqual(countWithin([{ name: 'A', ...at(37.78, -122.40) }], null, 0.5), { total: 0, withDeal: 0 });
});
