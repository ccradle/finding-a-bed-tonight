# Oracle VM update notes — v0.72.0 — Search by distance; DV address policy on every shelter response

> Steps inherited from v0.71.2 (`docs/oracle-update-notes-v0.71.2.md`). No migration, no new required setting, no rule or dashboard change. The scope below was written from `git diff --name-status v0.71.2..HEAD`.

**From:** `v0.71.2` LIVE since 2026-12-24 03:08Z (backend `0.71.2`; Flyway HWM 104; 33 Prometheus rules; 80 chat metric series; backup timer active). **To:** `v0.72.0` — backend `0.72.0`, frontend rebuilt (its nginx configuration changes one header), Flyway HWM **104**, 33 rules, 80 chat metric series (all unchanged). **One forced tenant re-login** at the backend recreate.

## What's new in v0.72.0 (one-paragraph summary)

Bed search can start from a place: a ZIP code, city or county typed in "Near" on the search page, or the device's location when "Use my location" is pressed. Shelters are listed nearest first with a distance on each card, and an optional radius. A DV shelter never gets a distance and keeps the place it has in a search with no location. Separately, a defect in v0.71.2 and earlier is fixed: saving, deactivating, reactivating or creating a DV shelter returned its address and coordinates in the response whatever the tenant's DV address policy said. Every shelter response now follows the policy.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.3)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM and asserts exactly one *-0.72.0.jar BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting on the compose command
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: no env or compose edit in this release; nothing secret-bearing is read or printed
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: from-state read on the VM 2026-12-24 (v0.71.2 / build 0.71.2 / 0 alerts); the host nginx was read for Permissions-Policy (§2)
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the release PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL, which is required
  - file: feedback_smoke_config_on_prod.md
    # why-cited: --config=deploy/playwright.config.ts with the positional filter
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: the service worker caches the old bundle; check the search page in a private window (§6.3)
  - file: project_dv_leak_findings_2026_12_15.md
    # why-cited: what is shown about DV shelters changes (distance, write responses); the DV suites gate this release (§4)
  - file: feedback_rls_hides_dv_data.md
    # why-cited: §6.1 counts DV shelters as the fabt owner; counts only
  - file: feedback_found_issues_are_ours.md
    # why-cited: the write-response defect was found while building distance and is fixed here with tests
  - file: feedback_test_with_nginx_in_dev.md
    # why-cited: the header change is in the container nginx; the browser test and the rehearsal read it through nginx
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: image tags in §8
  - file: feedback_legal_claims_review.md
    # why-cited: legal-language scan 0 flagged in tracked files (§4)
