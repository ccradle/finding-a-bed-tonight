# Oracle VM update notes — v0.64.3 — Chat: buttons that work and fewer dead ends (#257)

> Frontend-only, same procedure as v0.64.2. The backend container is not rebuilt or recreated, so there is no forced re-login.

**From:** `v0.64.2` LIVE since 2026-12-15 19:03Z (backend image `f7c96c1e71d5` reporting build `0.64.0`, frontend image `0d7769d02f7e`, bundle `index-DtJJ2l8S.js`, HWM 102, 33 Prometheus rules). **To:** `v0.64.3`, frontend rebuilt only. **Release class:** frontend-only.

## What's new in v0.64.3

Chat fixes from a usability pass. Card buttons act on their own card, the Unmet demand button works, and count updates show the resulting number before Confirm. CoC admins can use holds in chat and open Bed Maintenance. Chat shows the age of each count, lists every match, stays open after two misses, and offers holds only for shelters in its search results.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for the frontend, then --force-recreate frontend
  - file: feedback_runbook_compose_chain.md
    # why-cited: full 5-file chain + --profile alerting on the compose command
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: frontend rebuilt; since v0.64.2 open browsers take the new version on their next check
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
    # why-cited: From-state v0.64.2, image ids, compose chain
  - file: feedback_vm_mvn_package_before_docker_build.md
    not-applicable: no backend build this release
  - file: feedback_flyway_immutable_after_apply.md
    not-applicable: no migration (HWM stays 102)
  - file: feedback_bind_mount_inode_pitfall.md
    not-applicable: no Prometheus or Alertmanager file changes
```

---

## 2. Scope & Non-Scope

**In scope:** `frontend/src/chat`, chat messages in en and es, tests.

**Out of scope:** backend, database, Prometheus, Grafana, Alertmanager, Postgres, host nginx, `.env.prod`, compose files. `backend/pom.xml` is bumped to 0.64.3 for the repository version only; the running backend keeps reporting build `0.64.0`, which is correct.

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
- [ ] **pom is 0.64.3**; CHANGELOG `[v0.64.3]` carries the ship date.
- [ ] **Git tag + GitHub release published.**
- [ ] **SSH access confirmed.**
- [ ] **VM before-values:** `git describe --tags` is `v0.64.2`; live images match the From line; exported vars 0; active alerts; errors in 24 h; bundle hash.
- [ ] **No migration, env or compose change**, so no `pg_dump` and no `mvn` on the VM.
- [ ] **Laptop:** `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.1. Preserve the last-good frontend
```bash
docker tag fabt-frontend:latest fabt-frontend:v0.64.2-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.64.3 && git describe --tags --exact-match   # v0.64.3
```

### 5.3. Verify the window
```bash
git diff --name-only v0.64.2..v0.64.3 -- backend/ deploy/ grafana/ prometheus.yml infra/ docker-compose.yml   # expect ONLY backend/pom.xml; anything else means STOP
```

### 5.4. Build the frontend image (the live site keeps running)
```bash
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.64.3 -t fabt-frontend:latest .
docker images | grep -E 'fabt-frontend:v0.64.3|fabt-frontend +v0.64.3'
docker run --rm --entrypoint sh fabt-frontend:v0.64.3 -c 'ls /usr/share/nginx/html/assets/ | grep -cE "^ChatSheet-.*\.js$"'   # 1
docker run --rm --entrypoint sh fabt-frontend:v0.64.3 -c 'grep -rlE "counts searches, not people" /usr/share/nginx/html/assets/ | wc -l'   # at least 1 (0 in v0.64.2)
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
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from index-DtJJ2l8S.js
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # 0
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'              # 0
```

### 6.2. Mandatory smoke gate (from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.64.3.log   # 19/19, first attempt
```

### 6.3. The fixes, on the live site with demo accounts
Block `POST /api/v1/metrics/chat-turn` and every other write in the test browser, so the checks neither change demo data nor count as chat use.
1. CoC admin: Unmet demand answers. Hold on a card reaches the recap. Bed Maintenance opens.
2. Outreach worker: search twice, then tap Hold on the first list. The recap names the shelter on that card.
3. DV coordinator: Hold a bed offers "Search first" and no shelters. A DV shelter in the results leads to the screening request. Count updates show a number before Confirm.
4. Two messages chat cannot understand: the chat stays open.

### 6.4. First hour
Errors 0, no new alerts, no 5xx in the frontend log.

---

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Frontend broken, smoke fails, or 5xx | `docker tag fabt-frontend:v0.64.2-lastgood fabt-frontend:latest`, rerun the §5.5 compose command, `git checkout v0.64.2`. No data or backend step. |
| Host nginx 502 after the recreate | Confirm `fabt-frontend` is up and `nginx -t` passes; otherwise roll back as above. |
| A user still sees the old version | Reload once; the new worker takes over without closing tabs. |
| Rolled back to v0.64.2 | The chat problems listed above return. Open browsers take the older version on their next check. Never roll back to v0.64.1: it reopens the shared-device problem. |

---

## 8. Post-Deploy Housekeeping

- [ ] Fill the Execution record below.
- [ ] Update `project_live_deployment_status.md` and `project_resume_point.md`.
- [ ] Comment on #257; keep it open for the Spanish review, which now includes the chat messages new in v0.64.3.
- [ ] Prune old image tags at least 24 h later; keep `v0.64.3`, `v0.64.2-lastgood` and the live backend image.

## Execution record

Deployed 2026-12-15. Website switched at 21:22:57Z.

- **CI:** PRs #288 and #289 green; main green on 8d820db with no retries. Two tests needed a retry in earlier runs. Both are faults in the tests, fixed in the follow-up PR: the chat contrast check ran while the panel was fading in, and two password tests shared one account at the same time.
- **Rehearsals:** runs 1 and 2 passed in full on 5ac4fce. The only later change before the tag was the changelog date.
- **Images:** frontend `2065c88d880b`, rollback `v0.64.2-lastgood` = `0d7769d02f7e`. Backend untouched, build `0.64.0`.
- **Bundle:** `index-DtJJ2l8S.js` to `index-BMBzCcay.js`.
- **Smoke:** 19/19, first attempt.
- **§6.3, live with demo accounts:** 12/12. The same checks gave 1/10 on v0.64.2 before the switch. No hold, release or count request was sent by these checks.
- **After:** errors 0, alerts 0.
