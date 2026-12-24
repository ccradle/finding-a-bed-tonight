# Oracle VM update notes — v0.71.0 — Chat understands everyday wording

> Steps inherited from v0.70.0 (`docs/oracle-update-notes-v0.70.0.md`). No migration, no new setting, no rule or dashboard change. The scope below was written from `git diff --name-status v0.70.0..HEAD`.

**From:** `v0.70.0` LIVE since 2026-12-23 18:57Z (backend `0.70.0`; Flyway HWM 104; 33 Prometheus rules; 80 chat metric series; backup timer active). **To:** `v0.71.0` — backend `0.71.0` (version number only), frontend rebuilt, Flyway HWM **104**, 33 rules, 80 chat metric series (all unchanged). **One forced tenant re-login** at the backend recreate.

## What's new in v0.71.0 (one-paragraph summary)

Chat understood a request only when it was worded close to one of its patterns. It now also looks for the ideas in a sentence: a hold and somebody being here, a shelter on the list and one of its rules, counts that have not changed. On messages written blind and scored once, it handled 66% and 68% of two sets, against 35% and 28% for v0.70.0. Nothing is new on the server: the same commands, cards and Confirm step are reached from more wordings.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.3)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM and asserts exactly one *-0.71.0.jar BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting on the compose command
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: no env or compose edit in this release; nothing secret-bearing is read or printed
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: from-state read on the VM 2026-12-23 21:43Z (v0.70.0 / build 0.70.0 / HWM 104 / 33 rules / 80 series / 0 alerts / 0 errors in 24 h)
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the release PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL, which is required
  - file: feedback_smoke_config_on_prod.md
    # why-cited: --config=deploy/playwright.config.ts with the positional filter
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: the service worker caches the old bundle; check chat in a private window (§6.3)
  - file: project_dv_leak_findings_2026_12_15.md
    # why-cited: chat replies change; the DV attack suites, extended with loose wordings, and a review gate this release (§4)
  - file: feedback_found_issues_are_ours.md
    # why-cited: the review's findings were fixed on this branch, each with a test
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: image tags in §8 (46 tags on the VM on 2026-12-23)
  - file: feedback_legal_claims_review.md
    # why-cited: legal-language scan 0 flagged in tracked files (§4)
not-applicable:
  - file: feedback_bind_mount_inode_pitfall.md
    # no Prometheus, Alertmanager, Grafana or nginx config file changes (§5.2 verifies)
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # no new env var
  - file: feedback_rls_hides_dv_data.md
    # no database read beyond the Flyway version