not-applicable:
  - file: feedback_bind_mount_inode_pitfall.md
    # the nginx file that changes is built into the frontend image, not bind-mounted; no Prometheus, Alertmanager or Grafana file changes
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # no new env var: fabt.places.states has a default (NC) and is not set on the VM
```

---

## 2. Scope & Non-Scope

**In scope** (from `git diff --name-status v0.71.2..HEAD`)
- Backend `0.72.0`:
  - `POST /api/v1/queries/beds` applies `location` (#319): `distanceMiles`, nearest-first order among located shelters, optional `radiusMiles`.
  - `POST /api/v1/queries/places` (new): ZIP code, city or county lookup from a table inside the JAR (`places/NC.tsv`, US Census Bureau Gazetteer 2026). Allowed for demo users.
  - Shelter create, update, deactivate and reactivate responses follow the DV address policy; `locationWithheld` on shelter responses; an excluded caller cannot change a DV shelter's location or remove its DV status.
  - CSV import leaves a DV shelter's address and coordinates alone.
  - `Permissions-Policy` from Spring: `geolocation=(self), microphone=(), camera=()`.
- Frontend: "Near" field, radius, "Use my location", distance on cards (search page); the shelter form hides the location fields when the location is withheld.
- Frontend image's nginx (`infra/docker/nginx.conf.template`): the same `Permissions-Policy` value, in its four places.
- Scripts: `scripts/build-places-data.py` (run on a laptop once a year; not run at deploy); `scripts/deploy-rehearsal.sh` asserts the header.
- **Backup script** (`scripts/ops/db-backup.sh`): the manifest's row counts are read in the dump's own snapshot. The timer runs the installed copy at `/opt/fabt/db-backup.sh`, so §5.4 installs the new one. The dump format, the encryption, the bucket and the timer do not change.
- Docs and tests.

**Out of scope**
- Database (no migration), env files, compose files, Prometheus rules, Alertmanager, Grafana, Cloudflare, KEK, the backup timer's unit and schedule. `git diff --name-status v0.71.2..HEAD -- backend/src/main/resources/db/migration/ deploy/ grafana/ prometheus.yml docker-compose.yml` lists nothing.
- **Host nginx: no edit.** Read on the VM 2026-12-24: `/etc/nginx/sites-available/fabt`, `/etc/nginx/nginx.conf` and `/etc/nginx/conf.d/` contain no `Permissions-Policy`, and the live site sends exactly one such header (from the container). §6.1 checks the new value arrives once.
- Chat: it does not send a starting point yet. The microphone stays blocked by the header (#342).
- The map and address lookup for shelters: later slices of OpenSpec `location-and-map`.
- **Open, and not deploy steps:** native Spanish review of the new strings; outside DV advocacy review; iOS and Android permission prompts, checked by hand in §6.3; #344 (what the import preview says about a row matching a DV shelter).

**What users on the demo site will see.** A "Near" field and "Use my location" on the search page; distances on cards once a place is set. Demo shelters are in North Carolina, as is the bundled place table.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.71.2
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.71.2
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 104
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 33
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length           # 0
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
systemctl is-active fabt-db-backup.timer                                                       # active (untouched)
grep -c "Permissions-Policy" /etc/nginx/sites-available/fabt                                   # 0 — if not 0, STOP: the host would send a second, older value
curl -sI https://findabed.org/login | grep -i '^permissions-policy'                            # one line, geolocation=() (the value before)
```

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` + `frontend` | Both images rebuilt (JAR 0.72.0; SPA; the frontend image's nginx template) | ☑ | ☑ (`--force-recreate backend frontend`, §5.3) |
| `prometheus` | — | ☐ | ☐ |
| `postgres` | — (no migration) | ☐ | ☐ |
| `grafana` | — | ☐ | ☐ |
| `alertmanager` | — | ☐ | ☐ |
| Host `nginx` | — (sets no `Permissions-Policy`, §2) | ☐ | ☐ |
| Backup script (`/opt/fabt/db-backup.sh`) | `scripts/ops/db-backup.sh` changed | ☑ | No service: `install` the file (§5.4) |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, twice, green, on the release code**, including the new `Permissions-Policy` assertion in Step 8.12 and the backup and restore drill (Step 8.17) with the new backup script. Runs 5 and 6 (2026-12-24, on `c5c9255`): both `REHEARSAL PASS`, 21 smoke tests passed and 2 skipped. Four earlier runs that day: two failed on the rate-limit probe (a harness fault, fixed), one passed, one failed on the backup manifest (the defect fixed in this release).
- [x] **Backup self-test** — `bash scripts/ops/db-backup.test.sh`: all checks, including the one that writes rows while a backup runs (it fails against the v0.71.2 script).
- [ ] **Backend suite** on the release commit.
- [ ] **Frontend** — unit suite, lint, type check, build; chat chunk within 81,920 bytes (chat is not changed by this release).
- [ ] **Browser suites through nginx, local** — search near a place, device location, outreach, DV, chat DV attack, shelter edit, coordinator, import.
- [ ] **DV suites** — `DvAddressRedactionTest`, `BedSearchDistanceIntegrationTest`, the DV browser specs.
- [ ] **Legal-language scan** — 0 flagged in tracked files.
- [ ] **Native Spanish and DV advocacy reviews, or the operator's decision to ship before them.**
- [ ] **Release PR merged; CI green on main** — pom `0.72.0`, CHANGELOG `[v0.72.0]`, this runbook.
- [ ] **Re-login notice, or the operator's waiver** — the backend recreate is one forced tenant re-login.
- [ ] **Local**: `mvn -B -DskipTests -f backend/pom.xml clean package -q` → exactly one `*-0.72.0.jar`, and `unzip -l` of it lists `BOOT-INF/classes/places/NC.tsv`.
- [ ] **Git tag + GitHub release** — notes lead with "Search by distance; DV address policy on every shelter response; one forced re-login".
- [ ] **SSH access confirmed.**
- [ ] **VM: before-values** — bundle hash; errors in 24 h; active alerts; the §2 lines.
- [ ] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

No database dump: this release applies no migration and writes no data at startup. The nightly off-VM backup is the restore point.

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:latest  fabt-backend:v0.71.2-lastgood
docker tag fabt-frontend:latest fabt-frontend:v0.71.2-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag and verify the window
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.72.0 && git describe --tags --exact-match   # v0.72.0
git diff --name-status v0.71.2..v0.72.0 -- backend/src/main/resources/db/migration/     # nothing
git diff --name-status v0.71.2..v0.72.0 -- deploy/prometheus/ grafana/ prometheus.yml docker-compose.yml   # nothing
git diff --name-status v0.71.2..v0.72.0 -- infra/docker/                                # exactly: M infra/docker/nginx.conf.template
```
Anything else listed means the window is not the one rehearsed: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build; recreate backend + frontend — THE RE-LOGIN MOMENT
Run this as a script **copied to the VM as a file** (`scp`), with its checksum compared by first field before it is started detached; do not send it over the session's standard input (v0.71.0 lesson). Use the commands below as they are: a listing line added to a session script ended it silently after the build at v0.71.0 and v0.71.1.
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.72.0.jar (+ .original) — if it says 0.71.2, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.72.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.72.0 -t fabt-frontend:latest .
docker images | grep -E 'fabt-(backend|frontend):v0.72.0'
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'      # expect 0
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
docker exec fabt-frontend nginx -t 2>&1 | tail -1           # syntax is ok
```
The backend does not start if the place table is missing or empty, so "backend is UP" also means the table loaded.

### 5.4. Install the new backup script and take one backup with it
After §5.3 is healthy. This does not touch the running stack.
```bash
sha256sum /opt/fabt/db-backup.sh scripts/ops/db-backup.sh | awk '{print $1}'     # two different values before
sudo install -m 755 scripts/ops/db-backup.sh /opt/fabt/db-backup.sh
sha256sum /opt/fabt/db-backup.sh scripts/ops/db-backup.sh | awk '{print $1}'     # the same value twice
sudo systemctl start fabt-db-backup.service; systemctl is-failed fabt-db-backup.service   # "inactive" or "active", not "failed"
curl -s 'http://localhost:9090/api/v1/query?query=fabt_backup_last_run_success' | jq -r '.data.result[0].value[1]'   # 1, after one scrape
```
If the run fails, put the previous file back (`git show v0.71.2:scripts/ops/db-backup.sh | sudo tee /opt/fabt/db-backup.sh >/dev/null`), start the service again, and confirm success: a night without a backup is worse than a manifest that can miscount.

## 6. Post-Deploy Gates

### 6.1. Version, header, schema, metric series, alerts, errors
```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.72"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.72.0 — if 0.71.2, the stale-JAR trap (§5.3)
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from §4
curl -sI https://findabed.org/login | grep -i '^permissions-policy'                 # ONE line: geolocation=(self), microphone=(), camera=()
curl -sI https://findabed.org/api/v1/version | grep -i '^permissions-policy'        # ONE line, the same value
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' -d '{"q":"x"}' https://findabed.org/api/v1/queries/places   # 401 — the lookup needs a sign-in
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 104 (unchanged)
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 33 (unchanged)
# after one Prometheus scrape (about a minute); quote the URL so the shell leaves the parentheses alone
curl -s 'http://localhost:9090/api/v1/query?query=count(fabt_chat_turns_total)' | jq -r '.data.result[0].value[1]'   # 80 (unchanged)
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
docker logs fabt-backend --since 15m 2>&1 | grep -c 'Place lookup'                     # 1 — the table's size, logged once at start
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.72.0.log
# Expect every test to pass on the first attempt, as for v0.71.2. FABT_BASE_URL is required.
```

### 6.3. Behaviour checks (public path, demo tenants, private window)
- As an outreach worker, on the search page: type a ZIP code of the tenant's area in "Near" and press Enter. The line reads "Nearest to <ZIP>", cards show miles, nearest first among shelters with open beds.
- Choose "Within 5 miles", then "Any distance". The list shortens and returns. Press Clear: distances go.
- Type "fairview": two buttons, each naming a county. Type "zzzz": "No place matches…", and the list stays.
- As a user with DV access: with a place set, a DV shelter's card reads "Distance not shown" and the DV shelter is in the list at any radius.
- Reload the page: the place is gone (it is not kept).
- **On a phone (iOS Safari and Android Chrome), by hand:** press "Use my location". The browser asks once; Allow gives "Nearest to where you were at <time>"; Deny gives one sentence and the cursor in the place field. Neither is covered by automated tests.
- As a DV coordinator, open a DV shelter's edit form and save without a change: it saves. No address change entry is written for a save that changes no location.

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend` (a line naming `fabt.places.states` or `places/` means the table did not load); `docker tag fabt-backend:v0.71.2-lastgood fabt-backend:latest`; re-run the §5.3 compose line. No schema change to undo. |
| Search page as before | Stale service worker or bundle: hard reload or a private window; confirm the bundle hash changed (§6.1). |
| "Use my location" says not available although the browser was never asked | The header: §6.1's two lines. Two headers, or the old value, means something in front of the container sets it; find it before changing anything. |
| A DV shelter shows a distance, or moves in the list when the place changes | **Full rollback at once** (the order is computed by the backend), then file it without detail in the public tracker. |
| A DV shelter's address is shown to a role the policy excludes | **Full rollback is NOT the fix**: v0.71.2 returns it on saves. Keep v0.72.0, file it without detail, and treat it as an incident. |
| The backup run in §5.4 fails | Restore the previous script as §5.4 says, run it, confirm `fabt_backup_last_run_success` is 1, and file what the journal says (`journalctl -u fabt-db-backup.service -n 50`). |
| Frontend rollback | `docker tag fabt-frontend:v0.71.2-lastgood fabt-frontend:latest`, then the §5.3 compose line with `frontend` only. No re-login. The header returns to `geolocation=()`. |
| Full rollback | Retag both `-lastgood`, re-run the §5.3 compose line; `git checkout v0.71.2`. Another forced re-login. The DV write-response defect returns with it. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.72.0; both image ids; bundle hash; HWM 104; 33 rules; 80 series.
- [ ] Close #319.
- [ ] Remove `~/fabt-secrets/*.pre-v0.65.0` and, after 2026-12-27, `~/fabt-backups/fabt-pre-v0.65.0-*.dump` (carried from v0.66.0).
- [ ] Execution record below.
- [ ] Tree-shake image tags at least 24 h after — keep `v0.72.0` and both `v0.71.2-lastgood`; prune older (#209).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Execution record

Deployed 2026-12-25 (UTC) by the release session from the laptop, as one script copied to the VM, checksum-compared and run detached. The operator gave the go after PR #348's CI was green, and decided beforehand: ship before the native Spanish and DV advocacy reviews; re-login notice waived; the backup script fix rides along.

| Step | Result |
|---|---|
| CI | PR #348 green on `9f6e608`; merged as `58347f7`; main CI, E2E and Push green before the tag |
| Tag and release | `v0.72.0` on `58347f7`; release published |
| Before (00:09Z) | v0.71.2 / build 0.71.2 / HWM 104 / 33 rules / 0 alerts / 0 exported vars / backup timer active; host nginx sets no `Permissions-Policy`; live header `geolocation=()`; bundle `index-qj1iAL-F.js`; 0 errors in 24 h |
| §5.1 last-good | `fabt-backend:v0.71.2-lastgood` `a1d0c06b19e4`, `fabt-frontend:v0.71.2-lastgood` `a1b054204da5` |
| §5.2 window | Exact tag; migration and monitoring paths: nothing; `infra/docker/`: only `nginx.conf.template` |
| §5.3 build | One JAR, `0.72.0` (00:10:28Z); backend `174328a99350`, frontend `648f026509cc` |
| §5.3 recreate | started 00:11:26Z; backend UP 00:11:47Z; nginx configuration valid |
| §5.4 backup script | Installed copy differed before, identical after; one run at 00:34Z ended OK (Flyway 104, real upload); `fabt_backup_last_run_success` 1 |
| §6.1 | version `0.72` / build `0.72.0`; bundle `index-C2PPyrHc.js`; one `Permissions-Policy` header on the page and on the API, `geolocation=(self), microphone=(), camera=()`; place lookup without a sign-in 401; HWM 104; 33 rules; 80 chat metric series; 0 alerts; 0 errors; the place table's start line logged once |
| §6.2 smoke | 23 of 23 on the first attempt (`logs/post-deploy-smoke-v0.72.0.log`) |
| §6.3 | Scripted in a browser, read-only. Outreach worker, a ZIP code in "Near": 10 shelters, all with a distance, nearest first, no DV shelter. "zzzz": "No place matches that. Showing all shelters." After a reload the place is gone. User with DV access, same ZIP code: 13 shelters, 3 of them DV, none of the 3 with a distance or coordinates |

**Not done.** From §6.3: the radius choices, "fairview" (two counties), the phone permission prompts on iOS and Android, and the DV coordinator's save without a change. The phone prompts need a person with a phone.

**Observed.** The first §6.1 pass ran 22 minutes after the start, so its 15-minute log window missed the place table's start line; a 40-minute window shows it once, with 0 errors. The native Spanish and outside DV advocacy reviews were not done before this release.

---

## Related changes

- OpenSpec `location-and-map` (docs repo): groups 1 to 4.
