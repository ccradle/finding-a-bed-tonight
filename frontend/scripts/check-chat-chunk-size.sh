#!/usr/bin/env bash
# chat-command-interface task 6.11 — the chat sheet, grammar, lexicons and number
# table are lazy-loaded as one chunk behind the header trigger (design D13), so the
# first paint of the search page is unchanged. Vite names the chunk after the
# lazily imported module: dist/assets/ChatSheet-<hash>.js. Budget: 96 KB gzipped.
# The budget was 40 KB until 2026-12-20, when the question matcher (chat-natural-questions)
# was added, and 80 KB until 2026-12-25 (danger wordings, search near a place); the operator
# raised it both times, since the chunk loads only when chat is opened.
#
# Run after `npm run build` from frontend/. Exit 1 over budget or if the chunk is
# missing (a missing chunk means the sheet was pulled into the main bundle).
set -euo pipefail

BUDGET=${CHAT_CHUNK_BUDGET_BYTES:-98304}
DIST=${1:-dist}

mapfile -t CHUNKS < <(ls "$DIST"/assets/ChatSheet-*.js 2>/dev/null || true)
if [[ ${#CHUNKS[@]} -eq 0 ]]; then
  echo "FAIL: no $DIST/assets/ChatSheet-*.js chunk — the chat sheet is no longer lazy-loaded" >&2
  exit 1
fi

status=0
for f in "${CHUNKS[@]}"; do
  raw=$(wc -c < "$f")
  gz=$(gzip -9 -c "$f" | wc -c)
  printf '%s raw=%d gzip=%d budget=%d\n' "$(basename "$f")" "$raw" "$gz" "$BUDGET"
  if (( gz > BUDGET )); then
    echo "FAIL: $(basename "$f") is $gz bytes gzipped, over the $BUDGET byte budget (chat-natural-questions design, chunk budget)" >&2
    status=1
  fi
done

# The main entry must not contain the chat grammar: a template literal only the
# catalogue uses is the cheapest tripwire.
if grep -l "beds i am holding" "$DIST"/assets/index-*.js >/dev/null 2>&1; then
  echo "FAIL: chat catalogue text found in the main bundle — the lazy boundary leaked" >&2
  status=1
fi

exit $status
