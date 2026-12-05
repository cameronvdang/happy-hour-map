# Happy hour map

A map of happy hours and food deals in San Francisco. It runs on your own computer. The map needs no account and no key.

Made by Cameron Dang ([@cameron_._dang](https://www.instagram.com/cameron_._dang/)).

**Heads up:** an AI agent read the 116 deals (at 109 places) from each venue's own website on Dec 1 to 4, 2026.
Nobody phoned or visited. They will go out of date. Every deal links to its source, so check before you go.

## Run it

Install [Node.js](https://nodejs.org) 20 or newer, then:

```
node tools/serve.mjs
```

Open http://localhost:8713/

## Use it

- Drag the time strip to see another time or day.
- Sort by biggest discount, nearest, time or price.
- Tap a place for prices, hours and links.

## Add tips from creators you follow

1. Press **Following**.
2. Add a creator's Instagram handle.
3. Paste a post or Reddit thread link, pick the place, and write what it says.

Tips show as purple squares. They stay in your browser.

Saved a lot of posts already? Ask Instagram for your data (Settings, Accounts Center, Download your information,
JSON), then:

```
node tools/import_instagram_saved.mjs saved_posts.json
```

Load the file it writes under **Following**, and give each post its place.

## Find what Reddit recommends (Agent Reach)

[Agent Reach](https://github.com/Panniantong/Agent-Reach) lets an agent search and read the public web. Install it
(needs [uv](https://docs.astral.sh/uv/)):

```
uv tool install https://github.com/Panniantong/Agent-Reach/releases/latest/download/agent-reach.zip
```

Then:

```
node tools/reddit_picks.mjs
```

It reads about 50 public San Francisco food threads, with no Reddit login, and counts the places they name. Places
named in two or more threads show up as picks on your map. They are leads, not checked deals.

## Get texts about deals near you (Instinct)

[Instinct](https://instinct.com) is an assistant you text.

1. Put this folder in a GitHub repo of your own. Private is fine.
2. In Instinct, connect GitHub and allow that repo.
3. Text Instinct:

   > Use my happy-hour-map repo. When I share my location around 4 pm on a weekday, run
   > `node tools/deals_now.mjs --near LAT,LNG` with where I am and text me what it prints. Skip it if nothing is on.

Try the command yourself first:

```
node tools/deals_now.mjs --near 37.788,-122.4075
```

If it cannot run commands, ask it to read `app/data/deals.json` instead.

## Keep the deals fresh

```
node tools/recheck.mjs
```

It re-reads every deal's source page and flags the ones that changed. Takes a few minutes. PDF menus need
Python 3 with `pypdf`; without it they show as unreadable.

## Change it

- All deals are in `app/data/deals.json`. After editing, run `node tools/validate.mjs app/data/deals.json`.
- To find deals with an AI agent, give it `docs/RESEARCH-BRIEF.md`.
- For another city, see `docs/OTHER-CITY.md`.
- To put it online, run `node tools/build.mjs` and upload `dist/happy-hour/`.
- To check everything works, run `node --test`.

## Credits

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Map drawn with
[Leaflet](https://leafletjs.com). Fonts: Bricolage Grotesque and Atkinson Hyperlegible Next. Deal details belong
to the venues.

## Licence

The code is MIT (see `LICENSE`). `app/data/places-osm.json` is OpenStreetMap data under the Open Database
License. Leaflet and the fonts keep their own licences in `app/vendor/`.
Deals come from venues' own menu pages. Reviews on Google Maps, Yelp and Beli are not used: see `docs/REVIEW-SOURCES.md`.
