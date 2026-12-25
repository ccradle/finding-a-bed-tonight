# Oracle VM update notes — v0.73.0 — Coordinators see their own shelters; batch history kept; header fits on tablets

> Steps inherited from v0.72.0 (`docs/oracle-update-notes-v0.72.0.md`). One migration (three indexes), one Compose change (`node-exporter` restart policy), three Grafana dashboards. No new required setting. The scope below was written from `git diff --name-status v0.72.0..HEAD`.

**From:** `v0.72.0` LIVE since 2026-12-25 00:11Z (backend `0.72.0`; Flyway HWM 104; 33 Prometheus rules; backup timer active). **To:** `v0.73.0` — backend `0.73.0`, frontend rebuilt, Flyway HWM **105**, 33 rules (unchanged). **One forced tenant re-login** at the backend recreate.

## What's new in v0.73.0 (one-paragraph summary)

A coordinator's dashboard lists only the shelters assigned to them. Runs of the scheduled jobs are stored in the database again and survive a restart. Between 768 and 1279 px the header no longer pushes the page sideways: the account controls are in its menu, as on phones. Three Grafana dashboards query only metrics the app records. Smaller fixes: the platform tenant list comes into view, text boxes use the app background in dark mode, and the user drawer waits for the list before saying no shelters are assigned.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.3)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM and asserts exactly one *-0.73.0.jar BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting on every compose command, node-exporter included
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: no env edit in this release; nothing secret-bearing is read or printed
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: read on the VM 2026-12-25: HWM 104, 33 old batch runs with sequences in step, node-exporter restart policy "no", Grafana's bind mount
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the release PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL, which is required
  - file: feedback_smoke_config_on_prod.md
    # why-cited: --config=deploy/playwright.config.ts with the positional filter
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: the service worker caches the old bundle; check in a private window (§6.3)
  - file: feedback_found_issues_are_ours.md
    # why-cited: the restart policy was found while reading the VM for this runbook and is fixed here
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: image tags in §8
  - file: feedback_legal_claims_review.md
    # why-cited: legal-language scan 0 flagged in tracked files (§4)
