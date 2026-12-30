# Toronto digital twin: step 1, 3D massing

Every building part in the City of Toronto's **3D Massing** open dataset, extruded in 3D on
**Esri Canada's Community Map of Canada** basemaps. You can tilt, rotate, filter by height and
click a building to see its attributes.

```
.github/workflows/twin-massing.yml   monthly check → rebuild when the City publishes a new release → GitHub Pages
scripts/massing/fetch_latest.py      finds the newest 3DMassingShapefile_YYYY on open.toronto.ca (CKAN) and downloads it
scripts/massing/dissolve.py          merges each building's pieces (same buildingid + height) into one shape
scripts/massing/normalize.py         works out building height, writes slim tiles input + attribute shards + meta.json
scripts/massing/join_addresses.py    joins City Address Points to each massing part (reuses build_address_index.fetch_api)
scripts/massing/building_groups.py   tells which parts are one building (the City's buildingid is not unique)
scripts/massing/join_evaluations.py  joins Apartment Building Evaluations (RentSafeTO) to buildings by address
scripts/massing/join_green_roofs.py  joins Building Permits – Green Roofs to buildings by address
scripts/massing/join_permits.py      joins Building Permits (active + cleared) to buildings by address point id
scripts/massing/building_groups.py   tells apart buildings that share a City buildingid
scripts/massing/chart_stats.py       counts City buildings in each colour band for the viewer's charts
scripts/massing/build.sh             unzip → ogr2ogr → normalize → address join → tippecanoe → twin/data/massing.pmtiles
twin/index.html, app.js              viewer (MapLibre GL 5.6 + PMTiles)
twin/osm.html                        the same map on an OpenStreetMap basemap (opens ./?basemap=osm)
twin/esri-style.js                   basemap catalogue: Esri Canada styles loaded into MapLibre, plus OpenStreetMap
twin/data/                           generated, not committed
```

## Turn it on (one time)

`cot-opendata` is private, and GitHub Free only serves Pages from public repos. So the workflow builds the map
here and pushes the finished site (viewer + data, nothing else) to a separate **public** repo.

1. **Create the public repo.** Go to github.com/new, name it `toronto-3d-twin`, set it to **Public**, and leave it
   empty (no README). If you use a different name, add a repository variable `TWIN_PAGES_REPO` = `owner/name` in
   cot-opendata (Settings → Secrets and variables → Actions → Variables).
2. **Create a token.** Go to github.com/settings/personal-access-tokens/new (fine-grained). Under Repository
   access, choose **Only select repositories → toronto-3d-twin**. Under Repository permissions, set
   **Contents → Read and write**. Choose an expiry; you'll renew it when it expires. Copy the token.
3. **Save it in cot-opendata.** Go to Settings → Secrets and variables → Actions → New repository secret.
   Name it `TWIN_PAGES_TOKEN` and paste the token.
4. **Run the workflow.** Go to Actions → Build 3D massing (digital twin) → Run workflow. The data build is cached,
   so this takes a few minutes. It creates the `gh-pages` branch in toronto-3d-twin.
5. **Turn on Pages in toronto-3d-twin.** Go to Settings → Pages → Build and deployment → Source:
   **Deploy from a branch** → `gh-pages` / `(root)` → Save. After a minute or two the maps are at:
   - `https://gganesan410.github.io/toronto-3d-twin/` (Esri Canada basemaps)
   - `https://gganesan410.github.io/toronto-3d-twin/osm.html` (OpenStreetMap)

Each run replaces the `gh-pages` branch with a single fresh commit, so the public repo doesn't keep old builds.

The run summary shows how height was worked out. The City has renamed its height fields between
releases, so `normalize.py` checks both the field names and their value ranges. If the summary
looks wrong (for example, the tallest building isn't about 300 m First Canadian Place or the
CN Tower), set `HEIGHT_FIELD`, or set `TOP_FIELD` and `GROUND_FIELD`, in the workflow `env:` and
run it again with **force**.

## Run it locally

Install GDAL and tippecanoe 2.17 or later (`brew install gdal tippecanoe`), then run:

```bash
bash scripts/massing/build.sh
npx http-server twin -p 8080 -c-1     # PMTiles needs HTTP range requests; python -m http.server doesn't support them
```

## How it's built

- **Geometry** goes into one PMTiles file (zoom 11–15, then overzoomed). Each feature carries
  only `id`, `h` (height in metres) and `g` (ground elevation), so the tiles stay small enough
  for phones.
