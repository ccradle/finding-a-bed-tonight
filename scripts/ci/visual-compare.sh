#!/usr/bin/env bash
# Compare the main screens and the chat panel with their approved pictures (#308), in the Playwright image, so
# the fonts are the same on every machine. The app must already answer on http://localhost:8081.
#   scripts/ci/visual-compare.sh                       compare
#   scripts/ci/visual-compare.sh --update-snapshots    after a look change that has been approved
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
VERSION=$(node -p "require('$( [ "$(uname -s)" = Linux ] && echo "$ROOT" || cygpath -m "$ROOT" )/e2e/playwright/node_modules/@playwright/test/package.json').version")
RUN='npx playwright test --project=nginx visual-main chat-visual "$@"'
if [ "$(uname -s)" = Linux ]; then
  NET=(--network host); MOUNT=$ROOT
else
  # Docker Desktop: localhost inside the container is not this machine, so pass the two ports on.
  NET=(--add-host host.docker.internal:host-gateway); MOUNT=$(cygpath -m "$ROOT")
  RUN='node -e "for (const p of [8080, 8081]) require(\"net\").createServer((a) => { const b = require(\"net\").connect(p, \"host.docker.internal\"); a.pipe(b).pipe(a); a.on(\"error\", () => b.destroy()); b.on(\"error\", () => a.destroy()); }).listen(p)" & '"$RUN"
fi
export MSYS_NO_PATHCONV=1
exec docker run --rm --init --ipc=host "${NET[@]}" -v "$MOUNT:/work" -w /work/e2e/playwright \
  -e CI -e VISUAL=1 -e NGINX=1 -e BASE_URL=http://localhost:8081 \
  -e PLAYWRIGHT_HTML_OUTPUT_DIR=playwright-report/visual \
  "mcr.microsoft.com/playwright:v${VERSION}-noble" bash -c "$RUN" visual "$@"
