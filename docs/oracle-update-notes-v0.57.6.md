# Deploy Runbook — v0.57.6 (ops-only: Prometheus alert rules)

**Release class:** Ops-only — Prometheus rule file change + `--force-recreate prometheus`. No backend or frontend rebuild, no Flyway, no env vars, no static content, no compose change. `backend/pom.xml` stays at `0.57.5` (the running JAR is unchanged); the git tag `v0.57.6` is the deploy reference, per the v0.55.1 ops-only precedent.
**From:** `v0.57.5` LIVE since 2026-11-28 (backend + frontend rebuilt from tag; Flyway HWM V98; kernel 1068).
**To:** `v0.57.6` — `deploy/prometheus/phase-c-cache-isolation.rules.yml`: new `FabtPhaseCCacheNoHitsUnderLoad` (primary, TTL-derived floor), `FabtPhaseCCacheHitRateCollapse` retained behind a ≥200-gets sample floor; promtool unit tests in CI + rehearsal Step 4.5 (issue #201, PR #213).

> **Why.** `FabtPhaseCCacheHitRateCollapse` was active **193 of the 720 hours** before 2026-11-28 with no regression behind any firing: ~12 gets/hour against a 60 s L1 TTL is a structural 0% hit rate, and post-deploy smoke bursts set the 7-day baseline at 0.3%. A warning that is on a quarter of the month trains the operator to ignore the mailbox. See `docs/security/phase-c-cache-isolation-runbook.md` "Alert 3".

> **Steps inherited from v0.57.5** (`docs/oracle-update-notes-v0.57.5.md`) and reduced to the Prometheus-only path. The rule directory is a bind mount (`~/finding-a-bed-tonight/deploy/prometheus` → `/etc/prometheus/rules`, verified on the VM 2026-11-28), so `git checkout` of the tag puts the new file in place and **`--force-recreate prometheus`** is what makes it load (`feedback_bind_mount_inode_pitfall.md`; `/-/reload` is not sufficient after a checkout).

---

## What's new in v0.57.6 (one-paragraph summary)

One rule file, eight promtool unit cases, one rehearsal step, one CI job, one runbook section. Diff window `v0.57.5..v0.57.6`: `deploy/prometheus/` (rules + `tests/`), `scripts/deploy-rehearsal.sh` (Step 4.5), `.github/workflows/ci.yml` (`prometheus-rules` job), `docs/security/phase-c-cache-isolation-runbook.md`, CHANGELOG, this runbook. Nothing under `backend/src`, `frontend/`, `infra/docker/`, or the migration directory.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_bind_mount_inode_pitfall.md
    # why-cited: the rules dir is a bind mount; a git checkout on the VM requires --force-recreate prometheus, not /-/reload
  - file: feedback_runbook_compose_chain.md
    # why-cited: recreate uses the full 5-file chain + --profile alerting even for a single service (prometheus is under the alerting profile)
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: --force-recreate is the step that actually applies the change; no image build in this release
  - file: feedback_demotier_alert_traffic_floor.md
    # why-cited: the false-positive mechanism this release fixes; refined 2026-11-28 with the TTL-derived and sample-size floor forms
  - file: project_phase_c_cache_alert_followup.md
    # why-cited: the April 'option A' (1 req/s floor) decision this release supersedes — 1 req/s is 300x observed traffic and would have disabled the alert
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: compose dry-render goes to a file; no cat/grep of .env.prod or the rendered alertmanager.yml
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: container name, mount paths, loaded rule names and the compose override list below were read from the VM 2026-11-28
  - file: feedback_verify_doc_facts_against_source.md
    # why-cited: rule names, metric names (fabt_cache_get_total / fabt_cache_put_total), TTL default (CaffeineCacheService l1-ttl-seconds=60) read from source
  - file: feedback_release_after_scans.md
    # why-cited: tag only after PR #213 CI is green, including the new prometheus-rules job
  - file: project_live_deployment_status.md
    # why-cited: v0.57.5 live state is the From; prometheus container prom/prometheus:v2.51.0 up since the v0.57.5 recreate
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # why-cited: rehearsal is the gate (<=72 h); Step 4.5 (promtool) is new in this window and must show green
  - file: feedback_no_ssh_tunnels.md
    # why-cited: share, don't execute, any tunnel needed to view Prometheus/Alertmanager UIs
  - file: feedback_deploy_old_jars.md
    not-applicable: no backend build in this release (pom stays 0.57.5)
  - file: feedback_stale_sw_on_deploy.md
    not-applicable: frontend not rebuilt; bundle hash must NOT change (§6.5)
  - file: feedback_smoke_spec_default_target.md
    not-applicable: no application change; smoke suite not required (a single /health + /version check suffices, §6.4)
  - file: feedback_alertmanager_template_funcs.md
    not-applicable: alertmanager.yml.tmpl unchanged; alertmanager not recreated
  - file: feedback_pgaudit_include_dir_existing_volume.md
    not-applicable: postgres not recreated
  - file: feedback_flyway_immutable_after_apply.md
    not-applicable: no migrations in window (HWM stays V98)
```

---

## 2. Scope & Non-Scope

**Deploying:** v0.57.6 — Prometheus alert-rule change only.

**From:** `v0.57.5`. Confirm just before deploy (on the VM):

```bash
cd ~/finding-a-bed-tonight && git describe --tags --always          # expect v0.57.5
docker ps --format '{{.Names}} {{.Image}}' | grep prometheus        # expect finding-a-bed-tonight-prometheus-1 prom/prometheus:v2.51.0
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[] | select(.name=="fabt_phase_c_cache_isolation") | .rules[].name]'
# expect 4 names, incl. FabtPhaseCCacheHitRateCollapse and NOT FabtPhaseCCacheNoHitsUnderLoad
```

**To:** `v0.57.6`. Same containers, same images. Phase C group has **5** rules.

**What does NOT change:**

- **Backend / frontend** — not rebuilt, not recreated. `/api/v1/version` stays `{"version":"0.57"}`; `/actuator/info` build.version stays `0.57.5`. Frontend bundle hash must be identical before and after (§6.5).
- **Postgres / pgaudit / alertmanager / otel / jaeger / grafana** — not touched.
- **Flyway schema** — no migrations. HWM **V98**.
- **`~/fabt-secrets/`** — `.env.prod` and the 4 compose override files untouched.
- **`prometheus.yml`** — unchanged (`rule_files: /etc/prometheus/rules/*.rules.yml` already globs the directory). Only a file *inside* the mounted rules directory changes.
- **TSDB** — the `/prometheus` data volume is a named volume; a recreate keeps history (the 7-day baseline the retained rule uses survives). §6.3 asserts it.

**Also in the window, operator-side only:** rehearsal Step 4.5, CI `prometheus-rules` job, `deploy/prometheus/tests/`, runbook Alert 3 rewrite. Issue #214 (metric sources for plan items 18/19) is split out and NOT in this release.

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` | no source / pom change | ☐ | ☐ |
| `frontend` | no source change | ☐ | ☐ |
| `prometheus` | `deploy/prometheus/phase-c-cache-isolation.rules.yml` changed; bind-mounted dir | ☑ | ☑ — `--force-recreate prometheus` |
| `alertmanager` | `deploy/alertmanager/` unchanged | ☐ | ☐ |
| `postgres` | `pgaudit.conf` unchanged | ☐ | ☐ |
| Host `nginx` | unchanged | ☐ | ☐ |

> Recreating prometheus alone has no user-facing window: nothing proxies through it. Alertmanager keeps running; the ~15 s of missing scrapes during the restart show as a gap, not an alert (`up` rules have `for:` clauses longer than that).

---

## 4. Pre-Deploy Gates

**Pre-flight (cheap):**

- [ ] **SSH access confirmed** — `ssh -i ~/.ssh/fabt-oracle ubuntu@<VM> 'uptime'`. (`feedback_no_ssh_tunnels.md`)
- [ ] **PR #213 merged and CI green on main** — `gh run list --branch main --limit 3`; the run must include the new `Prometheus rules (promtool check + unit tests)` job green. (`feedback_release_after_scans.md`)
- [ ] **pom NOT bumped** — `grep -m1 -E '^    <version>' backend/pom.xml` → `0.57.5`. This release is ops-only; a bump here would be a mistake (v0.55.1 precedent).
- [ ] **CHANGELOG** — `[v0.57.6]` heading present with "Release class: ops-only" and the ship date.

**Local verification:**

- [ ] **promtool check + unit tests pass locally** — `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/deploy/prometheus:/rules:ro" --entrypoint sh prom/prometheus:v2.51.0 -c 'for f in /rules/*.rules.yml; do promtool check rules "$f"; done; for f in /rules/tests/*.test.yml; do promtool test rules "$f"; done'` → every file `SUCCESS`. (On Linux drop `MSYS_NO_PATHCONV=1` and use `$PWD`.)
- [ ] **Local dev stack STOPPED before rehearsal** — `./dev-start.sh stop` (port 5432 clash, observed 2026-11-28).
- [ ] **Rehearsal green ≤72 h** — `make rehearse-deploy` → `REHEARSAL PASS`, with Step 4.5 reporting `promtool check rules: all 6 rule files valid` and `promtool test rules: 2 test files passed`. Run the rehearsal **from the branch/tag being shipped** — a `git checkout` of another branch mid-run removes branch-only files from the bind-mounted tree and fails Step 4.5 with `path ... does not exist` (self-inflicted on 2026-11-28 run 1).

**Public-artifact gates (publish — only after the above):**

- [ ] **Git tag + GitHub release** — `git tag v0.57.6 && git push origin v0.57.6`; `gh release create v0.57.6 --generate-notes`; edit the notes to say "ops-only: Prometheus alert rules; no application change; pom stays 0.57.5". Verify `gh release view v0.57.6`.

**VM-side gates (inside the SSH session):**

- [ ] **No pg_dump needed** — no DB change in this release. (Record that the decision was conscious; do not skip silently.)
- [ ] **Compose dry-render** — `docker compose <FULL_CHAIN> --env-file ~/fabt-secrets/.env.prod --profile alerting config > /tmp/v0.57.6-config.rendered.yml`; `diff /tmp/v0.57.5-config.rendered.yml /tmp/v0.57.6-config.rendered.yml` if the earlier file exists → expect **no diff** (the rule file is not part of the compose render). Never `cat` the rendered file. (`feedback_never_print_rendered_secrets.md`)
- [ ] **Env-var trailing-space lint** — `grep -nE "^FABT_[A-Z_]*= " ~/fabt-secrets/.env.prod` → no output.
- [ ] **No shell-exported FABT_ vars** — `env | grep -c '^FABT_'` → `0` (compose precedence: exported vars beat `--env-file`; lesson from the 2026-11-28 DB-rotation drill).
- [ ] **Record before-values** — rule-file hash `sha256sum deploy/prometheus/phase-c-cache-isolation.rules.yml | cut -c1-12` (expect `6127458868d2` at v0.57.5); frontend bundle `curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'`; Alertmanager active count `curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length`.

---

## 5. Deploy Steps

### 5.1. Checkout the v0.57.6 tag on the VM

```bash
cd ~/finding-a-bed-tonight
git fetch origin --tags
git checkout v0.57.6
git log --oneline -1
# Expect: HEAD is the v0.57.6-tagged commit (detached HEAD is correct). Do NOT git pull main.
```

### 5.2. Verify the window is Prometheus-only

```bash
git diff --stat v0.57.5..v0.57.6 -- backend/src frontend/ infra/docker/ docker-compose.yml prometheus.yml   # expect EMPTY
git diff --stat v0.57.5..v0.57.6 -- deploy/prometheus/                                                   # expect the rules file + tests/
sha256sum deploy/prometheus/phase-c-cache-isolation.rules.yml | cut -c1-12                               # expect != 6127458868d2
```

### 5.3. Validate the file Prometheus is about to load, on the VM, with the prod image

```bash
docker run --rm -v "$HOME/finding-a-bed-tonight/deploy/prometheus:/rules:ro" --entrypoint sh prom/prometheus:v2.51.0 \
  -c 'set -e; for f in /rules/*.rules.yml; do promtool check rules "$f"; done; for f in /rules/tests/*.test.yml; do promtool test rules "$f"; done'
# Expect: 6x "SUCCESS: N rules found" (phase-c shows 5) and 2x "SUCCESS" for the unit tests.
# A failure here means STOP — do not recreate; the container would start with the group dropped.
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
    up -d --force-recreate --no-deps prometheus
```

> `--no-deps` keeps compose from touching anything prometheus depends on. All 4 override files + `--profile alerting` are still required so the rendered service definition is the one that is running (`feedback_runbook_compose_chain.md`).

### 5.5. Wait for readiness

```bash
until curl -fsS http://localhost:9090/-/ready >/dev/null 2>&1; do echo "waiting for prometheus..."; sleep 2; done
docker logs finding-a-bed-tonight-prometheus-1 --since 2m 2>&1 | grep -iE 'error|rule' | head
# Expect: "Loading configuration file" / "Completed loading of configuration file" and NO "error loading rule" lines.
```

---

## 6. Post-Deploy Gates

### 6.1. The rules loaded (the actual deliverable)

```bash
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[] | select(.name=="fabt_phase_c_cache_isolation") | .rules[].name]'
# expect 5 names including "FabtPhaseCCacheNoHitsUnderLoad" and "FabtPhaseCCacheHitRateCollapse"
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[] | select(.health!="ok")] | length'   # expect 0
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules] | add | length'                       # expect 21 (was 20)
```

### 6.2. Both cache rules evaluate quiet on real prod traffic

```bash
curl -s http://localhost:9090/api/v1/alerts | jq '[.data.alerts[] | select(.labels.alertname|test("FabtPhaseCCache"))]'   # expect []
# Sanity on the inputs the floors use (expect ~12 gets/hour on shelter-availability):
curl -s 'http://localhost:9090/api/v1/query?query=sum%20by%20(cache)%20(increase(fabt_cache_get_total%7Benv%3D%22prod%22%7D%5B1h%5D))' | jq -r '.data.result[] | "\(.metric.cache) \(.value[1])"'
```

Re-check 35 minutes later (both rules have `for: 30m`): the alerts list is still empty.

### 6.3. TSDB history survived the recreate

```bash
curl -s 'http://localhost:9090/api/v1/query?query=count_over_time(up%7Bjob%3D%22fabt-backend%22%7D%5B7d%5D)' | jq -r '.data.result[0].value[1]'
# expect a number in the tens of thousands (7 days of 15 s scrapes ≈ 40k), not a few dozen
```

### 6.4. Application untouched

```bash
curl -s https://findabed.org/api/v1/version                             # {"version":"0.57"}
curl -sf http://localhost:9091/actuator/health | jq -r .status           # UP
docker ps --format '{{.Names}} {{.Status}}' | grep -E 'fabt-(backend|frontend)'   # both "Up N hours" — NOT recreated
```

### 6.5. Frontend bundle hash UNCHANGED

```bash
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'   # must equal the §4 before-value
```

### 6.6. Alertmanager quiet and still receiving

```bash
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # expect 0
curl -s http://localhost:9090/api/v1/alertmanagers | jq '.data.activeAlertmanagers | length'   # expect 1
```

---

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| §5.3 promtool fails on the VM | Do not recreate. `git checkout v0.57.5`; fix forward on a branch. Nothing is running the new file yet. |
| Prometheus not ready after 60 s, or "error loading rule" in logs | `git checkout v0.57.5` then re-run §5.4. Prometheus with a bad rule file still starts but drops the group — §6.1 catches that; treat a dropped group as a rollback trigger. |
| §6.1 shows 4 rules (old file still loaded) | Inode pitfall: the recreate did not happen. Confirm `docker inspect finding-a-bed-tonight-prometheus-1 --format '{{.Created}}'` is recent; re-run §5.4 with `--force-recreate`. |
| §6.3 returns a small number | Data volume was not re-attached. STOP; `docker volume ls | grep prometheus`; compare with the volume path from `docker inspect` before the recreate. Do not proceed to housekeeping. |
| New rule fires within the first hour | Read the inputs (§6.2 query). If gets ≥300/h with zero hits, the alert is correct and the cache is broken — triage per Phase C runbook Alert 3. If gets <300/h and it fired, the rule is wrong: roll back the file and reopen #201. |
| Full rollback | `git checkout v0.57.5` + §5.4. No images, no DB, no env involved. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.57.6 ops-only; prometheus recreated (timestamp); Phase C group = 5 rules; images unchanged.
- [ ] Close **#201** with the §6.1 output pasted (rule names only, no secrets); leave **#214** open for the metric sources.
- [ ] CHANGELOG `[v0.57.6]` — heading has the ship date.
- [ ] `project_phase_c_cache_alert_followup.md` already marked RESOLVED; `feedback_demotier_alert_traffic_floor.md` refinement already recorded.
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.
- [ ] After 7 days: `count_over_time(ALERTS{alertname=~"FabtPhaseCCache.*",alertstate="firing"}[7d])` → expect no result. If it fired, the data behind it goes into #201's post-mortem comment.

---

## Related changes

- **PR #213** — rules + tests + Step 4.5 + CI job + runbook (issue #201)
- **Issue #214** — metric sources for secret-rotation-plan §7 items 18/19 (split from #201)
