# Oracle VM update notes — v0.73.2 — Service ports on the server itself only

> No migration, no new setting, no frontend change. **This release recreates the database container**, unlike v0.73.1. The scope below was written from `git diff --name-status v0.73.1..HEAD`.

**From:** `v0.73.1` LIVE since 2026-12-25 23:41Z (backend `0.73.1`; Flyway HWM 105; 33 Prometheus rules; backup timer active). **To:** `v0.73.2` — backend `0.73.2`, Flyway HWM **105** (unchanged), 33 rules (unchanged). **One forced tenant re-login** at the backend recreate.

## What's new in v0.73.2 (one-paragraph summary)

Every port in `docker-compose.yml` is published on 127.0.0.1, so the database, dashboards and tracing tools no longer rely on the cloud firewall alone. The API documentation page's scripts leave the shipped JAR. Nothing changes on screen.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.4)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM and asserts one *-0.73.2.jar BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain; without the pgaudit override the recreated postgres would use the wrong image
  - file: feedback_pgaudit_include_dir_existing_volume.md
    # why-cited: postgres is recreated on the existing volume; §6.1 checks pgaudit is still loaded
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: a compose dry run on the VM (2026-12-25) listed exactly the five services in §3
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the release PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL, which is required
  - file: feedback_smoke_config_on_prod.md
    # why-cited: --config=deploy/playwright.config.ts with the positional filter
  - file: feedback_found_issues_are_ours.md
    # why-cited: the open ports were found while answering another question
not-applicable:
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # no new setting
```

---

## 2. Scope & Non-Scope

**In scope** (from `git diff --name-status v0.73.1..HEAD`)
- `docker-compose.yml`: ten ports move to 127.0.0.1 (alertmanager already was).
- `backend/pom.xml` and `application.yml`: version `0.73.2`; springdoc 3.0.3; swagger-ui 5.36.0, left out of the JAR; one development-only setting.
- `.github/workflows/ci.yml`, `scripts/ci/check-compose-loopback-ports.sh`, `scripts/deploy-rehearsal.sh` (step 8.21), one backend test.
- Documents.

**Out of scope**
- Migrations, frontend source, dashboards, env files, Prometheus rules, Alertmanager, host nginx, Cloudflare, KEK, the backup script and timer.
- The override files on the VM. Their `ports: []` lines do nothing and can stay.
- The chat safety phrases and chat "near": a later release, after their review.

**What users on the demo site will see.** Errors for up to a minute or two while the database and app restart, then the sign-in screen, once.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.73.1
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.73.1
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 105
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 33
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length           # 0
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SHOW shared_preload_libraries"   # note it; compared in §6.1
```

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `postgres` | Port on 127.0.0.1 | ☑ | ☑ (§5.4, with the backend stopped) |
| `prometheus`, `grafana`, `jaeger`, `otel-collector` | Port on 127.0.0.1 | ☑ | ☑ (§5.4) |
| `backend` + `frontend` | Both images rebuilt (JAR 0.73.2; the SPA source is unchanged) | ☑ | ☑ (`--force-recreate`, §5.4) |
| `alertmanager`, `node-exporter`, host `nginx` | — | ☐ | ☐ |

Grafana keeps its data inside its container, so a recreate resets it. Checked 2026-12-25: all 7 dashboards and the data source come from files, there are no hand-made accounts, alerts or keys, and the admin password comes from a setting. Prometheus history is on a volume and is kept.

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, twice, green, on the release code.** Runs 1 and 2 (2026-12-26 00:49Z and after, on `b7f1d1cb` and `aa6998d9`, the same files): both `REHEARSAL PASS`, 21 smoke tests passed and 2 skipped. The rehearsal does not start Grafana, Jaeger or the collector: check them in §6.1.
- [ ] **Backend suite**, **frontend unit suite, lint and build**, and the **browser suites**: CI on the release PR.
- [ ] **Legal-language scan** — 0 flagged in tracked files.
- [ ] **Release PR merged; CI green on main** — pom `0.73.2`, CHANGELOG `[v0.73.2]`, this runbook.
- [x] **Re-login notice, or the operator's waiver.** Waived by the operator, 2026-12-25.
- [ ] **Time of day** — not between 03:00 and 03:45 UTC, when the nightly backup runs. Check with `systemctl list-timers fabt-db-backup.timer`.
- [ ] **Git tag + GitHub release** — notes lead with "Service ports on the server itself only; the database restarts; one forced re-login".
- [ ] **SSH access confirmed.**
- [ ] **VM: before-values** — bundle hash; errors in 24 h; active alerts; the §2 lines.
- [ ] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.0. Database dump
The database container is recreated on its existing volume, so take a dump first.
```bash
umask 077; docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.73.2-$(date -u +%Y%m%d-%H%M%S).dump
docker exec -i finding-a-bed-tonight-postgres-1 pg_restore -l < "$(ls -t ~/fabt-backups/fabt-pre-v0.73.2-*.dump | head -1)" | grep -c 'TABLE DATA'   # more than 40
```

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:v0.73.1  fabt-backend:v0.73.1-lastgood
docker tag fabt-frontend:v0.73.1 fabt-frontend:v0.73.1-lastgood
```

### 5.2. Checkout the tag and verify the window
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.73.2 && git describe --tags --exact-match   # v0.73.2
git diff --name-only v0.73.1..v0.73.2 -- backend/src/main/ frontend/ grafana/ docker-compose.yml deploy/ prometheus.yml infra/
# exactly: backend/src/main/resources/application.yml and docker-compose.yml
```
Anything else listed means the window is not the one rehearsed: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build
Run §5.1 to §5.4 as a script **copied to the VM as a file** (`scp`), checksum compared, started detached. The site stays up during the build.
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.73.2.jar — if it says 0.73.1, STOP
unzip -l backend/target/finding-a-bed-tonight-0.73.2.jar | grep -c 'BOOT-INF/lib/swagger-ui-'   # 0
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.73.2  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.73.2 -t fabt-frontend:latest .
```

### 5.4. Restart the database on its new port setting, then the rest — THE OUTAGE AND RE-LOGIN MOMENT
The same Compose chain each time, ending with the line shown:
```bash
docker compose \
    -f docker-compose.yml \
    -f ~/fabt-secrets/docker-compose.prod.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.43-flyway-ooo.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.44-pgaudit.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.52-oci-anchor.yml \
    --env-file ~/fabt-secrets/.env.prod \
    --profile alerting \
    <one of the lines below>
