# Making it another city

San Francisco is written into six places. Change each, then replace the deals.

1. `app/app.js`: `START_POINTS` and `SF_CENTER` near the top.
2. `app/logic.js`: `TIME_ZONE`.
3. `tools/validate.mjs`: the box a pin must sit in, and the "address must include" check.
4. `tools/geocode.mjs`: `VIEWBOX` and the city name.
5. `tools/fetch_osm_places.mjs`: the city's Wikidata id in `QUERY`. Run it to rebuild the "every place" dots.
6. `app/index.html`: the title and heading.

## New deals

Give `docs/RESEARCH-BRIEF.md` to an AI agent with a neighborhood. Run what it returns through
`tools/import_research.mjs`, `tools/geocode.mjs` and `tools/validate.mjs`. Read the result before you trust it.

The rule: a discount is shown only when the venue publishes both prices, or states the discount itself.

## Bulk tips

- `node tools/import_instagram_saved.mjs saved_posts.json` reads the saved-posts file from Instagram's own
  "Download your information" export (choose JSON). Load the file it makes under Following.
- `node tools/reddit_picks.mjs` counts the places Reddit food threads name. Change `QUESTIONS` near the top to
  your city. It reads public threads through Agent Reach; `--api` uses a Reddit app of your own instead.

## Hosting

If many people will use it, read OpenStreetMap's tile usage policy and consider a paid tile provider.
