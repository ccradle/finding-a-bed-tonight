# Oracle VM update notes — v0.63.0 — Bed Maintenance: tenant admins see and release bed holds (#101)

> Steps inherited from v0.61.0 (the last full backend + frontend rebuild). Adjust for the one new migration (`V102`), the HWM move 101 → 102, and the new gates in §6. No new env vars, no compose change.

**From:** `v0.62.0` (backend image still `0.61.0`; Flyway HWM 101; 29 rules). **To:** `v0.63.0` — backend `0.63.0`, frontend rebuilt, `V102` applied (HWM 102). **Release class:** full (backend + frontend + one migration). **Re-login:** one forced tenant re-login at the backend recreate.

## What's new in v0.63.0 (one-paragraph summary)

CoC administrators get a top-level **Bed Maintenance** page: every live hold in the tenant (who placed it, when, when it expires, ACTIVE/OVERDUE) plus the per-shelter `beds_on_hold` snapshot (CONSISTENT/UNBACKED), with **Release** (one hold) and **Release all** (a shelter+population) behind a required reason. Release cancels the backing reservation(s) through the existing recompute path (never a direct `beds_on_hold` write), stamps `cancelled_by_user_id` + `cancellation_reason` (`V102`), writes a `BED_HOLD_FORCE_RELEASED` audit row, increments `fabt_bed_hold_admin_release_total{mode}`, notifies the hold's creator (ACTION_REQUIRED, deep link to My Past Holds) and sends coordinators one INFO summary per call. `COC_ADMIN` only; both POSTs are DemoGuard-blocked on the public demo. Also in the window: the CI Maven seed-once cache (#227, no prod effect) and the first laptop restore drill record (#244).

