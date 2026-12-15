# Oracle VM update notes — v0.64.1 — Chat: correct open-bed counts and refused holds (#257)

> Frontend-only, following the v0.55.1 precedent (§5.5 there). The backend container is not rebuilt or recreated, so there is no forced re-login. Build and compose commands are inherited from v0.64.0.

**From:** `v0.64.0` LIVE since 2026-12-15 14:50Z (backend image `f7c96c1e71d5`, frontend image `13dcf9c2ce78`, bundle `index-CKcRp35k.js`, HWM 102, 33 Prometheus rules). **To:** `v0.64.1`, frontend rebuilt only. **Release class:** frontend-only.

## What's new in v0.64.1

Chat result cards show Hold only when a group has beds open, count temporary beds while a surge is active, and show one count per group when none was named. A hold the server refuses (409) now gets a plain explanation and other shelters to try, not Retry. After a shelter is chosen, chat offers only the groups it has beds for. The Send label no longer overflows at 320 px in Spanish. Each chat search makes one extra read, `GET /api/v1/surge-events`.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for the frontend, then --force-recreate frontend
  - file: feedback_runbook_compose_chain.md
    # why-cited: full 5-file chain + --profile alerting on the compose command
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: frontend rebuilt; verify in a fresh browser context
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
    # why-cited: From-state v0.64.0, image ids, compose chain
  - file: feedback_vm_mvn_package_before_docker_build.md
    not-applicable: no backend build this release
  - file: feedback_flyway_immutable_after_apply.md
    not-applicable: no migration (HWM stays 102)
  - file: feedback_bind_mount_inode_pitfall.md
    not-applicable: no Prometheus or Alertmanager file changes
```

---

## 2. Scope & Non-Scope

**In scope:** `frontend/src/chat/` (actions, reducer, result cards, Send layout), two message keys in en and es, tests.

**Out of scope:** backend, database, Prometheus, Grafana, Alertmanager, Postgres, host nginx, `.env.prod`, compose files. `backend/pom.xml` is bumped to 0.64.1 for the repository version only; the running backend keeps reporting build `0.64.0`, which is correct.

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
- [ ] **pom is 0.64.1**; CHANGELOG `[v0.64.1]` carries the ship date.
- [ ] **Git tag + GitHub release published.**
- [ ] **SSH access confirmed.**
- [ ] **VM before-values:** `git describe --tags` is `v0.64.0`; live images match the From line; exported vars 0; active alerts; errors in 24 h; bundle hash.
- [ ] **No migration, env or compose change**, so no `pg_dump` and no `mvn` on the VM.
- [ ] **Laptop:** `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.1. Preserve the last-good frontend
```bash
docker tag fabt-frontend:latest fabt-frontend:v0.64.0-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.64.1 && git describe --tags --exact-match   # v0.64.1
```

### 5.3. Verify the window
```bash
git diff --name-only v0.64.0..v0.64.1 -- backend/ deploy/ grafana/ prometheus.yml infra/ docker-compose.yml   # expect ONLY backend/pom.xml; anything else means STOP
```

### 5.4. Build the frontend image (the live site keeps running)
```bash
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.64.1 -t fabt-frontend:latest .
docker images | grep -E 'fabt-frontend:v0.64.1|fabt-frontend +v0.64.1'
docker run --rm --entrypoint sh fabt-frontend:v0.64.1 -c 'ls /usr/share/nginx/html/assets/ | grep -cE "^ChatSheet-.*\.js$"'   # 1
docker run --rm --entrypoint sh fabt-frontend:v0.64.1 -c 'grep -lE "surge-events" /usr/share/nginx/html/assets/ChatSheet-*.js | wc -l'   # 1 (0 in v0.64.0)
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
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from index-CKcRp35k.js
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # 0
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'              # 0
```

### 6.2. Mandatory smoke gate (from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.64.1.log   # 19/19, first attempt
```

### 6.3. The fix, in a fresh browser
Sign in as a demo outreach worker and ask chat for `beds for a single adult`. Every card reading "No beds open" has no Hold button; every card with beds has one. Then ask for `find beds` and press Hold on a shelter that takes one group: the recap names that group without asking. Cancel it. If all shelters have beds, record that the zero case was not observable. Do not change demo data to force it.

### 6.4. First hour
Errors 0, no new alerts, no 5xx in the frontend log.

---

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Frontend broken, smoke fails, or 5xx | `docker tag fabt-frontend:v0.64.0-lastgood fabt-frontend:latest`, rerun the §5.5 compose command, `git checkout v0.64.0`. No data or backend step. |
| Host nginx 502 after the recreate | Confirm `fabt-frontend` is up and `nginx -t` passes; otherwise roll back as above. |
| A user still sees the old chat | Cached service worker; reload or clear site data. |

---

## 8. Post-Deploy Housekeeping

- [ ] Fill the Execution record below.
- [ ] Update `project_live_deployment_status.md` and `project_resume_point.md`.
- [ ] Comment on #257; keep it open for the Spanish review, which now includes `chat.hold.refused` and `chat.hold.refusedOthers`.
- [ ] Prune old image tags at least 24 h later; keep `v0.64.1`, `v0.64.0-lastgood` and the live backend image.

## Execution record

**2026-12-15 — v0.64.1 — executed from the operator laptop (scripted SSH), 16:54Z–16:55Z; live checks done by 17:00Z.**

| Step | Time (UTC) | Result |
|---|---|---|
| Gates | before 16:54 | PR #283 merged as `8619f37`; main CI green incl. Docker Build and Gatling; two green rehearsals on `711dc03` (runs 3 and 4) |
| §5.1–5.3 | 16:54 | frontend `13dcf9c2ce78` tagged `v0.64.0-lastgood`; tag checked out; window is `backend/pom.xml` only |
| §5.4 build | 16:54:43–16:55:23 | frontend `7ba27d94cc17`; chat chunk present with the new code |
| §5.5 recreate | 16:55:34 | serving after about 2 s; backend container untouched; no re-login |
| §6.1 | 16:55 | `{"version":"0.64"}`; build 0.64.0 (expected); bundle `index-BBcZwvlu.js`; 0 alerts; 0 errors |
| §6.2 smoke | 16:59 | 19/19 first attempt (`logs/post-deploy-smoke-v0.64.1.log`) |
| §6.3 | 16:59 | South Wilmington Haven: "No beds open", no Hold. Onslow Womens Reentry: Hold went straight to a recap for "Women only" (cancelled); a single adult hold was refused with the new message |

**Not observable live:** the surge case, because no surge was active. It is covered by automated tests with stubbed responses.
