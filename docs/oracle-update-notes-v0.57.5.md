# Deploy Runbook — v0.57.5 (hotfix)

**Release class:** Hotfix — backend rebuild + frontend rebuild (bundle hash WILL change). No Flyway, no env vars, no static content.
**From:** `v0.57.5` LIVE since 2026-11-28 18:40Z (backend `d102d332fd3e`, frontend `f39ab6f07eea`).
**To:** `v0.57.5` — `Vary: Authorization` on the anonymous `contact-info` response + frontend `no-cache` revalidation, closing the browser-cache hole that left the DV-policy `mailto:` gate inert for users who came through the login page (CHANGELOG [v0.57.5]).

> **Why a same-day hotfix.** v0.57.5 §6.4 passed at the API and failed in the browser. The gate is the
> Casey-veto safety condition for DV-policy tenants; leaving it defeated by a cache header is not acceptable
> overnight. The change is two headers' worth of backend + one fetch option; the risk is the deploy itself,
> which is the same shape as 2 hours earlier.

> **Steps inherited from v0.57.5** (`docs/oracle-update-notes-v0.57.5.md`). Differences: frontend bundle
> hash is EXPECTED to change (§6.5 inverted); §5.7 static content NOT needed; §6.4 adds the real-browser
> proof (`feedback-link-discipline.spec.ts` §6.4 run against prod) as the gate.

---

## What's new in v0.57.5 (one-paragraph summary)

`ContactInfoController` adds `Vary: Authorization` to the anonymous 200 (it already had it on the
authenticated 200); `ContactInfoContext` requests `/api/v1/public/contact-info` with `cache: 'no-cache'`;
`api.get()` accepts a `RequestCache`; `ContactInfoControllerTest.unauthedCacheHeaders` asserts the new
header; a real-flow Playwright regression test (no mocks, fresh context, UI login) asserts the footer is
`mailto:` on a DV-policy tenant. Diff window `v0.57.5..v0.57.5`: 5 source files + pom + CHANGELOG + this runbook.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache + --force-recreate; three no-op traps documented
  - file: feedback_runbook_compose_chain.md
    # why-cited: all 4 override files required or postgres recreates without pgaudit (v0.50 crash loop)
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: no cat/grep on .env.prod or alertmanager.yml — structural checks only
  - file: feedback_smoke_spec_default_target.md
    # why-cited: post-deploy Playwright smoke must use FABT_BASE_URL override against findabed.org
  - file: project_live_deployment_status.md
    # why-cited: prod state verified 2026-11-28 — v0.57.2 backend, July frontend, Flyway V98, 4-file chain, kernel 1068
  - file: feedback_release_after_scans.md
    # why-cited: do not tag/publish until all CI green — incl. the now-honest Karate canary (#192)
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: container names, image ids and compose chain below were read from the VM 2026-11-28; re-verify at deploy time
  - file: feedback_deploy_old_jars.md
    # why-cited: mvn clean is mandatory before docker build (exactly one *-0.57.5.jar)
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: frontend bundle hash is expected UNCHANGED; if it changes, old SW may serve stale JS
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: 50+ stale fabt-* image tags (v0.42..v0.57) on the VM — §8 tree-shake overdue
  - file: feedback_verify_doc_facts_against_source.md
    # why-cited: field name tenant.dvPolicyEnabled + ContactInfoContext.tsx:130 behaviour read from source 2026-11-28
  - file: feedback_deploy_rehearsal_lessons.md
    # why-cited: last green rehearsal 2026-05-31 — six months stale; expect first-run harness drift
  - file: feedback_no_ssh_tunnels.md
    # why-cited: share, don't execute, any tunnel needed for Alertmanager/Grafana checks
  - file: feedback_bind_mount_inode_pitfall.md
    not-applicable: prometheus.yml / alertmanager.yml not touched in this window (git diff v0.57.2..HEAD -- deploy/prometheus deploy/alertmanager is empty)
  - file: feedback_alertmanager_template_funcs.md
    not-applicable: alertmanager template unchanged
  - file: feedback_pgaudit_include_dir_existing_volume.md
    not-applicable: pgaudit.conf unchanged; postgres not recreated
  - file: feedback_flyway_immutable_after_apply.md
    not-applicable: no migrations in window (HWM stays V98)
  - file: feedback_platform_login_via_ssh_tunnel.md
    not-applicable: no platform-operator action required for this deploy
