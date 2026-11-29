# Deploy Runbook — v0.58.0 (master-KEK rotation path + real per-tenant JWT key rotation)

**Release class:** Backend rebuild + frontend rebuild. **BREAKING for users: one forced re-login at the backend recreate** (per-tenant JWT derivation context changes; design D6 of `master-kek-dual-key-accept`: no dual-accept). Flyway **V99** (`tenant_dek.kek_generation`, catalog-only). Two new env names reach the backend (`FABT_ENCRYPTION_KEK_GENERATION`, `FABT_ENCRYPTION_KEY_PREVIOUS`) with generation-1 values — **no key material changes in this deploy**. The first KEK rotation is a separate scheduled event (`docs/operations/runbooks/rotate-master-kek.md`).
**From:** `v0.57.6` LIVE (ops-only Prometheus rules on top of v0.57.5; backend image `v0.57.5` = `b32891a958bb`, frontend image `v0.57.5` = `81482fa3448d`, both `:latest` on 2026-11-29; Flyway HWM V98; kernel 1068). Verify ids in §4.
**To:** `v0.58.0` — OpenSpec `master-kek-dual-key-accept` (#200, #210): KEK generation env contract, dual-key unwrap + online re-wrap of `tenant_dek`, generation-aware per-tenant JWT keys with the read-path grace rule, reactivate rollback endpoint, KEK alert rules, rehearsal Steps 8.11 + 8.13, login-page maintenance notice.

> **Why this is BREAKING and how it is handled.** Per-tenant JWT signing keys are HKDF outputs of the master KEK; this release moves them to a generation-aware context (`fabt:v2:<tenant>:jwt-sign:<generation>`), so every tenant access and refresh token stops verifying at the recreate. The SPA handles it as one clean redirect to `/login` (Playwright `session-expiry-redirect.spec.ts`). The window is announced 24 h ahead (CoC admins by e-mail) and the login page carries the notice during the window. Wording rule: no "security", "incident", "key", "encryption" in anything users see. Platform-operator tokens are unaffected (stored key).

> **Steps inherited from v0.57.5** (`docs/oracle-update-notes-v0.57.5.md`). Differences: Flyway V99 (first migration since V98); two env NAMES added to `.env.prod` + the prod compose env block before the recreate; frontend rebuilt **with** `--build-arg VITE_MAINTENANCE_NOTICE=...` for the window and rebuilt without it afterwards (§8); §6 adds the KEK gauges and the forced-re-login proof; Prometheus `--force-recreate` for the new rule file (`kek-rotation.rules.yml`, inode pitfall).

---

## What's new in v0.58.0 (one-paragraph summary)

Backend: `MasterKekProvider` owns a three-variable contract (current key, integer generation, optional previous key) with fail-fast validation; `tenant_dek.kek_generation` (V99); `KeyDerivationService` binds the generation into the wrapping-key context for generation ≥ 2 and into the JWT context for every generation; `TenantDekService` unwraps by generation and fails closed on mismatch; `KekRewrapService` + `KekRewrapStartupRunner` + `KekAdminController` (`/api/v1/admin/kek/{status,rewrap}`, platform only); `JwtService` signs/validates per generation and enforces `fabt.jwt.kid-grace` (7 d) with `JWT_KID_PAST_GRACE` audit; `TenantKeyRotationService.reactivateGeneration` + endpoint; legacy decrypt paths accept the previous KEK during a window; new audit types `MASTER_KEK_REWRAP`, `KEK_PREVIOUS_UNWRAP`, `JWT_KEY_GENERATION_REACTIVATED`, `JWT_KID_PAST_GRACE`. Frontend: optional `VITE_MAINTENANCE_NOTICE` on the login page. Ops: `scripts/rotate-master-kek-env.sh`, rehearsal Steps 8.11 and 8.13, `deploy/prometheus/kek-rotation.rules.yml` + promtool tests, runbook `rotate-master-kek.md`, plan corrections. Diff window `v0.57.6..v0.58.0`.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache + --force-recreate; three no-op traps documented
  - file: feedback_runbook_compose_chain.md
    # why-cited: all 4 override files + --profile alerting required or postgres recreates without pgaudit (v0.50 crash loop)
  - file: feedback_deploy_old_jars.md
    # why-cited: mvn clean is mandatory before docker build (exactly one *-0.58.0.jar)
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: .env.prod and docker-compose.prod.yml edits are name-only appends; never cat/grep their values
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # why-cited: two new env NAMES this release — Step 8.2 asserts they reach the container; §6.3 asserts the same on prod (v0.57.0 abort cause #2)
  - file: feedback_bind_mount_inode_pitfall.md
    # why-cited: new rule file kek-rotation.rules.yml in the bind-mounted rules dir requires --force-recreate prometheus, not /-/reload
  - file: feedback_flyway_immutable_after_apply.md
    # why-cited: V99 is the first migration since V98; HWM guard + prod-state.json bump to 99 in §8
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: frontend bundle hash WILL change (LoginPage + build arg); returning users may hold the old SW briefly
  - file: feedback_smoke_spec_default_target.md
    # why-cited: post-deploy Playwright smoke must use FABT_BASE_URL override against findabed.org
  - file: feedback_release_after_scans.md
    # why-cited: tag only after CI green on main incl. prometheus-rules, legal scan, Karate canary
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: container names, compose chain, image tags, env-var absence (both new names absent on prod 2026-11-29) read from the VM
  - file: feedback_verify_doc_facts_against_source.md
    # why-cited: gauge names, endpoint paths, audit types, property names read from the code on the branch
  - file: feedback_platform_login_via_ssh_tunnel.md
    # why-cited: §6.4 KEK status endpoint is platform-only; bypass details stay out of this file
  - file: feedback_no_ssh_tunnels.md
    # why-cited: share, don't execute, any tunnel needed for platform-operator checks
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: prune v0.42..v0.57.4 image tags after this deploy settles (§8)
  - file: project_live_deployment_status.md
    # why-cited: From-state: v0.57.6 live, Phase C group 5 rules, HWM V98, images v0.57.5
  - file: project_dv_policy_tenant_flag_decisions.md
    # why-cited: DV-policy tenants exist on prod — the re-login notice wording must not alarm DV operators (Casey/Keisha, design Q1)
  - file: feedback_alertmanager_template_funcs.md
    not-applicable: alertmanager.yml.tmpl unchanged; alertmanager not recreated
  - file: feedback_pgaudit_include_dir_existing_volume.md
    not-applicable: pgaudit.conf unchanged; postgres not recreated (V99 runs through the app's Flyway as usual)
```

---

## 2. Scope & Non-Scope

**Deploying:** v0.58.0 — backend + frontend rebuild from the tag; Flyway V99; env NAMES added with generation-1 values; Prometheus recreate for the new rule file.

**From:** `v0.57.6`. Confirm just before deploy (on the VM):

```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                 # v0.57.6
curl -s https://findabed.org/api/v1/version                                  # {"version":"0.57"}
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 98
docker exec fabt-backend env | grep -c '^FABT_ENCRYPTION_KEK_GENERATION='   # 0 (name absent today)
```

**To:** `v0.58.0`. `/api/v1/version` → `{"version":"0.58"}`. Flyway HWM **V99**. Backend container env carries `FABT_ENCRYPTION_KEK_GENERATION=1` and `FABT_ENCRYPTION_KEY_PREVIOUS=` (empty). Gauges `fabt_kek_generation 1`, `fabt_kek_previous_configured 0`, `fabt_kek_rows_pending_rewrap 0`. Phase C group still 5 rules; new group `fabt_kek_rotation` with 2 rules (23 total).

**What does NOT change:**

- **Key material** — `FABT_ENCRYPTION_KEY` value untouched; no rotation in this deploy. Existing `tenant_dek` rows get `kek_generation = 1` (column default) and keep unwrapping under the v1 context byte-for-byte.
- **Data columns** — no re-encryption; envelopes untouched.
- **Postgres / pgaudit / alertmanager / otel / jaeger / grafana** — not recreated.
- **`~/fabt-secrets/` overrides** — the 4 compose override files unchanged except the backend env block of `docker-compose.prod.yml` gaining two `${...}` lines (§4); `.env.prod` gaining two NAME lines with non-secret values.
- **FORCE RLS posture**, **static content** — unchanged.
- **Platform-operator sessions** — unaffected by the forced re-login.

**Also in the window, operator-side only:** rehearsal Steps 4.5 (promtool), 8.11, 8.13; `scripts/rotate-master-kek-env.sh`; `deploy/prod-state.json` HWM 74 → 98 (file catch-up; prod was already at V98).

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` | JAR 0.58.0 + V99 + new env names | ☑ | ☑ — `--force-recreate backend` |
| `frontend` | LoginPage notice + Dockerfile build arg; rebuild with the notice for the window | ☑ | ☑ — `--force-recreate frontend` (matrix row a) |
| `prometheus` | new `deploy/prometheus/kek-rotation.rules.yml` in the bind-mounted rules dir | ☑ | ☑ — `--force-recreate --no-deps prometheus` |
| `alertmanager` | `deploy/alertmanager/` unchanged | ☐ | ☐ |
| `postgres` | `pgaudit.conf` unchanged | ☐ | ☐ |
| Host `nginx` | unchanged | ☐ | ☐ |

> **Recreate order / 502 window:** `~/fabt-secrets/docker-compose.prod.yml` declares `depends_on: [backend]` for frontend. Expect ~10–30 s of host-nginx 502 after recreate until backend health is UP; readiness also waits for the KEK startup runner (no-op at generation 1, milliseconds). **Every signed-in tenant user is logged out at this moment** — this is the announced window.

---

## 4. Pre-Deploy Gates

**Pre-flight (cheap):**

- [ ] **SSH access confirmed** — `ssh -i ~/.ssh/fabt-oracle ubuntu@<VM> 'uptime'`.
- [ ] **PR merged and CI green on main** — `gh run list --branch main --limit 3`; must include `Prometheus rules (promtool check + unit tests)`, `Legal Language Scan`, `DV Access Control Canary`, `E2E` green.
- [ ] **`backend/pom.xml` is 0.58.0** — `grep -m1 -E '^    <version>' backend/pom.xml` → `0.58.0`.
- [ ] **CHANGELOG** — `[v0.58.0]` heading flipped from "planned (drafted 2026-11-29)" to the ship date; BREAKING line present.
- [ ] **Announcement sent** — 24 h ahead to each CoC admin; window `2026-11-29 09:30–10:00 ET` recorded here: `09:30–10:00 ET` (same-day notice accepted by the operator: demo tenants only, no partner traffic; community informed). Wording per the rule above.

**Local verification:**

- [ ] **mvn clean** — `mvn -B -DskipTests -f backend/pom.xml clean package -q`; `find backend/target -maxdepth 1 -name '*-0.58.0.jar' -not -name '*.original'` → exactly 1.
- [ ] **Local dev stack STOPPED before rehearsal** — `./dev-start.sh stop` (port 5432 clash).
- [ ] **Rehearsal green ≤72 h, two consecutive runs** — `make rehearse-deploy` → `REHEARSAL PASS` with `Step 4.5`, `Step 8.11: ... PASSED`, `Step 8.13: ... PASSED`. Run ids: `deploy-rehearsal-20261128-201026`, `deploy-rehearsal-20261128-201622` (both on the final branch code, 2026-11-29; re-run if the deploy is later than 72 h after the second). (`feedback_rehearsal_must_test_new_env_vars.md`: Step 8.2 asserts both new names reach the container.)
- [ ] **Frontend build with the notice** — `cd frontend && VITE_MAINTENANCE_NOTICE="Scheduled maintenance today (Nov 29) 9:30–10:00 AM ET: you will be signed out once and asked to sign in again. No action is needed." npm run build` → clean; the Docker build in §5.4b passes the same text as `--build-arg`.

**Public-artifact gates (publish — only after the above):**

- [ ] **Git tag + GitHub release** — `git tag v0.58.0 && git push origin v0.58.0`; `gh release create v0.58.0 --generate-notes`; edit the notes to lead with the forced re-login and that no key material changes in this release. Verify `gh release view v0.58.0`.

**VM-side gates (inside the SSH session):**

- [ ] **pg_dump backup** — `docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.58.0-$(date -u +%Y%m%d-%H%M%S).dump` (V99 is additive, but this is the first migration since V98).
- [ ] **Add the two env NAMES (non-secret values) to `.env.prod`** — append exactly two lines; never print the file:
  ```bash
  grep -cE '^[[:space:]]*FABT_ENCRYPTION_(KEK_GENERATION|KEY_PREVIOUS)=' ~/fabt-secrets/.env.prod   # expect 0 before
  printf 'FABT_ENCRYPTION_KEK_GENERATION=1\nFABT_ENCRYPTION_KEY_PREVIOUS=\n' >> ~/fabt-secrets/.env.prod
  grep -cE '^[[:space:]]*FABT_ENCRYPTION_(KEK_GENERATION|KEY_PREVIOUS)=' ~/fabt-secrets/.env.prod   # expect 2 after
  grep -nE "^[[:space:]]*FABT_[A-Z_]*= " ~/fabt-secrets/.env.prod                                  # no output (trailing-space lint)
  ```
- [ ] **Map them in the prod compose backend env block** — in `~/fabt-secrets/docker-compose.prod.yml`, directly under the existing `FABT_ENCRYPTION_KEY: ${FABT_ENCRYPTION_KEY}` line (line 23 on 2026-11-29), add two lines with the same indentation: `FABT_ENCRYPTION_KEK_GENERATION: ${FABT_ENCRYPTION_KEK_GENERATION}` and `FABT_ENCRYPTION_KEY_PREVIOUS: ${FABT_ENCRYPTION_KEY_PREVIOUS}` (shape identical to `deploy/rehearsal-prod-overlay.yml`). Verify: `grep -cE 'FABT_ENCRYPTION_(KEY|KEY_PREVIOUS|KEK_GENERATION): ' ~/fabt-secrets/docker-compose.prod.yml` → 3.
- [ ] **Compose dry-render** — `docker compose <FULL_CHAIN> --env-file ~/fabt-secrets/.env.prod --profile alerting config > /tmp/v0.58.0-config.rendered.yml`; `grep -cE 'FABT_ENCRYPTION_(KEK_GENERATION|KEY_PREVIOUS)' /tmp/v0.58.0-config.rendered.yml` → 2; `diff` vs the v0.57.6 render → only those two lines plus image tags. Never `cat` the render.
- [ ] **No shell-exported FABT_ vars** — `env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'` → 0.
- [ ] **Record before-values** — frontend bundle `curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'` (expect `/assets/index-DIYNfaUX.js`, 2026-11-29); `docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' | grep -E '^fabt-(backend|frontend):(latest|v0.57.5) '` → expect backend `b32891a958bb`, frontend `81482fa3448d` (2026-11-29); if different, STOP and investigate drift; Alertmanager active count → 0; Prometheus rule total → 21.

---

## 5. Deploy Steps

### 5.1. Preserve last-good image tags

```bash
docker tag fabt-backend:latest  fabt-backend:v0.57.5-lastgood
docker tag fabt-frontend:latest fabt-frontend:v0.57.5-lastgood
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' | grep -E 'v0\.57\.5-lastgood '   # expect b32891a958bb and 81482fa3448d
```

### 5.2. Checkout the v0.58.0 tag on the VM

```bash
cd ~/finding-a-bed-tonight
git fetch origin --tags
git checkout v0.58.0
git log --oneline -1          # expect the v0.58.0-tagged commit (detached HEAD is correct). Do NOT git pull main.
```

### 5.3. Verify the window

```bash
git diff --stat v0.57.6..v0.58.0 -- backend/src/main/resources/db/migration/   # expect exactly V99__tenant_dek_kek_generation.sql
git diff --stat v0.57.6..v0.58.0 -- infra/docker/                              # expect Dockerfile.frontend only (build arg)
git diff --stat v0.57.6..v0.58.0 -- deploy/prometheus/                         # expect kek-rotation.rules.yml + tests/
```

### 5.4a. Backend rebuild (clean + no-cache)

```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q     # -f is REQUIRED: the VM checkout has no root pom; without it Maven fails and docker build packages the STALE jar (caught 2026-11-29)
ls -la backend/target/*.jar            # exactly one *-0.58.0.jar (+ .original) — assert BEFORE docker build
docker build --no-cache -f infra/docker/Dockerfile.backend -t fabt-backend:v0.58.0 -t fabt-backend:latest .
```

### 5.4b. Frontend rebuild with the maintenance notice

```bash
docker build --no-cache -f infra/docker/Dockerfile.frontend \
    --build-arg VITE_MAINTENANCE_NOTICE="Scheduled maintenance today (Nov 29) 9:30–10:00 AM ET: you will be signed out once and asked to sign in again. No action is needed." \
    -t fabt-frontend:v0.58.0-notice -t fabt-frontend:latest .
```
> The notice ships for the window only; §8 rebuilds without the arg (`fabt-frontend:v0.58.0`) once the window has passed.

### 5.5. Recreate backend + frontend (full compose chain) — THE RE-LOGIN MOMENT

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

### 5.6. Wait for backend readiness

```bash
until curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"'; do echo "waiting for backend..."; sleep 3; done; echo "backend is UP"
docker logs --since 5m fabt-backend 2>&1 | grep -E 'V99|Successfully applied|MASTER_KEK|KEK re-wrap|IllegalState' | head
# expect: Flyway applied V99; NO MASTER_KEK_ROTATION_WINDOW_OPEN warning (previous key is empty); no IllegalState
```

### 5.7. Recreate Prometheus for the new rule file

```bash
docker run --rm -v "$HOME/finding-a-bed-tonight/deploy/prometheus:/rules:ro" --entrypoint sh prom/prometheus:v2.51.0 \
  -c 'set -e; for f in /rules/*.rules.yml; do promtool check rules "$f"; done; for f in /rules/tests/*.test.yml; do promtool test rules "$f"; done' | grep -cE 'SUCCESS'   # expect 10 (7 rule files + 3 test files)
docker compose <FULL_CHAIN as above> up -d --force-recreate --no-deps prometheus
until curl -fsS http://localhost:9090/-/ready >/dev/null 2>&1; do sleep 2; done
```

---

## 6. Post-Deploy Gates

### 6.1. Mandatory smoke gate

```bash
cd ~/finding-a-bed-tonight/e2e/playwright
FABT_BASE_URL=https://findabed.org npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --trace on --retries=1 post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.58.0.log
# Expect 15/15 (tests 13/14 flake = rate limit, not regression — feedback_smoke_config_on_prod.md)
```

### 6.2. Version + Flyway

```bash
curl -s https://findabed.org/api/v1/version                                 # {"version":"0.58"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'       # 0.58.0
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version, success FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 99|t
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT kek_generation, count(*) FROM tenant_dek GROUP BY 1"   # 1|<n>  (all rows generation 1)
```

### 6.3. Env names reached the container; KEK gauges at steady state

```bash
docker exec fabt-backend env | grep -E '^FABT_ENCRYPTION_(KEK_GENERATION|KEY_PREVIOUS)=' | sed -E 's/=.*/=<set>/'   # both names present (values not shown)
curl -s http://localhost:9091/actuator/prometheus | grep -E '^fabt_kek_'
# expect: fabt_kek_generation{...} 1.0 ; fabt_kek_previous_configured{...} 0.0 ; fabt_kek_rows_pending_rewrap{...} 0.0
```

### 6.4. Forced re-login happened cleanly; encrypted reads still work

- [ ] In an **incognito** window: a session that was signed in before the recreate lands on `/login` once (no loop, no error text); the maintenance notice is visible; a fresh login succeeds and `POST /api/v1/auth/refresh` works.
- [ ] `docker logs --since 10m fabt-backend 2>&1 | grep -ciE 'AES-KWP unwrap failed|kek_generation|IllegalStateException'` → 0 after the first authenticated traffic.
- [ ] A path that decrypts a `tenant_dek`-protected value succeeds: TOTP login of an operator-controlled test account on a demo tenant if one is enrolled; otherwise an OAuth2 "test connection" from the admin UI on a tenant with a configured provider (decrypts `client_secret_encrypted`). Record which.
- [ ] Platform operator (via the SSH tunnel): `GET /api/v1/admin/kek/status` → `{"generation":1,"previousConfigured":false,"rowsPending":0}`.

### 6.5. Frontend bundle hash CHANGED (expected) and the notice renders

```bash
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # NOT /assets/index-DIYNfaUX.js
curl -s https://findabed.org/login | grep -c 'Scheduled maintenance'                  # >= 1 while the window build is live
```

### 6.6. Prometheus rules + alerts quiet

```bash
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules] | add | length'                       # 23 (was 21)
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[] | select(.name=="fabt_kek_rotation") | .rules[].name]'   # 2 names
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[] | select(.health!="ok")] | length'   # 0 (after first eval)
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length                          # 0
```

---

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start: message names `FABT_ENCRYPTION_KEK_GENERATION` / `_PREVIOUS` | Env contract rejected: fix the two appended lines (generation `1`, previous empty) — never print the file — and re-run §5.5. |
| Backend won't start for another reason | `docker tag fabt-backend:v0.57.5-lastgood fabt-backend:latest`; re-run §5.5. V99 is additive (a column with a default); v0.57.5 ignores it — **no DB rollback needed**. |
| `/actuator/info` still `0.57.5` | `:latest` not refreshed — re-check §5.4a; re-run §5.5 with explicit `fabt-backend:v0.58.0`. |
| Users looping on `/login` | Should not happen (Playwright-proven). If seen: clear site data in the test browser (`feedback_stale_sw_on_deploy.md`); check `docker logs fabt-backend | grep -c RevokedJwtException` for an unexpected revocation storm. Rollback restores the old JWT context, so old tokens verify again — but by then users have re-logged in; prefer fix-forward. |
| `AES-KWP unwrap failed` in logs | A `tenant_dek` row did not unwrap under generation 1 — unexpected (gen-1 context is unchanged and pinned by a test vector). STOP; capture the log line (no key material in it); roll the backend back; investigate before retrying. |
| §6.6 shows 21 rules | Inode pitfall — the Prometheus recreate did not happen; re-run §5.7 with `--force-recreate`. |
| Full rollback | Both `-lastgood` retags, §5.5, Prometheus checkout of v0.57.6 rules + §5.7. Leave the two env names in place (harmless to v0.57.5: unknown env vars are ignored). |

---

## 8. Post-Deploy Housekeeping

- [ ] **Rebuild the frontend without the notice** after the window: `docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.58.0 -t fabt-frontend:latest .` then `--force-recreate frontend`; confirm `grep -c 'Scheduled maintenance'` → 0.
- [ ] `deploy/prod-state.json` → `appliedMigrationsHighWaterMark: 99` (commit on main).
- [ ] `project_live_deployment_status.md` — v0.58.0; images rebuilt from tag; HWM V99; KEK gauges 1/0/0; forced re-login executed at `<time>`.
- [ ] CHANGELOG `[v0.58.0]` — "planned" → ship date.
- [ ] Close **#210** and **#200** (OpenSpec tasks 8.4) with links to this runbook; leave **#216** (DEK rotation) and **#215** (platform key tooling) open.
- [ ] Archive the OpenSpec change after the first prod KEK rotation is recorded (task 8.6 → `rotate-master-kek.md` §9 Run #1).
- [ ] Tree-shake image tags ≥24 h after deploy — keep `v0.58.0`, `v0.58.0-notice`, `v0.57.5-lastgood`; prune `v0.42`..`v0.57.4` (`feedback_cleanup_old_artifacts.md`).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Related changes

- OpenSpec `master-kek-dual-key-accept` (docs repo) — proposal, design (D1–D11), specs, tasks; warroom review 2026-11-28.
- Issues **#200** (master KEK rotation path), **#210** (generation-aware per-tenant JWT keys), **#216** (DEK rotation follow-up), **#215** (platform JWT key tooling).
- Runbook `docs/operations/runbooks/rotate-master-kek.md` — the first rotation, scheduled separately.

---

## Execution record — 2026-11-29

- Window actually used: **08:30–09:30 ET** (same-day notice accepted by the operator; login-page notice text matched). Recreate at **13:05:30Z**, backend UP 13:05:50Z (20 s). V99 applied at startup. Prometheus recreated 13:07Z (23 rules, `fabt_kek_rotation` group loaded, 0 errors).
- Gates: version `0.58` / build `0.58.0`; `tenant_dek` 2 rows at generation 1; env names in container 2; gauges 1 / 0 / 0; bundle `index-DIYNfaUX.js` → `index-CQHg2dDC.js` (notice string present in the bundle); fresh login + refresh + authenticated read 200; token header carries `kid`; 0 startup errors; 0 active alerts.
- **Near-miss (fixed before recreate):** §5.4a as inherited ran `mvn` from the repo root, which has no `pom.xml` on the VM; with `-q` the MissingProjectException was easy to miss, `clean` never ran, and `docker build` packaged the stale 0.57.5 JAR into an image tagged v0.58.0. Caught by reading the build log; rebuilt with `-f backend/pom.xml`, verified the image's `/app/app.jar` sha equals the 0.58.0 build output, then recreated. Both §4 and §5.4a now carry `-f backend/pom.xml`. Memory `feedback_deploy_old_jars.md` updated.
- Images: backend `104997809120` (`v0.58.0`, `latest`), frontend `2f9a529cc700` (`v0.58.0-notice`, `latest`); last-good `b32891a958bb` / `81482fa3448d`. Pre-deploy dump `fabt-pre-v0.58.0-20261129-124240.dump` (3.3 MB).