not-applicable:
  - file: feedback_bind_mount_inode_pitfall.md
    # Grafana mounts the dashboards directory, not single files, so a checkout is picked up without a restart
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # FABT_BATCH_HISTORY_RETENTION_DAYS has a default (30) and is not set on the VM
```

---

## 2. Scope & Non-Scope

**In scope** (from `git diff --name-status v0.72.0..HEAD`)
- Backend `0.73.0`:
  - `GET /api/v1/shelters?mine=true` returns the caller's assigned shelters (#356).
  - Batch runs are stored in PostgreSQL (#299); runs older than 30 days are deleted at 03:40 server time, except each job's latest.
  - Gauges `fabt_bed_capacity`, `fabt_bed_occupied`, `fabt_bed_open` for non-DV shelters (#357).
  - A user status change without a status returns 400 (#358).
- Migration **V105**: three indexes on batch tables. Production has 33 old runs, so it is immediate.
- Frontend: coordinator dashboard, header, platform tenant list, user drawer, dark text boxes, sign-in code box; `es-toolkit` and `minimatch` updated.
- Grafana: `fabt-coc-analytics.json`, `fabt-hmis-bridge.json`, `fabt-virtual-thread-performance.json`.
- `docker-compose.yml`: `node-exporter` gets `restart: unless-stopped`.
- `scripts/deploy-rehearsal.sh`: Step 8.20. Docs and tests.

**Out of scope**
- Env files, the VM's own compose overrides, Prometheus rules, Alertmanager, host nginx, Cloudflare, KEK, the backup script and timer.
- The chat safety phrases and chat "near": a later release, after their review.
- `application-standard.yml` and `application-full.yml` change in comments only; production does not use them.

**What users on the demo site will see.** Coordinators see a shorter list: read on the VM 2026-12-25, every active coordinator has between one and six assigned shelters. Admin > Batch Jobs starts with runs from March 2026, then new ones.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.72.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.72.0
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 104
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 33
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length           # 0
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
systemctl is-active fabt-db-backup.timer                                                       # active (untouched)
docker inspect finding-a-bed-tonight-node-exporter-1 --format '{{.HostConfig.RestartPolicy.Name}}'   # no
```

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` + `frontend` | Both images rebuilt (JAR 0.73.0; SPA) | ☑ | ☑ (`--force-recreate backend frontend`, §5.3) |
| `node-exporter` | Restart policy in `docker-compose.yml` | ☑ | ☑ (§5.4) |
| `grafana` | Three dashboard files in a mounted directory | ☑ | ☐ (picked up without a restart; §6.1 checks) |
| `postgres` | V105 runs at backend start | ☐ | ☐ |
| `prometheus`, `alertmanager`, host `nginx` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, twice, green, on the release code**, including Step 8.20. Runs 1 and 2 (2026-12-25 20:05Z and 20:22Z, on `2b6a0c7f`): both `REHEARSAL PASS`, 21 smoke tests passed and 2 skipped.
- [ ] **Backend suite**, **frontend unit suite, lint and build**, and the **browser suites**: CI on the release PR.
- [ ] **Legal-language scan** — 0 flagged in tracked files.
- [ ] **Release PR merged; CI green on main** — pom `0.73.0`, CHANGELOG `[v0.73.0]`, this runbook.
- [ ] **Re-login notice, or the operator's waiver** — the backend recreate is one forced tenant re-login.
- [ ] **Local**: `mvn -B -DskipTests -f backend/pom.xml clean package -q` → exactly one `*-0.73.0.jar`.
- [ ] **Git tag + GitHub release** — notes lead with "Coordinators see their own shelters; batch history kept; one forced re-login".
- [ ] **SSH access confirmed.**
- [ ] **VM: before-values** — bundle hash; errors in 24 h; active alerts; the §2 lines.
- [ ] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.0. Reboot, only if the operator includes it
The server has a reboot pending for `libc6` and `dbus`. Follow `docs/operations/runbooks/oracle-vm-kernel-reboot.md` and finish its §5 before §5.1. The new kernel is already running, so its §2.5 pin does not apply. `node-exporter` has no restart policy until §5.4, so it stays down until then.

### 5.0b. Database dump (V105 changes the schema)
```bash
umask 077; docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.73.0-$(date -u +%Y%m%d-%H%M%S).dump
docker exec -i finding-a-bed-tonight-postgres-1 pg_restore -l < "$(ls -t ~/fabt-backups/fabt-pre-v0.73.0-*.dump | head -1)" | grep -c 'TABLE DATA'   # more than 40
```

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:latest  fabt-backend:v0.72.0-lastgood
docker tag fabt-frontend:latest fabt-frontend:v0.72.0-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag and verify the window
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.73.0 && git describe --tags --exact-match   # v0.73.0
git diff --name-status v0.72.0..v0.73.0 -- backend/src/main/resources/db/migration/     # exactly: A V105__batch_history_indexes.sql
git diff --name-status v0.72.0..v0.73.0 -- deploy/prometheus/ prometheus.yml infra/      # nothing
git diff --name-status v0.72.0..v0.73.0 -- grafana/ docker-compose.yml                   # three dashboards + M docker-compose.yml
```
Anything else listed means the window is not the one rehearsed: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build; recreate backend + frontend — THE RE-LOGIN MOMENT
Run this as a script **copied to the VM as a file** (`scp`), with its checksum compared by first field before it is started detached; do not send it over the session's standard input (v0.71.0 lesson). Use the commands below as they are: a listing line added to a session script ended it silently after the build at v0.71.0 and v0.71.1.
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.73.0.jar (+ .original) — if it says 0.72.0, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.73.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.73.0 -t fabt-frontend:latest .
docker images | grep -E 'fabt-(backend|frontend):v0.73.0'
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
V105 runs before the backend reports UP.

### 5.4. Recreate node-exporter with its restart policy
The §5.3 compose line, ending `up -d --no-deps node-exporter` in place of its last line. Then:
```bash
docker inspect finding-a-bed-tonight-node-exporter-1 --format '{{.HostConfig.RestartPolicy.Name}}'   # unless-stopped
curl -s 'http://localhost:9090/api/v1/query?query=fabt_backup_last_run_success' | jq -r '.data.result[0].value[1]'   # 1, after one scrape
```

## 6. Post-Deploy Gates

