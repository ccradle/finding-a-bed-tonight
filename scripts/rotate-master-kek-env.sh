#!/usr/bin/env bash
# rotate-master-kek-env.sh — open / close a master-KEK rotation window in an env file
# (master-kek-dual-key-accept, #200). Edits exactly three variables, byte-exact
# (indentation, CR/LF, missing final newline preserved), never prints a value.
#
#   open:    rotate-master-kek-env.sh --open  --env-file ~/fabt-secrets/.env.prod
#            FABT_ENCRYPTION_KEY_PREVIOUS := <current FABT_ENCRYPTION_KEY>
#            FABT_ENCRYPTION_KEY          := fresh 32-byte base64 key (openssl rand)
#            FABT_ENCRYPTION_KEK_GENERATION := <current generation, default 1> + 1
#   close:   rotate-master-kek-env.sh --close --env-file ... (PREVIOUS := empty)
#            Only after fabt_kek_rows_pending_rewrap == 0 — the backend refuses rows
#            one generation back once the previous key is gone.
#   restore: rotate-master-kek-env.sh --env-file ... --restore-from <backup>
#
# Variables missing from the file (prod .env.prod predates the contract) are
# appended on their own line with the file's dominant line ending.
# Companion: scripts/rotate-env-secret.sh (single-variable rotation).
set -euo pipefail
unset HISTFILE; set +o history 2>/dev/null || true

MODE=""; ENV_FILE=""; RESTORE_FROM=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --open) MODE="open"; shift ;;
    --close) MODE="close"; shift ;;
    --env-file) ENV_FILE="$2"; shift 2 ;;
    --restore-from) RESTORE_FROM="$2"; MODE="restore"; shift 2 ;;
    *) echo "ERROR: unknown arg $1" >&2; exit 2 ;;
  esac
done
[[ -n "$ENV_FILE" && -f "$ENV_FILE" ]] || { echo "ERROR: --env-file missing or not found" >&2; exit 2; }
[[ -n "$MODE" ]] || { echo "ERROR: one of --open, --close, --restore-from is required" >&2; exit 2; }
command -v openssl >/dev/null || { echo "ERROR: openssl missing" >&2; exit 2; }

V_KEY="FABT_ENCRYPTION_KEY"; V_PREV="FABT_ENCRYPTION_KEY_PREVIOUS"; V_GEN="FABT_ENCRYPTION_KEK_GENERATION"

# value of $1 in file $2 — only ever captured into a variable, never echoed
read_value() {
  sed -nE "s/^[[:space:]]*$1=(.*)$/\1/p" "$2" | head -1 | tr -d '\r' | sed -E 's/^"(.*)"$/\1/; s/[[:space:]]+$//'
}
count_lines() { grep -cE "^[[:space:]]*$1=" "$2" || true; }
# sets global EOL to the file's line ending. Pure tr/wc: MSYS grep does not match CR, and a
# $(...) substitution would strip the newline from a returned value.
detect_eol() { if [[ "$(tr -cd '\r' < "$1" | wc -c | tr -d ' ')" -gt 0 ]]; then EOL=$'\r\n'; else EOL=$'\n'; fi; }
# set $1 := $2 in file $3; byte-exact edit of the existing line, or append if absent
set_env_value() {
  local var="$1" value="$2" file="$3" tmp line cr found=0
  tmp="$(mktemp)"
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" =~ ^[[:space:]]*${var}= ]]; then
      cr=""; [[ "$line" == *$'\r' ]] && cr=$'\r'
      line="${line%%=*}=${value}${cr}"; found=1
    fi
    printf '%s\n' "$line"
  done < "$file" > "$tmp"
  if [[ -n "$(tail -c1 "$file")" ]]; then truncate -s -1 "$tmp"; fi
  if [[ $found -eq 0 ]]; then
    detect_eol "$file"
    # ensure the file ends with a line break before appending
    if [[ -n "$(tail -c1 "$tmp")" ]]; then printf '%s' "$EOL" >> "$tmp"; fi
    printf '%s=%s%s' "$var" "$value" "$EOL" >> "$tmp"
  fi
  cat "$tmp" > "$file"; rm -f "$tmp"
}
names_of() { sed -nE 's/^[[:space:]]*([A-Z][A-Z0-9_]*)=.*/\1/p' "$1" | sort; }
lint_trailing_space() { grep -nE "^[[:space:]]*[A-Z_]+= " "$1" >/dev/null && { echo "ERROR: trailing-space lint failed" >&2; return 1; } || return 0; }

ts="$(date -u +%Y%m%d-%H%M%SZ)"

if [[ "$MODE" == "restore" ]]; then
  [[ -f "$RESTORE_FROM" ]] || { echo "ERROR: restore file not found: $RESTORE_FROM" >&2; exit 2; }
  cp -p "$RESTORE_FROM" "$ENV_FILE"
  cmp -s "$RESTORE_FROM" "$ENV_FILE" && echo "[restore] env file restored byte-for-byte from $(basename "$RESTORE_FROM")"
  echo "[restore] DONE — clear stale shell exports, then recreate the backend. If tenant_dek rows were already re-wrapped under the newer generation, restore tenant_dek from the pre-rotation snapshot too (rotate-master-kek.md §7)."
  exit 0
