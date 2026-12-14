# Oracle VM update notes — v0.63.1 — Negative cache for unknown JWT kids (#232)

> Steps inherited from v0.63.0, reduced to the backend-only class: no migration (HWM stays 102), no frontend rebuild (bundle hash must NOT change), no env or compose change. One forced tenant re-login at the backend recreate.

**From:** `v0.63.0` (backend `0.63.0`, frontend `b08a8b152b8b`, HWM 102, 29 rules). **To:** `v0.63.1` — backend `0.63.1` only. **Release class:** backend-only patch. **Re-login:** yes (backend recreate).

## What's new in v0.63.1 (one-paragraph summary)

`KidRegistryService.resolveKid` remembers an unknown JWT `kid` for 10 s (Caffeine, 10 k entries, `expireAfterWrite`), so a **repeated** forged bearer token is refused from memory instead of costing a `kid_to_tenant_key` SELECT per request. Scope stated plainly: a flood of *distinct* random kids still costs one SELECT each and stays bounded by the nginx `api_addr`/`api_global` zones; `resolveKid` still takes a pool connection per call (#275). Both kid caches are now bound to Micrometer (`cache_gets_total{cache="fabt.security.kid.resolution"|"fabt.security.kid.unknown",result="hit|miss"}`); the negative entry is evicted after the registering transaction commits. Origin: PR #252 by an outside contributor, hardened in #276 after security/performance/QA review. Rehearsal Step 8.18 (new) probes 20 forged tokens.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for the backend image + --force-recreate backend only
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.4 runs mvn package on the VM and asserts exactly one *-0.63.1.jar BEFORE docker build
  - file: feedback_deploy_old_jars.md
    # why-cited: mvn clean with -f backend/pom.xml; one JAR in target/
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting on every compose command; no compose file is edited
  - file: feedback_flyway_immutable_after_apply.md
    # why-cited: NO migration this release; §5.3 asserts the migration dir diff is empty
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: no .env.prod edit; the from-state grep counts names only
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: container/compose names, ports, psql role ground-truthed on the VM 2026-12-14 (v0.63.0 from-state)
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the release PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL
  - file: feedback_smoke_config_on_prod.md
    # why-cited: smoke pacing + 429 guard (nginx limits ENFORCED)
  - file: feedback_stale_jwt_auth_cache.md
    # why-cited: rm -rf deploy/.auth before the smoke
  - file: feedback_deploy_rehearsal_lessons.md
    # why-cited: rehearsal green on the merged tree (logs/rehearsal-pr276-run2-20261214T1733Z.log)
  - file: feedback_rehearsal_drill_authoring_pitfalls.md
    # why-cited: pitfall 7 — labelled Prometheus series carry application= first; §6.3 matches labels individually
  - file: feedback_verify_doc_facts_against_source.md
    # why-cited: metric names from KidRegistryService ctor (CaffeineCacheMetrics.monitor); 401 behaviour from JwtAuthenticationFilter
  - file: feedback_counter_born_at_one_increase_zero.md
    # why-cited: CaffeineCacheMetrics registers hit/miss FunctionCounters at 0 on start; §6.1 asserts the four series exist at 0.0
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: keep v0.63.1 + v0.63.0-lastgood; prune v0.62.0-lastgood ≥24 h after (#209)
  - file: project_live_deployment_status.md
    # why-cited: From-state v0.63.0; compose chain; HWM 102; 29 rules
  - file: project_priorities_2026_12_13.md
    # why-cited: warroom item 8 (#232) ships here
  - file: feedback_rehearsal_must_test_new_env_vars.md
    not-applicable: no new env vars; the rehearsal's pom-version assertion covered 0.63.1 on the local tree
  - file: feedback_bind_mount_inode_pitfall.md
    not-applicable: no prometheus.yml / rule-file change
  - file: feedback_stale_sw_on_deploy.md
    not-applicable: frontend NOT rebuilt; the bundle hash must be unchanged (§6.1)
  - file: feedback_pgaudit_include_dir_existing_volume.md
    not-applicable: postgres untouched
  - file: feedback_platform_login_via_ssh_tunnel.md
    not-applicable: no platform-operator path exercised
```

---

## 2. Scope & Non-Scope

**In scope**
- Backend `v0.63.1`: `KidRegistryService` negative cache + Micrometer binding + after-commit eviction (#232, #252, #276). No API change, no schema change, no config change.
- `scripts/deploy-rehearsal.sh` Step 8.18 (harness only).
- CHANGELOG `[v0.63.1]`; the `#229/#63/#245/#227` entries moved under `[v0.63.0]` where they shipped.

**Out of scope**
- Frontend image, `.env.prod`, prod compose files, Prometheus rules (29), Alertmanager, Postgres, host nginx, Cloudflare, ufw, KEK, backup timer.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.63.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.63.0
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' | grep -E '^fabt-(backend|frontend):latest '
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 102
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT count(*) FROM reservation WHERE status='HELD'"   # note it
curl -s http://localhost:9091/actuator/prometheus | grep -c 'fabt.security.kid'               # 0 BEFORE (series are new)
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'              # note it — must be UNCHANGED after
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
```

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` | Image rebuilt (JAR 0.63.1) | ☑ | ☑ (`--force-recreate backend`, §5.5) |
| `frontend` | — | ☐ | ☐ |
| `prometheus` | — | ☐ | ☐ |
| `alertmanager` | — | ☐ | ☐ |
| `postgres` | — | ☐ | ☐ |
| Host `nginx` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal green on the merged tree** — `logs/rehearsal-pr276-run2-20261214T1733Z.log` PASS (Step 8.18: 19/20 repeats served, identical 401s). Run 1 failed on the harness matcher only (pitfall 7).
- [x] **Local test matrix green** — backend full suite 1693/0 (`logs/pr252-fix-full-backend.log`); `KidRegistryServiceNegativeCacheTest` 7/7; `JwtServiceV1IntegrationTest` 9/9; `TenantKeyRotationServiceIntegrationTest` 13/13; `FamilyCArchitectureTest` 6/6.
- [x] **#276 merged; CI green on main (251e905)**; release PR (pom + CHANGELOG + this runbook) green and merged.
- [x] **pom is 0.63.1**; **CHANGELOG `[v0.63.1]`** heading carries the ship date.
- [x] **Re-login notice** (operator waiver as for v0.60.0–v0.63.0).
- [x] **Git tag + GitHub release** — notes lead with "Negative cache for unknown JWT kids; one forced re-login; no schema change".
- [x] **VM: no env/compose edit** — `grep -nE "^\s*FABT_[A-Z_]*= " ~/fabt-secrets/.env.prod` → EMPTY.
- [x] **VM: pg_dump** — no schema change, but taken anyway (cheap; the v0.63.0 deviation is not repeated): `docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.63.1-$(date -u +%Y%m%d-%H%M%S).dump`.
- [x] **VM: before-values** — bundle hash; errors (24 h); active alerts (expect 0); HELD count.
- [x] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.1. Preserve last-good image tag
```bash
docker tag fabt-backend:latest fabt-backend:v0.63.0-lastgood
docker images | grep -E 'fabt-backend'
```

### 5.2. Checkout the tag
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.63.1 && git describe --tags --exact-match   # v0.63.1
```

### 5.3. Verify the window
```bash
git diff --stat v0.63.0..v0.63.1 -- backend/src/main/resources/db/migration/ | tail -1   # expect EMPTY (no migration)
git diff --stat v0.63.0..v0.63.1 -- frontend/ deploy/prometheus/ infra/docker/ | tail -1  # expect EMPTY
git diff --name-only v0.63.0..v0.63.1 -- backend/src/main/java | tr '\n' ' '             # KidRegistryService.java only
```

### 5.4. Build the backend image — `mvn package` FIRST, assert the JAR, THEN docker build
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.63.1.jar (+ .original) — if it says 0.63.0, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend -t fabt-backend:v0.63.1 -t fabt-backend:latest .
docker images | grep -E 'fabt-backend:v0.63.1'
```

### 5.5. Recreate the backend (full compose chain) — THE RE-LOGIN MOMENT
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
    up -d --no-deps --force-recreate backend
```

### 5.6. Wait for backend readiness; Flyway applies nothing
```bash
until curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"'; do echo "waiting..."; sleep 3; done; echo "backend is UP"
docker logs fabt-backend 2>&1 | grep -E 'Schema .* is up to date|No migration necessary|Successfully applied' | tail -1   # up to date / no migration necessary
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 102 (unchanged)
```

---

## 6. Post-Deploy Gates

### 6.1. Version, bundle unchanged, new series born at zero, alerts, errors
```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.63"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.63.1
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # SAME as §2 (frontend untouched)
curl -s http://localhost:9091/actuator/prometheus | grep -E '^cache_gets_total\{.*fabt\.security\.kid'   # FOUR series (resolution/unknown × hit/miss), all 0.0 before traffic
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # 0
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.63.1.log
# Expect 18/18 first attempt.
```

### 6.3. Forged-kid probe on prod (the feature itself)
```bash
# Laptop: a token whose header kid is a random UUID (garbage signature); 20 requests through Cloudflare + nginx.
FK=$(python -c 'import base64,json,uuid;e=lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode();h=e(json.dumps({"alg":"HS256","typ":"JWT","kid":str(uuid.uuid4())}).encode());p=e(json.dumps({"sub":"00000000-0000-0000-0000-000000000000","tenantId":"00000000-0000-0000-0000-000000000000","type":"access","exp":4102444800}).encode());print(h+"."+p+"."+e(b"\x00"*32))')
for _ in $(seq 1 20); do curl -s -o /dev/null -w '%{http_code} ' -H "Authorization: Bearer $FK" https://findabed.org/api/v1/shelters; done; echo   # 20 × 401
# VM: hit counter for the unknown-kid cache rose by >= 19 and the DB-miss counter by 1 (match labels individually — pitfall 7)
curl -s http://localhost:9091/actuator/prometheus | awk '/^cache_gets_total\{/ && index($0,"fabt.security.kid.unknown")' 
```

### 6.4. First-hour watch
```bash
docker logs fabt-backend --since 1h 2>&1 | grep -c '"level":"ERROR"'   # 0
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq -r '.[].labels.alertname'   # none
```

---

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.63.0-lastgood fabt-backend:latest`; re-run §5.5. No schema to revert. |
| Legitimate tokens refused after a key rotation | Not expected (eviction after commit; rotation invalidates). Immediate relief: `invalidateKidResolution` is not exposed — restart the backend (caches are in-memory) or roll back as above. |
| Hit counter does not rise in §6.3 | Confirm the four series exist (§6.1). If absent, the JAR is stale (§5.4). |
| Full rollback | Retag `-lastgood`, §5.5. |

---

## 8. Post-Deploy Housekeeping

- [x] `project_live_deployment_status.md` — v0.63.1; backend image id; bundle unchanged; HWM 102; 29 rules.
- [x] CHANGELOG `[v0.63.1]` ship date (already on the release branch).
- [x] Comment on **#232** with §6.3 numbers (already closed).
- [x] Execution record below.
- [ ] Tree-shake image tags ≥24 h after — keep `v0.63.1`, `v0.63.0-lastgood`; prune `v0.62.0-lastgood` (#209).
- [x] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Execution record

**2026-12-14 — v0.63.1 — executed from the operator laptop (scripted SSH), 23:42Z–23:44Z; smoke 23:47Z.**

| Step | Time (UTC) | Result |
|---|---|---|
| §4 pg_dump | 23:14:49 | `~/fabt-backups/fabt-pre-v0.63.1-20261214-231449.dump` (3.56 MB) — taken this time |
| §4 before-values | 23:14 | bundle `index-a1fIbOu8.js`; errors 24 h 0; alerts 0; HELD 0; env edits 0 |
| §5.1 preserve last-good | 23:42:57 | `fabt-backend:v0.63.0-lastgood` |
| §5.2 checkout `v0.63.1` | 23:42 | exact-match |
| §5.3 window | 23:42 | migrations empty; frontend/prom/docker empty; java diff = `KidRegistryService.java` only |
| §5.4 build | 23:42:57–23:43:20 | JAR `finding-a-bed-tonight-0.63.1.jar` asserted before build; backend `26f766c51c8a` |
| §5.5 recreate backend (full chain, exported vars = 0) | 23:43:20 | one forced tenant re-login |
| §5.6 readiness | 23:43:39 | UP after 7×3 s (~19 s); Flyway "Schema public is up to date. No migration necessary."; HWM 102 |
| §6.1 | 23:43 | `{"version":"0.63"}`; build 0.63.1; bundle unchanged; four `cache_gets_total{…fabt.security.kid…}` series at 0.0; alerts 0; errors 0 |
| §6.2 smoke | 23:47 | 18/18 first attempt, 2.3 min (`logs/post-deploy-smoke-v0.63.1.log`) |
| §6.3 forged-kid probe | 23:45 | 20 × 401 via Cloudflare + nginx; VM counters: resolution miss 20, unknown miss 1 / hit 19 |
| §6.4 first-hour watch | 00:44 | scheduled |

**Deviations.** None. The release merge's E2E run failed once on the DV canary (Central 404 for `surefire-junit-platform:3.5.2`, a cache-seed gap now fixed in PR #278); the re-run was green and all three workflows concluded green before the tag.

## Related changes

- Warroom priorities 2026-12-13, item 8; issue **#232**; PRs **#252** (external), **#276**; follow-up **#275**.
- v0.63.0 (`docs/oracle-update-notes-v0.63.0.md`) — steps inherited; the pg_dump deviation recorded there is NOT repeated here.
