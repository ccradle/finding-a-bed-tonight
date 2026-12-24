#!/usr/bin/env python3
"""Build the place table a deployment bundles for "near <place>" searches.

Reads three US Census Bureau Gazetteer files (public domain, a work of the US
government) and writes one tab-separated file: kind, name, latitude, longitude.

  kind  ZIP (ZIP Code Tabulation Area), PLACE (city, town, village, CDP) or COUNTY
  point the Census "internal point" of the area, which is coarse on purpose

Refresh once a year when the new Gazetteer is published:

  python -I scripts/build-places-data.py --state NC --fips 37 --zip-prefixes 27,28 \
      --year 2026 --download-dir <an empty directory> \
      --out backend/src/main/resources/places/NC.tsv

The downloaded files are data. They are parsed as text and never executed.
"""
import argparse
import hashlib
import io
import pathlib
import re
import sys
import urllib.request
import zipfile

BASE = "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/{year}_Gazetteer/"
SUFFIX = re.compile(r" (city|town|village|CDP|borough|municipality|city \(balance\)|consolidated government.*)$")


def fetch(url: str, to: pathlib.Path) -> bytes:
    if not to.exists():
        req = urllib.request.Request(url, headers={"User-Agent": "curl"})
        with urllib.request.urlopen(req, timeout=120) as r:
            to.write_bytes(r.read())
    data = to.read_bytes()
    print(f"{to.name}  sha256 {hashlib.sha256(data).hexdigest()}  {len(data)} bytes", file=sys.stderr)
    return data


def rows(text: str):
    lines = text.splitlines()
    sep = "|" if "|" in lines[0] else "\t"  # tab-separated until 2024, pipe-separated since
    head = [h.strip() for h in lines[0].split(sep)]
    for line in lines[1:]:
        cells = [c.strip() for c in line.split(sep)]
        if len(cells) >= len(head):
            yield dict(zip(head, cells))


def point(row) -> tuple[str, str]:
    lat, lng = float(row["INTPTLAT"]), float(row["INTPTLONG"])
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        raise ValueError(f"point off the globe: {row}")
    return f"{lat:.4f}", f"{lng:.4f}"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--state", required=True)
    ap.add_argument("--fips", required=True)
    ap.add_argument("--zip-prefixes", required=True, help="comma-separated two- or three-digit prefixes")
    ap.add_argument("--year", required=True)
    ap.add_argument("--download-dir", required=True, type=pathlib.Path)
    ap.add_argument("--out", required=True, type=pathlib.Path)
    a = ap.parse_args()

    base = BASE.format(year=a.year)
    a.download_dir.mkdir(parents=True, exist_ok=True)
    out: list[tuple[str, str, str, str]] = []

    zcta_zip = fetch(base + f"{a.year}_Gaz_zcta_national.zip", a.download_dir / "zcta.zip")
    with zipfile.ZipFile(io.BytesIO(zcta_zip)) as z:
        (member,) = [n for n in z.namelist() if n.endswith(".txt")]
        zcta = z.read(member).decode("utf-8", "replace")
    prefixes = tuple(p.strip() for p in a.zip_prefixes.split(","))
    for r in rows(zcta):
        if re.fullmatch(r"\d{5}", r["GEOID"]) and r["GEOID"].startswith(prefixes):
            out.append(("ZIP", r["GEOID"], *point(r)))

    places = fetch(base + f"{a.year}_gaz_place_{a.fips}.txt", a.download_dir / "place.txt").decode("utf-8", "replace")
    for r in rows(places):
        name = SUFFIX.sub("", r["NAME"])
        out.append(("PLACE", f"{name}, {a.state}", *point(r)))

    counties = fetch(base + f"{a.year}_gaz_counties_{a.fips}.txt", a.download_dir / "county.txt").decode("utf-8", "replace")
    for r in rows(counties):
        out.append(("COUNTY", f"{r['NAME']}, {a.state}", *point(r)))

    for kind, name, _, _ in out:
        if "\t" in name or "\n" in name or not name:
            raise ValueError(f"bad name in {kind}: {name!r}")
    out.sort(key=lambda t: (t[0], t[1]))
    header = (f"# Source: US Census Bureau Gazetteer Files, {a.year} (public domain). "
              f"Built by scripts/build-places-data.py for {a.state}.\n")
    a.out.write_text(header + "".join("\t".join(t) + "\n" for t in out), encoding="utf-8", newline="\n")
    counts = {k: sum(1 for t in out if t[0] == k) for k in ("ZIP", "PLACE", "COUNTY")}
    print(f"wrote {a.out}: {counts}", file=sys.stderr)


if __name__ == "__main__":
    main()