```

---

## 2. Scope & Non-Scope

**In scope** (from `git diff --name-status v0.70.0..HEAD`)
- Backend `0.71.0`: the version number in `backend/pom.xml` only. No Java, SQL or resource file changed.
- Frontend, inside the lazy chat chunk:
  - new `understand/gist.ts`: everyday tasks read by their ideas, and a rule of a shelter that is on the list read from loose words;
  - `dialogue/reducer.ts`: the new reader runs after the danger, location and topic checks and after the strict readers, and only when no question or card is open; an arrival that names another shelter is not offered against a hold elsewhere;
  - `understand/rules.ts` (courtesy words are not a shelter name; a position helper), `understand/question.ts` ("sober living" as a kind of shelter).
- CI and scripts: the chat chunk budget is 80 KB (`frontend/scripts/check-chat-chunk-size.sh`, the CI step name; operator decision 2026-12-23). The chunk is 78,054 bytes.
- Scripts: checks in `scripts/deploy-rehearsal.sh`, `scripts/ops/restore-drill.sh` and `scripts/ops/db-backup.test.sh` read a log to its end (`grep … >/dev/null` in place of `grep -q`), so that a match is never reported as a miss. Rehearsal and drill tools only.
- Docs: FOR-DEVELOPERS (budget), CHANGELOG, the v0.70.0 execution record.
- Tests only: `gist.test.ts`, `listedRule.test.ts`, additions to `dvRulesAttack.test.ts` and `repeatedWords.test.ts`, two more held-back message sets (`heldBackTasks2.csv`, `heldBackTasks3.csv`) and the switch that scores them.

**Out of scope**
- Database, env files, compose files, Prometheus rules, Alertmanager, Grafana, host nginx, Cloudflare, KEK, backup timer, DemoGuard, every server endpoint. `git diff --name-status v0.70.0..HEAD -- backend/src deploy/ grafana/ prometheus.yml infra/ docker-compose.yml scripts/` lists only those three scripts.
- No new chat command, card, text key or metric name.
- **Open, and not deploy steps:**
  - About a third of freshly worded messages still get "I did not catch that" with buttons. All three held-back sets are now used; a later score needs a new blind set.
  - From an outreach worker with an active hold, a bare "he is here" brings up the card to confirm that hold. If the sentence was about someone dangerous arriving, no safety reply is given (v0.70.0 answered "I did not catch that"). For the DV advocacy review.
  - Native-speaker review of the Spanish wordings chat now reads; DV advocacy review of the safety replies.

**What users on the demo site will see.** Chat answers more of what is typed in everyday words, for example "the lady we were holding a bed for is here", "do they card people at the first one", "same as before, no changes tonight". Screens, cards and buttons are unchanged.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.70.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.70.0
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
| `backend` + `frontend` | Both images rebuilt (JAR 0.71.0, version number only; SPA with the chat reader) | ☑ | ☑ (`--force-recreate backend frontend`, §5.3) |
| `prometheus` | — | ☐ | ☐ |
| `postgres` | — (no migration) | ☐ | ☐ |
| `grafana` | — | ☐ | ☐ |
| `alertmanager` | — | ☐ | ☐ |
| Host `nginx` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, twice, green, on the release commit.** Run 1 (2026-12-23, on `4f7e8a7`) failed `EDGE_VALVE_LOG` with the line present in the saved log: the check used `grep -q`, which stops at the first match, and `pipefail` then reported the closed pipe as a miss. Run 2 passed. The checks were corrected (`cceae5c`); runs 3 and 4 are the two that count: both `REHEARSAL PASS`, 21 smoke tests passed and 2 skipped.
- [x] **Backend suite** — no file under `backend/src` changed since v0.70.0 (1,779 tests, 0 failures there); CI runs it again on the release commit.
- [x] **Frontend** — 1,908 unit tests passed and 2 skipped, the 13-test repeated-word sweep, lint, type check, build; chat chunk 78,054 of 81,920 bytes; no lookbehind pattern in any bundle.
- [x] **Browser suites through nginx, local** — the whole suite before the review fixes: 505 passed, 0 failed, 44 skipped. Chat, DV, search and coordinator specs after them: 163 passed, 6 skipped.
- [x] **Review (2026-12-23)** — the diff was read for DV safety, misread commands and browser support; five findings, all fixed, each with a test (a lookbehind pattern older Safari cannot parse; intake open or close read from a sentence about one person or a thing; an arrival at another shelter offered against a hold elsewhere; a topic reply dropped while a card was open; past holds lost for coordinators).
- [x] **DV attack suites** — `dvAttack`, `dvRulesAttack` (extended with loose wordings by name and by position, for a DV result as sent, with rules that slipped through, and with no flag; and for a DV shelter that is not on the list against one that does not exist), `referralInChat`; browser `chat-dv-attack`, `chat-referral`.
- [x] **Chat score** — task set floor unchanged (98%); held-back set 2: 66% (v0.70.0: 35%); set 3: 68% (v0.70.0: 28%), each scored once on frozen code.
- [x] **Legal-language scan** — 0 flagged in tracked files.
- [x] **Native Spanish and DV advocacy reviews, or the operator's decision to ship before them** (operator, 2026-12-23: ship at this score).
- [x] **Release PR merged; CI green on main** — pom `0.71.0`, CHANGELOG `[v0.71.0]`, this runbook.
- [x] **Re-login notice** (operator waiver, as for v0.60.0–v0.70.0) — the backend recreate is one forced tenant re-login.
- [x] **Local**: `mvn -B -DskipTests -f backend/pom.xml clean package -q` → exactly one `*-0.71.0.jar`.
- [x] **Git tag + GitHub release** — notes lead with "Chat understands everyday wording; one forced re-login".
- [x] **SSH access confirmed** (single scripted session from the laptop; run the build and recreate so that a dropped session does not matter).
- [x] **VM: before-values** — bundle hash (`index-Ch4V3Vs3.js` on 2026-12-23 21:43Z); `docker logs fabt-backend --since 24h 2>&1 | grep -c '"level":"ERROR"'` (0 then); active alerts (0 then); the §2 lines.
- [x] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

No database dump: this release applies no migration and writes no data at startup. The nightly off-VM backup is the restore point.

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:latest  fabt-backend:v0.70.0-lastgood
docker tag fabt-frontend:latest fabt-frontend:v0.70.0-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag and verify the window
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.71.0 && git describe --tags --exact-match   # v0.71.0
git diff --name-status v0.70.0..v0.71.0 -- backend/src/main/resources/db/migration/     # nothing
git diff --name-status v0.70.0..v0.71.0 -- deploy/prometheus/ grafana/ prometheus.yml infra/docker/ docker-compose.yml   # nothing
```
Anything listed by either command means the window is not the one rehearsed: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build; recreate backend + frontend — THE RE-LOGIN MOMENT
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.71.0.jar (+ .original) — if it says 0.70.x, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.71.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.71.0 -t fabt-frontend:latest .
docker images | grep -E 'fabt-(backend|frontend):v0.71.0'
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
curl -s https://findabed.org/api/v1/version                              # {"version":"0.71"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.71.0 — if 0.70.0, the stale-JAR trap (§5.3)
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from §4
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 104 (unchanged)
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 33 (unchanged)
# after one Prometheus scrape (about a minute); quote the URL so the shell leaves the parentheses alone
curl -s 'http://localhost:9090/api/v1/query?query=count(fabt_chat_turns_total)' | jq -r '.data.result[0].value[1]'   # 80 (unchanged)
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "select count(*) filter (where accepting_new_guests), count(*) from (select distinct on (shelter_id, population_type) accepting_new_guests from bed_availability order by shelter_id, population_type, snapshot_ts desc) x"   # 33|33 — nothing closed at deploy
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.71.0.log
# Expect every test to pass on the first attempt, as for v0.70.0. FABT_BASE_URL is required.
```

### 6.3. Behaviour checks (public path, demo tenants, private window)
- As an outreach worker, search, then in chat: "do they card people at the first one" answers that shelter's ID rule; "the first one max stay" answers its longest stay.
- As an outreach worker with no hold: "ok she just walked in" says there is no hold to confirm, and changes nothing.
- As a DV outreach worker, with a DV result on the list: "can she just walk up to the second one" (its position) gives the DV reply, with no rule, number or address.
- As a coordinator: "same as before, no changes tonight" shows the counts on a card. **Cancel** it. "we cant take him back" starts no card.
- As a CoC admin: "any holds stuck from last night" opens Bed Maintenance.

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.70.0-lastgood fabt-backend:latest`; re-run the §5.3 compose line. No schema change to undo. |
| Chat answers as before | Stale service worker or bundle: hard reload or a private window; confirm the bundle hash changed (§6.1). |
| Chat does not open on a phone | Roll back the frontend (below) and file it with the phone and browser version. |
| A rule, phone or address is given for a DV shelter in chat, or a danger message gets a task card and no safety reply where v0.70.0 gave the safety reply | **Frontend rollback at once**, then file it without detail in the public tracker. |
| Chat offers a card for something the user did not ask | Nothing changes without Confirm. File the sentence; not a rollback reason unless it repeats for ordinary wording. |
| Frontend rollback | `docker tag fabt-frontend:v0.70.0-lastgood fabt-frontend:latest`, then the §5.3 compose line with `frontend` only. No re-login. A 0.70.0 frontend with a 0.71.0 backend is safe: the server did not change. |
| Full rollback | Retag both `-lastgood`, re-run the §5.3 compose line; `git checkout v0.70.0`. Another forced re-login. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.71.0; both image ids; bundle hash; HWM 104; 33 rules; 80 series.
- [ ] Remove `~/fabt-secrets/*.pre-v0.65.0` and, after 2026-12-27, `~/fabt-backups/fabt-pre-v0.65.0-*.dump` (carried from v0.66.0).
- [ ] Execution record below.
- [ ] Tree-shake image tags at least 24 h after — keep `v0.71.0` and both `v0.70.0-lastgood`; prune older (#209; 46 tags on 2026-12-23).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Execution record

Deployed 2026-12-23 by the release session from the laptop, as scripts run detached on the VM.

| Step | Result |
|---|---|
| CI | PR #334 green on `cceae5c`; merged as `0ddc5e8` (same tree); main CI and E2E green before the tag |
| Before | v0.70.0, bundle `index-Ch4V3Vs3.js`, 0 alerts, 0 errors in 24 h, 43 GB free |
| Last-good tags | `fabt-backend:v0.70.0-lastgood` `c0e68fa50898`, `fabt-frontend:v0.70.0-lastgood` `61d4d4110e36` |
| Build | 23:11:08Z to 23:12:23Z; one JAR, `0.71.0`; backend `064829600af8`, frontend `0218f27ed346` |
| Recreate | backend UP 23:18:30Z; nginx configuration valid |
| §6.1 | version `0.71` / build `0.71.0`; bundle `index-BiJNeC0g.js`; HWM 104; 33 rules; 80 chat metric series; 0 alerts; 0 errors; 33 of 33 groups accepting |
| §6.2 smoke | 23 of 23 on the first attempt |
| §6.3 outreach | "do they card people at the first one" answered that shelter's ID rule. "ok she just walked in" showed the card for the account's own active hold; it was not confirmed. **"the first one max stay" got "I did not catch that"** (see below) |
| §6.3 DV | with DV results listed, a walk-up question and a request for a number by position both got "Ask during the screening request", with no rule, number or address |
| §6.3 coordinator | "same as before, no changes tonight" asked which shelter (the demo coordinator has several); "we cant take him back" started no card |
| §6.3 admin | "how full are we" answered; "any holds stuck from last night" opened Bed Maintenance |

**Deviations.**
- The first launch of the deploy script did nothing: it was sent over the session's standard input together with the command that started it, and arrived empty. Nothing ran on the VM. The script was then copied as a file and its checksum compared before it was started. The build and the recreate ran as two scripts, with a wait between them of about five minutes during which the site stayed on v0.70.0 (the first script ended after the build at a listing line whose pattern could not match; found at the v0.71.1 deploy); the second script checked the tag, that `latest` was the v0.71.0 image, and both last-good tags before recreating. For the next runbook: copy the script as a file and compare checksums by their first field.
- §6.3 named "the first one max stay" as an example that answers. It does not: with a position and no question word, a sentence of more than four words is not read as a question. "first one max stay", "max stay at the first one" and the same words with a shelter's name do answer. A miss with buttons, not a wrong answer; fixed after this release.

The native Spanish and outside DV advocacy reviews were not done before this release.

---

## Related changes

- OpenSpec `chat-task-coverage` (docs repo).
