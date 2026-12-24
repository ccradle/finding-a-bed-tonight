#!/usr/bin/env bash
# scripts/ops/db-backup.sh — nightly encrypted off-VM database backup (#244).
#
# What it does, in order (any failure → non-zero exit, metrics say failed, OnFailure= pings ntfy):
#   1. pg_dump -Fc of $FABT_PG_DB via `docker exec` into the compose postgres container
#   2. age-encrypt to $AGE_RECIPIENT (public key only; the identity never exists on this host)
#   3. manifest JSON: created_at, flyway_hwm, kek_generation, image tags, sizes, sha256s, row counts
#   4. rclone copyto dump, THEN manifest (a manifest's presence == a complete pair)
#   5. textfile metrics for node_exporter (fabt_backup_*)
# Plaintext lives only in a 0700 temp dir that is removed on exit. Nothing secret is printed:
# no key material, no OCIDs, no passwords. Object names are date-stamped (design D4).
#
# Flags:
#   --prefix <p>     object prefix (default $FABT_BACKUP_PREFIX, e.g. prod/ or rehearsal/)
#   --dry-upload     do everything except the rclone upload (rehearsal without credentials)
#   --metrics-dir <d>
#   --compose-dir <d>  --pg-service <s>  --pg-db <db>  --pg-owner <role>
# Env (from /etc/fabt/backup.env): AGE_RECIPIENT, RCLONE_CONFIG, FABT_BACKUP_REMOTE, FABT_BACKUP_BUCKET,
#   FABT_BACKUP_PREFIX, FABT_COMPOSE_DIR, FABT_PG_SERVICE, FABT_PG_DB, FABT_PG_OWNER, FABT_METRICS_DIR,
#   FABT_BACKEND_METRICS_URL (default http://localhost:9091/actuator/prometheus; source of kek_generation).
# OpenSpec: db-backup-offsite-restore-drill (design D1–D5).
set -euo pipefail

PREFIX="${FABT_BACKUP_PREFIX:-prod/}"
DRY_UPLOAD=0
METRICS_DIR="${FABT_METRICS_DIR:-/var/lib/fabt/metrics}"
COMPOSE_DIR="${FABT_COMPOSE_DIR:-/home/ubuntu/finding-a-bed-tonight}"
PG_SERVICE="${FABT_PG_SERVICE:-postgres}"
PG_DB="${FABT_PG_DB:-fabt}"
PG_OWNER="${FABT_PG_OWNER:-fabt}"
REMOTE="${FABT_BACKUP_REMOTE:-fabt}"
BUCKET="${FABT_BACKUP_BUCKET:-fabt-db-backups}"
PG_CONTAINER="${FABT_PG_CONTAINER:-}"      # override for tests/rehearsal; otherwise resolved via compose
while [[ $# -gt 0 ]]; do
  case "$1" in
    --prefix) PREFIX="$2"; shift 2 ;;
    --dry-upload) DRY_UPLOAD=1; shift ;;
    --metrics-dir) METRICS_DIR="$2"; shift 2 ;;
    --compose-dir) COMPOSE_DIR="$2"; shift 2 ;;
    --pg-service) PG_SERVICE="$2"; shift 2 ;;
    --pg-db) PG_DB="$2"; shift 2 ;;
    --pg-owner) PG_OWNER="$2"; shift 2 ;;
    --pg-container) PG_CONTAINER="$2"; shift 2 ;;
    -h|--help) sed -n 2,22p "$0"; exit 0 ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done
[[ "$PREFIX" == */ ]] || PREFIX="$PREFIX/"