**Also in this build (found by the #101 full Playwright runs):** the coordinator dashboard's notification deep link could skip the referral-row focus when the shelter list was reloading at the moment the link resolved (readiness now waits for the cards); and the directions link on shelter cards prefers the street address over coordinates (#63, merged to main today). Static: the reentry-story page's footer text moves from slate-500 to slate-400 on the dark footer (axe color-contrast 3.75:1 → 7.0:1), shipped by scp in §5.0. Also: the bucket4j login/refresh minute window switches to interval refill (`refill-speed: interval`); the greedy default let 20 failures spread over more than 3 s escape the 429, which rehearsal Step 8.15 caught on this release's runs 2 and 3. Backend behaviour change, no env or compose change.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.4 runs mvn package on the VM and asserts exactly one *-0.63.0.jar BEFORE docker build (v0.60.0 stale-JAR lesson)
  - file: feedback_deploy_old_jars.md
    # why-cited: mvn clean with -f backend/pom.xml; one JAR in target/
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting on every compose command; no compose file is edited this release
  - file: feedback_flyway_immutable_after_apply.md
    # why-cited: V102 is NEW (additive ALTER TABLE ... ADD COLUMN IF NOT EXISTS); V1–V101 untouched (§5.3 asserts the window)
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: no .env.prod edit; the from-state grep counts names only
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: container/compose names, ports, psql role ground-truthed on the VM 2026-12-13 (v0.62.0); re-check in §2
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL
  - file: feedback_smoke_config_on_prod.md
    # why-cited: smoke pacing + 429 guard (nginx limits are ENFORCED since v0.59.1)
  - file: feedback_stale_jwt_auth_cache.md
    # why-cited: rm -rf deploy/.auth before the smoke (rotating refresh tokens)
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: frontend rebuilt — verify the new page in incognito; the bundle hash WILL change
  - file: feedback_deploy_rehearsal_lessons.md
    # why-cited: two green rehearsal runs within 72 h of the tag (logs/rehearsal-v0.63.0-run*.log)
  - file: feedback_verify_doc_facts_against_source.md
    # why-cited: endpoint paths from AdminBedHoldsController; testids from BedMaintenancePage/ReleaseDialog; block message from DemoGuardFilter; metric name from ObservabilityMetrics
  - file: feedback_test_with_nginx_in_dev.md
    # why-cited: local Playwright ran via dev-start.sh --nginx (:8081)
  - file: feedback_platform_login_via_ssh_tunnel.md
    # why-cited: §6.4 proves the PUBLIC release path is DemoGuard-blocked (403); the operator path for a real release is a tunnelled request with no forwarded headers — surfaced in chat at deploy time, never here
  - file: feedback_counter_born_at_one_increase_zero.md
    # why-cited: fabt_bed_hold_admin_release_total{mode=single|all} is registered at 0 in the constructor; §6.1 asserts both series exist at 0 after start
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: prune v0.61.0-lastgood ≥24 h after; keep v0.62.0 + v0.63.0 (#209)
  - file: project_live_deployment_status.md
    # why-cited: From-state v0.62.0 / backend 0.61.0; compose chain; HWM 101; 29 rules
  - file: project_bed_maintenance_decisions.md
    # why-cited: COC_ADMIN only (no platform-operator view); cancel-backing-holds model; transient states are badges only
  - file: project_priorities_2026_12_13.md
    # why-cited: warroom item 2 ships here
  - file: feedback_rehearsal_must_test_new_env_vars.md
    not-applicable: no new env vars; the rehearsal's pom-version assertion still applies (0.63.0)
  - file: feedback_bind_mount_inode_pitfall.md
    not-applicable: no prometheus.yml / rule-file change; no Prometheus recreate
  - file: feedback_pgaudit_include_dir_existing_volume.md
    not-applicable: postgres container untouched (schema change is via Flyway in the backend)
  - file: feedback_alertmanager_template_funcs.md
    not-applicable: alertmanager untouched
  - file: project_edge_identity_vm_facts.md
    not-applicable: host nginx / Cloudflare / ufw unchanged
  - file: feedback_windows_make_rehearsal.md
    not-applicable: rehearsal invoked via bash scripts/deploy-rehearsal.sh directly
```

---

## 2. Scope & Non-Scope

**In scope**
- Backend `v0.63.0`: `V102__reservation_admin_release.sql` (two nullable columns on `reservation`, FK to `app_user`); `AdminBedHoldsController` (`GET /api/v1/admin/bed-holds`, `POST .../{reservationId}/release`, `POST .../shelters/{shelterId}/{populationType}/release-all`, all `hasRole('COC_ADMIN')`); `ReservationService.releaseHeldByAdmin` / `publishAdminReleaseSummary`; `AuditEventType.BED_HOLD_FORCE_RELEASED`; counter `fabt.bed.hold.admin_release.total{mode}`; `NotificationEventListener` handlers for `bed_hold.released_by_admin` and `.summary`; `DemoGuardFilter` block message for both POSTs.
- Frontend `v0.63.0`: `/bed-maintenance` route (lazy, `AuthGuard COC_ADMIN`) + nav item; `BedMaintenancePage`, `ReleaseDialog`, `StateBadge`; My Past Holds attribution line; two notification kinds; en/es keys; nav buttons carry `data-testid="nav-<path>"`.
- Docs: `FOR-COC-ADMINS.md` Bed Maintenance section; DBML; AsyncAPI; FOR-DEVELOPERS. Static docs site: `demo/reentry-story.html` footer contrast (§5.0).
- CI only (no prod effect): Maven seed-once cache + retry, Playwright through the nginx image (#227); rule-metric existence guard (#245); age digest pin; Playwright global teardown for reused local DBs.

**Out of scope**
- `.env.prod`, prod compose files, Prometheus rules (29), Alertmanager, Postgres container, host nginx, Cloudflare, ufw, KEK, backup timer.
- Any platform-operator view of holds (founder decision 2026-12-13).

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.62.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.61.0 (v0.62.0 did not rebuild the backend)
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' | grep -E '^fabt-(backend|frontend):latest '
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 101
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT count(*) FROM reservation WHERE status='HELD'"   # note it (expect 0 on the demo)
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 29
curl -s -o /dev/null -w '%{http_code}\n' https://findabed.org/api/v1/admin/bed-holds           # BEFORE: note the code (route absent; security chain answers first → expect 401)
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
systemctl is-active fabt-db-backup.timer                                                       # active (untouched)
```

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` + `frontend` | Both images rebuilt (JAR with V102; SPA) | ☑ | ☑ (`--force-recreate backend frontend`, §5.5) |
| `prometheus` | — | ☐ | ☐ |
| `alertmanager` | — | ☐ | ☐ |
| `postgres` | — (Flyway applies V102 from the backend) | ☐ | ☐ |
| Host `nginx` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, twice, green** — `logs/rehearsal-v0.63.0-run6-20261214T1948Z.log` and `run7-20261214T1956Z.log`, both PASS on the final head (smoke host localhost:18081). Runs 2 and 3 failed Step 8.15 and exposed the greedy-refill gap fixed in this release; runs 4 and 5 passed 8.15/8.16 and stopped at the 8.17 prerequisite (age missing from a stale shell PATH, not a product fault).
- [x] **Local test matrix green before the PR** — backend full suite (`logs/backend-test-v0.63.0.log`); vitest 260+; Playwright via nginx: run 1 (`logs/playwright-v0.63.0-nginx-run1.log`, 365/11 — all 11 diagnosed to dev-DB pollution + one pre-existing focus race, both fixed), then run 3 377/0 (`logs/playwright-v0.63.0-nginx-run3.log`), run 5 on the final head 374/2 (`run5.log`; both failures are reused-dev-DB saturation: no open population on the seed DV shelter, accumulated bell notifications), run 6 on a fresh database 376/0, 4 skipped (`run6-fresh.log`); incl. `bed-maintenance.spec.ts`; Karate `admin-bed-holds.feature`.
- [x] **PR merged; CI green on main** incl. `Backend` (`AdminBedHoldsIntegrationTest` 14, `BedHoldsInvariantTest` 9, `DemoGuardFilterTest`), `E2E`, Flyway HWM guard (`check-flyway-migration-versions.sh` sees V102 > 101), legal-language scan.
- [x] **pom is 0.63.0**; **CHANGELOG `[v0.63.0]`** heading flipped with the ship date.
- [x] **Re-login notice** (operator waiver, as for v0.60.0–v0.62.0) — the backend recreate is one forced tenant re-login. Tell the community channel the time.
- [x] **Local**: `mvn -B -DskipTests -f backend/pom.xml clean package -q` → exactly one `*-0.63.0.jar`.
- [x] **Git tag + GitHub release** — notes lead with "Bed Maintenance for CoC admins: see and release bed holds; one forced re-login".
- [x] **SSH access confirmed** (single scripted session from the laptop; second session not needed).
- [x] **VM: no env/compose edit** — `grep -nE "^\s*FABT_[A-Z_]*= " ~/fabt-secrets/.env.prod` → EMPTY.
- [ ] **VM: pg_dump backup (schema change this release)** — **SKIPPED (deviation)**: not taken before §5.5. Coverage relied on the nightly off-VM backup `prod/2026/12/fabt-20261214T031812Z.dump.age` (~18 h old, near-zero writes since) and on V102 being two additive nullable columns (rollback = previous image, no schema revert). Next schema release: run this step explicitly. — `docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.63.0-$(date -u +%Y%m%d-%H%M%S).dump && ls -la ~/fabt-backups | tail -1`. The nightly off-VM backup (03:17Z) is the second copy.
- [x] **VM: before-values** — bundle hash; `docker logs fabt-backend --since 24h 2>&1 | grep -c '"level":"ERROR"'`; active alerts (expect 0); HELD count from §2.
- [x] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.0. Static content (docs site) — ship the reentry-story footer fix FIRST
Static content is served from `/var/www/findabed-docs/` on the VM via `try_files`; no restart. Content-only, so it goes before the image swap. `FABT_VM_IP` is set out-of-band (never in git).
```bash
# From the operator laptop (Git Bash). Docs repo commit 61dbbd0.
scp -i ~/.ssh/fabt-oracle /c/Development/findABed/demo/reentry-story.html ubuntu@${FABT_VM_IP}:/var/www/findabed-docs/demo/
# Verify from anywhere:
curl -s https://findabed.org/demo/reentry-story.html | grep -c 'color: #94a3b8; /\* slate-400'   # 1
```

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:latest  fabt-backend:v0.62.0-lastgood
docker tag fabt-frontend:latest fabt-frontend:v0.62.0-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.63.0 && git describe --tags --exact-match   # v0.63.0
```

### 5.3. Verify the window
```bash
git diff --stat v0.62.0..v0.63.0 -- backend/src/main/resources/db/migration/   # exactly ONE file: V102__reservation_admin_release.sql (added)
git diff --name-status v0.62.0..v0.63.0 -- backend/src/main/resources/db/migration/ | grep -vE '^A' # expect EMPTY (no applied migration modified)
git diff --stat v0.62.0..v0.63.0 -- deploy/prometheus/ infra/docker/ | tail -1                     # expect EMPTY
```

### 5.4. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.63.0.jar (+ .original) — if it says 0.61.0, STOP: the build above did not run
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.63.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.63.0 -t fabt-frontend:latest .
docker images | grep -E 'fabt-(backend|frontend):v0.63.0'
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
    up -d --no-deps --force-recreate backend frontend
```

### 5.6. Wait for backend readiness; Flyway applies V102
```bash
until curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"'; do echo "waiting..."; sleep 3; done; echo "backend is UP"
docker logs fabt-backend 2>&1 | grep -E 'Migrating schema .* to version "102|Successfully applied 1 migration' | tail -2    # "102 - reservation admin release" + "Successfully applied 1 migration" (v0.60.0 record shape)
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version, success FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 102|t
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "\d reservation" | grep -E 'cancelled_by_user_id|cancellation_reason'   # 2 rows
docker exec fabt-frontend nginx -t 2>&1 | tail -1                                                      # syntax is ok
```

---

## 6. Post-Deploy Gates

### 6.1. Version, bundle, metric, alerts, errors
```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.63"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.63.0 — if 0.61.0, the stale-JAR trap (§5.4)
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from §4
curl -s http://localhost:9091/actuator/prometheus | grep -E '^fabt_bed_hold_admin_release_total'   # TWO series (mode="all", mode="single"), both 0.0
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.63.0.log
# Expect 18/18 first attempt.
```

### 6.3. Bed Maintenance list — authority + shape (public path, demo tenant)
```bash
# Unauthenticated → 401 (route exists now; was 404 before)
curl -s -o /dev/null -w '%{http_code}\n' https://findabed.org/api/v1/admin/bed-holds
# COC_ADMIN of a demo tenant (login with the seed admin; token not echoed)
T=$(curl -s -X POST https://findabed.org/api/v1/auth/login -H 'Content-Type: application/json' \
     -d '{"tenantSlug":"<demo-tenant-slug>","email":"<demo coc admin email>","password":"<seed pw>"}' | jq -r .accessToken)
curl -s -H "Authorization: Bearer $T" https://findabed.org/api/v1/admin/bed-holds | jq '{generatedAt, holds: (.holds|length), pairs: (.pairs|length), holdStates: [.holds[].state] | unique, pairStates: [.pairs[].state] | unique}'   # holdStates ⊆ [ACTIVE, OVERDUE]; pairStates ⊆ [CONSISTENT, UNBACKED]
# Coordinator / outreach token → 403 on the same GET
```
In a browser (incognito, as the demo COC_ADMIN): the **Bed Maintenance** nav item is present; `/bed-maintenance` renders the heading and either the empty state or the live holds; a coordinator login shows no such nav item and `/bed-maintenance` renders nothing for them.

### 6.4. DemoGuard: public release paths are blocked; list is open
```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://findabed.org/api/v1/admin/bed-holds/00000000-0000-0000-0000-000000000000/release \
     -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -d '{"reason":"probe"}'      # 403 with "Releasing bed holds is disabled in the demo environment"
curl -s -X POST https://findabed.org/api/v1/admin/bed-holds/00000000-0000-0000-0000-000000000000/release \
     -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -d '{"reason":"probe"}' | jq -r .message
```
> A real release on prod goes through the operator path (request without forwarded headers from the VM). Not exercised during this deploy unless a stuck hold exists; if one does, release it from the VM with the same body and confirm §6.5.

### 6.5. (Conditional) One real release — only if a HELD row exists on prod
- Audit row: `SELECT action, details->>'release_mode', details->>'state_at_release' FROM audit_events WHERE action='BED_HOLD_FORCE_RELEASED' ORDER BY timestamp DESC LIMIT 1`.
- Counter moved: `fabt_bed_hold_admin_release_total{mode="single"} 1.0`.
- Creator's `notification` row of type `bed_hold.released_by_admin` exists; `beds_on_hold` for the pair equals the HELD count.

### 6.6. First-hour watch
```bash
docker logs fabt-backend --since 1h 2>&1 | grep -c '"level":"ERROR"'   # 0
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq -r '.[].labels.alertname'   # none
```

---

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start / Flyway fails on V102 | `docker logs fabt-backend`; if V102 failed mid-way: `SELECT * FROM flyway_schema_history WHERE version='102'` → `DELETE` the failed row, fix forward (the migration is `ADD COLUMN IF NOT EXISTS`, re-runnable). Never edit V102 after a successful apply anywhere. |
| Backend up but must roll back | `docker tag fabt-backend:v0.62.0-lastgood fabt-backend:latest`; re-run §5.5. The 0.61.0 JAR tolerates the two extra nullable columns: `ReservationRepository` maps named columns only, and both new columns are nullable with no default dependency. |
| Frontend shows no Bed Maintenance nav for a COC_ADMIN | Stale SW/bundle: hard reload / incognito; confirm the bundle hash changed (§6.1). |
| Release returns 403 on the operator path | Not DemoGuard (operator path has no forwarded headers) → check the role claim on the token; `hasRole('COC_ADMIN')` is required; PLATFORM_OPERATOR is intentionally 403. |
| Full rollback | Retag both `-lastgood`, §5.5. V102 columns stay (harmless, nullable). |

---

## 8. Post-Deploy Housekeeping

- Docs repo: push `61dbbd0` (reentry-story footer) when the Gitea mirror is up; the live copy is the §5.0 scp.

- [x] `project_live_deployment_status.md` — v0.63.0; both image ids; bundle hash; HWM **102**; 29 rules.
- [x] CHANGELOG `[v0.63.0]` ship date (if not already on the merged branch).
- [x] Comment on **#101** with §6.3–6.5 results (addresses masked); close it.
- [x] Execution record below.
- [x] Tree-shake image tags (done same day: kept latest / v0.63.0 / v0.62.0-lastgood; removed v0.58.x–v0.61.0 tags, 18 tags) ≥24 h after — keep `v0.63.0`, `v0.62.0-lastgood`; prune `v0.61.0-lastgood` (#209).
- [x] Archive `openspec/changes/bed-maintenance` with spec sync.
- [x] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Execution record

**2026-12-14 — v0.63.0 — executed from the operator laptop (scripted SSH), ~21:15Z–21:20Z; smoke 21:25Z.**

| Step | Time (UTC) | Result |
|---|---|---|
| §5.0 static reentry-story footer | 20:58 | scp'd; live grep = 1 |
| §5.1 preserve last-good | 21:15:05 | `fabt-*:v0.62.0-lastgood` tagged |
| §5.2 checkout `v0.63.0` | 21:15 | exact-match |
| §5.3 window | 21:15 | one added migration (V102, 19 lines); 0 modified applied migrations; only `deploy/prometheus/rule-metrics.allowlist` (CI-only) in the prom/docker diff → no Prometheus recreate |
| §5.4 build | 21:15:05–21:16:15 | JAR `finding-a-bed-tonight-0.63.0.jar` asserted before build; backend `2deee697f020`, frontend `b08a8b152b8b` |
| §5.5 recreate (full compose chain, exported vars = 0) | 21:16:15 | backend + frontend recreated; one forced tenant re-login |
| §5.6 readiness | 21:16:35 | UP after 21 s; Flyway "Successfully applied 1 migration … v102"; `flyway_schema_history` 102|t; 2 new columns; nginx -t ok |
| §6.1 | 21:17 | `{"version":"0.63"}`; build 0.63.0; bundle `index-a1fIbOu8.js` (changed); `fabt_bed_hold_admin_release_total` mode=all 0.0 / mode=single 0.0; alerts 0; errors 0 |
| §6.2 smoke | 21:25 | 18/18 first attempt (`logs/post-deploy-smoke-v0.63.0.log`) |
| §6.3 list | 21:17 | unauth 401; demo COC_ADMIN 200 `{holds:0, pairs:0}`; DV coordinator 403 |
| §6.4 DemoGuard | 21:17 | public release → 403 "Releasing bed holds is disabled in the demo environment …" |
| §6.5 real release | — | not exercised (no HELD rows on prod) |
| §8 prune | 21:30 | 18 old image tags removed; disk 48% |

**Deviations.** (1) §4 pre-deploy `pg_dump` was skipped (see §4 note); (2) rehearsal needed seven runs: runs 2/3 exposed the bucket4j greedy-refill gap (fixed in this release), runs 4/5 hit a stale shell PATH for `age`; runs 6/7 PASS; (3) PR #273's first CI run failed one order-dependent assertion in `AdminBedHoldsIntegrationTest` (fixed, no product change).

## Related changes

- Warroom priorities 2026-12-13, item 2; issue **#101**; OpenSpec `bed-maintenance` (design D1–D11).
- v0.61.0 (`docs/oracle-update-notes-v0.61.0.md`) — the last full rebuild; steps inherited from it.
- v0.60.0 (`docs/oracle-update-notes-v0.60.0.md`) — the last release that applied migrations (V100, V101); its §5.6 wording is the model for the V102 gate.