```

---

## 2. Scope & Non-Scope

**Deploying:** v0.57.5 — hotfix for the DV-policy mailto gate (cache headers + frontend revalidation).

**From:** `v0.57.5`. Confirm just before deploy:

```bash
curl -s https://findabed.org/api/v1/version
# expect: {"version":"0.57"}  (major.minor only; patch via §6.2)
```

**To:** `v0.57.5`. Backend JAR `*-0.57.5.jar`. `/api/v1/version` still returns `"0.57"` (same major.minor) — correct, not a failure.

**What does NOT change:**

- **Frontend source** — CHANGES (`services/api.ts`, `contact/ContactInfoContext.tsx`). Rebuild required; served bundle hash WILL change (§6.5). Service-worker staleness is possible for returning users (`feedback_stale_sw_on_deploy.md`).
- **Postgres / pgaudit** — no restart; no compose change.
- **Flyway schema** — no new migrations (`git diff v0.57.4..v0.57.5 -- backend/src/main/resources/db/migration/` empty). HWM stays **V98** (verified on VM 2026-11-28 18:40Z post-v0.57.5).
- **`~/fabt-secrets/`** — `.env.prod` and the 4 compose override files untouched. No new env vars in this window (rehearsal Step 8.2 confirms).
- **FORCE RLS posture** — unchanged.
- **Static content** — no change this release (landing page shipped in v0.57.5).

**Also in the window, operator-side only:** `scripts/ci/check-runbook-consulted-memories.sh` + workflow (#181); `docs/operations/runbooks/oracle-vm-kernel-reboot.md` (#185, run #2 executed 2026-11-28 → PR #189 adds v3.2).

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` | JAR rebuilt with 0.57.5 pom + `ContactInfoController.java` Vary change | ☑ | ☑ — `--force-recreate backend` |
| `frontend` | Source changed (api.ts, ContactInfoContext.tsx) — rebuild + recreate | ☑ | ☑ — `--force-recreate frontend` |
| `prometheus` | `deploy/prometheus/` unchanged in window | ☐ | ☐ |
| `alertmanager` | `deploy/alertmanager/` unchanged in window | ☐ | ☐ |
| `postgres` | `pgaudit.conf` unchanged | ☐ | ☐ |
| Host `nginx` | unchanged | ☐ | ☐ |

> **Recreate order / 502 window:** `~/fabt-secrets/docker-compose.prod.yml` declares list-form `depends_on: [- backend]` for frontend (verified 2026-05-10; re-verify line numbers at deploy). Expect ~10-30 s of host-nginx 502 after recreate until backend health is UP. §5.6 waits for it.

---

## 4. Pre-Deploy Gates

**Pre-flight (cheap):**

