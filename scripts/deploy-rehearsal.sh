#!/usr/bin/env bash
# deploy-rehearsal.sh — Operator-laptop prod-mirror rehearsal gate.
#
# Mirrors the EXACT prod deploy flow against a local docker-compose stack using
# stub credentials. Run this BEFORE tagging any release. A green run is required
# within 72h of a tag (see deploy/release-gate-pins.txt).
#
# Usage:
#   make rehearse-deploy           # Standard invocation
#   bash scripts/deploy-rehearsal.sh    # Direct invocation
#
# Optional env vars:
#   REHEARSAL_SKIP_BUILD=1         Skip mvn + docker build if JAR is fresh
#   REHEARSAL_REAL_EMAIL=1         DANGER: send to real Gmail (requires
#                                  REHEARSAL_SMTP_PASSWORD to be a real app pwd)
#
# Prerequisites (most already present from regular dev work):
#   docker, docker compose v5+, mvn, node + npx playwright, jq, envsubst, python3
#
# What this catches (~80% of the v0.49 issue class):
#   v0.49 #1  Trailing-space env var (KEY= value bash parsing trap)
#   v0.49 #2  Container UID vs host file perm mismatch (alertmanager 65534/0600)
#   v0.49 #3  Template-engine-incompatible functions (Sprig in alertmanager tmpl)
#   v0.49 #4  Missing service recreate (frontend not recreated with backend)
#   v0.49 #6  Bind-mount inode pitfall (prometheus.yml edit → --force-recreate)
#   v0.49 #8  Wrong actuator URL (public :8080 vs management :9091)
#
# What this does NOT catch:
#   v0.49 #5  VM-side git checkout working-tree drift (stateful-VM-only)
#   v0.49 #7  Cloudflare 429s on /api/v1/version (CDN-side rate limit)
#   v0.49 #9  Real Gmail SMTP deliverability or ntfy.sh push reliability
#   v0.49 #10 SSH tunnel / bastion auth issues

set -euo pipefail
# Never `docker logs ... | grep -q`: grep -q stops at the first match, the writer fails on the closed pipe, and
# pipefail turns a match into a miss (EDGE_VALVE_LOG failed that way on 2026-12-23). Use `grep ... >/dev/null`.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
ARTIFACT_DIR="/tmp/deploy-rehearsal-${TIMESTAMP}"
LOG="$ARTIFACT_DIR/rehearsal.log"
COMPOSE_PROJECT="fabt-rehearsal"
ENV_FILE="$REPO_ROOT/.env.rehearsal"
NTFY_STUB_PID=""
FAIL=0
FAIL_GATE=""
# Every warning is kept and repeated in the final verdict, so a run with warnings
# does not read the same as a run without (#436).
WARNINGS=()

# ── Colour helpers ─────────────────────────────────────────────────────────────
GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; NC='\033[0m'

mkdir -p "$ARTIFACT_DIR"

log()  { local msg="[$(date -u +%H:%M:%S)] $*"; echo -e "${BLUE}[REHEARSAL]${NC} $*"; echo "$msg" >> "$LOG"; }
ok()   { local msg="[$(date -u +%H:%M:%S)] ✓ $*"; echo -e "${GREEN}[REHEARSAL]${NC} ✓ $*"; echo "$msg" >> "$LOG"; }
warn() { local msg="[$(date -u +%H:%M:%S)] WARN: $*"; echo -e "${YELLOW}[REHEARSAL]${NC} WARN: $*"; echo "$msg" >> "$LOG"; WARNINGS+=("$*"); }
fail() {
    local msg="[$(date -u +%H:%M:%S)] FAIL [$1]: $2"
    echo -e "${RED}[REHEARSAL]${NC} FAIL [$1]: $2" >&2
    echo "$msg" >> "$LOG"
    FAIL=1
    FAIL_GATE="${FAIL_GATE}${1} "
    # Keep the container logs with the evidence: the stack is torn down before anyone can read them
    # (v0.61.0 run 3: BACKSTOP_LOG failed and the backend log was gone).
    if [[ -n "${ARTIFACT_DIR:-}" && -d "$ARTIFACT_DIR" ]]; then
        local c
        for c in $(docker ps --filter "name=fabt-rehearsal-" --format '{{.Names}}' 2>/dev/null); do
            docker logs "$c" > "$ARTIFACT_DIR/container-log-at-fail-${1}-${c}.log" 2>&1 || true
        done
    fi
}

# ── Compose helper ─────────────────────────────────────────────────────────────
rehearsal_compose() {
    docker compose \
        -f "$REPO_ROOT/docker-compose.yml" \
        -f "$REPO_ROOT/deploy/rehearsal-prod-overlay.yml" \
        --env-file "$ENV_FILE" \
        -p "$COMPOSE_PROJECT" \
        "$@"
}

# ── Cleanup / teardown ─────────────────────────────────────────────────────────
cleanup() {
    log "=== Teardown ==="
    # Stop ntfy stub if running
    if [[ -n "$NTFY_STUB_PID" ]] && kill -0 "$NTFY_STUB_PID" 2>/dev/null; then
        kill "$NTFY_STUB_PID" 2>/dev/null || true
        log "ntfy stub stopped (PID $NTFY_STUB_PID)"
    fi
    # Stop rehearsal containers
    rehearsal_compose --profile alerting --profile observability down --volumes --remove-orphans 2>>"$LOG" || true   # profiles: otherwise alertmanager/mailpit (alerting) and prometheus (observability) survive and hold the network
    log "Rehearsal artifacts preserved at: $ARTIFACT_DIR"
    log "  rehearsal.log     — full narrative"
    log "  smoke/            — Playwright trace + log (if smoke ran)"
}
trap cleanup EXIT

# ═══════════════════════════════════════════════════════════════════════════════
log "╔══════════════════════════════════════════════════════════════╗"
log "║     Finding A Bed Tonight — Deploy Rehearsal Harness        ║"
log "║     Run: $TIMESTAMP                              ║"
log "╚══════════════════════════════════════════════════════════════╝"
log ""

# ── Step 0: Prereqs ────────────────────────────────────────────────────────────
log "=== Step 0: Prerequisite check ==="
for cmd in docker mvn npx jq envsubst python3; do
    if ! command -v "$cmd" &>/dev/null; then
        fail "PREREQ" "Missing command: $cmd — install it and retry"
    else
        ok "$cmd found"
    fi
done

if ! docker info &>/dev/null; then
    fail "PREREQ" "Docker daemon not running — start Docker Desktop"
fi

if [[ ! -f "$ENV_FILE" ]]; then
    fail "PREREQ" ".env.rehearsal not found — copy deploy/rehearsal.env.example → .env.rehearsal"
fi

[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }
ok "All prerequisites satisfied"

# ── Step 1: Trailing-space env-var lint (catches v0.49 issue #1) ───────────────
log "=== Step 1: Trailing-space env-var lint ==="
# Pattern: KEY= value (KEY= followed by a space then non-empty content).
# bash sources this as: set KEY empty, then run 'value' as a command → silent data loss.
BAD_LINES=$(grep -nE "^[A-Z_]+= [^ ]" "$ENV_FILE" || true)
if [[ -n "$BAD_LINES" ]]; then
    fail "ENV_LINT" "Trailing space after '=' in .env.rehearsal — bash would silently discard the value:"
    echo "$BAD_LINES" | while read -r line; do
        echo "  $line" | tee -a "$LOG" >&2
    done
    echo "  Fix: remove the space between '=' and the value (e.g. KEY=value, not KEY= value)" | tee -a "$LOG" >&2
    exit 1
fi
ok "env file format OK — no trailing-space traps"

# ── Step 2: envsubst render of alertmanager config ────────────────────────────
log "=== Step 2: envsubst render of alertmanager.yml.tmpl ==="
REHEARSAL_CONFIG_DIR="$HOME/.fabt-rehearsal"
mkdir -p "$REHEARSAL_CONFIG_DIR"
RENDERED_AM="$REHEARSAL_CONFIG_DIR/alertmanager.yml"

# Source the env file so envsubst can see the vars
set -a; source "$ENV_FILE"; set +a

# Render only the FABT_ALERT_* vars (mirror the prod runbook whitelist exactly)
envsubst '${FABT_ALERT_SMTP_HOST}${FABT_ALERT_SMTP_PORT}${FABT_ALERT_SMTP_USER}${FABT_ALERT_SMTP_PASSWORD}${FABT_ALERT_SMTP_REQUIRE_TLS}${FABT_ALERT_EMAIL_FROM}${FABT_ALERT_EMAIL_TO}${FABT_ALERT_NTFY_URL}${FABT_ALERT_NTFY_TOPIC}' \
    < "$REPO_ROOT/deploy/alertmanager.yml.tmpl" \
    > "$RENDERED_AM"

# Set 644 (not 600) so alertmanager UID 65534 can read it (v0.49 issue #2)
chmod 644 "$RENDERED_AM"
ok "alertmanager.yml rendered to $RENDERED_AM (chmod 644)"

# ── Step 3: Container UID vs host file perm check (catches v0.49 issue #2) ────
log "=== Step 3: Container UID vs host file perm verification ==="
# For each service that bind-mounts a host file:
#   alertmanager UID = 65534 (nobody) → needs read access to rendered alertmanager.yml
# Use parallel indexed arrays rather than associative arrays — bash 3.2 (macOS
# system default) does not support declare -A.
UID_CHECK_SVCS=(alertmanager prometheus)
# The images are read from docker-compose.yml, so the check follows a version bump.
UID_CHECK_IMAGES=(
    "$(grep -oE 'prom/alertmanager:[A-Za-z0-9._-]+' "$REPO_ROOT/docker-compose.yml" | head -1)"
    "$(grep -oE 'prom/prometheus:[A-Za-z0-9._-]+' "$REPO_ROOT/docker-compose.yml" | head -1)"
)
UID_CHECK_FILES=("$RENDERED_AM" "$REPO_ROOT/prometheus.yml")

for i in 0 1; do
    svc="${UID_CHECK_SVCS[$i]}"
    image="${UID_CHECK_IMAGES[$i]}"
    host_file="${UID_CHECK_FILES[$i]}"

    if [[ -z "$image" ]]; then
        fail "UID_PERM" "$svc: no image found in docker-compose.yml, so its user cannot be checked"
        continue
    fi
    if [[ ! -f "$host_file" ]]; then
        fail "UID_PERM" "$svc: host file not found: $host_file"
        continue
    fi

    log "  Checking $svc ($image) against $host_file"
    # --entrypoint: these images start their own program, which took "id -u" as its
    # arguments and failed, so this check skipped on every run until #436.
    CONTAINER_UID=$(docker run --rm --entrypoint id "$image" -u 2>/dev/null < /dev/null || echo "unknown")
    if ! [[ "$CONTAINER_UID" =~ ^[0-9]+$ ]]; then
        fail "UID_PERM" "$svc: could not determine the user $image runs as (got '$CONTAINER_UID'). The check cannot be skipped."
        continue
    fi

    # stat -c on Linux; stat -f on macOS — try both
    FILE_MODE=$(stat -c '%a' "$host_file" 2>/dev/null || stat -f '%Lp' "$host_file" 2>/dev/null || echo "unknown")
    FILE_OWNER=$(stat -c '%u' "$host_file" 2>/dev/null || stat -f '%u' "$host_file" 2>/dev/null || echo "unknown")

    log "  $svc: container UID=$CONTAINER_UID, file owner=$FILE_OWNER, mode=$FILE_MODE"

    # Check: if container is not the owner AND mode is 600 or 700, it can't read
    if [[ "$CONTAINER_UID" != "$FILE_OWNER" ]]; then
        MODE_WORLD="${FILE_MODE: -1}"   # last octet = world permissions
        MODE_GROUP="${FILE_MODE: -2:1}" # middle octet = group permissions
        if [[ "$MODE_WORLD" -lt 4 && "$MODE_GROUP" -lt 4 ]]; then
            fail "UID_PERM" "$svc: container UID $CONTAINER_UID cannot read $host_file (mode $FILE_MODE, owner $FILE_OWNER). Fix: chmod 644 $host_file (parent dir 700 still protects host-side access)"
        fi
    fi
    ok "  $svc: UID/perm OK"
done

