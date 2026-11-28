#!/usr/bin/env bash
# rotate-db-role-password.sh — rotate (or restore) a Postgres role password for FABT.
#
# Used by BOTH the rehearsal harness (Step 8.8) and the prod runbook
# docs/operations/runbooks/rotate-db-passwords.md. Replaces the ad-hoc
# ~/fabt-secrets/rotate-db-password.sh (which targeted a container name that
# does not exist on prod, rotated one role only, and expected the operator to
# have already typed the value into the env file).
#
# NEVER-PRINT INVARIANT: this script never writes a password to stdout, stderr,
# the process argument list, or shell history. Values travel via: openssl ->
# shell variable -> psql stdin / a 0600 temp env-file for the client container
# -> sed in-place edit. Output is statuses, lengths and counts only.
#
# Rotate:   rotate-db-role-password.sh --role fabt_app --env-file ~/fabt-secrets/.env.prod \
#              --container finding-a-bed-tonight-postgres-1 --network finding-a-bed-tonight_default
# Restore:  rotate-db-role-password.sh --role fabt_app --env-file ... --container ... --network ... \
#              --restore-from ~/fabt-secrets/.env.prod.pre-db-fabt_app-<ts>
#
# It does NOT recreate the backend. The caller does that with the correct
# compose chain (prod: 4 overrides + --profile alerting; rehearsal: harness).
set -euo pipefail

ROLE="" ENV_FILE="" CONTAINER="" NETWORK="" RESTORE_FROM="" PG_HOST="postgres" DB="fabt" ADMIN_ROLE="fabt" CLIENT_IMAGE="postgres:16-alpine"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --role) ROLE="$2"; shift 2 ;;
    --env-file) ENV_FILE="$2"; shift 2 ;;
    --container) CONTAINER="$2"; shift 2 ;;
    --network) NETWORK="$2"; shift 2 ;;
    --restore-from) RESTORE_FROM="$2"; shift 2 ;;
    --pg-host) PG_HOST="$2"; shift 2 ;;
    --db) DB="$2"; shift 2 ;;
    --client-image) CLIENT_IMAGE="$2"; shift 2 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done

case "$ROLE" in
  fabt_app) VAR="FABT_DB_APP_PASSWORD" ;;
  fabt)     VAR="FABT_DB_OWNER_PASSWORD" ;;
  *) echo "ERROR: --role must be fabt_app or fabt (got '${ROLE:-}')" >&2; exit 2 ;;
esac
[[ -n "$ENV_FILE" && -n "$CONTAINER" && -n "$NETWORK" ]] || { echo "ERROR: --env-file, --container, --network are required" >&2; exit 2; }
[[ -f "$ENV_FILE" ]] || { echo "ERROR: env file not found: $ENV_FILE" >&2; exit 2; }
command -v openssl >/dev/null || { echo "ERROR: openssl missing" >&2; exit 2; }
docker ps --format '{{.Names}}' | grep -qx "$CONTAINER" || { echo "ERROR: container not running: $CONTAINER" >&2; exit 2; }
docker network inspect "$NETWORK" >/dev/null 2>&1 || { echo "ERROR: network not found: $NETWORK" >&2; exit 2; }

# The env file may carry leading whitespace on lines (prod .env.prod does — compose
# tolerates it; naive ^VAR= scans do not). Match with optional leading whitespace.
line_count="$(grep -cE "^[[:space:]]*${VAR}=" "$ENV_FILE" || true)"
[[ "$line_count" == "1" ]] || { echo "ERROR: expected exactly 1 '${VAR}=' line in $ENV_FILE, found $line_count" >&2; exit 2; }

read_value() {  # $1 file -> prints value of $VAR (ONLY ever captured into a variable, never echoed by callers)
  # tr -d '\r' guards against CRLF env files (Windows-edited); trailing whitespace stripped.
  sed -nE "s/^[[:space:]]*${VAR}=(.*)$/\1/p" "$1" | head -1 | tr -d '\r' | sed -E 's/^"(.*)"$/\1/; s/[[:space:]]+$//'
}

