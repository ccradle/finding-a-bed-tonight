# Deploy Runbook — v0.58.1 (backend-only patch: SSE client disconnect is not an ERROR)

**Release class:** Backend-only patch — JAR rebuild + `--force-recreate backend frontend` (frontend recreate-only per matrix row a; no frontend rebuild). No Flyway (HWM stays **V99**), no env vars, no Prometheus/Alertmanager change, no static content. **One forced re-login for tenant users** at the recreate (per-tenant JWT keys are derived at startup from the KEK + generation; every backend recreate since v0.58.0 signs tenant users out — platform-operator tokens unaffected).
**From:** `v0.58.0` LIVE since 2026-11-29 13:05Z (backend `104997809120`, frontend `8503cb86cd3c` = `v0.58.0`, both `:latest`; HWM V99; 23 Prometheus rules; gauges `fabt_kek_*` 1/0/0).
**To:** `v0.58.1` — issue #219 (PR #221): a client dropping an SSE stream no longer produces `ERROR GlobalExceptionHandler "Unhandled exception"` plus a failed JSON write onto `text/event-stream`. CHANGELOG `[v0.58.1]`.

> **Why a same-day patch.** The ERROR lines pollute the exact signal this runbook family greps as a gate (`docker logs | grep -ci ERROR`) and would trip any log-based alerting. Five fired during the v0.58.0 smoke; one more fired since. The fix is two files and a specific exception handler, proven by a resolver-pin unit test and a mocked-emitter integration case. The operator accepted the same-day re-login (demo tenants only, community informed).

> **Steps inherited from v0.58.0** (`docs/oracle-update-notes-v0.58.0.md`) reduced to the backend-only path: no §4 env edits (already in place), no V99 (already applied), no §5.4b frontend build, no §5.7 Prometheus recreate.

---

## What's new in v0.58.1 (one-paragraph summary)

