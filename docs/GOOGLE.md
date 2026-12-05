# Switching to Google Maps and Places

The app runs on Leaflet + OpenStreetMap today. It is built so Google can replace the map, and add to the data,
without rewriting the page. **Nothing here has been run: no Google account, project or key was created.** Field
names, billing tiers and policy lines below were read from Google's developer documentation on 2026-12-01
(links at the bottom); re-read them before relying on a number.

## What Google can and cannot give this app

| Need | Google has it? | Field (Places API (New)) | Billing tier, Place Details |
|---|---|---|---|
| A stable id for the venue | yes | `id` | Essentials (IDs Only), no cost |
| Pin | yes | `location` | Essentials |
| Address | yes | `formattedAddress` | Essentials |
| Still in business | yes | `businessStatus` (`OPERATIONAL`, `CLOSED_TEMPORARILY`, `CLOSED_PERMANENTLY`) | Pro |
| A link to open in Google Maps | yes | `googleMapsUri` | Pro |
| **Happy hour days and times** | **sometimes** | `regularSecondaryOpeningHours[]` where `secondaryHoursType` is `HAPPY_HOUR` | Enterprise |
| Price level ($ to $$$$) | yes | `priceLevel` | Enterprise |
| **What the deal is, and what it costs** | **no** | none | |
| **The regular price to compare against** | **no** | none | |

So Google can confirm a venue exists, place it, and say when its owner told Google happy hour runs. It never
knows the deal or the prices. **The discount, which is what the map ranks by, will always come from the
hand-checked list.** The realistic swap is "Google keeps the list honest and finds new candidates", not "Google
replaces the list":

1. Add `google_place_id` to each record (found once with Text Search, ids-only, no cost; place ids may be stored
   indefinitely).
2. On a schedule (not on every page view), ask Place Details for `businessStatus` and
   `regularSecondaryOpeningHours`. `windowsFromGoogleHours()` in `app/adapters/places.js` already converts those
   periods into this app's windows (tested in `test/places.test.mjs`).
3. Flag every record where Google says the venue closed, or where Google's happy hour times disagree with ours.
   A flag means "re-read the venue's page", not "overwrite": owners often leave Google's happy hour blank or stale.
4. To find new venues: Text Search for restaurants and bars in an area, keep the ones with a `HAPPY_HOUR` entry,
   then read each one's own menu for the deal. That last step stays by hand (or by an agent with the research brief).

## The map

`app/adapters/map-google.js` implements the same seven methods as `map-leaflet.js` with the Maps JavaScript API
and `AdvancedMarkerElement`. It is **untested**. To try it:

1. Do the setup below and copy the browser key.
2. Open the app, open "About this map", open "Map provider (for later)", paste the key, Save key. It is stored in
   that browser's `localStorage` only. It is never in the repo.
3. Open the app with `?map=google` on the address. If Google fails to load, the page falls back to OpenStreetMap
   and logs why in the console.

Advanced markers need a **map ID**. The adapter uses Google's `DEMO_MAP_ID`, which is for testing. Make a real one
(Cloud console, Google Maps Platform, Map management) before anything public, and pass it as `mapId`.

## What you would need to create

These need your own Google account and a card on file:

1. A Google Cloud project, with billing turned on. Google Maps Platform requires a billing account even inside the
   free monthly allowance.
2. Enable two APIs on it: **Maps JavaScript API** and **Places API (New)**.
3. **Key 1, for the browser** (the map): Credentials, create an API key, then
   - Application restriction: **Websites**, with the referrers `https://your-site.example/*`
     and `http://localhost:8713/*`.
   - API restriction: **Restrict key** to Maps JavaScript API only.
   A browser key is visible to anyone who opens the page; the referrer restriction is what keeps it from being
   used elsewhere.
4. **Key 2, for the checking script** (Places): a separate key, API-restricted to Places API (New), kept in an
   environment variable on the machine that runs the script. It must never be in the page, the repo or a chat.
5. A **map ID** for the page (see above).
6. A **budget alert** on the billing account (for example $5) so a mistake costs an email, not a bill.

## Cost, as documented on 2026-12-01

Each billing category has a free monthly allowance per SKU: Essentials 10,000 calls, Pro 5,000, Enterprise 1,000.
ID-only Place Details and Text Search are listed as no-cost. For this list (about 110 venues), a weekly check of
`regularSecondaryOpeningHours` is roughly 400 Enterprise calls a month, inside the allowance. Map loads are billed
separately (the SKU and its allowance were not looked up); check them before sharing a link widely.

## Rules that shape the design

- **Place ids** can be stored indefinitely. **Coordinates from Google** may be cached for at most 30 consecutive
  days, then must be deleted. So keep the Nominatim/OpenStreetMap pins in the file, and store only the place id
  from Google.
- Google's Places policies say Places content must be shown with Google's attribution. Whether Places content may
  be drawn on a non-Google map was **not found** on the policies page, and the Service Specific Terms could not be
  read on 2026-12-01. Until that is read, treat it as not allowed: if Places data is shown to visitors, show it on
  the Google map. Using Places only behind the scenes to flag records for re-checking does not display it at all.
- The checking script runs server-side or on a laptop, never in the visitor's browser, so key 2 stays private.

## Where the documentation was read

- Place resource, secondary hours and enums: developers.google.com/maps/documentation/places/web-service/reference/rest/v1/places
- Field billing tiers: developers.google.com/maps/documentation/places/web-service/data-fields
- Loading the Maps JavaScript API: developers.google.com/maps/documentation/javascript/load-maps-js-api
- Advanced markers and map IDs: developers.google.com/maps/documentation/javascript/advanced-markers/start
- Place class in JavaScript: developers.google.com/maps/documentation/javascript/reference/place
- Policies (caching, attribution): developers.google.com/maps/documentation/places/web-service/policies
- Key restrictions: developers.google.com/maps/api-security-best-practices
- Free allowances: developers.google.com/maps/billing-and-pricing/overview
