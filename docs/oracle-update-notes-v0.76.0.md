# Oracle VM update notes — v0.76.0 — My Requests: bed holds and screening requests on one page

> No migration, no new setting, no compose change, no host nginx change, no Postgres or Prometheus change. Only the backend and frontend containers are recreated.

**From:** `v0.75.0` LIVE since 2026-12-28 22:26Z (backend `0.75.0`; Flyway HWM 105; 36 Prometheus rules). **To:** `v0.76.0` — backend `0.76.0`, Flyway HWM **105** (unchanged), **36** rules (unchanged). **One forced tenant re-login** at the backend recreate.

## What's new in v0.76.0 (one-paragraph summary)

The navigation item and page "My Holds" become "My Requests". For people whose sign-in carries DV access, the page also lists their screening requests, and an accepted one shows the intake phone as a call link. A notification that a request was answered opens it there. The search page shows a worker's requests above the results and confirms when one is sent. On the demo site, opening a notification's link is counted again, and the count accepts only the kinds of link the app sends. The backend image can read its application file whatever permissions the build machine uses.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_deploy_umask_077_broke_image.md
    # why-cited: the v0.75.0 outage. §5.0 dump in its own SSH command; the script starts with umask 022 and reads the JAR inside the image before the recreate
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.4)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM and asserts one *-0.76.0.jar BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain; the same chain every time, so no container picks up a different setting
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: the §2 and §6.1 lines were run read-only on the live VM on 2026-12-29
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the release PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL, which is required
  - file: feedback_smoke_config_on_prod.md
    # why-cited: --config=deploy/playwright.config.ts with the positional filter
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: the navigation label changes; a browser with the old cached app shows "My Holds" until it reloads (§6.3 uses a private window)
not-applicable:
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # no new setting
```

---

## 2. Scope & Non-Scope

**In scope** (from `git diff --name-status v0.75.0..HEAD`)
- Frontend, My Requests (#421): `MyPastHoldsPage.tsx`, `ScreeningRequestRow.tsx`, `screeningRequest.ts`, `useMyScreeningRequests.ts`, `notificationMessages.ts`, `chat/ui/ResultCards.tsx`, `en.json`, `es.json`.
- Frontend, search page (#420, #421): `OutreachSearch.tsx`.
- Backend (#422): `DemoGuardFilter` (the notification link click count is allowed), `NotificationMetricsController` (the kind of link is limited to four values).
- `infra/docker/Dockerfile.backend` (#417): the JAR is copied with mode 644. This is the one file under `infra/` in the window.
- `pom.xml` `0.76.0`.
- `scripts/deploy-rehearsal.sh`: Step 5 builds from a mode-600 JAR and reads it inside the image; Step 8.25.
- Tests, 36 Linux comparison pictures (the navigation label), `docs/runbook-template.md`, `docs/runbook.md`, `docs/FOR-DEVELOPERS.md`, `docs/FOR-COC-ADMINS.md`.

**Out of scope**
- Migrations, `docker-compose.yml`, `deploy/`, dashboards, env files, Prometheus, Alertmanager, host nginx, Postgres settings, Cloudflare, KEK, backups.
- The public site's walkthrough screenshots and "what's new" strip still say "My Holds". They are updated after this release is live.
- Review of the new wording by a DV advocate and a native Spanish speaker (#396): open. The operator chose to ship before it.
- The server's waiting kernel update and reboot: separate, with its own go.

**What users on the demo site will see.** Errors for up to a minute while the app restarts, then the sign-in screen, once. The navigation says "My Requests". A DV outreach worker finds their screening requests on that page.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.75.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.75.0
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 105
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 36
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length           # 0
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
umask                                                                                          # 0002 or 0022, never 0077
docker exec fabt-frontend sh -c 'grep -rl "My Requests" /usr/share/nginx/html/assets | wc -l'  # 0 (1 or more after)
docker logs fabt-backend --since 24h 2>&1 | grep -c 'Demo guard blocked: POST /api/v1/metrics/notification-deeplink-click'   # any number; 0 after for new clicks
```

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` + `frontend` | Both images rebuilt | ☑ | ☑ (`--force-recreate`, §5.4) |
| host `nginx` | — | ☐ | ☐ |
| `postgres` | — | ☐ | ☐ |
| `prometheus` | — | ☐ | ☐ |
| `grafana`, `jaeger`, `otel-collector`, `alertmanager`, `node-exporter` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, green, on the release code**, including Step 5's image read check and the new Step 8.25: PASS 2026-12-29 23:50Z on the release branch with pom `0.76.0` (`logs/rehearsal-v0.76.0-run1-20261229T2350Z.log`, id 20261229-185032). Run it again if the release code changes.
- [x] **Backend suite**, **frontend unit suite, lint and build**, and the **browser suites**: CI on the release PR, and on `main` after the merge.
- [x] **Legal-language scan** — 0 flagged in tracked files.
- [x] **Release PR merged; CI green on main** — pom `0.76.0`, CHANGELOG `[v0.76.0]` with its date, this runbook.
- [x] **Re-login notice, or the operator's waiver.**
- [x] **Time of day** — not between 03:00 and 03:45 UTC, when the nightly backup runs. Check with `systemctl list-timers fabt-db-backup.timer`.
- [x] **Git tag + GitHub release** — notes lead with the My Requests page.
- [x] **SSH access confirmed.**
- [x] **VM: before-values** — bundle hash; errors in 24 h; active alerts; the §2 lines.
- [x] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.0. Database dump — in its own SSH command
```bash
docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.76.0-$(date -u +%Y%m%d-%H%M%S).dump
chmod 600 "$(ls -t ~/fabt-backups/fabt-pre-v0.76.0-*.dump | head -1)"
docker exec -i finding-a-bed-tonight-postgres-1 pg_restore -l < "$(ls -t ~/fabt-backups/fabt-pre-v0.76.0-*.dump | head -1)" | grep -c 'TABLE DATA'   # more than 40
```
The file is protected with `chmod`, not with `umask 077`. **Do not start the deploy script from this command.** On 2026-12-28 a `umask 077` set here carried into the build and took the site down for 4 minutes.

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:v0.75.0  fabt-backend:v0.75.0-lastgood
docker tag fabt-frontend:v0.75.0 fabt-frontend:v0.75.0-lastgood
```

