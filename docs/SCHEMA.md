# The data file: `app/data/deals.json`

One file holds every venue. `node tools/validate.mjs` checks it against the rules below, and `tools/build.mjs`
refuses to build while it has errors. The rules are tested in `test/validate.test.mjs`.

## The rule the file exists to keep

A record is in the file only if the venue's **own website or menu** stated the deal on the date in `checked`.
Third-party pages are for finding leads and cross-checking, never the source. A discount is computed **only from
prices the venue publishes**; when the regular price is not published, the discount is unknown and the app says so.

## File

| Field | Type | Meaning |
|---|---|---|
| `schema_version` | `1` | Bump when a field changes meaning |
| `city` | string | `"San Francisco, CA"` |
| `time_zone` | `"America/Los_Angeles"` | Every time in the file is a wall-clock time in this zone |
| `compiled` | `YYYY-MM-DD` | When the list was put together |
| `method` | string | One or two sentences on how it was checked, shown in the app's About panel |
| `venues` | array | The records |

## A record: one offer at one venue

A venue with a weekday happy hour and a separate Tuesday taco night is **two records** with the same name, address
and pin, because the deals differ by window. Use `offer` to tell them apart in the list.

| Field | Type | Rule |
|---|---|---|
| `id` | string | Unique lowercase slug: `fort-point-valencia` |
| `name` | string | As the venue writes it, but in sentence case (the page gets filmed, and the repo's video rule is no all-caps on screen) |
| `offer` | string, optional | Short label when a venue has more than one record: `"Tuesday tacos"` |
| `address` | string | Street address, must include `San Francisco` |
| `lat`, `lng` | number | Inside the city's bounding box (37.70 to 37.84, -122.52 to -122.35) |
| `geocode` | object | `{ source: "nominatim" \| "manual", precision: "house" \| "manual", matched, checked }` |
| `neighborhood` | string | The commonly used neighborhood name |
| `cuisine` | string | One of the list in `tools/validate.mjs` (`CUISINES`) |
| `kind` | string | `happy_hour` (a timed daily or weekday window) or `standing_deal` (a weekly special) |
| `website` | URL | The venue's own site |
| `yelp_url` | URL, optional | The venue's Yelp business page, `https://www.yelp.com/biz/<name>` with nothing after it. Each was found by one lookup through Yelp's own search connector (no page of yelp.com was read) and kept only for a Yelp listing at the same street number with an agreeing name. A link only: no rating, review or price is stored |
| `windows` | array, 1+ | When the offer runs (below) |
| `deals` | array, 1+ | What the offer is (below) |
| `source_url` | URL | The page the days and times were read from |
| `source_quote` | string, 25 words max | The page's own words for the days and times, as one unbroken run on the page. `tools/recheck.mjs` looks for exactly this, ignoring case, spacing and punctuation |
| `script_cannot_read` | string, optional | A sentence saying why a script cannot read this page (a picture menu, a menu behind a button, a bot check). The re-check then reports "unreadable" in place of "not found", so the row carries no false warning. A person re-reads these |
| `cross_check_url` | URL or null | A second source that agrees, if one was used |
| `checked` | `YYYY-MM-DD` | The date the source was read. Not in the future; older than 30 days is a warning |
| `confidence_note` | string | Anything a careful reader should know. Shown in the app, so write it for a person |

### `windows[]`

| Field | Type | Rule |
|---|---|---|
| `days` | array | `mon tue wed thu fri sat sun`, no repeats |
| `start`, `end` | `HH:MM` | 24-hour Pacific time. `end` is not part of the window |
| `all_day` | boolean, optional | Set when the venue says "all day" and the times are its opening hours |
| `note` | string, optional | "Bar only", "dine-in only", "until close" |

A window whose `end` is at or before its `start` runs past midnight and **belongs to the day it starts on**:
`{ days: ["fri"], start: "22:00", end: "01:00" }` is live at 12:30 am on Saturday. `end: "00:00"` means midnight.

### `deals[]`

| Field | Type | Rule |
|---|---|---|
| `item` | string | The item as the menu names it |
| `category` | `food` or `drink` | |
| `hh_price` | number or null | The deal price as printed |
| `regular_price` | number or null | Only when the venue publishes it for the **same item and size**. Never estimated |
| `regular_price_source_url` | URL | Required whenever `regular_price` is set |
| `pct_off_stated` | number or null | When the venue states the discount itself: "half off" is `50` |
| `amount_off_stated` | number or null | "$2 off drafts" is `2` |
| `note` | string, optional | |

Every deal needs at least one of `hh_price`, `pct_off_stated`, `amount_off_stated`. `hh_price` above
`regular_price` is an error.

## What is computed, not stored

- **Discount** (`app/logic.js`, `itemDiscount`): from the two prices when both are published, else the stated
  percentage, else unknown. A venue's headline number is its biggest verified **food** item; if no food item can
  be compared, its biggest drink item stands in and is labelled as a drink (`venueDiscount`). This is why every
  deal's `category` matters: it decides the ranking.
- **Price tier** (`priceTier`): from the median of the listed `hh_price` values. `$` up to $7, `$$` up to $12,
  `$$$` above. It is not stored because it would drift from the prices it is derived from, and because a tier
  copied from a review site would be someone else's estimate.
- **Live, ends in, starts next** (`venueStatus`): from `windows` and the clock.
- **Distance** (`distanceMiles`): straight line from the browser's location or the chosen start point.

## The other data file: `app/data/places-osm.json`

Generated by `tools/fetch_osm_places.mjs`, never edited by hand. Open Database License (ODbL) 1.0, © OpenStreetMap
contributors: anything built from it carries the same licence and credit.

| Field | Meaning |
|---|---|
| `id` | OpenStreetMap element: `n`, `w` or `r` (node, way, relation) and its number |
| `name`, `lat`, `lng` | As mapped. Coordinates rounded to five places (about a metre) |
| `kind` | `restaurant`, `fast_food`, `cafe`, `bar`, `pub`, `biergarten`, `food_court` |
| `cuisine`, `hours`, `website`, `addr` | The raw OpenStreetMap tags, when present |
| `happy_hours` | A volunteer-entered tag. Shown as unchecked; never used for "live" or ranking |
| `deal` | The `id` of the checked record this place is (`matchDeal` in `app/logic.js`), when it is one |

## The local file: `app/data/offers-ubereats.json`

Optional, and not included: the author's copy and the tool that made it stay on the author's computer. Git-ignored,
left out of built sites, and loaded only on localhost. Delivery offers are never deals: nothing in
this file is ranked or used for "live".

| Field | Meaning |
|---|---|
| `seen`, `seen_time`, `delivering_to` | When the searches ran and the delivery address they used. An offer is only true of that moment and address |
| `count`, `placed` | Listings saved, and how many got a position |
| `offers[].name`, `url`, `category` | The listing as Uber Eats names it, its store page, its first cuisine tag |
| `offers[].promo`, `promo_type` | The offer line as shown. `seen_also` lists a different line the same listing showed in another search |
| `offers[].lat`, `lng`, `by` | The position and how it was decided: `address`, `name`, `street`, `area` or `lookup` (`matchListing` in `app/logic.js`). Missing when not placed |
| `offers[].place`, `place_name`, `addr` | The OpenStreetMap place it was matched to, when there is one |
| `offers[].deal` | The `id` of the checked record at the same place, when there is one |
| `offers[].why` | For a listing with no position: `not_mapped`, `several`, `other_address` or `no_address` |

## The re-check file: `app/data/recheck.json`

Written by `node tools/recheck.mjs`, never by hand. The page works without it.

| Field | Meaning |
|---|---|
| `at`, `time` | The Pacific date and time of the run |
| `method` | One paragraph on what a re-check is and is not |
| `counts` | How many records got each result |
| `results[id].status` | `confirmed`, `partly`, `not_found`, `unreadable`, `blocked` or `unreachable` (the About panel, "Is a deal still on?") |
| `results[id].prices` | `{ found, of }`: how many of the record's distinct prices were on the page written as money |

The wording shown for each result is `recheckNote` in `app/logic.js`.

## Adding or re-checking a venue

1. Open the venue's own page. Fill in the record, copy the `source_quote`, set `checked` to today.
2. Leave `lat` and `lng` out (or `null`) and run `node tools/geocode.mjs app/data/deals.json`. It only trusts a
   result that matches the house number; anything else is listed for you to place by hand with
   `geocode: { "source": "manual", "precision": "manual" }`.
3. `node tools/validate.mjs app/data/deals.json` until there are no errors, and read every warning.
4. Look at the pin on the map.
5. Run `node tools/recheck.mjs --only <id>`. If it does not say `confirmed`, either the quote is not an unbroken
   run of the page's words (fix the quote) or a script cannot read the page (set `script_cannot_read`).
