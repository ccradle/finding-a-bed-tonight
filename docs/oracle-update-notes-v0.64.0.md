# Oracle VM update notes — v0.64.0 — Chat command interface, stage 1: bilingual structured chat without an LLM (#257)

> Steps inherited from v0.63.0 (the last full backend + frontend rebuild) with the Prometheus step inherited from v0.62.0 (the last release that added a rule file). No migration, no new env var, no compose change. The Prometheus step differs from v0.62.0: `prometheus.yml` is untouched and the rules directory is a directory bind mount, so a lifecycle reload is enough — `--web.enable-lifecycle` and the directory mount were verified on the running container on 2026-12-15 (§5.6).

**From:** `v0.63.1` LIVE since 2026-12-14 23:43Z (backend `0.63.1`; Flyway HWM 102; 29 Prometheus rules; backup timer active). **To:** `v0.64.0` — backend `0.64.0` (new module `org.fabt.chat`), frontend rebuilt (chat sheet lazy chunk), `deploy/prometheus/chat.rules.yml` (+4 rules → 33), Grafana dashboard `fabt-chat-coverage`. **Release class:** full (backend + frontend + Prometheus rules; no migration). **Re-login:** one forced tenant re-login (backend recreate).

## What's new in v0.64.0 (one-paragraph summary)

