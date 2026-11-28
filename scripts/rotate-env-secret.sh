#!/usr/bin/env bash
# rotate-env-secret.sh — rotate (or restore) a plain env-file secret that has no external
# counterpart to update (e.g. FABT_JWT_SECRET: consumed only by the backend at startup).
#
# Sibling of rotate-db-role-password.sh (which additionally runs ALTER ROLE + network probes).
# Used by the rehearsal harness (Step 8.10) and prod runbooks (rotate-jwt-env-secret.md).
#
# NEVER-PRINT INVARIANT: no value is ever written to stdout/stderr/argv/history.
# Output is statuses, lengths and counts only.
#
# Rotate:  rotate-env-secret.sh --var FABT_JWT_SECRET --env-file ~/fabt-secrets/.env.prod [--length 64]
# Restore: rotate-env-secret.sh --var FABT_JWT_SECRET --env-file ... --restore-from <backup>
#
# It does NOT recreate any container; the caller does, with the correct compose chain, after
# clearing stale shell exports (compose gives shell env precedence over --env-file).
set -euo pipefail

VAR="" ENV_FILE="" RESTORE_FROM="" LENGTH=64
while [[ $# -gt 0 ]]; do
  case "$1" in
    --var) VAR="$2"; shift 2 ;;
    --env-file) ENV_FILE="$2"; shift 2 ;;
    --restore-from) RESTORE_FROM="$2"; shift 2 ;;
    --length) LENGTH="$2"; shift 2 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done
[[ "$VAR" =~ ^[A-Z][A-Z0-9_]+$ ]] || { echo "ERROR: --var must be an UPPER_CASE env name" >&2; exit 2; }
[[ -n "$ENV_FILE" && -f "$ENV_FILE" ]] || { echo "ERROR: --env-file missing or not found" >&2; exit 2; }
[[ "$LENGTH" =~ ^[0-9]+$ && "$LENGTH" -ge 32 ]] || { echo "ERROR: --length must be an integer >= 32" >&2; exit 2; }
command -v openssl >/dev/null || { echo "ERROR: openssl missing" >&2; exit 2; }

line_count="$(grep -cE "^[[:space:]]*${VAR}=" "$ENV_FILE" || true)"
[[ "$line_count" == "1" ]] || { echo "ERROR: expected exactly 1 '${VAR}=' line in $ENV_FILE, found $line_count" >&2; exit 2; }

read_value() {  # value of $VAR in file $1 — only ever captured into a variable
  sed -nE "s/^[[:space:]]*${VAR}=(.*)$/\1/p" "$1" | head -1 | tr -d '\r' | sed -E 's/^"(.*)"$/\1/; s/[[:space:]]+$//'
}
set_env_value() {  # $1 file, $2 value — byte-exact in-place edit (preserves indentation, CR/LF, missing final newline)
  local tmp line cr; tmp="$(mktemp)"
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" =~ ^[[:space:]]*${VAR}= ]]; then
      cr=""; [[ "$line" == *$'\r' ]] && cr=$'\r'
      line="${line%%=*}=$2${cr}"
    fi
    printf '%s\n' "$line"
  done < "$1" > "$tmp"
  if [[ -n "$(tail -c1 "$1")" ]]; then truncate -s -1 "$tmp"; fi
  cat "$tmp" > "$1"; rm -f "$tmp"
}
names_of() { sed -nE 's/^[[:space:]]*([A-Z][A-Z0-9_]*)=.*/\1/p' "$1"; }

ts="$(date -u +%Y%m%d-%H%M%SZ)"

if [[ -n "$RESTORE_FROM" ]]; then
  [[ -f "$RESTORE_FROM" ]] || { echo "ERROR: restore file not found: $RESTORE_FROM" >&2; exit 2; }
  OLD="$(read_value "$RESTORE_FROM")"; [[ -n "$OLD" ]] || { echo "ERROR: ${VAR} empty in $RESTORE_FROM" >&2; exit 2; }
  cp -p "$RESTORE_FROM" "$ENV_FILE"
  cmp -s "$RESTORE_FROM" "$ENV_FILE" && echo "[restore] var=$VAR env file restored byte-for-byte from $(basename "$RESTORE_FROM") (value_len=${#OLD})"
  unset OLD
  echo "[restore] DONE — clear stale shell exports, then recreate the consuming container(s)"
  exit 0
fi

BACKUP="${ENV_FILE}.pre-${VAR,,}-${ts}"
cp -p "$ENV_FILE" "$BACKUP"; chmod 600 "$BACKUP"
echo "[rotate] var=$VAR backup=$(basename "$BACKUP") (0600) — DESTROY within 72 h of smoke-clean (plan MC-C1)"
OLD="$(read_value "$ENV_FILE")"; [[ -n "$OLD" ]] || { echo "ERROR: ${VAR} empty in $ENV_FILE" >&2; rm -f "$BACKUP"; exit 2; }
echo "[rotate] current value len=${#OLD}"

# [A-Za-z0-9] only: tr -cd strips the CR the Windows OpenSSL build appends and avoids +/= quoting issues.
NEW="$(openssl rand -base64 $((LENGTH * 2)) | tr -cd 'A-Za-z0-9' | cut -c1-"$LENGTH")"
[[ ${#NEW} -eq "$LENGTH" && "$NEW" =~ ^[A-Za-z0-9]+$ ]] || { echo "ERROR: generated value failed length/charset check" >&2; rm -f "$BACKUP"; exit 1; }
[[ "$NEW" != "$OLD" ]] || { echo "ERROR: generated value equals current" >&2; rm -f "$BACKUP"; exit 1; }

set_env_value "$ENV_FILE" "$NEW"
changed="$(diff "$BACKUP" "$ENV_FILE" | grep -cE "^[<>]" || true)"
[[ "$changed" == "2" ]] || { echo "ERROR: expected exactly 2 changed diff lines, got $changed — restoring file" >&2; cp -p "$BACKUP" "$ENV_FILE"; exit 1; }
[[ "$(read_value "$ENV_FILE")" == "$NEW" ]] || { echo "ERROR: env file re-read mismatch — restoring" >&2; cp -p "$BACKUP" "$ENV_FILE"; exit 1; }
diff <(names_of "$BACKUP") <(names_of "$ENV_FILE") >/dev/null && echo "[rotate] env file updated: exactly 1 line changed; names unchanged: yes (new len=${#NEW}, charset [A-Za-z0-9])"
grep -nE "^[[:space:]]*[A-Z_]+= " "$ENV_FILE" >/dev/null && { echo "ERROR: trailing-space lint failed" >&2; exit 1; } || echo "[rotate] trailing-space lint ok"
unset OLD NEW
echo "[rotate] DONE var=$VAR — clear stale shell exports, recreate the consuming container(s), then verify"
echo "[rotate] rollback: $0 --var $VAR --env-file $ENV_FILE --restore-from $BACKUP"
