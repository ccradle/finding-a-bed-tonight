# Oracle VM update notes — v0.64.2 — Privacy on shared devices and in chat (#257)

> Frontend-only, following the v0.55.1 precedent (§5.5 there). The backend container is not rebuilt or recreated, so there is no forced re-login. Build and compose commands are inherited from v0.64.1.

**From:** `v0.64.1` LIVE since 2026-12-15 16:55Z (backend image `f7c96c1e71d5` reporting build `0.64.0`, frontend image `7ba27d94cc17`, bundle `index-BBcZwvlu.js`, HWM 102, 33 Prometheus rules). **To:** `v0.64.2`, frontend rebuilt only. **Release class:** frontend-only.

## What's new in v0.64.2

Privacy fixes for shared devices and chat. Data kept for offline use belongs to the user it was loaded for and is deleted at sign-in and sign-out. Actions saved offline are sent only by the user who made them. Sign-out reaches every open tab. Chat no longer puts typed text in the page address, and its DV shelter cards omit the county. The service worker now takes over at once, so open browsers get the update the next time they check for one (on a page load, or within a day) instead of after every tab is closed.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for the frontend, then --force-recreate frontend
  - file: feedback_runbook_compose_chain.md
    # why-cited: full 5-file chain + --profile alerting on the compose command
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: frontend rebuilt, and the worker's takeover behaviour changes in this release; §6.3 checks it
  - file: feedback_smoke_config_on_prod.md
    # why-cited: smoke invocation and pacing
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the laptop with FABT_BASE_URL
  - file: feedback_stale_jwt_auth_cache.md
    # why-cited: rm -rf deploy/.auth before the smoke
  - file: feedback_deploy_rehearsal_lessons.md
    # why-cited: green rehearsals before the tag
  - file: feedback_release_after_scans.md
    # why-cited: tag only after CI is green
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: image prune at least 24 h after
  - file: project_live_deployment_status.md
    # why-cited: From-state v0.64.1, image ids, compose chain
  - file: feedback_vm_mvn_package_before_docker_build.md
    not-applicable: no backend build this release
  - file: feedback_flyway_immutable_after_apply.md
    not-applicable: no migration (HWM stays 102)
  - file: feedback_bind_mount_inode_pitfall.md
    not-applicable: no Prometheus or Alertmanager file changes
```

---

## 2. Scope & Non-Scope

**In scope:** `frontend/src` (service worker, offline queue, sign-in and sign-out, login page, search page link handling, chat), two reworded messages in en and es, tests.

**Out of scope:** backend, database, Prometheus, Grafana, Alertmanager, Postgres, host nginx, `.env.prod`, compose files. `backend/pom.xml` is bumped to 0.64.2 for the repository version only; the running backend keeps reporting build `0.64.0`, which is correct.

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `frontend` | SPA rebuilt | ☑ | ☑ (`--force-recreate frontend`, §5.5) |
| `backend` | No Java change. The rule that frontend follows backend is one-directional, so the backend keeps running | ☐ | ☐ |
| `prometheus` | — | ☐ | ☐ |
| `alertmanager` | — | ☐ | ☐ |
| `postgres` | — | ☐ | ☐ |
| Host `nginx` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [ ] **Rehearsal green** within 72 h of the tag.
- [ ] **PR merged; CI green on main.**
- [ ] **pom is 0.64.2**; CHANGELOG `[v0.64.2]` carries the ship date.
- [ ] **Git tag + GitHub release published.**
- [ ] **SSH access confirmed.**
- [ ] **VM before-values:** `git describe --tags` is `v0.64.1`; live images match the From line; exported vars 0; active alerts; errors in 24 h; bundle hash.
- [ ] **No migration, env or compose change**, so no `pg_dump` and no `mvn` on the VM.
- [ ] **Laptop:** `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.1. Preserve the last-good frontend
```bash
docker tag fabt-frontend:latest fabt-frontend:v0.64.1-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.64.2 && git describe --tags --exact-match   # v0.64.2
```

### 5.3. Verify the window
```bash
git diff --name-only v0.64.1..v0.64.2 -- backend/ deploy/ grafana/ prometheus.yml infra/ docker-compose.yml   # expect ONLY backend/pom.xml; anything else means STOP
```

