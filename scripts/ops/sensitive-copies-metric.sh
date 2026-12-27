#!/usr/bin/env bash
# scripts/ops/sensitive-copies-metric.sh — how many leftover copies of secrets and database dumps the
# server holds, and how old the oldest is (#214, secret-rotation plan §7 item 19).
# Written for the node-exporter textfile collector; run hourly by fabt-sensitive-copies.timer.
# It looks at file NAMES and dates only: no file is opened, and no name is written to the metric or the log.
#
#   kind="secret"  copies in the secrets folder: *.pre-*  *.bak*  *.old  *.orig  *.save  *.swp  *~
#   kind="dump"    database dumps in the backups folder: *.dump  *.sql  *.dump.gpg  pgdata*.tar.gz
#
# Age counts from when the copy was created on this disk, not from its modification date: `cp -p` keeps the
# original's date and would make a new copy look old, and an edited copy would look new.
set -euo pipefail
SECRETS_DIR="${FABT_SECRETS_DIR:-/home/ubuntu/fabt-secrets}"
DUMPS_DIR="${FABT_DUMPS_DIR:-/home/ubuntu/fabt-backups}"
METRICS_DIR="${FABT_METRICS_DIR:-/var/lib/fabt/metrics}"

# A folder that is missing or unreadable must not look like "no copies": fail, keep the old file, and let
# FabtSensitiveCopiesNotChecked report it.
for d in "$SECRETS_DIR" "$DUMPS_DIR" "$METRICS_DIR"; do
  [[ -d "$d" && -r "$d" && -x "$d" ]] || { echo "cannot read a folder this check needs" >&2; exit 3; }
done

scan() {  # $1 folder, then find name tests; prints "<count> <oldest creation time, 0 if none>"
  local dir="$1" n=0 oldest=0 f born; shift
  while IFS= read -r -d '' f; do
    born=$(stat -c %W "$f"); [[ "$born" =~ ^[1-9][0-9]*$ ]] || born=$(stat -c %Z "$f")
    n=$((n+1)); if [[ $oldest -eq 0 || $born -lt $oldest ]]; then oldest=$born; fi
  done < <(find "$dir" -type f \( "$@" \) -print0)
  echo "$n $oldest"
}
SECRET=$(scan "$SECRETS_DIR" -name '*.pre-*' -o -name '*.bak*' -o -name '*.old' -o -name '*.orig' -o -name '*.save' -o -name '*.swp' -o -name '*~')
DUMP=$(scan "$DUMPS_DIR" -name '*.dump' -o -name '*.sql' -o -name '*.dump.gpg' -o -name 'pgdata*.tar.gz')

TMP=$(mktemp "$METRICS_DIR/.sensitive-copies.XXXXXX"); trap 'rm -f "$TMP"' EXIT
{
  echo "# HELP fabt_sensitive_copies_count Leftover copies of secrets or database dumps on the server."
  echo "# TYPE fabt_sensitive_copies_count gauge"
  echo "fabt_sensitive_copies_count{kind=\"secret\"} ${SECRET% *}"
  echo "fabt_sensitive_copies_count{kind=\"dump\"} ${DUMP% *}"
  echo "# HELP fabt_sensitive_copies_oldest_timestamp_seconds Unix time the oldest copy was created; 0 if there is none."
  echo "# TYPE fabt_sensitive_copies_oldest_timestamp_seconds gauge"
  echo "fabt_sensitive_copies_oldest_timestamp_seconds{kind=\"secret\"} ${SECRET#* }"
  echo "fabt_sensitive_copies_oldest_timestamp_seconds{kind=\"dump\"} ${DUMP#* }"
  echo "# HELP fabt_sensitive_copies_checked_timestamp_seconds Unix time of the last completed check."
  echo "# TYPE fabt_sensitive_copies_checked_timestamp_seconds gauge"
  echo "fabt_sensitive_copies_checked_timestamp_seconds $(date +%s)"
} > "$TMP"
chmod 644 "$TMP"; mv -f "$TMP" "$METRICS_DIR/sensitive-copies.prom"; trap - EXIT
echo "secret copies: ${SECRET% *}, database dumps: ${DUMP% *}"
