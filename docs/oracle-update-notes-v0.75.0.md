# Oracle VM update notes — v0.75.0 — Referrals follow shelter assignment; live updates in every window; chat searches from a place

> No migration, no new setting, no compose change, no host nginx change, no Postgres or Prometheus change. Only the backend and frontend containers are recreated.

**From:** `v0.74.0` LIVE since 2026-12-27 21:48Z (backend `0.74.0`; Flyway HWM 105; 36 Prometheus rules). **To:** `v0.75.0` — backend `0.75.0`, Flyway HWM **105** (unchanged), **36** rules (unchanged). **One forced tenant re-login** at the backend recreate.

## What's new in v0.75.0 (one-paragraph summary)

A DV referral notifies the coordinators assigned to that shelter who have DV access, and only they and CoC admins can open, accept or decline it; a shelter with none sends its referrals to the CoC admins. Live updates keep working when one person has several windows open, and a person's streams end when their roles, DV access, password or authenticator change. One server call marks a person's notifications about a referral, hold or shelter. The tenant exit export writes named columns only. Chat searches from a ZIP code, a town or the device's location, recognises more messages from people in danger, and always shows 911 and the hotline.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.4)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM and asserts one *-0.75.0.jar BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain; the same chain every time, so no container picks up a different setting
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: the §2 and §6.1 lines were run read-only on the live VM on 2026-12-28
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the release PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL, which is required
  - file: feedback_smoke_config_on_prod.md
    # why-cited: --config=deploy/playwright.config.ts with the positional filter
  - file: feedback_rls_hides_dv_data.md
    # why-cited: the §2 DV shelter counts are read as the owner, counts only
not-applicable:
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # no new setting
```

---

## 2. Scope & Non-Scope

**In scope** (from `git diff --name-status v0.74.0..HEAD`)
- Backend, referrals (#410, #375): `ReferralTokenService`, `ReferralTokenController`, `ReferralEscalationJobConfig`, `NotificationEventListener`.
- Backend, live updates (#412): `NotificationService` (up to 10 streams for one person; streams end when access changes), `UserService`, `PasswordController`, `TotpController`, `PasswordResetService`.
- Backend, notifications (#413): `NotificationController` (`POST /api/v1/notifications/mark`), `NotificationRepository`, `NotificationPersistenceService`, `DemoGuardFilter` (the new call is allowed, like mark-as-read).
- Backend, exit export (#411): `TenantOffboardExportService`.
- `pom.xml` `0.75.0`.
- Frontend (#412, #413, #414): `useNotifications.ts`, `notificationMarkActed.ts`, the chat files under `frontend/src/chat/`, `en.json`, `es.json`.
- `scripts/deploy-rehearsal.sh`: Step 8.24. `frontend/scripts/check-chat-chunk-size.sh` and `ci.yml`: chat size limit 96 KB.
- Tests, `docs/asyncapi.yaml`, `docs/FOR-DEVELOPERS.md`.

**Out of scope**
- Migrations, `docker-compose.yml`, `deploy/`, `infra/`, dashboards, env files, Prometheus, Alertmanager, host nginx, Postgres settings, Cloudflare, KEK, backups.
- Review of the chat's new danger wordings and Spanish text by a DV advocate and a native speaker (#396): open. The operator chose to ship before it.

**What users on the demo site will see.** Errors for up to a minute while the app restarts, then the sign-in screen, once. A coordinator sees DV referrals only for shelters they are assigned to.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.74.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.74.0
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 105
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 36
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length           # 0
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
docker exec fabt-frontend sh -c 'grep -rl tel:18007997233 /usr/share/nginx/html | wc -l'       # 0 (1 or more after)
# every DV shelter has an assigned, active coordinator with DV access: the two numbers are equal (5 and 5 on 2026-12-28)
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "select count(*) from shelter where dv_shelter"
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "select count(*) from shelter s where s.dv_shelter and exists (select 1 from coordinator_assignment ca join app_user u on u.id=ca.user_id where ca.shelter_id=s.id and u.tenant_id=s.tenant_id and u.dv_access and u.status='ACTIVE' and u.roles @> ARRAY['COORDINATOR']::text[])"
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "select count(*) from referral_token where status='PENDING'"   # 0 on 2026-12-28
```
If the two DV numbers differ, the deploy can still go ahead: those shelters' referrals go to the CoC admins. Tell the operator first.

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

