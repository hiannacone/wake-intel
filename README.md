# Wake County Property Intelligence: Acquisition Screening Tool

A map for screening Wake County, NC parcels for acquisition: distress signals (tax foreclosure,
delinquency, inherited/estate owners, absentee and out-of-state proxies), zoning and future land use,
radius amenity scans, a shortlist, Excel exports and purchase-interest letters.

The deliverable is one self-contained page, `dist/index.html`. It also works when opened from disk.
Parcel, zoning and land-use data are fetched live from public county services.

Signals are screening aids built from public records. Verify them before acting.

## Layout

```
src/            index.html template, styles.css, js/ modules (concatenated in filename order), vendor/ Leaflet 1.9.4
data/           JSON datasets embedded into the page, plus meta.json (per-dataset source and dates)
scripts/        refresh_data.py (rebuilds data/ from public sources), refresh/ (one module per source),
                build.py (inlines everything into dist/index.html)
reports/        zoning_unmapped.json: live zoning codes that zoning_key.json has no meaning for yet
tests/          pytest: build output, branding check, Playwright smoke test
```

## Build and test

```
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m playwright install chromium
.venv/bin/python scripts/build.py
.venv/bin/python -m pytest
```

## Refreshing the data

```
.venv/bin/python scripts/refresh_data.py            # all sources
.venv/bin/python scripts/refresh_data.py --dry-run  # fetch and validate only
.venv/bin/python scripts/build.py
```

| Dataset | Source |
|---|---|
| Delinquency | Wake County delinquent real estate file (newest of the last 14 days): `TOTAL_DUE` summed per `REID`, distinct `TAX_YEAR` |
| Foreclosure | Wake County tax foreclosure page; Tax ID checked against the parcel layer's `SITE_ADDRESS`. Redeemed/sold entries are kept as history |
| Schools | WCPSS location layer (current sites), Wake County charter and college layers |
| Restaurants | Wake County restaurant inspections layer (all permit types) |
| Grocery | Wake County meat-market/grocery permits plus OpenStreetMap supermarkets (Overpass), de-duplicated |
| Hospitals | CMS Hospital General Information, Wake County; new hospitals geocoded with the Census geocoder |
| Future land use (signal parcels) | For every parcel in `signals.json`, its centroid is tested against the adopted plans in `data/flu_services.json` (the same list, fields and precedence the page uses) and stored as `u` (designation, `""` = no plan) and `p` (plan index). About 12% of delinquent REIDs (condo units, retired parcels) have no parcel polygon and are left unscored |
| Zoning key | Not changed automatically; codes on the live service with no meaning are listed in `reports/zoning_unmapped.json` |

Each source is validated against the previous data (row counts, overlap, amount drift). If a source fails or
does not validate, its previous data is kept, a warning is written to `data/meta.json` and shown in the page's
Data Sources panel, and the run still succeeds.

## Acquisition Score

Every loaded parcel gets a score, shown in the Results list, the navigator, the detail panel (with a
breakdown), as a map coloring (Color by: Score) and in all three Excel exports (filterable columns).
Defaults, editable in the Score settings drawer and saved per browser in localStorage:

| Part | Default | Rule |
|---|---|---|
| Distress | 40 | strongest of foreclosure 40, delinquent 2+ years 30, delinquent 20, inherited 15; plus vacancy proxy 5 and out-of-state 5; capped |
| Development upside | 30 | adopted plan supports multifamily, mixed-use or commercial (`upside` in `flu_services.json`) and the parcel is vacant or underbuilt (building under 20% of assessed value): 30; plan fit only: 15; open space, floodplain or parks (`constrained`): 0 and a "constrained" flag |
| Size fit | 15 | multifamily 5–40 ac, or vacant land 2+ ac after the Vacant land preset; tapers outside the range |
| Motivation | 15 | years since the deed: 25+ full, 16+ two-thirds, 10+ one-third |

The plan designation comes from `signals.json` when precomputed, from the live lookup when a parcel is
opened, or from the Future land use map layer. Parcels with none of these show `?` until one is available.
Knightdale's `PT_CAT` codes are decoded from the place types in its comprehensive plan; `RD` (Retail) and
`THC` (Regional Mixed-Use Center) are matched by elimination and labelled as inferred.

## Reliability and phones

Every live call (parcels, zoning, future land use, OpenStreetMap) has a timeout (15–40 s) and up to two
retries on timeouts, network errors and server errors; a superseded request is cancelled, never retried.
When a service stays down, a banner on the map names it and offers Retry, and the rest of the page keeps
working (signals, scores and county amenity data are embedded). OpenStreetMap falls back to a mirror.

Below 760 px wide the sidebar becomes a drawer (☰ button, with the result count) and the property panel a
bottom sheet: tap the grip to expand it, drag it down to close, and step through results with ◀ ▶ in its header.

`tests/test_branding.py` fails if the page names an organization not on `tests/brand_allowlist.txt`,
or anything on `tests/brand_denylist.txt`.
