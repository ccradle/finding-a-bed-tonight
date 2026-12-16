# Oracle VM update notes — v0.64.5 — Chat lists only active holds

> Frontend-only, same procedure as v0.64.4. The backend container is not rebuilt or recreated, so there is no forced re-login.

**From:** `v0.64.4` LIVE since 2026-12-15 22:54Z (backend image `f7c96c1e71d5` reporting build `0.64.0`, frontend image `5d96c7abcead`, bundle `index-DLfg_nhz.js`, HWM 102, 33 Prometheus rules). **To:** `v0.64.5`, frontend rebuilt only. **Release class:** frontend-only.

## What's new in v0.64.5

In chat, "My holds" also listed holds from the last day whose guest had already arrived, and called them active. It now lists only active holds, like the search page.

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
    # why-cited: From-state v0.64.4, image ids, compose chain
  - file: feedback_vm_mvn_package_before_docker_build.md
    not-applicable: no backend build this release
  - file: feedback_flyway_immutable_after_apply.md
    not-applicable: no migration (HWM stays 102)
  - file: feedback_bind_mount_inode_pitfall.md
    not-applicable: no Prometheus or Alertmanager file changes
```

---

## 2. Scope & Non-Scope

**In scope:** the chat hold list (`frontend/src/chat/actions/actions.ts`), tests.

**Out of scope:** backend, database, Prometheus, Grafana, Alertmanager, Postgres, host nginx, `.env.prod`, compose files. `backend/pom.xml` is bumped to 0.64.5 for the repository version only; the running backend keeps reporting build `0.64.0`, which is correct.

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
- [ ] **pom is 0.64.5**; CHANGELOG `[v0.64.5]` carries the ship date.
- [ ] **Git tag + GitHub release published.**
- [ ] **SSH access confirmed.**
- [ ] **VM before-values:** `git describe --tags` is `v0.64.4`; live images match the From line; exported vars 0; active alerts; errors in 24 h; bundle hash.
- [ ] **No migration, env or compose change**, so no `pg_dump` and no `mvn` on the VM.
- [ ] **Laptop:** `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.1. Preserve the last-good frontend
```bash
docker tag fabt-frontend:latest fabt-frontend:v0.64.4-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.64.5 && git describe --tags --exact-match   # v0.64.5
```

### 5.3. Verify the window
```bash
git diff --name-only v0.64.4..v0.64.5 -- backend/ deploy/ grafana/ prometheus.yml infra/ docker-compose.yml   # expect ONLY backend/pom.xml; anything else means STOP
```

### 5.4. Build the frontend image (the live site keeps running)
```bash
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.64.5 -t fabt-frontend:latest .
docker images | grep -E 'fabt-frontend:v0.64.5|fabt-frontend +v0.64.5'
docker run --rm --entrypoint sh fabt-frontend:v0.64.5 -c 'ls /usr/share/nginx/html/assets/ | grep -cE "^ChatSheet-.*\.js$"'   # 1
docker run --rm --entrypoint sh fabt-frontend:v0.64.5 -c 'grep -rlF "HELD,CONFIRMED&sinceDays" /usr/share/nginx/html/assets/ | wc -l'   # 0 (at least 1 in v0.64.4)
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
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from index-DLfg_nhz.js
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # 0
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'              # 0
```

### 6.2. Mandatory smoke gate (from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.64.5.log   # 19/19, first attempt
```

### 6.3. The fix, on the live site with a demo account
Read-only: the test browser blocks every write except sign-in.
1. CoC admin: ask chat for "show my holds". The rows match the active holds the server returns.
2. Chat's request does not ask for confirmed holds.
3. With no active hold, chat says so.

### 6.4. First hour
Errors 0, no new alerts, no 5xx in the frontend log.

---

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Frontend broken, smoke fails, or 5xx | `docker tag fabt-frontend:v0.64.4-lastgood fabt-frontend:latest`, rerun the §5.5 compose command, `git checkout v0.64.4`. No data or backend step. |
| Host nginx 502 after the recreate | Confirm `fabt-frontend` is up and `nginx -t` passes; otherwise roll back as above. |
| A user still sees the old version | Reload once; the new worker takes over without closing tabs. |
| Rolled back to v0.64.4 | Chat again lists confirmed holds from the last day as active. No data is affected. Open browsers take the older version on their next check. Never roll back to v0.64.1: it reopens the shared-device problem. |

---

## 8. Post-Deploy Housekeeping

- [ ] Fill the Execution record below.
- [ ] Update `project_live_deployment_status.md` and `project_resume_point.md`.
- [ ] Prune old image tags at least 24 h later; keep `v0.64.5`, `v0.64.4-lastgood` and the live backend image.

## Execution record

Website switched 2026-12-16 00:10:41Z.

- **CI:** PRs #293, #294 and #295 and main (47d0e4d) green. On #293 one test needed a retry: it read a shared sign-in file while another test was writing it. Fixed in #295. On #295 the Prometheus rules job failed once because Docker Hub answered 403 to the image download; the rerun passed. The job now retries the download.
- **Rehearsals:** runs 1 and 2 passed on 3e5bf58, which has the same files as the tagged commit.
- **Images:** frontend `4b1758225351`, rollback `v0.64.4-lastgood` = `5d96c7abcead`. Backend untouched, build `0.64.0`.
- **Bundle:** `index-DLfg_nhz.js` to `index-DNt-JZ9_.js`.
- **Smoke:** 19/19, first attempt.
- **§6.3, live with a demo account:** 3/3. The same checks gave 0/3 on v0.64.4.
- **After:** errors 0, alerts 0, 5xx 0. The v0.64.4 one-hour check was also clean.
