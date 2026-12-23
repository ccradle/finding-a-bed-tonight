# Oracle VM update notes — v0.70.0 — Chat everyday tasks, "accepting new guests" takes effect, door requirements on cards, tenant checks

> Steps inherited from v0.69.0 (`docs/oracle-update-notes-v0.69.0.md`). No migration, no new setting, no rule or dashboard change. The scope below was written from `git diff --name-status v0.69.0..HEAD`.

**From:** `v0.69.0` LIVE since 2026-12-23 13:25Z (backend `0.69.0`; Flyway HWM 104; 33 Prometheus rules; 52 chat metric series; backup timer active). **To:** `v0.70.0` — backend `0.70.0`, frontend rebuilt, Flyway HWM **104** (unchanged), 33 rules (unchanged), chat metric series **80** (28 more: seven new chat commands). **One forced tenant re-login** at the backend recreate.

## What's new in v0.70.0 (one-paragraph summary)

"Accepting new guests" now does something: a group switched off shows no open bed in search, is labelled "Not accepting new guests", and takes no new hold or screening request, while holds already placed stay. Search and chat cards say why a shelter matched and always show ID, referral and sobriety requirements. Chat gains everyday tasks for each role (a number to tap, current counts, "counts are still right", shelters that have not updated, how full the CoC is, a DV screening request answered in chat, and a coordinator confirming an arrival at their shelter). An independent review of this release found that several reads and two writes keyed by a shelter or referral id did not check the caller's tenant; they now answer 404.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.3)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM and asserts exactly one *-0.70.0.jar BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting on the compose command
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: no env or compose edit in this release; nothing secret-bearing is read or printed
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: from-state read on the VM 2026-12-23 17:08Z (v0.69.0 / build 0.69.0 / HWM 104 / 33 rules / 52 series / 0 alerts / 33 of 33 groups accepting)
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the release PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL, which is required
  - file: feedback_smoke_config_on_prod.md
    # why-cited: --config=deploy/playwright.config.ts with the positional filter
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: the service worker caches the old bundle; check the new cards in a private window (§6.3)
  - file: project_dv_leak_findings_2026_12_15.md
    # why-cited: chat gains a DV screening request and the search response changes; the DV attack suites and an independent review gate this release (§4)
  - file: feedback_rls_hides_dv_data.md
    # why-cited: the §6.1 database reads use the fabt owner, so DV rows are counted. Also the lesson behind the tenant checks: row-level security on reservation and referral_token covers DV visibility, not the tenant
  - file: feedback_found_issues_are_ours.md
    # why-cited: the tenant checks were found in code this change did not set out to touch, and are fixed here with tests
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: image tags in §8 (36 tags on the VM on 2026-12-23)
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

**In scope** (from `git diff --name-status v0.69.0..HEAD`)
- Backend `0.70.0`:
  - **Accepting new guests** (`AvailabilityService`, `AvailabilityController`, `BedSearchService`, `ReservationService`, `ReferralTokenService`, new `NotAcceptingGuestsException`, `ErrorCodes`, `GlobalExceptionHandler`, `ShelterController`, `ShelterListResponse`): search returns `bedsAvailable` 0 and `overflowBeds` 0 for a group that is not accepting; a new hold or screening request for it is 409 with `context.errorCode` `shelter.notAcceptingNewGuests`; a write that changes only the switch carries the count's report time forward; the shelter list has `anyNotAccepting` and its open-bed total leaves such groups out.
  - **Arrival confirmed by shelter staff** (`ReservationController`, `ReservationService`, `ReservationRepository`, `ShelterReservationsController`, `AuditEventType`): `PATCH /api/v1/reservations/{id}/confirm` also accepts a COORDINATOR assigned to the hold's shelter and writes `BED_HOLD_CONFIRMED_BY_STAFF`; new `GET /api/v1/shelters/{id}/reservations/summary` (id, group and times only).
  - **Tenant checks** (`ReservationService`, `ReferralTokenService`, `ReferralTokenRepository`, `ReferralTokenController`, `ShelterController`, `ShelterService`): the holds lists of a shelter, the admin release-all route, the DV pending list for a shelter, and DV referral claim and release answer 404 outside the caller's tenant; the pending list answers 403 to a coordinator who is not assigned; assigning a coordinator answers 404 for a user of another tenant.
  - Chat metric names (`ChatMetrics`, `ChatMetricsController`): seven more commands.