[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 4: Compose merge dry-render (catches volume conflicts, override errors) ──
log "=== Step 4: Compose merge dry-render ==="
# Use 'docker compose alpha dry-run -- up' (Compose v5 syntax; '--' separates subcommand)
# Fall back to 'compose config' if alpha subcommand is unavailable
if docker compose alpha 2>&1 | grep "dry-run" >/dev/null; then
    log "  Using docker compose alpha dry-run -- up (Compose v5)"
    if rehearsal_compose alpha dry-run -- up --profile alerting alertmanager backend frontend prometheus >> "$ARTIFACT_DIR/dry-run.log" 2>&1; then
        ok "compose dry-render OK"
    else
        fail "COMPOSE_DRY_RUN" "compose dry-render failed — see $ARTIFACT_DIR/dry-run.log"
    fi
else
    log "  'docker compose alpha dry-run' not available — falling back to compose config"
    if rehearsal_compose config --profile alerting > "$ARTIFACT_DIR/compose-config.yml" 2>&1; then
        ok "compose config rendered OK (see $ARTIFACT_DIR/compose-config.yml)"
    else
        fail "COMPOSE_CONFIG" "compose config failed — see $ARTIFACT_DIR/compose-config.yml"
    fi
fi

[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 4.5: Prometheus rules — promtool check + unit tests ──────────────────
# Alert rules are operational config with no other test. `promtool check rules`
# catches syntax/PromQL errors that would otherwise surface as a prometheus
# container that starts with the rule file silently skipped; `promtool test
# rules` runs deploy/prometheus/tests/*.test.yml — synthetic series that MUST
# fire the rule in the regression case and MUST stay quiet in the known
# false-positive shapes (issue #201: FabtPhaseCCacheHitRateCollapse fired 193
# of 720 hours on demo traffic before the sample floors were added).
log "=== Step 4.5: Prometheus rules — promtool check + unit tests ==="
PROM_IMAGE="prom/prometheus:v2.51.0"
RULES_DIR_HOST="$REPO_ROOT/deploy/prometheus"
if [[ "$(uname -s)" == MINGW* || "$(uname -s)" == MSYS* ]]; then RULES_DIR_HOST="$(cd "$RULES_DIR_HOST" && pwd -W)"; fi
if MSYS_NO_PATHCONV=1 docker run --rm -v "$RULES_DIR_HOST:/rules:ro" --entrypoint sh "$PROM_IMAGE" \
     -c 'set -e; for f in /rules/*.rules.yml; do promtool check rules "$f"; done' >>"$ARTIFACT_DIR/promtool.log" 2>&1; then
    ok "promtool check rules: all $(ls "$REPO_ROOT"/deploy/prometheus/*.rules.yml | wc -l | tr -d ' ') rule files valid"
else
    fail "PROMTOOL_CHECK" "promtool check rules failed — see $ARTIFACT_DIR/promtool.log"
fi
if [[ $FAIL -eq 0 ]] && ls "$REPO_ROOT"/deploy/prometheus/tests/*.test.yml >/dev/null 2>&1; then
    if MSYS_NO_PATHCONV=1 docker run --rm -v "$RULES_DIR_HOST:/rules:ro" --entrypoint sh "$PROM_IMAGE" \
         -c 'set -e; for f in /rules/tests/*.test.yml; do promtool test rules "$f"; done' >>"$ARTIFACT_DIR/promtool.log" 2>&1; then
        ok "promtool test rules: $(ls "$REPO_ROOT"/deploy/prometheus/tests/*.test.yml | wc -l | tr -d ' ') test files passed"
    else
        fail "PROMTOOL_TEST" "promtool unit tests failed — see $ARTIFACT_DIR/promtool.log"
    fi
fi
[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 5: Build (honours REHEARSAL_SKIP_BUILD=1) ────────────────────────────
log "=== Step 5: Build ==="
SKIP_BUILD="${REHEARSAL_SKIP_BUILD:-0}"

if [[ "$SKIP_BUILD" == "1" ]]; then
    # Fast-iteration path: skip if JAR is fresher than last backend git commit
    LAST_COMMIT_TS=$(git -C "$REPO_ROOT" log -1 --format="%ct" -- backend/ 2>/dev/null || echo "0")
    JAR_TS=$(stat -c '%Y' "$REPO_ROOT"/backend/target/*.jar 2>/dev/null | head -1 || echo "0")
    if [[ "$JAR_TS" -gt "$LAST_COMMIT_TS" ]]; then
        log "  REHEARSAL_SKIP_BUILD=1 and JAR is fresh — skipping mvn + docker build"
    else
        warn "  REHEARSAL_SKIP_BUILD=1 but JAR is older than last backend commit — building anyway"
        SKIP_BUILD="0"
    fi
fi

if [[ "$SKIP_BUILD" != "1" ]]; then
    log "  Building backend JAR (mvn clean package -DskipTests)..."
    cd "$REPO_ROOT/backend"
    mvn clean package -DskipTests -q 2>&1 | tee -a "$ARTIFACT_DIR/maven.log"
    cd "$REPO_ROOT"
    ok "Backend JAR built"

    log "  Building backend Docker image (no-cache — per feedback_prod_docker_build_pattern.md)..."
    # As a deploy shell with umask 077 leaves it (v0.75.0, first attempt): the image must still be able to read it.
    chmod 600 "$REPO_ROOT"/backend/target/*.jar
    docker build --no-cache -f "$REPO_ROOT/infra/docker/Dockerfile.backend" -t fabt-backend:rehearsal "$REPO_ROOT" \
        2>&1 | tee -a "$ARTIFACT_DIR/docker-build-backend.log"
    ok "Backend image built: fabt-backend:rehearsal"
    chmod 644 "$REPO_ROOT"/backend/target/*.jar
    docker run --rm --entrypoint sh fabt-backend:rehearsal -c 'test -r app.jar' \
        && ok "  the image's user can read app.jar" || fail "STEP_5_JAR_READABLE" "the backend image's user cannot read app.jar"

    log "  Building frontend Docker image (no-cache)..."
    docker build --no-cache -f "$REPO_ROOT/infra/docker/Dockerfile.frontend" -t fabt-frontend:rehearsal "$REPO_ROOT" \
        2>&1 | tee -a "$ARTIFACT_DIR/docker-build-frontend.log"
    ok "Frontend image built: fabt-frontend:rehearsal"
fi

# ── Step 6: Start ntfy stub (Python http.server) ──────────────────────────────
log "=== Step 6: Start ntfy stub ==="
NTFY_STUB_LOG="$ARTIFACT_DIR/ntfy-stub.log"
python3 -c "
import http.server, socketserver, sys

class NtfyHandler(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        length = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(length).decode('utf-8', errors='replace')
        print(f'[ntfy-stub] POST {self.path}: {body[:200]}', flush=True)
        self.send_response(200)
        self.end_headers()
    def log_message(self, fmt, *args):
        print(f'[ntfy-stub] {fmt % args}', flush=True)

with socketserver.TCPServer(('0.0.0.0', 8888), NtfyHandler) as httpd:
    print('[ntfy-stub] Listening on :8888', flush=True)
    httpd.serve_forever()
" >> "$NTFY_STUB_LOG" 2>&1 &
NTFY_STUB_PID=$!
sleep 1
if ! kill -0 "$NTFY_STUB_PID" 2>/dev/null; then
    fail "NTFY_STUB" "ntfy stub failed to start — check $NTFY_STUB_LOG"
fi
ok "ntfy stub running on :8888 (PID $NTFY_STUB_PID)"

# ── Step 7: Start with service-recreate matrix (catches v0.49 issues #4, #6) ──
log "=== Step 7: Start rehearsal stack with force-recreate ==="
# Matrix row a: backend recreate MUST trigger frontend recreate (docker network coupling)
# Matrix row b: prometheus.yml change MUST use --force-recreate (inode bind-mount pitfall)
# Both services recreated here to exercise the full matrix.
rehearsal_compose --profile alerting up -d \
    --force-recreate \
    --build=false \
    backend frontend alertmanager prometheus mailpit node-exporter \
    2>&1 | tee -a "$ARTIFACT_DIR/compose-up.log"
ok "Rehearsal stack started (project: $COMPOSE_PROJECT)"

# ── Step 8: Health checks (catches v0.49 issue #8 — wrong actuator URL) ───────
log "=== Step 8: Health checks ==="
# Backend: management port 9091 (observability profile) NOT public :8080
# Ports are offset +10000 in rehearsal overlay: host:19091 → container:9091
HEALTH_TARGETS=(
    "backend|http://localhost:19091/actuator/health|90"
    "alertmanager|http://localhost:19093/-/healthy|30"
    "prometheus|http://localhost:19090/-/ready|30"
)

for target_spec in "${HEALTH_TARGETS[@]}"; do
    IFS='|' read -r svc url timeout_s <<< "$target_spec"
    log "  Waiting for $svc at $url (timeout ${timeout_s}s)..."
    elapsed=0
    until curl -sf "$url" > /dev/null 2>&1; do
        elapsed=$((elapsed + 2))
        if [[ $elapsed -ge $timeout_s ]]; then
            fail "HEALTHCHECK_$svc" "$svc did not become healthy at $url within ${timeout_s}s"
            break
        fi
        sleep 2
    done
    if [[ $FAIL -eq 0 ]] || ! echo "$FAIL_GATE" | grep -q "HEALTHCHECK_$svc"; then
        ok "$svc healthy ($elapsed s)"
    fi
done

[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 8.1: Version match (catches v0.57.0 issue: pom not bumped on tag) ────
# /api/v1/version returns major.minor (VersionController strips patch). The
# value comes from BuildProperties → META-INF/build-info.properties → pom.xml
# at mvn-package time. If the operator forgets to bump pom.xml on a release
# tag, the JAR ships with the prior version baked in and prod silently runs
# the wrong version. Rehearsal MUST refuse to greenlight that state.
log "=== Step 8.1: Version-match assertion (pom.xml vs /api/v1/version) ==="
EXPECTED_MAJOR_MINOR=$(grep -m1 -E '^    <version>' "$REPO_ROOT/backend/pom.xml" \
    | sed -E 's|.*<version>([0-9]+\.[0-9]+).*|\1|')
if [[ -z "$EXPECTED_MAJOR_MINOR" || ! "$EXPECTED_MAJOR_MINOR" =~ ^[0-9]+\.[0-9]+$ ]]; then
    fail "VERSION_PARSE" "Could not parse major.minor from backend/pom.xml <version> line"
else
    ACTUAL_VERSION=$(curl -sf "http://localhost:18080/api/v1/version" 2>/dev/null \
        | jq -r '.version // empty' 2>/dev/null || true)
    if [[ -z "$ACTUAL_VERSION" ]]; then
        fail "VERSION_FETCH" "/api/v1/version returned empty/missing version field"
    elif [[ "$ACTUAL_VERSION" != "$EXPECTED_MAJOR_MINOR" ]]; then
        fail "VERSION_MISMATCH" \
            "/api/v1/version returned '${ACTUAL_VERSION}' but pom.xml says '${EXPECTED_MAJOR_MINOR}' — pom not bumped before tag (v0.57.0 abort cause #1)"
    else
        ok "Version endpoint matches pom.xml ($ACTUAL_VERSION)"
    fi
fi

[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 8.2: Env-var passthrough (catches v0.57.0 issue: missing env mapping) ─
# .env.rehearsal sets a value, the prod-overlay's `environment:` block maps it
# into the container, and `docker exec env` proves it reached the JVM. The
# v0.57.0 abort happened because FABT_PLATFORM_CONTACT_EMAIL was added to
# .env.prod but NOT to the prod compose's environment: block — the container
# never saw it (compose --env-file controls INTERPOLATION, not container env).
# Rehearsal now derives the required-set from the rehearsal compose itself,
# so any drift between "configured" and "passed through" trips this gate.
log "=== Step 8.2: Env-passthrough assertion (compose env block → container env) ==="
BACKEND_CONTAINER="$(docker ps --filter "name=fabt-rehearsal-backend" --format '{{.Names}}' | head -1)"
if [[ -z "$BACKEND_CONTAINER" ]]; then
    fail "ENV_PASSTHROUGH_NO_CONTAINER" "Could not find rehearsal backend container"
else
    # Extract FABT_* keys from the rehearsal compose's backend env block.
    # Pattern: lines indented 6 spaces under `services.backend.environment:`,
    # form `FABT_X: ${...}`. Stop at next service or top-level key.
    REHEARSAL_FABT_KEYS=$(awk '
        /^  backend:/ {in_backend=1; next}
        in_backend && /^  [a-z]/ {in_backend=0; in_env=0}
        in_backend && /^    environment:/ {in_env=1; next}
        in_backend && in_env && /^    [a-z]/ {in_env=0}
        in_env && /^      FABT_[A-Z_]+:/ {match($0, /FABT_[A-Z_]+/); print substr($0, RSTART, RLENGTH)}
    ' "$REPO_ROOT/deploy/rehearsal-prod-overlay.yml" | sort -u)
    if [[ -z "$REHEARSAL_FABT_KEYS" ]]; then
        fail "ENV_PASSTHROUGH_PARSE" "Could not extract FABT_* keys from rehearsal-prod-overlay.yml backend env block"
    else
        log "  Asserting $(echo "$REHEARSAL_FABT_KEYS" | wc -l | tr -d ' ') FABT_* vars reach the container..."
        CONTAINER_ENV=$(docker exec "$BACKEND_CONTAINER" env 2>>"$LOG" | grep '^FABT_' | sort)
        echo "$CONTAINER_ENV" > "$ARTIFACT_DIR/container-env.txt"
        MISSING_VARS=""
        while IFS= read -r key; do
            [[ -z "$key" ]] && continue
            if ! echo "$CONTAINER_ENV" | grep -q "^${key}="; then
                MISSING_VARS="${MISSING_VARS}${key} "
            fi
        done <<< "$REHEARSAL_FABT_KEYS"
        if [[ -n "$MISSING_VARS" ]]; then
            fail "ENV_PASSTHROUGH_MISSING" \
                "Vars in rehearsal compose env block but absent from backend container: $MISSING_VARS — fix rehearsal compose mapping AND prod compose chain (v0.57.0 abort cause #2)"
        else
            ok "All FABT_* env vars from rehearsal compose reach the container"
        fi
    fi
fi

# Step 8.2 (cont.): the frontend service carries FABT_NGINX_* too
# (edge-identity-and-rate-limits). Same drift check against the frontend
# container: a key declared in the overlay must reach the running container.
FRONTEND_CONTAINER="$(docker ps --filter "name=fabt-rehearsal-frontend" --format '{{.Names}}' | head -1)"
if [[ -z "$FRONTEND_CONTAINER" ]]; then
    fail "ENV_PASSTHROUGH_NO_FRONTEND" "Could not find rehearsal frontend container"
else
    REHEARSAL_FRONTEND_KEYS=$(awk '
        /^  frontend:/ {in_fe=1; next}
        in_fe && /^  [a-z]/ {in_fe=0; in_env=0}
        in_fe && /^    environment:/ {in_env=1; next}
        in_fe && in_env && /^    [a-z]/ {in_env=0}
        in_env && /^      FABT_[A-Z_]+:/ {match($0, /FABT_[A-Z_]+/); print substr($0, RSTART, RLENGTH)}
    ' "$REPO_ROOT/deploy/rehearsal-prod-overlay.yml" | sort -u)
    if [[ -z "$REHEARSAL_FRONTEND_KEYS" ]]; then
        fail "ENV_PASSTHROUGH_PARSE_FRONTEND" "Could not extract FABT_* keys from rehearsal-prod-overlay.yml frontend env block"
    else
        log "  Asserting $(echo "$REHEARSAL_FRONTEND_KEYS" | wc -l | tr -d ' ') FABT_NGINX_* vars reach the frontend container..."
        FRONTEND_ENV=$(docker exec "$FRONTEND_CONTAINER" env 2>>"$LOG" | grep '^FABT_' | sort)
        echo "$FRONTEND_ENV" > "$ARTIFACT_DIR/frontend-container-env.txt"
        MISSING_FE=""
        while IFS= read -r key; do
            [[ -z "$key" ]] && continue
            if ! echo "$FRONTEND_ENV" | grep -q "^${key}="; then
                MISSING_FE="${MISSING_FE}${key} "
            fi
        done <<< "$REHEARSAL_FRONTEND_KEYS"
        if [[ -n "$MISSING_FE" ]]; then
            fail "ENV_PASSTHROUGH_MISSING_FRONTEND"                 "Vars in rehearsal compose frontend env block but absent from the frontend container: $MISSING_FE"
        else
            ok "All FABT_NGINX_* env vars from rehearsal compose reach the frontend container"
        fi
    fi
fi

[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 8.5: Load dev seed data (mirrors dev-start.sh behavior) ─────────────
# seed-data.sql creates the dev-coc tenant + @dev.fabt.org users with admin123.
# These are NOT in Flyway migrations (they're dev/demo-only seed data loaded
# manually on the Oracle VM and by dev-start.sh locally). The smoke spec in
# step 10 targets dev-coc credentials, so this seed must run before smoke.
log "=== Step 8.5: Load dev seed data ==="
POSTGRES_CONTAINER="$(docker ps --filter "name=${COMPOSE_PROJECT}-postgres" --format '{{.Names}}' | head -1)"
if [[ -z "$POSTGRES_CONTAINER" ]]; then
    fail "SEED_DATA" "Could not find rehearsal postgres container"
else
    docker exec -i -e PGOPTIONS='-c fabt.seed_force=1' "$POSTGRES_CONTAINER" psql -U fabt -d fabt \
        < "$REPO_ROOT/infra/scripts/seed-data.sql" \
        >> "$ARTIFACT_DIR/seed-data.log" 2>&1 || fail "SEED_DATA" "seed-data.sql failed — see $ARTIFACT_DIR/seed-data.log"
    ok "Dev seed data loaded (dev-coc tenant + @dev.fabt.org users)"
fi

[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 8.8: DB role-password rotation drill (per secret-rotation-plan §6.1) ──
# Validates scripts/rotate-db-role-password.sh end-to-end against the live
# harness BEFORE any prod attempt, for BOTH roles the backend uses:
#   fabt_app (datasource) and fabt (Flyway owner).
# Proves: (1) ALTER ROLE via local trust, (2) old password REJECTED + new
# ACCEPTED over the backend's network path (service DNS, scram-sha-256 — H6),
# (3) in-place env edit preserving indentation, (4) backend recreate comes up
# with the new creds (Flyway runs as the rotated owner), (5) the --restore-from
# rollback path works and leaves env file + DB exactly as before (M1-r2/M3-r2).
# The script never prints a value; this step prints statuses/lengths only.
log "=== Step 8.8: DB role-password rotation drill (secret-rotation-plan §6.1) ==="

[[ "$ENV_FILE" == *.rehearsal ]] \
    || fail "STEP_8.8_GUARD" "drill REFUSES to run against non-rehearsal env: $ENV_FILE"

if [[ $FAIL -eq 0 ]]; then
    DB_DRILL_SCRIPT="$REPO_ROOT/scripts/rotate-db-role-password.sh"
    [[ -x "$DB_DRILL_SCRIPT" ]] || chmod +x "$DB_DRILL_SCRIPT"
    DB_DRILL_NET="${COMPOSE_PROJECT}_default"
    DB_DRILL_BACKUP_PRE="$ENV_FILE.pre-db-drill-$$"
    cp "$ENV_FILE" "$DB_DRILL_BACKUP_PRE"
    # Belt-and-suspenders: if anything below aborts, the harness exit restores the env file.
    trap "mv -f '$DB_DRILL_BACKUP_PRE' '$ENV_FILE' 2>/dev/null || true; cleanup" EXIT
    declare -A DB_DRILL_ROLE_BACKUP=()
    for role in fabt_app fabt; do
        log "  rotating role=$role ..."
        if "$DB_DRILL_SCRIPT" --role "$role" --env-file "$ENV_FILE" --container "$POSTGRES_CONTAINER" --network "$DB_DRILL_NET" >>"$ARTIFACT_DIR/step-8.8.log" 2>&1; then
            DB_DRILL_ROLE_BACKUP[$role]="$(ls -t "$ENV_FILE".pre-db-"$role"-* | head -1)"
            # Compose interpolation precedence: SHELL ENV beats --env-file. Step 2 exported every env-file
            # var into this process (set -a; source), so without re-sourcing here the recreate below would
            # interpolate the STALE password (drill runs #3/#5: Flyway "password authentication failed
            # for user fabt" although the file held the new value). Step 8.9 already re-sources for the
            # same reason.
            set -a; source "$ENV_FILE"; set +a
            ok "  role=$role rotated (old rejected / new accepted over network path)"
        else
            fail "STEP_8.8_ROTATE_$role" "rotate-db-role-password.sh failed for $role — see $ARTIFACT_DIR/step-8.8.log"
            break
        fi
    done
fi

db_drill_wait_backend() {  # $1 label — budget 180s (= overlay healthcheck start_period 60s + 12x10s); cold start is ~20s
    local i
    for i in $(seq 1 60); do
        if curl -sf "http://localhost:19091/actuator/health" 2>/dev/null | grep '"status":"UP"' >/dev/null; then
            ok "  backend UP after $1 (${i}x3s)"; return 0
        fi
        sleep 3
    done
    # Diagnosability: the harness tears the stack down on exit, so capture the backend log NOW.
    # Backend logs never print credential values (JDBC URL carries no password; Hikari logs the user only).
    docker logs --tail 300 "$BACKEND_CONTAINER" > "$ARTIFACT_DIR/step-8.8-backend-$1.log" 2>&1 || true
    docker inspect "$BACKEND_CONTAINER" --format 'state={{.State.Status}} exit={{.State.ExitCode}} health={{if .State.Health}}{{.State.Health.Status}}{{end}}'         > "$ARTIFACT_DIR/step-8.8-backend-$1.state" 2>&1 || true
    warn "  backend log captured: $ARTIFACT_DIR/step-8.8-backend-$1.log"
    return 1
}

if [[ $FAIL -eq 0 ]]; then
    log "  Recreating backend with rotated credentials (Flyway runs as rotated owner)..."
    rehearsal_compose up -d --force-recreate backend >>"$ARTIFACT_DIR/step-8.8.log" 2>&1 \
        || fail "STEP_8.8_RECREATE" "backend recreate failed — see $ARTIFACT_DIR/step-8.8.log"
fi
if [[ $FAIL -eq 0 ]]; then
    db_drill_wait_backend "rotation" || fail "STEP_8.8_HEALTH" "backend not UP within 90s after rotation — see docker logs $BACKEND_CONTAINER"
fi
if [[ $FAIL -eq 0 ]]; then
    # Flyway validated under the rotated owner credential (log evidence, no secrets)
    if docker logs --since 3m "$BACKEND_CONTAINER" 2>&1 | grep -iE 'Successfully validated|Schema .* is up to date|No migration necessary' >/dev/null; then
        ok "  Flyway validated under rotated owner password"
    else
        warn "  Flyway success line not found in backend log (health is UP; check $BACKEND_CONTAINER logs)"
    fi
    # Authenticated path proof: a DB-backed public endpoint through nginx->backend
    curl -sf "http://localhost:18080/api/v1/version" >/dev/null && ok "  API responds post-rotation" \
        || fail "STEP_8.8_API" "/api/v1/version failed after rotation"
fi

# ── Rollback leg: --restore-from must return env + DB to the pre-drill state ──
if [[ $FAIL -eq 0 ]]; then
    for role in fabt fabt_app; do
        log "  restoring role=$role from ${DB_DRILL_ROLE_BACKUP[$role]##*/} ..."
        "$DB_DRILL_SCRIPT" --role "$role" --env-file "$ENV_FILE" --container "$POSTGRES_CONTAINER" --network "$DB_DRILL_NET" \
            --restore-from "${DB_DRILL_ROLE_BACKUP[$role]}" >>"$ARTIFACT_DIR/step-8.8.log" 2>&1 \
            && { set -a; source "$ENV_FILE"; set +a; ok "  role=$role restored (network-path auth with original password OK)"; } \
            || fail "STEP_8.8_RESTORE_$role" "restore failed for $role — see $ARTIFACT_DIR/step-8.8.log"
        [[ $FAIL -eq 0 ]] || break
    done
fi
if [[ $FAIL -eq 0 ]]; then
    if cmp -s "$DB_DRILL_BACKUP_PRE" "$ENV_FILE"; then
        ok "  env file byte-identical to pre-drill state after rollback (M1 invariant)"
    else
        fail "STEP_8.8_ENV_RESTORE" "env file differs from pre-drill state after rollback"
    fi
fi
if [[ $FAIL -eq 0 ]]; then
    rehearsal_compose up -d --force-recreate backend >>"$ARTIFACT_DIR/step-8.8.log" 2>&1 \
        || fail "STEP_8.8_RECREATE2" "backend recreate after rollback failed"
fi
if [[ $FAIL -eq 0 ]]; then
    db_drill_wait_backend "rollback" || fail "STEP_8.8_HEALTH2" "backend not UP within 90s after rollback"
fi
# ALWAYS leave .env.rehearsal exactly as it was before the drill — on the failure path too.
# (Run #3 lesson: a fail() mid-drill skipped the rollback leg, the pre-drill backup was then deleted
#  and the trap reset, so the NEXT rehearsal booted a fresh DB against a rotated env file and the
#  backend exited(1) at Step 7.) The DB state does not matter: the volume is dropped at teardown.
if [[ -f "$DB_DRILL_BACKUP_PRE" ]]; then
    if ! cmp -s "$DB_DRILL_BACKUP_PRE" "$ENV_FILE"; then
        cp "$DB_DRILL_BACKUP_PRE" "$ENV_FILE"
        warn "  env file restored from pre-drill backup (drill did not complete its own rollback)"
    fi
    set -a; source "$ENV_FILE"; set +a   # keep the harness shell env in step with the file for later steps
    rm -f "$DB_DRILL_BACKUP_PRE"
fi
# Shred the drill's own credential-bearing backups (plan MC-C1 — rehearsal practises the hygiene too)
for f in "$ENV_FILE".pre-db-fabt_app-* "$ENV_FILE".pre-db-fabt-*; do
    [[ -f "$f" ]] && { shred -u -n 1 "$f" 2>/dev/null || rm -f "$f"; }
done
trap cleanup EXIT
if [[ $FAIL -eq 0 ]]; then
    ok "Step 8.8: DB role-password rotation drill PASSED (rotate + rollback, both roles)"
fi

[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 8.9: SMTP-password rotation drill (per secret-rotation-plan §6.2) ────
# Validates the §4 #7 SMTP rotation procedure end-to-end against the live
# harness BEFORE any prod attempt. Proves: (1) sed-edit on env, (2) envsubst
# re-render of alertmanager.yml, (3) alertmanager recreate picks up new creds,
# (4) Mailpit receives the test alert (delivery proof), (5) Mailpit auth log
# shows the NEW password marker (correctness proof — guards against stale
# connection caching where alertmanager keeps using the old creds).
#
# REHEARSAL-ONLY PATTERN (per §6.2 control): the auth-log grep at the end uses
# a plaintext stub value as a needle. Stub carries no real authority. Do NOT
# lift this grep into any prod runbook — `grep -F "$REAL_SECRET"` in prod
# context would print the secret to operator terminal + recent shell history,
# violating feedback_never_print_rendered_secrets. Prod rotations verify by
# OUTCOME (alert lands), not by grepping for the secret value.
log "=== Step 8.9: SMTP rotation drill (secret-rotation-plan §6.2) ==="

# Guard: drill REFUSES to run against anything but .rehearsal env file
[[ "$ENV_FILE" == *.rehearsal ]] \
    || fail "STEP_8.9_GUARD" "drill REFUSES to run against non-rehearsal env: $ENV_FILE"

if [[ $FAIL -eq 0 ]]; then
    # Per-run backup; restore on EXIT via dedicated trap so two consecutive
    # rehearsal runs produce byte-identical env files (M1 fix from §6 preamble)
    SMTP_DRILL_BACKUP="$ENV_FILE.pre-smtp-drill-$$"
    cp "$ENV_FILE" "$SMTP_DRILL_BACKUP"
    # Wrap the existing trap so cleanup() still runs but env is restored first
    trap "mv -f '$SMTP_DRILL_BACKUP' '$ENV_FILE' 2>/dev/null || true; cleanup" EXIT

    # M7 fix: assert all 9 SMTP-related env vars exist before envsubst touches them
    for v in FABT_ALERT_SMTP_HOST FABT_ALERT_SMTP_PORT FABT_ALERT_SMTP_USER \
             FABT_ALERT_SMTP_PASSWORD FABT_ALERT_SMTP_REQUIRE_TLS \
             FABT_ALERT_EMAIL_FROM FABT_ALERT_EMAIL_TO \
             FABT_ALERT_NTFY_URL FABT_ALERT_NTFY_TOPIC; do
        grep -q "^$v=" "$ENV_FILE" || fail "STEP_8.9_ENV" "missing env var: $v"
    done
fi

if [[ $FAIL -eq 0 ]]; then
    # Timestamp-derived stub uniquely identifies this rotation in mailpit logs
    NEW_SMTP_PWD="rehearsal-rotated-${TIMESTAMP//[^0-9]/}"
    sed -i "s|^FABT_ALERT_SMTP_PASSWORD=.*|FABT_ALERT_SMTP_PASSWORD=$NEW_SMTP_PWD|" "$ENV_FILE"
    ok "env updated with new SMTP password marker"

    # Re-render alertmanager.yml against the updated env
    set -a
    # shellcheck disable=SC1090
    source "$ENV_FILE"
    set +a
    REHEARSAL_HOME="$HOME/.fabt-rehearsal"
    envsubst < "$REPO_ROOT/deploy/alertmanager.yml.tmpl" > "$REHEARSAL_HOME/alertmanager.yml" \
        || fail "STEP_8.9_RENDER" "envsubst alertmanager.yml.tmpl failed"
    chmod 644 "$REHEARSAL_HOME/alertmanager.yml"
fi

if [[ $FAIL -eq 0 ]]; then
    # Capture Mailpit message-count BEFORE recreate (H5 fix from §6.2)
    PRE_COUNT=$(curl -sf "http://localhost:18025/api/v1/messages" 2>/dev/null | jq '.total // 0' 2>/dev/null || echo 0)
    log "  Pre-rotation Mailpit message count: $PRE_COUNT"

    # Force-recreate alertmanager to pick up rendered config with new password
    log "  Recreating alertmanager with rotated SMTP password..."
    rehearsal_compose up -d --force-recreate alertmanager >>"$ARTIFACT_DIR/step-8.9.log" 2>&1 \
        || fail "STEP_8.9_RECREATE" "alertmanager recreate failed — see $ARTIFACT_DIR/step-8.9.log"

    # Wait for alertmanager to be ready post-recreate
    sleep 5

    # Fire test alert via docker exec amtool (same pattern as Step 9)
    ALERTMANAGER_CONTAINER="$(docker ps --filter "name=fabt-rehearsal-alertmanager" --format '{{.Names}}' | head -1)"
    DRILL_ALERT_NAME="SmtpRotationDrill${TIMESTAMP//[^0-9]/}"
    log "  Firing $DRILL_ALERT_NAME alert via amtool..."
    MSYS_NO_PATHCONV=1 docker exec "$ALERTMANAGER_CONTAINER" \
        /bin/amtool --alertmanager.url http://127.0.0.1:9093 \
        alert add "$DRILL_ALERT_NAME" \
        severity=test \
        "alertname=$DRILL_ALERT_NAME" \
        "test_alert_id=smtp-rotation-drill-$TIMESTAMP" \
        >>"$ARTIFACT_DIR/step-8.9.log" 2>&1 \
        || fail "STEP_8.9_AMTOOL" "amtool alert add failed — see $ARTIFACT_DIR/step-8.9.log"
fi

if [[ $FAIL -eq 0 ]]; then
    # Wait up to 60s for new message (group_wait is 15s)
    log "  Waiting for Mailpit count delta (up to 60s)..."
    POST_COUNT=$PRE_COUNT
    for i in $(seq 1 30); do
        POST_COUNT=$(curl -sf "http://localhost:18025/api/v1/messages" 2>/dev/null | jq '.total // 0' 2>/dev/null || echo 0)
        [[ "$POST_COUNT" -gt "$PRE_COUNT" ]] && break
        sleep 2
    done
    if [[ "$POST_COUNT" -gt "$PRE_COUNT" ]]; then
        ok "Mailpit count delta confirmed ($PRE_COUNT → $POST_COUNT) — rotated SMTP creds deliver"
    else
        fail "STEP_8.9_DELIVERY" "rotated SMTP password did not deliver alert: count $PRE_COUNT → $POST_COUNT"
    fi
fi

if [[ $FAIL -eq 0 ]]; then
    # H5 PRIMARY GATE (correctness proof, not just delivery):
    # Mailpit logs SMTP-AUTH attempts in its container log. The most recent
    # AUTH must include the NEW_SMTP_PWD marker — proves alertmanager actually
    # used the rotated creds (not a stale cached connection from pre-recreate).
    MAILPIT_CONTAINER="$(docker ps --filter "name=fabt-rehearsal-mailpit" --format '{{.Names}}' | head -1)"
    if docker logs "$MAILPIT_CONTAINER" 2>&1 | grep -F "$NEW_SMTP_PWD" >/dev/null; then
        ok "Mailpit auth log shows NEW password marker — drill proves correctness, not stale-cache"
    else
        # Mailpit's SMTP-AUTH logging depends on version/config — if the marker
        # is missing but count delta was positive, log a warning rather than
        # fail-hard. The count delta IS a delivery proof; the auth-log check is
        # the stronger correctness proof we want when the lib version supports it.
        warn "Mailpit auth log lacks NEW password marker. Delivery confirmed but stale-cache cannot be ruled out from this run."
        warn "  Likely cause: Mailpit's auth-log format changed across versions. Inspect: docker logs $MAILPIT_CONTAINER | tail -50"
    fi
fi

if [[ $FAIL -eq 0 ]]; then
    ok "Step 8.9: SMTP rotation drill PASSED"
fi

# Restore the trap to the original cleanup-only form so subsequent steps
# don't accidentally restore on intentional .env.rehearsal edits
trap cleanup EXIT
# Manual restore now (so Step 9 sees the original env file)
if [[ -f "$SMTP_DRILL_BACKUP" ]]; then
    mv -f "$SMTP_DRILL_BACKUP" "$ENV_FILE"
    log "  Step 8.9: env file restored from pre-drill backup (byte-equal to pre-step state)"
fi

[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 8.10: FABT_JWT_SECRET env-rotation drill (issue #199) ─────────────────
# FABT_JWT_SECRET feeds ONLY the legacy no-kid JWT path; every prod token carries a
# kid (per-tenant HKDF key from the master KEK). Rotating the env value must
# therefore be invisible to token validation. This drill proves exactly that:
#   (1) a token minted BEFORE the rotation still validates after the backend
#       recreate, (2) a token minted AFTER validates, (3) the legacy-validate
#       counter stays absent/zero, (4) --restore-from returns the env file
#       byte-identical and the backend comes back. Values are never printed.
log "=== Step 8.10: FABT_JWT_SECRET env-rotation drill (issue #199) ==="

[[ "$ENV_FILE" == *.rehearsal ]] \
    || fail "STEP_8.10_GUARD" "drill REFUSES to run against non-rehearsal env: $ENV_FILE"

jwt_drill_wait_backend() {  # $1 label
    local i
    for i in $(seq 1 60); do
        if curl -sf "http://localhost:19091/actuator/health" 2>/dev/null | grep '"status":"UP"' >/dev/null; then
            ok "  backend UP after $1 (${i}x3s)"; return 0
        fi
        sleep 3
    done
    docker logs --tail 300 "$BACKEND_CONTAINER" > "$ARTIFACT_DIR/step-8.10-backend-$1.log" 2>&1 || true
    warn "  backend log captured: $ARTIFACT_DIR/step-8.10-backend-$1.log"
    return 1
}
jwt_drill_login() {  # prints an access token (dev seed user; token is a rehearsal artifact, not a secret)
    curl -sS -X POST http://localhost:18080/api/v1/auth/login -H 'Content-Type: application/json' \
        -d '{"tenantSlug":"dev-coc","email":"outreach@dev.fabt.org","password":"admin123"}' | jq -r '.accessToken // empty'
}
jwt_drill_probe() {  # $1 token -> HTTP code of an authenticated DB-backed read
    curl -sS -o /dev/null -w '%{http_code}' http://localhost:18080/api/v1/shelters -H "Authorization: Bearer $1"
}
jwt_drill_legacy_count() {  # value of the legacy-validate counter, or "absent"
    curl -sf http://localhost:19091/actuator/prometheus 2>/dev/null | awk '/^fabt_security_legacy_jwt_validate_count_total/ {print $2; f=1} END {if(!f) print "absent"}' | head -1
}

if [[ $FAIL -eq 0 ]]; then
    JWT_DRILL_SCRIPT="$REPO_ROOT/scripts/rotate-env-secret.sh"
    [[ -x "$JWT_DRILL_SCRIPT" ]] || chmod +x "$JWT_DRILL_SCRIPT"
    JWT_DRILL_BACKUP_PRE="$ENV_FILE.pre-jwt-drill-$$"
    cp "$ENV_FILE" "$JWT_DRILL_BACKUP_PRE"
    trap "mv -f '$JWT_DRILL_BACKUP_PRE' '$ENV_FILE' 2>/dev/null || true; cleanup" EXIT
    JWT_OLD_TOKEN="$(jwt_drill_login)"
    [[ -n "$JWT_OLD_TOKEN" ]] || fail "STEP_8.10_LOGIN" "could not mint a pre-rotation token"
fi
if [[ $FAIL -eq 0 ]]; then
    JWT_OLD_KID="$(echo "$JWT_OLD_TOKEN" | cut -d. -f1 | tr '_-' '/+' | awk '{l=length($0);p=(4-l%4)%4;printf "%s",$0;for(i=0;i<p;i++)printf "="}' | base64 -d 2>/dev/null | jq -r '.kid // empty')"
    [[ -n "$JWT_OLD_KID" ]] && ok "  pre-rotation token carries a kid (per-tenant key path)" \
        || fail "STEP_8.10_KID" "pre-rotation token has no kid header — legacy path in use; env rotation would invalidate sessions"
    log "  legacy-validate counter before: $(jwt_drill_legacy_count)"
fi
if [[ $FAIL -eq 0 ]]; then
    if "$JWT_DRILL_SCRIPT" --var FABT_JWT_SECRET --env-file "$ENV_FILE" --length 64 >>"$ARTIFACT_DIR/step-8.10.log" 2>&1; then
        JWT_DRILL_BACKUP="$(ls -t "$ENV_FILE".pre-fabt_jwt_secret-* | head -1)"
        set -a; source "$ENV_FILE"; set +a   # compose: shell env beats --env-file
        ok "  FABT_JWT_SECRET rotated in env file (value never printed)"
    else
        fail "STEP_8.10_ROTATE" "rotate-env-secret.sh failed — see $ARTIFACT_DIR/step-8.10.log"
    fi
fi
if [[ $FAIL -eq 0 ]]; then
    rehearsal_compose up -d --force-recreate backend >>"$ARTIFACT_DIR/step-8.10.log" 2>&1 \
        || fail "STEP_8.10_RECREATE" "backend recreate failed"
fi
if [[ $FAIL -eq 0 ]]; then
    jwt_drill_wait_backend "rotation" || fail "STEP_8.10_HEALTH" "backend not UP within 180s after env rotation"
fi
if [[ $FAIL -eq 0 ]]; then
    code_old="$(jwt_drill_probe "$JWT_OLD_TOKEN")"
    [[ "$code_old" == "200" ]] && ok "  token minted BEFORE rotation still validates (HTTP $code_old) — kid path unaffected" \
        || fail "STEP_8.10_OLD_TOKEN" "pre-rotation token no longer validates (HTTP $code_old)"
fi
if [[ $FAIL -eq 0 ]]; then
    JWT_NEW_TOKEN="$(jwt_drill_login)"; code_new="$(jwt_drill_probe "$JWT_NEW_TOKEN")"
    [[ "$code_new" == "200" ]] && ok "  token minted AFTER rotation validates (HTTP $code_new)" \
        || fail "STEP_8.10_NEW_TOKEN" "post-rotation token rejected (HTTP $code_new)"
    lc="$(jwt_drill_legacy_count)"
    [[ "$lc" == "absent" || "$lc" == "0" || "$lc" == "0.0" ]] && ok "  legacy-validate counter after: $lc (no token used the env secret)" \
        || fail "STEP_8.10_LEGACY" "legacy JWT path was exercised (counter=$lc)"
fi
# Rollback leg
if [[ $FAIL -eq 0 ]]; then
    "$JWT_DRILL_SCRIPT" --var FABT_JWT_SECRET --env-file "$ENV_FILE" --restore-from "$JWT_DRILL_BACKUP" >>"$ARTIFACT_DIR/step-8.10.log" 2>&1 \
        && { set -a; source "$ENV_FILE"; set +a; ok "  env file restored via --restore-from"; } \
        || fail "STEP_8.10_RESTORE" "restore failed"
fi
if [[ $FAIL -eq 0 ]]; then
    cmp -s "$JWT_DRILL_BACKUP_PRE" "$ENV_FILE" && ok "  env file byte-identical to pre-drill state (M1 invariant)" \
        || fail "STEP_8.10_ENV_RESTORE" "env file differs from pre-drill state after rollback"
fi
if [[ $FAIL -eq 0 ]]; then
    rehearsal_compose up -d --force-recreate backend >>"$ARTIFACT_DIR/step-8.10.log" 2>&1 || fail "STEP_8.10_RECREATE2" "recreate after rollback failed"
fi
if [[ $FAIL -eq 0 ]]; then
    jwt_drill_wait_backend "rollback" || fail "STEP_8.10_HEALTH2" "backend not UP after rollback"
fi
# Always leave the env file as it was; shred the drill's credential-bearing backup.
if [[ -f "$JWT_DRILL_BACKUP_PRE" ]]; then
    cmp -s "$JWT_DRILL_BACKUP_PRE" "$ENV_FILE" || { cp "$JWT_DRILL_BACKUP_PRE" "$ENV_FILE"; warn "  env file restored from pre-drill backup (failure path)"; }
    set -a; source "$ENV_FILE"; set +a
    rm -f "$JWT_DRILL_BACKUP_PRE"
fi
for f in "$ENV_FILE".pre-fabt_jwt_secret-*; do [[ -f "$f" ]] && { shred -u -n 1 "$f" 2>/dev/null || rm -f "$f"; }; done
trap cleanup EXIT
unset JWT_OLD_TOKEN JWT_NEW_TOKEN
if [[ $FAIL -eq 0 ]]; then
    ok "Step 8.10: FABT_JWT_SECRET env-rotation drill PASSED (rotate + rollback; sessions unaffected)"
fi

[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 8.11: per-tenant JWT kid-rotation drill (master-kek-dual-key-accept / #210) ──
# Proves a REAL key rotation: the new kid resolves to generation 2 and signs under a
# different key; the old token is rejected immediately (revocation) and STILL rejected
# after the revocation row is pruned and the generation has aged past fabt.jwt.kid-grace
# (read-path grace rule). Pre-#210 the "rotation" minted a new kid for the same key.
# Needs a platform-operator session: the V87 bootstrap platform_user is activated with a
# rehearsal-only password hash + TOTP secret via the same SQL functions TestAuthHelper
# uses. Rehearsal-only credentials for an ephemeral stack — not secrets.
log "=== Step 8.11: per-tenant JWT kid-rotation drill (#210) ==="
[[ "$ENV_FILE" == *.rehearsal ]] \
    || fail "STEP_8.11_GUARD" "drill REFUSES to run against non-rehearsal env: $ENV_FILE"
PLAT_BOOTSTRAP_ID="00000000-0000-0000-0000-000000000fab"
PLAT_DRILL_EMAIL="ops-drill@rehearsal.fabt.test"
PLAT_DRILL_PASSWORD="RehearsalKekDrill!2026"
PLAT_DRILL_HASH='$2a$10$YCtuMeYxI7vDMLl.fQsbGOV5ISvPJVkBTUpKIwLJXQC8mBpRc5/d.'   # bcrypt of PLAT_DRILL_PASSWORD (rehearsal-only)
PLAT_DRILL_TOTP_SECRET="JBSWY3DPEHPK3PXP"                                         # rehearsal-only base32 TOTP seed
PLAT_JUSTIFICATION="deploy-rehearsal drill step (automated)"
API="http://localhost:18080"
totp_code() {  # $1 base32 secret -> 6-digit RFC 6238 code (SHA1, 30 s), same params as TotpService
    python3 - "$1" <<'PY'
import base64, hmac, hashlib, struct, time, sys
k = base64.b32decode(sys.argv[1].upper() + "=" * (-len(sys.argv[1]) % 8))
c = int(time.time()) // 30
h = hmac.new(k, struct.pack(">Q", c), hashlib.sha1).digest()
o = h[-1] & 15
print("%06d" % ((struct.unpack(">I", h[o:o+4])[0] & 0x7fffffff) % 1000000))
PY
}
rehearsal_psql() {  # $1 sql -> tuples-only output (fabt owner; RLS context set by caller when needed)
    docker exec -i "$POSTGRES_CONTAINER" psql -U fabt -d fabt -tA -c "$1"
}
jwt_kid_of() {  # $1 token -> kid header claim
    echo "$1" | cut -d. -f1 | tr '_-' '/+' | awk '{l=length($0);p=(4-l%4)%4;printf "%s",$0;for(i=0;i<p;i++)printf "="}' | base64 -d 2>/dev/null | jq -r '.kid // empty'
}
platform_login() {  # prints a platform access token; activates the bootstrap operator first (idempotent)
    rehearsal_psql "SELECT platform_user_reset_to_bootstrap('${PLAT_BOOTSTRAP_ID}'::uuid);" >/dev/null
    rehearsal_psql "SELECT platform_user_set_email('${PLAT_BOOTSTRAP_ID}'::uuid, '${PLAT_DRILL_EMAIL}');" >/dev/null
    rehearsal_psql "SELECT platform_user_update_credentials('${PLAT_BOOTSTRAP_ID}'::uuid, '${PLAT_DRILL_HASH}', '${PLAT_DRILL_TOTP_SECRET}', true, false);" >/dev/null
    local mfa code
    mfa="$(curl -sS -X POST "$API/api/v1/auth/platform/login" -H 'Content-Type: application/json' \
        -d "{\"email\":\"${PLAT_DRILL_EMAIL}\",\"password\":\"${PLAT_DRILL_PASSWORD}\"}" | jq -r '.token // empty')"
    [[ -n "$mfa" ]] || { echo ""; return 1; }
    code="$(totp_code "$PLAT_DRILL_TOTP_SECRET")"
    curl -sS -X POST "$API/api/v1/auth/platform/login/mfa-verify" -H 'Content-Type: application/json' \
        -H "Authorization: Bearer $mfa" -d "{\"code\":\"${code}\"}" | jq -r '.token // empty'
}
tenant_login() {  # $1 slug $2 email $3 password -> access token (plain login; empty if MFA required)
    curl -sS -X POST "$API/api/v1/auth/login" -H 'Content-Type: application/json' \
        -d "{\"tenantSlug\":\"$1\",\"email\":\"$2\",\"password\":\"$3\"}" | jq -r '.accessToken // empty'
}
probe_code() {  # $1 token -> HTTP code of an authenticated DB-backed read
    curl -sS -o /dev/null -w '%{http_code}' "$API/api/v1/shelters" -H "Authorization: Bearer $1"
}
if [[ $FAIL -eq 0 ]]; then
    command -v python3 >/dev/null || fail "STEP_8.11_PREREQ" "python3 is required to compute TOTP codes"
fi
if [[ $FAIL -eq 0 ]]; then
    DRILL_TENANT_ID="$(rehearsal_psql "SELECT id FROM tenant WHERE slug='dev-coc' LIMIT 1;")"
    [[ -n "$DRILL_TENANT_ID" ]] || fail "STEP_8.11_TENANT" "dev-coc tenant not seeded"
fi
if [[ $FAIL -eq 0 ]]; then
    KID_T1="$(tenant_login dev-coc outreach@dev.fabt.org admin123)"
    [[ -n "$KID_T1" ]] || fail "STEP_8.11_LOGIN" "could not mint a generation-1 token"
fi
if [[ $FAIL -eq 0 ]]; then
    KID1="$(jwt_kid_of "$KID_T1")"; [[ -n "$KID1" ]] || fail "STEP_8.11_KID" "token has no kid header"
    GEN1="$(rehearsal_psql "SELECT generation FROM kid_to_tenant_key WHERE kid='${KID1}'::uuid;")"
    log "  pre-rotation token kid resolves to generation ${GEN1:-?}"
    PLAT_TOKEN="$(platform_login || true)"
    [[ -n "$PLAT_TOKEN" ]] || fail "STEP_8.11_PLATFORM_LOGIN" "platform-operator login (password + TOTP) failed — see platform login endpoints"
fi
if [[ $FAIL -eq 0 ]]; then
    rot_code="$(curl -sS -o "$ARTIFACT_DIR/step-8.11-rotate.json" -w '%{http_code}' -X POST \
        "$API/api/v1/admin/tenants/${DRILL_TENANT_ID}/rotate-jwt-key" \
        -H "Authorization: Bearer $PLAT_TOKEN" -H "X-Platform-Justification: $PLAT_JUSTIFICATION")"
    [[ "$rot_code" == "202" ]] && ok "  rotation endpoint accepted (HTTP 202): $(jq -c '{oldGeneration,newGeneration,revokedKidCount}' "$ARTIFACT_DIR/step-8.11-rotate.json")" \
        || fail "STEP_8.11_ROTATE" "rotate-jwt-key returned HTTP $rot_code — see $ARTIFACT_DIR/step-8.11-rotate.json"
fi
if [[ $FAIL -eq 0 ]]; then
    c1="$(probe_code "$KID_T1")"
    [[ "$c1" == "401" ]] && ok "  old-generation token rejected immediately (HTTP $c1, revocation)" \
        || fail "STEP_8.11_OLD_TOKEN" "old-generation token still accepted after rotation (HTTP $c1)"
fi
if [[ $FAIL -eq 0 ]]; then
    KID_T2="$(tenant_login dev-coc outreach@dev.fabt.org admin123)"
    KID2="$(jwt_kid_of "$KID_T2")"
    GEN2="$(rehearsal_psql "SELECT generation FROM kid_to_tenant_key WHERE kid='${KID2}'::uuid;")"
    [[ -n "$KID2" && "$KID2" != "$KID1" && "$GEN2" == "$((GEN1 + 1))" ]] \
        && ok "  new token carries a NEW kid resolving to generation $GEN2 (was $GEN1)" \
        || fail "STEP_8.11_NEW_KID" "new token kid/generation wrong: kid-changed=$([[ "$KID2" != "$KID1" ]] && echo yes || echo no) gen=$GEN2 expected=$((GEN1 + 1))"
    c2="$(probe_code "$KID_T2")"
    [[ "$c2" == "200" ]] && ok "  new-generation token validates (HTTP $c2)" \
        || fail "STEP_8.11_NEW_TOKEN" "new-generation token rejected (HTTP $c2)"
fi
if [[ $FAIL -eq 0 ]]; then
    # Grace rule: age the retired generation past fabt.jwt.kid-grace (7 d) and prune its revocation row,
    # exactly the state the daily JwtRevocationPruneScheduler leaves behind. Caches (kid resolution 1 h,
    # revoked-kid 1 min) are cleared by recreating the backend — the drill cannot evict them from outside.
    rehearsal_psql "BEGIN; SELECT set_config('app.tenant_id', '${DRILL_TENANT_ID}', true);
        UPDATE tenant_key_material SET rotated_at = clock_timestamp() - INTERVAL '8 days',
               created_at = clock_timestamp() - INTERVAL '8 days 1 minute'
         WHERE tenant_id='${DRILL_TENANT_ID}'::uuid AND generation=${GEN1} AND active=FALSE;
        DELETE FROM jwt_revocations WHERE kid='${KID1}'::uuid; COMMIT;" >/dev/null \
        || fail "STEP_8.11_AGE" "could not age generation ${GEN1} / prune its revocation"
fi
if [[ $FAIL -eq 0 ]]; then
    before_grace="$(rehearsal_psql "SELECT count(*) FROM audit_events WHERE action='JWT_KID_PAST_GRACE';")"
    rehearsal_compose up -d --force-recreate backend >>"$ARTIFACT_DIR/step-8.11.log" 2>&1 || fail "STEP_8.11_RECREATE" "backend recreate failed"
fi
if [[ $FAIL -eq 0 ]]; then
    jwt_drill_wait_backend "kid-grace" || fail "STEP_8.11_HEALTH" "backend not UP within 180s after recreate"
fi
if [[ $FAIL -eq 0 ]]; then
    c3="$(probe_code "$KID_T1")"
    after_grace="$(rehearsal_psql "SELECT count(*) FROM audit_events WHERE action='JWT_KID_PAST_GRACE';")"
    [[ "$c3" == "401" && "${after_grace:-0}" -gt "${before_grace:-0}" ]] \
        && ok "  retired-generation token rejected after grace with NO revocation row (HTTP $c3; JWT_KID_PAST_GRACE audit +$((after_grace - before_grace)))" \
        || fail "STEP_8.11_GRACE" "post-grace token not rejected by the grace rule (HTTP $c3, audit before=$before_grace after=$after_grace)"
    c4="$(probe_code "$KID_T2")"
    [[ "$c4" == "200" ]] && ok "  active-generation token still validates after recreate (HTTP $c4)" \
        || fail "STEP_8.11_ACTIVE" "active-generation token rejected after recreate (HTTP $c4)"
fi
unset KID_T1 KID_T2 PLAT_TOKEN
if [[ $FAIL -eq 0 ]]; then
    ok "Step 8.11: per-tenant JWT kid-rotation drill PASSED (real key change, immediate revocation, post-grace rejection)"
fi
[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 8.11b: platform signing-key rotation drill (platform-jwt-key-rotation-tooling / #215) ──
# Proves, with a real platform-operator session against the rehearsal stack:
#   - a routine rotation makes generation N+1 active and leaves exactly one active row
#   - the token from before still works (retired key inside its window)
#   - a new sign-in is signed by the new kid
#   - an immediate rotation refuses every earlier token at once and erases retired key bytes
#   - both rotations left an outcome row in the audit log
log "=== Step 8.11b: platform signing-key rotation drill (#215) ==="
[[ "$ENV_FILE" == *.rehearsal ]] \
    || fail "STEP_8.11B_GUARD" "drill REFUSES to run against non-rehearsal env: $ENV_FILE"
plat_me_code() {  # $1 platform token -> HTTP code of the platform "who am I" endpoint
    curl -sS -o /dev/null -w '%{http_code}' "$API/api/v1/auth/platform/me" -H "Authorization: Bearer $1"
}
plat_rotate() {  # $1 token $2 body $3 artifact name -> HTTP code
    curl -sS -o "$ARTIFACT_DIR/$3" -w '%{http_code}' -X POST "$API/api/v1/platform/key-material/rotate" \
        -H "Authorization: Bearer $1" -H "X-Platform-Justification: $PLAT_JUSTIFICATION" \
        -H 'Content-Type: application/json' -d "$2"
}
if [[ $FAIL -eq 0 ]]; then
    PK_T1="$(platform_login || true)"
    [[ -n "$PK_T1" ]] || fail "STEP_8.11B_LOGIN" "platform-operator login failed"
fi
if [[ $FAIL -eq 0 ]]; then
    PK_KID1="$(jwt_kid_of "$PK_T1")"
    PK_GEN1="$(rehearsal_psql "SELECT generation FROM platform_key_material WHERE kid='${PK_KID1}' AND active;")"
    [[ -n "$PK_GEN1" ]] || fail "STEP_8.11B_KID" "the sign-in token's kid is not the active platform generation"
    pk_audit_before="$(rehearsal_psql "SELECT count(*) FROM audit_events WHERE action='PLATFORM_SIGNING_KEY_ROTATED';")"
fi
if [[ $FAIL -eq 0 ]]; then
    c="$(plat_rotate "$PK_T1" '{}' step-8.11b-rotate.json)"
    [[ "$c" == "200" && "$(jq -r '.newGeneration' "$ARTIFACT_DIR/step-8.11b-rotate.json")" == "$((PK_GEN1 + 1))" ]] \
        && ok "  routine rotation accepted: $(jq -c '{oldGeneration,newGeneration,immediate}' "$ARTIFACT_DIR/step-8.11b-rotate.json")" \
        || fail "STEP_8.11B_ROTATE" "rotate returned HTTP $c or the wrong generation — see $ARTIFACT_DIR/step-8.11b-rotate.json"
    grep -qiE 'key_bytes|keyBytes' "$ARTIFACT_DIR/step-8.11b-rotate.json" \
        && fail "STEP_8.11B_LEAK" "the rotation response mentions key bytes"
fi
if [[ $FAIL -eq 0 ]]; then
    active_rows="$(rehearsal_psql "SELECT count(*) FROM platform_key_material WHERE active;")"
    [[ "$active_rows" == "1" ]] && ok "  exactly one active generation" \
        || fail "STEP_8.11B_ACTIVE" "platform_key_material has $active_rows active rows"
    c="$(plat_me_code "$PK_T1")"
    [[ "$c" == "200" ]] && ok "  token from before the rotation still accepted inside its window (HTTP $c)" \
        || fail "STEP_8.11B_WINDOW" "token signed by the retired key was refused inside its window (HTTP $c)"
fi
if [[ $FAIL -eq 0 ]]; then
    PK_T2="$(platform_login || true)"
    PK_KID2="$(jwt_kid_of "$PK_T2")"
    [[ -n "$PK_KID2" && "$PK_KID2" != "$PK_KID1" && "$PK_KID2" == "$(jq -r '.newKid' "$ARTIFACT_DIR/step-8.11b-rotate.json")" ]] \
        && ok "  new sign-in is signed by the new kid" \
        || fail "STEP_8.11B_NEW_KID" "new sign-in token does not carry the new kid"
fi
if [[ $FAIL -eq 0 ]]; then
    c="$(plat_rotate "$PK_T2" '{"immediate": true}' step-8.11b-rotate-immediate.json)"
    [[ "$c" == "200" && "$(jq -r '.immediate' "$ARTIFACT_DIR/step-8.11b-rotate-immediate.json")" == "true" ]] \
        && ok "  immediate rotation accepted" \
        || fail "STEP_8.11B_IMMEDIATE" "immediate rotate returned HTTP $c — see $ARTIFACT_DIR/step-8.11b-rotate-immediate.json"
fi
if [[ $FAIL -eq 0 ]]; then
    c1="$(plat_me_code "$PK_T1")"; c2="$(plat_me_code "$PK_T2")"
    [[ "$c1" == "401" && "$c2" == "401" ]] \
        && ok "  every earlier token refused at once (HTTP $c1 and $c2)" \
        || fail "STEP_8.11B_REFUSE" "an earlier token was still accepted after an immediate rotation (HTTP $c1, $c2)"
    kept="$(rehearsal_psql "SELECT count(*) FROM platform_key_material WHERE NOT active AND octet_length(key_bytes) > 0;")"
    [[ "$kept" == "0" ]] && ok "  retired generations hold no key bytes" \
        || fail "STEP_8.11B_ERASE" "$kept retired generation(s) still hold key bytes"
fi
if [[ $FAIL -eq 0 ]]; then
    PK_T3="$(platform_login || true)"
    c="$(plat_me_code "$PK_T3")"
    [[ "$c" == "200" ]] && ok "  sign-in after the immediate rotation works (HTTP $c)" \
        || fail "STEP_8.11B_AFTER" "sign-in after the immediate rotation failed (HTTP $c)"
    pk_audit_after="$(rehearsal_psql "SELECT count(*) FROM audit_events WHERE action='PLATFORM_SIGNING_KEY_ROTATED';")"
    [[ "$((pk_audit_after - pk_audit_before))" == "2" ]] && ok "  two rotations, two audit rows" \
        || fail "STEP_8.11B_AUDIT" "expected 2 new PLATFORM_SIGNING_KEY_ROTATED audit rows, found $((pk_audit_after - pk_audit_before))"
fi
unset PK_T1 PK_T2 PK_T3
if [[ $FAIL -eq 0 ]]; then
    ok "Step 8.11b: platform signing-key rotation drill PASSED (routine with window, immediate with none, audited)"
fi
[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 8.12: Edge identity + rate-limit drill (edge-identity-and-rate-limits) ─
# Proves, against the rehearsal nginx with enforcement ON:
#   - the laptop's requests arrive from the pinned compose subnet (preflight)
#   - the rendered templates validate and set_real_ip_from == FABT_NGINX_TRUSTED_PROXY_CIDR
#   - a forged X-Real-IP from an UNTRUSTED peer (second network) is ignored; from the
#     trusted peer it is honoured and distinct addresses get independent buckets
#   - authenticated requests are not counted in api_anon; minted tokens cannot escape api_addr
#   - api_global actually counts (DELAYED/REJECTED + error-log attribution); it was an empty-key no-op once
#   - a rejection is JSON 429 with Retry-After + security headers; error log names the zone
#   - the backend sees the forwarded address (per-IP referral counter) and the forwarded
#     protocol (Secure session cookie): X-Forwarded-Proto pass-through through the valve
# A laptop cannot reach production rates, so the frontend is recreated with small drill
# rates first and restored to .env.rehearsal afterwards (this also exercises the env-flip
# mechanism prod uses to leave dry-run). All drill traffic uses forged 203.0.113.x
# addresses so the gateway's own buckets stay clean for Step 10.
log "=== Step 8.12: Edge identity + rate-limit drill ==="
[[ "$ENV_FILE" == *.rehearsal ]] || fail "STEP_8.12_GUARD" "Step 8.12 refuses to run against a non-.rehearsal env file"
NGX="http://localhost:18081"
FE_CONTAINER="$(docker ps --filter "name=fabt-rehearsal-frontend" --format '{{.Names}}' | head -1)"
METRICS="http://localhost:19091/actuator/prometheus"
edge_last_log() { docker logs "$FE_CONTAINER" 2>/dev/null | grep ' lr=' | tail -1; }
edge_in_cidr() {  # $1 ip $2 cidr -> 0 if inside
    "${EDGE_PY:-$(command -v python3 || command -v python)}" -c 'import ipaddress,sys; sys.exit(0 if ipaddress.ip_address(sys.argv[1]) in ipaddress.ip_network(sys.argv[2], strict=False) else 1)' "$1" "$2"
}
edge_recreate_frontend() {  # $1 label; env overrides exported by caller (shell env beats --env-file in compose)
    rehearsal_compose up -d --no-deps --force-recreate frontend >>"$LOG" 2>&1 || fail "EDGE_RECREATE" "frontend recreate failed ($1)"
    for _ in $(seq 1 40); do curl -sf -o /dev/null "$NGX/api/v1/version" 2>/dev/null && return 0; sleep 1; done
    fail "EDGE_RECREATE_READY" "frontend not serving after recreate ($1)"
}
edge_rendered() {  # $1 regex -> matching lines of the rendered rate-limit conf
    docker exec "$FE_CONTAINER" sh -c "grep -E '$1' /etc/nginx/conf.d/00-rate-limit.conf" 2>/dev/null
}
edge_assert_peer() {  # $1 label — the laptop's requests must enter from the trusted (default-network) gateway.
    # Run after EVERY frontend recreate: a container on two networks gets its published port routed in
    # via whichever gateway Docker picks (run-2 lesson: 172.29.0.1 after the drill recreate).
    curl -s -o /dev/null "$NGX/api/v1/version"
    local peer; peer="$(edge_last_log | grep -oE 'peer=[0-9a-f.:]+' | cut -d= -f2)"
    if [[ -n "$peer" ]] && edge_in_cidr "$peer" "$FABT_NGINX_TRUSTED_PROXY_CIDR"; then
        ok "  Peer check ($1): laptop requests arrive from $peer (inside $FABT_NGINX_TRUSTED_PROXY_CIDR)"
    else
        fail "EDGE_PREFLIGHT" "($1) laptop requests arrive from '$peer', outside FABT_NGINX_TRUSTED_PROXY_CIDR=$FABT_NGINX_TRUSTED_PROXY_CIDR (frontend on a second network? the overlay must attach ONLY default)"
    fi
}
if [[ -z "$FE_CONTAINER" ]]; then
    fail "EDGE_NO_FRONTEND" "Could not find rehearsal frontend container"
else
    # a. preflight: our own address as the container sees it must be inside the trusted subnet
    edge_assert_peer "preflight"

    # b. rendered config validates and matches env
    if docker exec "$FE_CONTAINER" nginx -t >>"$LOG" 2>&1; then ok "  nginx -t passes in the rehearsal frontend"; else fail "EDGE_NGINX_T" "nginx -t failed in the rehearsal frontend"; fi
    RENDERED_CIDR="$(edge_rendered '^set_real_ip_from' | awk '{print $2}' | tr -d ';')"
    [[ "$RENDERED_CIDR" == "$FABT_NGINX_TRUSTED_PROXY_CIDR" ]] && ok "  Rendered set_real_ip_from == $RENDERED_CIDR" \
        || fail "EDGE_RENDER" "Rendered set_real_ip_from '$RENDERED_CIDR' != env '$FABT_NGINX_TRUSTED_PROXY_CIDR'"
    edge_rendered '^limit_req_dry_run' | grep ' off;' >/dev/null \
        && ok "  Dry-run OFF in rehearsal (real 429s)" || fail "EDGE_DRYRUN" "Rehearsal frontend is not enforcing (FABT_NGINX_LIMIT_REQ_DRY_RUN must be off in .env.rehearsal)"

    # c. untrusted peer: one-shot curl on the second network; the frontend keeps the peer address
    #    The frontend joins the untrusted network ONLY for this probe (a permanent second network makes
    #    Docker route the published port in via either gateway, which breaks every forged-header scenario).
    UNTRUSTED_NET="${COMPOSE_PROJECT}_untrusted"
    docker network inspect "$UNTRUSTED_NET" >/dev/null 2>&1 || docker network create --subnet 172.29.0.0/24 "$UNTRUSTED_NET" >>"$LOG" 2>&1 \
        || warn "  could not create $UNTRUSTED_NET (172.29.0.0/24 in use on this laptop?); see log"
    docker network connect --alias frontend "$UNTRUSTED_NET" "$FE_CONTAINER" >>"$LOG" 2>&1 || warn "  could not attach $UNTRUSTED_NET to the frontend; see log"
    docker run --rm --network "$UNTRUSTED_NET" curlimages/curl:8.11.1 -s -o /dev/null -H 'X-Real-IP: 203.0.113.7' http://frontend/api/v1/version >>"$LOG" 2>&1 \
        || warn "  untrusted-peer probe could not run (network $UNTRUSTED_NET / image pull); see log"
    docker network disconnect "$UNTRUSTED_NET" "$FE_CONTAINER" >>"$LOG" 2>&1 || warn "  could not detach $UNTRUSTED_NET from the frontend; see log"
    docker network rm "$UNTRUSTED_NET" >>"$LOG" 2>&1 || true
    UNTRUSTED_CLIENT="$(edge_last_log | awk '{print $1}')"
    if [[ -n "$UNTRUSTED_CLIENT" && "$UNTRUSTED_CLIENT" != "203.0.113.7" ]] && ! edge_in_cidr "$UNTRUSTED_CLIENT" "$FABT_NGINX_TRUSTED_PROXY_CIDR"; then
        ok "  Untrusted peer: forged X-Real-IP ignored, logged client=$UNTRUSTED_CLIENT"
    else
        fail "EDGE_UNTRUSTED_PEER" "Forged X-Real-IP from an untrusted peer was honoured or probe missing (client='$UNTRUSTED_CLIENT')"
    fi

    # d. drill rates: recreate the frontend with small limits (restored in l.)
    export FABT_NGINX_RATE_API_ANON=60r/m  FABT_NGINX_BURST_API_ANON=3
    export FABT_NGINX_RATE_API_ADDR=60r/m  FABT_NGINX_BURST_API_ADDR=20
    export FABT_NGINX_RATE_AUTH_IP=60r/m   FABT_NGINX_BURST_AUTH_IP=2
    # api_global stays far above the per-key zones (100r/s): at a low global rate the DELAY semantic
    # paces every sequential request to 1/s and the per-key bursts can never be observed (run-1 lesson).
    export FABT_NGINX_RATE_API_GLOBAL=6000r/m FABT_NGINX_BURST_API_GLOBAL=8
    export FABT_NGINX_RATE_PUBLIC_API=600r/m FABT_NGINX_BURST_PUBLIC_API=100
    edge_recreate_frontend "drill rates"
    FE_CONTAINER="$(docker ps --filter "name=fabt-rehearsal-frontend" --format '{{.Names}}' | head -1)"
    edge_rendered 'zone=api_anon' | grep 'rate=60r/m' >/dev/null \
        && ok "  Drill rates rendered (api_anon 60r/m)" || fail "EDGE_DRILL_RENDER" "Drill rate not rendered after recreate"
    edge_assert_peer "after drill recreate"
    TOKEN="$(jwt_drill_login)"
    [[ -n "$TOKEN" ]] || fail "EDGE_TOKEN" "could not obtain a bearer token for the drill"
    edge_get() {  # $1 forged ip, $2 path, rest: extra curl args -> http code
        curl -s -o /dev/null -w '%{http_code}' -H "X-Real-IP: $1" "${@:3}" "$NGX$2"
    }
    # A burst has to reach nginx faster than its bucket refills. One curl process per request does not promise that
    # on a busy laptop (v0.70.0 run 1: 25 requests in 5 s), so one process sends them all in parallel.
    edge_burst() {  # $1 count, $2 forged ip, $3 path, rest: extra curl args -> space-separated http codes
        local args=() i
        for i in $(seq 1 "$1"); do args+=(--next -s -o /dev/null -w '%{http_code} ' -H "X-Real-IP: $2" "${@:4}" "$NGX$3"); done
        curl --parallel --parallel-immediate --parallel-max "$1" "${args[@]:1}" 2>>"$LOG" || true
    }

    # e. independent anonymous buckets: .1 and .2 alternate, 3 each (burst 3 at 1/s) -> no 429
    CODES=""; for _ in 1 2 3; do CODES+="$(edge_get 203.0.113.1 /api/v1/shelters) $(edge_get 203.0.113.2 /api/v1/shelters) "; done
    [[ "$CODES" != *429* ]] && ok "  Two trusted-peer addresses get independent anonymous buckets ($CODES)" \
        || fail "EDGE_INDEPENDENT_BUCKETS" "Alternating addresses were rate-limited together: $CODES"
    RECENT_CLIENTS="$(docker logs "$FE_CONTAINER" 2>/dev/null | grep ' lr=' | tail -6 | awk '{print $1}' | sort -u | tr '\n' ' ')"
    [[ "$RECENT_CLIENTS" == *203.0.113.1* && "$RECENT_CLIENTS" == *203.0.113.2* ]] \
        && ok "  Access log shows the forged trusted-peer addresses as the client ($RECENT_CLIENTS)" \
        || fail "EDGE_FORGED_NOT_HONOURED" "Forged X-Real-IP from the trusted peer was not applied; log clients: $RECENT_CLIENTS"

    sleep 1   # let every bucket drain to its base rate before the next scenario
    # f. anonymous exhaustion for .3, then a bearer request from .3 passes (api_anon does not count it)
    ANON="$(edge_burst 6 203.0.113.3 /api/v1/shelters)"
    [[ "$ANON" == *429* ]] && ok "  Anonymous burst from one address rejected ($ANON)" || fail "EDGE_ANON_LIMIT" "api_anon did not reject an anonymous burst: $ANON"
    BEARER_CODE="$(edge_get 203.0.113.3 /api/v1/shelters -H "Authorization: Bearer $TOKEN")"
    [[ "$BEARER_CODE" == "200" ]] && ok "  Bearer request from the exhausted address passes (api_anon skips bearer traffic)" \
        || fail "EDGE_BEARER_NOT_ANON" "Bearer request from an anon-exhausted address returned $BEARER_CODE"
    # the rejection shape: JSON ApiError + headers. The bucket leaks 1 request a second, and the bearer request above
    # takes long enough that the next anonymous request can pass (a 401 with no body: seen 2026-12-22, run 2 of
    # v0.68.0). So refill the bucket and keep the first response that is a 429.
    # Eight at once, each saving its own headers and body: requests sent one after another cannot outrun a
    # 1-a-second bucket on a machine that takes ~0.4 s to start curl (both v0.72.0 rehearsals, 2026-12-24,
    # got eight 401s and never saw the 429 this gate is about).
    REJ_HDRS=""
    REJ_ARGS=()
    for REJ_I in 1 2 3 4 5 6 7 8; do
        REJ_ARGS+=(--next -s -D "$ARTIFACT_DIR/edge-429-$REJ_I.hdr" -o "$ARTIFACT_DIR/edge-429-$REJ_I.json" -H 'X-Real-IP: 203.0.113.3' "$NGX/api/v1/shelters")
    done
    curl --parallel --parallel-immediate --parallel-max 8 "${REJ_ARGS[@]:1}" 2>>"$LOG" || true
    : > "$ARTIFACT_DIR/edge-429-body.json"
    for REJ_I in 1 2 3 4 5 6 7 8; do
        if tr -d '\r' < "$ARTIFACT_DIR/edge-429-$REJ_I.hdr" 2>/dev/null | grep -q '^HTTP/1.1 429'; then
            REJ_HDRS="$(tr -d '\r' < "$ARTIFACT_DIR/edge-429-$REJ_I.hdr")"
            cp "$ARTIFACT_DIR/edge-429-$REJ_I.json" "$ARTIFACT_DIR/edge-429-body.json"
            break
        fi
    done
    if echo "$REJ_HDRS" | grep -q '^HTTP/1.1 429' && echo "$REJ_HDRS" | grep -qi '^Retry-After:' && echo "$REJ_HDRS" | grep -qi '^Content-Security-Policy:' \
        && grep -q '"error":"rate_limited"' "$ARTIFACT_DIR/edge-429-body.json"; then
        ok "  429 contract: JSON rate_limited body, Retry-After, security headers"
    else
        fail "EDGE_429_SHAPE" "no 429 among eight parallel anonymous requests, or it lacks the JSON body / Retry-After / security headers (see $ARTIFACT_DIR/edge-429-*.hdr)"
    fi

    sleep 1   # let every bucket drain to its base rate before the next scenario
    # g. minted tokens do not escape api_addr (.4: 25 requests at once, each a different fake 3-segment token; burst 20)
    #    Not edge_burst: each request needs its own token.
    MINT_ARGS=(); for n in $(seq 1 25); do
        MINT_ARGS+=(--next -s -o /dev/null -w '%{http_code} ' -H 'X-Real-IP: 203.0.113.4' -H "Authorization: Bearer aaa.bbb.minted$n" "$NGX/api/v1/shelters")
    done
    MINT="$(curl --parallel --parallel-immediate --parallel-max 25 "${MINT_ARGS[@]:1}" 2>>"$LOG" || true)"
    [[ "$MINT" == *429* ]] && ok "  Minted bearer tokens hit the per-address ceiling (api_addr)" || fail "EDGE_API_ADDR" "25 minted-token requests from one address were never rejected: $MINT"
    docker logs "$FE_CONTAINER" 2>&1 | grep 'by zone "api_addr"' >/dev/null && ok "  error log attributes the rejection to zone api_addr" || warn "  no api_addr attribution line in the error log yet"

    sleep 1   # let every bucket drain to its base rate before the next scenario
    # h. auth path backstop: 6 bad logins from .5 (burst 2 at 1/s) -> 429 + zone auth_ip in the error log
    AUTH="$(edge_burst 6 203.0.113.5 /api/v1/auth/login -H 'Content-Type: application/json' -d '{"tenantSlug":"dev-coc","email":"nobody@dev.fabt.org","password":"wrong"}')"
    [[ "$AUTH" == *429* ]] && ok "  Login flood from one address rejected before the backend ($AUTH)" || fail "EDGE_AUTH_IP" "auth_ip did not reject a login flood: $AUTH"
    docker logs "$FE_CONTAINER" 2>&1 | grep 'by zone "auth_ip"' >/dev/null && ok "  error log attributes the rejection to zone auth_ip" || fail "EDGE_AUTH_IP_LOG" "no 'by zone \"auth_ip\"' line in the frontend error log"

    sleep 1   # let every bucket drain to its base rate before the next scenario
    # i. global zone counts: 40 concurrent requests from 8 addresses with one real token (100r/s burst 8, delayed) -> DELAYED/REJECTED + attribution
    #    One curl process with --parallel: 40 background curl processes spawn too slowly on Windows to
    #    exceed a 100r/s zone (run-2 lesson). 8 addresses x 5 so api_addr (burst 20) never fires first.
    EDGE_ARGS=(); for a in $(seq 20 27); do
        EDGE_ARGS+=(--next -s -o /dev/null -w '%{http_code}\n' -H "X-Real-IP: 203.0.113.$a" -H "Authorization: Bearer $TOKEN")
        for _ in 1 2 3 4 5; do EDGE_ARGS+=(-o /dev/null "$NGX/api/v1/shelters"); done   # -o binds per URL: without it URLs 2-5 of each group dump bodies into the codes file
    done
    curl --parallel --parallel-immediate --parallel-max 40 "${EDGE_ARGS[@]:1}" > "$ARTIFACT_DIR/edge-global-codes.txt" 2>>"$LOG" || true
    GLOBAL_429="$(grep -c '^429' "$ARTIFACT_DIR/edge-global-codes.txt" || true)"
    # nginx flushes error-log lines a beat after the responses are sent; v0.61.0 run 2 saw 29 x 429 with the
    # attribution lines landing between this grep and the evidence capture below. Poll briefly before failing.
    GLOBAL_ATTR=0; for _ in 1 2 3 4 5 6; do
        docker logs "$FE_CONTAINER" 2>&1 | grep -E 'by zone "api_global"' >/dev/null && { GLOBAL_ATTR=1; break; }; sleep 0.5
    done
    if [[ "${GLOBAL_429:-0}" -ge 1 && "$GLOBAL_ATTR" == 1 ]]; then
        ok "  api_global shapes a 40-request concurrent flood ($GLOBAL_429 x 429; error log attributes to api_global)"
    else
        # keep the evidence: which zone answered, and how the flood was paced (run-1 v0.60.0 lesson: the stack is gone by the time anyone reads the log)
        docker logs "$FE_CONTAINER" 2>&1 | grep -E 'limiting requests|delaying request' | tail -40 > "$ARTIFACT_DIR/edge-global-zone-lines.txt" || true
        docker logs "$FE_CONTAINER" 2>/dev/null | grep ' lr=' | tail -45 | awk '{print $1, $NF}' | sort | uniq -c > "$ARTIFACT_DIR/edge-global-access-tail.txt" || true
        fail "EDGE_API_GLOBAL" "a 40-request concurrent flood produced $GLOBAL_429 x 429 / no api_global attribution (empty-key regression?) — zone lines in $ARTIFACT_DIR/edge-global-zone-lines.txt, lr= tail in edge-global-access-tail.txt"
    fi

    # j. backend sees the forwarded address: a DV referral created via nginx with X-Real-IP 203.0.113.9
    #    increments fabt_dv_referrals_created_total{source_ip="203.0.113.9"} (ClientIpResolver == getRemoteAddr after the valve)
    DVO_TOKEN="$(curl -sS -X POST "$NGX/api/v1/auth/login" -H 'X-Real-IP: 203.0.113.9' -H 'Content-Type: application/json' \
        -d '{"tenantSlug":"dev-coc","email":"dv-outreach@dev.fabt.org","password":"admin123"}' | jq -r '.accessToken // empty')"
    DV_SHELTER="$(curl -sS -H "Authorization: Bearer $DVO_TOKEN" -H 'X-Real-IP: 203.0.113.9' "$NGX/api/v1/shelters?populationType=DV_SURVIVOR" | jq -r '[.[] | select(.shelter.dvShelter==true)][0].shelter.id // empty')"
    if [[ -n "$DVO_TOKEN" && -n "$DV_SHELTER" ]]; then
        REF_CODE="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$NGX/api/v1/dv-referrals" -H "Authorization: Bearer $DVO_TOKEN" -H 'X-Real-IP: 203.0.113.9' -H 'Content-Type: application/json' \
            -d "{\"shelterId\":\"$DV_SHELTER\",\"populationType\":\"DV_SURVIVOR\",\"householdSize\":1,\"urgency\":\"URGENT\",\"callbackNumber\":\"919-555-0812\"}")"
        curl -s "$METRICS" | grep -E '^fabt_dv_referrals' > "$ARTIFACT_DIR/edge-referral-metrics.txt" || true
        if [[ "$REF_CODE" == "201" ]] && grep -qE '^fabt_dv_referrals(_created)?_total\{.*source_ip="203.0.113.9"' "$ARTIFACT_DIR/edge-referral-metrics.txt"; then
            ok "  Backend records the forwarded client address (referral counter source_ip=203.0.113.9)"
        else
            fail "EDGE_BACKEND_ADDR" "referral create returned $REF_CODE or counter lacks source_ip=203.0.113.9 (valve not trusting FABT_TRUSTED_PROXY_CIDR?) — see $ARTIFACT_DIR/edge-referral-metrics.txt"
        fi
    else
        fail "EDGE_BACKEND_ADDR_SETUP" "could not log in dv-outreach or find a DV shelter via nginx"
    fi
    # j2. audit row carries the forwarded address: UserController.changeStatus records getRemoteAddr on
    #     USER_DEACTIVATED. Create a throwaway user as the dev-coc admin via nginx with X-Real-IP 203.0.113.10
    #     and deactivate it; the audit row must carry 203.0.113.10.
    ADM_TOKEN="$(curl -sS -X POST "$NGX/api/v1/auth/login" -H 'X-Real-IP: 203.0.113.10' -H 'Content-Type: application/json' \
        -d '{"tenantSlug":"dev-coc","email":"admin@dev.fabt.org","password":"admin123"}' | jq -r '.accessToken // empty')"
    THROWAWAY_EMAIL="e2e-edge-drill-$(date -u +%H%M%S)@dev.fabt.org"
    THROWAWAY_ID="$(curl -sS -X POST "$NGX/api/v1/users" -H "Authorization: Bearer $ADM_TOKEN" -H 'X-Real-IP: 203.0.113.10' -H 'Content-Type: application/json' \
        -d "{\"email\":\"$THROWAWAY_EMAIL\",\"displayName\":\"Edge Drill\",\"password\":\"Drill-Passw0rd-$(date +%s)\",\"roles\":[\"OUTREACH\"]}" | jq -r '.id // empty')"
    if [[ -n "$ADM_TOKEN" && -n "$THROWAWAY_ID" ]]; then
        curl -sS -o /dev/null -X PATCH "$NGX/api/v1/users/$THROWAWAY_ID/status" -H "Authorization: Bearer $ADM_TOKEN" -H 'X-Real-IP: 203.0.113.10' -H 'Content-Type: application/json' -d '{"status":"DEACTIVATED"}'
        AUDIT_IP_ROWS="$(rehearsal_psql "SELECT count(*) FROM audit_events WHERE ip_address = '203.0.113.10';" | tr -d ' ')"
        [[ "${AUDIT_IP_ROWS:-0}" -ge 1 ]] && ok "  Audit row carries the forwarded client address (ip_address=203.0.113.10, $AUDIT_IP_ROWS row(s))" \
            || fail "EDGE_AUDIT_IP" "no audit_events row with ip_address=203.0.113.10 after a user deactivation via nginx"
    else
        fail "EDGE_AUDIT_IP_SETUP" "could not log in admin@dev.fabt.org or create a throwaway user via nginx (token=${ADM_TOKEN:+set} id='$THROWAWAY_ID')"
    fi
    docker logs fabt-rehearsal-backend 2>&1 | grep "RemoteIpValve installed=true" >/dev/null && ok "  Backend startup logged RemoteIpValve installed=true" || fail "EDGE_VALVE_LOG" "backend did not log RemoteIpValve installed=true"

    # k. forwarded protocol: Spring Security's HSTS writer emits Strict-Transport-Security only when
    #    request.isSecure(), which the valve derives from X-Forwarded-Proto; the container nginx does not
    #    add that header itself. (The OAuth2 authorize path is not routed by nginx and its redirect_uri is
    #    the unexpanded '{baseUrl}' template — #233 — so it cannot serve as the probe.)
    HSTS_WITH="$(curl -s -D - -o /dev/null -H 'X-Real-IP: 203.0.113.12' -H 'X-Forwarded-Proto: https' "$NGX/api/v1/version" | grep -ci '^strict-transport-security:' || true)"   # || true: grep -c exits 1 on zero matches and set -e would kill the run (run-4 lesson)
    HSTS_WITHOUT="$(curl -s -D - -o /dev/null -H 'X-Real-IP: 203.0.113.12' "$NGX/api/v1/version" | grep -ci '^strict-transport-security:' || true)"   # || true: grep -c exits 1 on zero matches and set -e would kill the run (run-4 lesson)
    if [[ "$HSTS_WITH" -ge 1 && "$HSTS_WITHOUT" -eq 0 ]]; then
        ok "  X-Forwarded-Proto passes through nginx and the valve (HSTS present only with proto=https)"
    else
        fail "EDGE_PROTO" "HSTS with X-Forwarded-Proto=https: $HSTS_WITH, without: $HSTS_WITHOUT (expected 1 / 0; pass-through or valve protocol-header broken)"
    fi
    # k2. Permissions-Policy (location-and-map L4): the site's own pages may ask for the device's location
    #     (bed search) and its microphone (chat voice input, #342)
    #     and nothing else may. No other site may use either. Both the static page (nginx) and an API path (Spring, behind nginx) say so.
    for PP_PATH in / /api/v1/version; do
        PP="$(curl -s -D - -o /dev/null -H 'X-Real-IP: 203.0.113.13' "$NGX$PP_PATH" | tr -d '\r' | grep -i '^permissions-policy:' || true)"
        if [[ "$(printf '%s\n' "$PP" | grep -c .)" -eq 1 ]] && printf '%s' "$PP" | grep -q 'geolocation=(self), microphone=(self), camera=()'; then
            ok "  Permissions-Policy on $PP_PATH: geolocation=(self), microphone=(self), camera=() (one header)"
        else
            fail "EDGE_PERMISSIONS_POLICY" "$PP_PATH sent '$PP' (expected exactly one header with geolocation=(self), microphone=(self), camera=())"
        fi
    done
    # l. restore the .env.rehearsal rates and re-assert the rendered file
    unset FABT_NGINX_RATE_API_ANON FABT_NGINX_BURST_API_ANON FABT_NGINX_RATE_API_ADDR FABT_NGINX_BURST_API_ADDR \
          FABT_NGINX_RATE_AUTH_IP FABT_NGINX_BURST_AUTH_IP FABT_NGINX_RATE_API_GLOBAL FABT_NGINX_BURST_API_GLOBAL \
          FABT_NGINX_RATE_PUBLIC_API FABT_NGINX_BURST_PUBLIC_API
    set -a; source "$ENV_FILE"; set +a
    edge_recreate_frontend "restore"
    FE_CONTAINER="$(docker ps --filter "name=fabt-rehearsal-frontend" --format '{{.Names}}' | head -1)"
    if edge_rendered 'zone=api_anon' | grep 'rate=60r/m' >/dev/null; then
        fail "EDGE_RESTORE" "drill rates still rendered after restore"
    else
        ok "  Rehearsal rates restored (rendered file re-asserted); fresh container, clean buckets for Step 10"
    fi
fi
if [[ $FAIL -eq 0 ]]; then
    ok "Step 8.12: Edge identity + rate-limit drill PASSED (realip trust, forged address honoured only from the trusted peer, api_anon/api_addr/auth_ip/api_global, 429 contract, forwarded address + protocol at the backend)"
fi
[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 8.14: Per-account login-throttle drill (auth-brute-force-and-refresh-rotation / #247) ──
# Proves, through the rehearsal nginx with forged trusted-peer addresses (Step 8.12 established
# that X-Real-IP from the compose gateway is honoured):
#   - five wrong passwords from five DIFFERENT addresses are each the generic 401: counting is
#     per account, not per address
#   - the sixth attempt with the CORRECT password inside the 5 s cooldown is refused with the same
#     body and is not counted (best-effort timing: a laptop that misses the window warns, not fails)
#   - failed_login_count = 5 as the DB owner under the tenant binding; the LOGIN_COOLDOWN_STARTED
#     audit row carries the forged address; the cooldown counter is exported
#   - an admin reset clears the state and the new password logs in
# A disposable user keeps every seed account (Step 10 smoke) out of cooldown.
log "=== Step 8.14: Per-account login-throttle drill (#247) ==="
[[ "$ENV_FILE" == *.rehearsal ]] || fail "STEP_8.14_GUARD" "Step 8.14 refuses to run against a non-.rehearsal env file"
NGX="http://localhost:18081"
BE="http://localhost:18080"
METRICS="http://localhost:19091/actuator/prometheus"
AUTH_PY="${EDGE_PY:-$(command -v python3 || command -v python)}"
auth_login() {  # $1 base url, $2 forged client address, $3 email, $4 password -> "code|body"
    local out; out="$(curl -s -w '|%{http_code}' -X POST "$1/api/v1/auth/login" -H "X-Real-IP: $2" -H "X-Forwarded-For: $2" \
        -H 'Content-Type: application/json' -d "{\"tenantSlug\":\"dev-coc\",\"email\":\"$3\",\"password\":\"$4\"}")"
    echo "${out##*|}|${out%|*}"
}
auth_tenant_sql() {  # $1 sql -> last output line, run as the owner with the dev-coc tenant GUC bound (FORCE RLS applies to the owner too)
    rehearsal_psql "SELECT set_config('app.tenant_id', (SELECT id::text FROM tenant WHERE slug = 'dev-coc'), false); $1" | tail -1
}
auth_metric() {  # $1 exported series name -> summed value across label sets (0 if absent)
    curl -sf "$METRICS" 2>/dev/null | awk -v n="$1" 'index($0, n) == 1 && $0 !~ /^#/ {s += $NF} END {printf "%d", s}'
}
ADM_TOKEN="$(curl -sS -X POST "$NGX/api/v1/auth/login" -H 'X-Real-IP: 203.0.113.40' -H 'Content-Type: application/json' \
    -d '{"tenantSlug":"dev-coc","email":"admin@dev.fabt.org","password":"admin123"}' | jq -r '.accessToken // empty')"
THR_EMAIL="e2e-throttle-drill-$(date -u +%H%M%S)@dev.fabt.org"
THR_PASS="Drill-Throttle-Passw0rd-$(date +%s)"
THR_ID="$(curl -sS -X POST "$NGX/api/v1/users" -H "Authorization: Bearer $ADM_TOKEN" -H 'X-Real-IP: 203.0.113.40' -H 'Content-Type: application/json' \
    -d "{\"email\":\"$THR_EMAIL\",\"displayName\":\"Throttle Drill\",\"password\":\"$THR_PASS\",\"roles\":[\"OUTREACH\"]}" | jq -r '.id // empty')"
if [[ -z "$ADM_TOKEN" || -z "$THR_ID" ]]; then
    fail "THROTTLE_SETUP" "could not log in admin@dev.fabt.org or create the disposable user via nginx (token=${ADM_TOKEN:+set} id='$THR_ID')"
else
    # a. five wrong passwords from five addresses: all the generic 401 (per-account counting)
    T0=$(date +%s); CODES=""; BODIES_OK=1
    for a in 41 42 43 44 45; do
        R="$(auth_login "$NGX" "203.0.113.$a" "$THR_EMAIL" "wrong-$a")"
        CODES+="${R%%|*} "; [[ "${R#*|}" == '{"message":"Invalid credentials"}' ]] || BODIES_OK=0
    done
    [[ "$CODES" == "401 401 401 401 401 " && $BODIES_OK -eq 1 ]] && ok "  Five wrong passwords from five addresses: identical generic 401 ($CODES)" \
        || fail "THROTTLE_FIVE" "expected five identical generic 401s, got codes '$CODES' bodies_ok=$BODIES_OK"
    # b. sixth: the CORRECT password inside the 5 s cooldown is refused with the same body
    R6="$(auth_login "$NGX" "203.0.113.46" "$THR_EMAIL" "$THR_PASS")"; T6=$(( $(date +%s) - T0 ))
    if [[ "${R6%%|*}" == "401" && "${R6#*|}" == '{"message":"Invalid credentials"}' ]]; then
        ok "  Correct password during the cooldown refused with the generic body (t+${T6}s after the first failure)"
    elif [[ $T6 -ge 5 ]]; then
        warn "  Sixth attempt landed ${T6}s after the first failure (cooldown is 5 s): timing not provable on this laptop (got ${R6%%|*})"
    else
        fail "THROTTLE_SIXTH" "correct password inside the 5 s cooldown returned '${R6%%|*}' body '${R6#*|}'"
    fi
    # c. owner-side state and evidence
    THR_COUNT="$(auth_tenant_sql "SELECT failed_login_count FROM app_user WHERE id = '$THR_ID';" | tr -d ' ')"
    [[ "$THR_COUNT" == "5" ]] && ok "  failed_login_count = 5 as owner (the refused sixth attempt was not counted)" \
        || fail "THROTTLE_COUNT" "failed_login_count = '$THR_COUNT', expected 5"
    THR_AUDIT="$(auth_tenant_sql "SELECT count(*) FROM audit_events WHERE action = 'LOGIN_COOLDOWN_STARTED' AND target_user_id = '$THR_ID' AND ip_address = '203.0.113.45';" | tr -d ' ')"
    [[ "${THR_AUDIT:-0}" -ge 1 ]] && ok "  LOGIN_COOLDOWN_STARTED audit row carries the forged client address (203.0.113.45)" \
        || fail "THROTTLE_AUDIT" "no LOGIN_COOLDOWN_STARTED row for the drill user with ip_address=203.0.113.45"
    [[ "$(auth_metric fabt_auth_login_cooldown_count_total)" -ge 1 ]] && ok "  fabt_auth_login_cooldown_count_total exported (>= 1)" \
        || fail "THROTTLE_METRIC" "fabt_auth_login_cooldown_count_total absent or zero after a cooldown"
    # d. admin reset clears the state; the new password logs in
    THR_PASS2="Drill-Reset-Passw0rd-$(date +%s)"
    RESET_CODE="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$NGX/api/v1/users/$THR_ID/reset-password" -H "Authorization: Bearer $ADM_TOKEN" \
        -H 'X-Real-IP: 203.0.113.40' -H 'Content-Type: application/json' -d "{\"newPassword\":\"$THR_PASS2\"}")"
    R7="$(auth_login "$NGX" "203.0.113.47" "$THR_EMAIL" "$THR_PASS2")"
    THR_COUNT2="$(auth_tenant_sql "SELECT failed_login_count FROM app_user WHERE id = '$THR_ID';" | tr -d ' ')"
    [[ "$RESET_CODE" == "200" && "${R7%%|*}" == "200" && "$THR_COUNT2" == "0" ]] \
        && ok "  Admin reset clears the throttle (reset $RESET_CODE, login ${R7%%|*}, failed_login_count $THR_COUNT2)" \
        || fail "THROTTLE_RESET" "reset=$RESET_CODE login=${R7%%|*} failed_login_count='$THR_COUNT2' (expected 200 / 200 / 0)"
    THR_PASS="$THR_PASS2"
fi
if [[ $FAIL -eq 0 ]]; then
    ok "Step 8.14: Per-account login-throttle drill PASSED (per-account counting, generic refusal, owner-side evidence, admin reset clears)"
fi
[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 8.15: Volumetric backstop drill (bucket4j via the exposed backend port, #249) ─────────
# Talks to the backend port directly so the container nginx auth_ip zone cannot answer first; the
# laptop's requests enter from the compose gateway, which is inside FABT_TRUSTED_PROXY_CIDR, so a
# forged X-Forwarded-For becomes getRemoteAddr() through Tomcat's RemoteIpValve (the key bucket4j uses).
#   - FABT_BUCKET4J_ENABLED=true reached the container and the startup line says ACTIVE
#   - 25 successful logins from one address are never limited (tokens are consumed on 4xx/5xx only)
#   - 20 failures with a non-existent email from address A are 401; the 21st is the JSON 429 with
#     Retry-After; address B is still 401 (independent buckets)
log "=== Step 8.15: Volumetric backstop drill (bucket4j, #249) ==="
[[ "$ENV_FILE" == *.rehearsal ]] || fail "STEP_8.15_GUARD" "Step 8.15 refuses to run against a non-.rehearsal env file"
BE_CONTAINER="$(docker ps --filter "name=fabt-rehearsal-backend" --format '{{.Names}}' | head -1)"
if [[ -z "$BE_CONTAINER" || -z "$THR_ID" ]]; then
    fail "BACKSTOP_SETUP" "no rehearsal backend container or no drill user from Step 8.14"
else
    docker exec "$BE_CONTAINER" env 2>/dev/null | grep '^FABT_BUCKET4J_ENABLED=true$' >/dev/null && ok "  FABT_BUCKET4J_ENABLED=true reached the backend container" \
        || fail "BACKSTOP_ENV" "FABT_BUCKET4J_ENABLED is not 'true' inside the backend container (.env.rehearsal must set it; prod sets it in .env.prod + compose)"
    # `docker logs` is retried: v0.61.0 run 3 reported the line missing on a container whose RemoteIpValve
    # startup line had matched seconds earlier; the fail() capture above now keeps the log for diagnosis.
    BACKSTOP_LINE=0; for _ in 1 2 3 4 5 6; do
        docker logs "$BE_CONTAINER" 2>&1 | grep 'Rate-limit backstop: bucket4j ACTIVE' >/dev/null && { BACKSTOP_LINE=1; break; }; sleep 0.5
    done
    [[ "$BACKSTOP_LINE" == 1 ]] && ok "  Startup log states the backstop is ACTIVE" \
        || fail "BACKSTOP_LOG" "backend did not log 'Rate-limit backstop: bucket4j ACTIVE' (container $BE_CONTAINER; log captured in $ARTIFACT_DIR)"
    # a. 25 successes from one address: nothing consumed
    OKS=0; for _ in $(seq 1 25); do R="$(auth_login "$BE" 203.0.113.51 "$THR_EMAIL" "$THR_PASS")"; [[ "${R%%|*}" == "200" ]] && OKS=$((OKS + 1)); done
    [[ $OKS -eq 25 ]] && ok "  25 successful logins from one address were not limited (failures-only consumption)" \
        || fail "BACKSTOP_SUCCESSES" "only $OKS of 25 successful logins returned 200 (successes consuming tokens? post-execute-condition on the wrong YAML level)"
    # b. 20 failures from address A are 401, the 21st is the 429 contract
    FAILS=""; for _ in $(seq 1 20); do R="$(auth_login "$BE" 203.0.113.52 nobody-drill@dev.fabt.org wrong)"; FAILS+="${R%%|*} "; done
    HDRS="$(curl -s -D - -o "$ARTIFACT_DIR/backstop-429-body.json" -X POST "$BE/api/v1/auth/login" -H 'X-Forwarded-For: 203.0.113.52' \
        -H 'Content-Type: application/json' -d '{"tenantSlug":"dev-coc","email":"nobody-drill@dev.fabt.org","password":"wrong"}' | tr -d '\r')"
    if [[ "$FAILS" != *429* ]] && echo "$HDRS" | grep -q '^HTTP/1.1 429' && echo "$HDRS" | grep -qi '^Retry-After: 60' \
        && echo "$HDRS" | grep -qi '^X-Rate-Limit-Retry-After-Seconds:' && grep -q '"error":"rate_limited"' "$ARTIFACT_DIR/backstop-429-body.json"; then
        ok "  20 failures from one address were 401; the 21st is JSON 429 with Retry-After + X-Rate-Limit-Retry-After-Seconds"
    else
        fail "BACKSTOP_429" "first 20 codes '$FAILS'; 21st headers lacked 429 / Retry-After / retry-after-seconds or body lacked rate_limited (see $ARTIFACT_DIR/backstop-429-body.json)"
    fi
    # c. address B is independent
    RB="$(auth_login "$BE" 203.0.113.53 nobody-drill@dev.fabt.org wrong)"
    [[ "${RB%%|*}" == "401" ]] && ok "  A second address is still 401 (independent per-address buckets)" \
        || fail "BACKSTOP_INDEPENDENT" "address B returned ${RB%%|*} after address A was exhausted"
    # Not grep -q: it stops at the first match, curl then fails on the closed pipe, and pipefail reports a miss.
    curl -sf "$METRICS" 2>/dev/null | grep '^bucket4j_summary_rejected' >/dev/null && ok "  bucket4j_summary_rejected meter exported" \
        || warn "  bucket4j_summary_rejected meter not found in the scrape (starter meter name changed?)"
fi
if [[ $FAIL -eq 0 ]]; then
    ok "Step 8.15: Volumetric backstop drill PASSED (env passthrough, ACTIVE log, 25 successes free, 21st failure 429, independent addresses)"
fi
[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 8.16: Refresh-token rotation drill (#248) ──────────────────────────────────────────────
#   - a refresh returns a successor with a new jti in the same family
#   - replaying the consumed token within the 10 s leeway returns the SAME successor (no revocation)
#   - replaying it after 11 s is 401, the successor is 401 too (family revoked), the audit rows carry
#     the forged address, the reuse counter is exported, and the FabtRefreshTokenReuse warning email
#     reaches Mailpit (the rehearsal Prometheus scrapes with env=prod, same as production)
#   - logout is 204 and the token is then rejected
log "=== Step 8.16: Refresh-token rotation drill (#248) ==="
[[ "$ENV_FILE" == *.rehearsal ]] || fail "STEP_8.16_GUARD" "Step 8.16 refuses to run against a non-.rehearsal env file"
jwt_claim() {  # $1 token, $2 claim -> value (payload is base64url without padding)
    "$AUTH_PY" -c 'import base64,json,sys; p=sys.argv[1].split(".")[1]; p+="="*(-len(p)%4); print(json.loads(base64.urlsafe_b64decode(p)).get(sys.argv[2],""))' "$1" "$2"
}
rot_refresh() {  # $1 refresh token -> "code|body" via nginx from the drill address
    local out; out="$(curl -s -w '|%{http_code}' -X POST "$NGX/api/v1/auth/refresh" -H 'X-Real-IP: 203.0.113.61' -H 'Content-Type: application/json' -d "{\"refreshToken\":\"$1\"}")"
    echo "${out##*|}|${out%|*}"
}
R0="$(auth_login "$NGX" 203.0.113.61 "$THR_EMAIL" "$THR_PASS")"; RT0="$(echo "${R0#*|}" | jq -r '.refreshToken // empty')"
if [[ -z "$THR_ID" || -z "$RT0" ]]; then
    fail "ROTATION_SETUP" "could not log in the drill user via nginx (code ${R0%%|*})"
else
    X1="$(rot_refresh "$RT0")"; RT1="$(echo "${X1#*|}" | jq -r '.refreshToken // empty')"
    if [[ "${X1%%|*}" == "200" && -n "$RT1" && "$(jwt_claim "$RT1" jti)" != "$(jwt_claim "$RT0" jti)" && "$(jwt_claim "$RT1" fam)" == "$(jwt_claim "$RT0" fam)" ]]; then
        ok "  Refresh rotated: new jti, same family"
    else
        fail "ROTATION_ROTATE" "refresh returned ${X1%%|*} or the successor did not rotate (jti/fam check)"
    fi
    X1B="$(rot_refresh "$RT0")"; RT1B="$(echo "${X1B#*|}" | jq -r '.refreshToken // empty')"
    [[ "${X1B%%|*}" == "200" && -n "$RT1B" && "$(jwt_claim "$RT1B" jti)" == "$(jwt_claim "$RT1" jti)" ]] \
        && ok "  Replay within the leeway returned the same successor jti (no revocation)" \
        || fail "ROTATION_LEEWAY" "replay within 2 s returned ${X1B%%|*} / a different successor"
    log "  Waiting 11 s for the 10 s leeway to lapse..."; sleep 11
    X2="$(rot_refresh "$RT0")"
    [[ "${X2%%|*}" == "401" && "${X2#*|}" == '{"message":"Invalid refresh token"}' ]] && ok "  Replay after the leeway is 401 (reuse detected)" \
        || fail "ROTATION_REUSE" "replay after 11 s returned ${X2%%|*} body '${X2#*|}'"
    X3="$(rot_refresh "$RT1")"
    [[ "${X3%%|*}" == "401" ]] && ok "  The successor is 401 too (whole family revoked)" || fail "ROTATION_FAMILY" "successor still accepted after reuse (${X3%%|*})"
    REUSE_ROWS="$(auth_tenant_sql "SELECT count(*) FROM audit_events WHERE action = 'REFRESH_TOKEN_REUSE_DETECTED' AND target_user_id = '$THR_ID' AND ip_address = '203.0.113.61';" | tr -d ' ')"
    REVOKE_ROWS="$(auth_tenant_sql "SELECT count(*) FROM audit_events WHERE action = 'REFRESH_TOKEN_FAMILY_REVOKED' AND target_user_id = '$THR_ID';" | tr -d ' ')"
    [[ "${REUSE_ROWS:-0}" -ge 1 && "${REVOKE_ROWS:-0}" -ge 1 ]] && ok "  Audit rows REFRESH_TOKEN_REUSE_DETECTED (addr 203.0.113.61) + REFRESH_TOKEN_FAMILY_REVOKED present as owner" \
        || fail "ROTATION_AUDIT" "reuse rows=$REUSE_ROWS revoke rows=$REVOKE_ROWS for the drill user"
    [[ "$(auth_metric fabt_auth_refresh_reuse_count_total)" -ge 1 ]] && ok "  fabt_auth_refresh_reuse_count_total exported (>= 1)" \
        || fail "ROTATION_METRIC" "fabt_auth_refresh_reuse_count_total absent or zero after a reuse"
    # the warning alert (email-only route) must reach Mailpit: rule eval + for:0m + group_wait 15 s
    log "  Waiting for the FabtRefreshTokenReuse email in Mailpit (up to 120 s)..."
    REUSE_MAIL=0
    for _ in $(seq 1 60); do
        n="$(curl -sf "http://localhost:18025/api/v1/messages" 2>/dev/null | jq -r '[.messages[]? | select(.Subject | contains("FabtRefreshTokenReuse"))] | length' 2>/dev/null || echo 0)"
        if [[ "${n:-0}" -ge 1 ]]; then REUSE_MAIL=1; break; fi
        sleep 2
    done
    if [[ $REUSE_MAIL -eq 1 ]]; then
        ok "  FabtRefreshTokenReuse email reached Mailpit (rule loaded, env=prod label, warning route)"
    else
        # keep the chain of evidence (run-2 lesson: a counter born at 1 gives increase()==0 and nothing ever fires)
        { echo "--- series"; curl -s 'http://localhost:19090/api/v1/query?query=fabt_auth_refresh_reuse_count_total%5B10m%5D';
          echo; echo "--- increase"; curl -s 'http://localhost:19090/api/v1/query?query=increase(fabt_auth_refresh_reuse_count_total%7Benv%3D%22prod%22%7D%5B1h%5D)';
          echo; echo "--- rule"; curl -s http://localhost:19090/api/v1/rules | jq -c '.data.groups[].rules[] | select(.name=="FabtRefreshTokenReuse") | {name,health,state,lastError}';
          echo "--- prom alerts"; curl -s http://localhost:19090/api/v1/alerts | jq -c '.data.alerts[]? | {alertname:.labels.alertname,state}';
          echo "--- am alerts"; curl -s http://localhost:19093/api/v2/alerts | jq -c '.[]? | .labels.alertname'; } > "$ARTIFACT_DIR/step-8.16-alert-chain.txt" 2>&1 || true
        fail "ROTATION_ALERT_MAIL" "no Mailpit message with 'FabtRefreshTokenReuse' in its subject within 120 s — chain in $ARTIFACT_DIR/step-8.16-alert-chain.txt"
    fi
    # logout: 204, then the token is rejected
    R4="$(auth_login "$NGX" 203.0.113.61 "$THR_EMAIL" "$THR_PASS")"; RT4="$(echo "${R4#*|}" | jq -r '.refreshToken // empty')"
    LO="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$NGX/api/v1/auth/logout" -H 'X-Real-IP: 203.0.113.61' -H 'Content-Type: application/json' -d "{\"refreshToken\":\"$RT4\"}")"
    X5="$(rot_refresh "$RT4")"
    [[ "$LO" == "204" && "${X5%%|*}" == "401" ]] && ok "  Logout is 204 and the token is rejected afterwards" \
        || fail "ROTATION_LOGOUT" "logout=$LO refresh-after-logout=${X5%%|*} (expected 204 / 401)"
fi
unset RT0 RT1 RT1B RT4 ADM_TOKEN
if [[ $FAIL -eq 0 ]]; then
    ok "Step 8.16: Refresh-token rotation drill PASSED (rotate, leeway re-issue, reuse revokes family, audit + metric + Mailpit alert, logout)"
fi
[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 9: Synthetic alert routing (catches v0.49 issue #3 — template errors) ─
log "=== Step 9: Synthetic alert routing ==="
# amtool is bundled in the alertmanager image — no Windows install needed
ALERTMANAGER_CONTAINER="$(docker ps --filter "name=fabt-rehearsal-alertmanager" --format '{{.Names}}' | head -1)"
if [[ -z "$ALERTMANAGER_CONTAINER" ]]; then
    fail "ALERT_ROUTING" "Could not find rehearsal alertmanager container"
else
    # Use a timestamp-based alert name so each rehearsal run creates a fresh
    # notification group. Alertmanager's repeat_interval (4h) is scoped to
    # groups; if the same name is reused across runs (e.g. on a recreated
    # container whose nflog persists in the image layer), the first-dispatch
    # flag blocks re-dispatch within the window.
    # amtool v0.27.0 silently drops labels with unquoted spaces — keep values
    # to no-space strings only.
    REHEARSAL_ALERT_NAME="FabtRehearsal${TIMESTAMP//[^0-9]/}"
    log "  Firing $REHEARSAL_ALERT_NAME CRITICAL alert via docker exec amtool..."
    MSYS_NO_PATHCONV=1 docker exec "$ALERTMANAGER_CONTAINER" \
        /bin/amtool --alertmanager.url http://127.0.0.1:9093 \
        alert add "$REHEARSAL_ALERT_NAME" \
        severity=critical \
        "alertname=$REHEARSAL_ALERT_NAME" \
        2>&1 | tee -a "$ARTIFACT_DIR/amtool.log" || fail "ALERT_ROUTING" "amtool alert add failed"

    # group_wait is 15s — email dispatches at t+15s. Poll up to 60s so a
    # cold-start alertmanager (which needs a few extra seconds after /-/healthy)
    # doesn't race with the dispatch window.
    log "  Waiting for Mailpit to receive alert email (up to 60s)..."
    MAILPIT_RECEIVED=0
    for i in $(seq 1 30); do
        # Match by SUBJECT (fabt.email.subject carries the alertname): Step 8.16 already put a
        # FabtRefreshTokenReuse email in Mailpit, so `total > 0` could no longer prove routing.
        MSG_COUNT=$(curl -sf "http://localhost:18025/api/v1/messages" 2>/dev/null             | jq -r --arg n "$REHEARSAL_ALERT_NAME" '[.messages[]? | select(.Subject | contains($n))] | length' 2>/dev/null || true)
        if [[ "${MSG_COUNT:-0}" -gt 0 ]]; then
            MAILPIT_RECEIVED=1
            ok "Mailpit received $MSG_COUNT message(s) whose subject names $REHEARSAL_ALERT_NAME"
            break
        fi
        sleep 2
    done
    [[ $MAILPIT_RECEIVED -eq 0 ]] && fail "ALERT_ROUTING" "Mailpit received no message naming $REHEARSAL_ALERT_NAME within 60s — check alertmanager template/config (v0.49 issue #3 class)"

    # Check ntfy stub received POST
    NTFY_RECEIVED=$(grep -c "\[ntfy-stub\] POST" "$NTFY_STUB_LOG" 2>/dev/null || true)
    if [[ "$NTFY_RECEIVED" -gt 0 ]]; then
        ok "ntfy stub received $NTFY_RECEIVED POST(s)"
    else
        warn "ntfy stub received no POSTs within 30s — check alertmanager ntfy_urgent receiver config"
        # Not a hard fail — ntfy delivery depends on route config; Mailpit pass is the primary gate
    fi
fi

[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 10: Playwright smoke against nginx proxy ─────────────────────────────
log "=== Step 10: Playwright smoke ==="
# post-deploy-smoke.spec.ts reads FABT_BASE_URL (NOT BASE_URL) directly.
# Spec lives in ./deploy/, not ./tests/ (testDir=./tests in playwright.config.ts).
# Rehearsal nginx is on port 18081.
mkdir -p "$ARTIFACT_DIR/smoke"
SMOKE_LOG="$ARTIFACT_DIR/smoke-${TIMESTAMP}.log"   # NOT inside smoke/: Playwright clears its outputDir at start and unlinks the tee target (every earlier run lost this log)

log "  Running post-deploy smoke against http://localhost:18081"
cd "$REPO_ROOT/e2e/playwright"
# Temporarily disable set -e so a Playwright exit-1 doesn't trigger bash's
# early-exit before PIPESTATUS is captured and the gate message is printed.
set +e
# EXPORT the target, do not prefix it: the v0.60.0 run-3 edit put comment lines between the
# `VAR=… \` prefix and the npx command, which turned the prefix into a plain (unexported) shell
# assignment — every rehearsal smoke from v0.60.0 to v0.62.0 run 5 silently ran against
# https://findabed.org (the spec's default). FABT_SMOKE_REQUIRE_HOST makes smoke.auth.ts refuse
# any other host before the first request, so this class of bug fails loud at Step 10.
export FABT_BASE_URL=http://localhost:18081 BASE_URL=http://localhost:18081 FABT_SMOKE_REQUIRE_HOST=localhost
# A @playwright/test bump changes the browser build it wants; install is idempotent and fast when present
# (v0.60.0 run 3: 15/18 smoke failures were 'Executable doesn't exist ...chromium_headless_shell-1259', not a product bug).
npx playwright install chromium > "$ARTIFACT_DIR/playwright-install.log" 2>&1 || warn "  npx playwright install chromium failed — see $ARTIFACT_DIR/playwright-install.log"
    npx playwright test --config=deploy/playwright.config.ts \
    post-deploy-smoke \
    --project chromium \
    --trace on \
    --reporter=list \
    --output "$ARTIFACT_DIR/smoke" \
    2>&1 | tee "$SMOKE_LOG"
SMOKE_EXIT=${PIPESTATUS[0]}
unset FABT_BASE_URL BASE_URL FABT_SMOKE_REQUIRE_HOST
set -e
cd "$REPO_ROOT"

if [[ $SMOKE_EXIT -ne 0 ]]; then
    fail "PLAYWRIGHT_SMOKE" "Post-deploy smoke failed — see $SMOKE_LOG and $ARTIFACT_DIR/smoke/trace.zip"
else
    ok "Playwright smoke passed"
fi

[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 8.18: forged-kid negative cache probe (#232) ──
# A bearer token whose header kid is a random UUID must be refused with an identical 401 every
# time, and after the first miss the repeats must be served by KidRegistryService's negative
# cache (cache_gets_total{application=...,cache="fabt.security.kid.unknown",result="hit"} rises). Runs before
# 8.17/8.13 so the stack is still at the generation the env file holds.
log "=== Step 8.18: forged-kid negative cache probe (#232) ==="
FK_TOKEN="$("$AUTH_PY" -c 'import base64,json,uuid
e=lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()
h=e(json.dumps({"alg":"HS256","typ":"JWT","kid":str(uuid.uuid4())}).encode())
p=e(json.dumps({"sub":"00000000-0000-0000-0000-000000000000","tenantId":"00000000-0000-0000-0000-000000000000","type":"access","exp":4102444800}).encode())
print(h+"."+p+"."+e(b"\x00"*32))')"
fk_hits() {  # negative-cache hit counter; MetricsConfig's common tag puts application= before cache=, so match labels individually
    curl -sf "$METRICS" 2>/dev/null | awk '/^cache_gets_total\{/ && index($0, "cache=\"fabt.security.kid.unknown\"") && index($0, "result=\"hit\"") {s += $NF} END {printf "%d", s}'
}
FK_HITS0="$(fk_hits)"
# One curl process, one request after another: the negative cache forgets a kid 10 s after the first miss, and 20
# separate processes took longer than that on a busy laptop (v0.70.0 run 2: a second, correct miss).
FK_ARGS=(); for n in $(seq 1 20); do FK_ARGS+=(-o "$ARTIFACT_DIR/forged-kid-body-$n.txt" "$NGX/api/v1/shelters"); done
FK_CODES=" $(curl -s -w '%{http_code} ' -H "Authorization: Bearer $FK_TOKEN" -H 'X-Real-IP: 203.0.113.77' "${FK_ARGS[@]}" 2>>"$LOG" || true)"
FK_BODIES=""; for n in $(seq 1 20); do FK_BODIES="$FK_BODIES $(sha256sum < "$ARTIFACT_DIR/forged-kid-body-$n.txt" 2>/dev/null | cut -c1-12)"; done
if [[ "$(echo "$FK_CODES" | tr ' ' '\n' | grep -c '^401$')" -eq 20 && "$(echo "$FK_BODIES" | tr ' ' '\n' | grep -v '^$' | sort -u | wc -l)" -eq 1 ]]; then
    ok "  20 forged-kid requests: all 401 with one identical body (no cached-vs-uncached oracle)"
else
    fail "FORGED_KID_401" "codes [$FK_CODES] bodies-distinct=$(echo "$FK_BODIES" | tr ' ' '\n' | grep -v '^$' | sort -u | wc -l)"
fi
FK_HITS1="$(fk_hits)"
if [[ $((FK_HITS1 - FK_HITS0)) -ge 19 ]]; then
    ok "  negative cache served $((FK_HITS1 - FK_HITS0)) repeats (>= 19 of 20; the SELECT ran once)"
else
    fail "FORGED_KID_CACHE" "fabt.security.kid.unknown hit delta $((FK_HITS1 - FK_HITS0)) < 19 — repeats are still reaching kid_to_tenant_key (or the cache is not bound to Micrometer)"
fi

[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 8.19: count-age schema + demo count refresh wiring (shelter-facts-in-answers, v0.65) ──
# V103 (count_reported_at + carry-forward index + backfill) and V104
# (scheduled_job_last_run) applied; the demo refresh settings reached the JVM and
# the job reports ON for exactly the listed tenant; the two last-run gauges exist
# and are not born at 0.
log "=== Step 8.19: count-age schema + demo count refresh wiring ==="
[[ "$(rehearsal_psql "select count(*) from information_schema.columns where table_name='bed_availability' and column_name='count_reported_at'")" == "1" ]] \
    && ok "  V103: bed_availability.count_reported_at exists" || fail "STEP_8.19_COLUMN" "bed_availability.count_reported_at is missing (V103 not applied)"
[[ "$(rehearsal_psql "select count(*) from pg_indexes where indexname='idx_bed_avail_group_reported'")" == "1" ]] \
    && ok "  V103: idx_bed_avail_group_reported exists" || fail "STEP_8.19_INDEX" "idx_bed_avail_group_reported is missing"
[[ "$(rehearsal_psql "select count(*) from information_schema.tables where table_name='scheduled_job_last_run'")" == "1" ]] \
    && ok "  V104: scheduled_job_last_run exists" || fail "STEP_8.19_TABLE" "scheduled_job_last_run is missing (V104 not applied)"
SF_GRANT="$(rehearsal_psql "select has_table_privilege('fabt_app','scheduled_job_last_run','INSERT') and has_table_privilege('fabt_app','scheduled_job_last_run','UPDATE')")"
[[ "$SF_GRANT" == "t" ]] && ok "  V104: fabt_app can write scheduled_job_last_run" || fail "STEP_8.19_GRANT" "fabt_app cannot write scheduled_job_last_run (got '$SF_GRANT')"
SF_BE="$(docker ps --filter "name=fabt-rehearsal-backend" --format '{{.Names}}' | head -1)"
SF_ON=0; for _ in $(seq 1 10); do   # startup line; poll, the log pipeline can lag (run-5 lesson)
    SF_ON="$(docker logs "$SF_BE" 2>&1 | grep -c 'Demo count refresh is ON for 1 tenant(s)' || true)"; [[ "$SF_ON" -ge 1 ]] && break; sleep 2
done
[[ "$SF_ON" -ge 1 ]] && ok "  demo count refresh is ON for exactly 1 tenant (settings reached the JVM)" \
    || fail "STEP_8.19_DEMO_ON" "startup line 'Demo count refresh is ON for 1 tenant(s)' not found — FABT_DEMO_COUNT_REFRESH_TENANT_IDS did not bind (prod: .env.prod + compose environment block)"
for g in fabt_audit_chain_verify_last_run_epoch_seconds; do   # the anchor gauge exists only with OCI anchoring on
    # Fetch first, then parse: an awk that exits early closes the pipe, curl returns 23, and pipefail ends the script (run-1 lesson).
    SF_M="$(curl -sf "$METRICS" 2>/dev/null || true)"
    SF_V="$(printf '%s\n' "$SF_M" | awk -v m="$g" '$1 ~ "^"m"(\\{|$)" && !d {printf "%d", $NF; d=1}')"
    [[ -n "$SF_V" && "$SF_V" -gt 1700000000 ]] && ok "  $g = $SF_V (seeded, not 0)" || fail "STEP_8.19_GAUGE" "$g missing or born at 0 (got '${SF_V:-absent}')"
done

# ── Step 8.20: stored batch history, bed totals, node-exporter restart policy (v0.73) ──
# V105 applied; scheduled jobs write their runs to the database (#299: they were kept in memory);
# the bed total gauges the dashboards read are published (#356). Both appear within one five-minute
# schedule, so poll for up to six minutes in total.
log "=== Step 8.20: stored batch history + bed totals ==="
BH_IDX="$(rehearsal_psql "select count(*) from pg_indexes where indexname in ('idx_batch_job_execution_instance','idx_batch_job_execution_params_execution','idx_batch_step_execution_execution')")"
[[ "$BH_IDX" == "3" ]] && ok "  V105: three batch history indexes exist" || fail "STEP_8.20_INDEX" "expected 3 V105 indexes, got '$BH_IDX'"
BH_RUNS=0; BH_CAP=""
for _ in $(seq 1 36); do
    BH_RUNS="$(rehearsal_psql "select count(*) from batch_job_execution where status='COMPLETED'")"
    BH_M="$(curl -sf "$METRICS" 2>/dev/null || true)"
    BH_CAP="$(printf '%s\n' "$BH_M" | awk '$1 ~ /^fabt_bed_capacity(\{|$)/ && !d {printf "%d", $NF; d=1}')"
    [[ "${BH_RUNS:-0}" -ge 1 && "${BH_CAP:-0}" -ge 1 ]] && break; sleep 10
done
[[ "${BH_RUNS:-0}" -ge 1 ]] && ok "  $BH_RUNS completed batch run(s) stored in the database" || fail "STEP_8.20_HISTORY" "no completed batch run in batch_job_execution"
[[ "${BH_CAP:-0}" -ge 1 ]] && ok "  fabt_bed_capacity = $BH_CAP" || fail "STEP_8.20_GAUGE" "fabt_bed_capacity missing or 0 (got '${BH_CAP:-absent}')"
BH_RP="$(docker inspect fabt-rehearsal-node-exporter --format '{{.HostConfig.RestartPolicy.Name}}' 2>/dev/null || true)"
[[ "$BH_RP" == "unless-stopped" ]] && ok "  node-exporter restarts after a reboot" || fail "STEP_8.20_RESTART" "node-exporter restart policy is '${BH_RP:-absent}'"

# ── Step 8.21: ports on 127.0.0.1 only; no API documentation page scripts in the JAR ──
log "=== Step 8.21: published ports + shipped JAR contents ==="
for c in $(docker ps --filter name=fabt-rehearsal --format '{{.Names}}'); do
    # The base file's ports only: the rehearsal's own extra ports (1xxxx) are laptop-side by design.
    PB="$(docker port "$c" 2>/dev/null | grep -E '(0\.0\.0\.0|\[::\]):(3000|4317|4318|4319|5432|9090|9093|16686)$' || true)"
    [[ -z "$PB" ]] || fail "STEP_8.21_PORTS" "$c publishes on every address: $(tr '\n' ' ' <<<"$PB")"
done
ok "  no base compose port is published on every address"
JAR_LIST="$(unzip -l "$REPO_ROOT"/backend/target/finding-a-bed-tonight-*.jar 2>/dev/null || true)"
grep -q 'BOOT-INF/lib/spring-core-' <<<"$JAR_LIST" || fail "STEP_8.21_JAR" "could not list the backend JAR"
grep -q 'BOOT-INF/lib/swagger-ui-' <<<"$JAR_LIST" && fail "STEP_8.21_JAR" "swagger-ui is in the shipped JAR" || ok "  swagger-ui is not in the shipped JAR"

# ── Step 8.22: large import files reach the app; every other address keeps the 1 MB limit; templates ship (v0.74) ──
log "=== Step 8.22: import upload size + CSV templates ==="
UP_FILE="$ARTIFACT_DIR/upload-2mb.bin"; head -c 2000000 /dev/zero > "$UP_FILE"
# Streamed over stdin: no file path for Git Bash to rewrite. Not signed in, so the app answers 401 and stores nothing.
UP_IMPORT="$(curl -s -o /dev/null -w '%{http_code}' -F 'file=@-;filename=big.csv' http://localhost:18081/api/v1/import/211 < "$UP_FILE" || true)"
UP_OTHER="$(curl -s -o /dev/null -w '%{http_code}' -X POST --data-binary @- http://localhost:18081/api/v1/queries/beds < "$UP_FILE" || true)"
[[ "$UP_IMPORT" == "401" ]] && ok "  a 2 MB import reaches the app" || fail "STEP_8.22_IMPORT" "2 MB import: expected 401 from the app, got $UP_IMPORT"
[[ "$UP_OTHER" == "413" ]] && ok "  2 MB is refused elsewhere" || fail "STEP_8.22_OTHER" "2 MB to another address: expected 413, got $UP_OTHER"
for t in template example; do
    curl -sf "http://localhost:18081/infra/templates/shelter-import-$t.csv" | head -1 | grep -q '^name,' \
        && ok "  shelter-import-$t.csv is served" || fail "STEP_8.22_TEMPLATE" "shelter-import-$t.csv is not served as a CSV"
done

# ── Step 8.23: slow queries can be read by an administrator only, and typed values stay out of the log (v0.74) ──
# Before 8.17, so the backup and restore drill also covers a database that has the extension.
log "=== Step 8.23: Postgres query visibility ==="
for n in 1 2; do   # twice: the script must be safe to run again
    docker exec -i "$POSTGRES_CONTAINER" psql -q -U fabt -d fabt < "$REPO_ROOT/scripts/ops/postgres-query-visibility.sql" >/dev/null 2>"$ARTIFACT_DIR/step-8.23.err" \
        || fail "STEP_8.23_APPLY" "run $n failed: $(tail -1 "$ARTIFACT_DIR/step-8.23.err")"
done
printf '%s\n' "SELECT pg_sleep(0.7), \$1::text \\bind 'TYPEDVALUE823' \\g" | docker exec -i "$POSTGRES_CONTAINER" psql -q -U fabt -d fabt >/dev/null || true
sleep 1; docker logs "$POSTGRES_CONTAINER" >"$ARTIFACT_DIR/step-8.23.pglog" 2>&1
grep -qE 'duration: .*pg_sleep' "$ARTIFACT_DIR/step-8.23.pglog" && ok "  a query over 500 ms is logged" || fail "STEP_8.23_SLOWLOG" "the slow query is not in the Postgres log"
grep -q 'TYPEDVALUE823' "$ARTIFACT_DIR/step-8.23.pglog" && fail "STEP_8.23_VALUES" "a typed value reached the Postgres log" || ok "  its value is not"
VIS_OWNER="$(rehearsal_psql "select count(*) > 0 from pg_stat_statements" 2>/dev/null | tr -d '[:space:]' || true)"
[[ "$VIS_OWNER" == "t" ]] && ok "  the owner can read query statistics" || fail "STEP_8.23_OWNER" "the owner cannot read pg_stat_statements"
rehearsal_psql "DO \$\$ BEGIN PERFORM 'UTILVALUE823'; END \$\$" >/dev/null 2>&1 || true
VIS_UTIL="$(rehearsal_psql "select count(*) from pg_stat_statements where query like '%UTILVALUE823%' and query not like '%pg_stat_statements%'" | tr -d '[:space:]')"
[[ "$VIS_UTIL" == "0" ]] && ok "  a command typed with a value in it is not recorded" || fail "STEP_8.23_UTILITY" "a DO block's text is in pg_stat_statements"
VIS_APP="$(rehearsal_psql "select has_table_privilege('fabt_app', 'pg_stat_statements', 'select')" | tr -d '[:space:]')"
[[ "$VIS_APP" == "f" ]] && ok "  the application's role cannot" || fail "STEP_8.23_APP" "fabt_app can read pg_stat_statements"

# ── Step 8.24: one call marks a person's notifications; two streams for one person both stay open; the chat shows 911 (v0.75) ──
log "=== Step 8.24: notification mark call, two live streams, chat danger line ==="
S824_TOKEN="$(curl -sS -X POST "$NGX/api/v1/auth/login" -H 'X-Real-IP: 203.0.113.24' -H 'Content-Type: application/json' \
    -d '{"tenantSlug":"dev-coc","email":"dv-outreach@dev.fabt.org","password":"admin123"}' | jq -r '.accessToken // empty')"
[[ -n "$S824_TOKEN" ]] || fail "STEP_8.24_LOGIN" "could not sign in the DV outreach worker"
# Through nginx, as the demo site is reached: the demo guard must let this call through. No notification matches, so nothing changes.
S824_MARK="$(curl -sS -w ' %{http_code}' -X POST "$NGX/api/v1/notifications/mark" -H "Authorization: Bearer $S824_TOKEN" -H 'X-Real-IP: 203.0.113.24' -H 'Content-Type: application/json' \
    -d '{"field":"referralId","value":"00000000-0000-4000-8000-000000000824","outcome":"acted"}' | tr -d '[:space:]')"
[[ "$S824_MARK" == '{"ids":[]}200' ]] && ok "  the mark call answers through nginx" || fail "STEP_8.24_MARK" "expected {\"ids\":[]} and 200, got $S824_MARK"
S824_BAD="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$NGX/api/v1/notifications/mark" -H "Authorization: Bearer $S824_TOKEN" -H 'X-Real-IP: 203.0.113.24' -H 'Content-Type: application/json' -d '{"field":"userId","value":"x"}')"
[[ "$S824_BAD" == "400" ]] && ok "  an unknown field is refused" || fail "STEP_8.24_BAD" "an unknown field: expected 400, got $S824_BAD"
# Two streams for the same person. Each is cut by curl after 6 seconds (exit 28); a stream the server closed early exits 0 or 18.
for n in 1 2; do
    ( curl -sN -m 6 -o "$ARTIFACT_DIR/step-8.24.stream$n" -H "Authorization: Bearer $S824_TOKEN" -H 'X-Real-IP: 203.0.113.24' "$NGX/api/v1/notifications/stream" && rc=0 || rc=$?; echo "$rc" > "$ARTIFACT_DIR/step-8.24.exit$n" ) &
    S824_PID[$n]=$!
    sleep 1
done
wait "${S824_PID[1]}" "${S824_PID[2]}" || true
S824_EXITS="$(cat "$ARTIFACT_DIR/step-8.24.exit1" "$ARTIFACT_DIR/step-8.24.exit2" | tr '\n' ' ')"
[[ "$S824_EXITS" == "28 28 " ]] && ok "  both streams stayed open" || fail "STEP_8.24_STREAMS" "expected both streams open until cut (28 28), got $S824_EXITS"
grep -q 'replaced' "$ARTIFACT_DIR/step-8.24.stream1" && fail "STEP_8.24_REPLACED" "the first stream was told it was replaced" || ok "  the first was not replaced by the second"
S824_LINE="$(docker exec "$FE_CONTAINER" sh -c 'grep -rl tel:18007997233 /usr/share/nginx/html | wc -l' | tr -d '[:space:]')"
[[ "${S824_LINE:-0}" -ge 1 ]] && ok "  the served chat has the 911 and hotline line" || fail "STEP_8.24_LINE" "the served files do not contain the hotline link"

# ── Step 8.25: a notification link click is counted through the demo guard, only for known kinds; the served app says "My Requests" (v0.76) ──
log "=== Step 8.25: notification click count through the demo guard, My Requests label ==="
s825_click() { curl -s -o /dev/null -w '%{http_code}' -X POST "$NGX/api/v1/metrics/notification-deeplink-click" -H "Authorization: Bearer $S824_TOKEN" -H 'X-Real-IP: 203.0.113.25' -H 'Content-Type: application/json' -d "$1"; }
S825_OK="$(s825_click '{"type":"referral-deeplink","outcome":"success"}')"
[[ "$S825_OK" == "204" ]] && ok "  a click is counted through nginx" || fail "STEP_8.25_CLICK" "expected 204 (403 means the demo guard refused it), got $S825_OK"
S825_BAD="$(s825_click '{"type":"rehearsal-made-up-kind","outcome":"success"}')"
[[ "$S825_BAD" == "400" ]] && ok "  an unknown kind of link is refused" || fail "STEP_8.25_KIND" "an unknown kind: expected 400, got $S825_BAD"
curl -sf http://localhost:19091/actuator/prometheus > "$ARTIFACT_DIR/step-8.25.metrics" 2>/dev/null || true
grep -q '^fabt_notification_deeplink_click_count_total{.*type="referral-deeplink"' "$ARTIFACT_DIR/step-8.25.metrics" && ok "  the count is in the metrics" || fail "STEP_8.25_METRIC" "no fabt_notification_deeplink_click_count_total series for referral-deeplink"
grep -q 'rehearsal-made-up-kind' "$ARTIFACT_DIR/step-8.25.metrics" && fail "STEP_8.25_SERIES" "the refused kind appears in the metrics" || ok "  the refused kind created no series"
S825_EN="$(docker exec "$FE_CONTAINER" sh -c 'grep -rl "My Requests" /usr/share/nginx/html/assets | wc -l' | tr -d '[:space:]')"
S825_ES="$(docker exec "$FE_CONTAINER" sh -c 'grep -rl "Mis solicitudes" /usr/share/nginx/html/assets | wc -l' | tr -d '[:space:]')"
[[ "${S825_EN:-0}" -ge 1 && "${S825_ES:-0}" -ge 1 ]] && ok "  the served app has the My Requests label in both languages" || fail "STEP_8.25_LABEL" "label files: en=$S825_EN es=$S825_ES"

# ── Step 8.17: off-VM backup + restore drill (db-backup-offsite-restore-drill / #244) ──
# Runs BEFORE 8.13 (which leaves tenant_dek rows at a generation the env file no longer holds).
# Exercises scripts/ops/db-backup.sh against the rehearsal postgres with --dry-upload (no OCI
# credentials on a laptop), the textfile metrics the node-exporter overlay scrapes, the backup
# alert rules loaded in rehearsal Prometheus, and a full decrypt + pg_restore into a throwaway
# postgres with the manifest assertions restore-drill.sh makes (HWM, row counts, tenant_dek gen).
# Files are streamed into containers over stdin: no docker cp / in-container path args (Git Bash).
log "=== Step 8.17: off-VM backup + restore drill (#244) ==="
BK_DIR="$ARTIFACT_DIR/step-8.17"; mkdir -p "$BK_DIR/metrics" "$BK_DIR/keep"
if [[ $FAIL -eq 0 ]]; then
    for b in age age-keygen jq; do command -v "$b" >/dev/null || fail "STEP_8.17_PREREQ" "$b not installed on the operator laptop (age >= 1.4 required)"; done
fi
if [[ $FAIL -eq 0 ]]; then
    age-keygen -o "$BK_DIR/drill-identity.txt" 2>/dev/null
    BK_REC="$(age-keygen -y "$BK_DIR/drill-identity.txt")"
    if AGE_RECIPIENT="$BK_REC" FABT_BACKUP_DRY_KEEP_DIR="$BK_DIR/keep" FABT_BACKEND_METRICS_URL="http://localhost:19091/actuator/prometheus" bash "$REPO_ROOT/scripts/ops/db-backup.sh" \
         --dry-upload --pg-container "$POSTGRES_CONTAINER" --metrics-dir "$BK_DIR/metrics" --prefix rehearsal/ >"$BK_DIR/backup.log" 2>&1; then
        ok "  db-backup.sh --dry-upload completed ($(grep -oE 'cipher=[0-9]+B' "$BK_DIR/backup.log"))"
    else
        fail "STEP_8.17_BACKUP" "db-backup.sh failed — see $BK_DIR/backup.log"
    fi
fi
if [[ $FAIL -eq 0 ]]; then
    BK_M="$(ls "$BK_DIR"/keep/*.manifest.json)"; BK_D="$(ls "$BK_DIR"/keep/*.dump.age)"
    BK_HWM="$(rehearsal_psql "select version from flyway_schema_history where success order by installed_rank desc limit 1" | tr -d '[:space:]')"
    [[ "$(jq -r .flyway_hwm "$BK_M")" == "$BK_HWM" ]] && ok "  manifest flyway_hwm=$BK_HWM matches live DB" \
        || fail "STEP_8.17_MANIFEST_HWM" "manifest $(jq -r .flyway_hwm "$BK_M") vs db $BK_HWM"
    [[ "$(jq -r .kek_generation "$BK_M")" == "1" ]] && ok "  manifest kek_generation=1 (backend gauge; pre-8.13 baseline)" \
        || fail "STEP_8.17_MANIFEST_KEK" "manifest kek_generation=$(jq -r .kek_generation "$BK_M") expected 1"
    grep -q '^fabt_backup_last_run_success 1' "$BK_DIR/metrics/backup.prom" && grep -q '^fabt_backup_kek_generation 1' "$BK_DIR/metrics/backup.prom" \
        && ok "  textfile metrics: success=1, kek_generation=1" || fail "STEP_8.17_METRICS" "backup.prom missing expected gauges"
    BK_RULES="$(curl -sf http://localhost:19090/api/v1/rules 2>/dev/null | jq '[.data.groups[] | select(.name=="fabt_backup") | .rules[].name] | length')"
    [[ "$BK_RULES" == "4" ]] && ok "  rehearsal Prometheus loaded 4 fabt_backup rules" || fail "STEP_8.17_RULES" "fabt_backup group has $BK_RULES rules (expected 4)"
    SC_RULES="$(curl -sf http://localhost:19090/api/v1/rules 2>/dev/null | jq '[.data.groups[] | select(.name=="fabt_sensitive_copies") | .rules[].name] | length')"
    [[ "$SC_RULES" == "3" ]] && ok "  rehearsal Prometheus loaded 3 fabt_sensitive_copies rules" || fail "STEP_8.17_COPIES_RULES" "fabt_sensitive_copies group has $SC_RULES rules (expected 3)"
    ALL_RULES="$(curl -sf http://localhost:19090/api/v1/rules 2>/dev/null | jq '[.data.groups[].rules[]] | length')"
    [[ "$ALL_RULES" == "36" ]] && ok "  36 rules in all, as the runbook says" || fail "STEP_8.17_RULE_COUNT" "$ALL_RULES rules loaded; the v0.74.0 runbook says 36"
fi
if [[ $FAIL -eq 0 ]]; then
    BK_C="fabt-rehearsal-restore-$$"
    docker run -d --name "$BK_C" -e POSTGRES_USER=fabt -e POSTGRES_PASSWORD=drill -e POSTGRES_DB=fabt "$(docker inspect --format '{{.Config.Image}}' "$POSTGRES_CONTAINER")" >/dev/null
    for i in $(seq 1 30); do docker exec "$BK_C" pg_isready -q -U fabt -d fabt 2>/dev/null && break; sleep 2; done
    age -d -i "$BK_DIR/drill-identity.txt" -o "$BK_DIR/plain.dump" "$BK_D"
    [[ "$(sha256sum "$BK_DIR/plain.dump" | cut -d' ' -f1)" == "$(jq -r .sha256_plain "$BK_M")" ]] && ok "  decrypted plaintext sha256 matches manifest" \
        || fail "STEP_8.17_SHA" "plaintext checksum differs from manifest"
    docker exec "$BK_C" psql -q -U fabt -d fabt -c "CREATE ROLE fabt_app LOGIN PASSWORD 'drill';" >/dev/null 2>&1 || true
    if docker exec -i "$BK_C" sh -c 'cat > /tmp/p.dump && pg_restore -U fabt -d fabt --no-owner --no-privileges --exit-on-error /tmp/p.dump' < "$BK_DIR/plain.dump" >"$BK_DIR/restore.log" 2>&1; then
        ok "  pg_restore completed into throwaway postgres"
    else fail "STEP_8.17_RESTORE" "pg_restore failed — see $BK_DIR/restore.log"; fi
    rm -f "$BK_DIR/plain.dump"
    bk_q() { docker exec "$BK_C" psql -U fabt -d fabt -tAq -c "$1" | tr -d '[:space:]'; }
    [[ "$(bk_q "select version from flyway_schema_history where success order by installed_rank desc limit 1")" == "$BK_HWM" ]] \
        && ok "  restored flyway_hwm=$BK_HWM" || fail "STEP_8.17_RESTORED_HWM" "restored HWM differs"
    bk_bad=0; for t in $(jq -r '.row_counts | keys[]' "$BK_M" | tr -d '\r'); do   # Windows jq emits CRLF (run 3 lesson)
        bk_exp="$(jq -r ".row_counts[\"$t\"]" "$BK_M" | tr -d '\r')"; bk_got="$(bk_q "select count(*) from $t" 2>/dev/null)"
        echo "    $t manifest=$bk_exp restored=$bk_got" >>"$BK_DIR/restore.log"
        [[ "$bk_exp" == "$bk_got" ]] || bk_bad=$((bk_bad+1))
    done
    [[ $bk_bad -eq 0 ]] && ok "  all $(jq '.row_counts | length' "$BK_M") manifest row counts match the restored DB" || fail "STEP_8.17_ROWS" "$bk_bad table(s) differ — see $BK_DIR/restore.log"
    [[ "$(bk_q "select count(*) from tenant_dek where kek_generation > 1")" == "0" ]] && ok "  restored tenant_dek rows: none above generation 1 ($(bk_q "select count(*) from tenant_dek") rows; seed may have 0)" \
        || fail "STEP_8.17_DEK" "restored tenant_dek rows above the manifest generation"
    docker rm -f "$BK_C" >/dev/null 2>&1 || true
fi
[[ $FAIL -eq 0 ]] && ok "Step 8.17: off-VM backup + restore drill PASSED (dry-upload -> manifest/metrics/rules -> decrypt -> pg_restore -> assertions)"
[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Step 8.13: master-KEK rotation drill (master-kek-dual-key-accept / #200) ──────────
# Runs LAST: it ends with the env file restored to generation 1 while tenant_dek rows are
# wrapped under generation 2, so nothing after it may touch encrypted columns. The stack is
# torn down by cleanup. Proof of plaintext equality = a TOTP login (decrypts
# app_user.totp_secret_encrypted via the TOTP tenant_dek), not an HTTP 200.
# Rotation tooling under test: scripts/rotate-master-kek-env.sh (--open / --close / --restore-from),
# KekRewrapStartupRunner, POST /api/v1/admin/kek/rewrap, the fail-closed unwrap, the gauges.
log "=== Step 8.13: master-KEK rotation drill (#200) ==="
[[ "$ENV_FILE" == *.rehearsal ]] \
    || fail "STEP_8.13_GUARD" "drill REFUSES to run against non-rehearsal env: $ENV_FILE"
KEK_SCRIPT="$REPO_ROOT/scripts/rotate-master-kek-env.sh"
[[ -x "$KEK_SCRIPT" ]] || chmod +x "$KEK_SCRIPT"
KEK_BACKUP_PRE="$ENV_FILE.pre-kek-drill-$$"
cp "$ENV_FILE" "$KEK_BACKUP_PRE"
trap "mv -f '$KEK_BACKUP_PRE' '$ENV_FILE' 2>/dev/null || true; cleanup" EXIT
kek_gauge() {  # $1 metric name -> value or "absent" (series may carry labels: name{...} value)
    curl -sf http://localhost:19091/actuator/prometheus 2>/dev/null         | awk -v m="$1" 'index($1,m)==1 && (length($1)==length(m) || substr($1,length(m)+1,1)=="{") {print $2; f=1} END {if(!f) print "absent"}' | head -1
}
kek_counter_total() {  # $1 metric prefix -> summed value (0 if absent)
    curl -sf http://localhost:19091/actuator/prometheus 2>/dev/null | awk -v m="$1" 'index($1,m)==1 {s+=$2} END {printf "%d", s+0}'
}
kek_rows_below() {  # $1 generation -> rows with kek_generation < $1
    rehearsal_psql "SELECT count(*) FROM tenant_dek WHERE kek_generation < $1;"
}
kek_totp_login_code() {  # $1 email $2 password $3 base32 secret -> HTTP code of /verify-totp (200 = decrypt proved)
    local mfa code
    mfa="$(curl -sS -X POST "$API/api/v1/auth/login" -H 'Content-Type: application/json' \
        -d "{\"tenantSlug\":\"dev-coc\",\"email\":\"$1\",\"password\":\"$2\"}" | jq -r '.mfaToken // empty')"
    [[ -n "$mfa" ]] || { echo "no-mfa-token"; return 0; }
    code="$(totp_code "$3")"
    curl -sS -o "$ARTIFACT_DIR/step-8.13-verify-totp.json" -w '%{http_code}' -X POST "$API/api/v1/auth/verify-totp" \
        -H 'Content-Type: application/json' -d "{\"mfaToken\":\"$mfa\",\"code\":\"$code\"}"
}
KEK_DRILL_EMAIL="kek-drill-$$@dev.fabt.org"
KEK_DRILL_PASSWORD="KekDrillUser!2026"
if [[ $FAIL -eq 0 ]]; then
    # 1. Dedicated drill user (never a seed user: TOTP enrolment changes the login flow).
    admin_tok="$(tenant_login dev-coc cocadmin@dev.fabt.org admin123)"
    [[ -n "$admin_tok" ]] || fail "STEP_8.13_ADMIN_LOGIN" "cocadmin login failed"
fi
if [[ $FAIL -eq 0 ]]; then
    cu="$(curl -sS -o "$ARTIFACT_DIR/step-8.13-create-user.json" -w '%{http_code}' -X POST "$API/api/v1/users" \
        -H "Authorization: Bearer $admin_tok" -H 'Content-Type: application/json' \
        -d "{\"email\":\"$KEK_DRILL_EMAIL\",\"displayName\":\"KEK Drill\",\"password\":\"$KEK_DRILL_PASSWORD\",\"roles\":[\"OUTREACH_WORKER\"],\"dvAccess\":false}")"
    [[ "$cu" =~ ^20[01]$ ]] || fail "STEP_8.13_CREATE_USER" "POST /api/v1/users returned HTTP $cu"
fi
if [[ $FAIL -eq 0 ]]; then
    # 2. Enrol TOTP before the rotation: creates the TOTP tenant_dek row (generation 1) + an encrypted secret.
    drill_tok="$(tenant_login dev-coc "$KEK_DRILL_EMAIL" "$KEK_DRILL_PASSWORD")"
    [[ -n "$drill_tok" ]] || fail "STEP_8.13_DRILL_LOGIN" "drill user login failed"
fi
if [[ $FAIL -eq 0 ]]; then
    KEK_TOTP_SECRET="$(curl -sS -X POST "$API/api/v1/auth/enroll-totp" -H "Authorization: Bearer $drill_tok" | jq -r '.secret // empty')"
    [[ -n "$KEK_TOTP_SECRET" ]] || fail "STEP_8.13_ENROL" "enroll-totp returned no secret"
fi
if [[ $FAIL -eq 0 ]]; then
    conf="$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$API/api/v1/auth/confirm-totp-enrollment" \
        -H "Authorization: Bearer $drill_tok" -H 'Content-Type: application/json' -d "{\"code\":\"$(totp_code "$KEK_TOTP_SECRET")\"}")"
    [[ "$conf" == "200" ]] || fail "STEP_8.13_CONFIRM" "confirm-totp-enrollment returned HTTP $conf"
fi
if [[ $FAIL -eq 0 ]]; then
    pre_login="$(kek_totp_login_code "$KEK_DRILL_EMAIL" "$KEK_DRILL_PASSWORD" "$KEK_TOTP_SECRET")"
    [[ "$pre_login" == "200" ]] && ok "  pre-rotation TOTP login succeeds (HTTP 200) — ciphertext readable under generation 1" \
        || fail "STEP_8.13_PRE_LOGIN" "pre-rotation TOTP login failed (HTTP $pre_login)"
    GEN_BEFORE="$(kek_gauge fabt_kek_generation)"; ROWS_TOTAL="$(rehearsal_psql "SELECT count(*) FROM tenant_dek;")"
    log "  before: generation=${GEN_BEFORE} tenant_dek rows=${ROWS_TOTAL} rows_below_gen2=$(kek_rows_below 2)"
    [[ "$(kek_rows_below 2)" -ge 1 ]] || fail "STEP_8.13_PRECOND" "expected at least one generation-1 tenant_dek row"
fi
if [[ $FAIL -eq 0 ]]; then
    # 3. Positive control (down-direction) BEFORE the window opens: lie that the rows are already at
    #    generation 2. The startup re-wrap will skip them and the unwrap must fail closed.
    rehearsal_psql "BEGIN; SELECT set_config('app.tenant_id', '${DRILL_TENANT_ID}', true);
        UPDATE tenant_dek SET kek_generation = 2 WHERE tenant_id='${DRILL_TENANT_ID}'::uuid AND kek_generation = 1; COMMIT;" >/dev/null \
        || fail "STEP_8.13_TAMPER_SETUP" "could not tamper kek_generation"
fi
if [[ $FAIL -eq 0 ]]; then
    # 4. Open the window: PREVIOUS := current, KEY := fresh, GENERATION := 2 (values never printed).
    if "$KEK_SCRIPT" --open --env-file "$ENV_FILE" >>"$ARTIFACT_DIR/step-8.13.log" 2>&1; then
        KEK_OPEN_BACKUP="$(ls -t "$ENV_FILE".pre-master-kek-* | head -1)"
        set -a; source "$ENV_FILE"; set +a   # compose: shell env beats --env-file
        ok "  rotation window opened in env file (generation 1 -> 2)"
    else
        fail "STEP_8.13_OPEN" "rotate-master-kek-env.sh --open failed — see $ARTIFACT_DIR/step-8.13.log"
    fi
fi
if [[ $FAIL -eq 0 ]]; then
    rehearsal_compose up -d --force-recreate backend >>"$ARTIFACT_DIR/step-8.13.log" 2>&1 || fail "STEP_8.13_RECREATE" "backend recreate failed"
fi
if [[ $FAIL -eq 0 ]]; then
    jwt_drill_wait_backend "kek-open" || fail "STEP_8.13_HEALTH" "backend not UP within 180s after opening the window"
fi
if [[ $FAIL -eq 0 ]]; then
    [[ "$(kek_gauge fabt_kek_generation)" == "2.0" || "$(kek_gauge fabt_kek_generation)" == "2" ]] && ok "  fabt_kek_generation = 2" || fail "STEP_8.13_GEN" "fabt_kek_generation = $(kek_gauge fabt_kek_generation)"
    [[ "$(kek_gauge fabt_kek_previous_configured)" =~ ^1(\.0)?$ ]] && ok "  fabt_kek_previous_configured = 1" || fail "STEP_8.13_PREV" "fabt_kek_previous_configured = $(kek_gauge fabt_kek_previous_configured)"
    tamper_login="$(kek_totp_login_code "$KEK_DRILL_EMAIL" "$KEK_DRILL_PASSWORD" "$KEK_TOTP_SECRET")"
    [[ "$tamper_login" != "200" ]] && ok "  TAMPER (row claims generation 2, wrapped under 1): TOTP login fails closed (HTTP $tamper_login)" \
        || fail "STEP_8.13_TAMPER" "tampered kek_generation was accepted — unwrap did not fail closed"
fi
if [[ $FAIL -eq 0 ]]; then
    # 5. Undo the lie, then the on-demand re-wrap endpoint must move the rows to generation 2 for real.
    rehearsal_psql "BEGIN; SELECT set_config('app.tenant_id', '${DRILL_TENANT_ID}', true);
        UPDATE tenant_dek SET kek_generation = 1 WHERE tenant_id='${DRILL_TENANT_ID}'::uuid AND kek_generation = 2; COMMIT;" >/dev/null
    PLAT_TOKEN="$(platform_login || true)"
    [[ -n "$PLAT_TOKEN" ]] || fail "STEP_8.13_PLATFORM_LOGIN" "platform-operator login failed"
fi
if [[ $FAIL -eq 0 ]]; then
    rw="$(curl -sS -o "$ARTIFACT_DIR/step-8.13-rewrap.json" -w '%{http_code}' -X POST "$API/api/v1/admin/kek/rewrap" \
        -H "Authorization: Bearer $PLAT_TOKEN" -H "X-Platform-Justification: $PLAT_JUSTIFICATION")"
    [[ "$rw" == "202" ]] && ok "  POST /api/v1/admin/kek/rewrap -> 202 $(jq -c '{fromGeneration,toGeneration,rowsRewrapped,rowsPending}' "$ARTIFACT_DIR/step-8.13-rewrap.json")" \
        || fail "STEP_8.13_REWRAP" "rewrap endpoint returned HTTP $rw"
    [[ "$(jq -r .rowsPending "$ARTIFACT_DIR/step-8.13-rewrap.json")" == "0" && "$(kek_rows_below 2)" == "0" ]] \
        && ok "  all tenant_dek rows at generation 2 (rows_pending_rewrap=0)" \
        || fail "STEP_8.13_PENDING" "rows still pending: api=$(jq -r .rowsPending "$ARTIFACT_DIR/step-8.13-rewrap.json") db=$(kek_rows_below 2)"
    [[ "$(kek_counter_total fabt_security_kek_previous_unwrap_count_total)" -ge 1 ]] \
        && ok "  previous-key unwrap counter >= 1 (re-wrap used the previous KEK)" \
        || fail "STEP_8.13_COUNTER" "fabt_security_kek_previous_unwrap_count_total did not increment"
    post_login="$(kek_totp_login_code "$KEK_DRILL_EMAIL" "$KEK_DRILL_PASSWORD" "$KEK_TOTP_SECRET")"
    [[ "$post_login" == "200" ]] && ok "  post-re-wrap TOTP login succeeds (HTTP 200) — same plaintext under generation 2" \
        || fail "STEP_8.13_POST_LOGIN" "TOTP login after re-wrap failed (HTTP $post_login)"
fi
if [[ $FAIL -eq 0 ]]; then
    # 6. Positive control (up-direction): a generation this process does not hold. Recreate first so the
    #    resolved-DEK cache cannot mask the tamper.
    rehearsal_psql "BEGIN; SELECT set_config('app.tenant_id', '${DRILL_TENANT_ID}', true);
        UPDATE tenant_dek SET kek_generation = 3 WHERE tenant_id='${DRILL_TENANT_ID}'::uuid AND purpose='TOTP'; COMMIT;" >/dev/null
    rehearsal_compose up -d --force-recreate backend >>"$ARTIFACT_DIR/step-8.13.log" 2>&1 || fail "STEP_8.13_RECREATE2" "backend recreate failed"
fi
if [[ $FAIL -eq 0 ]]; then
    jwt_drill_wait_backend "kek-tamper-up" || fail "STEP_8.13_HEALTH2" "backend not UP after recreate"
fi
if [[ $FAIL -eq 0 ]]; then
    up_login="$(kek_totp_login_code "$KEK_DRILL_EMAIL" "$KEK_DRILL_PASSWORD" "$KEK_TOTP_SECRET")"
    [[ "$up_login" != "200" ]] && ok "  TAMPER (row claims generation 3): TOTP login fails closed (HTTP $up_login)" \
        || fail "STEP_8.13_TAMPER_UP" "unknown kek_generation was accepted"
    rehearsal_psql "BEGIN; SELECT set_config('app.tenant_id', '${DRILL_TENANT_ID}', true);
        UPDATE tenant_dek SET kek_generation = 2 WHERE tenant_id='${DRILL_TENANT_ID}'::uuid AND kek_generation = 3; COMMIT;" >/dev/null
    fixed_login="$(kek_totp_login_code "$KEK_DRILL_EMAIL" "$KEK_DRILL_PASSWORD" "$KEK_TOTP_SECRET")"
    [[ "$fixed_login" == "200" ]] && ok "  row restored to generation 2: TOTP login succeeds again" \
        || fail "STEP_8.13_RESTORE_ROW" "TOTP login failed after restoring kek_generation (HTTP $fixed_login)"
fi
if [[ $FAIL -eq 0 ]]; then
    # 7. Close the window: remove the previous key; reads must still work under generation 2 alone.
    "$KEK_SCRIPT" --close --env-file "$ENV_FILE" >>"$ARTIFACT_DIR/step-8.13.log" 2>&1 || fail "STEP_8.13_CLOSE" "rotate-master-kek-env.sh --close failed"
    set -a; source "$ENV_FILE"; set +a
    rehearsal_compose up -d --force-recreate backend >>"$ARTIFACT_DIR/step-8.13.log" 2>&1 || fail "STEP_8.13_RECREATE3" "backend recreate failed"
fi
if [[ $FAIL -eq 0 ]]; then
    jwt_drill_wait_backend "kek-closed" || fail "STEP_8.13_HEALTH3" "backend not UP after closing the window"
fi
if [[ $FAIL -eq 0 ]]; then
    [[ "$(kek_gauge fabt_kek_previous_configured)" =~ ^0(\.0)?$ ]] && ok "  window closed: fabt_kek_previous_configured = 0" \
        || fail "STEP_8.13_CLOSED" "fabt_kek_previous_configured = $(kek_gauge fabt_kek_previous_configured) after close"
    closed_login="$(kek_totp_login_code "$KEK_DRILL_EMAIL" "$KEK_DRILL_PASSWORD" "$KEK_TOTP_SECRET")"
    [[ "$closed_login" == "200" ]] && ok "  TOTP login succeeds with the previous key removed (HTTP 200)" \
        || fail "STEP_8.13_CLOSED_LOGIN" "TOTP login failed after closing the window (HTTP $closed_login)"
fi
# Always leave the env file as it was (M1 invariant); shred the drill's key-bearing backups.
if [[ -f "$KEK_BACKUP_PRE" ]]; then
    cmp -s "$KEK_BACKUP_PRE" "$ENV_FILE" || { cp "$KEK_BACKUP_PRE" "$ENV_FILE"; log "  env file restored byte-identical to pre-drill state"; }
    cmp -s "$KEK_BACKUP_PRE" "$ENV_FILE" && ok "  env file byte-identical to pre-drill state (M1 invariant)" || fail "STEP_8.13_ENV_RESTORE" "env file differs from pre-drill state"
    set -a; source "$ENV_FILE"; set +a
    rm -f "$KEK_BACKUP_PRE"
fi
for f in "$ENV_FILE".pre-master-kek-*; do [[ -f "$f" ]] && { shred -u -n 1 "$f" 2>/dev/null || rm -f "$f"; }; done
trap cleanup EXIT
unset KEK_TOTP_SECRET PLAT_TOKEN drill_tok admin_tok
if [[ $FAIL -eq 0 ]]; then
    ok "Step 8.13: master-KEK rotation drill PASSED (open -> startup/endpoint re-wrap -> fail-closed tampers -> close; TOTP plaintext proof at each stage)"
fi
[[ $FAIL -eq 1 ]] && { echo -e "${RED}REHEARSAL FAIL — DO NOT TAG${NC} (gate: $FAIL_GATE) — artifacts: $ARTIFACT_DIR" >&2; exit 1; }

# ── Final verdict ──────────────────────────────────────────────────────────────
log ""
log "═══════════════════════════════════════════════════════════════"
echo -e "${GREEN}REHEARSAL PASS — safe to tag [${TIMESTAMP}]${NC}"
echo -e "Artifacts: $ARTIFACT_DIR"
log "REHEARSAL PASS — safe to tag [$TIMESTAMP]"
if [[ ${#WARNINGS[@]} -gt 0 ]]; then
    log "WARNINGS: ${#WARNINGS[@]} — read each one before tagging:"
    for w in "${WARNINGS[@]}"; do log "  - $w"; done
else
    log "WARNINGS: 0"
fi
log "Artifacts: $ARTIFACT_DIR"
log "NOTE: Receivers are stubbed. This run does NOT validate real-Gmail deliverability."
log "═══════════════════════════════════════════════════════════════"