```
```bash
docker stop fabt-backend                                                   # no writes while the database restarts
    ... up -d --no-deps --wait postgres                                    # healthy, on the same volume
    ... up -d --no-deps --force-recreate backend frontend
until curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"'; do echo "waiting..."; sleep 3; done; echo "backend is UP"
    ... --profile observability up -d --no-deps prometheus grafana jaeger otel-collector
docker exec fabt-frontend nginx -t 2>&1 | tail -1                          # syntax is ok
```

## 6. Post-Deploy Gates

### 6.1. Ports, version, schema, metric series, alerts, errors
```bash
docker ps --format '{{.Names}} {{.Ports}}' | grep -cE '0\.0\.0\.0|\[::\]'   # 0 — the point of this release
docker ps -q | wc -l                                                     # 9, as before
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SHOW shared_preload_libraries"   # same as §2
docker inspect finding-a-bed-tonight-postgres-1 --format '{{range .Mounts}}{{.Name}} {{end}}'   # finding-a-bed-tonight_postgres_data
curl -s https://findabed.org/api/v1/version                              # {"version":"0.73"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.73.2
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 105
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 33
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/login     # 200 (Grafana)
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:16686/         # 200 (Jaeger)
# after one Prometheus scrape (about a minute):
curl -s 'http://localhost:9090/api/v1/query?query=count(fabt_chat_turns_total)' | jq -r '.data.result[0].value[1]'   # 80
curl -s 'http://localhost:9090/api/v1/query?query=fabt_backup_last_run_success' | jq -r '.data.result[0].value[1]'   # 1
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.73.2.log
# Expect every test to pass on the first attempt. FABT_BASE_URL is required.
```

### 6.3. Behaviour checks (public path, demo tenants, private window)
- Sign in, sign out, sign in again; search for a bed; the live connection stays open.
- Within six minutes, a batch run dated today is stored.

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Postgres does not become healthy | `docker logs finding-a-bed-tonight-postgres-1`. The data volume is not touched by a recreate. `git checkout v0.73.1`, then the §5.4 postgres and backend lines. Restore the dump only if the volume itself is damaged, and ask the operator first. |
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.73.1-lastgood fabt-backend:latest`; re-run the §5.4 backend line. |
| A monitoring tool is unreachable | It answers on `localhost` on the VM or through a tunnel only. If it is down there too, read its log. Users are not affected. |
| Full rollback | Retag both `-lastgood`; `git checkout v0.73.1`; re-run §5.4. The ports open on every address again, behind the cloud firewall. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.73.2; both image ids; bundle hash; HWM 105; 33 rules; 80 series.
- [ ] After 2026-12-27: remove `~/fabt-secrets/*.pre-v0.65.0` and `~/fabt-backups/fabt-pre-v0.65.0-*.dump`. After a week: the v0.73.x dumps.
- [ ] Execution record below.
- [ ] Tree-shake image tags at least 24 h after — keep `v0.73.2` and both `v0.73.1-lastgood`; prune older (#209).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Execution record

**Deployed 2026-12-26.** Tag `v0.73.2` on `67541ed5`. The operator waived the re-login notice.

| Time (UTC) | Step |
|---|---|
| 13:15:57 | Before-values: 0.73.1, HWM 105, 5 containers publishing ports on every address, 0 alerts, 0 errors in 24 h. Dump taken: 43 tables |
| 13:16:03 | §5.1 last-good tags, §5.2 checkout |
| 13:17:19 | Both images built, no swagger-ui in the JAR; app stopped, database restart started |
| 13:17:26 | Database healthy on the same volume |
| 13:17:42 | Backend UP, about 23 seconds after it was stopped |
| 13:17:44 | Monitoring tools restarted |

- **The release branch passed CI, then the browser suite failed on main.** Two tests searched the page for the digits 500, and a test shelter's name contained them. Fixed in #371 (tests only) before tagging, so the tag is on that merge and not on the release merge.
- **Images:** backend `b5993048ce48`, frontend `74ae337f997e`. Bundle hash unchanged (`index-C8mH9LRD.js`), as expected.
- **§6.1:** no container publishes a port on every address; 9 containers; version 0.73.2; HWM 105; pgaudit loaded; row counts of four main tables unchanged; Grafana and Jaeger answer 200; 33 rules; no scrape target down; 80 chat series; backup metric 1; 0 alerts, 0 errors, 0 responses in the 5xx range. Grafana logged one "database is locked" line while starting, from its own token cleanup, and nothing since.
- **§6.2:** smoke 23 of 23 on the first attempt.
- **§6.3:** outreach sign-in, sign-out and sign-in again; search returned 10 shelters; live connection open for outreach and admin; batch runs dated 13:20 stored after the deploy. The 03:00 run of `dailyAggregation` and the 03:20 backup, both before this deploy, succeeded. **Not checked:** platform operator sign-in, and signing in to Grafana.