- Frontend: search page and coordinator dashboard (`OutreachSearch`, `CoordinatorDashboard`, new `components/RuleTags`, new `utils/ruleTags` and `utils/clock`), and inside the lazy chat chunk the everyday tasks, the screening request and the staff arrival (`understand/tasks.ts` new, `dialogue/reducer.ts`, `dialogue/types.ts`, `actions/actions.ts`, `parser/intents.ts`, `ui/ResultCards.tsx`, `ui/ChatSheet.tsx`); `i18n/en.json` + `es.json`; three what's-new entries.
- Docs: FOR-COORDINATORS, FOR-COC-ADMINS, FOR-DEVELOPERS, partial-participation-guide, CHANGELOG.
- Scripts: four rehearsal checks send their burst from one process (`scripts/deploy-rehearsal.sh`, Steps 8.12 and 8.18).
- Tests only: chat `repeatedWords` (every word the readers know, repeated, must be read quickly), `IntakeStatusIntegrationTest`, `StaffConfirmArrivalIntegrationTest`, additions to `DvReferralIntegrationTest`, `ReservationIntegrationTest`, `ChatMetricsTest`; browser specs `intake-status`, `chat-everyday`, `chat-referral` and changes to twenty others; the task set and the held-back set for chat (`tasks.csv`, `heldBackTasks.csv`); regenerated picture baselines.

**Out of scope**
- Database, env files, compose files, Prometheus rules, Alertmanager, Grafana, host nginx, Cloudflare, KEK, backup timer, DemoGuard. `git diff --name-status v0.69.0..HEAD -- backend/src/main/resources/db/migration/ deploy/ grafana/ prometheus.yml infra/ docker-compose.yml scripts/` lists only `scripts/deploy-rehearsal.sh` (a rehearsal drill; not used on the VM).
- A CoC admin confirming another user's hold: still 403. Admins end a stuck hold through Bed Maintenance.
- **Open, and not deploy steps:**
  - Chat understands the wordings it was built with. A held-back set of 148 everyday messages, written before any pattern and run once, scored 42% (English 38, Spanish 46; outreach 56, coordinator 12, admin 22) against 100% on the build set. Every task is reachable by button. Widening the wording is the next piece of work.
  - Native-speaker review of the new Spanish text; DV advocacy review of the screening request in chat and of the safety replies.
  - Row-level security on `reservation` and `referral_token` does not include the tenant; the checks are in application code. A database-level tenant policy for those tables is a follow-up.