### 5.4. Build the frontend image (the live site keeps running)
```bash
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.64.2 -t fabt-frontend:latest .
docker images | grep -E 'fabt-frontend:v0.64.2|fabt-frontend +v0.64.2'
docker run --rm --entrypoint sh fabt-frontend:v0.64.2 -c 'ls /usr/share/nginx/html/assets/ | grep -cE "^ChatSheet-.*\.js$"'   # 1
docker run --rm --entrypoint sh fabt-frontend:v0.64.2 -c 'grep -cE "api-cache-v2" /usr/share/nginx/html/sw.js; grep -cE "skipWaiting" /usr/share/nginx/html/sw.js'   # both at least 1 (both 0 in v0.64.1)
```

### 5.5. Recreate the frontend ONLY
```bash
B0=$(docker inspect fabt-backend --format '{{.State.StartedAt}}')
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'      # expect 0
docker compose \
    -f docker-compose.yml \
    -f ~/fabt-secrets/docker-compose.prod.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.43-flyway-ooo.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.44-pgaudit.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.52-oci-anchor.yml \
    --env-file ~/fabt-secrets/.env.prod \
    --profile alerting \
    up -d --no-deps --force-recreate frontend
docker exec fabt-frontend nginx -t 2>&1 | tail -1           # syntax is ok
[ "$B0" = "$(docker inspect fabt-backend --format '{{.State.StartedAt}}')" ] && echo "backend untouched"
```

---

## 6. Post-Deploy Gates

### 6.1. Version, bundle, health
```bash
curl -s https://findabed.org/api/v1/version                                        # {"version":"0.64"}
curl -sf http://localhost:9091/actuator/info | jq -r .build.version                # 0.64.0: UNCHANGED, the backend was not rebuilt
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from index-BBcZwvlu.js
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # 0
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'              # 0
```

### 6.2. Mandatory smoke gate (from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.64.2.log   # 19/19, first attempt
```

### 6.3. The fixes, on the live site with demo accounts
1. One browser with service workers on: sign in as the demo DV coordinator, open the dashboard, sign out, sign in as the demo outreach worker, go offline. The shelter list request gives no answer, and no DV shelter is found in the browser's caches.
2. Chat: send two sentences it cannot understand. The search page opens with its results and the address has no `q=`.
3. DevTools, Application, Service Workers: one active worker, none waiting.

### 6.4. First hour
Errors 0, no new alerts, no 5xx in the frontend log.

---

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Frontend broken, smoke fails, or 5xx | `docker tag fabt-frontend:v0.64.1-lastgood fabt-frontend:latest`, rerun the §5.5 compose command, `git checkout v0.64.1`. No data or backend step. |
| Host nginx 502 after the recreate | Confirm `fabt-frontend` is up and `nginx -t` passes; otherwise roll back as above. |
| A user still sees the old version | Reload once; the new worker takes over without closing tabs. |
| Rolled back to v0.64.1 | The shared-device and typed-text problems return. Browsers that already have v0.64.2 keep it until every tab is closed. The offline queue stays readable by both versions. Fix forward soon. |

---

## 8. Post-Deploy Housekeeping

- [ ] Fill the Execution record below.
- [ ] Update `project_live_deployment_status.md` and `project_resume_point.md`.
- [ ] Comment on #257; keep it open for the Spanish review, which now includes `chat.openingForm`.
- [ ] Prune old image tags at least 24 h later; keep `v0.64.2`, `v0.64.1-lastgood` and the live backend image.

## Execution record

Deployed 2026-12-15. Website switched at 19:03:24Z.

- **CI:** PR #285 green. On main, the DV Access Control Canary first failed before its tests started (Maven Central answered 429 for `junit-platform-commons` 1.9.3). The rerun passed: canary 102/102, E2E 383 passed plus 1 on retry, platform 77, Gatling green. The retried test (`user-management.spec.ts:19`) reads the name field before the drawer fills it; the failure snapshot shows the name present. Not related to this release.
- **Rehearsals:** runs 1 and 2 failed at `STEP_8.17_PREREQ` because `age` was not on the shell PATH. Runs 3 and 4 passed in full on 6df2e3a.
- **Images:** frontend `0d7769d02f7e`, rollback `v0.64.1-lastgood` = `7ba27d94cc17`. Backend untouched, build `0.64.0`.
- **Bundle:** `index-BBcZwvlu.js` to `index-DtJJ2l8S.js`.
- **Smoke:** 19/19, first attempt.
- **§6.3, live with demo accounts:** all passed. The DV coordinator's shelter list was on the device while signed in and gone after sign-out; a second tab signed out; the next user, offline and online, got no DV shelter; typed chat text was in no address, request or log line; one active worker, none waiting.
- **After:** errors 0, 5xx 0, alerts 0.
