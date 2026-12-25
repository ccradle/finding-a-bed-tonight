# Oracle VM update notes — v0.73.1 — Backend library security update

> Steps inherited from v0.73.0 (`docs/oracle-update-notes-v0.73.0.md`). No migration, no Compose change, no new setting. The scope below was written from `git diff --name-status v0.73.0..HEAD`.

**From:** `v0.73.0` LIVE since 2026-12-25 21:31Z (backend `0.73.0`; Flyway HWM 105; 33 Prometheus rules; backup timer active). **To:** `v0.73.1` — backend `0.73.1`, Flyway HWM **105** (unchanged), 33 rules (unchanged). **One forced tenant re-login** at the backend recreate.

## What's new in v0.73.1 (one-paragraph summary)

Spring Boot goes from 4.0.5 to 4.0.11 and brings 121 libraries to newer patch versions. Published advisories in the shipped backend libraries go from 107 to 3, none rated high or critical. CI looks the shipped libraries up on every pull request and fails on a high or critical advisory. Nothing changes on screen.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.3)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM, asserts one *-0.73.1.jar and the Spring Boot version inside it BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting
  - file: feedback_escalate_to_fable.md
    # why-cited: security-sensitive change; the operator approved going ahead without that review on 2026-12-25
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: read on the VM 2026-12-25: HWM 105, 33 rules, no mail setting names in the env or compose overrides
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the release PR's CI is green, the new advisory job included
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL, which is required
  - file: feedback_smoke_config_on_prod.md
    # why-cited: --config=deploy/playwright.config.ts with the positional filter
  - file: feedback_found_issues_are_ours.md
    # why-cited: the switched-off scan was found while checking a document
  - file: feedback_legal_claims_review.md
    # why-cited: two documents claimed a scan that was not running; corrected here
not-applicable:
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # no new setting
```

---

## 2. Scope & Non-Scope

**In scope** (from `git diff --name-status v0.73.0..HEAD`)
- `backend/pom.xml`: version `0.73.1`; Spring Boot 4.0.11. Notable managed versions: Spring Framework 7.0.12, Spring Security 7.0.10, Tomcat 11.0.30, Jackson 3.1.9 and 2.21.9, PostgreSQL driver 42.7.15.
- `.github/workflows/ci.yml` and `scripts/ci/check-dependency-advisories.py`: the advisory check.
- Documents.

**Out of scope**
- Migrations, frontend source, Compose files, dashboards, env files, Prometheus rules, Alertmanager, host nginx, Cloudflare, KEK, the backup script and timer.
- The three remaining advisories, all moderate, in OpenTelemetry 1.55: its version is set by Spring Boot 4.0.
- The script library bundled in Swagger UI: development only, because the API documentation is switched off on the VM (checked 2026-12-25). The advisory check does not look inside bundled scripts.
- The chat safety phrases and chat "near": a later release, after their review.

**What users on the demo site will see.** Only the sign-in screen, once.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.73.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.73.0
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 105
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 33
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length           # 0
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
systemctl is-active fabt-db-backup.timer                                                       # active (untouched)
```

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` + `frontend` | Both images rebuilt (JAR 0.73.1; the SPA source is unchanged) | ☑ | ☑ (`--force-recreate backend frontend`, §5.3) |
| `postgres`, `node-exporter`, `grafana`, `prometheus`, `alertmanager`, host `nginx` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, twice, green, on the release code.** Runs 1 and 2 (2026-12-25 22:25Z and 22:42Z, on `79388996`): both `REHEARSAL PASS`, 21 smoke tests passed and 2 skipped.
- [ ] **Backend suite**, **frontend unit suite, lint and build**, and the **browser suites**: CI on the release PR.
- [ ] **Legal-language scan** — 0 flagged in tracked files.
- [ ] **Release PR merged; CI green on main** — pom `0.73.1`, CHANGELOG `[v0.73.1]`, this runbook.
- [ ] **Re-login notice, or the operator's waiver** — the backend recreate is one forced tenant re-login.
- [ ] **Local**: `mvn -B -DskipTests -f backend/pom.xml clean package -q` → exactly one `*-0.73.1.jar`.
- [ ] **Git tag + GitHub release** — notes lead with "Backend library security update; one forced re-login".
- [ ] **SSH access confirmed.**
- [ ] **VM: before-values** — bundle hash; errors in 24 h; active alerts; the §2 lines.
- [ ] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.0. Database dump
No schema change, but the PostgreSQL driver changes.
```bash
umask 077; docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.73.1-$(date -u +%Y%m%d-%H%M%S).dump
docker exec -i finding-a-bed-tonight-postgres-1 pg_restore -l < "$(ls -t ~/fabt-backups/fabt-pre-v0.73.1-*.dump | head -1)" | grep -c 'TABLE DATA'   # more than 40
```

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:latest  fabt-backend:v0.73.0-lastgood
docker tag fabt-frontend:latest fabt-frontend:v0.73.0-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag and verify the window
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.73.1 && git describe --tags --exact-match   # v0.73.1
git diff --name-status v0.73.0..v0.73.1 -- backend/src/ frontend/ grafana/ docker-compose.yml deploy/ prometheus.yml infra/   # nothing
```
Anything else listed means the window is not the one rehearsed: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build; recreate backend + frontend — THE RE-LOGIN MOMENT
Run this as a script **copied to the VM as a file** (`scp`), with its checksum compared by first field before it is started detached; do not send it over the session's standard input (v0.71.0 lesson). Use the commands below as they are: a listing line added to a session script ended it silently after the build at v0.71.0 and v0.71.1.
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.73.1.jar (+ .original) — if it says 0.73.0, STOP
unzip -l backend/target/finding-a-bed-tonight-0.73.1.jar | grep -cE 'spring-boot-4\.0\.11\.jar|tomcat-embed-core-11\.0\.30\.jar'   # 2
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.73.1  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.73.1 -t fabt-frontend:latest .
docker images | grep -E 'fabt-(backend|frontend):v0.73.1'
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
No migration runs.