- **Attributes** are kept separately in `data/attrs/NNNN.json`, sharded by `id % 1024`. A click
  loads one shard of about 100–300 KB. This is also where later layers of the twin will plug in:
  each new dataset (address points, permits, development applications, zoning, assessment)
  becomes more fields joined onto the same building id.
- `id` is assigned per release. The City's own id, if the release has one, is kept as
  `_source_id`. Before joining other datasets, we'll want a stable key, either the City's id
  or a spatial match to address points.

## How the 2026 release is structured

The City publishes 2026 massing as about 3.2 million flat pieces with `buildingid`, `bldgheight` (m),
`baseelev` (m above sea level), `source` and `tile`. Downtown towers from City Planning can be hundreds or
thousands of pieces. `dissolve.py` merges pieces that share a building id and height, giving about 464k shapes
(440k buildings; podiums and towers with different heights stay separate parts). The City's `buildingid` is kept
on every shape as `_source_id`. It is the stable key for joining more data to buildings.

## Addresses (step 2)

Each address point from **Address Points (Municipal) – Toronto One Address Repository** is matched to:

- **every massing part that contains it** (`in`). Overlapping podium and tower parts both get the address; or
- **the nearest part within 15 m**, if no part contains it (`near`, with the distance). This catches points placed
  at the front of a lot or on a façade. Change the distance with `MAX_DIST_M`.

Points that match nothing (vacant land, parks, points far from any massing) still go into the search index.

On the map:
- **Search** by address or place name ("100 Queen St W", "CN Tower"). The search jumps to the building and selects it.
- **Colour by → Address match** shows which parts got an address and which didn't.
- **Clicking a building** lists its addresses with the place name, ward, address class and how each one was matched.
- The panel shows the share of parts with an address and the share of address points matched. The run summary
  has the full counts.

Each address keeps its `ADDRESS_POINT_ID`. The City's building permits use the same id (`GEO_ID`), so
permits can be joined to buildings through it next. The build reruns monthly to pick up new address points.

## OpenStreetMap version

