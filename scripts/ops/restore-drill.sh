#!/usr/bin/env bash
# scripts/ops/restore-drill.sh — restore-test the newest (or a named) off-VM backup (#244, design D6).
# Runs on the OPERATOR LAPTOP (Git Bash or Linux), never on the prod VM. Steps:
#   1. download  <name>.manifest.json + <name>.dump.age from the bucket (laptop OCI profile, read is enough)
#   2. verify    sha256_cipher, decrypt with the age identity, verify sha256_plain
#   3. restore   into a FRESH local Postgres (docker, throwaway volume) with pg_restore
#   4. assert    flyway_hwm == manifest; per-table row counts == manifest; tenant_dek rows at manifest.kek_generation > 0
#   5. (optional, --with-kek) start the backend image against the restored DB with the operator-supplied KEK
#               (prompted, never an argument) and prove one encrypted column decrypts (webhook test delivery /
#               TOTP path) — the same proof the KEK runbook uses
#   6. ledger    append a row to docs/operations/backup-restore-ledger.md
# Nothing secret is printed. The plaintext dump lives in a 0700 temp dir removed on exit.
#
# Usage: restore-drill.sh [--from latest|<object-name-without-suffix>] [--identity <age identity file>]
#                         [--rclone-remote <name>] [--bucket <b>] [--prefix prod/] [--with-kek] [--keep]
#                         [--ledger <path>] [--operator <initials>]
# Requires: rclone (configured with a remote that can READ the bucket), age >= 1.4, docker, jq, sha256sum.
set -euo pipefail
FROM=latest; IDENTITY="${FABT_AGE_IDENTITY:-$HOME/.fabt-oci-keys/fabt-db-backup-age-identity.txt}"
REMOTE="${FABT_BACKUP_REMOTE:-fabt-ro}"; BUCKET="${FABT_BACKUP_BUCKET:-fabt-db-backups}"; PREFIX="${FABT_BACKUP_PREFIX:-prod/}"
WITH_KEK=0; KEEP=0; LEDGER="docs/operations/backup-restore-ledger.md"; OPERATOR="${FABT_OPERATOR:-op}"
PG_IMAGE="${FABT_DRILL_PG_IMAGE:-postgres:16}"; BACKEND_IMAGE="${FABT_DRILL_BACKEND_IMAGE:-fabt-backend:latest}"
while [[ $# -gt 0 ]]; do case "$1" in
  --from) FROM="$2"; shift 2;; --identity) IDENTITY="$2"; shift 2;; --rclone-remote) REMOTE="$2"; shift 2;;
  --bucket) BUCKET="$2"; shift 2;; --prefix) PREFIX="$2"; shift 2;; --with-kek) WITH_KEK=1; shift;; --keep) KEEP=1; shift;;
  --ledger) LEDGER="$2"; shift 2;; --operator) OPERATOR="$2"; shift 2;; -h|--help) sed -n 2,18p "$0"; exit 0;;
  *) echo "unknown arg $1" >&2; exit 2;; esac; done
log() { echo "[restore-drill] $(date -u +%H:%M:%SZ) $*"; }
for b in rclone age docker jq sha256sum; do command -v $b >/dev/null || { echo "$b required" >&2; exit 2; }; done
[[ -r "$IDENTITY" ]] || { echo "age identity not readable: $IDENTITY" >&2; exit 2; }
START=$(date +%s); WORK=$(mktemp -d); chmod 700 "$WORK"; CONTAINER="fabt-restore-drill-$$"; BK=""
# Git Bash: rclone/age/jq are native Windows binaries and see MSYS /tmp paths differently from bash (the first
# laptop drill wrote m.json where jq could not find it). Hand every native tool the mixed-form path instead.
command -v cygpath >/dev/null 2>&1 && WORK=$(cygpath -m "$WORK")
RESULT="FAIL"; ASSERTS=""
cleanup() { [[ $KEEP -eq 1 ]] || { docker rm -f "$CONTAINER" >/dev/null 2>&1 || true; [[ -n "$BK" ]] && docker rm -f "$BK" >/dev/null 2>&1 || true; rm -rf "$WORK"; }; }
trap cleanup EXIT
a() { ASSERTS="$ASSERTS $1=$2"; [[ "$2" == ok ]] || { log "ASSERT FAIL: $1 ($3)"; exit 10; }; log "assert $1 ok"; }