### 5.2. Checkout the tag and verify the window
```bash
umask 022
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.76.0 && git describe --tags --exact-match   # v0.76.0
git diff --name-only v0.75.0..v0.76.0 -- backend/src/main/resources/db docker-compose.yml prometheus.yml grafana/ deploy/ infra/   # exactly: infra/docker/Dockerfile.backend
find . -path ./.git -prune -o -path ./backend/target -prune -o ! -perm -004 -print | wc -l   # 0
```
Any other file listed means the window is not the one rehearsed: STOP. A number other than 0 on the last line means unreadable files in the checkout: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build, THEN read the JAR inside the image
Run §5.1 to §5.4 as a script **copied to the VM as a file** (`scp`), checksum compared, started detached **in a new SSH command**. The script starts with `umask 022` and keeps every line below. The site stays up during the build.
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.76.0.jar — if it says 0.75.0, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.76.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.76.0 -t fabt-frontend:latest .
# the images can read their own files, and the image holds the JAR just built. Otherwise STOP: nothing has been recreated yet.
docker run --rm --entrypoint sh fabt-backend:v0.76.0 -c 'test -r app.jar && echo readable'                                   # readable
[ "$(sha256sum backend/target/*.jar | cut -d' ' -f1)" = "$(docker run --rm --entrypoint sha256sum fabt-backend:v0.76.0 /app/app.jar | cut -d' ' -f1)" ] && echo same-jar   # same-jar
docker run --rm --entrypoint sh fabt-frontend:v0.76.0 -c 'find /usr/share/nginx/html /etc/nginx/templates ! -perm -004 | wc -l'   # 0
```

### 5.4. Recreate backend + frontend — THE RE-LOGIN MOMENT
```bash
docker compose \
    -f docker-compose.yml \
    -f ~/fabt-secrets/docker-compose.prod.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.43-flyway-ooo.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.44-pgaudit.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.52-oci-anchor.yml \
    --env-file ~/fabt-secrets/.env.prod \
    --profile alerting \
    up -d --no-deps --force-recreate backend frontend
until curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"'; do echo "waiting..."; sleep 3; done; echo "backend is UP"
docker exec fabt-frontend nginx -t 2>&1 | tail -1                          # syntax is ok
```

**Keep `--no-deps` and the two service names.** Since the Docker upgrade of 2026-12-27 (Compose 5.8.1), a plain `up` recreates all nine containers once, Postgres included. That is harmless but a longer outage, and it is not part of this release.


## 6. Post-Deploy Gates

### 6.1. Version, schema, rules, the new files, alerts, errors
```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.76"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.76.0
docker ps -q | wc -l                                                     # 9
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 105
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 36
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[] | select(.health!="ok")] | length'   # 0
docker exec fabt-frontend sh -c 'grep -rl "My Requests" /usr/share/nginx/html/assets | wc -l'       # 1 or more (0 before)
docker exec fabt-frontend sh -c 'grep -rl "Mis solicitudes" /usr/share/nginx/html/assets | wc -l'   # 1 or more
docker exec fabt-backend sh -c 'ls -l app.jar' | cut -c1-10                                        # -rw-r--r--
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' -d '{}' http://localhost:8080/api/v1/metrics/notification-deeplink-click   # 401, as before: not signed in
# after one Prometheus scrape (about a minute):
curl -s 'http://localhost:9090/api/v1/query?query=fabt_backup_last_run_success' | jq -r '.data.result[0].value[1]'   # 1
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.76.0.log
# Expect every test to pass on the first attempt. FABT_BASE_URL is required.
```

### 6.3. Behaviour checks (public path, demo tenants, private window)
- The navigation says "My Requests" ("Mis solicitudes" in Spanish).
- As the DV outreach worker: request a screening at a DV shelter. The search page says it was sent and lists it above the results. My Requests shows it as Pending.
- As the ordinary outreach worker: My Requests shows bed holds only, with no mention of screening.
- After opening a notification's link, on the VM: `docker logs fabt-backend --since 10m 2>&1 | grep -c 'Demo guard blocked: POST /api/v1/metrics/notification-deeplink-click'` gives 0.

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.75.0-lastgood fabt-backend:latest`; re-run §5.4. |
| My Requests page fails or shows the wrong people's requests | Full rollback. |
| Full rollback | Retag both `-lastgood` as `latest`; `git checkout v0.75.0`; re-run §5.4. No schema change to undo. Everyone signs in again once more. |

---

## 8. Post-Deploy Housekeeping

- [x] `project_live_deployment_status.md` — v0.76.0; both image ids; bundle hash; HWM 105; 36 rules.
- [x] Execution record below.
- [ ] At least 24 h after: remove the `v0.73.x` and `v0.74.0` image tags. After a week: the v0.75.0 and v0.76.0 dumps (the dump alert fires at 10 days).
- [ ] Public site: recapture the DV walkthrough screenshots and update the "what's new" strip (my-requests-page tasks 6.2, 6.3).
- [x] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## 9. Execution record

**2026-12-30, 02:00:17Z to 02:01:53Z. One attempt, as written. No downtime beyond the restart at 02:01:36Z.** Sign-in notice waived by the operator.

- Gates: release PR #423 merged (`e01a56dc`); CI, E2E and push checks green on `main`; tag and GitHub release published before the deploy. Backup timer next due 03:20:41Z.
- Before: `v0.75.0`, images `810f5ca5f3f2` and `b6caf422fa12`, bundle `index-Dh1ExQ-k.js`, 9 containers, HWM 105, 36 rules, 0 alerts, 0 errors in 24 h, umask 0002, 0 exported settings. Dump taken in its own command (43 tables).
- Deploy: the script was copied to the VM, checksum compared, and started detached in a new command. Window was exactly `infra/docker/Dockerfile.backend`; 0 unreadable files; one JAR `finding-a-bed-tonight-0.76.0.jar`; both images read their own files and the backend image holds the JAR just built. Backend UP 17 seconds after the recreate.
- After (§6.1): backend `0.76.0`, public version `0.76`, images `fabt-backend:v0.76.0` `e4d47ff94534` and `fabt-frontend:v0.76.0` `d44eeb902495`, bundle `index-BBX4gJWq.js`, 9 containers, HWM 105, 36 rules all healthy, 0 targets down, backup success 1, 0 alerts, 0 errors, JAR mode `-rw-r--r--`, "My Requests" and "Mis solicitudes" in the served files, click endpoint 401 when not signed in. The 11 startup warnings are the known ones (security ignore patterns, out-of-order mode, deployment tier, object storage client, one meter).
- §6.2 smoke: **the first run failed 1 of 23**; the second run passed 23 of 23 on the first attempt (`logs/post-deploy-smoke-v0.76.0.log`, `-run2.log`). In the first run, test 8 timed out after 15 s because the main script file had not finished downloading in the browser. The server answered the page request in that second and shows no request for the script file then, so the file was being served from the CDN's cache; the server log has no 5xx. The same file downloaded in 0.25 s a few minutes later. The slow leg was between the CDN and the laptop; the cause of the slowness itself was not found.
- 02:14Z: 0 errors, 0 alerts, 0 click counts blocked by the demo guard, no 5xx.
- Rollback tags: `v0.75.0-lastgood` for both images.
- Open: §6.3 behaviour checks by the operator; §8 housekeeping; my-requests-page tasks 6.2 and 6.3.
