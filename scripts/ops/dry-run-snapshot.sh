#!/usr/bin/env bash
# dry-run-snapshot.sh — edge-identity-and-rate-limits dry-run evidence.
# Installed on the VM as ~/fabt-ops/dry-run-snapshot.sh and run by cron at 23:50 UTC:
#   50 23 * * * /home/ubuntu/fabt-ops/dry-run-snapshot.sh
# Appends the day's limiter counts from the fabt-frontend container log to
# ~/fabt-ops/dry-run/<date>.txt. Client addresses in the would-reject sample are masked.
# Exit criterion for enforcement (design D8): >=3 business days + 2 smoke runs with
# rejected_dry_bearer=0; anonymous would-rejects on 401/404 scanner paths are expected.
set -u
D=~/fabt-ops/dry-run; mkdir -p "$D"; F="$D/$(date -u +%F).txt"
{
  echo "=== snapshot $(date -u +%FT%TZ) (last 24h)"
  L="$(docker logs fabt-frontend --since 24h 2>/dev/null | grep " lr=")"
  echo "requests=$(echo "$L" | grep -c .) passed=$(echo "$L" | grep -c "lr=PASSED") delayed_dry=$(echo "$L" | grep -c "lr=DELAYED_DRY_RUN") rejected_dry=$(echo "$L" | grep -c "lr=REJECTED_DRY_RUN") rejected_dry_bearer=$(echo "$L" | grep "lr=REJECTED_DRY_RUN" | grep -c "bearer=1") REJECTED_REAL=$(echo "$L" | grep -c "lr=REJECTED$")"
  echo "zones (error log, cumulative):"; docker logs fabt-frontend 2>&1 | grep -oE "by zone \"[a-z_]+\"" | sort | uniq -c
  echo "would-reject lines (last 24h, addresses masked, max 20):"
  echo "$L" | grep "lr=REJECTED_DRY_RUN" | sed -E "s/^[0-9a-f.:]+/<client>/" | cut -c1-200 | head -20
} >> "$F"