`GlobalExceptionHandler.handleAsyncRequestNotUsable` — `@ExceptionHandler(AsyncRequestNotUsableException)`, `void` with the `HttpServletResponse` parameter (Spring's documented "handled, nothing to write" shape), DEBUG log, counter `fabt.http.async_client_disconnect.count`; it wins over the `Exception.class` catch-all by type distance. `NotificationService` heartbeat and event-send: on `IOException` log at INFO ("client disconnected"), evict, `complete()` instead of `completeWithError()` so Spring does not dispatch the exception into the error advice. `sse.send.failures.total` still counts. Tests: `GlobalExceptionHandlerResolutionTest`, `SseStabilityTest.heartbeatToDisconnectedClient_isQuiet`. Diff window `v0.58.0..v0.58.1`: 2 main files, 2 test files, pom, CHANGELOG, this runbook.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache + --force-recreate; three no-op traps documented
  - file: feedback_runbook_compose_chain.md
    # why-cited: all 4 override files + --profile alerting required or postgres recreates without pgaudit (v0.50 crash loop)
  - file: feedback_deploy_old_jars.md
    # why-cited: mvn clean with -f backend/pom.xml is mandatory — the 2026-11-29 near-miss packaged a STALE jar when mvn ran from the VM repo root (no root pom)
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: no cat/grep on .env.prod; structural checks only
  - file: feedback_release_after_scans.md
    # why-cited: tag only after PR #221 CI is green; the first E2E run on the bump commit failed on Maven Central HTTP 429 (infra), re-run must be green
  - file: feedback_no_dismissing_failures.md
    # why-cited: the 429 was diagnosed from the job log (transport error on the parent POM, same pom resolved by the backend job), not assumed flaky
  - file: feedback_smoke_spec_default_target.md
    # why-cited: post-deploy Playwright smoke must use FABT_BASE_URL override against findabed.org
  - file: feedback_smoke_config_on_prod.md
    # why-cited: smoke test 13/14 or 9 flaking first attempt = rate limit, not regression (#203 tracks test 9)
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: image ids, checkout, HWM, rule count, bundle hash read from the VM 2026-11-29 ~15:30Z
  - file: feedback_verify_doc_facts_against_source.md
    # why-cited: handler/method/counter names read from the branch source
  - file: project_live_deployment_status.md
    # why-cited: From-state v0.58.0; last-good tags v0.57.5-lastgood still present
  - file: feedback_stale_sw_on_deploy.md
    not-applicable: frontend not rebuilt; bundle hash must NOT change (§6.4)
  - file: feedback_bind_mount_inode_pitfall.md
    not-applicable: deploy/prometheus unchanged in window
  - file: feedback_flyway_immutable_after_apply.md
    not-applicable: no migrations in window (HWM stays V99)
  - file: feedback_rehearsal_must_test_new_env_vars.md
    not-applicable: no new env vars; rehearsal freshness from the v0.58.0 runs (20261128-201026 / -201622) still inside 72 h, and the diff is two source files
```

---

## 2. Scope & Non-Scope

**Deploying:** v0.58.1 — backend patch for #219.

**From:** `v0.58.0`. Confirm just before deploy (on the VM):

```bash
cd ~/finding-a-bed-tonight && git describe --tags --always          # v0.58.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version' # 0.58.0
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' | grep -E '^fabt-backend:(latest|v0.58.0) '   # both 104997809120
```

**To:** `v0.58.1`. `/api/v1/version` stays `{"version":"0.58"}` (major.minor); `/actuator/info` → `0.58.1`.

**What does NOT change:** frontend image (`8503cb86cd3c`, bundle `/assets/index-BMLLHQMl.js`); Flyway (V99); `.env.prod`; the 4 compose overrides; Prometheus rules (23); Alertmanager; Postgres; host nginx; KEK gauges (1/0/0).

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` | JAR 0.58.1 (2 source files) | ☑ | ☑ — `--force-recreate backend` |
| `frontend` | backend recreate cycles the docker network; without a frontend recreate host nginx serves 502s (~30 s, v0.49 issue #3) | ☐ (no source change) | ☑ — `--force-recreate frontend` (recreate-only, no rebuild) |
| `prometheus` | `deploy/prometheus/` unchanged | ☐ | ☐ |
| `alertmanager` | unchanged | ☐ | ☐ |
| `postgres` | unchanged | ☐ | ☐ |
| Host `nginx` | unchanged | ☐ | ☐ |

> Expect ~10–30 s of host-nginx 502 after recreate until backend health is UP. **Tenant users are signed out at this moment.**

---

## 4. Pre-Deploy Gates

- [ ] **SSH access confirmed** — `ssh -i ~/.ssh/fabt-oracle ubuntu@<VM> 'uptime'`.
- [ ] **PR #221 merged; CI green on main** incl. `Backend`, `DV Access Control Canary`, `E2E`, `Legal Language Scan`, `Prometheus rules`.
- [ ] **pom is 0.58.1** — `grep -m1 -E '^    <version>' backend/pom.xml`.
- [ ] **CHANGELOG `[v0.58.1]`** heading flipped from "planned" to the ship date.
- [ ] **Re-login notice** — same-day: tell the community channel the time; login-page notice not rebuilt for a patch (operator decision).
- [ ] **Local**: `mvn -B -DskipTests -f backend/pom.xml clean package -q` → exactly one `*-0.58.1.jar`.
- [ ] **Git tag + GitHub release** — `git tag v0.58.1 && git push origin v0.58.1`; `gh release create v0.58.1 --generate-notes`; notes lead with "backend-only patch; one forced re-login".
- [ ] **VM: pg_dump backup** — `docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.58.1-$(date -u +%Y%m%d-%H%M%S).dump` (habit; no DB change).
- [ ] **VM: no shell-exported vars** — `env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'` → 0.
- [ ] **VM: before-values** — `docker logs fabt-backend --since 24h 2>&1 | grep -c '"level":"ERROR"'` (record); bundle hash (expect `/assets/index-BMLLHQMl.js`); Alertmanager active → 0.

---

## 5. Deploy Steps

### 5.1. Preserve last-good image tags

```bash
docker tag fabt-backend:latest  fabt-backend:v0.58.0-lastgood     # expect 104997809120
docker tag fabt-frontend:latest fabt-frontend:v0.58.0-lastgood    # expect 8503cb86cd3c
```

### 5.2. Checkout the v0.58.1 tag on the VM

```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.58.1 && git log --oneline -1
```

### 5.3. Verify the window is backend-only

```bash
git diff --stat v0.58.0..v0.58.1 -- backend/src/main/resources/db/migration/ infra/docker/ frontend/ deploy/prometheus/   # expect EMPTY
git diff --stat v0.58.0..v0.58.1 -- backend/src/main/java | tail -1   # expect 2 files
```

### 5.4. Backend rebuild (clean + no-cache) — note the `-f`

```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q     # -f REQUIRED: VM checkout has no root pom (2026-11-29 near-miss)
ls -la backend/target/*.jar            # exactly one *-0.58.1.jar (+ .original) — assert BEFORE docker build
docker build --no-cache -f infra/docker/Dockerfile.backend -t fabt-backend:v0.58.1 -t fabt-backend:latest .
docker images | grep fabt-backend:v0.58.1
```

### 5.5. Recreate backend + frontend (full compose chain) — THE RE-LOGIN MOMENT

```bash
cd ~/finding-a-bed-tonight
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'      # expect 0
docker compose \
    -f docker-compose.yml \
    -f ~/fabt-secrets/docker-compose.prod.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.43-flyway-ooo.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.44-pgaudit.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.52-oci-anchor.yml \
    --env-file ~/fabt-secrets/.env.prod \
    --profile alerting \
    up -d --force-recreate backend frontend
```

### 5.6. Wait for backend readiness

```bash
until curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"'; do echo "waiting..."; sleep 3; done; echo "backend is UP"
```

---

## 6. Post-Deploy Gates

### 6.1. Mandatory smoke gate (run from the OPERATOR LAPTOP — the VM has no Playwright install; confirmed 2026-11-29: `Cannot find module '@playwright/test'`)

```bash
cd <laptop checkout>/e2e/playwright
FABT_BASE_URL=https://findabed.org npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --trace on --retries=1 post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.58.1.log
# Expect 15/15 (test 9 / 13 / 14 first-attempt flake = rate limit, #203)
```

### 6.2. Version + Flyway unchanged

```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.58"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.58.1
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 99
```

### 6.3. The fix itself — disconnects are quiet (the smoke run is the natural trigger)

```bash
# The Playwright smoke opens and closes SSE sessions rapidly — exactly what produced the 5 ERRORs on v0.58.0.
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                              # expect 0
docker logs fabt-backend --since 15m 2>&1 | grep -c 'client disconnected'                           # >= 0 (INFO lines, if any clients dropped)
docker logs fabt-backend --since 15m 2>&1 | grep -c 'No converter for \[class org.fabt.shared.web.ErrorResponse\]'   # expect 0
curl -s http://localhost:9091/actuator/prometheus | grep -E '^fabt_http_async_client_disconnect_count_total|^sse_send_failures_total' | sed -E 's/\{[^}]*\}//'
# the disconnect counter appears once a client has dropped; its presence with ERROR=0 is the proof
```

### 6.4. Frontend untouched; KEK gauges steady; alerts quiet

```bash
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # /assets/index-BMLLHQMl.js (unchanged)
curl -s http://localhost:9091/actuator/prometheus | grep -E '^fabt_kek_' | sed -E 's/\{[^}]*\}//'   # 1.0 / 0.0 / 0.0
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length                # 0
```

### 6.5. Forced re-login happened cleanly
- [ ] Incognito: a pre-recreate session lands on `/login` once (no loop, no error text); fresh login + `POST /api/v1/auth/refresh` work.

---

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker tag fabt-backend:v0.58.0-lastgood fabt-backend:latest`; re-run §5.5. No DB rollback (no migrations). |
| `/actuator/info` still `0.58.0` | `:latest` not refreshed or stale JAR (check §5.4 `ls` output) — rebuild with `-f backend/pom.xml`, re-run §5.5 with explicit `fabt-backend:v0.58.1`. |
| ERROR lines still appear on SSE disconnect | Capture one full stack trace (no secrets in it); if it is a different path than `completeWithError`/`handleUnexpected`, open an issue; rollback is not required for log noise. |
| Host nginx 502 after recreate | Re-run `--force-recreate frontend`. |
| Full rollback | Retag both `-lastgood`, §5.5. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.58.1; backend image id; frontend unchanged.
- [ ] CHANGELOG `[v0.58.1]` — "planned" → ship date (if not already on the merged branch).
- [ ] Close **#219** with the §6.3 counts pasted.
- [ ] Tree-shake image tags ≥24 h after deploy — keep `v0.58.1`, `v0.58.0-lastgood`, `v0.58.0`, `v0.58.0-notice`; prune `v0.57.5-lastgood` and older (`feedback_cleanup_old_artifacts.md`, #209).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Related changes

- **PR #221** — fix(sse) #219; **issue #219**.
- `docs/oracle-update-notes-v0.58.0.md` — the release this patches.
