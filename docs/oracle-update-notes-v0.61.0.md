# Deploy Runbook — v0.61.0 (OAuth2 redirect fix, admin fan-out, DemoGuard logout, CI retry)

**Release class:** Full — backend JAR rebuild (`OAuth2RedirectController`, `DemoGuardFilter`) **and** frontend image rebuild (SPA: shared tenant-config fetch, single-flight refresh, admin error banners; **container nginx template gains `location /oauth2/`**). No Flyway migrations, no new env vars, no Prometheus/Alertmanager/Postgres/host-nginx change.

**From:** `v0.60.0` LIVE since 2026-12-13 02:20Z (backend image `46f40676ad4e`, frontend `bc3855415645`, bundle `/assets/index-B3DHgY6s.js`; HWM V101; 25 Prometheus rules; bucket4j ACTIVE; `FABT_AUTH_REFRESH_ENROL_BEFORE=2026-12-13T02:21:00Z`).
**To:** `v0.61.0` — warroom items 1–3 (2026-12-12): **#254** DemoGuard logout, **#227** Maven retry (CI only, no prod effect), **#233** OAuth2 fix, **#224** admin fan-out + visible error state. CHANGELOG `[v0.61.0]`.

> **Steps inherited from v0.60.0** (`docs/oracle-update-notes-v0.60.0.md`) minus its migration, env-var and Prometheus steps. Adjusted for: no `.env.prod` edit, no compose edit, no Prometheus recreate; one NEW gate (the `/oauth2/` route must reach the backend through BOTH nginx layers) and one re-check (DemoGuard public-path logout is 204).

---

## What's new in v0.61.0 (one-paragraph summary)

