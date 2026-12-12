# Deploy Runbook — v0.59.1 (ops-only: edge step 3 enforcement + DV burst alert fix)

**Release class:** Ops-only — one Prometheus rule file (+ its first unit test) and one env flip. `--force-recreate prometheus` for the rule (bind-mounted directory, new inode on checkout) and `--force-recreate frontend` for the env flip. **No backend rebuild, no frontend rebuild, no Flyway, no compose-file change, no sign-out** (the backend is not touched, so tenant sessions survive). `backend/pom.xml` stays `0.59.0`; `/api/v1/version` stays `{"version":"0.59"}`.
**From:** `v0.59.0` LIVE since 2026-12-07 23:22Z, edge migration step 2 applied 2026-12-08 22:36Z (AOP enforced, ufw Cloudflare-only), VM rebooted 2026-12-08 22:53Z (kernel 6.8.0-1071-oracle). Limiter in **dry-run** since 2026-12-07 23:22Z.
**To:** `v0.59.1` — (a) **edge step 3**: `FABT_NGINX_LIMIT_REQ_DRY_RUN=off` so the identity-keyed zones reject instead of logging (`REJECTED` replaces `REJECTED_DRY_RUN`; 429 JSON with `Retry-After`); (b) **#234**: `FabtDvReferralBurstFromSingleIp` queries `fabt_dv_referrals_total`, the name the backend actually exports, with `tests/dv-defenses.test.yml` as the first unit test of that rule file. CHANGELOG `[v0.59.1]`.

> **Dry-run exit criterion met (design D8).** Snapshots `~/fabt-ops/dry-run/2026-12-08..11.txt`: four business days, `rejected_dry=0`, `rejected_dry_bearer=0`, `REJECTED_REAL=0`; the only `DELAYED_DRY_RUN` lines are `api_global` page-load bursts (millisecond delays). Three smoke runs 18/18 on 2026-12-08 (`logs/post-deploy-smoke-v0.59.0-{midwindow,step2,postreboot}-*.log`). Zone numbers stay at the image defaults (operator decision Q1, 2026-12-07).

> **Steps inherited from v0.57.6** (`docs/oracle-update-notes-v0.57.6.md`, the previous ops-only Prometheus release) plus the env-flip recreate from `docs/runbook.md` → "Edge Identity and Origin Lockdown" → Step 3.

---

## What's new in v0.59.1 (one-paragraph summary)

Enforcement is a one-line env change: the container nginx templates were rendered with `limit_req_dry_run on` since v0.59.0; the recreate re-renders them with `off`. Nothing else in the frontend image changes (same `c214e5e39d4e`, same bundle `DXN1LVjb`). The alert fix: the counter is registered as `fabt.dv.referrals.created`, the Prometheus Java client strips the reserved `_created` suffix, so the scrape exposes `fabt_dv_referrals_total`; the rule had queried a series that never existed. `DvReferralCounterPrometheusNameTest` pins the exported name; `deploy/prometheus/tests/dv-defenses.test.yml` proves the rule fires at 15/min and stays quiet at 5/min or on non-prod series. Diff window `v0.59.0..v0.59.1`: `deploy/prometheus/` (1 rule, 1 new test), `docs/`, `infra/host-nginx/` (template fix, already applied on the host), `scripts/ops/` (tracked copies of VM scripts), one backend **test** class, CHANGELOG, this runbook.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_bind_mount_inode_pitfall.md
    # why-cited: deploy/prometheus is a bind mount; git checkout on the VM changes the inode → --force-recreate prometheus, not /-/reload
  - file: feedback_runbook_compose_chain.md
    # why-cited: both recreates use the full 5-file chain + --profile alerting (prometheus is under the alerting profile)
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: --force-recreate is the step that applies the change; no image build in this release
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # why-cited: the env flip is asserted inside the container (rendered limit_req_dry_run off) and by a live 429, not assumed from .env.prod
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: .env.prod edited with a targeted sed on one non-secret line and checked with grep -c; never printed
  - file: feedback_smoke_config_on_prod.md
    # why-cited: smoke from the laptop with FABT_BASE_URL; with enforcement ON a 429 in the guard IS now the container limiter — the paced suite must stay green
  - file: feedback_release_after_scans.md
    # why-cited: tag after PR CI green; main-branch runs on 2026-12-08 failed twice on Maven Central stalls and passed on rerun (#227)
  - file: feedback_deploy_rehearsal_lessons.md
    # why-cited: rehearsal within 72 h of the tag — logs/rehearsal-v0.59.1-run1-20261212T1924Z.log
  - file: feedback_verify_doc_facts_against_source.md
    # why-cited: metric name taken from a real PrometheusMeterRegistry scrape (rehearsal 2026-11-30, test 2026-12-08), not from the Micrometer builder string
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: compose chain, container names, rule count and bundle hash read from the VM 2026-12-07/08
  - file: project_live_deployment_status.md
    # why-cited: From-state v0.59.0 + step 2; dry-run start time; smoke logs
  - file: feedback_deploy_old_jars.md
    not-applicable: no JAR build (pom stays 0.59.0)
  - file: feedback_stale_sw_on_deploy.md
    not-applicable: frontend image not rebuilt; bundle hash must NOT change (§6.5)
  - file: feedback_flyway_immutable_after_apply.md
    not-applicable: no migrations (HWM stays V99)