log() { echo "[db-backup] $(date -u +%H:%M:%SZ) $*"; }
START_TS=$(date +%s)
METRICS_TMP=""; WORK=""
write_metrics() {  # $1 success(0/1) $2 size_bytes $3 kek_gen $4 duration_s $5 success_ts(or empty = keep previous)
  mkdir -p "$METRICS_DIR"
  local prev_ts=""
  [[ -f "$METRICS_DIR/backup.prom" ]] && prev_ts=$(awk '/^fabt_backup_last_success_timestamp_seconds /{print $2}' "$METRICS_DIR/backup.prom")
  local ts="${5:-$prev_ts}"
  METRICS_TMP=$(mktemp "$METRICS_DIR/.backup.prom.XXXXXX")
  {
    echo "# HELP fabt_backup_last_run_success 1 if the most recent nightly backup run succeeded end to end, else 0."
    echo "# TYPE fabt_backup_last_run_success gauge"
    echo "fabt_backup_last_run_success $1"
    echo "# HELP fabt_backup_last_success_timestamp_seconds Unix time of the last successful backup (dump + manifest uploaded)."
    echo "# TYPE fabt_backup_last_success_timestamp_seconds gauge"
    [[ -n "$ts" ]] && echo "fabt_backup_last_success_timestamp_seconds $ts"
    echo "# HELP fabt_backup_last_size_bytes Ciphertext size of the last successful dump."
    echo "# TYPE fabt_backup_last_size_bytes gauge"
    echo "fabt_backup_last_size_bytes ${2:-0}"
    echo "# HELP fabt_backup_kek_generation Master-KEK generation recorded in the last successful manifest."
    echo "# TYPE fabt_backup_kek_generation gauge"
    echo "fabt_backup_kek_generation ${3:-0}"
    echo "# HELP fabt_backup_last_run_duration_seconds Wall time of the last backup run."
    echo "# TYPE fabt_backup_last_run_duration_seconds gauge"
    echo "fabt_backup_last_run_duration_seconds ${4:-0}"
  } > "$METRICS_TMP"
  chmod 644 "$METRICS_TMP"; mv -f "$METRICS_TMP" "$METRICS_DIR/backup.prom"; METRICS_TMP=""
}
SUCCESS=0
on_exit() {
  local rc=$?
  [[ -n "$WORK" && -d "$WORK" ]] && rm -rf "$WORK"
  [[ -n "$METRICS_TMP" ]] && rm -f "$METRICS_TMP"
  if [[ $rc -ne 0 && $SUCCESS -eq 0 ]]; then
    log "FAILED (exit $rc) at step: ${STEP:-init}"
    write_metrics 0 "" "${KEK_GEN:-0}" "$(( $(date +%s) - START_TS ))" "" 2>/dev/null || true
  fi
  exit "$rc"
}
trap on_exit EXIT

STEP=preflight
: "${AGE_RECIPIENT:?AGE_RECIPIENT not set (public age recipient)}"
command -v age >/dev/null || { echo "age not installed" >&2; exit 3; }
if [[ "$AGE_RECIPIENT" == age1pq1* ]]; then  # post-quantum hybrid recipient needs age >= 1.4.0
  age --version 2>/dev/null | grep -qE '^v?(1\.([4-9]|[1-9][0-9])|[2-9])' || { echo "age >= 1.4.0 required for an age1pq1 recipient" >&2; exit 3; }
fi
if [[ $DRY_UPLOAD -eq 0 ]]; then
  command -v rclone >/dev/null || { echo "rclone not installed" >&2; exit 3; }
  : "${RCLONE_CONFIG:?RCLONE_CONFIG not set}"; [[ -r "$RCLONE_CONFIG" ]] || { echo "rclone config not readable" >&2; exit 3; }
fi
if [[ -z "$PG_CONTAINER" ]]; then
  PG_CONTAINER=$(cd "$COMPOSE_DIR" && docker compose ps -q "$PG_SERVICE" 2>/dev/null | head -1)
  [[ -n "$PG_CONTAINER" ]] || { echo "postgres container for service '$PG_SERVICE' not found in $COMPOSE_DIR" >&2; exit 3; }
fi
docker exec "$PG_CONTAINER" pg_isready -q -U "$PG_OWNER" -d "$PG_DB" || { echo "postgres not ready" >&2; exit 3; }

