// Rules for the delivery-offers layer (Uber Eats). A listing there is a name and an offer, with no coordinates
// and no address field, so it is placed only when its name (and its street number, when the name carries one)
// agrees with a mapped place. Written before the implementation. The names below are the real shapes seen on
// 2026-12-04; the places are made up so the tests do not depend on the data files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseListingName, matchListing, groupBySpot } from '../app/logic.js';

// ---------- reading a listing's name ----------

test('a street address in brackets is split from the name', () => {
  assert.deepEqual(parseListingName('Halal City (475 6th St)'), { base: 'Halal City', number: '475', street: '6th St', area: null });
  assert.deepEqual(parseListingName('Burma Classic (1684 Bryant St.)'), { base: 'Burma Classic', number: '1684', street: 'Bryant St', area: null });
  assert.deepEqual(parseListingName("Carl's Jr. (1 Hallidie Plaza)"), { base: "Carl's Jr.", number: '1', street: 'Hallidie Plaza', area: null });
});

test('an address with the city after it keeps only the street', () => {
  const p = parseListingName('The Melt (925 Market St, San Francisco)');
  assert.equal(p.base, 'The Melt');
  assert.equal(p.number, '925');
  assert.equal(p.street, 'Market St');
});

test('an address after a dash is read the same way', () => {
  assert.deepEqual(parseListingName('Morning Seafood Catch - 5155 3rd St'), { base: 'Morning Seafood Catch', number: '5155', street: '3rd St', area: null });
});

test('an area in brackets or after a dash is kept as an area, not an address', () => {
  assert.deepEqual(parseListingName('Shake Shack (Cow Hollow)'), { base: 'Shake Shack', number: null, street: null, area: 'Cow Hollow' });
  assert.deepEqual(parseListingName('The Bird - SoMa'), { base: 'The Bird', number: null, street: null, area: 'SoMa' });
  assert.deepEqual(parseListingName('Dirty Burger - Taylor St'), { base: 'Dirty Burger', number: null, street: null, area: 'Taylor St' });
});

test('"San Francisco" says nothing about where, so it is not an area', () => {
  assert.deepEqual(parseListingName("Brenda's French Soul Food (San Francisco)"), { base: "Brenda's French Soul Food", number: null, street: null, area: null });
  assert.deepEqual(parseListingName('Croissant Cravings - San Francisco'), { base: 'Croissant Cravings', number: null, street: null, area: null });
});

test('with two sets of brackets, the address wins and the description is dropped from the name', () => {
  assert.deepEqual(parseListingName('Everfeels (Healthy American Bowls) (475 6th St)'), { base: 'Everfeels', number: '475', street: '6th St', area: null });
  assert.deepEqual(parseListingName('Deli & Bread Co. (Minna St) (514 Minna Street)'), { base: 'Deli & Bread Co.', number: '514', street: 'Minna Street', area: null });
});

test('trade marks, stray commas and spaces are cleaned off', () => {
  assert.equal(parseListingName("McDonald's® (Sutter St)").base, "McDonald's");
  assert.equal(parseListingName('Love Burn x Me So Hungry Too,').base, 'Love Burn x Me So Hungry Too');
  assert.equal(parseListingName("Ben's Fast Food ").base, "Ben's Fast Food");
});

test('a name with nothing to split is returned whole', () => {
  assert.deepEqual(parseListingName('Marufuku Ramen'), { base: 'Marufuku Ramen', number: null, street: null, area: null });
});

// ---------- placing a listing on the map ----------

const place = (id, name, addr) => ({ id, name, lat: 37.78, lng: -122.41, ...(addr ? { addr } : {}) });
const places = [
  place('n1', 'Marufuku Ramen', '1581 Webster Street'),
  place('n2', 'Burger King', '35 Powell Street'),
  place('n3', 'Burger King', '1200 Market Street'),
  place('n4', 'Shake Shack', '3060 Fillmore Street'),
  place('n5', 'Shake Shack', '3251 20th Avenue'),
  place('n6', 'Taco Bell', '710 3rd Street'),
  place('n7', 'Hinodeya Ramen', '680 Clay Street'),
  place('n8', 'Bird Dog'),
  place('n9', 'The Bird', '115 New Montgomery Street'),
  place('n10', 'Popeyes'),
  place('n11', 'Burma Classic', '928 Geary Street'),
  place('n12', 'KFC', '691 Eddy Street'),
  place('n13', 'Papa John\'s', '969 Sutter Street'),
];

test('a name found once in the city is placed by its name', () => {
  assert.deepEqual(matchListing({ name: 'Marufuku Ramen' }, places), { id: 'n1', by: 'name' });
});

test('a listing with a street number is placed on the branch at that number', () => {
  assert.deepEqual(matchListing({ name: 'Burger King (35 Powell Street)' }, places), { id: 'n2', by: 'address' });
  // "Third Street" on Uber Eats, "3rd Street" on the map: the number and the name are what must agree.
  assert.deepEqual(matchListing({ name: 'Taco Bell (710 Third Street)' }, places), { id: 'n6', by: 'address' });
  assert.deepEqual(matchListing({ name: 'KFC (691 Eddy Street)' }, places), { id: 'n12', by: 'address' });
});