**What users on the demo site will see.**
- All 33 groups are accepting on 2026-12-23, so nothing closes at deploy. A coordinator or CoC admin can now switch a group off; DemoGuard treats that write as it treats a count update.
- Search and chat cards gain "ID required", "Referral required" or "Sobriety required" where stored, and a tick line for a searched-for rule. Chat cards gain a Details button. Curfews read "9:00 PM".
- The what's-new strip shows up to two new entries per role.
- Coordinator badges follow the app's language.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.69.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.69.0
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
| `backend` + `frontend` | Both images rebuilt (JAR 0.70.0; SPA with the cards, the switch and the chat tasks) | ☑ | ☑ (`--force-recreate backend frontend`, §5.3) |
| `prometheus` | — | ☐ | ☐ |
| `postgres` | — (no migration) | ☐ | ☐ |
| `grafana` | — | ☐ | ☐ |
| `alertmanager` | — | ☐ | ☐ |
| Host `nginx` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, twice, green, on the release commit.** Runs 1 and 2 (2026-12-23) each failed one check, and in both the check was at fault: it sent its requests one process at a time, and the laptop was slow enough that the limit refilled (run 1, 25 requests in 5 s) or the 10-second memory of an unknown key id expired (run 2, 20 requests in 10 s). The product answered correctly both times. The checks were corrected; runs 3 and 4 are the two that count: both `REHEARSAL PASS`, 21 smoke tests passed and 2 skipped, on commit `7339b56`.
- [x] **Backend suite green** — 1,779 tests, 0 failures (`logs/v070-full-be.log`); nothing under `backend/` changed after it.
- [x] **Frontend** — 1,816 unit tests and the 12-test repeated-word sweep, lint, type check, build; chat chunk 70,538 of 71,680 bytes.
- [x] **Browser suites through nginx, local** — the whole suite: 505 passed, 0 failed, 44 skipped (opt-in picture and platform specs). DV, referral, coordinator, chat and search specs again after the tenant checks: 163 passed, 4 skipped. Two chat patterns were corrected after both runs (CodeQL, exponential backtracking); CI ran on that commit.
- [x] **Independent review (2026-12-23)** — a fresh reviewer read the whole diff for DV safety, tenant isolation and the screening request; eight findings, all fixed, each with a test. A second pass swept every endpoint that takes an id for a missing tenant check; four findings, all fixed with tests.
- [x] **DV attack suites** — unit (`dvAttack`, `dvRulesAttack`, `referralInChat`: who may start a screening request, hand-made button events, and that no answer is left in any message, state or effect after every way a request can end) and browser (`chat-referral`).
- [x] **Chat task score** — 100% on the build set in both languages; 42% on the held-back set (see §2).
- [x] **Legal-language scan** — 0 flagged in tracked files.
- [x] **Native Spanish and DV advocacy reviews, or the operator's decision to ship before them.**
- [x] **Release PR merged; CI green on main** — pom `0.70.0`, CHANGELOG `[v0.70.0]`, this runbook.
- [x] **Re-login notice** (operator waiver, as for v0.60.0–v0.69.0) — the backend recreate is one forced tenant re-login.
- [x] **Local**: `mvn -B -DskipTests -f backend/pom.xml clean package -q` → exactly one `*-0.70.0.jar`.
- [x] **Git tag + GitHub release** — notes lead with "Accepting new guests takes effect; door requirements on cards; chat everyday tasks; tenant checks; one forced re-login".
- [x] **SSH access confirmed** (single scripted session from the laptop; run the build and recreate so that a dropped session does not matter).
- [x] **VM: before-values** — bundle hash (`index-mIuviEI-.js` on 2026-12-23 17:08Z); `docker logs fabt-backend --since 24h 2>&1 | grep -c '"level":"ERROR"'` (0 then); active alerts (0 then); the §2 lines.
- [x] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

No database dump: this release applies no migration and writes no data at startup. The nightly off-VM backup is the restore point.

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:latest  fabt-backend:v0.69.0-lastgood
docker tag fabt-frontend:latest fabt-frontend:v0.69.0-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag and verify the window
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.70.0 && git describe --tags --exact-match   # v0.70.0
git diff --name-status v0.69.0..v0.70.0 -- backend/src/main/resources/db/migration/     # nothing
git diff --name-status v0.69.0..v0.70.0 -- deploy/prometheus/ grafana/ prometheus.yml infra/docker/ docker-compose.yml   # nothing
```
Anything listed by either command means the window is not the one rehearsed: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build; recreate backend + frontend — THE RE-LOGIN MOMENT
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.70.0.jar (+ .original) — if it says 0.69.x, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.70.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.70.0 -t fabt-frontend:latest .
docker images | grep -E 'fabt-(backend|frontend):v0.70.0'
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
curl -s https://findabed.org/api/v1/version                              # {"version":"0.70"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.70.0 — if 0.69.0, the stale-JAR trap (§5.3)
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from §4
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 104 (unchanged)
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 33 (unchanged)
# after one Prometheus scrape (about a minute); quote the URL so the shell leaves the parentheses alone
curl -s 'http://localhost:9090/api/v1/query?query=count(fabt_chat_turns_total)' | jq -r '.data.result[0].value[1]'   # 80
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "select count(*) filter (where accepting_new_guests), count(*) from (select distinct on (shelter_id, population_type) accepting_new_guests from bed_availability order by shelter_id, population_type, snapshot_ts desc) x"   # 33|33 — nothing closed at deploy
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.70.0.log
# Expect every test to pass on the first attempt, as for v0.69.0. FABT_BASE_URL is required.
```

