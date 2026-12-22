# Oracle VM update notes — v0.68.0 — Total and temporary beds, and surge start and end, by chat

> Steps inherited from v0.67.0 (`docs/oracle-update-notes-v0.67.0.md`). No migration, no new setting, no rule or dashboard change. The scope below was written from `git diff --name-status v0.67.0..HEAD`.

**From:** `v0.67.0` LIVE since 2026-12-22 13:22Z (backend `0.67.0`; Flyway HWM 104; 33 Prometheus rules; backup timer active). **To:** `v0.68.0` — backend `0.68.0`, frontend rebuilt, Flyway HWM **104** (unchanged), 33 rules (unchanged). **One forced tenant re-login** at the backend recreate.

## What's new in v0.68.0 (one-paragraph summary)

In chat, coordinators and CoC admins can change a group's total beds ("we now have 60 beds", "add 10 beds") and, while a surge is active, its temporary beds ("set overflow to 15"). A CoC admin can start a CoC-wide surge with a reason and an optional end time, and end the active one. Every change shows a card with before and after and is sent only at Confirm, through the endpoints the dashboard and the surge form already use; the server's own rules (shelter assignment, count limits, the demo site's refusal of surge changes) are unchanged and their messages are shown as written. CoC admins also get the occupied-count report in chat, which until now was offered to coordinators only. The backend change is two more accepted intent names for the chat counter.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.3)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM and asserts exactly one *-0.68.0.jar BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting on the compose command
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: no env or compose edit in this release; nothing secret-bearing is read or printed
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: from-state read on the VM 2026-12-22 16:58Z (v0.67.0 / build 0.67.0 / HWM 104 / 33 rules / 0 alerts / 0 active surges)
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the release PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL, which is required
  - file: feedback_smoke_config_on_prod.md
    # why-cited: --config=deploy/playwright.config.ts with the positional filter
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: the service worker caches the old bundle; check the new chat wording in a private window (§6.3)
  - file: project_dv_leak_findings_2026_12_15.md
    # why-cited: chat logic changed; the DV attack suites (unit and browser) were extended to the new paths and gate this release (§4)
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: image tags and leftovers in §8
  - file: feedback_legal_claims_review.md
    # why-cited: legal-language scan 0 flagged in tracked files (§4)
not-applicable:
  - file: feedback_bind_mount_inode_pitfall.md
    # no Prometheus, Alertmanager, Grafana or nginx config file changes (§5.2 verifies)
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # no new env var
```

---

## 2. Scope & Non-Scope

**In scope** (from `git diff --name-status v0.67.0..HEAD`)
- Backend `0.68.0`, two files under `org/fabt/chat/`: `ChatMetrics` and `ChatMetricsController` accept the intent names `surge_start` and `surge_end` (`fabt_chat_turns_total` goes from 44 to 52 pre-registered series). No endpoint added, no access rule changed, no migration, no write path changed.
- Frontend, all inside the lazy chat chunk except the what's-new entries: `chat/understand/capacity.ts` and `surge.ts` (new readers), `counts.ts`, `dialogue/reducer.ts`, `dialogue/counts.ts`, `actions/actions.ts`, `useChatDialogue.ts`, `parser/intents.ts`, `ui/ResultCards.tsx`, `ui/chipHelpers.ts`, `i18n/en.json` + `es.json`, `whatsNew/entries.ts`. `vite.config.ts` only sets test workers.
- Docs: FOR-DEVELOPERS, FOR-COORDINATORS, FOR-COC-ADMINS, CHANGELOG, the v0.67.0 execution record.
- CI: the frontend unit suite now runs in the `Frontend` job. Gatling simulation data fix (#314). `scripts/deploy-rehearsal.sh`: the 429-shape probe no longer depends on timing (laptop harness only; not run on the VM).
- Tests only: `chat-capacity-surge.spec.ts`, additions to `chat-command`, `chat-dv-attack` and `visual-main` specs and four picture baselines, smoke test 19.

**Out of scope**
- Database, env files, compose files, Prometheus rules, Alertmanager, Grafana, host nginx, Cloudflare, KEK, backup timer, DemoGuard. `git diff --name-status v0.67.0..HEAD -- backend/src/main/resources/db/migration/ deploy/ grafana/ prometheus.yml infra/ docker-compose.yml` lists nothing; under `scripts/` only `deploy-rehearsal.sh` changed.
- A surge limited to a map area, and "accepting new guests": still the form and the dashboard.
- **Open, and not deploy steps:** native-speaker review of the new Spanish chat text; the DV advocacy and Spanish reviews carried from v0.66.0; first chat message warm-up (#317).

**What users on the demo site will see.** DemoGuard refuses surge start and end there, as it does for the form. Chat reaches the card, and at Confirm shows the server's sentence followed by "Nothing was changed." Count changes work on the demo as they do on the dashboard.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.67.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.67.0
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 104
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 33
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length           # 0
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
systemctl is-active fabt-db-backup.timer                                                       # active (untouched)
```

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` + `frontend` | Both images rebuilt (JAR 0.68.0 with the two intent names; SPA with the new chat readers and what's-new entries) | ☑ | ☑ (`--force-recreate backend frontend`, §5.3) |
| `prometheus` | — | ☐ | ☐ |
| `postgres` | — (no migration) | ☐ | ☐ |
| `grafana` | — | ☐ | ☐ |
| `alertmanager` | — | ☐ | ☐ |
| Host `nginx` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, twice, green** — runs 3 and 4 on the release code (`logs/rehearsal-v0.68.0-run3-20261222T1732Z.log`, `…-run4-20261222T1743Z.log`): both `REHEARSAL PASS`; version endpoint matches the pom (0.68); smoke 20 passed + 2 skipped (the demo-site-only tests), test 19 included. Run 1 also passed. **Run 2 failed one gate, `EDGE_429_SHAPE`**: the probe assumed the anonymous rate bucket was still full after a signed-in request and got a 401; the frontend container's log shows the two 429s before it with their bodies. The probe was fixed to send until it gets a 429 (commit `f1ee941`), and runs 3 and 4 are on the fixed script.
- [x] **Backend suite green** — 1742 tests, 0 failures (`logs/backend-suite-chatcap-1.log`); nothing under `backend/` changed after it except the pom version.
- [x] **Frontend** — 1476 unit tests, lint, type check, build; chat chunk 54.9 KB of the 55 KB budget (see §8: the next chat change needs a decision on the budget).
- [x] **Browser suites through nginx, local** — chat suites and what's-new 66 passed, picture baselines 40 passed on the reader code (`logs/pw-chatcap-run6.log`); after the singular-bed fix the five chat suites 48 passed (`logs/pw-chatcap-run7.log`) and the smoke suite against the local stack 20 passed + 2 skipped, test 19 included (`logs/smoke-local-v0.68.0-1.log`). The full browser suite runs in the PR's E2E job.
- [x] **DV attack suites** — unit (`dvAttack.test.ts`, capacity and surge variants) and browser (`chat-dv-attack.spec.ts`, five new sentences and a no-write assertion): all pass.
- [x] **Independent review of the new paths** — nine findings, none of which sent a change without Confirm; all fixed, each with a test.
- [x] **Wording measured blind** — five sets written without sight of the code; the last three: 85%, 91% and 82% of requests handled, no sentence read as the wrong change (`openspec/changes/chat-capacity-and-surge/tasks.md`, Results).
- [x] **Legal-language scan** — 0 flagged in tracked files.
- [ ] **Native Spanish review of the new chat text, or the operator's decision to ship before it** (task 7.1).
- [ ] **Release PR merged; CI green on main** — pom `0.68.0`, CHANGELOG `[v0.68.0]`, this runbook, smoke test 19.
- [ ] **Re-login notice** (operator waiver, as for v0.60.0–v0.67.0) — the backend recreate is one forced tenant re-login.
- [ ] **Local**: `mvn -B -DskipTests -f backend/pom.xml clean package -q` → exactly one `*-0.68.0.jar`.
- [ ] **Git tag + GitHub release** — notes lead with "Bed totals and surge by chat; one forced re-login".
- [ ] **SSH access confirmed** (single scripted session from the laptop; run the build and recreate so that a dropped session does not matter, see the v0.67.0 record).
- [ ] **VM: before-values** — bundle hash (`index-BLdb_pG2.js` on 2026-12-22 16:58Z); `docker logs fabt-backend --since 24h 2>&1 | grep -c '"level":"ERROR"'`; active alerts (expect 0); the §2 lines.
- [ ] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

No database dump: this release applies no migration and writes no data at startup. The nightly off-VM backup is the restore point.

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:latest  fabt-backend:v0.67.0-lastgood
docker tag fabt-frontend:latest fabt-frontend:v0.67.0-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag and verify the window
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.68.0 && git describe --tags --exact-match   # v0.68.0
git diff --name-status v0.67.0..v0.68.0 -- backend/src/main/resources/db/migration/     # nothing
git diff --name-status v0.67.0..v0.68.0 -- deploy/prometheus/ grafana/ prometheus.yml infra/docker/ docker-compose.yml   # nothing
```
Anything listed by either command means the window is not the one rehearsed: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build; recreate backend + frontend — THE RE-LOGIN MOMENT
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.68.0.jar (+ .original) — if it says 0.67.x, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.68.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.68.0 -t fabt-frontend:latest .
docker images | grep -E 'fabt-(backend|frontend):v0.68.0'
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

## 6. Post-Deploy Gates

### 6.1. Version, schema, metric series, alerts, errors
```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.68"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.68.0 — if 0.67.0, the stale-JAR trap (§5.3)
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from §4
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 104 (unchanged)
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 33 (unchanged)
# after one Prometheus scrape (about a minute): 52 series, the two new intents among them
curl -s 'http://localhost:9090/api/v1/query?query=count(fabt_chat_turns_total)' | jq -r '.data.result[0].value[1]'                       # 52
curl -s 'http://localhost:9090/api/v1/query?query=count(fabt_chat_turns_total{intent=~"surge_start|surge_end"})' | jq -r '.data.result[0].value[1]'   # 8
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.68.0.log
# Expect 22/22 first attempt. Test 19 is new: as a coordinator "add 1 bed" reaches a card with before and after; as a CoC admin
# "start a surge" reaches the card that says coordinators are notified. The test refuses every write in the browser and asserts
# none was attempted; it changes nothing on the site. FABT_BASE_URL is required.
```

### 6.3. Behaviour checks (public path, demo tenant, private window)
- As a coordinator, chat: "we now have 60 beds" asks which shelter when there are several, then shows a card with before and after. Cancel.
- As a coordinator, chat: "set overflow to 5" with no surge active: told temporary beds are only for a surge; no card.
- As a CoC admin, chat: "start a surge" asks for a reason, then an end time, then shows a card. Confirm: the demo site's refusal is shown with "Nothing was changed."
- As an outreach worker, chat: "start a surge" gets the reply that a CoC admin does this.
- The what's-new strip shows the new entries to coordinators and CoC admins.

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.67.0-lastgood fabt-backend:latest`; re-run the §5.3 compose line. No schema change to undo. |
| Chat does not know the new wording | Stale service worker or bundle: hard reload or a private window; confirm the bundle hash changed (§6.1). |
| Chat reads a remark as a change and opens a card | Nothing is sent without Confirm. Note the sentence on #316; not a rollback reason on its own. |
| A count or surge change by chat is wrong after Confirm | Correct it on the dashboard or the surge form (same endpoints, audited the same way). If chat sent something other than what its card showed, full rollback and file it. |
| `fabt_chat_turns_total` shows 44 series | The backend is still 0.67.0 (§6.1). The new frontend then reports the two surge intents and the 0.67.0 backend counts them under `none`; nothing else depends on it. |
| Full rollback | Retag both `-lastgood` (`fabt-backend:v0.67.0-lastgood`, `fabt-frontend:v0.67.0-lastgood`), re-run the §5.3 compose line; `git checkout v0.67.0`. Another forced re-login. Mixed versions during rollback are safe: the only backend difference is the two metric names. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.68.0; both image ids; bundle hash; HWM 104; 33 rules.
- [ ] Update **#316** with the §6 results; archive OpenSpec `chat-capacity-and-surge`.
- [ ] Chat chunk budget: 54.9 KB of 55 KB. `chat-task-coverage` needs either a split of the chunk or a raised budget, decided before it starts.
- [ ] Remove `~/fabt-secrets/*.pre-v0.65.0` and, after 2026-12-27, `~/fabt-backups/fabt-pre-v0.65.0-*.dump` (carried from v0.66.0).
- [ ] Execution record below.
- [ ] Tree-shake image tags at least 24 h after — keep `v0.68.0` and both `v0.67.0-lastgood`; prune older (#209).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Execution record

**Executed 2026-12-22, 21:55–22:03 UTC.** Operator go given in session ("Native review deferred. Go for merge when ready + deploy."); the native Spanish review (task 7.1) and the re-login notice were waived by the operator.

Before the tag:
- PR #320's first E2E run failed on two tests. (1) The 320 px Spanish chat test: with ten suggestions and the runner's fonts each chip took its own row and the text box and Send were pushed below the screen, a real layout defect. (2) `coc-escalation-policy` T-46b: its three tests reset and write the same policy and ran in parallel. Both fixed in `513816d` (chip list capped and scrollable; the describe runs in order); the PR's second run was 31 passed, 4 skipped.
- Merged as `48f2551`; main's CI green (CI, E2E with Gatling, Push on main).
- Rehearsals on the final code: run 5 PASS; run 6 FAIL at `PLAYWRIGHT_SMOKE` because the laptop entered Modern Standby from 20:55:48 to 21:28:26 UTC (Windows system log; the same gap is in the rehearsal's access log) and the smoke run's tokens had expired when it woke; run 7 PASS with the laptop held awake (10 minutes, smoke 20 passed + 2 skipped).

| Step | Result |
|---|---|
| From-state (21:55Z) | v0.67.0, build 0.67.0, bundle `index-BLdb_pG2.js`, Flyway 104, 33 rules, 44 chat series, 0 alerts, 0 ERROR lines in 24 h, 0 exported vars, 0 active surges |
| 5.1 last-good tags | `fabt-backend:v0.67.0-lastgood` `ee47166da6de`, `fabt-frontend:v0.67.0-lastgood` `c0468f097584` |
| 5.2 window | tag `v0.68.0`; 0 migration files, 0 ops files in the window |
| 5.3 build | one `finding-a-bed-tonight-0.68.0.jar`; `fabt-backend:v0.68.0` `ce20892004b8`, `fabt-frontend:v0.68.0` `ba1b657f9c56` |
| 5.3 recreate | 21:57:09Z; backend started 21:57:10Z, UP after about 20 s; `nginx -t` ok. The steps ran as one detached script on the VM, so a dropped connection could not interrupt them; none dropped |
| 6.1 | public version 0.68; build 0.68.0; bundle `index-DgoQ7h1d.js`; Flyway 104; 33 rules; 52 chat series, 8 for the surge intents; 0 alerts; 0 ERROR lines |
| 6.2 smoke | 22 of 22, first attempt (`logs/post-deploy-smoke-v0.68.0.log`), test 19 included |
| After smoke (22:02Z) | 0 alerts, 0 ERROR lines, 0 5xx at the frontend, 0 active surges, backup timer active |
| 6.3 behaviour checks | Not done by hand; test 19 covers the coordinator and CoC admin paths up to the card |

Notes for the next runbook:
- The 6.1 query for the two surge intents must be sent with `curl -G --data-urlencode`; as written, curl treats the braces as a glob and the result is empty.
- Keep the operator laptop awake during rehearsals and the smoke run.

## Related changes

- OpenSpec `chat-capacity-and-surge` (design D1–D10); issue **#316**.
- Filed on the way: #317 (first chat message warm-up).
- v0.67.0 (`docs/oracle-update-notes-v0.67.0.md`) — steps inherited from it.