test('a street number lets a looser name through: "Papa Johns Pizza" at 969 is "Papa John\'s" at 969', () => {
  assert.deepEqual(matchListing({ name: 'Papa Johns Pizza (969 Sutter St.)' }, places), { id: 'n13', by: 'address' });
});

test('the same name at a different street number is another branch, so it is not placed there', () => {
  assert.deepEqual(matchListing({ name: 'Burma Classic (1684 Bryant St.)' }, places), { id: null, why: 'other_address' });
});

test('a mapped place with no address cannot confirm a street number', () => {
  assert.deepEqual(matchListing({ name: 'Popeyes (1426 Fillmore St)' }, places), { id: null, why: 'no_address' });
});

test('a chain with several branches and only an area to go on is not placed', () => {
  assert.deepEqual(matchListing({ name: 'Shake Shack (Cow Hollow)' }, places), { id: null, why: 'several' });
});

test('a longer listing name still finds the place it starts with', () => {
  assert.deepEqual(matchListing({ name: 'Hinodeya Ramen Union Square' }, places), { id: 'n7', by: 'name' });
});

test('one shared word is not enough without an address: "The Bird" is not "Bird Dog"', () => {
  assert.deepEqual(matchListing({ name: 'The Bird - SoMa' }, places), { id: 'n9', by: 'name' });
  assert.deepEqual(matchListing({ name: 'Bird' }, [place('n8', 'Bird Dog')]), { id: null, why: 'not_mapped' });
});

test('a delivery-only brand that is on no street map is reported as not mapped', () => {
  assert.deepEqual(matchListing({ name: "Luna's Loaded Fries - San Francisco" }, places), { id: null, why: 'not_mapped' });
});

// ---------- one marker per spot ----------

test('offers at the same spot share one marker, and unplaced offers get none', () => {
  const spots = groupBySpot([
    { name: 'Halal City', lat: 37.77551, lng: -122.40302 },
    { name: 'Everfeels', lat: 37.77551, lng: -122.40302 },
    { name: 'Marufuku Ramen', lat: 37.785, lng: -122.432 },
    { name: "Luna's Loaded Fries", why: 'not_mapped' },
  ]);
  assert.equal(spots.length, 2);
  assert.deepEqual(spots[0].offers.map((o) => o.name), ['Halal City', 'Everfeels']);
  assert.equal(spots[0].lat, 37.77551);
  assert.equal(typeof spots[0].key, 'string');
  assert.notEqual(spots[0].key, spots[1].key);
});

test('grouping an empty or missing list gives no spots', () => {
  assert.deepEqual(groupBySpot([]), []);
  assert.deepEqual(groupBySpot(undefined), []);
});

// ---------- choosing a branch from the words in the name ----------
// Added after reading the first run against the real map: seven listings named a chain with several branches
// and said which one in words ("Sutter St", "Cow Hollow").

const branch = (id, name, addr, lat, lng) => ({ id, name, lat, lng, ...(addr ? { addr } : {}) });
const chains = [
  branch('m1', "McDonald's", '441 Sutter Street', 37.7892, -122.4086),
  branch('m2', "McDonald's", '609 Market Street', 37.7886, -122.4017),
  branch('m3', "McDonald's", '2801 Mission Street', 37.7520, -122.4186),
  branch('s1', 'Shake Shack', '3060 Fillmore Street', 37.7977, -122.4356),
  branch('s2', 'Shake Shack', '3521 20th Avenue', 37.7288, -122.4764),
  branch('r1', 'Roam Artisan Burgers', '1923 Fillmore Street', 37.7878, -122.4336),
  branch('r2', 'Roam Artisan Burgers', null, 37.7975, -122.4340),
];
const cowHollow = { lat: 37.7979, lng: -122.4370 };

test('a street named in the listing picks the one branch on that street', () => {
  assert.deepEqual(matchListing({ name: "McDonald's (Sutter St)" }, chains), { id: 'm1', by: 'street' });
});

test('a word that is also a neighbourhood is not read as a street: "Mission" stays undecided', () => {
  assert.deepEqual(matchListing({ name: "McDonald's (Mission)" }, chains), { id: null, why: 'several' });
});

test('given where the named area is, the one branch close to it is chosen', () => {
  assert.deepEqual(matchListing({ name: 'Shake Shack (Cow Hollow)' }, chains), { id: null, why: 'several' });
  assert.deepEqual(matchListing({ name: 'Shake Shack (Cow Hollow)' }, chains, cowHollow), { id: 's1', by: 'area' });
});

test('a branch with no address can still be chosen by area, because it has a position', () => {
  assert.deepEqual(matchListing({ name: 'Roam Artisan Burgers (Marina)' }, chains, { lat: 37.8015, lng: -122.4368 }), { id: 'r2', by: 'area' });
});

test('when two branches are about as close to the area, none is chosen', () => {
  const between = { lat: 37.7926, lng: -122.4338 }; // halfway between the two Roam branches
  assert.deepEqual(matchListing({ name: 'Roam Artisan Burgers (Pacific Heights)' }, chains, between), { id: null, why: 'several' });
});

test('an area a long way from every branch chooses none', () => {
  assert.deepEqual(matchListing({ name: 'Shake Shack (Bayview)' }, chains, { lat: 37.7650, lng: -122.3900 }), { id: null, why: 'several' });
});