## 6. Post-Deploy Gates

### 6.1. Version, header, schema, metric series, alerts, errors
```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.73"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.73.1 — if 0.73.0, the stale-JAR trap (§5.3)
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # compare with §4; the same hash is fine, the frontend source is unchanged
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 105
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 33 (unchanged)
# after one Prometheus scrape (about a minute); quote the URL so the shell leaves the parentheses alone
curl -s 'http://localhost:9090/api/v1/query?query=count(fabt_chat_turns_total)' | jq -r '.data.result[0].value[1]'   # 80 (unchanged)
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
# within six minutes of the start:
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT count(*) FROM batch_job_execution WHERE create_time > now() - interval '15 minutes'"   # 1 or more
curl -s 'http://localhost:9090/api/v1/query?query=fabt_bed_capacity' | jq -r '.data.result[0].value[1]'   # above 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.73.1.log
# Expect every test to pass on the first attempt, as for v0.73.0. FABT_BASE_URL is required.
```

### 6.3. Behaviour checks (public path, demo tenants, private window)
The libraries that changed carry sign-in, JSON, database and scheduled work, so check one of each:
- Sign in as each demo role; sign out; sign in again.
- Search for a bed; open a shelter; the bell loads and the live connection stays open.
- Admin > Batch Jobs lists runs dated today.
- As platform operator (operator only): sign in with a code and open List tenants.

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.73.0-lastgood fabt-backend:latest`; re-run the §5.3 compose line. The schema is the same in both versions. |
| Sign-in fails for a role | Read the log for `auth`; roll the backend back as above if it is not a password mistake. |
| Full rollback | Retag both `-lastgood`, re-run the §5.3 compose line; `git checkout v0.73.0`. Another forced re-login. It also brings the 107 advisories back, so treat it as temporary. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.73.1; both image ids; bundle hash; HWM 105; 33 rules; 80 series.
- [ ] After 2026-12-27: remove `~/fabt-secrets/*.pre-v0.65.0` and `~/fabt-backups/fabt-pre-v0.65.0-*.dump`. After a week: this release's dump.
- [ ] Execution record below.
- [ ] Tree-shake image tags at least 24 h after — keep `v0.73.1` and both `v0.73.0-lastgood`; prune older (#209).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Execution record

**Deployed 2026-12-25.** Tag `v0.73.1` on `b45010af`. The operator waived the re-login notice.

| Time (UTC) | Step |
|---|---|
| 23:39:47 | Before-values: 0.73.0, HWM 105, 33 rules, 0 alerts. Dump taken: 43 tables |
| 23:39:54 | §5.1 last-good tags, §5.2 checkout |
| 23:41:19 | Both images built; the JAR held Spring Boot 4.0.11 and Tomcat 11.0.30; recreate started |
| 23:41:36 | Backend UP |

- **Images:** backend `0e77a47facb9`, frontend `a3afa359424d`. Bundle hash unchanged (`index-C8mH9LRD.js`), as expected.
- **§6.1:** version 0.73.1; HWM 105; 33 rules; 80 chat series; bed capacity 657; 6 batch runs stored since the deploy; backup metric 1; 0 alerts, 0 errors, 0 responses in the 5xx range.
- **§6.2:** smoke 23 of 23 on the first attempt.
- **§6.3:** outreach sign-in, sign-out and sign-in again; search returned 10 shelters; live connection open for outreach and admin; stored batch runs readable as admin. The operator confirmed platform operator sign-in with a code, and List tenants. **Not checked:** the coordinator role beyond the smoke tests.
- **To watch:** the newest stored run of `dailyAggregation` is from March 2026, because runs were not stored between then and v0.73.0. Its next run should appear after 03:00 server time.
