#!/usr/bin/env bash
# Every port docker-compose.yml publishes must be on 127.0.0.1.
#
# Docker's own firewall rules run before ufw, so "3000:3000" is open to every network the host is on.
# An override file cannot take a port away: Compose adds port lists together, so `ports: []` there
# changes nothing. The base file is the only place to get this right.
set -euo pipefail
FILE="${1:-docker-compose.yml}"
PORTS="$(awk '/^[[:space:]]*#/ {next}
  /^[[:space:]]+ports:/ {inside=1; next}
  inside && /^[[:space:]]+-/ {gsub(/^[[:space:]]+-[[:space:]]*|"|\047/, ""); print; next}
  {inside=0}' "$FILE")"
[[ -n "$PORTS" ]] || { echo "ERROR: found no published ports in $FILE; the check could not run"; exit 2; }
if OPEN="$(grep -vE '^127\.0\.0\.1:' <<<"$PORTS")"; then
    echo "ERROR: $FILE publishes ports on every network address:"; echo "$OPEN"
    echo "Write them as \"127.0.0.1:<port>:<port>\"."; exit 1
fi
echo "OK: all $(wc -l <<<"$PORTS" | tr -d ' ') published ports in $FILE are on 127.0.0.1"
