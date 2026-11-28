# Deploy Runbook — v0.57.4

**Release class:** Backend rebuild + frontend rebuild-from-tag (provenance), no Flyway, no env-var additions.
**From:** `v0.57.2` backend LIVE on `findabed.org` since 2026-05-10 19:24 UTC. **Frontend is already ahead of the backend:** the `fabt-frontend:latest` container was rebuilt from untagged `main@3c02372` on 2026-07-19 19:36Z with no runbook, tag, or CHANGELOG date (verified on the VM 2026-11-28: image `1c6c3ddea10f`, pre-rebuild image preserved as `fabt-frontend:pre-v0.57-cvefix-jul19-lastgood` = `v0.57.1-lastgood` = `a00de5163847`).
**To:** `v0.57.4` — ships the **backend half** of `issue-reporting-feedback` (PR #183: `tenant.dvPolicyEnabled` on `GET /api/v1/public/contact-info`) plus the CI/runbook tooling that landed on main since May, and gives the July frontend deploy a tag, a runbook, and a CHANGELOG date retroactively.

> **Why this release exists (operator-facing truth, per `feedback_truthfulness_above_all.md`).**
> Since 2026-07-19 prod has been a split deploy: the frontend expects
> `tenant.dvPolicyEnabled` and the backend does not send it.
> `ContactInfoContext.tsx:130` maps a missing field to `false`, so on both
> live tenants (DV-policy ON) the authenticated footer "Report a Problem"
> link points at the public GitHub issue chooser instead of the
> `mailto:` fallback the Casey-veto in the issue-reporting-feedback warroom
> required. Shipping the backend closes that gap. This runbook must not
> describe the frontend as "new in v0.57.4"; it has been live for four months.

> **Steps inherited from v0.57.2** (`docs/oracle-update-notes-v0.57.2.md`).
> Adjust for: (a) frontend rebuild-from-tag added (§5.4b), (b) the DV-gate
> post-deploy check (archived task 9.2), (c) the stale `-lastgood` tag set.

---

## What's new in v0.57.4 (one-paragraph summary)

Diff window `v0.57.2..HEAD` at draft time: 6 commits, 21 files. User-visible:
`GET /api/v1/public/contact-info` now carries `tenant.dvPolicyEnabled` for
authenticated callers (sourced from the existing `Tenant.isDvPolicyEnabled`,
no new DB read), which the already-live frontend consumes to route
Report-a-Problem to `mailto:` on DV-policy tenants. Frontend changes in the
window (Layout footer link, kebab Help item, `ReportProblemLink.tsx`,
`<noscript>` fallback, 5 `feedback.*` i18n keys, two npm CVE sweeps incl.
react-router) are **already deployed** since 2026-07-19; this release rebuilds
the frontend image from the tag so image provenance matches the release and
asserts the served bundle is byte-identical. Operator-side: CI
`ci-runbook-consulted-check` (#181), kernel-reboot runbook v3.1 (#185),
FOR-DEVELOPERS v0.57 entry (#182). **If PRs #187/#190/#191/#192 merge before
tagging, extend this paragraph and the diff window** (SMTP-rotation rehearsal
drill; canary artifact upload; Karate isolation + per-scenario reporting;
E2E runner pin to ubuntu-24.04; duplicate `spring-boot-starter-aspectj`
removed from `backend/pom.xml`).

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
    # why-cited: mvn clean is mandatory before docker build (exactly one *-0.57.4.jar)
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

**Deploying:** v0.57.4 — backend half of issue-reporting-feedback (DV-policy gate field) + retroactive tag/runbook for the July frontend.

**From:** `v0.57.2` backend. Confirm just before deploy:

```bash
curl -s https://findabed.org/api/v1/version
# expect: {"version":"0.57"}  (major.minor only; patch via §6.2)
```

**To:** `v0.57.4`. Backend JAR `*-0.57.4.jar`. `/api/v1/version` still returns `"0.57"` (same major.minor) — correct, not a failure.

**What does NOT change:**

- **Frontend source** — no change vs. what is live (both are `main@3c02372` content). Image IS rebuilt from the tag for provenance; the served bundle must be byte-identical (§6.5 asserts).
- **Postgres / pgaudit** — no restart; no compose change.
- **Flyway schema** — no new migrations (`git diff v0.57.2..v0.57.4 -- backend/src/main/resources/db/migration/` empty). HWM stays **V98** (verified on VM 2026-11-28 16:34Z).
- **`~/fabt-secrets/`** — `.env.prod` and the 4 compose override files untouched. No new env vars in this window (rehearsal Step 8.2 confirms).
- **FORCE RLS posture** — unchanged.
- **Static content (`/var/www/findabed-docs/`) — DOES change.** Verified 2026-11-28: `curl -s https://findabed.org/ | grep -ci 'Feedback &amp; Support'` → **0** on prod, while the docs repo `index.html` (commit `c6624ca`, 2026-05-22) has the section at lines 527-560 (three GitHub links: Report a Problem / Request a Feature / Ask a Question). The July frontend push did not ship it. §5.7 adds the scp step.

**Also in the window, operator-side only:** `scripts/ci/check-runbook-consulted-memories.sh` + workflow (#181); `docs/operations/runbooks/oracle-vm-kernel-reboot.md` (#185, run #2 executed 2026-11-28 → PR #189 adds v3.2).

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` | JAR rebuilt with 0.57.4 pom + `ContactInfoController.java` change | ☑ | ☑ — `--force-recreate backend` |
| `frontend` | Rebuilt from tag for provenance (source identical to live) + docker-network coupling with backend | ☑ (image) / ☐ (bundle) | ☑ — `--force-recreate frontend` |
| `prometheus` | `deploy/prometheus/` unchanged in window | ☐ | ☐ |
| `alertmanager` | `deploy/alertmanager/` unchanged in window | ☐ | ☐ |
| `postgres` | `pgaudit.conf` unchanged | ☐ | ☐ |
| Host `nginx` | `infra/nginx/` unchanged in window; static `index.html` replaced in place under `/var/www/findabed-docs/` (§5.7) — no reload needed, nginx reads the file per request | ☐ | ☐ |

> **Recreate order / 502 window:** `~/fabt-secrets/docker-compose.prod.yml` declares list-form `depends_on: [- backend]` for frontend (verified 2026-05-10; re-verify line numbers at deploy). Expect ~10-30 s of host-nginx 502 after recreate until backend health is UP. §5.6 waits for it.

---

## 4. Pre-Deploy Gates

**Pre-flight (cheap):**

- [ ] **SSH access confirmed** — `ssh -i ~/.ssh/fabt-oracle ubuntu@<VM> 'uptime'`. (`feedback_no_ssh_tunnels.md`)
- [ ] **CI green on main** — `gh run list --branch main --limit 3`. Includes the per-scenario Karate reporting once #192 merges — a red canary is a real failure, not noise. (`feedback_release_after_scans.md`, `feedback_no_dismissing_failures.md`)
- [ ] **`backend/pom.xml` bumped to 0.57.4** — `grep -m1 -E '^    <version>' backend/pom.xml` → `0.57.4`. Runnable assertion (v0.57.0 abort cause #1). Commit on main before tagging.
- [ ] **CHANGELOG** — `[v0.57.4]` heading flipped from "planned (drafted 2026-05-12)" to the ship date, with an explicit line: *"Frontend portion deployed out-of-band 2026-07-19 from main@3c02372 without a runbook; this release tags it retroactively."*
- [ ] **DV-gate precondition on prod (pre-state record)** — authenticate as a DV-policy-on tenant user and `GET /api/v1/public/contact-info`; record that `tenant.dvPolicyEnabled` is **absent** pre-deploy. This is the before-value for §6.4.

**Local build verification:**

- [ ] **mvn clean** — `mvn -B -DskipTests clean package -q`; `find backend/target -maxdepth 1 -name '*-0.57.4.jar' -not -name '*.original'` → exactly 1. (`feedback_deploy_old_jars.md`)
- [ ] **Local dev stack STOPPED before rehearsal** — `./dev-start.sh stop`. The rehearsal postgres inherits `5432:5432` from the base compose (the overlay only remaps backend/frontend/prometheus/alertmanager/mailpit), so a running dev stack fails Step 7 with `Bind for 0.0.0.0:5432 failed: port is already allocated` (observed 2026-11-28).
- [ ] **Rehearsal green ≤72 h** — `make rehearse-deploy` → `REHEARSAL PASS`. Last green was **2026-05-31**; expect harness drift on first run (runner/Docker/Playwright versions moved — see #191's ubuntu-24.04 pin). Steps 8.1 (version-match) and 8.2 (env-passthrough) must fire green. If #187 is merged, Step 8.9 (SMTP drill) runs too and opens the 72 h SMTP-rotation window per `docs/operations/secret-rotation-plan.md §0`. (`feedback_rehearsal_must_test_new_env_vars.md`, `feedback_deploy_rehearsal_lessons.md`)

**Public-artifact gates (publish — only after the above):**

- [ ] **Git tag + GitHub release** — `git tag v0.57.4 && git push origin v0.57.4`; `gh release create v0.57.4 --generate-notes`; edit the notes to state the July frontend fact. Verify `gh release view v0.57.4`.

**VM-side gates (inside the SSH session):**

- [ ] **pg_dump backup** — `docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.57.4-$(date -u +%Y%m%d-%H%M%S).dump`
- [ ] **Compose dry-render** — `docker compose <FULL_CHAIN> --env-file ~/fabt-secrets/.env.prod config > /tmp/v0.57.4-config.rendered.yml`; diff vs `/tmp/v0.57.2-config.rendered.yml` if present. Expect no diff beyond image tags.
- [ ] **Env-var trailing-space lint** — `grep -nE "^FABT_[A-Z_]*= " ~/fabt-secrets/.env.prod` → no output. (v0.49 issue #1)
- [ ] **Record the live frontend bundle hash (before-value for §6.5)** — `curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'` → expect `/assets/index-D9P_KcK4.js` (observed 2026-11-28). Save it.
- [ ] **`-lastgood` tags** — `docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' | grep -E 'fabt-(backend|frontend):(latest|v0\.57\.2|pre-v0\.57-cvefix-jul19-lastgood)$'`. Expect: `fabt-backend:latest` == `fabt-backend:v0.57.2` == `7190d491fe84`; `fabt-frontend:latest` == `1c6c3ddea10f` (July build). If IDs differ from these, STOP and investigate drift before snapshotting.

---

## 5. Deploy Steps

### 5.1. Preserve last-good image tags

Prod has never tagged a `v0.57.2-lastgood`; create it now. For the frontend, the July build has no release tag at all — snapshot it under a name that says what it is.

```bash
docker tag fabt-backend:latest  fabt-backend:v0.57.2-lastgood
docker tag fabt-frontend:latest fabt-frontend:jul19-main-3c02372-lastgood
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' | grep -E 'lastgood$' | sort
# Expect the two new tags, IDs 7190d491fe84 (backend) and 1c6c3ddea10f (frontend).
```

### 5.2. Checkout the v0.57.4 tag on the VM

```bash
cd ~/finding-a-bed-tonight
git fetch origin --tags
git checkout v0.57.4
git log --oneline -1
# Expect: HEAD is the v0.57.4-tagged commit (detached HEAD is correct). Do NOT git pull main.
```

### 5.3. Verify no migration / no Dockerfile / no env change

```bash
git diff v0.57.2..v0.57.4 -- backend/src/main/resources/db/migration/ | head -3   # expect empty
git diff v0.57.2..v0.57.4 -- infra/docker/                              | head -3   # expect empty
git diff v0.57.2..v0.57.4 --stat -- frontend/src/ frontend/index.html frontend/package.json
# expect: the #183 + #186 + #188 files — these are ALREADY LIVE; listing them here is a reminder, not a surprise
```

### 5.4a. Backend rebuild (clean + no-cache)

```bash
cd ~/finding-a-bed-tonight
mvn -B -DskipTests clean package -q
ls -la backend/target/*.jar            # expect exactly one *-0.57.4.jar (+ .original)
docker build --no-cache -f infra/docker/Dockerfile.backend \
    -t fabt-backend:v0.57.4 -t fabt-backend:latest .
docker images | grep fabt-backend:v0.57.4
```

### 5.4b. Frontend rebuild from the tag (provenance)

```bash
docker build --no-cache -f infra/docker/Dockerfile.frontend \
    -t fabt-frontend:v0.57.4 -t fabt-frontend:latest .
docker images | grep fabt-frontend:v0.57.4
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

### 5.7. Static content — landing page with "Feedback & Support" (docs repo)

From the operator laptop, docs repo at `C:\Development\findABed` on `main` (`c6624ca` or later):

```bash
# Backup the live file first (names only; nothing secret in it)
ssh -i ~/.ssh/fabt-oracle ubuntu@<VM> 'sudo cp /var/www/findabed-docs/index.html /var/www/findabed-docs/index.html.pre-v0.57.4'
# Ship the landing page (pattern from oracle-update-notes-v0.35.0.md). Host nginx serves it directly — no container restart.
scp -i ~/.ssh/fabt-oracle index.html ubuntu@<VM>:/tmp/index.html
ssh -i ~/.ssh/fabt-oracle ubuntu@<VM> 'sudo install -o root -g root -m 644 /tmp/index.html /var/www/findabed-docs/index.html && rm /tmp/index.html'
curl -s https://findabed.org/ | grep -ci 'Feedback &amp; Support'   # expect ≥1 (Cloudflare may cache the old page up to its TTL — purge or wait)
```

> **Ground-truth before running:** confirm ownership/mode of the existing file with `ls -l /var/www/findabed-docs/index.html` and mirror it in `install`. Check whether other docs-repo HTML files changed since the last static push (`git log --since=2026-05-05 --name-only -- '*.html' contact.js demo/`) and ship them too.

---

## 6. Post-Deploy Gates

### 6.1. Mandatory smoke gate

```bash
cd ~/finding-a-bed-tonight/e2e/playwright
FABT_BASE_URL=https://findabed.org npx playwright test \
    --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --trace on --retries=1 post-deploy-smoke \
    2>&1 | tee ../../logs/post-deploy-smoke-v0.57.4.log
# Expect 15/15 on prod (tests 4 + 12 run on findabed.org; they skip only off-prod).
```

> **Runner note:** if this is executed on the VM, check `npx playwright --version` vs the pinned `@playwright/test` (lockfile 1.58.2) and the VM's Ubuntu. Playwright added Ubuntu 26.04 support in 1.61; the VM is 22.04 and unaffected, but a laptop on 26.04 would need ≥1.61.

### 6.2. Version check (patch level)

```bash
curl -s https://findabed.org/api/v1/version                         # {"version":"0.57"} — unchanged, correct
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'   # on the VM: 0.57.4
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

UI proof — in an **incognito** window, log in to a DV-policy-on tenant, scroll to the footer: "Report a Problem" `href` must start with `mailto:` and the mobile kebab "Help" item must be the same `mailto:`. On the unauthenticated landing page the three GitHub links remain (by design).

### 6.5. Frontend bundle provenance — hash unchanged

```bash
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'
# expect: identical to the pre-deploy value recorded in §4 (observed /assets/index-D9P_KcK4.js on 2026-11-28).
# If it differs: the rebuild was not a no-op — diff `git log v0.57.2..v0.57.4 -- frontend/` and expect SW staleness (feedback_stale_sw_on_deploy.md).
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
| `/actuator/info` still `0.57.2` | `:latest` not refreshed — re-check §5.4a output; re-run §5.5 with explicit `fabt-backend:v0.57.4`. |
| §6.4 `tenant` block missing for an authed call | Backend did not ship #183. Confirm JAR version; confirm the login was tenant-scoped (platform JWTs have no tenant). |
| §6.5 bundle hash changed | Not a rollback trigger by itself. Verify the diff is explainable; clear site data in test browser. If the UI is broken: `docker tag fabt-frontend:jul19-main-3c02372-lastgood fabt-frontend:latest`; `--force-recreate frontend`. |
| Host nginx 502 after recreate | Re-run `--force-recreate frontend`. |
| Full rollback | Both retags above, then §5.5 with `--force-recreate backend frontend`. DB at V98 is compatible with v0.57.2. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — version v0.57.4, both images rebuilt from tag, split-deploy note CLOSED, DV gate live.
- [ ] CHANGELOG `[v0.57.4]` — "planned" → shipped date; the July-19 disclosure line present.
- [ ] Archived `issue-reporting-feedback` tasks 10.1 / 10.2 (memory + MEMORY.md) and start the 11.x 7-day mailto observation window.
- [ ] Tree-shake image tags ≥24 h after deploy — keep `v0.57.4`, `v0.57.2-lastgood`, `jul19-main-3c02372-lastgood`; prune the v0.42..v0.57.1 set (`feedback_cleanup_old_artifacts.md`).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.
- [ ] If #187 merged and Step 8.9 was green in the rehearsal: the 72 h SMTP-rotation window is open — proceed to `rotate-smtp-password.md` (plan §7 item 3, not yet written) or record the window as missed.

---

## Related changes

- **PR #183** `b62e895` — issue-reporting-feedback backend + frontend (frontend half live since 2026-07-19)
- **PR #186** `9d5718a`, **PR #188** `3c02372` — npm CVE sweeps (live since 2026-07-19)
- **PR #181** `d9bead4` — ci-runbook-consulted-check; **PR #182** `828be4b` — FOR-DEVELOPERS; **PR #185** `f12b131` — kernel-reboot runbook v3.1
- **PR #191** `7542c72` — Karate DV-referral isolation + E2E ubuntu-24.04 pin + pom duplicate removed (merged 2026-11-28)
- In flight at authoring, merged before tag (update SHAs at tag time): **#187** SMTP drill, **#189** runbook v3.2, **#190** canary artifacts, **#192** per-scenario Karate reporting
- Re-entry assessment with the split-deploy evidence: `findABed/STATE-OF-PROJECT-2026-10-31.md` (docs repo, untracked)

---

*Authored 2026-11-28 from a `/opsx-runbook-draft` skeleton based on `docs/runbook-template.md` v1 and `docs/oracle-update-notes-v0.57.2.md`. VM facts (image ids, kernel, HWM, bundle hash) were observed 2026-11-28 16:34Z–17:00Z and must be re-verified at deploy time per `feedback_runbook_groundtruth_vm.md`.*
