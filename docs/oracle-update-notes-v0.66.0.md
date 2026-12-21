# Oracle VM update notes — v0.66.0 — Chat understands plain questions; coordinator reports in everyday words

> Steps inherited from v0.65.0 (`docs/oracle-update-notes-v0.65.0.md`), minus its database dump, env edit and rule reload: this release has no migration, no new setting and no rule change.

**From:** `v0.65.0` LIVE since 2026-12-20 20:59Z (backend `0.65.0`; Flyway HWM 104; 33 Prometheus rules in 10 files; backup timer active). **To:** `v0.66.0` — backend `0.66.0`, frontend rebuilt, Flyway HWM **104** (unchanged), 33 rules (unchanged). **One forced tenant re-login** at the backend recreate.

## What's new in v0.66.0 (one-paragraph summary)

The chat now searches from a plain question in English or Spanish ("What beds are available for men?"), with fixed word tables and no AI service. The reply says what was searched and names the words it could not use. A message that describes danger gets a fixed safety reply and sends no search; a question about where a shelter is gets a fixed reply that chat gives no address. People can follow up by position ("what about number 2") and change a choice at a hold's Confirm card. Coordinators can report in everyday words ("we are full", "we have 3 open beds"); the card shows occupied, held and open, held beds are never changed, and the counts are read again at Confirm. Backend: the bed search accepts `alsoPopulationTypes`, and chat telemetry accepts the outcome `partial`.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.3)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM and asserts exactly one *-0.66.0.jar BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting on the compose command
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: no env or compose edit in this release; nothing secret-bearing is read or printed
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: from-state read on the VM 2026-12-20 23:54Z (v0.65.0 / build 0.65.0 / 33 rules in 10 files / 0 alerts)
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL; the new test 17 defaults to localhost like the rest
  - file: feedback_smoke_config_on_prod.md
    # why-cited: --config=deploy/playwright.config.ts with the positional filter
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: the chat chunk is lazy and cached by the service worker; check new wording in a private window (§6.3)
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: image tags and the v0.65.0 leftovers in §8
  - file: project_dv_leak_findings_2026_12_15.md
    # why-cited: the attack suites gate chat releases; both ran green on this code (§4)
