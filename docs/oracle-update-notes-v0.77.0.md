# Oracle VM update notes — v0.77.0 — DV figures and DV shelters stay protected in reports, analytics and import; chat fixes

> No migration, no new setting, no compose change, no host nginx change, no Postgres or Prometheus change. Only the backend and frontend containers are recreated. One response header changes its value (`Permissions-Policy`, §2).

**From:** `v0.76.0` LIVE since 2026-12-30 02:01Z (backend `0.76.0`; Flyway HWM 105; 36 Prometheus rules). **To:** `v0.77.0` — backend `0.77.0`, Flyway HWM **105** (unchanged), **36** rules (unchanged). **One forced tenant re-login** at the backend recreate.

## What's new in v0.77.0 (one-paragraph summary)

A combined DV figure is held back in every export and push when it is too small to protect anyone (#259). Analytics never lists a DV shelter, and a capacity total contains DV beds only while the combined DV figure may be published (#425). Importing shelters needs DV access wherever DV shelter operations are on (#344). In the chat: a coordinator is offered only their assigned shelters (#357), names are shown as entered (#325), the conversation is cleared when the panel closes (#370, part), and the site's own pages may use the microphone, so the voice button can work (#342).

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_deploy_umask_077_broke_image.md
    # why-cited: the v0.75.0 outage. §5.0 dump in its own SSH command; the script starts with umask 022 and reads the JAR inside the image before the recreate
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.4)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM and asserts one *-0.77.0.jar BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain; the same chain every time, so no container picks up a different setting
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: the §2 lines were run read-only on the live VM on 2026-12-31 22:51Z; the host nginx was read for Permissions-Policy
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the release PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL, which is required
  - file: feedback_smoke_config_on_prod.md
    # why-cited: --config=deploy/playwright.config.ts with the positional filter
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: the chat and import pages change; §6.3 uses a private window so the old cached app is not what is checked
  - file: feedback_rls_hides_dv_data.md
    # why-cited: DV shelters are involved in three of the changes; any database check in §6 uses the fabt owner and is read-only
not-applicable:
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # no new setting
```

---

## 2. Scope & Non-Scope

**In scope** (from `git diff --name-status v0.76.0..HEAD`)
- Backend, DV small-count rule (#259): new `shared/dv/DvAggregatePolicy`; `HicPitExportService`, `HmisTransformer`, `HmisExportController`, `AnalyticsService`.
- Backend, analytics (#425): `AnalyticsService`, `DailyUtilizationSummaryRepository`, `AnalyticsController` (descriptions).
- Backend, import (#344): `ShelterImportService`, `ImportController`, `ShelterService` (one read-only method).
- Backend, header (#342): `SecurityConfig` sends `Permissions-Policy: geolocation=(self), microphone=(self), camera=()`.
- Frontend image's nginx (`infra/docker/nginx.conf.template`, #342): the same header value, in its four places. This is the one file under `infra/` in the window.
- Frontend, chat: `chat/actions/actions.ts` (#357), `chat/useChatText.ts` (#325), `chat/dialogue/reducer.ts`, `types.ts`, `useChatDialogue.ts` (#370), `chat/voice/useSpeechRecognition.ts` (#342).
- Frontend, import pages (#344): `HsdsImportPage.tsx`, `TwoOneOneImportPage.tsx`, `en.json`, `es.json`.
- `pom.xml` `0.77.0`.
- `scripts/deploy-rehearsal.sh`: the header assertion expects the new value. `dev-start.sh` (#430): local development only.
- Tests (backend, unit, browser, Karate, Gatling), `docs/runbook.md`, `docs/FOR-COC-ADMINS.md`, `docs/shelter-import-format.md`.

**Out of scope**
- Migrations, `docker-compose.yml`, `deploy/`, dashboards, env files, Prometheus, Alertmanager, Postgres settings, Cloudflare, KEK, backups.
- **Host nginx: no edit.** Read on the VM 2026-12-31: `/etc/nginx/sites-available/fabt` contains no `Permissions-Policy`, and the live site sends exactly one such header (from the container).
- Review of new wording by a DV advocate and a native Spanish speaker (#396): open. One new Spanish message ships in this release (the import pages).
- The server's kernel: rebooted into `6.8.0-1074-oracle` on 2026-12-31 23:10Z, before this release. Nothing waiting.

**What users on the demo site will see.** Errors for up to a minute while the app restarts, then the sign-in screen, once. The chat's microphone button can be used in browsers that support it. On the demo site the import pages are refused by the demo protection, as before, so the import change is not visible there.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.76.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.76.0
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 105
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 36
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length           # 0
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
umask                                                                                          # 0002 or 0022, never 0077
grep -c "Permissions-Policy" /etc/nginx/sites-available/fabt                                   # 0 — if not 0, STOP: the host would send a second, older value
curl -sI https://findabed.org/login | grep -i '^permissions-policy'                            # one line: geolocation=(self), microphone=(), camera=() (the value before)
docker exec fabt-frontend sh -c 'grep -rl "needs DV access" /usr/share/nginx/html/assets | wc -l'  # 0 (1 or more after)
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

- [x] **Rehearsal within 72 h, green, on the release code**, including the `Permissions-Policy` assertion with the new value: PASS 2026-12-31 23:22Z on the release branch with pom `0.77.0` (`logs/rehearsal-v0.77.0-run2-20261231T2322Z.log`, id 20261231-182255; 174 checks, 0 failed). Run 1 is discarded: the checkout was switched to another branch while it ran. Run it again if the release code changes.
- [x] **Backend suite**, **frontend unit suite, lint and build**, and the **browser suites**: CI on the release PR, and on `main` after the merge.
- [x] **Legal-language scan** — 0 flagged in tracked files.
- [x] **Release PR merged; CI green on main** — pom `0.77.0`, CHANGELOG `[v0.77.0]` with its date, this runbook.
- [x] **Re-login notice, or the operator's waiver.** Waived by the operator, 2027-01-01.
- [x] **Time of day** — not between 03:00 and 03:45 UTC, when the nightly backup runs. Check with `systemctl list-timers fabt-db-backup.timer`.
- [x] **Git tag + GitHub release** — notes lead with the DV protections.
- [x] **SSH access confirmed.**
- [x] **VM: before-values** — bundle hash; errors in 24 h; active alerts; the §2 lines.
- [x] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.0. Database dump — in its own SSH command
```bash
docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.77.0-$(date -u +%Y%m%d-%H%M%S).dump
chmod 600 "$(ls -t ~/fabt-backups/fabt-pre-v0.77.0-*.dump | head -1)"
docker exec -i finding-a-bed-tonight-postgres-1 pg_restore -l < "$(ls -t ~/fabt-backups/fabt-pre-v0.77.0-*.dump | head -1)" | grep -c 'TABLE DATA'   # more than 40
```
The file is protected with `chmod`, not with `umask 077`. **Do not start the deploy script from this command.** On 2026-12-28 a `umask 077` set here carried into the build and took the site down for 4 minutes.

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:v0.76.0  fabt-backend:v0.76.0-lastgood
docker tag fabt-frontend:v0.76.0 fabt-frontend:v0.76.0-lastgood
```