Every signed-in user gets a chat panel (speech-bubble button beside the bell) that drives the existing REST endpoints through plain English or Spanish sentences or, more often, buttons: find / hold / release beds and list holds and referral requests (outreach), record arrivals and set counts (coordinator), unmet demand (CoC admin). No LLM and no new third-party code: 52 templates compile to regexes, slots resolve through lexicons derived from the i18n catalogues, numbers and periods from a built-in table. Anything that changes state shows a recap card and waits for Confirm; two misses open the regular form with the parsed slots in the URL. Voice is one browser `SpeechRecognition` utterance into the same parser, disabled near DV content. Each turn reports `{intent, outcome}` (never text) to `POST /api/v1/metrics/chat-turn`; `fabt_chat_turns_total{intent,outcome}` (33 series, born at 0) feeds `FabtChatMissRateHigh` (warning, > 30 % misses of ≥ 50 turns over 24 h) and the CoC admin "Chat coverage" card (`GET /api/v1/metrics/chat-summary`).

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.4 runs mvn package on the VM and asserts exactly one *-0.64.0.jar BEFORE docker build (v0.60.0 stale-JAR lesson)
  - file: feedback_deploy_old_jars.md
    # why-cited: mvn clean with -f backend/pom.xml; one JAR in target/
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting on every compose command; prometheus named explicitly if §5.6 falls back to a recreate
  - file: feedback_bind_mount_inode_pitfall.md
    # why-cited: prometheus.yml (single-file mount) is NOT changed this release; the new rule file lands in the DIRECTORY mount ./deploy/prometheus → /etc/prometheus/rules, so git checkout makes it visible and /-/reload picks it up (§5.6). Falls back to --force-recreate prometheus.
  - file: feedback_counter_born_at_one_increase_zero.md
    # why-cited: ChatMetrics registers all 33 fabt_chat_turns_total series at 0 in the constructor; §6.1 asserts 33 series at 0 after start; CI guard #245 covers the rule file
  - file: feedback_demotier_alert_traffic_floor.md
    # why-cited: FabtChatMissRateHigh has a ≥ 50-turns-per-24 h floor so sparse demo traffic cannot fire it; promtool test "low volume" pins this
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: no .env.prod edit; the from-state grep counts names only
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: container/compose names, ports, psql role ground-truthed on the VM 2026-12-14 (v0.63.1); re-check in §2; the Grafana port, Prometheus lifecycle flag and rules directory mount were verified on the VM 2026-12-15
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL
  - file: feedback_smoke_config_on_prod.md
    # why-cited: smoke pacing + 429 guard (nginx limits ENFORCED since v0.59.1); smoke is now 19 tests (new #16 chat)
  - file: feedback_stale_jwt_auth_cache.md
    # why-cited: rm -rf deploy/.auth before the smoke (rotating refresh tokens)
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: frontend rebuilt — verify the chat trigger in incognito; the bundle hash WILL change and the ChatSheet-*.js chunk is new
  - file: feedback_deploy_rehearsal_lessons.md
    # why-cited: two green rehearsal runs within 72 h of the tag (logs/rehearsal-v0.64.0-run*.log)
  - file: feedback_verify_doc_facts_against_source.md
    # why-cited: endpoint paths from ChatMetricsController; testids from ChatSheet/ChatTrigger; rule and metric names from chat.rules.yml / ChatMetrics; DemoGuard entry from DemoGuardFilter
  - file: feedback_test_with_nginx_in_dev.md
    # why-cited: local Playwright ran via dev-start.sh --nginx (:8081); the first run found the empty-county-lexicon crash that Vite mode would also have shown, but the lazy chunk path is nginx-only
  - file: feedback_check_ports_before_assuming.md
    # why-cited: all chat Playwright evidence is from BASE_URL :8081 (nginx project)
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: prune v0.62.0-lastgood ≥ 24 h after; keep v0.63.x + v0.64.0 (#209)
  - file: feedback_legal_scan_in_comments.md
    # why-cited: chat copy, code comments and FOR-* docs scanned for overclaimed compliance wording; they say "designed to"
  - file: project_live_deployment_status.md
    # why-cited: From-state v0.63.1 / backend 0.63.1; compose chain; HWM 102; 29 rules
  - file: project_priorities_2026_12_13.md
    # why-cited: warroom item 9 (founder override 2026-12-14) ships here
  - file: reference_es_json_ai_synthetic_reviewed.md
    # why-cited: the Spanish templates and replies are AI-drafted; native review is task 8.3 and is NOT a deploy gate (the chat is additive; the forms are unchanged)
  - file: feedback_rehearsal_must_test_new_env_vars.md
    not-applicable: no new env vars; the rehearsal's pom-version assertion still applies (0.64.0)
  - file: feedback_flyway_immutable_after_apply.md
    not-applicable: no migration this release (HWM stays 102); §5.3 asserts the window is empty
  - file: feedback_pgaudit_include_dir_existing_volume.md
    not-applicable: postgres container untouched
  - file: feedback_alertmanager_template_funcs.md
    not-applicable: alertmanager untouched; the new alert uses the existing severity=warning route (email only)
  - file: project_edge_identity_vm_facts.md
    not-applicable: host nginx / Cloudflare / ufw unchanged
  - file: feedback_platform_login_via_ssh_tunnel.md
    not-applicable: no platform-operator surface in this release
  - file: feedback_windows_make_rehearsal.md
    not-applicable: rehearsal invoked via bash scripts/deploy-rehearsal.sh directly
```

---

## 2. Scope & Non-Scope

**In scope**
- Backend `v0.64.0`: module `org.fabt.chat` — `ChatMetrics` (`fabt.chat.turns` counter, 11 intents × 3 outcomes registered at 0) and `ChatMetricsController` (`POST /api/v1/metrics/chat-turn`, any authenticated role, 204; `GET /api/v1/metrics/chat-summary`, `COC_ADMIN`). `DemoGuardFilter` allowlists the POST. No migration.
- Frontend `v0.64.0`: `frontend/src/chat/` (parser, lexicons, reducer, actions, telemetry, voice, UI) behind `VITE_CHAT_ENABLED` (default on; `.env.example`); header `ChatTrigger` beside the bell; search page reads deep-link params; `RateLimitedNotice` + `api.ts` `Retry-After` surfacing; admin `ChatCoverageCard` under Analytics; 122 new `chat.*`/`ratelimit.*` i18n keys (en + es); motion/safe-area tokens in `global.css`.
- Prometheus: `deploy/prometheus/chat.rules.yml` (3 recording rules + `FabtChatMissRateHigh`) and `deploy/prometheus/tests/chat.test.yml`. Grafana: `grafana/dashboards/fabt-chat-coverage.json` (file-provisioned, auto-loaded).
- CI only (no prod effect): `frontend/scripts/check-chat-chunk-size.sh` (40 KB gzipped budget); Playwright `chat-command`, `chat-voice`, `chat-call-budget`, `chat-visual` (opt-in) specs; post-deploy smoke test #16.
- Docs: FOR-COORDINATORS, FOR-COC-ADMINS, FOR-DEVELOPERS; runbook `docs/operations/runbooks/chat-coverage.md`.

**Out of scope**
- `.env.prod`, prod compose files, `prometheus.yml`, Alertmanager, Postgres, host nginx, Cloudflare, ufw, KEK, backup timer.
- Stage 2 classifier (ONNX; tasks 10.x) — separate release, flag off.
- Native-speaker Spanish review (task 8.3) — post-deploy, tracked on #257.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.63.1
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.63.1
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' | grep -E '^fabt-(backend|frontend):latest '
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 102
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 29
curl -s http://localhost:9091/actuator/prometheus | grep -c '^fabt_chat_turns_total'           # 0 (metric absent before)
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://findabed.org/api/v1/metrics/chat-turn  # BEFORE: 401 or 404 (route absent) — note it
docker inspect finding-a-bed-tonight-prometheus-1 --format '{{join .Args " "}}' | grep -o 'web.enable-lifecycle'   # web.enable-lifecycle (verified on the VM 2026-12-15 → §5.6 reload path)
docker ps --format '{{.Names}}' | grep -iE 'grafana|prometheus'                               # finding-a-bed-tonight-prometheus-1 (9090), finding-a-bed-tonight-grafana-1 (3000); verified 2026-12-15
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
systemctl is-active fabt-db-backup.timer                                                       # active (untouched)
```

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` + `frontend` | Both images rebuilt (JAR with `org.fabt.chat`; SPA with the chat chunk) | ☑ | ☑ (`--force-recreate backend frontend`, §5.5) |
| `prometheus` | New file in the rules DIRECTORY mount; `prometheus.yml` unchanged | ☑ (rules) | ☐ reload via `/-/reload` (§5.6); ☑ fallback `--force-recreate prometheus` if the lifecycle flag is absent or the rule count stays 29 |
| `grafana` | New dashboard JSON in the provisioned directory (file provider, default scan interval) | ☑ (dashboard) | ☐ (auto-load; §6.3 verifies, restart only if absent after 60 s) |
| `alertmanager` | — (`severity=warning` route already exists) | ☐ | ☐ |
| `postgres` | — | ☐ | ☐ |
| Host `nginx` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, twice, green** — run 3 (`logs/rehearsal-v0.64.0-run3-20261215T1337Z.log`) and run 4 (`…-run4-20261215T1345Z.log`), both `REHEARSAL PASS` on f4a0ebb: 10 rule files valid, version endpoint 0.64, `ChatSheet-*.js` 18.56 kB gzipped, smoke 17 passed + 2 skipped (the demo-site-only tests). Run 1 failed on smoke #16: the test captured the page's unfiltered first search, not the filtered one (fixed in f4a0ebb; the app's responses matched). Run 2 passed the smoke, then stopped at Step 8.17 because `age` was not on the operator shell's PATH. **Re-run if the tag slips past 2026-12-18 13:37Z.**
- [x] **Local test matrix** — vitest chat 173; full Playwright via nginx 392 passed, 1 failed (`logs/playwright-v0.64.0-nginx-run1.log`; recap-card test, fixed in 9a56adf); chat, voice, call-budget, mobile-header and deep-link rerun 39/39 (`logs/playwright-chat-nginx-run7.log`); chat-visual 4/4 twice. The full browser suite on the fixed code ran in CI on 9a56adf: 376 + 77 passed; Karate 102/102.
- [ ] **PR merged; CI green on main** incl. `Backend`, `E2E` (nginx image), `prometheus-rules` (`chat.test.yml`), rule-metric guard, chat chunk-size check, legal-language scan.
- [ ] **pom is 0.64.0**; **CHANGELOG `[v0.64.0]`** heading carries the ship date.
- [ ] **Re-login notice** (operator waiver, as for v0.60.0–v0.63.0) — the backend recreate is one forced tenant re-login. Tell the community channel the time.
- [ ] **Local**: `mvn -B -DskipTests -f backend/pom.xml clean package -q` → exactly one `*-0.64.0.jar`.
- [ ] **Git tag + GitHub release** — notes lead with "Chat: find, hold and update beds in plain English or Spanish, no AI service; one forced re-login".
- [ ] **SSH access confirmed** (single scripted session from the laptop).
- [ ] **VM: no env/compose edit** — `grep -nE "^\s*FABT_[A-Z_]*= " ~/fabt-secrets/.env.prod` → EMPTY.
- [ ] **VM: no pg_dump needed** (no schema change); the nightly off-VM backup from 03:20Z covers rollback of data anyway.
- [ ] **VM: before-values** — bundle hash; `docker logs fabt-backend --since 24h 2>&1 | grep -c '"level":"ERROR"'`; active alerts (expect 0); rule count 29; the §2 ground-truth lines (lifecycle flag, Grafana port).
- [ ] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:latest  fabt-backend:v0.63.1-lastgood
docker tag fabt-frontend:latest fabt-frontend:v0.63.1-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.64.0 && git describe --tags --exact-match   # v0.64.0
```

### 5.3. Verify the window
```bash
git diff --stat v0.63.1..v0.64.0 -- backend/src/main/resources/db/migration/ | tail -1        # expect EMPTY (no migration)
git diff --name-status v0.63.1..v0.64.0 -- deploy/prometheus/ grafana/ prometheus.yml infra/docker/ docker-compose.yml   # expect: A deploy/prometheus/chat.rules.yml, A deploy/prometheus/tests/chat.test.yml, A grafana/dashboards/fabt-chat-coverage.json — nothing else
```

### 5.4. Validate the rules Prometheus is about to load, with the prod image (v0.62.0 §5.3 shape)
```bash
docker run --rm -v "$HOME/finding-a-bed-tonight/deploy/prometheus:/rules:ro" --entrypoint sh prom/prometheus:v2.51.0 \
  -c 'set -e; for f in /rules/*.rules.yml; do promtool check rules "$f"; done; for f in /rules/tests/*.test.yml; do promtool test rules "$f"; done'
# Expect 10x "SUCCESS: N rules found" (chat.rules.yml: 4) and 7x "SUCCESS". A failure here means STOP.
```

### 5.5. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build; recreate backend + frontend — THE RE-LOGIN MOMENT
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.64.0.jar (+ .original) — if it says 0.63.1, STOP: the build above did not run
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.64.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.64.0 -t fabt-frontend:latest .
docker images | grep -E 'fabt-(backend|frontend):v0.64.0'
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
until curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"'; do echo "waiting..."; sleep 3; done; echo "backend is UP"
docker logs fabt-backend 2>&1 | grep -cE 'Migrating schema' # 0 — nothing to apply (HWM stays 102)
docker exec fabt-frontend nginx -t 2>&1 | tail -1           # syntax is ok
```

### 5.6. Load the new rule file (directory mount → reload; recreate only as fallback)
```bash
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 29 before
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://localhost:9090/-/reload         # 200 (needs --web.enable-lifecycle — ground-truthed in §2)
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 33 after
curl -s http://localhost:9090/api/v1/rules | jq -r '.data.groups[].rules[] | select(.name=="FabtChatMissRateHigh") | .health'   # ok
# FALLBACK only if the reload is refused or the count stays 29 (same 5-file chain + --profile alerting):
#   docker compose ... up -d --no-deps --force-recreate prometheus && until curl -fsS http://localhost:9090/-/ready >/dev/null 2>&1; do sleep 2; done
```

---

## 6. Post-Deploy Gates

### 6.1. Version, bundle, chunk, metric, alerts, errors
```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.64"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.64.0 — if 0.63.1, the stale-JAR trap (§5.5)
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from §4
docker exec fabt-frontend sh -c 'ls /usr/share/nginx/html/assets/ | grep -c "^ChatSheet-"'   # 1 — the lazy chunk shipped (path per Dockerfile.frontend; ground-truth)
curl -s http://localhost:9091/actuator/prometheus | grep -c '^fabt_chat_turns_total'   # 33 series, every value 0.0
curl -s http://localhost:9091/actuator/prometheus | grep '^fabt_chat_turns_total' | grep -vc ' 0.0$'   # 0
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP) — now 19 tests incl. #16 chat
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.64.0.log
# Expect 19/19 first attempt. #16 proves: chat chunk loads via nginx + Cloudflare, sheet is role=dialog, "beds for a single adult" returns the same totalCount and first shelter as the form's SINGLE_ADULT search.
```

### 6.3. Telemetry path end-to-end (public path, demo tenant) + dashboard
```bash
# The smoke's chat turn posted one report. The counter must have moved and DemoGuard must NOT have blocked it:
curl -s http://localhost:9091/actuator/prometheus | grep '^fabt_chat_turns_total{intent="search_beds",outcome="matched"'   # 1.0 (or more)
docker logs fabt-frontend --since 15m 2>&1 | grep 'POST /api/v1/metrics/chat-turn' | awk '{print $9}' | sort | uniq -c   # only 204
# Admin summary: COC_ADMIN of a demo tenant (login with the seed admin; token not echoed)
T=$(curl -s -X POST https://findabed.org/api/v1/auth/login -H 'Content-Type: application/json' \
     -d '{"tenantSlug":"<demo-tenant-slug>","email":"<demo coc admin email>","password":"<seed pw>"}' | jq -r .accessToken)
