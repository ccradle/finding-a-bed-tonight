# Test map data

`test/raleigh.pmtiles` is a small map of the Raleigh, North Carolina area (zoom 0 to 10),
cut from the Protomaps basemap build of 2026-12-31 with:

```
pmtiles extract <North Carolina file> raleigh.pmtiles --bbox=-78.75,35.70,-78.52,35.90 --maxzoom=10
```

It exists so the map can be opened and tested locally and in CI. `docker-compose.dev-nginx.yml`
and the end-to-end workflow mount this directory at `/tiles/`. It is not used in production,
where a deployment supplies its own file and `current.json`.

Map data © OpenStreetMap contributors, available under the Open Database License
(https://www.openstreetmap.org/copyright). Basemap tiles by Protomaps (https://protomaps.com).