### 5.2. Checkout the tag and verify the window
```bash
umask 022
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.77.0 && git describe --tags --exact-match   # v0.77.0
git diff --name-only v0.76.0..v0.77.0 -- backend/src/main/resources/db docker-compose.yml prometheus.yml grafana/ deploy/ infra/   # exactly: infra/docker/nginx.conf.template
find . -path ./.git -prune -o -path ./backend/target -prune -o ! -perm -004 -print | wc -l   # 0
```
Any other file listed means the window is not the one rehearsed: STOP. A number other than 0 on the last line means unreadable files in the checkout: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build, THEN read the JAR inside the image
Run §5.1 to §5.4 as a script **copied to the VM as a file** (`scp`), checksum compared, started detached **in a new SSH command**. The script starts with `umask 022` and keeps every line below. The site stays up during the build.
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.77.0.jar — if it says 0.76.0, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.77.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.77.0 -t fabt-frontend:latest .
# the images can read their own files, and the image holds the JAR just built. Otherwise STOP: nothing has been recreated yet.
docker run --rm --entrypoint sh fabt-backend:v0.77.0 -c 'test -r app.jar && echo readable'                                   # readable
[ "$(sha256sum backend/target/*.jar | cut -d' ' -f1)" = "$(docker run --rm --entrypoint sha256sum fabt-backend:v0.77.0 /app/app.jar | cut -d' ' -f1)" ] && echo same-jar   # same-jar
docker run --rm --entrypoint sh fabt-frontend:v0.77.0 -c 'find /usr/share/nginx/html /etc/nginx/templates ! -perm -004 | wc -l'   # 0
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
curl -s https://findabed.org/api/v1/version                              # {"version":"0.77"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.77.0
docker ps -q | wc -l                                                     # 9
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 105
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 36
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[] | select(.health!="ok")] | length'   # 0
docker exec fabt-frontend sh -c 'grep -rl "needs DV access" /usr/share/nginx/html/assets | wc -l'   # 1 or more (0 before)
docker exec fabt-backend sh -c 'ls -l app.jar' | cut -c1-10                                        # -rw-r--r--
curl -sI https://findabed.org/login | grep -i '^permissions-policy'                 # ONE line: geolocation=(self), microphone=(self), camera=()
curl -sI https://findabed.org/api/v1/version | grep -i '^permissions-policy'        # ONE line, the same value
curl -sI https://findabed.org/assets/does-not-exist.js | grep -i '^permissions-policy'   # ONE line, the same value
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://localhost:8080/api/v1/import/211   # 401, as before: not signed in
# after one Prometheus scrape (about a minute):
curl -s 'http://localhost:9090/api/v1/query?query=fabt_backup_last_run_success' | jq -r '.data.result[0].value[1]'   # 1
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.77.0.log
# Expect every test to pass on the first attempt. FABT_BASE_URL is required.
```

### 6.3. Behaviour checks (public path, demo tenants, private window)
- Open the chat as an outreach worker. In a browser with speech input (Chrome), the microphone button is shown, and pressing it brings the browser's own permission question for findabed.org.
- Close the chat panel and open it again: it starts with the greeting, not the previous conversation.
- As a coordinator, ask the chat to update bed counts: only that coordinator's assigned shelters are offered.
- As the CoC admin, open Admin → Analytics: the utilization chart and the capacity table load without error, and no DV shelter is named.
- As the CoC admin, open the 2-1-1 import page: it loads. (The demo protection refuses the upload itself, as before.)

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.76.0-lastgood fabt-backend:latest`; re-run §5.4. |
| Two `Permissions-Policy` headers, or the old value | Frontend rollback (next row), then find which layer adds the second header before trying again. |
| Frontend rollback | `docker tag fabt-frontend:v0.76.0-lastgood fabt-frontend:latest`, then the §5.4 compose line with `frontend` only. No re-login. The header on pages returns to `microphone=()`, and the microphone button is hidden again. |
| Analytics, exports or import fail | Full rollback. |
| Full rollback | Retag both `-lastgood` as `latest`; `git checkout v0.76.0`; re-run §5.4. No schema change to undo. Everyone signs in again once more. |

