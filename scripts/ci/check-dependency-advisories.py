#!/usr/bin/env python3
"""List published advisories for the libraries the backend ships, from osv.dev.

Usage: check-dependency-advisories.py <dependency-list.txt> [--fail-on HIGH]
Make the list with:
  mvn dependency:list -DincludeScope=runtime -DoutputFile=<dependency-list.txt>
Only library names and versions are sent. Exit 1: an advisory at or above the level. Exit 2: the
check itself could not run, so "nothing found" is never reported by mistake.
"""
import json
import re
import sys
import urllib.request

LEVELS = ["UNKNOWN", "LOW", "MODERATE", "HIGH", "CRITICAL"]
LINE = re.compile(r"\s+([\w.\-]+):([\w.\-]+):jar:(?:[\w.\-]+:)?([\w.\-]+):(?:compile|runtime)")


def call(url, body=None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(url, data, {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=40) as answer:
        return json.load(answer)


def main(path, fail_on):
    with open(path, encoding="utf-8", errors="replace") as f:
        libraries = sorted({(m[1] + ":" + m[2], m[3]) for m in map(LINE.match, f) if m})
    if len(libraries) < 50:
        raise ValueError(f"only {len(libraries)} libraries in {path}; expected the full runtime list")
    queries = [{"package": {"ecosystem": "Maven", "name": n}, "version": v} for n, v in libraries]
    results = call("https://api.osv.dev/v1/querybatch", {"queries": queries})["results"]
    if len(results) != len(libraries):
        raise ValueError("osv.dev answered for a different number of libraries")
    found, details = [], {}
    for (name, version), result in zip(libraries, results):
        for vuln in result.get("vulns", []):
            vid = vuln["id"]
            if vid not in details:
                details[vid] = call("https://api.osv.dev/v1/vulns/" + vid)
            level = str(details[vid].get("database_specific", {}).get("severity", "UNKNOWN")).upper()
            found.append((LEVELS.index(level) if level in LEVELS else 0, name, version, vid, details[vid].get("summary", "").strip()))
    for level, name, version, vid, summary in sorted(found, reverse=True):
        print(f"{LEVELS[level]:9} {name} {version} {vid} {summary[:100]}")
    # An advisory without a severity counts as high: it has not been judged yet.
    bad = [f for f in found if f[0] >= LEVELS.index(fail_on) or f[0] == 0]
    print(f"{len(libraries)} libraries, {len(found)} advisories, {len(bad)} at {fail_on} or above")
    return 1 if bad else 0


if __name__ == "__main__":
    try:
        args = sys.argv[1:]
        sys.exit(main(args[0], args[args.index("--fail-on") + 1] if "--fail-on" in args else "HIGH"))
    except Exception as error:  # noqa: BLE001 - any failure means the check did not run
        print(f"CHECK DID NOT RUN: {error!r}", file=sys.stderr)
        sys.exit(2)