fi

for v in "$V_KEY" "$V_PREV" "$V_GEN"; do
  n="$(count_lines "$v" "$ENV_FILE")"; [[ "$n" == "0" || "$n" == "1" ]] || { echo "ERROR: expected 0 or 1 '$v=' lines, found $n" >&2; exit 2; }
done
[[ "$(count_lines "$V_KEY" "$ENV_FILE")" == "1" ]] || { echo "ERROR: $V_KEY line missing in $ENV_FILE" >&2; exit 2; }

BACKUP="${ENV_FILE}.pre-master-kek-${ts}"
cp -p "$ENV_FILE" "$BACKUP"; chmod 600 "$BACKUP"
echo "[kek] backup=$(basename "$BACKUP") (0600) — DESTROY within 72 h of smoke-clean (plan MC-C1)"

CUR="$(read_value "$V_KEY" "$ENV_FILE")"; [[ -n "$CUR" ]] || { echo "ERROR: $V_KEY empty" >&2; rm -f "$BACKUP"; exit 2; }
PREV="$(read_value "$V_PREV" "$ENV_FILE")"
GEN="$(read_value "$V_GEN" "$ENV_FILE")"; GEN="${GEN:-1}"
[[ "$GEN" =~ ^[0-9]+$ && "$GEN" -ge 1 ]] || { echo "ERROR: $V_GEN is not an integer >= 1" >&2; rm -f "$BACKUP"; exit 2; }
echo "[kek] state: generation=$GEN previous_configured=$([[ -n "$PREV" ]] && echo yes || echo no) (values never printed)"

if [[ "$MODE" == "open" ]]; then
  [[ -z "$PREV" ]] || { echo "ERROR: a rotation window is already open ($V_PREV is set). Close it first (--close) once rows_pending_rewrap == 0." >&2; rm -f "$BACKUP"; exit 1; }
  NEW="$(openssl rand -base64 32 | tr -d '\r\n')"
  [[ ${#NEW} -eq 44 && "$(printf '%s' "$NEW" | base64 -d 2>/dev/null | wc -c | tr -d ' ')" == "32" ]] || { echo "ERROR: generated key failed the 32-byte check" >&2; rm -f "$BACKUP"; exit 1; }
  [[ "$NEW" != "$CUR" ]] || { echo "ERROR: generated key equals current" >&2; rm -f "$BACKUP"; exit 1; }
  NEWGEN=$((GEN + 1))
  set_env_value "$V_PREV" "$CUR" "$ENV_FILE"
  set_env_value "$V_KEY" "$NEW" "$ENV_FILE"
  set_env_value "$V_GEN" "$NEWGEN" "$ENV_FILE"
  [[ "$(read_value "$V_KEY" "$ENV_FILE")" == "$NEW" && "$(read_value "$V_PREV" "$ENV_FILE")" == "$CUR" && "$(read_value "$V_GEN" "$ENV_FILE")" == "$NEWGEN" ]] \
    || { echo "ERROR: env file re-read mismatch — restoring" >&2; cp -p "$BACKUP" "$ENV_FILE"; exit 1; }
  lint_trailing_space "$ENV_FILE" || { cp -p "$BACKUP" "$ENV_FILE"; exit 1; }
  added="$(comm -13 <(names_of "$BACKUP") <(names_of "$ENV_FILE") | tr '\n' ' ')"
  echo "[kek] WINDOW OPEN: generation $GEN -> $NEWGEN; previous key set; new key set (32 bytes). Names added: ${added:-none}"
  echo "[kek] next: assert 0 shell exports (env | grep -c '^FABT_'), recreate backend, wait for fabt_kek_rows_pending_rewrap == 0, then --close"
  echo "[kek] rollback: $0 --env-file $ENV_FILE --restore-from $BACKUP   (plus tenant_dek snapshot restore if rows were re-wrapped)"
  unset CUR NEW PREV
  exit 0
fi

if [[ "$MODE" == "close" ]]; then
  [[ -n "$PREV" ]] || { echo "ERROR: no rotation window is open ($V_PREV is empty/absent)" >&2; rm -f "$BACKUP"; exit 1; }
  set_env_value "$V_PREV" "" "$ENV_FILE"
  [[ -z "$(read_value "$V_PREV" "$ENV_FILE")" ]] || { echo "ERROR: $V_PREV still set after edit — restoring" >&2; cp -p "$BACKUP" "$ENV_FILE"; exit 1; }
  lint_trailing_space "$ENV_FILE" || { cp -p "$BACKUP" "$ENV_FILE"; exit 1; }
  echo "[kek] WINDOW CLOSED: previous key removed; generation stays $GEN. Recreate the backend; fabt_kek_previous_configured must read 0."
  echo "[kek] rollback (re-open with the same previous key): $0 --env-file $ENV_FILE --restore-from $BACKUP"
  unset CUR PREV
  exit 0
fi