```

---

## 2. Scope & Non-Scope

**Deploying:** v0.59.1 — enforcement of the identity-keyed nginx limits + the DV burst alert fix.

**From:** `v0.59.0`. Confirm on the VM:

```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                       # v0.59.0
docker exec fabt-frontend sh -c 'grep -E "^limit_req_dry_run" /etc/nginx/conf.d/00-rate-limit.conf'   # limit_req_dry_run on;
curl -s http://localhost:9090/api/v1/rules | jq -r '.data.groups[].rules[] | select(.name=="FabtDvReferralBurstFromSingleIp") | .query' | grep -o 'fabt_dv_referrals[a-z_]*'   # fabt_dv_referrals_created_total (the bug)
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules] | add | length'   # 23
```

**To:** `v0.59.1`. `/api/v1/version` stays `0.59`; `/actuator/info` stays `0.59.0`.

**What does NOT change:** backend container (not recreated; no sign-out); frontend image id `c214e5e39d4e` and bundle `/assets/index-DXN1LVjb.js`; Flyway V99; `.env.prod` except the one `FABT_NGINX_LIMIT_REQ_DRY_RUN` line; the five compose files; host nginx, ufw, AOP; Alertmanager; Postgres; rule count (23: the rule is renamed inside, not added).

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `prometheus` | `deploy/prometheus/dv-defenses.rules.yml` replaced by `git checkout` (bind mount, new inode) | ☑ | ☑ — `--force-recreate prometheus` |
| `frontend` | env `FABT_NGINX_LIMIT_REQ_DRY_RUN` on → off; templates re-render at container start | ☑ (env only) | ☑ — `--force-recreate frontend` (no rebuild) |
| `backend` | no source / pom / env change | ☐ | ☐ (not recreated → no forced re-login) |
| `alertmanager` | unchanged | ☐ | ☐ |
| `postgres` | unchanged | ☐ | ☐ |
| Host `nginx` | unchanged (step 2 already applied) | ☐ | ☐ |

> Recreating the frontend alone cycles nothing on the backend side; host nginx proxies to `127.0.0.1:8081` and sees a few seconds of 502 while the new container starts.

---

## 4. Pre-Deploy Gates

- [ ] **Dry-run exit criterion** — `grep -h '^requests=' ~/fabt-ops/dry-run/2026-12-{08,09,10,11}.txt` → every line `rejected_dry=0 rejected_dry_bearer=0 REJECTED_REAL=0`; three smoke logs 18/18 present locally.
- [ ] **Rehearsal within 72 h** — `logs/rehearsal-v0.59.1-run1-20261212T1924Z.log` ends `REHEARSAL PASS` (Step 4.5 runs the new promtool test; Step 8.12 green).
- [ ] **PR merged; CI green on main** (rerun once if a Maven Central stall hits the Backend or Gatling job, #227).
- [ ] **CHANGELOG `[v0.59.1]`** heading carries the ship date.
- [ ] **Git tag + GitHub release** — `git tag v0.59.1 && git push origin v0.59.1`; `gh release create v0.59.1 --generate-notes`; notes lead with "ops-only; enforcement on; no sign-out".
- [ ] **SSH access confirmed** — one session is enough (no host nginx edit).
- [ ] **VM: no shell-exported vars** — `env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'` → 0.
- [ ] **VM: before-values** — rule query (§2), `limit_req_dry_run on`, bundle hash, `docker logs fabt-frontend 2>&1 | grep -c REJECTED_DRY_RUN` (expect 0), 0 alerts, 0 ERROR.

---

## 5. Deploy Steps

### 5.1. Checkout the v0.59.1 tag on the VM

```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.59.1 && git log --oneline -1
```

### 5.2. Verify the window is ops-only