psql1() { docker exec "$PG_CONTAINER" psql -U "$PG_OWNER" -d "$PG_DB" -tAq -c "$1" | tr -d '[:space:]'; }

STEP=dump
WORK=$(mktemp -d /tmp/fabt-backup.XXXXXX); chmod 700 "$WORK"
TS=$(date -u +%Y%m%dT%H%M%SZ)
NAME="fabt-$TS"
# One snapshot for the dump and for every figure the manifest states about it. A session holds a
# REPEATABLE READ transaction open and exports its snapshot; pg_dump reads through that snapshot and the
# row counts are taken in the same transaction. Counted after the dump in separate statements (as before
# 2026-12-24), a row written in between made the manifest disagree with a dump that was sound, and the
# restore drill then reported a table as different (rehearsal v0.72.0 run 4: bed_availability 47 vs 46).
coproc SNAP { docker exec -i "$PG_CONTAINER" psql -U "$PG_OWNER" -d "$PG_DB" -qAtX -v ON_ERROR_STOP=1; }
exec 7>&"${SNAP[1]}" 8<&"${SNAP[0]}"
SNAP_OUT=""
snap_q() {   # one statement returning exactly one row; the answer is left in SNAP_OUT
  printf '%s;\n' "$1" >&7
  IFS= read -r -t 120 SNAP_OUT <&8 || { echo "snapshot session did not answer (step $STEP)" >&2; exit 4; }
  SNAP_OUT=$(printf '%s' "$SNAP_OUT" | tr -d '[:space:]')
}
printf 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n' >&7
snap_q "select pg_export_snapshot()"; SNAPSHOT_ID="$SNAP_OUT"
[[ "$SNAPSHOT_ID" =~ ^[0-9A-Fa-f-]+$ ]] || { echo "no snapshot id from postgres" >&2; exit 4; }
docker exec "$PG_CONTAINER" pg_dump -U "$PG_OWNER" -d "$PG_DB" -Fc --snapshot="$SNAPSHOT_ID" > "$WORK/$NAME.dump"
snap_q "select (select version from flyway_schema_history where success order by installed_rank desc limit 1)"; FLYWAY_HWM="$SNAP_OUT"
snap_q "select coalesce((select max(kek_generation) from tenant_dek),0)"; DEK_MAX_GEN="$SNAP_OUT"
ROWS=""
for t in tenant app_user shelter bed_availability reservation referral_token audit_events tenant_dek; do
  # -1 for a table that does not exist; the count runs only when it does, so the transaction is never aborted
  snap_q "select case when to_regclass('public.$t') is null then -1 else (xpath('/row/c/text()', query_to_xml('select count(*) as c from public.$t', false, true, '')))[1]::text::bigint end"
  ROWS+="\"$t\":$SNAP_OUT,"
done
ROWS="${ROWS%,}"
printf 'COMMIT;\n\\q\n' >&7 || true
exec 7>&- 8<&-
wait "${SNAP_PID:-}" 2>/dev/null || true
PLAIN_SIZE=$(stat -c %s "$WORK/$NAME.dump"); [[ "$PLAIN_SIZE" -gt 1024 ]] || { echo "dump suspiciously small ($PLAIN_SIZE B)" >&2; exit 4; }
SHA_PLAIN=$(sha256sum "$WORK/$NAME.dump" | awk '{print $1}')

STEP=encrypt
age -r "$AGE_RECIPIENT" -o "$WORK/$NAME.dump.age" "$WORK/$NAME.dump"
rm -f "$WORK/$NAME.dump"
CIPHER_SIZE=$(stat -c %s "$WORK/$NAME.dump.age")
SHA_CIPHER=$(sha256sum "$WORK/$NAME.dump.age" | awk '{print $1}')