alter_role() {  # $1 password — via psql stdin, local trust auth inside the container; never on argv
  printf "ALTER ROLE %s WITH PASSWORD '%s';\n" "$ROLE" "$1" \
    | docker exec -i "$CONTAINER" psql -U "$ADMIN_ROLE" -d "$DB" -v ON_ERROR_STOP=1 -q >/dev/null
}

# Network-path auth probe: the SAME path the backend uses (service DNS over the
# compose network, scram-sha-256 per pg_hba), not local trust. Password reaches
# the throwaway client only via a 0600 temp env-file (not argv, not host env).
probe() {  # $1 password ; returns 0 if auth succeeds, 1 if rejected, 2 on other error
  local tmp; tmp="$(mktemp)"; chmod 600 "$tmp"
  printf 'PGPASSWORD=%s\n' "$1" > "$tmp"
  local out rc
  out="$(docker run --rm --network "$NETWORK" --env-file "$tmp" "$CLIENT_IMAGE" \
          psql -h "$PG_HOST" -U "$ROLE" -d "$DB" -tAc 'SELECT 1' 2>&1)" && rc=0 || rc=$?
  rm -f "$tmp"
  if [[ $rc -eq 0 && "$out" == "1" ]]; then return 0; fi
  if grep -qiE 'password authentication failed' <<<"$out"; then return 1; fi
  echo "probe: unexpected client result (rc=$rc): $(sed -E 's/PGPASSWORD=[^ ]*/PGPASSWORD=<redacted>/g' <<<"$out" | head -2)" >&2
  return 2
}

set_env_value() {  # $1 file, $2 value — in-place; preserves leading whitespace AND each line's own CR/LF ending
  # Why not `sed -i` or awk: on Git Bash both read CRLF files in text mode and silently rewrite every
  # line's ending (rehearsal drill run #2: "expected 2 changed diff lines, got 146"; MSYS gawk strips the
  # CR before the script can see it). A pure-bash `read -r` loop is byte-exact on every platform.
  # $2 is [A-Za-z0-9] only (asserted by the caller), so no quoting/escaping concerns.
  local tmp line cr; tmp="$(mktemp)"
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" =~ ^[[:space:]]*${VAR}= ]]; then
      cr=""; [[ "$line" == *$'\r' ]] && cr=$'\r'
      line="${line%%=*}=$2${cr}"
    fi
    printf '%s\n' "$line"
  done < "$1" > "$tmp"
  # Preserve a missing final newline too, so the only diff is the one value.
  if [[ -n "$(tail -c1 "$1")" ]]; then truncate -s -1 "$tmp"; fi
  cat "$tmp" > "$1"
  rm -f "$tmp"
}

ts="$(date -u +%Y%m%d-%H%M%SZ)"

if [[ -n "$RESTORE_FROM" ]]; then
  # ── RESTORE (rollback) ─────────────────────────────────────────────────────
  [[ -f "$RESTORE_FROM" ]] || { echo "ERROR: restore file not found: $RESTORE_FROM" >&2; exit 2; }
  OLD="$(read_value "$RESTORE_FROM")"
  [[ -n "$OLD" ]] || { echo "ERROR: ${VAR} empty in $RESTORE_FROM" >&2; exit 2; }
  echo "[restore] role=$ROLE var=$VAR from=$(basename "$RESTORE_FROM") value_len=${#OLD}"
  alter_role "$OLD";                       echo "[restore] ALTER ROLE applied"
  probe "$OLD" && echo "[restore] network-path auth with restored password: OK" || { echo "ERROR: restored password rejected over network path" >&2; exit 1; }
  cp -p "$RESTORE_FROM" "$ENV_FILE";        echo "[restore] env file restored byte-for-byte from backup"
  cmp -s "$RESTORE_FROM" "$ENV_FILE" && echo "[restore] cmp: identical"
  unset OLD
  echo "[restore] DONE — recreate the backend with the correct compose chain now"
  exit 0
fi

# ── ROTATE ───────────────────────────────────────────────────────────────────
BACKUP="${ENV_FILE}.pre-db-${ROLE}-${ts}"
cp -p "$ENV_FILE" "$BACKUP"; chmod 600 "$BACKUP"
echo "[rotate] role=$ROLE var=$VAR backup=$(basename "$BACKUP") (0600) — DESTROY within 72 h of smoke-clean (plan MC-C1)"

