# Deploy Runbook — v0.60.0 (per-account login throttle, refresh-token rotation, backend logout, bucket4j backstop on)

**Release class:** Full — backend JAR rebuild (two Flyway migrations V100/V101, `LoginThrottleService`, `RefreshTokenService`, `/auth/logout`) **and** frontend image rebuild (SPA sign-out now calls `/auth/logout`) **and** Prometheus recreate (new rule file `auth-throttle.rules.yml`). Two NEW env vars in `.env.prod` + the prod compose `environment:` block.

**From:** `v0.59.1` LIVE since 2026-12-12 20:12Z (backend image `f833ab964cc9`, frontend `c214e5e39d4e`, bundle `/assets/index-DXN1LVjb.js`; HWM V99; 23 Prometheus rules (7 files; #234 renamed a metric, added none); KEK generation 2). _Confirm on the VM before starting (§2)._
**To:** `v0.60.0` — OpenSpec `auth-brute-force-and-refresh-rotation`, trackers **#247** (throttle) **#248** (rotation) **#249** (backstop). CHANGELOG `[v0.60.0]`.

> **What this deploy is and is not.** It adds the per-account throttle and refresh-token rotation (both always on) and turns the bucket4j volumetric backstop on by env. It does **not** change the edge (nginx zones, Cloudflare, ufw: all live since v0.59.1), does not rotate any key, and signs nobody out *by design* (pre-deploy refresh tokens are enrolled on first use); the backend recreate itself is still the usual one forced re-login.

> **Steps inherited from v0.59.0** (`docs/oracle-update-notes-v0.59.0.md`, the last full-class deploy) without its §5.0 host-nginx block. Adjusted for: two migrations (HWM 99 → 101), two new env vars, a Prometheus recreate (as v0.59.1), and new §6 probes (cooldown, rotation, backstop).

---

## What's new in v0.60.0 (one-paragraph summary)

Tenant password login had no per-account protection and the bucket4j backstop was disabled on prod by the `lite` profile; refresh tokens never rotated and could not be revoked on sign-out (#247–#249, warroom 2026-12-12 item 1). From v0.60.0 the fifth consecutive wrong password starts a cooldown of `min(5 s · 2^(n−5), 15 min)`, 100 failures disable the password path for 24 h, and every refusal path returns the same `401 {"message":"Invalid credentials"}` after exactly one hash comparison. Refresh tokens belong to families keyed by signature hash: each refresh consumes the token and issues a successor; a replay within 10 s returns the same successor, a later replay revokes the family. `POST /auth/logout` (204) revokes the family; the SPA calls it on sign-out. bucket4j runs 20 failures/min + 100/h per true client address (consumed only on 4xx/5xx) once `FABT_BUCKET4J_ENABLED=true` reaches the container. Five audit types, four counters and two alerts (`FabtLoginCooldownSpike`, `FabtRefreshTokenReuse`) ship with it; the reuse alert **fires by design** during the §6.7 probe.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate; three no-op traps
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting; this release ALSO edits ~/fabt-secrets/docker-compose.prod.yml (two new env mappings) — dry-render is mandatory
  - file: feedback_deploy_old_jars.md
    # why-cited: mvn clean with -f backend/pom.xml (VM checkout has no root pom)
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # why-cited: two NEW env vars; rehearsal Step 8.2 derives the required set from the overlay; §6.1 asserts both inside the container + the startup line
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: .env.prod edited with vim, checked by name/count only; the compose render is deleted after the grep
  - file: feedback_flyway_immutable_after_apply.md
    # why-cited: V100/V101 apply on the first backend start; forward-only, IF NOT EXISTS; rollback is image retag, never a down-migration; prod-state.json HWM 99 → 101 post-deploy (§8)
  - file: feedback_bind_mount_inode_pitfall.md
    # why-cited: deploy/prometheus is a directory bind mount; the NEW rule file appears after checkout but Prometheus loads it only on recreate (v0.59.1 pattern), reload is not enough for the gate
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: container/compose names, ports and psql role below were ground-truthed on the VM during v0.59.0/v0.59.1 (2026-12-07/12); re-check in §2
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here; the SSH line is in chat/memory only
  - file: feedback_platform_login_via_ssh_tunnel.md
    # why-cited: tenant-admin probes use the public path; the platform login stays tunnel-only and is NOT needed for this deploy
  - file: feedback_rls_hides_dv_data.md
    # why-cited: audit_events and app_user are FORCE RLS — gate queries run as the fabt owner WITH the tenant GUC bound
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the PR's CI is green (Backend, E2E incl. Karate auth features, Prometheus rules, Legal Language Scan)
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL
  - file: feedback_smoke_config_on_prod.md
    # why-cited: smoke 429 guard; with enforcement live since v0.59.1 a 429 names the zone — the suite is paced for it
  - file: feedback_stale_jwt_auth_cache.md
    # why-cited: the Playwright fixture now writes rotated refresh tokens back; a stale deploy/.auth cache on the laptop could replay a consumed token and trip FabtRefreshTokenReuse — rm -rf deploy/.auth before the smoke
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: frontend rebuilt (logout call) — verify in incognito
  - file: feedback_deploy_rehearsal_lessons.md
    # why-cited: two rehearsal runs with Steps 8.14–8.16 green within 72 h of the tag (logs/rehearsal-v0.60.0-auth-run*.log)
  - file: feedback_rehearsal_drill_authoring_pitfalls.md
    # why-cited: drill scenarios use forged 203.0.113.x addresses and pace requests; the §6 probes copy that discipline on prod (nginx auth_ip zone is live); pitfall 6 (Playwright browser build after a bump) came from run 3
  - file: feedback_counter_born_at_one_increase_zero.md
    # why-cited: FabtRefreshTokenReuse needs the 0 sample the backend now exports on start — §6.1 and §6.3 assert it; run 2 found the alert could never fire
  - file: feedback_verify_doc_facts_against_source.md
    # why-cited: env names from application.yml / application-lite.yml; log line text from RateLimitBackstopStartupLogger; metric names pinned by AuthThrottleCounterPrometheusNameTest
  - file: feedback_isolated_test_users.md
    # why-cited: every §6 probe uses a disposable user created for the probe; seed accounts must never enter cooldown (the smoke logs in with them)
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: prune v0.58.x tags ≥24 h after (with #209)
  - file: project_live_deployment_status.md
    # why-cited: From-state v0.59.1; compose chain; last-good tags present; KEK gen 2
  - file: project_priorities_2026_12_12.md
    # why-cited: this is warroom item 1; #204 dependency sweep and the #233 OAuth2 docs caveat ride the same forced re-login window if they land before the tag
  - file: feedback_pgaudit_include_dir_existing_volume.md
    not-applicable: postgres image/config untouched (migrations only)
  - file: feedback_alertmanager_template_funcs.md
    not-applicable: alertmanager untouched; the new alerts use the existing warning route (email only)
  - file: project_edge_identity_vm_facts.md
    not-applicable: host nginx / Cloudflare / ufw unchanged in this release
```

---

## 2. Scope & Non-Scope

**In scope**
- Backend `v0.60.0`: V100 (`app_user` throttle columns), V101 (`refresh_token` table, FORCE RLS), throttle + rotation + logout + bucket4j config, five audit types, four counters.
- Frontend `v0.60.0`: sign-out calls `/api/v1/auth/logout` (keepalive). Bundle hash WILL change.
- `.env.prod` + prod compose: `FABT_AUTH_REFRESH_ENROL_BEFORE=<deploy instant, UTC>` (required), `FABT_BUCKET4J_ENABLED=true` (edge steps 1–3 are live, so the design's precondition for turning the backstop on is met at this deploy; task 7.4's deferred flip collapses into §4).
- Prometheus: new `deploy/prometheus/auth-throttle.rules.yml` (2 rules → 25 total), loaded by recreate.

**Out of scope**
- Host nginx, Cloudflare, ufw, certificates (v0.59.x, unchanged). Alertmanager, Postgres image, Grafana.
- Per-tenant DEK rotation (#216), platform JWT key tooling (#215).
- Any seed-password change; probes create and delete their own user.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.59.1
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.59.1
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' | grep -E '^fabt-(backend|frontend):latest '
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 99
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 23
grep -cE '^\s*(FABT_BUCKET4J_ENABLED|FABT_AUTH_REFRESH_ENROL_BEFORE)=' ~/fabt-secrets/.env.prod   # 0 before this deploy
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
```

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` + `frontend` | Both images rebuilt (JAR with V100/V101; SPA logout call) | ☑ | ☑ (`--force-recreate backend frontend`, §5.5) |
| `prometheus` | New rule file under the `deploy/prometheus` directory mount after `git checkout v0.60.0` | ☑ | ☑ (`--force-recreate prometheus`, §5.7 — v0.59.1 pattern; `/-/reload` does not satisfy the gate) |
| `alertmanager` | — | ☐ | ☐ |
| `postgres` | — (Flyway runs inside the backend start) | ☐ | ☐ |
| Host `nginx` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [ ] **Rehearsal within 72 h, twice, Steps 8.14–8.16 green** — `logs/rehearsal-v0.60.0-auth-run4-20261212T2254Z.log` (PASS 2026-12-12 22:54Z) and `-run5-20261212T2302Z.log` (PASS 23:02Z); runs 1–3 failed on drill/laptop bugs, each fixed in the branch (flood `-o` binding; counters registered at 0 — `feedback_counter_born_at_one_increase_zero.md`; Playwright browser build after the 1.66 bump). A tag later than 2026-12-15 22:54Z needs a fresh run.
- [ ] **PR merged; CI green on main** incl. `Backend` (new auth test classes), `E2E` (Karate `auth/throttle.feature` + `auth/refresh-rotation.feature`, Playwright with the fixture write-back), `Prometheus rules` (promtool check + `tests/auth-throttle.test.yml`), `Legal Language Scan`, `Ops scripts`.
- [ ] **pom is 0.60.0**; **CHANGELOG `[v0.60.0]`** heading flipped with the ship date. `deploy/prod-state.json` stays at 99 until the migrations are applied (bump is §8, as v0.58.0 did for V99).
- [ ] **Re-login notice** — the backend recreate is the usual single forced re-login (same mechanism as v0.59.0). Tell the community channel the time.
- [ ] **Local**: `mvn -B -DskipTests -f backend/pom.xml clean package -q` → exactly one `*-0.60.0.jar`.
- [ ] **Git tag + GitHub release** — notes lead with "per-account login throttle, refresh-token rotation (no sign-out by the change itself), backend logout, bucket4j backstop on; one forced re-login at the recreate".
- [ ] **SSH access confirmed; TWO sessions open.**
- [ ] **VM: `.env.prod` edited (vim), checked structurally** — add two lines. `FABT_AUTH_REFRESH_ENROL_BEFORE` is the instant you will run §5.5, in UTC, to the minute (e.g. `2026-12-1xT2x:00:00Z`; tokens issued before it enrol, rowless tokens after it are rejected — a value in the past is wrong, a value hours ahead only widens enrolment).
  ```bash
  grep -cE '^\s*(FABT_BUCKET4J_ENABLED|FABT_AUTH_REFRESH_ENROL_BEFORE)=' ~/fabt-secrets/.env.prod   # 2
  grep -E '^\s*FABT_BUCKET4J_ENABLED=' ~/fabt-secrets/.env.prod                                      # FABT_BUCKET4J_ENABLED=true (not a secret)
  grep -E '^\s*FABT_AUTH_REFRESH_ENROL_BEFORE=' ~/fabt-secrets/.env.prod                             # ...=YYYY-MM-DDThh:mm:ssZ (not a secret)
  grep -nE "^\s*FABT_[A-Z_]*= " ~/fabt-secrets/.env.prod                                             # EMPTY (trailing-space lint)
  ```
- [ ] **VM: compose mapping in `~/fabt-secrets/docker-compose.prod.yml`** — backend `environment:` gains (8-space indent, as `FABT_TRUSTED_PROXY_CIDR` does):
  ```yaml
        FABT_BUCKET4J_ENABLED: ${FABT_BUCKET4J_ENABLED:-false}
        FABT_AUTH_REFRESH_ENROL_BEFORE: ${FABT_AUTH_REFRESH_ENROL_BEFORE:?set FABT_AUTH_REFRESH_ENROL_BEFORE in .env.prod}
  ```
  Backups first: `cp ~/fabt-secrets/.env.prod ~/fabt-secrets/.env.prod.pre-v0.60.0` and the same for the compose file.
- [ ] **VM: compose dry-render** —
  ```bash
  cd ~/finding-a-bed-tonight && docker compose <FULL_CHAIN> --env-file ~/fabt-secrets/.env.prod --profile alerting config > /tmp/v0.60.0-config.rendered.yml \
    && grep -nE 'FABT_(BUCKET4J_ENABLED|AUTH_REFRESH_ENROL_BEFORE):' /tmp/v0.60.0-config.rendered.yml; rm -f /tmp/v0.60.0-config.rendered.yml   # 2 lines under backend: "true" and the instant
  ```
- [ ] **VM: pg_dump backup (mandatory — migrations)** — `docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.60.0-$(date -u +%Y%m%d-%H%M%S).dump && ls -la ~/fabt-backups/ | tail -1`.
- [ ] **VM: before-values** — bundle hash (`curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'`); `docker logs fabt-backend --since 24h 2>&1 | grep -c '"level":"ERROR"'`; Alertmanager active → 0; rule count 23.
- [ ] **Laptop**: `rm -rf e2e/playwright/deploy/.auth` (stale cached refresh tokens would be replayed against rotating prod).

---

## 5. Deploy Steps

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:latest  fabt-backend:v0.59.1-lastgood
docker tag fabt-frontend:latest fabt-frontend:v0.59.1-lastgood
docker images | grep -E 'fabt-(backend|frontend)'
```

### 5.2. Checkout the tag
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.60.0 && git describe --tags --exact-match   # v0.60.0
```

### 5.3. Verify the window
```bash
git diff --stat v0.59.1..v0.60.0 -- backend/src/main/resources/db/migration/   # V100__app_user_login_throttle.sql, V101__refresh_token.sql — exactly two files
git diff --stat v0.59.1..v0.60.0 -- deploy/prometheus/ | tail -1                # auth-throttle.rules.yml + tests/auth-throttle.test.yml
git diff --stat v0.59.1..v0.60.0 -- infra/docker/ | tail -1                     # expect EMPTY (same base images as v0.59.x)
```

### 5.4. Build both images (clean + no-cache) — note the `-f`
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.60.0.jar (+ .original) — assert BEFORE docker build
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.60.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.60.0 -t fabt-frontend:latest .   # VITE_PLATFORM_UI_ENABLED defaults to true in the Dockerfile; add --build-arg VITE_MAINTENANCE_NOTICE="..." only if a window notice is wanted (v0.58.0 §5.4b pattern; rebuild without it afterwards)
docker images | grep -E 'fabt-(backend|frontend):v0.60.0'
```

### 5.5. Recreate backend + frontend (full compose chain) — THE RE-LOGIN MOMENT
Set `FABT_AUTH_REFRESH_ENROL_BEFORE` (§4) to this instant or a few minutes ahead before running.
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
    up -d --force-recreate backend frontend
```

### 5.6. Wait for backend readiness; Flyway applied V100 + V101
```bash
until curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"'; do echo "waiting..."; sleep 3; done; echo "backend is UP"
docker logs fabt-backend 2>&1 | grep -E 'Migrating schema .* to version "10[01]|Successfully applied' | tail -3
```

### 5.7. Recreate Prometheus (new rule file)
```bash
docker compose <FULL_CHAIN> --env-file ~/fabt-secrets/.env.prod --profile alerting up -d --force-recreate prometheus
sleep 20; curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'                      # 25
curl -s http://localhost:9090/api/v1/rules | jq -r '.data.groups[].rules[] | select(.name|test("FabtLoginCooldownSpike|FabtRefreshTokenReuse")) | "\(.name) \(.health)"'   # both "ok"
```

---

## 6. Post-Deploy Gates

### 6.1. The new env reached the container; the backstop is ACTIVE
```bash
docker exec fabt-backend sh -c 'env | grep -E "^FABT_(BUCKET4J_ENABLED|AUTH_REFRESH_ENROL_BEFORE)="'   # 2 lines
docker logs fabt-backend 2>&1 | grep -m1 'Rate-limit backstop'                                         # ... bucket4j ACTIVE (login|refresh 20/min + 100/h per client address, ...)
curl -s http://localhost:9091/actuator/prometheus | grep -cE '^fabt_auth_refresh_reuse_count_total(\{[^}]*\})? 0.0'      # 1 — the counter exists at 0 before anyone reuses a token (prod adds an `application` label)
```

### 6.2. Version, Flyway, bundle, alerts, errors
```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.60"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.60.0
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 101
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # DIFFERENT from §4 (logout call in the bundle)
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # 0 (before §6.7)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.3. Pre-deploy sessions were enrolled, not rejected
Within the first hour (counters are global, no DB query needed):
```bash
curl -s http://localhost:9091/actuator/prometheus | grep -E '^fabt_auth_refresh_(enrolled|unknown|rotated|leeway_reissue|reuse)_count_total'
# all five lines present from the first scrape (registered at 0 on start — the reuse alert depends on that 0 sample);
# enrolled ≥ 0 and growing as people refresh; unknown should stay 0 (a rising unknown means ENROL_BEFORE was set too early)
```

### 6.4. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.60.0.log
# Expect 18/18 first attempt.
```

### 6.5. Per-account throttle probe (disposable user; a tenant admin, public path)
Create a probe user as the demo tenant admin, drive five wrong passwords, then the correct one inside the cooldown, then reset. Pace at ~1 request/s so the nginx `auth_ip` zone (live since v0.59.1) never answers first; a `429` here is nginx, not the throttle — slow down and retry.
```bash
T=$(curl -sS -X POST https://findabed.org/api/v1/auth/login -H 'Content-Type: application/json' -d '{"tenantSlug":"<demo-tenant>","email":"<demo admin>","password":"<demo seed pw>"}' | jq -r .accessToken)
U=$(curl -sS -X POST https://findabed.org/api/v1/users -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -d '{"email":"probe-v0600@<demo-domain>","displayName":"Probe v0.60.0","password":"<probe pw>","roles":["OUTREACH_WORKER"]}' | jq -r .id)
for i in 1 2 3 4 5; do curl -s -o /dev/null -w '%{http_code} ' -X POST https://findabed.org/api/v1/auth/login -H 'Content-Type: application/json' -d '{"tenantSlug":"<demo-tenant>","email":"probe-v0600@<demo-domain>","password":"wrong"}'; sleep 1; done; echo
# 401 401 401 401 401 — then IMMEDIATELY the correct password (inside the 5 s cooldown):
curl -s -w ' %{http_code}\n' -X POST https://findabed.org/api/v1/auth/login -H 'Content-Type: application/json' -d '{"tenantSlug":"<demo-tenant>","email":"probe-v0600@<demo-domain>","password":"<probe pw>"}'   # {"message":"Invalid credentials"} 401
curl -s -o /dev/null -w '%{http_code}\n' -X POST "https://findabed.org/api/v1/users/$U/reset-password" -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -d '{"newPassword":"<probe pw 2, ≥12 chars>"}'   # 200 (PasswordController; its own 10-per-15-min limiter)
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://findabed.org/api/v1/auth/login -H 'Content-Type: application/json' -d '{"tenantSlug":"<demo-tenant>","email":"probe-v0600@<demo-domain>","password":"<probe pw 2>"}'   # 200
```
On the VM, as owner with the tenant bound:
```bash
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT set_config('app.tenant_id', (SELECT id::text FROM tenant WHERE slug='<demo-tenant>'), false); SELECT action, ip_address, details FROM audit_events WHERE action IN ('LOGIN_COOLDOWN_STARTED','LOGIN_SUCCESS_AFTER_FAILURES') ORDER BY timestamp DESC LIMIT 3;"
# one LOGIN_COOLDOWN_STARTED with YOUR public address; details keys are userId, streak (5), cooldownUntil — no email, no password material
```

### 6.6. Volumetric backstop probe (21 failures, non-existent email, paced)
```bash
for i in $(seq 1 21); do curl -s -o /dev/null -w '%{http_code} ' -X POST https://findabed.org/api/v1/auth/login -H 'Content-Type: application/json' -d '{"tenantSlug":"<demo-tenant>","email":"nobody-probe@<demo-domain>","password":"wrong"}'; sleep 1; done; echo
# twenty 401 then 429. If a 429 arrives EARLIER, check the container log: `docker logs fabt-frontend 2>&1 | grep ' lr=REJECTED' | tail -1` names zone auth_ip (nginx) — pace slower or accept the nginx answer as the outer layer and verify bucket4j via the counter instead:
curl -s http://localhost:9091/actuator/prometheus | grep -E '^bucket4j_summary_rejected'     # increased by ≥ 1 for the login filter
```

### 6.7. Rotation + reuse probe (the alert WILL fire — expected)
```bash
R0=$(curl -sS -X POST https://findabed.org/api/v1/auth/login -H 'Content-Type: application/json' -d '{"tenantSlug":"<demo-tenant>","email":"probe-v0600@<demo-domain>","password":"<probe pw 2>"}' | jq -r .refreshToken)
R1=$(curl -sS -X POST https://findabed.org/api/v1/auth/refresh -H 'Content-Type: application/json' -d "{\"refreshToken\":\"$R0\"}" | jq -r .refreshToken); [ -n "$R1" ] && [ "$R1" != "$R0" ] && echo rotated
sleep 11
curl -s -w ' %{http_code}\n' -X POST https://findabed.org/api/v1/auth/refresh -H 'Content-Type: application/json' -d "{\"refreshToken\":\"$R0\"}"   # {"message":"Invalid refresh token"} 401
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://findabed.org/api/v1/auth/refresh -H 'Content-Type: application/json' -d "{\"refreshToken\":\"$R1\"}"   # 401 (family revoked)
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://findabed.org/api/v1/auth/logout  -H 'Content-Type: application/json' -d '{"refreshToken":"not.a.token"}'   # 204
```
Within ~2 min: Alertmanager shows `FabtRefreshTokenReuse` (warning, email only) → confirm the audit row's timestamp matches the probe (owner query on `REFRESH_TOKEN_REUSE_DETECTED`), note it in the execution record, let it resolve (1 h window). Then **deactivate the probe user**: `curl -s -o /dev/null -w '%{http_code}\n' -X PATCH "https://findabed.org/api/v1/users/$U/status" -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -d '{"status":"DEACTIVATED"}'` → 200.

### 6.8. First-hour watch
```bash
curl -s http://localhost:9091/actuator/prometheus | grep -E '^fabt_auth_(login_cooldown|password_auth_disabled|refresh_reuse|refresh_unknown)_count_total'
# cooldown: only the probe's; disabled: 0; reuse: 1 (the probe); unknown: 0. Legitimate traffic must produce zero reuse events in the first hour.
docker logs fabt-backend --since 1h 2>&1 | grep -c '"level":"ERROR"'   # 0
```

---

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start (Flyway error on V100/V101) | `docker logs fabt-backend` names the migration. Restore: `docker tag fabt-backend:v0.59.1-lastgood fabt-backend:latest`; re-run §5.5. A half-applied migration needs the pg_dump from §4 restored first. |
| Backend up but `Rate-limit backstop: ... INACTIVE` | Env did not reach the container (§6.1): fix the compose mapping, re-run §5.5 (`backend`). The throttle and rotation are unaffected. |
| `fabt_auth_refresh_unknown_count_total` rising; users bounced to `/login` repeatedly | `FABT_AUTH_REFRESH_ENROL_BEFORE` earlier than the real cutover. Set it to the §5.5 instant, `--force-recreate backend` (one more re-login). |
| Legitimate users hitting cooldown unexpectedly | Confirm via `LOGIN_COOLDOWN_STARTED` rows (owner); an admin reset clears a single account. Thresholds are `fabt.auth.throttle.*` (image); a wider change is a new release. |
| 429s for a whole office (shared address) | bucket4j counts failures only; check `lr=` for the nginx zone first. Kill switch: remove `FABT_BUCKET4J_ENABLED` (or set `false`), `--force-recreate backend`. |
| Frontend serves old bundle / sign-out does not call logout | Incognito; otherwise `docker tag fabt-frontend:v0.59.1-lastgood fabt-frontend:latest`; §5.5 (`frontend`). |
| Full rollback | Retag both `-lastgood`, §5.5. The old JAR ignores the new columns and table (additive, defaults); `refresh_token` rows simply stop being read. The two env lines may stay. Prometheus: `git checkout v0.59.1` + `--force-recreate prometheus`. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.60.0; both image ids; bundle hash; HWM 101; 25 rules; backstop ACTIVE; `ENROL_BEFORE` value (not a secret).
- [ ] CHANGELOG `[v0.60.0]` ship date (if not already on the merged branch).
- [ ] `deploy/prod-state.json` → `appliedMigrationsHighWaterMark: 101` (commit on main; CI's Flyway HWM guard reads it).
- [ ] Comment on **#247 #248 #249** with §6.5–6.7 results (addresses masked); close them.
- [ ] Execution record below; `/opsx:archive auth-brute-force-and-refresh-rotation` (task 7.5: hand-rewrite `auth-rate-limiting/spec.md`, correct `platform-operator-identity/spec.md` line 65).
- [ ] Tree-shake image tags ≥24 h after — keep `v0.60.0`, `v0.59.1-lastgood`; prune `v0.59.0`, `v0.58.x` (#209).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Execution record

**Executed 2026-12-13 01:52–02:35Z** (tag `v0.60.0` = merge commit `d1e9788`; release published 02:14Z after main CI green — the E2E workflow's first attempt failed on a Maven Central stall in the DV canary job and passed on re-run).

- §4: Flyway at 99; `.env.prod` + compose backed up as `*.pre-v0.60.0`; `FABT_BUCKET4J_ENABLED=true`; compose mappings at lines 22–23 under backend; dry-render showed both; pg_dump `fabt-pre-v0.60.0-20261213-015648.dump` (3.5 MB); before-bundle `index-DXN1LVjb.js`; last-good tags `v0.59.1-lastgood` (backend `f833ab964cc9`).
- §5 **deviation**: both images were built right after `git checkout` while waiting for CI, skipping the `mvn package` line of §5.4. `Dockerfile.backend` COPYs `backend/target/*.jar`, so the new backend image (`77ffd3669b9a`) wrapped the 0.59.0 JAR left from 2026-12-07. After the 02:15:56Z recreate: actuator `0.59.0`, Flyway "validated 88 migrations", no bucket4j line, no new counters. Fixed by running §5.4 literally — JAR `finding-a-bed-tonight-0.60.0.jar`, backend image `46f40676ad4e`, `ENROL_BEFORE` moved to `2026-12-13T02:21:00Z`, backend recreated again 02:19:39Z (UP 02:19:59Z). **Two forced re-logins four minutes apart.** The `ls backend/target/*.jar` assertion is the gate that would have caught it; `actuator/info` version is now part of §6.2 for the same reason. Frontend image `bc3855415645`, bundle `index-B3DHgY6s.js`.
- §5.6: Flyway `100 app user login throttle`, `101 refresh token`, "Successfully applied 2 migrations". §5.7: Prometheus recreated 02:17Z, 25 rules healthy, both new alert names present.
- §6.1: env 2/2; "Rate-limit backstop: bucket4j ACTIVE"; five refresh counters at `0.0` (prod adds `application=` label — grep fixed above). §6.2: version `0.60.0`, 0 ERROR lines, 0 alerts before probes. §6.4: smoke 18/18 at 02:23Z (an earlier 18/18 at 02:18Z ran against the half-deployed state and does not count).
- §6.5 **public path blocked by DemoGuard** (user create / reset-password / status → 403; see #254 — `POST /auth/logout` is also blocked publicly, filed as a bug). Re-run from the VM over `http://localhost:8081` (operator path): probe user created; five wrong → `401 ×5`; correct password inside the cooldown → `401 {"message":"Invalid credentials"}`; admin reset `200`; login `200`. Audit: one `LOGIN_COOLDOWN_STARTED`, details `{streak:5, userId, cooldownUntil:02:28:15Z}`, address = VM bridge (operator path). Counter `fabt_auth_login_cooldown_count_total{tenant=…}=1`.
- §6.6: 21 paced failures (1 r/s) → `401 ×21`, no 429 — expected: the 20/min bandwidth refills greedily (1 token / 3 s), so 1 r/s never exhausts it and nginx `auth_ip` (30 logins/min) would answer first at the 31st. Backstop proven instead with a **burst from inside the container network** straight at `backend:8080`: `401 ×20` then `429 ×6`; `bucket4j_summary_rejected_total{name="rate-limit-login"}=6`. Runbook §6.6 should use the burst form.
- §6.7 (operator path): rotated = yes; replay of R0 after 11 s → `401 {"message":"Invalid refresh token"}`; successor R1 → `401` (family revoked); `POST /auth/logout` with garbage → `204`; probe user `DEACTIVATED` (200). Audit `REFRESH_TOKEN_REUSE_DETECTED {jti, usedAt 02:30:47Z, familyId}`. Counters: reuse 1, rotated 1, unknown 0, enrolled 0, disabled 0. **`FabtRefreshTokenReuse` fired 02:31:09Z** (warning, email) as designed; resolves after the 1 h window.
- §6.8: 0 ERROR lines through 02:44Z. `FabtPhaseBTenantContextEmpty` (`rate(fabt_rls_tenant_context_empty_count_total[15m]) > 1` for 15 m) showed *pending* at 02:28–02:40Z with value 1.14/s. Cause: the probe traffic itself (≈120 pre-auth login/refresh calls in 12 minutes; pre-auth endpoints borrow a connection before the tenant is bound, by design). Pre-deploy baseline 0.28/s; at 02:44Z after a quiet window the 5 m rate was back to 0.26/s and the alert inactive. No action; noted so the next operator does not chase it after probes.
- Housekeeping: `deploy/prod-state.json` → 101, CHANGELOG `[v0.60.0] — 2026-12-13`, this record, and the §6.1 grep fix ship in the post-deploy PR. #247 #248 #249 closed with evidence; #254 opened.

## Related changes

- OpenSpec `auth-brute-force-and-refresh-rotation` (docs repo) — design D1–D15; **#247 #248 #249**; `docs/security/authentication-controls.md`.
- Edge: `edge-identity-and-rate-limits` (archived 2026-12-12) — the nginx `auth_ip` zone and real client addresses this release relies on.
