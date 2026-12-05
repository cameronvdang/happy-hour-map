# Can reviews on Google Maps, Yelp or Beli find deals?

Checked Dec 5, 2026, by reading each service's own documentation and terms. No account or key was made, so nothing
here was tried with a live key. Short answer: not for a list that is saved and shown on an OpenStreetMap map.

| Source | What it could give | Needs | Can it be saved and shown on this map? |
|---|---|---|---|
| Google Places API | Happy hour times for some places (`regularSecondaryOpeningHours`, type `HAPPY_HOUR`), never prices. At most 5 reviews a place. | A key and a billing account. 1,000 free calls a month for each kind of call. | No. Google's terms bar saving Places content and showing it on a non-Google map. |
| Gemini "Grounding with Google Maps" | Answers written from Google reviews. | A key. | Not confirmed. Treat as no. |
| Yelp Places API | A yes/no happy hour flag and 3 to 7 cut-off review excerpts, on the paid plans. | A paid key, from $229 a month (30-day trial). | No. Nothing may be kept past 24 hours, and its terms have a clause against OpenStreetMap use. |
| Beli | Rankings and notes. No deal field found. | The app, logged in. No public pages, API or export found. | No. Its terms bar crawling and copying. |
| Reading google.com/maps or yelp.com with a script | | | No. Both sites' terms and Yelp's robots.txt forbid it. |
| OpenStreetMap `happy_hours` tag | Times, no prices. 10 San Francisco places carry it. | Nothing. | Yes (Open Database License). |

So deals here still come from each venue's own website, and every place links to its Yelp page for you to read.
A Google key of your own can check times by hand (`docs/GOOGLE.md`), without saving what it returns.

Sources: developers.google.com/maps/documentation/places/web-service/reference/rest/v1/places,
cloud.google.com/maps-platform/terms, cloud.google.com/maps-platform/terms/maps-service-terms,
business.yelp.com/data/products/places-api, terms.yelp.com/developers/api_terms, yelp.com/robots.txt,
beliapp.com/terms-of-service, wiki.openstreetmap.org/wiki/Key:happy_hours.