# 1. locate + download
if [[ "$FROM" == latest ]]; then
  OBJ=$(rclone lsf "$REMOTE:$BUCKET/$PREFIX" --recursive --files-only | grep '\.manifest\.json$' | sort | tail -1)
  [[ -n "$OBJ" ]] || { echo "no manifests under $PREFIX" >&2; exit 3; }
  # lsf output is relative to the listed prefix: re-attach it, or copyto silently transfers nothing (first laptop drill).
  NAME=$(basename "$OBJ" .manifest.json); DIR="${PREFIX%/}/$(dirname "$OBJ")"; DIR="${DIR#/}"
else
  NAME=$(basename "$FROM" | sed -E 's/\.(manifest\.json|dump\.age)$//'); DIR=$(dirname "$FROM"); [[ "$DIR" == "." ]] && DIR="$PREFIX$(echo "$NAME" | sed -E 's/^fabt-([0-9]{4})([0-9]{2}).*/\1\/\2/')"
fi
log "object: $DIR/$NAME"
rclone copyto "$REMOTE:$BUCKET/$DIR/$NAME.manifest.json" "$WORK/m.json" && [[ -s "$WORK/m.json" ]] || { echo "manifest not found at $DIR/$NAME.manifest.json" >&2; exit 3; }
rclone copyto "$REMOTE:$BUCKET/$DIR/$NAME.dump.age" "$WORK/d.age" && [[ -s "$WORK/d.age" ]] || { echo "dump not found at $DIR/$NAME.dump.age" >&2; exit 3; }
M="$WORK/m.json"; jq -e .sha256_cipher "$M" >/dev/null || { echo "manifest unreadable" >&2; exit 3; }

# 2. verify + decrypt
[[ "$(sha256sum "$WORK/d.age" | cut -d' ' -f1)" == "$(jq -r .sha256_cipher "$M")" ]] && a cipher_sha256 ok || a cipher_sha256 FAIL "ciphertext checksum differs from manifest"
age -d -i "$IDENTITY" -o "$WORK/d.dump" "$WORK/d.age"
[[ "$(sha256sum "$WORK/d.dump" | cut -d' ' -f1)" == "$(jq -r .sha256_plain "$M")" ]] && a plain_sha256 ok || a plain_sha256 FAIL "plaintext checksum differs"

# 3. restore into a throwaway Postgres
docker run -d --name "$CONTAINER" -e POSTGRES_USER=fabt -e POSTGRES_PASSWORD=drill -e POSTGRES_DB=fabt "$PG_IMAGE" >/dev/null
for i in $(seq 1 30); do docker exec "$CONTAINER" pg_isready -q -U fabt -d fabt && break; sleep 2; done
docker exec "$CONTAINER" psql -q -U fabt -d fabt -c "CREATE ROLE fabt_app LOGIN PASSWORD 'drill';" >/dev/null 2>&1 || true
# stream over stdin: no docker cp and no in-container path arguments (Git Bash rewrites those)
# Prod dumps carry `CREATE EXTENSION pgaudit` (v0.44). A stock postgres image cannot restore that entry, so the
# TOC is filtered (-L) when the extension is not installed in the drill image; data assertions are unaffected.
# A real restore into the prod pgaudit image (restore-from-offsite-backup.md §3) needs no filtering.
docker exec -i "$CONTAINER" sh -c 'cat > /tmp/d.dump && pg_restore -l /tmp/d.dump > /tmp/toc && { ls /usr/share/postgresql/*/extension/pgaudit.control >/dev/null 2>&1 || grep -vE "EXTENSION (- )?pgaudit|COMMENT - EXTENSION pgaudit" /tmp/toc > /tmp/toc2 && mv /tmp/toc2 /tmp/toc; } && pg_restore -U fabt -d fabt --no-owner --no-privileges --exit-on-error -L /tmp/toc /tmp/d.dump; rc=$?; rm -f /tmp/d.dump /tmp/toc; exit $rc' < "$WORK/d.dump"
q() { docker exec "$CONTAINER" psql -U fabt -d fabt -tAq -c "$1" | tr -d '[:space:]'; }

