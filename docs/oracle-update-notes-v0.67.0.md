# Oracle VM update notes — v0.67.0 — Brand refresh on the app; critical banner counts; header stays on screen

> Steps inherited from v0.66.0 (`docs/oracle-update-notes-v0.66.0.md`). No migration, no new setting, no rule or dashboard change. The scope below was written from `git diff --name-status v0.66.0..HEAD`.

**From:** `v0.66.0` LIVE since 2026-12-21 12:26Z (backend `0.66.0`; Flyway HWM 104; 33 Prometheus rules; backup timer active). **To:** `v0.67.0` — backend `0.67.0`, frontend rebuilt, Flyway HWM **104** (unchanged), 33 rules (unchanged). **One forced tenant re-login** at the backend recreate.

## What's new in v0.67.0 (one-paragraph summary)

The app gets a product mark (a map pin with a moon inside) in the header and on the sign-in page, real icons for the browser tab and the installable app (the two icons the manifest named answered 404 until now), and a "What's new" strip under the header that tells CoC admins about Bed Maintenance and outreach workers and coordinators about plain-word chat. Shadows and overlays read colour tokens, with their own values in dark mode, and the app runs edge to edge. Two fixes found on the way: the header no longer scrolls off screen when a page loads (#306), and the red critical banner counts every unread critical notification and keeps its escalation link, where it used to read only the newest 20 (#307, #310). Backend: `GET /api/v1/notifications/count` also returns `critical`, `criticalEscalations` and `oldestEscalationReferralId`.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.3)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM and asserts exactly one *-0.67.0.jar BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting on the compose command
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: no env or compose edit in this release; nothing secret-bearing is read or printed
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: from-state read on the VM 2026-12-21 20:12Z (v0.66.0 / build 0.66.0 / HWM 104 / 33 rules / 0 alerts)
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the release PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL, which is required
  - file: feedback_smoke_config_on_prod.md
    # why-cited: --config=deploy/playwright.config.ts with the positional filter
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: the service worker caches the old bundle and the old icons; check the new look in a private window (§6.3)
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: image tags and leftovers in §8
  - file: feedback_legal_claims_review.md
    # why-cited: the strip's wording describes only what the two features do; legal-language scan 0 flagged (§4)
not-applicable:
  - file: feedback_bind_mount_inode_pitfall.md
    # no Prometheus, Alertmanager, Grafana or nginx config file changes (§5.2 verifies)
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # no new env var
  - file: project_dv_leak_findings_2026_12_15.md
    # no chat logic change; the chat sheet only reads shadow and overlay tokens
```

---

## 2. Scope & Non-Scope

**In scope** (from `git diff --name-status v0.66.0..HEAD`)
- Backend `0.67.0`, three files under `org/fabt/notification/`: `NotificationRepository` (three read-only queries), `NotificationPersistenceService.unreadSummary`, `NotificationController` (`/count` returns the summary). Additive response; no migration; no write path changed.
- Frontend: `src/brand/*` (mark, wordmark, token generator), `src/whatsNew/*` (entries, dismissal, strip), `Layout.tsx` (mark, strip, "What's new" links, focus without scrolling), `LoginPage.tsx` (mark), `CriticalNotificationBanner.tsx` + `useNotifications.ts` + `notificationMessages.ts` (banner counts), `global.css` + `theme/*` (new tokens, body margin reset), and shadow and overlay values moved onto tokens in 36 component and page files.
- Static files in the frontend image: `favicon.svg`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png`, `brand-tokens.css`; manifest lists three icons; `index.html` adds the Apple touch icon and two `theme-color` metas.
- Build gates: ESLint rule against raw colours; unit tests for icons and the token file.
- Tests only: visual baselines and their fixtures, `whats-new.spec.ts`, `route-focus-scroll.spec.ts`, smoke test 18.

**Out of scope**
- Database, env files, compose files, Prometheus rules, Alertmanager, Grafana, host nginx, Cloudflare, KEK, backup timer. `git diff --name-status v0.66.0..HEAD -- backend/src/main/resources/db/migration/ deploy/ grafana/ prometheus.yml infra/ docker-compose.yml scripts/ .github/` lists nothing.
- The static site at findabed.org outside the app (content refresh and walkthrough recapture are separate changes).
- **Open, and not deploy steps:** native-speaker review of the strip's Spanish text; the DV advocacy and Spanish reviews carried from v0.66.0.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.66.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.66.0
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
| `backend` + `frontend` | Both images rebuilt (JAR 0.67.0; SPA with the mark, strip, tokens and new static files) | ☑ | ☑ (`--force-recreate backend frontend`, §5.3) |
| `prometheus` | — | ☐ | ☐ |
| `postgres` | — (no migration) | ☐ | ☐ |
| `grafana` | — | ☐ | ☐ |
| `alertmanager` | — | ☐ | ☐ |
| Host `nginx` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, twice, green** — run 1 (`logs/rehearsal-v0.67.0-run1-20261221T2013Z.log`) and run 2 (`…-run2-20261221T2030Z.log`) on the release code: both `REHEARSAL PASS`; version endpoint matches the pom (0.67); smoke 19 passed + 2 skipped (the demo-site-only tests), test 18 included.
- [x] **Backend suite green** — 1741 tests, 0 failures on the #307 fix (`logs/mvn-test-307-full.log`); nothing under `backend/` changed after it except the pom version.
- [x] **Frontend** — 1209 unit tests, lint (raw-colour rule included), type check, build; chat chunk 45.3 KB of the 55 KB budget.
- [x] **Browser suite through nginx, local** — 440 passed, 42 skipped, 0 failed on the merged code (`logs/playwright-brand-refresh-nginx-run3.log`), on a long-lived database where four banner tests failed before the #307 fix.
- [x] **Visual baselines** — 36 main-screen pictures and the chat pictures match over three consecutive runs; the operator reviewed the new look on the local stack and approved it (2026-12-21).
- [x] **Legal-language scan on a clean export** — 0 flagged.
- [x] **PRs #306, #310, #312 merged; CI green on main** for each, incl. `Backend`, `Frontend`, `E2E` (nginx), legal-language scan.
- [ ] **Release PR merged; CI green on main** — pom `0.67.0`, CHANGELOG `[v0.67.0]`, this runbook, smoke test 18.
- [ ] **Re-login notice** (operator waiver, as for v0.60.0–v0.66.0) — the backend recreate is one forced tenant re-login.
- [ ] **Local**: `mvn -B -DskipTests -f backend/pom.xml clean package -q` → exactly one `*-0.67.0.jar`.
- [ ] **Git tag + GitHub release** — notes lead with "Brand refresh on the app; one forced re-login".
- [ ] **SSH access confirmed** (single scripted session from the laptop).
- [ ] **VM: before-values** — bundle hash (`index-BoYdkQEW.js` on 2026-12-21 20:12Z); `docker logs fabt-backend --since 24h 2>&1 | grep -c '"level":"ERROR"'`; active alerts (expect 0); the §2 lines.
- [ ] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

No database dump: this release applies no migration and writes no data at startup. The nightly off-VM backup is the restore point.

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:latest  fabt-backend:v0.66.0-lastgood
docker tag fabt-frontend:latest fabt-frontend:v0.66.0-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag and verify the window
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.67.0 && git describe --tags --exact-match   # v0.67.0
git diff --name-status v0.66.0..v0.67.0 -- backend/src/main/resources/db/migration/     # nothing
git diff --name-status v0.66.0..v0.67.0 -- deploy/prometheus/ grafana/ prometheus.yml infra/docker/ docker-compose.yml   # nothing
```
Anything listed by either command means the window is not the one rehearsed: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build; recreate backend + frontend — THE RE-LOGIN MOMENT
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.67.0.jar (+ .original) — if it says 0.66.x, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.67.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.67.0 -t fabt-frontend:latest .
docker images | grep -E 'fabt-(backend|frontend):v0.67.0'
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

### 6.1. Version, schema, assets, alerts, errors
```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.67"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.67.0 — if 0.66.0, the stale-JAR trap (§5.3)
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from §4
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 104 (unchanged)
for p in favicon.svg icon-192.png icon-512.png icon-maskable-512.png apple-touch-icon.png brand-tokens.css manifest.webmanifest; do
  printf '%s ' "$p"; curl -s -o /dev/null -w '%{http_code} %{content_type}\n' "https://findabed.org/$p"; done   # seven times 200; the two icon-*.png were 404 before
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.67.0.log
# Expect 21/21 first attempt (test 18 is new: icons and token file answer 200, the count endpoint carries critical counts, the mark and the strip show). FABT_BASE_URL is required.
```

### 6.3. Behaviour checks (public path, demo tenant, private window)
- Sign-in page: the mark above the name; the browser tab shows the pin, not the purple bolt.
- As an outreach worker: the mark beside the name in the header; the header is on screen without scrolling; a "What's new" strip about plain-word chat. Press its ×, reload: it stays gone. "What's new" in the footer shows it again.
- As a CoC admin: the strip is about Bed Maintenance and its link opens the page.
- Phone width: "FABT" beside the mark; "What's new" is in the ⋮ menu.
- Dark mode: dialogs and cards have visibly stronger shadows than before; nothing unreadable.

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.66.0-lastgood fabt-backend:latest`; re-run the §5.3 compose line. No schema change to undo. |
| Old look, old icons, no strip | Stale service worker or bundle: hard reload or a private window; confirm the bundle hash changed (§6.1). Installed apps pick up new icons only on reinstall. |
| Red banner shows no count or no escalation link for an admin who has escalations | `curl` `/api/v1/notifications/count` with that user's token: `critical` and `criticalEscalations` must be present. Missing fields mean the backend is still 0.66.0 (§6.1); the new frontend then falls back to the loaded list, which is the v0.66.0 behaviour. |
| The strip covers or breaks a page | It sits in normal page flow under the header and can be dismissed; if it truly blocks work, full rollback and file it. |
| Full rollback | Retag both `-lastgood` (`fabt-backend:v0.66.0-lastgood`, `fabt-frontend:v0.66.0-lastgood`), re-run the §5.3 compose line; `git checkout v0.66.0`. Another forced re-login. The 0.66.0 frontend ignores the extra count fields, and a 0.67.0 frontend against a 0.66.0 backend falls back to the loaded list, so mixed versions during rollback are safe. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.67.0; both image ids; bundle hash; HWM 104; 33 rules.
- [ ] Update **#304** with the §6 results (task 8.7); create the follow-up changes `site-content-refresh` and `walkthrough-recapture` (task 8.8).
- [ ] Remove `~/fabt-secrets/*.pre-v0.65.0` and, after 2026-12-27, `~/fabt-backups/fabt-pre-v0.65.0-*.dump` (carried from v0.66.0).
- [ ] Execution record below.
- [ ] Tree-shake image tags at least 24 h after — keep `v0.67.0` and both `v0.66.0-lastgood`; prune older (#209).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Execution record

**2026-12-22 — v0.67.0 — executed from the operator laptop (scripted SSH), 13:19Z–13:22Z; smoke done by 13:27Z.**

| Step | Time (UTC) | Result |
|---|---|---|
| Main CI for the release merge | 12:47–13:15 | `79df844`: CI and Push green; E2E Tests **failed** in `Performance (Gatling)` (24 of 240 availability updates answered 422). Diagnosed as the simulation's own data (see Observed); rerun of the job on the same commit passed. The operator approved tagging on a green rerun |
| Tag and release | 13:19 | Tag `v0.67.0` on `79df844`; release published |
| From-state | 13:19:51 | v0.66.0 / build 0.66.0 / HWM 104 / 33 rules / 0 alerts / 0 exported vars / backup timer active, last backup 10 h old; bundle `index-BoYdkQEW.js`; 0 ERROR lines in 24 h |
| §5.1 last-good | 13:20:12 | `fabt-backend:v0.66.0-lastgood` `28c575bdd487`, `fabt-frontend:v0.66.0-lastgood` `9fbe43041781` |
| §5.2 checkout, window | 13:20:13 | Exact match; no migration, no ops file in the window |
| §5.3 build | 13:20:13–13:21 | One JAR, `0.67.0`; backend `ee47166da6de`, frontend `c0468f097584`. **The SSH session was reset during the frontend build** (see Observed); the build finished on the VM; production was still 0.66.0 and healthy |
| §5.3 recreate | 13:22:01–13:22:21 | Second session, after checking state. Healthy after about 20 s; one forced re-login; nginx config test ok |
| §6.1 | 13:22 | `{"version":"0.67"}`; build 0.67.0; bundle `index-BLdb_pG2.js`; HWM 104; all six new static files and the manifest answer 200 with the right content types; 33 rules; three demo-refresh settings still in the container; 0 alerts; 0 errors |
| §6.2 smoke | 13:27 | 21/21 first attempt, test 18 included (`logs/post-deploy-smoke-v0.67.0.log`) |
| §6.3 | — | Not run by hand on production; test 18 covers the mark, the strip and the count fields as the demo outreach worker |

**Observed.**
- The Gatling failure was not in the released code. Each simulated user draws one shelter and one occupied count and repeats it; the server counts held beds itself and refuses occupied + held above the total; the seed holds 3 beds at one of the shelters, so a user that drew it with 48 or 49 occupied failed all 24 of its requests. About one build in 25. Fixed in PR #314 (occupied capped at 40).
- The SSH connection was reset by the remote side 8 s into the frontend image build. Docker finished the build on its own. Nothing had been recreated, so the run was resumed from the recreate step after reading the VM's state. Cause of the reset not established. A deploy script that survives a dropped session (run under `nohup` or `tmux`, poll for the result) would remove the question.


## Related changes

- OpenSpec `brand-refresh` (design D1–D11); issue **#304**; PRs #306 (header stays on screen), #310 (critical banner counts, closes #307), #312 (brand refresh).
- Follow-ups filed: #308 (visual suite in CI), #309 (type-check the browser tests), #311 (test reset leaves notifications).
- v0.66.0 (`docs/oracle-update-notes-v0.66.0.md`) — steps inherited from it.