`osm.html` is the same map with OpenStreetMap's standard tiles as the only basemap. Everything else is the same:
the 3D massing with every City attribute, the joined addresses, search, filters, and click-to-highlight with the
side panel. OpenStreetMap is also listed as a basemap choice on the main page. OSM's
[tile usage policy](https://operations.osmfoundation.org/policies/tiles/) allows light use with the attribution shown
on the map. If the map gets heavy traffic, switch `OSM_BASEMAP` in `esri-style.js` to a commercial OSM tile provider.

## Green roofs (step 3)

Source: [Building Permits – Green Roofs](https://open.toronto.ca/dataset/building-permits-green-roofs/), updated weekly
by the City. Picked up by the monthly rebuild, or run the workflow by hand.

- **Join:** permit street address → City Address Point with the same address → the massing part(s) that point
  matched → every part of the same building. The City reuses about 2,000 `buildingid`s for unrelated buildings, so
  parts count as one building only if they share the id and sit within 20 m of each other (`building_groups.py`).
  If the exact address isn't found, it tries again without street type and direction, and flags those matches as loose. A loose match is refused if the type or direction
  disagrees (Markham Rd is never Markham St) or if it could mean two addresses. The run summary shows how many permits matched and
  includes a sample of the ones that didn't, with the reason.
- **Area per building:** the largest `GREEN_ROOF_AREA` among the latest revision of each permit. Revisions and
  re-issues usually describe the same roof, so areas aren't summed. All permits are listed in the building panel.
- **Colour buildings by → Green roof:** red = no green roof permit, then amber → yellow → green → dark green as
  the area grows. Colour breaks are the minimum, median, 90th and 99th percentile of building green roof areas.

## Building permits (step 4)

Source: [Active Permits](https://open.toronto.ca/dataset/building-permits-active-permits/) and
[Cleared Permits](https://open.toronto.ca/dataset/building-permits-cleared-permits/) (closed since 2017). The map build
downloads them itself: the daily refresh reads the same tables but keeps only ward counts. Picked up by the monthly
rebuild, or run the workflow by hand.

- **Join:** permit `GEO_ID` = City `ADDRESS_POINT_ID` → the massing part(s) that point matched → every part of the
  same building. The City reuses about 2,000 `buildingid`s for unrelated buildings, so parts count as one building only
  if they share the id and sit within 20 m of each other (`building_groups.py`). Without a usable id it tries the exact address, then the address without street type and direction,
  but only if that can mean just one address and the permit's own type and direction don't disagree. The run summary shows how many permits matched each way, why the rest
  didn't, and a sample of them.
- **Counting:** each permit number once, at its latest revision, across both tables.
- **Recent permits** colour mode: the newest issue date (application date if not issued yet) among the building's
  permits, skipping cancelled and refused ones. Buildings with only those
  stay grey, so the coloured buildings are slightly fewer than the buildings with permits. Completion dates are shown but not used, because the City closes old
  permits in bulk. The bands are fixed on the day of the build.
- **Storage:** `data/permits/NNNN.json`, one record per City building (so tower parts don't repeat it), listing the
  newest 40 permits. Tiles only gain `pa`, the latest activity as YYYYMM.
- **Privacy:** the published map is public, so `BUILDER_NAME` is never downloaded, and the free-text `DESCRIPTION`,
  which can name people, is left out unless the build runs with `PERMIT_DESCRIPTIONS=1`.
- **Test:** `python3 scripts/massing/test_join_permits.py` (offline, made-up permits).

To try a change without touching the public map, run the workflow on a branch, or with **publish** off. The built site
is kept for 5 days as the `twin-preview` download on that run.

## Buildings-per-colour charts

Under **Colour buildings by**, each mode (Height, Address match, Green roof, Recent permits, Plain) shows a bar chart of how many
City buildings fall in each colour band. The counts cover the whole city and are worked out at build time
(`chart_stats.py`). A building's height band is set by its tallest part.
- Hover or tab to a bar for the count, its share, and the number of massing parts.
- Select a bar to show only those buildings on the map. Select it again, or use **Show all**, to clear.
- If one band is more than 3x the next biggest (for example "No green roof"), its bar is cut short with a break
  mark, so the smaller bands stay readable. The printed counts are always exact.

## Apartment evaluations

Source: [Apartment Building Evaluation](https://open.toronto.ca/dataset/apartment-building-evaluation/) (RentSafeTO), refreshed
daily by the City. It covers registered rental buildings with 3 or more storeys and 10 or more units, not condos or houses.
Picked up by the monthly rebuild, or run the workflow by hand.

- **Join:** site address → City Address Point → the massing part(s) that point matched → every touching part with the same
  `buildingid`. An address range tries each number on its side of the street. An address that isn't in Address Points is
  placed by the evaluation's own coordinates. The run log lists every building that didn't match, and why.
- **Which score:** buildings are evaluated about every two years. The newest score colours the building and earlier ones are
  listed in the panel. If several evaluated addresses share one City building, the lowest score sets the colour and
  the panel lists each address.
- **Why touching:** `buildingid` is not unique in the 2026 massing. About 2,000 numbers cover two or more unrelated
  buildings, often kilometres apart, so this layer groups parts with `building_groups.py` (same id and touching).
  That's also why its chart counts about 2,200 more buildings than the other modes, which go by `buildingid` alone.
- **The change of scale:** the City replaced its evaluation tool in June 2023 (50 weighted categories, less a
  deduction for open orders). Scores from before that are shown as history only. Buildings with no evaluation since are left out.
- **Colour buildings by → Apartment score:** red under 70, yellow 70 to 84, green from 85, which are the City's ranges for
  its lobby signs ([staff report, March 2026](https://www.toronto.ca/legdocs/mmis/2026/ph/bgrd/backgroundfile-285682.pdf)).
  Green is split at 90 and 95 because most buildings are green. The City says it may change the ranges in 2027.
- **Panel:** score, year built, storeys and units, as the City publishes them (owners report the year built). If the 3D
  shape is too low for the storey count, the panel says so. That's usually a building newer than the 3D data.
- **Zero marks:** categories are scored 1 to 3, but a few evaluations have mostly 0s, which gives scores like 11. The panel
  says so, because the City doesn't explain what a 0 means.
- **Storage:** tiles gain `rs` (score), and attribute records gain `_evaluations`.
- **Test:** `python3 scripts/massing/test_join_evaluations.py` (offline, made-up buildings).

To try a change without touching the public map, run the workflow on a branch, or with **publish** off. Only `main` publishes.
The built site is kept for 5 days as the `twin-preview` download on that run.

## Caveats

- From the City: the massing is "for information and illustrative purposes"; verify it before any legal or official use.
- Esri basemaps are used with the "Powered by Esri" and Esri Canada attribution shown on the map.