```bash
git diff --stat v0.59.0..v0.59.1 -- backend/src/main/ frontend/ infra/docker/ docker-compose.yml   # expect EMPTY
git diff --stat v0.59.0..v0.59.1 -- deploy/prometheus/ | tail -1                                  # 2 files
```

### 5.3. Validate the rules Prometheus is about to load, with the prod image

```bash
docker run --rm -v "$HOME/finding-a-bed-tonight/deploy/prometheus:/rules:ro" --entrypoint sh prom/prometheus:v2.51.0 \
  -c 'set -e; for f in /rules/*.rules.yml; do promtool check rules "$f"; done; for f in /rules/tests/*.test.yml; do promtool test rules "$f"; done'
# Expect: 7x "SUCCESS: N rules found" and 4x "SUCCESS" (dv-defenses.test.yml is new). A failure here means STOP.
```

### 5.4. Recreate prometheus (full compose chain)

```bash
cd ~/finding-a-bed-tonight
docker compose \
    -f docker-compose.yml \
    -f ~/fabt-secrets/docker-compose.prod.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.43-flyway-ooo.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.44-pgaudit.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.52-oci-anchor.yml \
    --env-file ~/fabt-secrets/.env.prod \
    --profile alerting \
    up -d --force-recreate prometheus
until curl -fsS http://localhost:9090/-/ready >/dev/null 2>&1; do sleep 2; done; echo "prometheus ready"
```

### 5.5. Flip dry-run off in `.env.prod` (one non-secret line; never print the file)

```bash
cp ~/fabt-secrets/.env.prod ~/fabt-secrets/.env.prod.pre-v0.59.1
sed -i 's/^FABT_NGINX_LIMIT_REQ_DRY_RUN=on$/FABT_NGINX_LIMIT_REQ_DRY_RUN=off/' ~/fabt-secrets/.env.prod
grep -c '^FABT_NGINX_LIMIT_REQ_DRY_RUN=off$' ~/fabt-secrets/.env.prod     # 1
grep -nE "^\s*FABT_[A-Z_]*= " ~/fabt-secrets/.env.prod                     # EMPTY
```

### 5.6. Recreate frontend only (env flip; no rebuild, no backend touch)

```bash
docker compose <FULL_CHAIN as in 5.4> --env-file ~/fabt-secrets/.env.prod --profile alerting up -d --force-recreate frontend
until curl -fsS http://localhost:8081/api/v1/version >/dev/null 2>&1; do sleep 1; done; echo "frontend serving"
```

---

## 6. Post-Deploy Gates

### 6.1. The rule loaded with the right query (the #234 deliverable)

```bash
curl -s http://localhost:9090/api/v1/rules | jq -r '.data.groups[].rules[] | select(.name=="FabtDvReferralBurstFromSingleIp") | .query' | grep -o 'fabt_dv_referrals[a-z_]*'   # fabt_dv_referrals_total
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[] | select(.health!="ok")] | length'   # 0
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules] | add | length'                       # 23 (unchanged)
curl -s 'http://localhost:9090/api/v1/query?query=fabt_dv_referrals_total' | jq '.data.result | length'       # >= 0; the series appears after the first DV referral create since backend start
```

### 6.2. Enforcement is on (the step-3 deliverable)

```bash
docker exec fabt-frontend sh -c 'grep -E "^limit_req_dry_run" /etc/nginx/conf.d/00-rate-limit.conf'   # limit_req_dry_run off;
docker exec fabt-frontend nginx -t 2>&1 | tail -1
# Controlled burst FROM THE LAPTOP against the public endpoint (public_api 60r/m burst 20 → the 21st+ fast request is 429):
#   for i in $(seq 1 25); do curl -s -o /dev/null -w '%{http_code} ' https://findabed.org/api/v1/version; done; echo
#   expect a run of 200s then 429s; then the 429 body/headers once:
#   curl -s -D - https://findabed.org/api/v1/version | grep -iE '^(HTTP|Retry-After|Cache-Control)|rate_limited'
docker logs fabt-frontend 2>/dev/null | grep ' lr=' | grep -c 'lr=REJECTED$'                              # >= 1 after the burst
docker logs fabt-frontend 2>&1 | grep -oE 'by zone "[a-z_]+"' | sort | uniq -c                            # public_api attributed
```

### 6.3. Mandatory smoke gate (laptop) — paced, must stay green under enforcement

```bash
cd <laptop checkout>/e2e/playwright
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.59.1.log
# Expect 18/18. A 429 here is now a REAL rejection: read the zone from the container error log before touching numbers.
```