not-applicable:
  - file: feedback_bind_mount_inode_pitfall.md
    # no Prometheus, Alertmanager or nginx config file changes
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # no new env var
```

---

## 2. Scope & Non-Scope

**In scope**
- Backend `0.66.0`: `BedSearchRequest.alsoPopulationTypes` (valid only with `populationType`; results are the union) in `BedSearchController` / `BedSearchService`; outcome `partial` in `ChatMetrics` and `ChatMetricsController`. No migration.
- Frontend: `frontend/src/chat/understand/*` (question matcher, safety and location phrases, topics, hold questions, follow-ups, coordinator reports), `dialogue/counts.ts`, reply lines, `data-reply` marks, keyboard-reachable conversation log, question example and input hint; `DataAge` shows an unknown age once; lint gate and state fixes from #302 (already on main, first deploy here).
- CI and scripts: chat chunk budget 55 KB; legal-language scan reads its allowlist with Windows line endings.
- Smoke: test 17.

**Out of scope**
- Database, env files, compose files, Prometheus rules, Alertmanager, Grafana, host nginx, Cloudflare, KEK, backup timer.
- Shelter-facts groups 4–6.
- **People reviews, open and not deploy steps:** review of the danger phrases and the safety and location replies by a person with DV advocacy experience; native-speaker review of the new Spanish. The operator decides whether to deploy before they are recorded (§4).

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.65.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.65.0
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
| `backend` + `frontend` | Both images rebuilt (JAR 0.66.0; SPA with the question matcher) | ☑ | ☑ (`--force-recreate backend frontend`, §5.3) |
| `prometheus` | Comment-only change in `chat.rules.yml`, one new rule test (corrected after the run; first written as "no change") | ☑ (comment) | ☐ reload via `/-/reload` |
| `postgres` | — (no migration) | ☐ | ☐ |
| `grafana` | `fabt-chat-coverage.json` counts and colours `partial` (corrected after the run); directory mount, picked up without a restart | ☑ | ☐ |
| `alertmanager` | — | ☐ | ☐ |
| Host `nginx` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, twice, green** — runs 1 and 2 (`logs/rehearsal-v0.66.0-run1-20261221T0016Z.log`, `…-run2-20261221T0022Z.log`) on a574860 and run 3 (`…-run3-20261221T0030Z.log`) on 1593712, the final code: all three `REHEARSAL PASS`, smoke 18 passed + 2 skipped (the demo-site-only tests).
- [x] **Backend suite green** — 1738 tests, 0 failures (`logs/mvn-test-chat-nq-run1.log`; later commits are frontend, tests, docs and scripts).
- [x] **Frontend** — unit tests, lint, type check, build, chat chunk under 55 KB, question set 256 of 256 with all four gates. 1159 unit tests on 1593712; chat chunk 45,170 of 56,320 bytes gzipped.
- [x] **Browser suite through nginx, local** — 425 passed, 1 failed, 7 skipped (`logs/pw-full-chat-nq-run1.log`). The failure was `manual-hold.spec.ts` (c) choosing a shelter with no free bed on a reused local database (409 "No beds available", correct behaviour); the test now prefers a shelter with a free bed and passes. Not rerun in full after that test change or the safety phrase commit; the PR's E2E job is the full rerun.
- [x] **DV attack suites** — unit (`dvAttack.test.ts`, `dvGuardrails.test.ts`, `followUp.test.ts`) and browser (`chat-dv-attack.spec.ts`) green on this code; an independent review of the question, follow-up, change-at-Confirm and coordinator-report paths found no leak and no way around Confirm, and its four findings are fixed with tests.
- [x] **Held-back question set run once** — 7 of 27 as expected, 14 wrong, two of them danger sentences with no safety reply (recorded in the OpenSpec change's `question-set-findings.md`). The two safety failures are fixed as a class in 1593712. The other misses are coverage gaps and stay open: chat understands less new wording than the working set's 256 of 256 suggests.
- [x] **Operator decision on the two people reviews** (DV advocacy; native Spanish): the operator gave the go to deploy on 2026-12-21 with both reviews open.
- [ ] **PR merged; CI green on main** incl. `Backend`, `Frontend` (lint is a gate since #302), `E2E` (nginx), legal-language scan.
- [ ] **pom is 0.66.0**; **CHANGELOG `[v0.66.0]`** heading carries the ship date (it is `[Unreleased]` on the branch).
- [ ] **Re-login notice** (operator waiver, as for v0.60.0–v0.65.0) — the backend recreate is one forced tenant re-login.
- [ ] **Local**: `mvn -B -DskipTests -f backend/pom.xml clean package -q` → exactly one `*-0.66.0.jar`.
- [ ] **Git tag + GitHub release** — notes lead with "Chat understands plain questions; one forced re-login".
- [ ] **SSH access confirmed** (single scripted session from the laptop).
- [ ] **VM: before-values** — bundle hash; `docker logs fabt-backend --since 24h 2>&1 | grep -c '"level":"ERROR"'`; active alerts (expect 0); the §2 lines.
- [ ] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

No database dump: this release applies no migration and writes no data at startup. The nightly off-VM backup is the restore point.

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:latest  fabt-backend:v0.65.0-lastgood
docker tag fabt-frontend:latest fabt-frontend:v0.65.0-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag and verify the window
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.66.0 && git describe --tags --exact-match   # v0.66.0
git diff --name-status v0.65.0..v0.66.0 -- backend/src/main/resources/db/migration/     # nothing
git diff --name-status v0.65.0..v0.66.0 -- deploy/prometheus/ grafana/ prometheus.yml infra/docker/ docker-compose.yml   # nothing
```
Anything listed by either command means the window is not the one rehearsed: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build; recreate backend + frontend — THE RE-LOGIN MOMENT
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.66.0.jar (+ .original) — if it says 0.65.x, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.66.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.66.0 -t fabt-frontend:latest .
docker images | grep -E 'fabt-(backend|frontend):v0.66.0'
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

### 6.1. Version, schema, alerts, errors
```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.66"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.66.0 — if 0.65.0, the stale-JAR trap (§5.3)
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from §4
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 104 (unchanged)
curl -s http://localhost:9091/actuator/prometheus | grep -c '^fabt_chat_turns_total{.*outcome="partial"'   # > 0: every intent has the new outcome registered at zero
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.66.0.log
# Expect 20/20 first attempt (test 17 is new: a question search and a location question). The config has no default target: FABT_BASE_URL is required.
```

### 6.3. Behaviour checks (public path, demo tenant, private window)
- As an outreach worker, open the chat and type **What beds are available for men?** → a list of single adult beds, a line saying what was searched, and a note that shelters list beds by group.
- Type **where is the first one** → the fixed reply that chat gives no address; no new list.
- Type a sentence that describes danger at home → the safety reply with 911 and the hotline; no list.
- As a coordinator, type **we are full** → after the shelter (and group, if asked) a card with occupied, held and open. Press **Cancel**. Do not confirm on the demo tenant unless you mean to change its counts.
- `curl -s http://localhost:9091/actuator/prometheus | grep 'fabt_chat_turns_total' | grep -c 'outcome="matched"'` rises with those turns; no text is recorded.

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.65.0-lastgood fabt-backend:latest`; re-run the §5.3 compose line. No schema change to undo. |
| Chat does not open or shows old wording | Stale service worker or bundle: hard reload or a private window; confirm the bundle hash changed (§6.1). |
| Question searches return 400 | Read the response body and `docker logs fabt-backend`. `alsoPopulationTypes` without `populationType`, or with an unknown group, is refused by design; the chat never sends either. Confirm backend and frontend are both `v0.66.0` (§6.1). |
| A safety or location sentence produced a search | Treat as a release blocker: full rollback, then add the sentence to the question set before the next attempt. |
| `FabtChatMissRateHigh` fires in the days after | Not a rollback reason. `docs/operations/runbooks/chat-coverage.md`; read `partial` beside the miss ratio. |
| Full rollback | Retag both `-lastgood` (`fabt-backend:v0.65.0-lastgood`, `fabt-frontend:v0.65.0-lastgood`), re-run the §5.3 compose line; `git checkout v0.65.0`. Another forced re-login. A browser that still holds the new bundle may report a `partial` turn to the 0.65.0 backend, which does not know that outcome; the report is fire-and-forget, so the chat keeps working. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.66.0; both image ids; bundle hash; HWM 104; 33 rules.
- [ ] CHANGELOG `[v0.66.0]` ship date.
- [ ] Update **#257** with the §6 results; archive `chat-natural-questions` with spec sync once the people reviews are recorded.
- [ ] Remove `~/fabt-secrets/*.pre-v0.65.0` (older than 24 h) and, after 2026-12-27, `~/fabt-backups/fabt-pre-v0.65.0-*.dump`.
- [ ] Execution record below.
- [ ] Tree-shake image tags at least 24 h after — keep `v0.66.0` and both `v0.65.0-lastgood`; prune older (#209).
- [ ] Watch the Chat coverage card for a week: miss ratio and "Partly understood".
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Execution record

**2026-12-21 — v0.66.0 — executed from the operator laptop (scripted SSH), 12:22Z–12:26Z; smoke and live checks done by 12:29Z.**

| Step | Time (UTC) | Result |
|---|---|---|
| Tag and release | 12:22 | Tag `v0.66.0` on `ed93bf5` (PR #303 merge; main CI, E2E and Push green); release published. The CHANGELOG heading was still `[Unreleased]` in the tag; dated in the commit that adds this record |
| From-state | 12:22:46 | v0.65.0 / build 0.65.0 / HWM 104 / 33 rules / 0 alerts / 0 exported vars / backup timer active, last backup 9 h old; bundle `index-Co2QiL_3.js`; 0 ERROR lines in 24 h |
| §5.1 last-good | 12:23:09 | `fabt-backend:v0.65.0-lastgood` `ea8ba961153c`, `fabt-frontend:v0.65.0-lastgood` `58b3439bc830` |
| §5.2 checkout, window | 12:23 | Exact match. **The scripted window check stopped the run:** three files differ under `deploy/prometheus/` and `grafana/`, where §2 and §5.2 said none (see Observed). Nothing had been built; production was still 0.65.0 |
| Window re-check | 12:23:53 | Exactly `chat.rules.yml` (comment-only, verified by script), `tests/chat.test.yml`, `grafana/dashboards/fabt-chat-coverage.json`; no migration |
| promtool (added) | 12:23:53 | 21 SUCCESS (10 rule files + 11 test files), prod image |
| §5.3 build | 12:24:34–12:25:45 | One JAR, `0.66.0`; backend `28c575bdd487`, frontend `9fbe43041781` |
| §5.3 recreate | 12:25:45–12:26:05 | Healthy after about 21 s; one forced re-login; nginx config test ok |
| Rules reload (added) | 12:26 | 200; 33 rules, none unhealthy |
| §6.1 | 12:26 | `{"version":"0.66"}`; build 0.66.0; bundle `index-BoYdkQEW.js`; HWM 104; `partial` registered for 11 intents; three demo-refresh settings still in the container; 0 alerts; 0 errors |
| §6.2 smoke | 12:27 | 20/20 first attempt (`logs/post-deploy-smoke-v0.66.0.log`) |
| §6.3 | 12:29 | Scripted in a browser, read-only, as the demo outreach worker: two danger sentences (one English, one Spanish, the two from the held-back run) each got the safety reply, no search was sent and the typed text was in no request; "What beds are available for men?" searched single adults, 200. The coordinator "we are full" check was not run on production. 0 alerts, 0 errors, 0 5xx at 12:29 |

**Observed.**
- §2, §3 and §5.2 of this runbook were wrong about the window: the release changes a comment in `deploy/prometheus/chat.rules.yml`, adds a case to `tests/chat.test.yml`, and changes two lines of the chat coverage dashboard so "Partly understood" turns are counted and coloured. All three were in the rehearsed code (the rehearsal runs the rule tests). The run added the v0.65.0 promtool and reload steps. Grafana reads its dashboards from a directory mount, so the dashboard changed at checkout with no restart. The scope section should have been written from `git diff --name-status <previous tag>..HEAD`, not from memory of the change.
- The operator gave the go with the DV advocacy review and the native Spanish review still open (§4). Both remain open.
- The day before, a local check of the new smoke step ran against production because the smoke config had a default address. It was read-only; the config now requires `FABT_BASE_URL`.

## Related changes

- OpenSpec `chat-natural-questions` (design D1–D16); `chat-command-interface` (the first chat change); issue **#257**; PR #302 (lint gate, first deployed here).
- v0.65.0 (`docs/oracle-update-notes-v0.65.0.md`) — steps inherited from it.
