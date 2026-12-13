#!/usr/bin/env bash
#
# mvn-retry.sh — run a Maven command, retrying on transient repository failures.
#
# Why: five CI failures between 2026-11-29 and 2026-12-13 were "Could not transfer
# artifact ... from/to central" on cold plugin/parent-POM downloads. The
# setup-java Maven cache was restored in every one of them; the missing artifacts
# were ones the cache had never held (it is saved by whichever job finishes first,
# so a `mvn test` job's cache lacks the jar plugin a `mvn package` job needs).
# Maven's own resolver retries are exhausted inside a single stall, so the fix
# is a short, bounded re-invocation with a pause. A compile or test failure is
# NOT retried: only output that matches the transfer-failure pattern is.
#
# Usage: scripts/ci/mvn-retry.sh <mvn args...>
#   MVN_RETRY_ATTEMPTS (default 3), MVN_RETRY_PAUSE seconds (default 20)
set -uo pipefail
attempts="${MVN_RETRY_ATTEMPTS:-3}"
pause="${MVN_RETRY_PAUSE:-60}"   # doubles each attempt; Maven Central asks consumers not to retry harder (429 FAQ), so back off
pattern='Could not transfer artifact|Could not resolve dependencies|Non-resolvable parent POM|could not be resolved|Connection reset|Connection timed out|Read timed out|status code: 5[0-9][0-9]'
for ((i = 1; i <= attempts; i++)); do
    log="$(mktemp)"
    if mvn "$@" 2>&1 | tee "$log"; then
        rm -f "$log"; exit 0
    fi
    if (( i < attempts )) && grep -qE "$pattern" "$log"; then
        echo "::warning::mvn attempt $i/$attempts hit a repository transfer failure; retrying in ${pause}s"
        # Drop the resolver's cached-failure markers, or the retry reports the same artifact as (absent) without asking again.
        find ~/.m2/repository -name "*.lastUpdated" -delete 2>/dev/null || true
        rm -f "$log"; sleep "$pause"; pause=$((pause * 2)); continue
    fi
    rm -f "$log"
    echo "::error::mvn failed on attempt $i/$attempts (not a transfer failure, or attempts exhausted)"
    exit 1
done
