# Map data for the search page

The search page can show its results on a map. The map is drawn from one file that the
deployment serves from its own address; the browser asks no other host for anything.
A deployment without the file has no "Map" button, and everything else works the same.

## What the site needs

Two files under `/tiles/` on the site's own origin:

| Path | What it is |
|---|---|
| `/tiles/current.json` | Says which file is in use: `{"file": "/tiles/<build>/<name>.pmtiles", "maxZoom": 13, "build": "<build>"}` |
| `/tiles/<build>/<name>.pmtiles` | The map, one [PMTiles](https://docs.protomaps.com/pmtiles/) archive of vector tiles |

`file` must be a path under `/tiles/` ending in `.pmtiles`; the app refuses anything else,
including a full URL. `maxZoom` is the highest zoom the file holds (1 to 15).

The web server must answer byte-range requests for the `.pmtiles` file (status 206) and
must answer a missing `/tiles/` file with 404, not with the app's page. The frontend
image's nginx does both for a directory mounted at `/usr/share/nginx/tiles`; a web server
in front of it can serve `/tiles/` itself instead.

## Making the file

The file is an extract of the Protomaps basemap (OpenStreetMap data) for the area served.
With the `pmtiles` command line tool:

```bash
pmtiles extract https://build.protomaps.com/<build>.pmtiles nc.pmtiles \
    --bbox=-84.33,33.84,-75.40,36.59 --maxzoom=13
sha256sum nc.pmtiles      # keep this beside the file, and compare after every copy
```

Measured for North Carolina on the 2026-12-31 build: zoom 12 is 74 MB, zoom 13 is 173 MB,
zoom 14 is 379 MB. Zoom 13 still shows street names when viewed one or two levels closer.

## Replacing it

Put the new file in a new `<build>` directory, check its checksum, then replace
`current.json`. The old file can be removed once no browser is still reading it.
Refreshing once a year is enough for a map whose purpose is to show where shelters are.

## What is never on the map

A domestic violence shelter is never drawn, and nothing on the map shows that one is
missing: the server sends the browser no position for one. Shelters without stored
coordinates are not drawn either; a CoC admin can add coordinates in the shelter's form.

## Credit

The map shows "© OpenStreetMap contributors", which the data's licence (ODbL) requires.
The test file in `e2e/fixtures/tiles/` is a small extract of the Raleigh area under the
same licence; it is used for local development and automated tests only.