- [ ] **SSH access confirmed** — `ssh -i ~/.ssh/fabt-oracle ubuntu@<VM> 'uptime'`. (`feedback_no_ssh_tunnels.md`)
- [ ] **CI green on main** — `gh run list --branch main --limit 3`. Includes the per-scenario Karate reporting once #192 merges — a red canary is a real failure, not noise. (`feedback_release_after_scans.md`, `feedback_no_dismissing_failures.md`)
- [ ] **`backend/pom.xml` bumped to 0.57.5** — `grep -m1 -E '^    <version>' backend/pom.xml` → `0.57.5`. Runnable assertion (v0.57.0 abort cause #1). Commit on main before tagging.
- [ ] **CHANGELOG** — `[v0.57.5]` heading flipped from "planned (drafted 2026-05-12)" to the ship date, with an explicit line: *"Frontend portion deployed out-of-band 2026-07-19 from main@3c02372 without a runbook; this release tags it retroactively."*
- [ ] **DV-gate precondition on prod (pre-state record)** — authenticate as a DV-policy-on tenant user and `GET /api/v1/public/contact-info`; record that `tenant.dvPolicyEnabled` is **absent** pre-deploy. This is the before-value for §6.4.

**Local build verification:**

- [ ] **mvn clean** — `mvn -B -DskipTests clean package -q`; `find backend/target -maxdepth 1 -name '*-0.57.5.jar' -not -name '*.original'` → exactly 1. (`feedback_deploy_old_jars.md`)
- [ ] **Local dev stack STOPPED before rehearsal** — `./dev-start.sh stop`. The rehearsal postgres inherits `5432:5432` from the base compose (the overlay only remaps backend/frontend/prometheus/alertmanager/mailpit), so a running dev stack fails Step 7 with `Bind for 0.0.0.0:5432 failed: port is already allocated` (observed 2026-11-28).
- [ ] **Rehearsal green ≤72 h** — `make rehearse-deploy` → `REHEARSAL PASS`. Last green was **2026-05-31**; expect harness drift on first run (runner/Docker/Playwright versions moved — see #191's ubuntu-24.04 pin). Steps 8.1 (version-match) and 8.2 (env-passthrough) must fire green. If #187 is merged, Step 8.9 (SMTP drill) runs too and opens the 72 h SMTP-rotation window per `docs/operations/secret-rotation-plan.md §0`. (`feedback_rehearsal_must_test_new_env_vars.md`, `feedback_deploy_rehearsal_lessons.md`)

**Public-artifact gates (publish — only after the above):**

- [ ] **Git tag + GitHub release** — `git tag v0.57.5 && git push origin v0.57.5`; `gh release create v0.57.5 --generate-notes`; edit the notes to state the July frontend fact. Verify `gh release view v0.57.5`.

**VM-side gates (inside the SSH session):**

- [ ] **pg_dump backup** — `docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.57.5-$(date -u +%Y%m%d-%H%M%S).dump`
- [ ] **Compose dry-render** — `docker compose <FULL_CHAIN> --env-file ~/fabt-secrets/.env.prod config > /tmp/v0.57.5-config.rendered.yml`; diff vs `/tmp/v0.57.2-config.rendered.yml` if present. Expect no diff beyond image tags.
- [ ] **Env-var trailing-space lint** — `grep -nE "^FABT_[A-Z_]*= " ~/fabt-secrets/.env.prod` → no output. (v0.49 issue #1)
- [ ] **Record the live frontend bundle hash (before-value for §6.5)** — `curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'` → expect `/assets/index-D9P_KcK4.js` (observed 2026-11-28). Save it.
- [ ] **`-lastgood` tags** — `docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' | grep -E 'fabt-(backend|frontend):(latest|v0\.57\.2|pre-v0\.57-cvefix-jul19-lastgood)$'`. Expect: `fabt-backend:latest` == `fabt-backend:v0.57.2` == `7190d491fe84`; `fabt-frontend:latest` == `1c6c3ddea10f` (July build). If IDs differ from these, STOP and investigate drift before snapshotting.

---

## 5. Deploy Steps

### 5.1. Preserve last-good image tags

```bash
docker tag fabt-backend:latest  fabt-backend:v0.57.4-lastgood     # expect id d102d332fd3e
docker tag fabt-frontend:latest fabt-frontend:v0.57.4-lastgood    # expect id f39ab6f07eea
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' | grep -E 'v0\.57\.4-lastgood '
```

### 5.2. Checkout the v0.57.5 tag on the VM

```bash
cd ~/finding-a-bed-tonight
git fetch origin --tags
git checkout v0.57.5
git log --oneline -1
# Expect: HEAD is the v0.57.5-tagged commit (detached HEAD is correct). Do NOT git pull main.
```

### 5.3. Verify no migration / no Dockerfile / no env change

```bash
git diff v0.57.4..v0.57.5 -- backend/src/main/resources/db/migration/ | head -3   # expect empty
git diff v0.57.4..v0.57.5 -- infra/docker/                              | head -3   # expect empty
git diff v0.57.4..v0.57.5 --stat -- frontend/src/ frontend/index.html frontend/package.json
# expect: the #183 + #186 + #188 files — these are ALREADY LIVE; listing them here is a reminder, not a surprise
```

### 5.4a. Backend rebuild (clean + no-cache)

```bash
cd ~/finding-a-bed-tonight
mvn -B -DskipTests clean package -q
ls -la backend/target/*.jar            # expect exactly one *-0.57.5.jar (+ .original)
docker build --no-cache -f infra/docker/Dockerfile.backend \
    -t fabt-backend:v0.57.5 -t fabt-backend:latest .
docker images | grep fabt-backend:v0.57.5
```

### 5.4b. Frontend rebuild from the tag (provenance)

```bash
docker build --no-cache -f infra/docker/Dockerfile.frontend \
    -t fabt-frontend:v0.57.5 -t fabt-frontend:latest .
docker images | grep fabt-frontend:v0.57.5
```

> **Why rebuild when the source is identical to what is live?** The live
> frontend image was built from an untagged commit with no record. Rebuilding
> from the tag makes image ↔ tag ↔ release traceable again. §6.5 asserts the
> served bundle hash did not change, which is the proof the rebuild was a
> no-op for users (and that no SW cache-bust is needed).

### 5.5. Recreate backend + frontend (full compose chain)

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
    up -d --force-recreate backend frontend
```

> All 4 override files + `--profile alerting`, per `feedback_runbook_compose_chain.md` and the v0.57.2 runbook §5.5 rationale.

### 5.6. Wait for backend readiness

```bash
until curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"'; do
    echo "waiting for backend..."; sleep 3
done
echo "backend is UP"
```


---

## 6. Post-Deploy Gates

### 6.1. Mandatory smoke gate

```bash
cd ~/finding-a-bed-tonight/e2e/playwright
FABT_BASE_URL=https://findabed.org npx playwright test \
    --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --trace on --retries=1 post-deploy-smoke \
    2>&1 | tee ../../logs/post-deploy-smoke-v0.57.5.log
# Expect 15/15 on prod (tests 4 + 12 run on findabed.org; they skip only off-prod).
```

> **Runner note:** if this is executed on the VM, check `npx playwright --version` vs the pinned `@playwright/test` (lockfile 1.58.2) and the VM's Ubuntu. Playwright added Ubuntu 26.04 support in 1.61; the VM is 22.04 and unaffected, but a laptop on 26.04 would need ≥1.61.

### 6.2. Version check (patch level)

```bash
curl -s https://findabed.org/api/v1/version                         # {"version":"0.57"} — unchanged, correct
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'   # on the VM: 0.57.5
```

### 6.3. Flyway HWM (UNCHANGED)

```bash
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc \
  "SELECT version, description, success FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 3;"
# expect top row V98, success=t
```

### 6.4. DV-policy gate is live (archived issue-reporting-feedback task 9.2)

Backend proof — authenticated contact-info now carries the flag:

```bash
# From the VM or laptop. Login needs tenantSlug + email + password (see project_live_demo_seed_inventory.md).
# dev-coc-east (Pamlico Sound CoC demo) has DV-policy ON per project_live_deployment_status.md;
# seed logins use the shared demo password (reference_demo_seed_credentials.md). Prod's
# DemoGuardFilter may rate-limit or deny API logins — if 403, do the UI proof below instead.
TOK=$(curl -s -H 'Content-Type: application/json' \
  -d '{"tenantSlug":"dev-coc-east","email":"coordinator@pamlico.fabt.org","password":"<demo seed pw>"}' \
  https://findabed.org/api/v1/auth/login | jq -r .accessToken)
curl -s -H "Authorization: Bearer $TOK" https://findabed.org/api/v1/public/contact-info | jq .tenant
# expect: {"slug": "...", "email": ..., "dvPolicyEnabled": true}
# Unauthenticated regression: curl -s https://findabed.org/api/v1/public/contact-info | jq 'has("tenant")'  → false
```

Real-browser gate (the one v0.57.4 failed) — from the operator laptop, fresh browser context, no mocks:

```bash
cd e2e/playwright && BASE_URL=https://findabed.org npx playwright test tests/feedback-link-discipline.spec.ts \
    -g "real login flow" --project=chromium --reporter=list --retries=0
# expect: 1 passed. (Was red against v0.57.4: href https://github.com/... with target=_blank.)
# Note the test logs in as outreach@dev.fabt.org on dev-coc; on prod, substitute a DV-policy-on tenant
# user via env if the spec is parameterized later; until then, the UI proof below covers prod tenants.
```

Also check the anonymous response header: `curl -sD - -o /dev/null https://findabed.org/api/v1/public/contact-info | grep -i vary` → must include `Authorization`.

UI proof — in an **incognito** window, log in to a DV-policy-on tenant, scroll to the footer: "Report a Problem" `href` must start with `mailto:` and the mobile kebab "Help" item must be the same `mailto:`. On the unauthenticated landing page the three GitHub links remain (by design).

### 6.5. Frontend bundle hash CHANGED (expected)

```bash
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'
# expect: NOT /assets/index-D9P_KcK4.js (that was v0.57.0..v0.57.4). A changed hash is the proof the new
# frontend shipped. Returning users may hold the old SW-cached bundle briefly (feedback_stale_sw_on_deploy.md).
```

### 6.6. Alerts quiet

```bash
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # on the VM; expect 0
```

---

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker tag fabt-backend:v0.57.2-lastgood fabt-backend:latest`; re-run §5.5. No DB rollback (no migrations). |
| `/actuator/info` still `0.57.2` | `:latest` not refreshed — re-check §5.4a output; re-run §5.5 with explicit `fabt-backend:v0.57.5`. |
| §6.4 `tenant` block missing for an authed call | Backend did not ship #183. Confirm JAR version; confirm the login was tenant-scoped (platform JWTs have no tenant). |
| §6.5 bundle hash changed | Not a rollback trigger by itself. Verify the diff is explainable; clear site data in test browser. If the UI is broken: `docker tag fabt-frontend:jul19-main-3c02372-lastgood fabt-frontend:latest`; `--force-recreate frontend`. |
| Host nginx 502 after recreate | Re-run `--force-recreate frontend`. |
| Full rollback | Both retags above, then §5.5 with `--force-recreate backend frontend`. DB at V98 is compatible with v0.57.2. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — version v0.57.5, both images rebuilt from tag, split-deploy note CLOSED, DV gate live.
- [ ] CHANGELOG `[v0.57.5]` — "planned" → shipped date; the July-19 disclosure line present.
- [ ] Archived `issue-reporting-feedback` tasks 10.1 / 10.2 (memory + MEMORY.md) and start the 11.x 7-day mailto observation window.
- [ ] Tree-shake image tags ≥24 h after deploy — keep `v0.57.5`, `v0.57.2-lastgood`, `jul19-main-3c02372-lastgood`; prune the v0.42..v0.57.1 set (`feedback_cleanup_old_artifacts.md`).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.
- [ ] If #187 merged and Step 8.9 was green in the rehearsal: the 72 h SMTP-rotation window is open — proceed to `rotate-smtp-password.md` (plan §7 item 3, not yet written) or record the window as missed.

---

## Related changes

- **PR #183** `b62e895` — issue-reporting-feedback backend + frontend (frontend half live since 2026-07-19)
- **PR #186** `9d5718a`, **PR #188** `3c02372` — npm CVE sweeps (live since 2026-07-19)
- **PR #181** `d9bead4` — ci-runbook-consulted-check; **PR #182** `828be4b` — FOR-DEVELOPERS; **PR #185** `f12b131` — kernel-reboot runbook v3.1
- **v0.57.5 hotfix PR** — ContactInfoController Vary + frontend no-cache + regression test (SHA at tag time)
- **PR #191** `7542c72` — Karate DV-referral isolation + E2E ubuntu-24.04 pin + pom duplicate removed (merged 2026-11-28)
- In flight at authoring, merged before tag (update SHAs at tag time): **#187** SMTP drill, **#189** runbook v3.2, **#190** canary artifacts, **#192** per-scenario Karate reporting
- Re-entry assessment with the split-deploy evidence: `findABed/STATE-OF-PROJECT-2026-10-31.md` (docs repo, untracked)

---

*Hotfix runbook authored 2026-11-28 ~19:00Z by copying `oracle-update-notes-v0.57.4.md` (deployed 2 h earlier) and inverting §6.5; based on `docs/runbook-template.md` v1 and `docs/oracle-update-notes-v0.57.2.md`. VM facts (image ids, kernel, HWM, bundle hash) were observed 2026-11-28 16:34Z–17:00Z and must be re-verified at deploy time per `feedback_runbook_groundtruth_vm.md`.*