### 6.4. Application untouched; sessions survived

```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.59"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.59.0
docker ps --format '{{.Names}} {{.Status}}' | grep fabt-backend         # Up <unchanged, days>
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 99
```

### 6.5. Frontend bundle UNCHANGED; alerts quiet; TSDB history survived

```bash
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # /assets/index-DXN1LVjb.js
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # 0
curl -s 'http://localhost:9090/api/v1/query?query=count_over_time(up{job=~".+"}[2d])' | jq '.data.result | length'   # > 0
docker logs fabt-backend --since 30m 2>&1 | grep -c '"level":"ERROR"'                 # 0
```

### 6.6. Evidence file closes the dry-run

```bash
echo "step 3 enforced $(date -u +%FT%TZ) (v0.59.1): limit_req_dry_run off; burst test 429 from public_api; smoke 18/18" >> ~/fabt-ops/dry-run/$(date -u +%F).txt
```

---

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Prometheus fails to start / rule `health != ok` | `git checkout v0.59.0 -- deploy/prometheus/` then `--force-recreate prometheus`. Rules are the only change. |
| Legitimate users see 429 (smoke or reports) | Read `docker logs fabt-frontend 2>&1 \| grep 'limiting requests'` for the zone. Immediate relief: `FABT_NGINX_LIMIT_REQ_DRY_RUN=on` in `.env.prod`, `--force-recreate frontend` (back to dry-run, no sign-out). Then tune the single zone's `FABT_NGINX_RATE_*`/`BURST_*` in `.env.prod` and map it in the prod compose frontend block (all have image defaults). |
| Host nginx 502 persists > 30 s after frontend recreate | `docker logs fabt-frontend` (template render error?) then `--force-recreate frontend` again; worst case `docker tag fabt-frontend:v0.58.1-lastgood fabt-frontend:latest` (loses the templates and limiting entirely — last resort). |
| Full rollback | `.env.prod` from `.env.prod.pre-v0.59.1`, `git checkout v0.59.0`, `--force-recreate prometheus frontend`. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.59.1; enforcement on since <time>; rule fixed.
- [ ] Close **#231** (edge tracker): steps 1–3 live. #234 closed by the merge.
- [ ] `/opsx:archive edge-identity-and-rate-limits` in the docs repo (tasks 28/28).
- [ ] Keep the dry-run cron for one more week as an enforcement log (`REJECTED_REAL` count now meaningful), then remove it.
- [ ] Tree-shake image tags ≥24 h after (none new this release).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## Execution record — 2026-12-12 19:11–20:20Z

- Rehearsal `logs/rehearsal-v0.59.1-run1-20261212T1924Z.log` PASS (promtool 4 test files, Step 8.12 green). PR #239 merged 86789ad; the E2E job on main failed once on an empty `backend.log` after 90 s (Maven Central stall, #227 fourth occurrence) and passed on re-run. Tag + release 20:0xZ.
- §5.1–5.4: checkout, window empty for app paths, promtool 11× SUCCESS with the prod image, prometheus ready after 4 s. §6.1: rule query `fabt_dv_referrals_total`; all 23 rules `health=ok` after the first evaluation (seconds after start they read `unknown`, expected). TSDB history intact.
- §5.5–5.6 at 20:12:29Z: `.env.prod` flipped by targeted `sed`, frontend serving 2 s after recreate, backend untouched (Up 3 days). §6.2: burst from the laptop → request 25 of 26 = 429 with JSON body, `Retry-After: 1`, `Cache-Control: no-store`, security headers; container log `lr=REJECTED` ×2 attributed to `public_api`. §6.3 smoke 18/18. §6.4/6.5 unchanged as expected; 0 alerts, 0 ERROR.
- Found: the snapshot script's `REJECTED_REAL` grep was anchored (`lr=REJECTED$`) but `lr=` is not the last field; fixed on the VM and in `scripts/ops/dry-run-snapshot.sh` (this commit). Observed 56 real `DELAYED` on `api_global` during the smoke (millisecond page-load bursts; by design).

## Related changes

- OpenSpec `edge-identity-and-rate-limits` (docs repo) — steps 1 (v0.59.0, 2026-12-07), 2 (2026-12-08), 3 (this release). #231.
- **#234** (PR #238) — the alert fix. **#227** — Maven Central stalls on main runs. **#209** — housekeeping, iptables bridge-name hazard (do not pin the subnet yet).
- `docs/oracle-update-notes-v0.59.0.md`, `docs/oracle-update-notes-v0.57.6.md` (ops-only precedent).