### 6.1. Version, header, schema, metric series, alerts, errors
```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.73"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.73.0 — if 0.72.0, the stale-JAR trap (§5.3)
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from §4
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 105
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 33 (unchanged)
# after one Prometheus scrape (about a minute); quote the URL so the shell leaves the parentheses alone
curl -s 'http://localhost:9090/api/v1/query?query=count(fabt_chat_turns_total)' | jq -r '.data.result[0].value[1]'   # 80 (unchanged)
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
# within six minutes of the start:
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT count(*) FROM batch_job_execution WHERE create_time > now() - interval '15 minutes'"   # 1 or more (before: 0)
curl -s 'http://localhost:9090/api/v1/query?query=fabt_bed_capacity' | jq -r '.data.result[0].value[1]'   # above 0
docker exec finding-a-bed-tonight-grafana-1 grep -c fabt_bed_capacity /var/lib/grafana/dashboards/fabt-coc-analytics.json   # 1 or more
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.73.0.log
# Expect every test to pass on the first attempt, as for v0.72.0. FABT_BASE_URL is required.
```

### 6.3. Behaviour checks (public path, demo tenants, private window)
- As a coordinator: "N assigned shelters" matches their assignments, and a bed count saves.
- At 1024 px wide, in English and Spanish: no sideways scroll; Sign Out is in the header menu.
- In dark mode, the shelter search box has the page's background.
- Admin > Batch Jobs lists runs dated today.

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.72.0-lastgood fabt-backend:latest`; re-run the §5.3 compose line. v0.72.0 runs with V105 in place: it adds indexes only. If Flyway names V105, STOP and read the message before any retry. |
| A coordinator sees no shelters | Check their assignments (Admin > Users > the user's drawer) before anything else: an empty list is right for someone with none. |
| No batch run stored after ten minutes | Read the log for `batch`; the jobs still do their work. Not a reason to roll back by itself. |
| Dashboards still empty | `docker restart finding-a-bed-tonight-grafana-1`. |
| Backup metric missing | `docker ps -a \| grep node-exporter`; re-run §5.4. |
| Frontend rollback | `docker tag fabt-frontend:v0.72.0-lastgood fabt-frontend:latest`, then the §5.3 compose line with `frontend` only. No re-login. |
| Full rollback | Retag both `-lastgood`, re-run the §5.3 compose line; `git checkout v0.72.0`. Another forced re-login. V105 stays; it is harmless to v0.72.0. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.73.0; both image ids; bundle hash; HWM 105; 33 rules; 80 series.
- [ ] After 2026-12-27: remove `~/fabt-secrets/*.pre-v0.65.0` and `~/fabt-backups/fabt-pre-v0.65.0-*.dump`. After a week: this release's dump.
- [ ] Execution record below.
- [ ] Tree-shake image tags at least 24 h after — keep `v0.73.0` and both `v0.72.0-lastgood`; prune older (#209).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Execution record

Deployed 2026-12-25 (UTC) by the release session from the laptop, as one script copied to the VM, checksum-compared and run detached. The operator gave the go after main CI was green on `5bb6079a`, included the reboot, and waived the re-login notice.

| Step | Result |
|---|---|
| CI | PR #362 green on `b89a9e58`; merged as `5bb6079a`; main CI, E2E and Push green before the tag |
| Before (21:27Z) | v0.72.0 / HWM 104 / 33 rules / 0 alerts / 0 errors in 24 h; bundle `index-C2PPyrHc.js` |
| §5.0b dump | Taken before the reboot; 43 tables listed by `pg_restore` |
| §5.0 reboot | Issued 21:27:18Z with one minute's notice; SSH back 21:28:44Z; backend UP by 21:29:34Z; same kernel (the reboot was for `libc6` and `dbus`). `node-exporter` stayed down, as expected |
| §5.3 | One JAR, `0.73.0`; backend `d19b54526be1`, frontend `670327dd3045`; recreate 21:31:11Z, UP 21:31:31Z |
| §5.4 | `node-exporter` running, `unless-stopped` |
| §6.1 (21:35Z) | version `0.73` / build `0.73.0`; bundle `index-C8mH9LRD.js`; HWM 105; 33 rules; 80 chat series; 0 alerts; 0 errors; 2 new batch runs stored; `fabt_bed_capacity` 657; new dashboard file visible in Grafana's container; backup metric 1 |
| §6.2 smoke | 23 of 23 on the first attempt (`logs/post-deploy-smoke-v0.73.0.log`) |
| §6.3 | Scripted, read-only: a coordinator sees "3 assigned shelters" and three cards; at 1024 px no sideways scroll in English or Spanish, menu present; dark search box has the page's background |

**Not done.** From §6.3: saving a bed count (it would change demo data) and opening Admin > Batch Jobs (the stored runs were read from the database).
