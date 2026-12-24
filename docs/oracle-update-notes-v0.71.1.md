# Oracle VM update notes — v0.71.1 — Chat: a rule asked by position, and closing an own shelter by name

> Steps inherited from v0.71.0 (`docs/oracle-update-notes-v0.71.0.md`). No migration, no new setting, no rule or dashboard change. The scope below was written from `git diff --name-status v0.71.0..HEAD`.

**From:** `v0.71.0` LIVE since 2026-12-23 23:18Z (backend `0.71.0`; Flyway HWM 104; 33 Prometheus rules; 80 chat metric series; backup timer active). **To:** `v0.71.1` — backend `0.71.1` (version number only), frontend rebuilt, Flyway HWM **104**, 33 rules, 80 chat metric series (all unchanged). **One forced tenant re-login** at the backend recreate.

## What's new in v0.71.1 (one-paragraph summary)

Two wordings that missed on the live site after v0.71.0. "The first one max stay" now answers that shelter's longest stay. A coordinator or CoC admin can type "Close Oak Commons for the night" or "reopen Oak Commons" for one of their own shelters and gets the same card as "we are closed tonight"; nothing is sent before Confirm.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.3)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM and asserts exactly one *-0.71.1.jar BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting on the compose command
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: no env or compose edit in this release; nothing secret-bearing is read or printed
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: from-state read on the VM 2026-12-24 00:04Z (v0.71.0 / build 0.71.0 / HWM 104 / 33 rules / 80 series / 0 alerts / 0 errors in 24 h)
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
    # why-cited: chat replies change; the DV attack suites gate this release (§4)
  - file: feedback_found_issues_are_ours.md
    # why-cited: both wordings were found on the live site after v0.71.0 and are fixed here with tests
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: image tags in §8 (50 tags on the VM on 2026-12-24)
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

**In scope** (from `git diff --name-status v0.71.0..HEAD`)
- Backend `0.71.1`: the version number in `backend/pom.xml` only.
- Frontend, inside the lazy chat chunk:
  - `understand/gist.ts`: with a position and no question word, the words that say which shelter ("the first one", "at the second") no longer count against the short-question limit; new `readIntakeByName` for "close" or "reopen" with exactly one of the user's own shelters named and nothing else said.
  - `dialogue/reducer.ts`: that reader runs for a user who may update counts, with no question or card open, and starts the existing count read and card with the shelter filled in.
- Docs: CHANGELOG, this runbook, the v0.71.0 execution record.
- Tests only: additions to `listedRule.test.ts`, `everydayTasks.test.ts`, `repeatedWords.test.ts`.

**Out of scope**
- Database, env files, compose files, Prometheus rules, Alertmanager, Grafana, host nginx, Cloudflare, KEK, backup timer, DemoGuard, every server endpoint, scripts. `git diff --name-status v0.71.0..HEAD -- backend/src deploy/ grafana/ prometheus.yml infra/ docker-compose.yml scripts/` lists nothing.
- No new chat command, card, text key or metric name.
- "Open Oak Commons" alone, another shelter's name, or two names in one sentence: left to what answered before.
- **Open, and not deploy steps** (unchanged from v0.71.0): about a third of freshly worded messages still miss; a bare "he is here" from an outreach worker with an active hold brings up the confirm card and no safety reply; native Spanish and DV advocacy reviews.

**What users on the demo site will see.** The two wordings above answer. Nothing else changes.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.71.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.71.0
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
| `backend` + `frontend` | Both images rebuilt (JAR 0.71.1, version number only; SPA with the two chat wordings) | ☑ | ☑ (`--force-recreate backend frontend`, §5.3) |
| `prometheus` | — | ☐ | ☐ |
| `postgres` | — (no migration) | ☐ | ☐ |
| `grafana` | — | ☐ | ☐ |
| `alertmanager` | — | ☐ | ☐ |
| Host `nginx` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, twice, green, on the release commit.** Two runs on `7045192` (2026-12-23): both `REHEARSAL PASS`, 21 smoke tests passed and 2 skipped.
- [x] **Backend suite** — no file under `backend/src` changed since v0.70.0; CI runs it again on the release commit.
- [x] **Frontend** — 1,928 unit tests passed and 2 skipped, the 14-test repeated-word sweep (the new reader is in it), lint, type check, build; chat chunk 78,514 of 81,920 bytes; no lookbehind pattern in any bundle.
- [x] **Browser suites through nginx, local** — chat, DV, intake and coordinator specs on the fix commit: 151 passed, 0 failed, 5 skipped. CI ran the whole suite on PR #336.
- [x] **DV attack suites** — unit and browser, unchanged and passing. The new reader matches only the names of the user's own shelters.
- [x] **Chat score** — unchanged: 92%, 91% and 69% on the three used sets.
- [x] **Legal-language scan** — 0 flagged in tracked files.
- [x] **Native Spanish and DV advocacy reviews, or the operator's decision to ship before them** (operator, 2026-12-23).
- [x] **Release PR merged; CI green on main** — pom `0.71.1`, CHANGELOG `[v0.71.1]`, this runbook.
- [x] **Re-login notice** (operator waiver, as for v0.60.0–v0.71.0) — the backend recreate is one forced tenant re-login.
- [x] **Local**: `mvn -B -DskipTests -f backend/pom.xml clean package -q` → exactly one `*-0.71.1.jar`.
- [x] **Git tag + GitHub release** — notes lead with "Chat: a rule asked by position; close or reopen an own shelter by name; one forced re-login".
- [x] **SSH access confirmed.**
- [x] **VM: before-values** — bundle hash (`index-BiJNeC0g.js` on 2026-12-24 00:04Z); errors in 24 h (0 then); active alerts (0 then); the §2 lines.
- [x] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