---

## 8. Post-Deploy Housekeeping

- [x] `project_live_deployment_status.md` — v0.77.0; both image ids; bundle hash; HWM 105; 36 rules.
- [x] Execution record below.
- [ ] At least 24 h after: remove the `v0.73.x`, `v0.74.0` and `v0.75.0` image tags. After a week: the v0.76.0 and v0.77.0 dumps (the dump alert fires at 10 days).
- [x] `project_dv_import_access_gap.md` — mark resolved and live.
- [x] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## 9. Execution record

**Deployed 2027-01-01, live at 00:41Z.** Operator go: "Waived and go for deploy". Re-login notice waived.

| Step | Result |
|---|---|
| Before (00:38Z) | v0.76.0 / build 0.76.0 / HWM 105 / 36 rules / 0 alerts / 9 containers / 0 exported vars / umask 0002 / 0 backend errors in 24 h; host nginx sets no `Permissions-Policy`; live header `microphone=()`; bundle `index-BBX4gJWq.js` |
| §5.0 dump | `fabt-pre-v0.77.0-20270101-003857.dump`, 4.3 MB, mode 600, 43 tables; its own SSH command, umask 0002 |
| Script | Copied to the VM, checksums equal, started detached in a new SSH command at 00:39:17Z |
| §5.1 to §5.3 | Last-good tags kept; tag `v0.77.0`; window exactly `infra/docker/nginx.conf.template`; one `finding-a-bed-tonight-0.77.0.jar`; both images built; image reads its JAR, `same-jar`; frontend image carries the new header value in its four places |
| §5.4 | Recreate at 00:40:47Z; backend UP and script done at 00:41:04Z. Site errors for under 20 s. |
| §6.1 (00:42Z) | `{"version":"0.77"}` / build 0.77.0 / 9 containers / HWM 105 / 36 rules, 0 unhealthy / JAR `-rw-r--r--` / import without sign-in 401 / backup metric 1 / 0 alerts / 0 errors; bundle `index-Qkqb9Jpw.js` |
| Header | Exactly one `Permissions-Policy` on `/login`, `/api/v1/version` and a missing asset: `geolocation=(self), microphone=(self), camera=()` |
| §6.2 smoke | 23 of 23 passed on the first attempt, from the operator laptop (`logs/post-deploy-smoke-v0.77.0.log`) |
| §6.3, by API as the demo CoC admin | Utilization 200 with 10 shelters listed, none of the CoC's 3 DV shelters among them; capacity 200 with `dv_included` on each day; DV summary 200 |
| §6.3, not done | The chat microphone, chat reopening and coordinator's shelter list were not checked by hand in a browser on the live site. The import page was not opened. |
| Rollback images | `fabt-backend:v0.76.0-lastgood`, `fabt-frontend:v0.76.0-lastgood` |

**Not part of the runbook, same evening:** kernel reboot at 2026-12-31 23:10Z (see `docs/operations/runbooks/oracle-vm-kernel-reboot.md`, run 3).

**Found while preparing:** the rehearsal's file-owner check has been skipping for the Prometheus and Alertmanager images (#436).