### 6.3. Behaviour checks (public path, demo tenants, private window)
- **Tenant check (read-only).** Signed in as the CoC admin of one demo tenant, request the holds list and the summary for a shelter id that belongs to another demo tenant: both answer **404**. Before this release the list answered 200. The same admin's own shelter still answers 200.
- As an outreach worker, search with "Pets OK": matching cards show a tick line for pets, and any card whose shelter requires ID, a referral or sobriety says so. In chat, "are there shelters that accept pets?" says what was searched; a card's **Details** opens the other rules and a number to tap.
- As a DV outreach worker, chat: a DV result shows no rule, phone or Details. "Request a DV referral" offers the form or "Answer here". Start "Answer here", check the microphone is off, then **Cancel**: the questions are gone from the conversation and nothing was sent.
- As a coordinator, chat: "what are my current counts" shows the counts as last reported. Do not switch a demo shelter off and leave it: if the switch is tried, switch it back on and confirm §6.1's last line reads 33|33 again.
- As a CoC admin, chat: "which shelters have not updated" and "how full are we" answer from the shelter list.

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.69.0-lastgood fabt-backend:latest`; re-run the §5.3 compose line. No schema change to undo. |
| Search or chat shows the old cards | Stale service worker or bundle: hard reload or a private window; confirm the bundle hash changed (§6.1). |
| A rule, phone, Details button or held-bed count is shown for a DV shelter in chat, or a screening answer stays in the conversation after the request ends | **Full rollback at once**, then file it without detail in the public tracker. |
| A shelter shows "Not accepting new guests" that should not | Someone switched it off: the switch is on that shelter's card on the coordinator dashboard. It never changes on its own. Not a rollback reason. |
| A coordinator's dashboard no longer lists pending DV referrals for a shelter | They are not assigned to that shelter; the list now requires it. Assign them on the shelter's page. Not a rollback reason. |
| An integration gets 404 from a holds list or a referral claim | It used a shelter or referral id from another tenant. That is the fix working. |
| Full rollback | Retag both `-lastgood` (`fabt-backend:v0.69.0-lastgood`, `fabt-frontend:v0.69.0-lastgood`), re-run the §5.3 compose line; `git checkout v0.69.0`. Another forced re-login. A rollback also brings back the missing tenant checks, so roll forward with a fix where that is possible. Mixed versions are safe: a 0.69.0 frontend ignores the new fields, and a 0.70.0 frontend treats a refused summary read as an empty list. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.70.0; both image ids; bundle hash; HWM 104; 33 rules; 80 series.
- [ ] Tick group 8 of OpenSpec `chat-task-coverage`; the wording slice and a new held-back set come next, then `shelter-match-rules`.
- [ ] Remove `~/fabt-secrets/*.pre-v0.65.0` and, after 2026-12-27, `~/fabt-backups/fabt-pre-v0.65.0-*.dump` (carried from v0.66.0).
- [ ] Execution record below.
- [ ] Tree-shake image tags at least 24 h after — keep `v0.70.0` and both `v0.69.0-lastgood`; prune older (#209; 36 tags on 2026-12-23).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Execution record

Deployed 2026-12-23 by the release session from the laptop, as one script run on the VM.

| Step | Result |
|---|---|
| CI | PR #332 green on `7339b56`; merged as `6b33887`; main CI and E2E green before the tag |
| Before | v0.69.0, bundle `index-mIuviEI-.js`, 0 alerts, 0 errors in 24 h, 44 GB free |
| Last-good tags | `fabt-backend:v0.69.0-lastgood` `6ab55e3c5168`, `fabt-frontend:v0.69.0-lastgood` `8a7691368ef2` |
| Build | 18:55:21Z to 18:56:35Z; one JAR, `0.70.0`; backend `c0e68fa50898`, frontend `61d4d4110e36` |
| Recreate | backend UP 18:56:55Z; nginx configuration valid |
| §6.1 | version `0.70` / build `0.70.0`; bundle `index-Ch4V3Vs3.js`; HWM 104; 33 rules; 80 chat metric series; 0 alerts; 0 errors; 33 of 33 groups accepting |
| §6.2 smoke | 23 of 23 on the first attempt |
| §6.3 tenant check | holds list, holds summary and DV pending list: 200 for the admin's own shelter, 404 for another demo tenant's |
| §6.3 chat | pets search says what was searched and why each card matched; "which shelters have not updated" and "how full are we" answer; transitional housing correctly finds none in a tenant that has none |
| §6.3 DV | a DV result shows no rule, number or Details; a screening request was answered to the confirm card and cancelled: voice off throughout, no answer left in the conversation, nothing sent |

No deviation from the runbook. The native Spanish and outside DV advocacy reviews were not done before this release.

---

## Related changes

- OpenSpec `chat-task-coverage` (docs repo).