No database dump: this release applies no migration and writes no data at startup. The nightly off-VM backup is the restore point.

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:latest  fabt-backend:v0.71.0-lastgood
docker tag fabt-frontend:latest fabt-frontend:v0.71.0-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag and verify the window
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.71.1 && git describe --tags --exact-match   # v0.71.1
git diff --name-status v0.71.0..v0.71.1 -- backend/src/main/resources/db/migration/     # nothing
git diff --name-status v0.71.0..v0.71.1 -- deploy/prometheus/ grafana/ prometheus.yml infra/docker/ docker-compose.yml   # nothing
```
Anything listed by either command means the window is not the one rehearsed: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build; recreate backend + frontend — THE RE-LOGIN MOMENT
Run this as a script **copied to the VM as a file** (`scp`), with its checksum compared by first field before it is started detached; do not send it over the session's standard input (v0.71.0 lesson).
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.71.1.jar (+ .original) — if it says 0.71.0, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.71.1  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.71.1 -t fabt-frontend:latest .
docker images | grep -E 'fabt-(backend|frontend):v0.71.1'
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
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.71.1 — if 0.71.0, the stale-JAR trap (§5.3). The public /version shows major.minor only, so this line is the one that tells 0.71.1 from 0.71.0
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
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.71.1.log
# Expect every test to pass on the first attempt, as for v0.71.0. FABT_BASE_URL is required.
```

### 6.3. Behaviour checks (public path, demo tenants, private window)
- As an outreach worker, search for single adults, then in chat: "the first one max stay" answers that shelter's longest stay.
- As a CoC admin: "Close <one of the tenant's shelters, by its listed name> for the night" shows the card "Stop accepting new guests at …". **Cancel** it. Do not confirm on the demo site; if it is confirmed, switch it back and check §6.1's last line reads 33|33.
- As a CoC admin: "close <a name that is not one of the tenant's shelters> for the night" shows no card.
- As a DV outreach worker, with a DV result on the list: "the first one max stay" gives the DV reply, with no rule.

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.71.0-lastgood fabt-backend:latest`; re-run the §5.3 compose line. No schema change to undo. |
| Chat answers as before | Stale service worker or bundle: hard reload or a private window; confirm the bundle hash changed (§6.1). |
| A close or reopen card appears for a sentence that did not ask for it | Nothing changes without Confirm. File the sentence. Frontend rollback if it repeats for ordinary wording. |
| A rule, phone or address is given for a DV shelter in chat | **Frontend rollback at once**, then file it without detail in the public tracker. |
| Frontend rollback | `docker tag fabt-frontend:v0.71.0-lastgood fabt-frontend:latest`, then the §5.3 compose line with `frontend` only. No re-login. |
| Full rollback | Retag both `-lastgood`, re-run the §5.3 compose line; `git checkout v0.71.0`. Another forced re-login. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.71.1; both image ids; bundle hash; HWM 104; 33 rules; 80 series.
- [ ] Remove `~/fabt-secrets/*.pre-v0.65.0` and, after 2026-12-27, `~/fabt-backups/fabt-pre-v0.65.0-*.dump` (carried from v0.66.0).
- [ ] Execution record below.
- [ ] Tree-shake image tags at least 24 h after — keep `v0.71.1` and both `v0.71.0-lastgood`; prune older (#209; 50 tags on 2026-12-24).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Execution record

Deployed 2026-12-24 (UTC) by the release session from the laptop, as scripts copied to the VM, checksum-compared and run detached.

| Step | Result |
|---|---|
| CI | PR #337 green on `7045192`; merged as `71843bb` (same tree); main CI and E2E green before the tag |
| Before | v0.71.0, bundle `index-BiJNeC0g.js`, 0 alerts, 0 errors in 24 h |
| Last-good tags | `fabt-backend:v0.71.0-lastgood` `064829600af8`, `fabt-frontend:v0.71.0-lastgood` `0218f27ed346` |
| Build | 01:08:18Z to 01:09:32Z; one JAR, `0.71.1`; backend `aeb49339467c`, frontend `9c55adf82d0c` |
| Recreate | backend UP 01:18:47Z; nginx configuration valid |
| §6.1 | version `0.71` / build `0.71.1`; bundle `index-B7qsokeP.js`; HWM 104; 33 rules; 80 chat metric series; 0 alerts; 0 errors; 33 of 33 groups accepting |
| §6.2 smoke | 23 of 23 on the first attempt |
| §6.3 outreach | "the first one max stay" answered "the longest stay is 1 day" for the first shelter listed |
| §6.3 admin | "Close <a shelter of the tenant> for the night." showed the card "Stop accepting new guests at …"; cancelled, nothing sent; 33 of 33 groups still accepting. The same sentence with a name that is not a shelter of the tenant showed no card |
| §6.3 DV | with DV results listed, "the first one max stay" got "Ask during the screening request", with no rule |

**Deviations.**
- The session's deploy script stopped after the build, before the recreate, and the site stayed on v0.71.0 for about nine minutes more. Cause: a line in that script that listed the new images used a pattern that could never match, and under `set -e` with `pipefail` that ended the script without a message. The same line is what stopped the v0.71.0 script after its build. The recreate and the checks were then run as a second script, which first checked the tag, that `latest` was the v0.71.1 image, and both last-good tags. The runbook's own commands (§5.3) do not have this fault. For the next deploy: a script's listing lines must not be able to end it, and its last line before the recreate should print a marker.
- The session script's check of the migration and monitoring window compared v0.71.1 with itself after an edit. The comparison of v0.71.0 with v0.71.1 was run by hand on the laptop and on the VM before the recreate: nothing listed.

The native Spanish and outside DV advocacy reviews were not done before this release.

---

## Related changes

- OpenSpec `chat-task-coverage` (docs repo).