OLD="$(read_value "$ENV_FILE")"
[[ -n "$OLD" ]] || { echo "ERROR: ${VAR} empty in $ENV_FILE" >&2; exit 2; }

# 1. Pre-check: the CURRENT value must authenticate over the network path, or the
#    env file and the DB already disagree and rotation would mask that.
probe "$OLD" && echo "[rotate] pre-check: current password authenticates over network path (len=${#OLD})" \
  || { echo "ERROR: current ${VAR} does NOT authenticate as $ROLE — env file and DB disagree; fix before rotating" >&2; rm -f "$BACKUP"; exit 1; }

# 2. Generate: 43 chars from [A-Za-z0-9] only (~256 bits). `tr -cd` keeps ONLY that class, which also
#    strips the CR that the Windows OpenSSL build appends (openssl emits "=\r\n" on Git Bash — rehearsal
#    drill run #1 stored a password with a trailing \r and the network probe then rejected it).
#    No '+', '/', '=' either: safe in env files, URLs and SQL literals without quoting concerns.
NEW="$(openssl rand -base64 64 | tr -cd 'A-Za-z0-9' | cut -c1-43)"
[[ ${#NEW} -eq 43 ]] || { echo "ERROR: generated value has unexpected length ${#NEW}" >&2; exit 1; }
[[ "$NEW" =~ ^[A-Za-z0-9]{43}$ ]] || { echo "ERROR: generated value failed charset check" >&2; exit 1; }
[[ "$NEW" != "$OLD" ]] || { echo "ERROR: generated value equals current (astronomically unlikely); aborting" >&2; exit 1; }

# 3. ALTER ROLE first (DB now expects NEW). Existing pooled sessions keep working until reconnect.
alter_role "$NEW";                         echo "[rotate] ALTER ROLE $ROLE applied (new len=${#NEW}, charset [A-Za-z0-9])"

# 4. Prove it over the backend's path: old rejected, new accepted.
if probe "$OLD"; then echo "ERROR: OLD password still authenticates after ALTER ROLE" >&2; exit 1; else echo "[rotate] network-path: old password REJECTED"; fi
probe "$NEW" && echo "[rotate] network-path: new password ACCEPTED" || { echo "ERROR: new password rejected over network path — rolling DB back"; alter_role "$OLD"; exit 1; }

# 5. Write the env file (in place; indentation preserved) and verify by counts only.
set_env_value "$ENV_FILE" "$NEW"
changed="$(diff "$BACKUP" "$ENV_FILE" | grep -cE "^[<>]" || true)"
[[ "$changed" == "2" ]] || { echo "ERROR: expected exactly 2 changed diff lines, got $changed — restoring file"; cp -p "$BACKUP" "$ENV_FILE"; alter_role "$OLD"; exit 1; }
[[ "$(read_value "$ENV_FILE")" == "$NEW" ]] || { echo "ERROR: env file re-read mismatch"; cp -p "$BACKUP" "$ENV_FILE"; alter_role "$OLD"; exit 1; }
echo "[rotate] env file updated: exactly 1 line changed; names unchanged: $(diff <(sed -nE 's/^[[:space:]]*([A-Z_]+)=.*/\1/p' "$BACKUP") <(sed -nE 's/^[[:space:]]*([A-Z_]+)=.*/\1/p' "$ENV_FILE") >/dev/null && echo yes || echo NO)"
grep -nE "^[[:space:]]*[A-Z_]+= " "$ENV_FILE" >/dev/null && { echo "ERROR: trailing-space lint failed"; exit 1; } || echo "[rotate] trailing-space lint ok"

unset OLD NEW
echo "[rotate] DONE role=$ROLE — now recreate the backend (and frontend) with the correct compose chain, then verify /actuator/health + Flyway"
echo "[rotate] rollback: $0 --role $ROLE --env-file $ENV_FILE --container $CONTAINER --network $NETWORK --restore-from $BACKUP"