# 4. assertions
HWM=$(q "select version from flyway_schema_history where success order by installed_rank desc limit 1")
[[ "$HWM" == "$(jq -r .flyway_hwm "$M")" ]] && a flyway_hwm ok || a flyway_hwm FAIL "restored $HWM vs manifest $(jq -r .flyway_hwm "$M")"
for t in $(jq -r '.row_counts | keys[]' "$M" | tr -d '\r'); do   # Windows jq emits CRLF
  exp=$(jq -r ".row_counts[\"$t\"]" "$M"); got=$(q "select count(*) from $t" 2>/dev/null || echo -1)
  [[ "$exp" == "$got" ]] && a "rows_$t" ok || a "rows_$t" FAIL "$got vs $exp"
done
GEN=$(jq -r .kek_generation "$M"); N=$(q "select count(*) from tenant_dek where kek_generation = $GEN")
[[ "${N:-0}" -gt 0 ]] && a tenant_dek_generation ok || a tenant_dek_generation FAIL "no tenant_dek rows at generation $GEN"

# 5. optional plaintext proof with the operator's KEK
PROOF="skipped"
if [[ $WITH_KEK -eq 1 ]]; then
  read -r -s -p "FABT_ENCRYPTION_KEY for generation $GEN (input hidden): " KEK; echo
  BK="fabt-restore-drill-backend-$$"
  docker run -d --name "$BK" --link "$CONTAINER:db" -e SPRING_PROFILES_ACTIVE=lite,prod -e FABT_DB_URL=jdbc:postgresql://db:5432/fabt \
    -e FABT_DB_APP_USER=fabt_app -e FABT_DB_APP_PASSWORD=drill -e FABT_DB_OWNER_USER=fabt -e FABT_DB_OWNER_PASSWORD=drill \
    -e FABT_ENCRYPTION_KEY="$KEK" -e FABT_ENCRYPTION_KEK_GENERATION="$GEN" -e FABT_JWT_SECRET="$(head -c 48 /dev/urandom | base64 | tr -d '\n')" \
    -e FABT_DRILL=1 "$BACKEND_IMAGE" >/dev/null; unset KEK
  for i in $(seq 1 60); do docker exec "$BK" curl -sf http://localhost:9091/actuator/health 2>/dev/null | grep UP >/dev/null && break; sleep 3; done
  # Proof: the backend's startup unwrap of every tenant_dek row fails closed if the KEK is wrong (IllegalState in the log).
  if docker logs "$BK" 2>&1 | grep -E "IllegalState|unwrap failed|AEADBadTag" >/dev/null; then a kek_plaintext_proof FAIL "unwrap errors in backend log — wrong generation?"; fi
  docker exec "$BK" curl -sf http://localhost:9091/actuator/prometheus | grep '^fabt_kek_rows_pending_rewrap.* 0' >/dev/null && a kek_plaintext_proof ok || a kek_plaintext_proof FAIL "pending-rewrap gauge not 0"
  PROOF="ok"
fi

# 6. ledger
RESULT="PASS"; DUR=$(( $(date +%s) - START ))
mkdir -p "$(dirname "$LEDGER")"; [[ -f "$LEDGER" ]] || printf '# Backup restore ledger\n\n| date (UTC) | object | duration | result | kek proof | asserts | operator |\n|---|---|---|---|---|---|---|\n' > "$LEDGER"
printf '| %s | %s | %ss | %s | %s | %s | %s |\n' "$(date -u +%F)" "$DIR/$NAME" "$DUR" "$RESULT" "$PROOF" "$(echo "$ASSERTS" | wc -w) ok" "$OPERATOR" >> "$LEDGER"
log "PASS $DIR/$NAME in ${DUR}s; ledger row appended to $LEDGER"