STEP=manifest
# FLYWAY_HWM, DEK_MAX_GEN and ROWS were read in the dump's own snapshot (step dump).
# KEK generation: the RUNNING backend's configured generation (actuator gauge) is authoritative — it is what a
# restore must reproduce in .env.prod. tenant_dek max is recorded alongside and used as the fallback when the
# backend is not reachable (e.g. self-test without a backend).
KEK_GEN=$( { curl -sf --max-time 5 "${FABT_BACKEND_METRICS_URL:-http://localhost:9091/actuator/prometheus}" 2>/dev/null || true; } | awk '$1 ~ /^fabt_kek_generation(\{|$)/ {printf "%d", $2; exit}')   # series may carry labels: name{...} value
[[ -n "$KEK_GEN" ]] || KEK_GEN="$DEK_MAX_GEN"
PG_VERSION=$(psql1 "show server_version")
image_id() { local id; id=$(docker inspect --format '{{.Image}}' "$1" 2>/dev/null) || { echo unknown; return 0; }; echo "${id:7:12}"; }
IMG_BACKEND=$(image_id fabt-backend)
IMG_FRONTEND=$(image_id fabt-frontend)
cat > "$WORK/$NAME.manifest.json" <<JSON
{
  "schema": 1,
  "created_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "host": "$(hostname)",
  "db": "$PG_DB",
  "pg_version": "$PG_VERSION",
  "flyway_hwm": "$FLYWAY_HWM",
  "kek_generation": $KEK_GEN,
  "tenant_dek_max_generation": $DEK_MAX_GEN,
  "image_tags": {"backend": "$IMG_BACKEND", "frontend": "$IMG_FRONTEND"},
  "dump_object": "$PREFIX$(date -u +%Y/%m)/$NAME.dump.age",
  "size_bytes_plain": $PLAIN_SIZE,
  "size_bytes_cipher": $CIPHER_SIZE,
  "sha256_plain": "$SHA_PLAIN",
  "sha256_cipher": "$SHA_CIPHER",
  "row_counts": {$ROWS},
  "encryption": "age-v1 recipient (type $(echo "$AGE_RECIPIENT" | cut -c1-6)), identity held off-host"
}
JSON

STEP=upload
DEST="$REMOTE:$BUCKET/$PREFIX$(date -u +%Y/%m)"
if [[ $DRY_UPLOAD -eq 1 ]]; then
  log "dry-upload: would copy $NAME.dump.age ($CIPHER_SIZE B) + manifest to $DEST"
  KEEP_DIR="${FABT_BACKUP_DRY_KEEP_DIR:-}"
  if [[ -n "$KEEP_DIR" ]]; then mkdir -p "$KEEP_DIR"; cp "$WORK/$NAME.dump.age" "$WORK/$NAME.manifest.json" "$KEEP_DIR/"; fi
else
  rclone --config "$RCLONE_CONFIG" copyto --retries 3 --low-level-retries 5 "$WORK/$NAME.dump.age" "$DEST/$NAME.dump.age"
  rclone --config "$RCLONE_CONFIG" copyto --retries 3 "$WORK/$NAME.manifest.json" "$DEST/$NAME.manifest.json"
  # Verify the pair is listed (size match on the ciphertext).
  REMOTE_SIZE=$(rclone --config "$RCLONE_CONFIG" size --json "$DEST/$NAME.dump.age" 2>/dev/null | sed -nE 's/.*"bytes":([0-9]+).*/\1/p')
  [[ "$REMOTE_SIZE" == "$CIPHER_SIZE" ]] || { echo "remote size mismatch ($REMOTE_SIZE vs $CIPHER_SIZE)" >&2; exit 5; }
fi

STEP=metrics
NOW=$(date +%s)
write_metrics 1 "$CIPHER_SIZE" "$KEK_GEN" "$(( NOW - START_TS ))" "$NOW"
SUCCESS=1
log "OK $NAME flyway=$FLYWAY_HWM kek_gen=$KEK_GEN cipher=${CIPHER_SIZE}B dest=${DEST#*:} dry_upload=$DRY_UPLOAD"
