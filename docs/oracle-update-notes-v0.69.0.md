# Oracle VM update notes — v0.69.0 — Shelter facts in answers: old-count advice, rules questions in chat, "Counts are still right"

> Steps inherited from v0.68.0 (`docs/oracle-update-notes-v0.68.0.md`). No migration, no new setting, no rule or dashboard change. The scope below was written from `git diff --name-status v0.68.0..HEAD`.

**From:** `v0.68.0` LIVE since 2026-12-22 21:57Z (backend `0.68.0`; Flyway HWM 104; 33 Prometheus rules; 52 chat metric series; backup timer active). **To:** `v0.69.0` — backend `0.69.0`, frontend rebuilt, Flyway HWM **104** (unchanged), 33 rules (unchanged), 52 chat metric series (unchanged). **One forced tenant re-login** at the backend recreate.

## What's new in v0.69.0 (one-paragraph summary)

A count that is 8 hours old or more, or of unknown age, now carries a sentence in words wherever a worker meets it: on search results, on chat cards, and before a hold is confirmed ("This count is 20 hours old. Check with the shelter before sending anyone."). Holds are not blocked. Coordinators can confirm an unchanged count in one tap with **Counts are still right**. Search results and chat cards show a shelter's curfew and longest stay, and chat answers questions about a listed shelter's rules ("do they need ID at the second one?") from the results already on screen, and says whether a surge is on. A rule that is not stored reads as "not listed", never as "no". None of the new rule fields is sent for a DV shelter. The general tenant configuration write no longer changes the five settings that have their own endpoint, and writes an audit row (#322). In a chat search, "service dog" and similar words no longer apply the pets filter.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.3)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM and asserts exactly one *-0.69.0.jar BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting on the compose command
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: no env or compose edit in this release; nothing secret-bearing is read or printed
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: from-state read on the VM 2026-12-23 01:01Z (v0.68.0 / build 0.68.0 / HWM 104 / 33 rules / 52 series / 0 alerts / 0 active surges)
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the release PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL, which is required
  - file: feedback_smoke_config_on_prod.md
    # why-cited: --config=deploy/playwright.config.ts with the positional filter
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: the service worker caches the old bundle; check the new wording in a private window (§6.3)
  - file: project_dv_leak_findings_2026_12_15.md
    # why-cited: search response and chat logic changed; the DV attack suites were extended to the rules questions and gate this release (§4)
  - file: feedback_rls_hides_dv_data.md
    # why-cited: the §6.1 database reads use the fabt owner, so DV rows are counted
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

**In scope** (from `git diff --name-status v0.68.0..HEAD`)
- Backend `0.69.0`:
  - Bed search (`BedSearchController`, `BedSearchResult`, `BedSearchService`, `AcceptsFeloniesEvaluator`): `constraints` carries `curfewTime`, `maxStayDays`, `intakeHours` and `documentationRequired` when stored and never for a DV shelter; `constraints` is absent when a shelter has no stored rules. No endpoint added, no access rule changed.
  - Saved search counts and analytics figures (`AvailabilityCacheKeys` new, `BedSearchService`, `AvailabilityService`, `DemoCountRefreshService`, `ShelterService`, `AnalyticsService`, `DailyUtilizationSummaryRepository`): entries are kept apart by the caller's DV access, and a count change clears both.
  - Tenant configuration write (`TenantConfigController`, `TenantService`, `ErrorCodes`, #322): `PUT /api/v1/tenants/{id}/config` keeps the stored value of the five keys that have their own endpoint, answers 400 to a request that sends a different value for one, and writes a `TENANT_CONFIG_UPDATED` audit row with key names and no values.
- Frontend: search page (`OutreachSearch`, `HoldDialog`, `DataAge`, new `OldCountAdvice`, `utils/countAge`), coordinator dashboard (`CoordinatorDashboard`, new `confirmCounts`), admin Shelters tab filter, and inside the lazy chat chunk `understand/rules.ts` (new), `understand/question.ts`, `dialogue/reducer.ts`, `dialogue/types.ts`, `actions/actions.ts`, `useChatDialogue.ts`, `ui/ResultCards.tsx`, `ui/chipHelpers.ts`; `i18n/en.json` + `es.json`; two what's-new entries (`whatsNew/entries.ts`: "Counts are still right" for coordinators, rules questions in chat for outreach workers).
- Docs: FOR-COORDINATORS, FOR-COC-ADMINS, FOR-DEVELOPERS, CHANGELOG, the v0.68.0 execution record.
- CI and scripts: the chat chunk budget is 70 KB (`frontend/scripts/check-chat-chunk-size.sh`, the CI step name). The E2E job type-checks the Playwright specs (`npm run typecheck` in `e2e/playwright`); the 36 errors it found are fixed (a missing type export in the auth fixture, and five assertion messages in `coordinator-availability-math` that were being dropped).
- Tests only: `BedSearchResultFactsIntegrationTest`, `TenantConfigEndpointTest`; browser specs `search-result-facts`, `coordinator-confirm-counts`, `admin-shelters-old-counts`, `chat-shelter-facts`, changes to `chat-usability`, `visual-main` and `chat-visual` with twelve regenerated chat picture baselines; smoke test 20.

**Out of scope**
- Database, env files, compose files, Prometheus rules, Alertmanager, Grafana, host nginx, Cloudflare, KEK, backup timer, DemoGuard. `git diff --name-status v0.68.0..HEAD -- backend/src/main/resources/db/migration/ deploy/ grafana/ prometheus.yml infra/ docker-compose.yml scripts/` lists nothing.
- How a count's age is stored and carried forward: unchanged since v0.65.0 (V103). This release changes what is shown, not what is recorded.
- Who a shelter takes, and yes / no / not stated for each rule: the next change.
- **Open, and not deploy steps:** native-speaker review of the new Spanish text; DV reviewer on the design decision for DV results (design D6); the DV advocacy and Spanish reviews carried from v0.66.0; a shelter named like a message key is shown as that message's text in chat (#325).

**What users on the demo site will see.**
- The demo counts are refreshed every two hours from 06:00 to 22:00 Eastern, so the old-count advice appears only if that job stops. On 2026-12-23 00:46Z all 26 active shelters had counts under 8 hours old and none of unknown age.
- 17 of the 21 active non-DV shelters with stored rules have a curfew, and all 21 a longest stay, so most result cards gain a line.
- Rule badges on shelter details now read "ID required" or "No ID requirement listed".
- Outreach workers no longer see the held-bed count on search results.
- The what's-new strip shows one new entry to coordinators and one to outreach workers.
- DemoGuard refuses the tenant configuration write there, as before.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.68.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.68.0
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
| `backend` + `frontend` | Both images rebuilt (JAR 0.69.0 with the search fields and the configuration write guard; SPA with the advice, the facts and the chat rules reader) | ☑ | ☑ (`--force-recreate backend frontend`, §5.3) |
| `prometheus` | — | ☐ | ☐ |
| `postgres` | — (no migration) | ☐ | ☐ |
| `grafana` | — | ☐ | ☐ |
| `alertmanager` | — | ☐ | ☐ |
| Host `nginx` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, twice, green, on the code WITH the review fixes** — runs 3 and 4 (`logs/rehearsal-v0.69.0-run3-20261223T1242Z.log`, `…-run4-20261223T1254Z.log`) on `0957f8e`: both `REHEARSAL PASS`; smoke 21 passed + 2 skipped (demo-site-only). The merge commit's tree is identical.
- [x] **Review fixes (2026-12-23)** — independent review of the fixes, full backend and frontend suites, and the chat, search and DV browser suites through nginx: review verdict merge; backend 1758 passed; frontend 1705 passed before a last small change, chat tests 1296 passed after it; browser 138 passed, 7 skipped; CI green on PR #330 and on main (`a5b2500`).
- [x] Earlier rehearsals, before the review fixes — runs 1 and 2 (`logs/rehearsal-v0.69.0-run1-20261223T0150Z.log`, `…-run2-20261223T0201Z.log`): both `REHEARSAL PASS`; smoke 21 passed + 2 skipped (the demo-site-only tests), test 20 included. They ran on commit `dbf5cfb`; the only commits after it change this runbook.
- [x] **Backend suite green** — 1755 tests, 0 failures (`logs/backend-suite-facts-1.log`); nothing under `backend/` changed after it except the pom version.
- [x] **Frontend** — 1641 unit tests passed and 1 skipped, lint, type check, build; chat chunk 59.6 KB of the 70 KB budget.
- [x] **Browser suites through nginx, local** — the whole suite on a clean local database: 472 passed, 44 skipped (opt-in picture and platform specs), 2 failed (`logs/pw-full-facts-2.log`). Both failures were in the tests, and both are fixed: a dark-mode accessibility check that ran while the shelter card was still fading its background, and the notification empty-state test, which opened the panel before its list had loaded. The five affected specs then passed three times in a row, 36 tests each (`logs/pw-facts-fix-1.log` to `-3.log`). After the rebuild on the release commit: what's-new 10 passed; picture baselines 36 passed after twelve were updated for the advice and the new what's-new entry, each difference looked at (`logs/pw-visual-facts-3.log`); chat picture baselines 4 passed. An earlier run on a local database holding 342 shelters from old runs was stopped: it was slow and one page-wide accessibility scan timed out (#326).
- [x] **Accessibility** — axe in light and dark on the search results with advice and facts, the hold dialog, the coordinator card, the Shelters tab filter, and the chat cards, rules replies and Confirm card: no violations.
- [x] **DV attack suites** — unit (`dvRulesAttack.test.ts`, 23 cases: every rule asked of a DV result by position and by name, spelling slips, names not on the list, hostile shelter text) and browser (a DV result in chat shows no rule and gives one reply for every rules question): all pass. Backend: `BedSearchResultFactsIntegrationTest` asserts the four fields are absent for a DV shelter for a user with DV access.
- [x] **Legal-language scan** — 0 flagged in tracked files.
- [x] **Native Spanish review of the new text, or the operator's decision to ship before it** (task 7.3) — operator decision: ship before it.
- [x] **DV reviewer on design D6, or the operator's decision to ship before it** (task 2.2) — operator decision: ship on the internal design review; an outside DV advocate's review stays open.
- [x] **Release PR merged; CI green on main** — pom `0.69.0`, CHANGELOG `[v0.69.0]`, this runbook, smoke test 20.
- [x] **Re-login notice** (operator waiver, as for v0.60.0–v0.68.0) — the backend recreate is one forced tenant re-login.
- [x] **Local**: `mvn -B -DskipTests -f backend/pom.xml clean package -q` → exactly one `*-0.69.0.jar`.
- [x] **Git tag + GitHub release** — notes lead with "Old-count advice and shelter rules in search and chat; one forced re-login".
- [x] **SSH access confirmed** (single scripted session from the laptop; run the build and recreate so that a dropped session does not matter).
- [x] **VM: before-values** — bundle hash (`index-DgoQ7h1d.js` on 2026-12-23 01:01Z); `docker logs fabt-backend --since 24h 2>&1 | grep -c '"level":"ERROR"'` (0 then); active alerts (expect 0); the §2 lines.
- [x] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

No database dump: this release applies no migration and writes no data at startup. The nightly off-VM backup is the restore point.

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:latest  fabt-backend:v0.68.0-lastgood
docker tag fabt-frontend:latest fabt-frontend:v0.68.0-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag and verify the window
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.69.0 && git describe --tags --exact-match   # v0.69.0
git diff --name-status v0.68.0..v0.69.0 -- backend/src/main/resources/db/migration/     # nothing
git diff --name-status v0.68.0..v0.69.0 -- deploy/prometheus/ grafana/ prometheus.yml infra/docker/ docker-compose.yml   # nothing
```
Anything listed by either command means the window is not the one rehearsed: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build; recreate backend + frontend — THE RE-LOGIN MOMENT
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.69.0.jar (+ .original) — if it says 0.68.x, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.69.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.69.0 -t fabt-frontend:latest .
docker images | grep -E 'fabt-(backend|frontend):v0.69.0'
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
curl -s https://findabed.org/api/v1/version                              # {"version":"0.69"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.69.0 — if 0.68.0, the stale-JAR trap (§5.3)
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from §4
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 104 (unchanged)
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 33 (unchanged)
# after one Prometheus scrape (about a minute); quote the URL so the shell leaves the parentheses alone
curl -s 'http://localhost:9090/api/v1/query?query=count(fabt_chat_turns_total)' | jq -r '.data.result[0].value[1]'   # 52 (unchanged)
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.69.0.log
# Expect 23/23 first attempt. Test 20 is new and read-only: a chat search, then "do they need ID at the first one" is answered
# with no request but the turn counter, then "is a surge on" reads the surge list once. It also asserts that no DV result in
# the search response carries the four new rule fields. FABT_BASE_URL is required.
```

### 6.3. Behaviour checks (public path, demo tenant, private window)
- As an outreach worker, search: a result card shows "Curfew … · Max Stay …". Open a shelter: the rule badges read "… required" or "No … listed". No held-bed count on the cards.
- As an outreach worker, chat: "find beds", then "what's the curfew at the first one": the reply names the shelter and ends "Rules can change. Check with the shelter." Then "is tonight a White Flag night?": "No surge is switched on in this system right now…" while none is active.
- As a DV outreach worker, chat: a rules question about a DV result gets "Ask during the screening request." and the screening button, and the card shows no rule. The button opens the request form for that shelter; close it without sending. Close and reopen chat: the same question no longer finds the shelter.
- As a coordinator, open a shelter card: **Counts are still right** is present; pressing it reports "Counts confirmed just now." and the age beside the count restarts.
- As a CoC admin, Shelters tab: **Old or unknown counts (0)** while the demo refresh is running.
- **A hold does not make a count look newer (task 7.7).** After the smoke run (test 3 holds a bed), on the VM:
```bash
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "
select count(*) filter (where count_reported_at = snapshot_ts) as reported_now,
       count(*) filter (where count_reported_at < snapshot_ts) as carried_forward
from bed_availability where snapshot_ts > now() - interval '30 minutes' and updated_by <> 'demo-refresh';"
# carried_forward is at least 1 (the hold's row keeps the earlier report time);
# reported_now counts only rows a person saved in that window (the coordinator check above, if done)
```

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.68.0-lastgood fabt-backend:latest`; re-run the §5.3 compose line. No schema change to undo. |
| Search or chat shows the old wording, no advice, no facts line | Stale service worker or bundle: hard reload or a private window; confirm the bundle hash changed (§6.1). |
| A rule or held-bed count is shown for a DV shelter anywhere | **Full rollback at once**, then file it without detail in the public tracker. The backend omits the fields and the frontend does not render them; either failing alone should not show them, so this means both did. |
| The advice appears on every result on the demo site | The demo count refresh has stopped: `docker logs fabt-backend --since 6h 2>&1 | grep -c 'Demo count refresh'` and the `FABT_DEMO_COUNT_REFRESH_*` names in the container's environment (names only). Not a rollback reason. |
| Chat reads an ordinary sentence as a rules question | Nothing is sent and nothing changes; the reply is text. Note the sentence on the tracking issue; not a rollback reason on its own. |
| An operations script that wrote tenant configuration now gets 400 | It sent a different value for a key that has its own endpoint (`dv_address_visibility`, `dv_policy_enabled`, `contact.email`, `hold_duration_minutes`, `observability.temperature_threshold_f`). Use that key's endpoint. No screen in the application uses the general write. |
| Full rollback | Retag both `-lastgood` (`fabt-backend:v0.68.0-lastgood`, `fabt-frontend:v0.68.0-lastgood`), re-run the §5.3 compose line; `git checkout v0.68.0`. Another forced re-login. Mixed versions during rollback are safe: a 0.68.0 frontend ignores the new fields, and a 0.69.0 frontend treats their absence as "not listed". |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.69.0; both image ids; bundle hash; HWM 104; 33 rules.
- [ ] Tick tasks 7.6 and 7.7 of OpenSpec `shelter-facts-in-answers`; task 7.8 proposes the next change.
- [ ] Remove `~/fabt-secrets/*.pre-v0.65.0` and, after 2026-12-27, `~/fabt-backups/fabt-pre-v0.65.0-*.dump` (carried from v0.66.0).
- [ ] Execution record below.
- [ ] Tree-shake image tags at least 24 h after — keep `v0.69.0` and both `v0.68.0-lastgood`; prune older (#209).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Execution record

**2026-12-23, deployed by script from the operator laptop.**

| Step | Time (UTC) | Result |
|---|---|---|
| Before-values | 13:06 | v0.68.0; HWM 104; 33 rules; 0 alerts; 0 errors in 24 h; 0 active surges; 0 held beds; bundle `index-DgoQ7h1d.js` |
| Tag and GitHub release | 13:23 | `v0.69.0` on `a5b2500` |
| Images built | 13:24 | backend `6ab55e3c5168`, frontend `8a7691368ef2`; exactly one `*-0.69.0.jar`; §5.2 window clean |
| Recreate (the re-login) | 13:25:07 | backend UP at 13:25:25 |
| §6.1 | 13:26 | version 0.69, build 0.69.0, bundle `index-mIuviEI-.js`, HWM 104, 33 rules, 52 series, 0 alerts, 0 errors |
| §6.2 smoke | 13:30 | 23 of 23, first attempt |
| §6.3 behaviour | 13:35 | DV counts present for a user with DV access straight after a search without it; no DV shelter without access; no address or rule field on a DV result; request form names the shelter; reopened chat forgets the list; nothing sent. Task 7.7: carried_forward 1, reported_now 0 |

Not checked by hand on production: the coordinator's "Counts are still right" (it would save a count), the Shelters tab filter, and the White Flag question (covered by smoke test 20).

The smoke suite's test 3 leaves one hold, which expires by itself after 90 minutes.

---

## Related changes

- OpenSpec `shelter-facts-in-answers` (docs repo).
- #322 — tenant configuration write keeps guarded keys (merged in PR #323).
- #325 — a shelter named like a message key in chat replies (open, low).