OAuth2 sign-in was broken end to end: the authorize redirect sent the literal `{baseUrl}/oauth2/callback/…` template as `redirect_uri` and the IdP callback landed on the SPA because container nginx had no `/oauth2/` route (#233). The admin page fetched the tenant config three times per load and parallel 401s each POSTed `/auth/refresh` — under v0.60.0 rotation that replays a consumed token (#224). Public-path sign-out on the demo returned 403 from DemoGuard so refresh-token families stayed valid (#254). All three are fixed; CI wraps every `mvn` call in a transfer-failure retry (#227).

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend; three no-op traps
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: v0.60.0 shipped a stale 0.59.0 JAR because docker build ran before mvn package on the VM; §5.4 asserts the JAR version BEFORE docker build
  - file: feedback_deploy_old_jars.md
    # why-cited: mvn clean with -f backend/pom.xml; exactly one *-0.61.0.jar
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting on every compose command; no compose file is edited this release
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: no .env.prod edit this release — the from-state grep counts names only
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: container/compose names, ports and psql role were ground-truthed on the VM 2026-12-13 (v0.60.0); re-check in §2
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_platform_login_via_ssh_tunnel.md
    # why-cited: DemoGuard operator path = requests with no forwarded headers (VM localhost:8081); §6.5 proves the PUBLIC path now passes logout, so no tunnel is needed for this deploy
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL
  - file: feedback_smoke_config_on_prod.md
    # why-cited: smoke pacing + 429 guard; the suite is paced for the live nginx zones
  - file: feedback_stale_jwt_auth_cache.md
    # why-cited: rm -rf deploy/.auth before the smoke (rotating refresh tokens)
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: frontend rebuilt — verify the admin page in incognito; the bundle hash WILL change
  - file: feedback_deploy_rehearsal_lessons.md
    # why-cited: two green rehearsal runs within 72 h of the tag (logs/rehearsal-v0.61.0-run*.log)
  - file: feedback_verify_doc_facts_against_source.md
    # why-cited: route names from OAuth2RedirectController; testids from ErrorBox/UsersTab/SheltersTab; allowlist from DemoGuardFilter
  - file: feedback_test_with_nginx_in_dev.md
    # why-cited: the /oauth2/ route is a container-nginx change — invisible under bare Vite; local Playwright ran via dev-start.sh --nginx
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: prune v0.59.x tags ≥24 h after (with #209)
  - file: project_live_deployment_status.md
    # why-cited: From-state v0.60.0; compose chain; last-good tags present
  - file: project_priorities_2026_12_12.md
    # why-cited: warroom items 1–3 ship here
  - file: feedback_flyway_immutable_after_apply.md
    not-applicable: no migrations in this release (HWM stays 101)
  - file: feedback_rehearsal_must_test_new_env_vars.md
    not-applicable: no new env vars
  - file: feedback_bind_mount_inode_pitfall.md
    not-applicable: no prometheus.yml / rule-file change; no Prometheus recreate
  - file: feedback_pgaudit_include_dir_existing_volume.md
    not-applicable: postgres untouched
  - file: feedback_alertmanager_template_funcs.md
    not-applicable: alertmanager untouched
  - file: project_edge_identity_vm_facts.md
    not-applicable: host nginx / Cloudflare / ufw unchanged — the /oauth2/ route is in the CONTAINER template; host nginx already proxies every path to :8081
```

---

## 2. Scope & Non-Scope

**In scope**
- Backend `v0.61.0`: `OAuth2RedirectController` expands `{baseUrl}` per request and percent-encodes authorize params; same `redirect_uri` at token exchange. `DemoGuardFilter` allowlists `POST /api/v1/auth/logout`.
- Frontend `v0.61.0`: `TenantConfigProvider` (one `GET /tenants/{id}/config` per admin page), single-flight refresh + one `/login` redirect in `api.ts`, `ErrorBox` with `role="alert"` + Retry (`admin-users-error`, `admin-shelters-error`), StrictMode guard on the outreach beds query, 3 new i18n keys (en + es). **Container nginx template**: `location /oauth2/` → backend (same headers/zones as `/api/`). Bundle hash WILL change.
- CI only: `scripts/ci/mvn-retry.sh` around every `mvn` step (no prod effect).

**Out of scope**
- `.env.prod`, prod compose files, Flyway (HWM stays 101), Prometheus rules (25), Alertmanager, Postgres, host nginx, Cloudflare, ufw, KEK.
- Enabling an OAuth2 provider on prod — no provider is configured for the demo tenants; §6.3 proves routing + the redirect shape only.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.60.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.60.0
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' | grep -E '^fabt-(backend|frontend):latest '
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 101
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 25
curl -s -o /dev/null -w '%{http_code}\n' https://findabed.org/oauth2/authorization/no-such-provider   # 200 BEFORE (SPA index.html — the bug)
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://findabed.org/api/v1/auth/logout -H 'Content-Type: application/json' -d '{"refreshToken":"not.a.token"}'   # 403 BEFORE (DemoGuard — #254)
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
```

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` + `frontend` | Both images rebuilt (JAR; SPA + container nginx template) | ☑ | ☑ (`--force-recreate backend frontend`, §5.5) |
| `prometheus` | — | ☐ | ☐ |
| `alertmanager` | — | ☐ | ☐ |
| `postgres` | — | ☐ | ☐ |
| Host `nginx` | — (already proxies `/` → `127.0.0.1:8081`; `/oauth2/` needs nothing on the host) | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [ ] **Rehearsal within 72 h, twice, green** — `logs/rehearsal-v0.61.0-run1-20261213T1746Z.log` (PASS) and `-run4-20261213T1806Z.log` (PASS) and `-run5-20261213T1814Z.log` (PASS). Runs 2 and 3 failed on harness races, not product: run 2 grepped the `api_global` attribution line before nginx flushed it (29 × 429 were recorded); run 3 reported the backstop startup line missing on a container torn down before its log could be read. Both checks now poll briefly and `fail()` captures every rehearsal container's log into the artifact directory.
- [ ] **Local test matrix green before the PR** — backend 1616/1616 (`logs/backend-test-v0.61.0.log`); vitest 252/252; Playwright via nginx 451 passed, 1 failed = the pre-existing `reentry-story-a11y` contrast case (#229, docs repo, not this release).
- [ ] **PR merged; CI green on main** incl. `Backend` (`OAuth2RedirectControllerTest`, `DemoGuardFilterTest`, `DemoGuardIntegrationTest`), `E2E` (Playwright `oauth2-login.spec.ts` routing cases via nginx; Karate auth features), `Release gate pins`.
- [ ] **pom is 0.61.0**; **CHANGELOG `[v0.61.0]`** heading flipped with the ship date.
- [ ] **Re-login notice** — the backend recreate is one forced tenant re-login (per-tenant JWT keys derive on start). Tell the community channel the time.
- [ ] **Local**: `mvn -B -DskipTests -f backend/pom.xml clean package -q` → exactly one `*-0.61.0.jar`.
- [ ] **Git tag + GitHub release** — notes lead with "OAuth2 redirect fixed and routed; admin page one config call + visible load errors; public sign-out revokes the token family; one forced re-login at the recreate".
- [ ] **SSH access confirmed; TWO sessions open.**
- [ ] **VM: no env/compose edit** — confirm nothing is pending: `grep -nE "^\s*FABT_[A-Z_]*= " ~/fabt-secrets/.env.prod` → EMPTY.
- [ ] **VM: pg_dump backup (habit; no schema change)** — `docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.61.0-$(date -u +%Y%m%d-%H%M%S).dump && ls -la ~/fabt-backups/ | tail -1`
- [ ] **VM: before-values** — bundle hash (`curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'`); `docker logs fabt-backend --since 24h 2>&1 | grep -c '"level":"ERROR"'`; Alertmanager active alerts (`curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length`).
- [ ] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:latest  fabt-backend:v0.60.0-lastgood
docker tag fabt-frontend:latest fabt-frontend:v0.60.0-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.61.0 && git describe --tags --exact-match   # v0.61.0
```

### 5.3. Verify the window
```bash
git diff --stat v0.60.0..v0.61.0 -- backend/src/main/resources/db/migration/   # expect EMPTY
git diff --stat v0.60.0..v0.61.0 -- deploy/prometheus/ | tail -1                # expect EMPTY
git diff --stat v0.60.0..v0.61.0 -- infra/docker/ | tail -1                     # nginx.conf.template only (the /oauth2/ location)
```

### 5.4. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.61.0.jar (+ .original) — if it says 0.60.0, STOP: the build above did not run
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.61.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.61.0 -t fabt-frontend:latest .
docker images | grep -E 'fabt-(backend|frontend):v0.61.0'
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

### 5.6. Wait for backend readiness; Flyway validated (no new migrations)
```bash
until curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"'; do echo "waiting..."; sleep 3; done; echo "backend is UP"
docker logs fabt-backend 2>&1 | grep -E 'Successfully validated|Schema .* is up to date' | tail -1    # validated 101 migrations, no apply
docker exec fabt-frontend nginx -t 2>&1 | tail -1                                                      # syntax is ok
docker exec fabt-frontend grep -c 'location /oauth2/' /etc/nginx/conf.d/default.conf                   # 1 (rendered template)
```

---

## 6. Post-Deploy Gates

### 6.1. Version, bundle, alerts, errors
```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.61"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.61.0 — if 0.60.0, the stale-JAR trap (§5.4) happened
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 101 (unchanged)
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from §4
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.61.0.log
# Expect 18/18 first attempt.
```

### 6.3. OAuth2 routing through BOTH nginx layers (#233) — public path, no provider needed
```bash
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://findabed.org/oauth2/authorization/no-such-provider   # 302 https://findabed.org/login?error=provider_not_found  (was 200 index.html)
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' 'https://findabed.org/oauth2/callback/no-such-provider?code=x&state=y'   # 302 …/login?error=…  (never 200)
docker logs fabt-frontend 2>&1 | grep ' /oauth2/authorization/no-such-provider ' | tail -1 | cut -c1-200   # first field = YOUR public address (not 172.18.0.1), peer=172.18.0.1, ... 302 ... lr=PASSED proto=https
```
> The redirect-URI shape (`redirect_uri=https%3A%2F%2F<host>%2Foauth2%2Fcallback%2F…`, no `{baseUrl}`) is pinned by `OAuth2RedirectControllerTest`; with no provider configured on prod there is nothing to observe live. If a provider is ever enabled, add its `GET /oauth2/authorization/<id>` 302 Location here.

### 6.4. Admin page: one config call, not three (#224) — operator laptop, incognito
Log in as a demo tenant admin, open `/admin`, DevTools → Network, filter `config`.
- Exactly **one** `GET /api/v1/tenants/<id>/config` (was 3). Hold duration, DV policy and contact email panels all populate.
- Save a hold duration → the other two panels do not refetch. Toggle DV policy → ContactSettings switches to its DV-disabled state without a reload.
- Container log cross-check (VM): `docker logs fabt-frontend 2>&1 | grep -c 'GET /api/v1/tenants/[0-9a-f-]*/config '` taken before and after one admin page load differs by **1**.

### 6.5. DemoGuard: public sign-out reaches the backend (#254)
```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://findabed.org/api/v1/auth/logout -H 'Content-Type: application/json' -d '{"refreshToken":"not.a.token"}'   # 204 (was 403)
# Destructive mutations are still blocked publicly:
curl -s -o /dev/null -w '%{http_code}\n' -X DELETE https://findabed.org/api/v1/shelters/00000000-0000-0000-0000-000000000000 -H 'Authorization: Bearer x'   # 403
```

### 6.6. Single-flight refresh — no false reuse (#224)
Within the first hour: `curl -s http://localhost:9091/actuator/prometheus | grep -E '^fabt_auth_refresh_(reuse|unknown)_count_total'` — **reuse must not increase** from its §4 value while real users work through expired sessions (the v0.60.0 probe left it at 1). `FabtRefreshTokenReuse` stays quiet.

### 6.7. First-hour watch
```bash
docker logs fabt-backend --since 1h 2>&1 | grep -c '"level":"ERROR"'   # 0
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq -r '.[].labels.alertname'   # none
```

---

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.60.0-lastgood fabt-backend:latest`; re-run §5.5. No schema change, so the old JAR is fully compatible. |
| `/oauth2/…` still 200 (index.html) | Frontend image was not rebuilt or not recreated: `docker exec fabt-frontend grep -c 'location /oauth2/' /etc/nginx/conf.d/default.conf` → 0 means re-run §5.4 (frontend) + §5.5 (`frontend`). |
| Admin panels empty / "could not load" banner | Check the single `GET …/config` in the frontend log for its status; a 429 names the zone (`lr=REJECTED`). Retry button re-issues the one call. Rollback: `docker tag fabt-frontend:v0.60.0-lastgood fabt-frontend:latest`; §5.5 (`frontend`). |
| Public logout still 403 | Backend image stale (§6.1 version check); re-run §5.4 (`mvn package` first) + §5.5 (`backend`). |
| Full rollback | Retag both `-lastgood`, §5.5. Nothing else to undo (no env, compose, schema or rule change). |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.61.0; both image ids; bundle hash; HWM 101 (unchanged); 25 rules.
- [ ] CHANGELOG `[v0.61.0]` ship date (if not already on the merged branch).
- [ ] Comment on **#233 #224 #254** with §6.3–6.5 results (addresses masked); close them. Comment on **#227** (retry wrapper live; nginx-in-CI remains open).
- [ ] Execution record below.
- [ ] Tree-shake image tags ≥24 h after — keep `v0.61.0`, `v0.60.0-lastgood`; prune `v0.59.1-lastgood`, `v0.59.x` (#209).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Execution record

_(filled at deploy time)_

## Related changes

- Warroom priorities 2026-12-12, items 1–3; issues **#233 #224 #254 #227**.
- v0.60.0 (`docs/oracle-update-notes-v0.60.0.md`) — the rotation + DemoGuard behaviour this release corrects; its execution record names the stale-JAR deviation §5.4 guards against.

## 8. Execution record — 2026-12-13

- 19:06Z merge #256 → main `4884876`; main CI (CI, E2E, Push on main) green 19:24Z; tag `v0.61.0` + GitHub release 19:25Z.
- VM pre-state: v0.60.0 / 0.60.0, containers up 17 h, 0 alerts, 0 ERROR/24 h, Flyway 101, 0 exported vars, bundle `index-B3DHgY6s`, disk 46 %.
- Prep: `.env.prod` + `docker-compose.prod.yml` backed up (`.pre-v0.61.0`), `pg_dump` 3.5 MB, last-good tags `v0.60.0-lastgood`, checkout `4884876` (= tag), `mvn -B -DskipTests -f backend/pom.xml clean package -q` → `finding-a-bed-tonight-0.61.0.jar` asserted BEFORE `docker build --no-cache` of both images (lesson from v0.60.0).
- 19:25:45Z `up -d --no-deps --force-recreate backend frontend` (5-file chain); backend UP 19:26:06Z (21 s); one forced tenant re-login.
- Gates: version `0.61.0` / public `0.61`; Flyway 101, `No migration necessary`, 90 validated; `Rate-limit backstop: bucket4j ACTIVE`; 0 ERROR; 0 alerts; bundle `index-l4-4XKE8`; container nginx renders `location /oauth2/` and `nginx -t` ok; public `GET /oauth2/authorization/no-such-provider` → 302 `/login?error=provider_not_found`; `GET /oauth2/callback/x?code&state` → 302 `/login?error=invalid_state`; demo login → `POST /auth/logout` 204 → refresh with the same token 401 (#254); admin tenant-config fetch observed once per page load; smoke 18/18 (2.2 m, `logs/post-deploy-smoke-v0.61.0.log`).
- Deviations: none. Rollback not needed (`v0.60.0-lastgood` tags retained ≥ 24 h).