- [x] **Rehearsal within 72 h, green, on the release code**, including the new Step 8.24: PASS 2026-12-28 01:48Z (`logs/rehearsal-v0.75.0-run2-20261228T0148Z.log`). Run 1 stopped at a mistake in the new step's own script, which was fixed. Run it again if the release code changes.
- [x] **Every DV shelter has an assigned DV coordinator**, or the operator knows which do not (§2): 5 of 5 on 2026-12-28 01:30Z. Read again at deploy time.
- [ ] **Backend suite**, **frontend unit suite, lint and build**, and the **browser suites**: CI on the release PR, and on `main` after the merge.
- [ ] **Legal-language scan** — 0 flagged in tracked files.
- [ ] **Release PR merged; CI green on main** — pom `0.75.0`, CHANGELOG `[v0.75.0]` with its date, this runbook.
- [ ] **Re-login notice, or the operator's waiver.**
- [ ] **Time of day** — not between 03:00 and 03:45 UTC, when the nightly backup runs. Check with `systemctl list-timers fabt-db-backup.timer`.
- [ ] **Git tag + GitHub release** — notes lead with the referral rule and the check of DV shelter assignments for self-hosters.
- [ ] **SSH access confirmed.**
- [ ] **VM: before-values** — bundle hash; errors in 24 h; active alerts; the §2 lines.
- [ ] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.0. Database dump
```bash
umask 077; docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.75.0-$(date -u +%Y%m%d-%H%M%S).dump
docker exec -i finding-a-bed-tonight-postgres-1 pg_restore -l < "$(ls -t ~/fabt-backups/fabt-pre-v0.75.0-*.dump | head -1)" | grep -c 'TABLE DATA'   # more than 40
```

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:v0.74.0  fabt-backend:v0.74.0-lastgood
docker tag fabt-frontend:v0.74.0 fabt-frontend:v0.74.0-lastgood
```

### 5.2. Checkout the tag and verify the window
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.75.0 && git describe --tags --exact-match   # v0.75.0
git diff --name-only v0.74.0..v0.75.0 -- backend/src/main/resources/db docker-compose.yml prometheus.yml grafana/ deploy/ infra/   # nothing
```
Anything listed means the window is not the one rehearsed: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build
Run §5.1 to §5.4 as a script **copied to the VM as a file** (`scp`), checksum compared, started detached. The site stays up during the build.
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.75.0.jar — if it says 0.74.0, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.75.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.75.0 -t fabt-frontend:latest .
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
curl -s https://findabed.org/api/v1/version                              # {"version":"0.75"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.75.0
docker ps -q | wc -l                                                     # 9
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 105
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 36
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[] | select(.health!="ok")] | length'   # 0
docker exec fabt-frontend sh -c 'grep -rl tel:18007997233 /usr/share/nginx/html | wc -l'   # 1 or more (0 before)
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' -d '{}' http://localhost:8080/api/v1/notifications/mark   # 401, as before: not signed in
# after one Prometheus scrape (about a minute):
curl -s 'http://localhost:9090/api/v1/query?query=fabt_backup_last_run_success' | jq -r '.data.result[0].value[1]'   # 1
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.75.0.log
# Expect every test to pass on the first attempt. FABT_BASE_URL is required.
```

### 6.3. Behaviour checks (public path, demo tenants, private window)
- Sign in as the same outreach worker in two windows. A bed update at an ordinary shelter refreshes the search in both, and both keep their live connection.
- Chat: the line with 911 and the hotline is at the top. "beds near 27601" lists shelters nearest first.
- As a DV coordinator: the referral list shows the shelters that coordinator is assigned to.

### 6.4. Slowest queries (the day after)
```bash
docker exec -i finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt < scripts/ops/postgres-slowest-queries.sql
docker logs finding-a-bed-tonight-postgres-1 --since 24h 2>&1 | grep -c 'duration: '      # how many took over 500 ms
```
The new mark call searches a person's notifications by what they are about. Note it here if it is among the top entries.

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.74.0-lastgood fabt-backend:latest`; re-run §5.4. |
| Live updates stop or reconnect in a loop | Check `docker logs fabt-backend` and the nginx access log for `/api/v1/notifications/stream`; full rollback if it does not settle. |
| Coordinators report missing referrals | Check the shelter's assignments in the admin panel (§2 query). Assigning the coordinator fixes it; no rollback needed. |
| Full rollback | Retag both `-lastgood` as `latest`; `git checkout v0.74.0`; re-run §5.4. No schema change to undo. Everyone signs in again once more. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.75.0; both image ids; bundle hash; HWM 105; 36 rules.
- [ ] Execution record below.
- [ ] At least 24 h after: remove the `v0.73.2` image tags. After a week: the v0.74.0 and v0.75.0 dumps (the dump alert fires at 10 days).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## 9. Execution record

**2026-12-28, 22:16Z to 22:27Z. Two attempts. The first failed and the site was down from 22:17:50Z to 22:21:58Z (about 4 minutes); the second went as written.** Sign-in notice waived by the operator. Users were signed out twice: at the rollback and at the second attempt.

- Before: `v0.74.0`, HWM 105, 36 rules, 0 alerts, 0 errors in 24 h, backup success 1, 5 of 5 DV shelters with an assigned DV coordinator, 0 pending referrals. Dump taken (43 tables).
- **First attempt, 22:16:38Z.** The dump command set `umask 077` and the deploy script was started from the same shell, so `mvn package` wrote the JAR with mode 600. The backend image runs as `fabt`, could not read it (`Error: Unable to access jarfile app.jar`) and restarted in a loop; the frontend then failed with `host not found in upstream "backend"`. The script had also left out the template's step that reads the JAR inside the image, which would have stopped it before the recreate.
- **Rollback, 22:21Z.** Both `-lastgood` images retagged `latest`, same compose command; backend UP at 22:21:58Z on `0.74.0`. 0 errors, 0 alerts.
- **Second attempt, 22:24:58Z to 22:26:28Z**, with the operator's new go. The script set `umask 022`, repaired the checkout's permissions, rebuilt both images, and checked that each image can read its files before the recreate. Backend UP about 17 s after the recreate.
- After: backend `0.75.0`, images `fabt-backend:v0.75.0` `810f5ca5f3f2` and `fabt-frontend:v0.75.0` `b6caf422fa12`, bundle `index-Dh1ExQ-k.js`, 9 containers, HWM 105, 36 rules, all healthy, 0 alerts, 0 errors, backup success 1. The served chat has the hotline link (2 files; 0 before).
- §6.2 smoke: 23 passed on the first attempt (`logs/post-deploy-smoke-v0.75.0.log`).
- Follow-up in the same pull request as this record: `Dockerfile.backend` copies the JAR with mode 644, the rehearsal builds from a mode-600 JAR and checks the image can read it, and the runbook template says to take the dump in its own command.
- §6.4, 2026-12-29 22:40Z: no application statement averages over 8 ms; the slowest entries are the nightly backup's table copies. The new mark call is not among the top entries. 0 errors and 0 failed requests in the first 24 h.
- Open: §6.3 behaviour checks by the operator; §8 housekeeping.