curl -s -H "Authorization: Bearer $T" https://findabed.org/api/v1/metrics/chat-summary | jq '[.turns[] | select(.count>0)]'   # the search_beds/matched row
# Outreach token → 403 on the same GET; unauthenticated POST chat-turn → 401
# Grafana (port 3000 on the VM; credentials not echoed):
curl -s -u "$GRAFANA_USER:$GRAFANA_PASS" http://localhost:3000/api/dashboards/uid/fabt-chat-coverage | jq -r .dashboard.title   # "FABT Chat Coverage"
```
In a browser (incognito, as the demo outreach worker): the speech-bubble trigger is beside the bell; the sheet opens as a bottom sheet on a phone-width window and as a right panel on desktop; chips are present; "beds for a single adult" renders cards; Escape closes and focus returns to the trigger. As the demo COC_ADMIN: Analytics tab shows the **Chat coverage** card with the turns from the smoke.

### 6.4. First-hour watch
```bash
docker logs fabt-backend --since 1h 2>&1 | grep -c '"level":"ERROR"'   # 0
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq -r '.[].labels.alertname'   # none (FabtChatMissRateHigh cannot fire under 50 turns/24 h)
```

---

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.63.1-lastgood fabt-backend:latest`; re-run the §5.5 compose line. No schema change to unwind. |
| Frontend blank or chat trigger missing | Stale SW/bundle: hard reload / incognito; confirm the bundle hash changed and the `ChatSheet-*.js` chunk exists (§6.1). If the chunk 404s through Cloudflare, purge the cache for `/assets/*`. |
| Chat sheet opens then closes itself | The chat error boundary caught a render error (console `[FABT] chat sheet failed`); the host page is intact. Capture the console error; the chat can be hidden by rebuilding with `VITE_CHAT_ENABLED=false` without touching the backend. |
| `POST /api/v1/metrics/chat-turn` returns 403 on prod | DemoGuard allowlist missing — the shipped `DemoGuardFilter` has the entry (test `post_chat_turn_metric_allowed`); a 403 means the backend image is stale (§5.5 JAR assertion). |
| Rule count stays 29 after reload | Lifecycle flag absent → `--force-recreate prometheus` (§5.6 fallback). Rules are additive; nothing else changes. |
| Full rollback | Retag both `-lastgood`, §5.5 compose line; `git checkout v0.63.1`; reload or recreate Prometheus (rule file gone → 29). |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.64.0; both image ids; bundle hash; HWM **102** (unchanged); **33** rules.
- [ ] CHANGELOG `[v0.64.0]` ship date (if not already on the merged branch).
- [ ] Comment on **#257** with §6.1–6.3 results; keep open for stage 2 / native Spanish review (task 8.3), or close and track those on #71 / a new issue.
- [ ] Execution record below.
- [ ] Tree-shake image tags ≥ 24 h after — keep `v0.64.0`, `v0.63.1-lastgood`; prune `v0.62.0-lastgood` (#209).
- [ ] Archive `openspec/changes/chat-command-interface` with spec sync (group 10 stays as follow-up tasks on #257).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.
- [ ] Watch `FabtChatMissRateHigh` for the first week; a high ratio is widened in the catalogue, never by raising the threshold (`docs/operations/runbooks/chat-coverage.md`).

---

## Execution record

**2026-12-15 — v0.64.0 — executed from the operator laptop (scripted SSH), 14:48Z–14:50Z; smoke and live checks done by 14:54Z.**

| Step | Time (UTC) | Result |
|---|---|---|
| Merge and tag | 14:28–14:47 | PR #281 merged as `abdb94e`; main CI green incl. Docker Build and Gatling; tag `v0.64.0` |
| §5.1 preserve last-good | 14:48:14 | `fabt-backend` `26f766c51c8a` and `fabt-frontend` `b08a8b152b8b` tagged `v0.63.1-lastgood` |
| §5.2–5.3 checkout, window | 14:48 | exact match; no migration; three added files, as expected |
| §5.4 promtool | 14:48 | 10 rule files, 7 test files, 0 failures |
| §5.5 build | 14:48:39–14:49:48 | one JAR, `0.64.0`; backend `f7c96c1e71d5`, frontend `13dcf9c2ce78` |
| §5.5 recreate | 14:49:59 | healthy after about 21 s; one forced re-login; HWM 102 |
| §5.6 rules | 14:50 | reload 200; 29 → 33 rules; `FabtChatMissRateHigh` ok, inactive |
| §6.1 | 14:50 | `{"version":"0.64"}`; build 0.64.0; bundle `index-CKcRp35k.js`; 33 chat series, all 0; 0 alerts; 0 errors |
| §6.2 smoke | 14:53 | 19/19 first attempt (`logs/post-deploy-smoke-v0.64.0.log`) |
| §6.3 telemetry | 14:54 | `search_beds/matched` counted; POST 204 (401 signed out); summary 200 for COC_ADMIN, 403 for outreach; Grafana dashboard loaded |
| §6.3 browser | 14:54 | 375 px as outreach worker: search returned cards, Escape closed the sheet and returned focus, no page errors. The Chat coverage card was checked through its API, not viewed in the Analytics tab. |

**Observed.** The chat shows a Hold button on a shelter with no beds open.

## Related changes

- Warroom priorities 2026-12-13, item 9 (founder override 2026-12-14); issue **#257**; OpenSpec `chat-command-interface` (design D1–D13).
- v0.63.0 (`docs/oracle-update-notes-v0.63.0.md`) — the last full rebuild; steps inherited from it.
- v0.62.0 (`docs/oracle-update-notes-v0.62.0.md`) — the last release that added a rule file; its §5.3 promtool gate is reused.
