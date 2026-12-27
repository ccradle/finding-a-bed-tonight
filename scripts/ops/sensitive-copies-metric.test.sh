#!/usr/bin/env bash
# Self-test for sensitive-copies-metric.sh. Needs only bash and coreutils; run by the CI `ops-scripts` job.
set -euo pipefail
S="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/sensitive-copies-metric.sh"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; fails=0
chk() { if eval "$2"; then echo "  ok   $1"; else echo "  FAIL $1"; fails=$((fails+1)); fi; }
mkdir -p "$T/s/oci" "$T/d" "$T/m"
run() { FABT_SECRETS_DIR="$T/s" FABT_DUMPS_DIR="$T/d" FABT_METRICS_DIR="$T/m" bash "$S" > "$T/log" 2>&1; }
val() { awk -v k="$1" '$1==k{print $2}' "$T/m/sensitive-copies.prom"; }

echo "SECRET_VALUE_1" > "$T/s/.env.prod"; echo x > "$T/s/docker-compose.prod.yml"; echo x > "$T/s/x.yml.v0.44.1-lastgood"
run
chk "live files are not copies" '[[ $(val "fabt_sensitive_copies_count{kind=\"secret\"}") == 0 && $(val "fabt_sensitive_copies_count{kind=\"dump\"}") == 0 ]]'
chk "oldest is 0 when there is none" '[[ $(val "fabt_sensitive_copies_oldest_timestamp_seconds{kind=\"secret\"}") == 0 ]]'

BEFORE=$(date +%s)
cp "$T/s/.env.prod" "$T/s/.env.prod.pre-v9.9.9"; touch -d '2020-01-01' "$T/s/.env.prod.pre-v9.9.9"
cp "$T/s/.env.prod" "$T/s/.env.prod~"; cp "$T/s/.env.prod" "$T/s/oci/key with space.bak"
echo x > "$T/d/a.dump"; echo x > "$T/d/b.sql"; echo x > "$T/d/a.dump.sha256"
run
chk "hidden files, sub-folders and spaces are found (3 secrets)" '[[ $(val "fabt_sensitive_copies_count{kind=\"secret\"}") == 3 ]]'
chk "dumps counted, checksums not (2)" '[[ $(val "fabt_sensitive_copies_count{kind=\"dump\"}") == 2 ]]'
chk "a preserved modification date does not make a new copy old" '[[ $(val "fabt_sensitive_copies_oldest_timestamp_seconds{kind=\"secret\"}") -ge $((BEFORE-2)) ]]'
chk "no file name or content in the metric or the log" '! grep -qE "SECRET_VALUE|pre-v9|key with|a\.dump" "$T/m/sensitive-copies.prom" "$T/log"'
chk "only the finished file is left in the metrics folder" '[[ $(ls -A "$T/m") == sensitive-copies.prom ]]'

cp "$T/m/sensitive-copies.prom" "$T/keep"; mv "$T/s" "$T/gone"
set +e; run; rc=$?; set -e
chk "a missing folder fails and leaves the last result alone" '[[ $rc -ne 0 ]] && cmp -s "$T/keep" "$T/m/sensitive-copies.prom"'
[[ $fails -eq 0 ]] && echo "sensitive-copies-metric.test.sh: all checks passed" || { echo "$fails failed"; exit 1; }
