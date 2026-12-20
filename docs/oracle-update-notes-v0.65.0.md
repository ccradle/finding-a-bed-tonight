# Oracle VM update notes — v0.65.0 — Count ages from the last human report; DV beds go through screening; client errors and dead alerts fixed

> Steps inherited from v0.64.0 (the last full backend + frontend rebuild). New in this runbook: a pre-deploy `pg_dump` (two migrations), an env + compose edit (§5.4, shape inherited from v0.59.0), and a rule reload with an unchanged rule count.

**From:** `v0.64.5` LIVE since 2026-12-16 00:10Z (frontend `v0.64.5`, backend `0.64.0`; Flyway HWM 102; 33 Prometheus rules in 10 files; backup timer active). **To:** `v0.65.0` — backend `0.65.0`, frontend rebuilt, Flyway HWM **104**, 33 rules (four files changed in place). **One forced re-login** at the backend recreate.

## What's new in v0.65.0 (one-paragraph summary)

A bed count's age now means when a person last reported it: holds, the reconciliation job and shelter-detail saves no longer make an old count read as fresh, a shelter shows the age of its oldest group, and a never-reported group reads as unknown (V103 adds `bed_availability.count_reported_at`, backfills it, and indexes the carry-forward lookup). `POST /api/v1/reservations` answers 409 for a DV shelter for every role; staff holds and existing holds are unchanged. Requests with the wrong method, an unreadable body or an id of the wrong type answer 405/400 where they used to log an ERROR and answer 500 (#268). Security alert rules that could not fire now can (#270), and the two "job has not run" rules read a last-run time that survives restarts (#271; V104 `scheduled_job_last_run`). The demo tenants re-report their unchanged counts every two hours in the daytime so the public demo does not show every count as days old. The person-centred notification wording merged in #297 goes live with the frontend rebuild.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.6 runs mvn package on the VM and asserts exactly one *-0.65.0.jar BEFORE docker build (v0.60.0 stale-JAR lesson)
  - file: feedback_deploy_old_jars.md
    # why-cited: mvn clean with -f backend/pom.xml; one JAR in target/
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting on every compose command; prometheus named explicitly if §5.6 falls back to a recreate
  - file: feedback_bind_mount_inode_pitfall.md
    # why-cited: prometheus.yml (single-file mount) is NOT changed; four rule files change inside the DIRECTORY mount, so /-/reload; recreate only as fallback (§5.7)
  - file: feedback_counter_born_at_one_increase_zero.md
    # why-cited: this release fixes the rules built on born-at-1 counters (#270); the two last-run gauges are seeded with the start time or the stored run, never 0 (§6.1 asserts > 1700000000)
  - file: feedback_demotier_alert_traffic_floor.md
    # why-cited: the reworked security rules fire on a first event by design (no traffic floor); §7 says how to read one that fires after the deploy
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: .env.prod gets three appended NON-secret lines; the file is never printed; verification is by name count and a rendered-config grep of the three keys only, tenant ids masked
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: from-state ground-truthed on the VM 2026-12-20 (v0.64.5 / backend 0.64.0 / HWM 102 / 33 rules / 10 rule files / three demo tenants / 2,974 bed_availability rows / anchoring enabled)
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
    # why-cited: frontend rebuilt (count-age display; notification wording from #297): verify in incognito; the bundle hash WILL change
  - file: feedback_deploy_rehearsal_lessons.md
    # why-cited: two green rehearsal runs within 72 h of the tag (logs/rehearsal-v0.65.0-run*.log), incl. new Step 8.19
  - file: feedback_verify_doc_facts_against_source.md
    # why-cited: migration, index, table, env, audit action, metric, rule and job names read from V103/V104, application.yml, DemoCountRefreshService, LastRunGauge callers and the rule files on 2026-12-20
  - file: feedback_test_with_nginx_in_dev.md
    # why-cited: local Playwright through nginx could not run on the authoring laptop (port 8081 held by an unrelated local program); the nginx-image E2E job in CI is the browser gate for this release (§4)
  - file: feedback_check_ports_before_assuming.md
    # why-cited: as above; no Vite-only browser run is claimed as evidence
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: prune image tags older than v0.64.0 at least 24 h after; keep the two -lastgood tags from §5.2 and v0.65.0 (#209)
  - file: feedback_legal_scan_in_comments.md
    # why-cited: chat copy, code comments and FOR-* docs scanned for overclaimed compliance wording; they say "designed to"
  - file: project_live_deployment_status.md
    # why-cited: From-state v0.64.5 frontend / backend 0.64.0; compose chain; HWM 102; 33 rules
  - file: project_priorities_2026_12_13.md
    # why-cited: DV hold rule and count-age fix come from the 2026-12-15 live-site findings; #85/#86 wording (item 10) goes live here
  - file: reference_es_json_ai_synthetic_reviewed.md
    # why-cited: the #85/#86 Spanish notification wording shipping here is AI-written; native-speaker review is still open (§8) and is NOT a deploy gate
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # why-cited: THREE new env vars (FABT_DEMO_COUNT_REFRESH_TENANT_IDS/_CRON/_ZONE): the rehearsal overlay requires them, Step 8.2 asserts passthrough, Step 8.19 asserts the startup line; §5.4 adds them to BOTH .env.prod and the prod compose environment block
  - file: feedback_flyway_immutable_after_apply.md
    # why-cited: V103 and V104 are new files; no applied migration is edited. V103 gained its index before its first apply on any shared database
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
- Backend `0.65.0`: `V103__bed_availability_count_reported_at.sql` (column, `idx_bed_avail_group_reported`, backfill of the newest row per group from the newest person-written row, guard), `V104__scheduled_job_last_run.sql`; `CountReport` / `CountAge` (`org.fabt.availability.api`); report-based age in search, shelter list, shelter detail and the stale monitor; `DemoCountRefreshService` (audit action `DEMO_COUNTS_REFRESHED`, `updated_by = 'demo-refresh'`); DV refusal in `ReservationService.createReservation`; `GlobalExceptionHandler` client-error mapping + `fabt.http.client_error.count`; `LastRunGauge` (`fabt.audit.chain_verify.last_run.epoch_seconds`, `fabt.audit.anchor.last_run.epoch_seconds`).
- Frontend: `DataAge` treats a missing age as unknown; the coordinator dashboard no longer falls back to the shelter's last edit; notification wording from #297 (en + es).
- Prometheus: `phase-b-rls`, `phase-c-cache-isolation`, `phase-g-chain-verify`, `phase-g-platform-admin` rule files changed in place; four new test files; `rule-metrics.allowlist`. **Rule count stays 33.**
- Env: `FABT_DEMO_COUNT_REFRESH_TENANT_IDS`, `FABT_DEMO_COUNT_REFRESH_CRON`, `FABT_DEMO_COUNT_REFRESH_ZONE` in `.env.prod` and the prod compose `backend.environment` block (§5.4). None is a secret.
- Rehearsal: Step 8.19; overlay + `rehearsal.env.example`.

**Out of scope**
- `prometheus.yml`, Alertmanager, Grafana, Postgres config, host nginx, Cloudflare, ufw, KEK, backup timer.
- Shelter-facts groups 4–5 ("Counts are still right" button; curfew, longest stay, intake hours and stale warnings in search results) — v0.66.0.
- Batch job history persistence (#299).
- Native-speaker review of the Spanish notification wording — open, not a deploy gate.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.64.5
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.64.0
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 102
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 33
ls deploy/prometheus/*.rules.yml | wc -l                                                       # 10
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "select slug, (select count(*) from shelter s where s.tenant_id=t.id and s.active) from tenant t order by slug"   # dev-coc|13, dev-coc-east|7, dev-coc-west|6 (2026-12-20)
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "select count(*) from bed_availability"   # 2974 on 2026-12-20 — note it
grep -cE '^\s*FABT_DEMO_COUNT_REFRESH' ~/fabt-secrets/.env.prod                                # 0
grep -cE 'FABT_DEMO_COUNT_REFRESH' ~/fabt-secrets/docker-compose.prod.yml                      # 0
curl -s http://localhost:9091/actuator/prometheus | grep -cE '^fabt_audit_(chain_verify|anchor)_last_run_epoch_seconds'   # 0 (absent before)
docker exec fabt-backend env | grep -c '^FABT_OCI_AUDIT_ANCHOR_ENABLED=true$'                  # 1 (so BOTH last-run gauges will exist after)
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
systemctl is-active fabt-db-backup.timer                                                       # active (untouched)
```

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` + `frontend` | Both images rebuilt (JAR 0.65.0 with V103/V104; SPA with the count-age and wording changes); three new backend env vars | ☑ | ☑ (`--force-recreate backend frontend`, §5.6) |
| `prometheus` | Four rule files changed in the rules DIRECTORY mount; `prometheus.yml` unchanged | ☑ (rules) | ☐ reload via `/-/reload` (§5.7); ☑ fallback `--force-recreate prometheus` if the reload is refused |
| `postgres` | — (schema changes are applied by Flyway at backend start) | ☐ | ☐ |
| `grafana` | — (the stale-shelter panel reads the same metric name) | ☐ | ☐ |
| `alertmanager` | — | ☐ | ☐ |
| Host `nginx` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, twice, green** — run 2 (`logs/rehearsal-v0.65.0-run2-20261220T1943Z.log`) and run 3 (`…-run3-20261220T1950Z.log`), both `REHEARSAL PASS` on 0c185fa: 11 rule test files passed, smoke 17 passed + 2 skipped (the demo-site-only tests), Step 8.2 passthrough incl. the three new vars, Step 8.19 (V103/V104 objects, grant, "Demo count refresh is ON for 1 tenant(s)", last-run gauge seeded). Run 1 ended inside Step 8.19 on a harness fault in the new step (a `curl | awk … exit` pipe under `pipefail`, exit 23); fixed in 0c185fa, no product change.
- [x] **Backend suite green** — 1731 tests, 0 failures on the release code (`logs/mvn-test-release-v0.65.0-run2.log`; later commits touch only the rehearsal script, runbook and docs). Frontend build and 577 unit tests green on the shelter-facts commit.
- [ ] **PR merged; CI green on main** incl. `Backend`, `E2E` (nginx image — the browser gate for this release; no local nginx Playwright run was possible on the authoring laptop), `prometheus-rules` (four new test files), rule-metric guard, legal-language scan.
- [ ] **pom is 0.65.0**; **CHANGELOG `[v0.65.0]`** heading carries the ship date.
- [ ] **Re-login notice** (operator waiver, as for v0.60.0–v0.64.0) — the backend recreate is one forced tenant re-login.
- [ ] **Local**: `mvn -B -DskipTests -f backend/pom.xml clean package -q` → exactly one `*-0.65.0.jar`.
- [ ] **Git tag + GitHub release** — notes lead with "Bed-count ages now mean 'last reported by a person'; one forced re-login".
- [ ] **SSH access confirmed** (single scripted session from the laptop).
- [ ] **VM: before-values** — bundle hash; `docker logs fabt-backend --since 24h 2>&1 | grep -c '"level":"ERROR"'`; active alerts (expect 0); rule count 33; the §2 lines.
- [ ] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.1. Pre-deploy database dump (schema changes this release)
```bash
mkdir -p ~/fabt-backups && docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.65.0-$(date -u +%Y%m%d-%H%M%S).dump && ls -la ~/fabt-backups/ | tail -1   # a few MB, not 0 bytes
```

### 5.2. Preserve last-good image tags
```bash
docker tag fabt-backend:latest  fabt-backend:v0.64.0-lastgood
docker tag fabt-frontend:latest fabt-frontend:v0.64.5-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.3. Checkout the tag and verify the window
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.65.0 && git describe --tags --exact-match   # v0.65.0
git diff --name-status v0.64.5..v0.65.0 -- backend/src/main/resources/db/migration/     # A V103__bed_availability_count_reported_at.sql, A V104__scheduled_job_last_run.sql — nothing else
git diff --name-status v0.64.5..v0.65.0 -- deploy/prometheus/ grafana/ prometheus.yml infra/docker/ docker-compose.yml   # M four *.rules.yml, M rule-metrics.allowlist, A four tests/*.test.yml — nothing else
```

### 5.4. Env + compose edit (three non-secret settings) — BEFORE the recreate
The tenant ids come from the database, not from memory. Neither file is printed. The list names the three demo tenants only; a real community is never listed.
```bash
IDS=$(docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "select string_agg(id::text, ',' order by slug) from tenant where slug in ('dev-coc','dev-coc-east','dev-coc-west')")
echo "$IDS" | tr ',' '\n' | grep -cE '^[0-9a-f-]{36}$'                       # 3
cp -p ~/fabt-secrets/.env.prod ~/fabt-secrets/.env.prod.pre-v0.65.0 && cp -p ~/fabt-secrets/docker-compose.prod.yml ~/fabt-secrets/docker-compose.prod.yml.pre-v0.65.0
printf '\n# v0.65.0 demo count refresh (shelter-facts D11) — demo tenants only\nFABT_DEMO_COUNT_REFRESH_TENANT_IDS=%s\nFABT_DEMO_COUNT_REFRESH_CRON="0 0 6-22/2 * * *"\nFABT_DEMO_COUNT_REFRESH_ZONE=America/New_York\n' "$IDS" >> ~/fabt-secrets/.env.prod
grep -cE '^FABT_DEMO_COUNT_REFRESH_(TENANT_IDS|CRON|ZONE)=' ~/fabt-secrets/.env.prod   # 3
grep -nE "^\s*FABT_[A-Z_]*= " ~/fabt-secrets/.env.prod                               # EMPTY (no '= ' lint hit)
```
The cron value is quoted because some ops scripts source `.env.prod` in bash; compose strips the quotes.

Add the three mappings to `services.backend.environment` in `~/fabt-secrets/docker-compose.prod.yml` by script (operator authorized the scripted edit 2026-12-20; the file is not printed). The lines go directly after the existing `FABT_TRUSTED_PROXY_CIDR` line with its indentation, so they cannot land outside the block (v0.59.0 lesson):
```bash
F=~/fabt-secrets/docker-compose.prod.yml
[ "$(grep -cE '^[[:space:]]+FABT_TRUSTED_PROXY_CIDR:' "$F")" = 1 ] || { echo "STOP: anchor line not found exactly once"; false; }
awk '{print} /^[[:space:]]+FABT_TRUSTED_PROXY_CIDR:/ {match($0,/^[[:space:]]+/); i=substr($0,1,RLENGTH);
  print i "FABT_DEMO_COUNT_REFRESH_TENANT_IDS: ${FABT_DEMO_COUNT_REFRESH_TENANT_IDS:-}";
  print i "FABT_DEMO_COUNT_REFRESH_CRON: ${FABT_DEMO_COUNT_REFRESH_CRON:-0 0 9 * * *}";
  print i "FABT_DEMO_COUNT_REFRESH_ZONE: ${FABT_DEMO_COUNT_REFRESH_ZONE:-UTC}"}' "$F" > "$F.new" && cat "$F.new" > "$F" && rm -f "$F.new"
grep -cE '^[[:space:]]+FABT_DEMO_COUNT_REFRESH_(TENANT_IDS|CRON|ZONE):' "$F"   # 3
```
Verify by rendering, printing only the three keys with the ids masked:
```bash
cd ~/finding-a-bed-tonight && docker compose \
    -f docker-compose.yml \
    -f ~/fabt-secrets/docker-compose.prod.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.43-flyway-ooo.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.44-pgaudit.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.52-oci-anchor.yml \
    --env-file ~/fabt-secrets/.env.prod \
    --profile alerting \
    config > /tmp/v0.65.0-config.yml \
  && grep -E 'FABT_DEMO_COUNT_REFRESH_(TENANT_IDS|CRON|ZONE):' /tmp/v0.65.0-config.yml | sed -E 's/[0-9a-f]{8}-[0-9a-f-]{27}/<tenant-id>/g'; rm -f /tmp/v0.65.0-config.yml
# Expect 3 lines: three <tenant-id>, 0 0 6-22/2 * * *, America/New_York. A compose error here means STOP and restore the two .pre-v0.65.0 copies.
```

### 5.5. Validate the rules Prometheus is about to load, with the prod image
```bash
docker run --rm -v "$HOME/finding-a-bed-tonight/deploy/prometheus:/rules:ro" --entrypoint sh prom/prometheus:v2.51.0 \
  -c 'set -e; for f in /rules/*.rules.yml; do promtool check rules "$f"; done; cd /rules/tests; for f in *.test.yml; do promtool test rules "$f"; done'
# Expect 10x "SUCCESS: N rules found" and 11x "SUCCESS". A failure here means STOP.
```

### 5.6. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build; recreate backend + frontend — THE RE-LOGIN MOMENT
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.65.0.jar (+ .original) — if it says 0.64.x, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.65.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.65.0 -t fabt-frontend:latest .
docker images | grep -E 'fabt-(backend|frontend):v0.65.0'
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
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version, success FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 2"   # 104|t and 103|t
docker exec fabt-backend env | grep -c '^FABT_DEMO_COUNT_REFRESH_'                    # 3
docker logs fabt-backend 2>&1 | grep -c 'Demo count refresh is ON for 3 tenant(s)'   # 1
docker exec fabt-frontend nginx -t 2>&1 | tail -1           # syntax is ok
```
If the backend does not come up and the log shows `V103: N reported group(s) left without count_reported_at`, the migration transaction rolled back and the schema is still at 102: go to §7.

### 5.7. Load the changed rule files (directory mount → reload; recreate only as fallback)
```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://localhost:9090/-/reload         # 200
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 33 (unchanged)
curl -s http://localhost:9090/api/v1/rules | jq -r '.data.groups[].rules[] | select(.health!="ok") | .name'   # EMPTY
curl -s http://localhost:9090/api/v1/rules | jq -r '.data.groups[].rules[] | select(.name=="FabtAuditChainVerifierStalled" or .name=="FabtAuditAnchorStalled") | "\(.name) \(.query | test("last_run_epoch_seconds"))"'   # both true
# FALLBACK only if the reload is refused (same 5-file chain + --profile alerting):
#   docker compose ... up -d --no-deps --force-recreate prometheus && until curl -fsS http://localhost:9090/-/ready >/dev/null 2>&1; do sleep 2; done
```

---

## 6. Post-Deploy Gates

### 6.1. Version, schema, backfill, gauges, alerts, errors
```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.65"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.65.0 — if 0.64.0, the stale-JAR trap (§5.6)
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from §4
P='docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc'
$P "select count(*) from pg_indexes where indexname='idx_bed_avail_group_reported'"      # 1
$P "select count(*) from bed_availability"                                                # the §2 number (V103 adds no rows), plus any holds since
# Backfill: newest row per group — with a report time | unknown. Record both; unknown groups are those no person ever reported.
$P "with latest as (select distinct on (shelter_id, population_type) count_reported_at from bed_availability order by shelter_id, population_type, snapshot_ts desc) select count(*) filter (where count_reported_at is not null), count(*) filter (where count_reported_at is null) from latest"
curl -s http://localhost:9091/actuator/prometheus | grep -E '^fabt_audit_(chain_verify|anchor)_last_run_epoch_seconds' | awk '{printf "%s %d\n", $1, $2}'   # two lines, each value > 1700000000 (seeded with the start time; never 0)
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.65.0.log
# Expect 19/19 first attempt.
```

### 6.3. Behaviour checks (public path, demo tenant)
```bash
# Client errors: wrong method is 405, not 500 (#268)
curl -s -o /dev/null -w '%{http_code}\n' https://findabed.org/api/v1/auth/login                 # 405
curl -s http://localhost:9091/actuator/prometheus | grep '^fabt_http_client_error_count_total' | head -3   # a status="405" series
```
- DV hold rule: as a demo user WITH DV access, `POST /api/v1/reservations` for a DV shelter from that user's own search answers 409; the same request as a user WITHOUT DV access answers 404. Tokens are not echoed.
- Count age: in a browser (incognito), search and the coordinator view show ages from the last report; a never-reported group reads as unknown, never `NaN`.
- Notification wording: the banner reads "time-sensitive notifications need your attention" (en) when a critical notification exists.

### 6.4. Demo count refresh — first tick, then first-hour watch
The job runs at even hours 06:00–22:00 America/New_York. After the first tick following the deploy:
```bash
P='docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc'
$P "select count(*) from audit_events where action='DEMO_COUNTS_REFRESHED' and timestamp > now() - interval '130 minutes'"   # 3 (one per demo tenant)
$P "with latest as (select distinct on (b.shelter_id, b.population_type) b.count_reported_at from bed_availability b join shelter s on s.id=b.shelter_id where s.active order by b.shelter_id, b.population_type, b.snapshot_ts desc) select count(*) filter (where count_reported_at > now() - interval '130 minutes'), count(*) from latest"   # the two numbers are equal
curl -s http://localhost:9091/actuator/prometheus | grep '^fabt_shelter_stale_count'   # 0.0 one monitor interval after the tick
docker logs fabt-backend --since 1h 2>&1 | grep -c '"level":"ERROR"'   # 0
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq -r '.[].labels.alertname'   # none expected
```
If the deploy lands after 22:00 Eastern, the first tick is 06:00 the next morning. Until the first tick the demo shows the backfilled ages (stale or unknown) and `fabt_shelter_stale_count` is a total across the three tenants, well above 0 — expected, not a fault.

---

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start, `V103: N reported group(s) left without count_reported_at` in the log | The migration transaction rolled back; the schema is still at 102. `docker tag fabt-backend:v0.64.0-lastgood fabt-backend:latest`; re-run the §5.6 compose line; keep the log line for diagnosis. |
| Backend won't start, other cause | `docker logs fabt-backend`; retag `v0.64.0-lastgood`, re-run the §5.6 compose line. If V103/V104 already applied, leave them: 0.64.0 does not read the new nullable column, index or table. Confirm in the 0.64.0 startup log that Flyway validation passed with the schema ahead of the JAR; if it refuses to start for that reason, STOP and restore from the §5.1 dump. |
| Compose error after the §5.4 edit | Restore `~/fabt-secrets/docker-compose.prod.yml.pre-v0.65.0` (and `.env.prod.pre-v0.65.0` if the env lint fails); re-render. |
| Demo refresh did not run at the tick | `docker exec fabt-backend env \| grep -c '^FABT_DEMO_COUNT_REFRESH_'` → 3 and the startup line (§5.6). If the list is wrong, fix `.env.prod` and `--force-recreate backend` (another re-login). The job never touches a tenant that is not listed. |
| An alert from a reworked rule fires | It now can. Read the alert's runbook link: a first-event alert on a security counter is a real event, not a deploy artefact. |
| Frontend shows old wording or ages | Stale SW/bundle: hard reload / incognito; confirm the bundle hash changed (§6.1). |
| Full rollback | Retag both `-lastgood` (`fabt-backend:v0.64.0-lastgood`, `fabt-frontend:v0.64.5-lastgood`), §5.6 compose line; `git checkout v0.64.5`; `POST /-/reload`. Leave V103/V104 in place (see the Flyway note above). Rows written by 0.64.0 after a rollback carry no report time, so after the next roll-forward those groups read as unknown until someone reports. Data restore, only if rows are damaged: `~/fabt-backups/fabt-pre-v0.65.0-*.dump`. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.65.0; both image ids; bundle hash; HWM **104**; 33 rules; three new env vars.
- [ ] CHANGELOG `[v0.65.0]` ship date (if not already on the merged branch).
- [ ] Close **#268**, **#270**, **#271** with the §6 results; groups 4–5 of shelter-facts → v0.66.0.
- [ ] Remove `~/fabt-secrets/*.pre-v0.65.0` after 24 h; remove `~/fabt-backups/fabt-pre-v0.65.0-*.dump` after 7 days.
- [ ] Execution record below.
- [ ] Tree-shake image tags at least 24 h after — keep `v0.65.0`, `fabt-backend:v0.64.0-lastgood`, `fabt-frontend:v0.64.5-lastgood`; prune older (#209).
- [ ] OpenSpec: archive the DV hold rule change with spec sync; `shelter-facts-in-answers` stays open for groups 4–6.
- [ ] Native-speaker review of the Spanish notification wording (#85/#86) — still open.
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.
- [ ] After 04:00 UTC the next day: `select job_name, completed_at from scheduled_job_last_run` shows `auditChainVerifier`; `auditChainAnchor` appears after its next scheduled run.

---

## Execution record

**2026-12-20 — v0.65.0 — executed from the operator laptop (scripted SSH), 20:56Z–21:00Z; smoke and live checks done by 21:10Z.**

| Step | Time (UTC) | Result |
|---|---|---|
| Merge and tag | 20:38–20:56 | PR #300 merged as `6cf5c24`; main CI, E2E and Push green; tag `v0.65.0`, release published |
| From-state | 20:56:51 | v0.64.5 / build 0.64.0 / HWM 102 / 33 rules / 2,974 `bed_availability` rows / 0 alerts; bundle `index-DNt-JZ9_.js`; 134 ERROR lines in 24 h (the method-not-allowed noise this release removes) |
| §5.1 dump | 20:56:52 | `fabt-pre-v0.65.0-20261220-205652.dump`, 3,650,309 bytes, 42 table-data entries |
| §5.2 last-good | 20:56 | `fabt-backend:v0.64.0-lastgood` `f7c96c1e71d5`, `fabt-frontend:v0.64.5-lastgood` `4b1758225351` |
| §5.3 checkout, window | 20:56 | exact match; V103 + V104 added; four rule files and the allowlist modified, four test files added |
| §5.4 env + compose | 20:57 | three ids from the database (three tenants exist, all demo); 3 env lines, 0 lint hits; scripted compose insert, 3 lines; render exit 0 with the three keys as expected |
| §5.5 promtool | 20:57 | 21 SUCCESS (10 rule files + 11 test files) |
| §5.6 build | 20:58:13–20:59:22 | one JAR, `0.65.0`; backend `ea8ba961153c`, frontend `58b3439bc830` |
| §5.6 recreate | 20:59:22–20:59:42 | healthy after about 21 s; one forced re-login; Flyway 103 and 104 applied; 3 settings in the container; "Demo count refresh is ON for 3 tenant(s)" |
| §5.7 rules | 21:00 | reload 200; 33 rules, none unhealthy; both stalled-job rules read the last-run gauges |
| §6.1 | 21:00 | `{"version":"0.65"}`; build 0.65.0; bundle `index-Co2QiL_3.js`; index present; 2,974 rows; backfill 33 groups reported, 0 unknown; both last-run gauges seeded; 0 alerts; 0 errors |
| §6.2 smoke | 21:05 | 19/19 first attempt (`logs/post-deploy-smoke-v0.65.0.log`) |
| §6.3 | 21:00–21:10 | `GET /api/v1/auth/login` 405, counted under `status="405"`, no ERROR logged; hold on a DV shelter: 409 with DV access, 404 without; held-reservation count unchanged |

**Observed.** `fabt_shelter_stale_count` read 21 after the deploy, as §6.4 expects before the first refresh tick (first tick 23:00Z). The §5.1 listing command `ls | tail -1` shows the alphabetically last file, not the new dump; the dump was verified by name.

## Related changes

- OpenSpec `shelter-facts-in-answers` (design D1, D2, D11; tasks 3.1–3.9); the DV hold server rule; issues **#268**, **#270**, **#271**; PR #297 (#85/#86 wording); follow-up **#299**.
- v0.64.0 (`docs/oracle-update-notes-v0.64.0.md`) — the last full rebuild; steps inherited from it.
- v0.59.0 (`docs/oracle-update-notes-v0.59.0.md`) — the last release that added env vars to `.env.prod` and the prod compose file.
