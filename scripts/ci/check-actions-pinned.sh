#!/usr/bin/env bash
# Fails when a workflow uses a GitHub build step by tag or branch. A tag can be moved to other code by
# whoever controls that repository; a full commit id cannot. Write: owner/name@<40 hex digits> # vX.Y.Z
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
DIR="${1:-.github/workflows}"
BAD=$(grep -nE '^[[:space:]]*(- )?uses:' "$DIR"/*.yml | grep -vE 'uses: *(\./|[^@ ]+@[0-9a-f]{40} # v[0-9]+\.[0-9]+\.[0-9]+[[:space:]]*$)' || true)
if [[ -n "$BAD" ]]; then echo "::error::Pin these build steps to a commit id, with the version as a comment:"; echo "$BAD"; exit 1; fi
echo "ok: $(cat "$DIR"/*.yml | grep -cE '^[[:space:]]*(- )?uses:') build steps pinned to a commit"
