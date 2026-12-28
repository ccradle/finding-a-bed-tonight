# Deploy Runbook Template

Every `docs/oracle-update-notes-vX.Y.Z.md` file MUST follow this template.
Copy it, fill in the version-specific content, and check off each mandatory
element before tagging a release.

**Template version:** v1.1 (2026-12-27: build and Compose commands corrected, #205)
**Operations work that is not a release** (rotations, package upgrades, reboots): use [`operations/runbooks/_template.md`](operations/runbooks/_template.md)
**Related changes:** `opsx-runbook-draft-skill` (auto-populates this template),
`ci-runbook-consulted-check` (lints the `consulted:` block in CI)

---

## Mandatory section order

Every runbook must have these 8 sections in this order:

1. Consulted Memories
2. Scope & Non-Scope
3. Service-Recreate Matrix
4. Pre-Deploy Gates
5. Deploy Steps
6. Post-Deploy Gates
7. Rollback Matrix
8. Post-Deploy Housekeeping

Additional sections (e.g. detailed sub-steps, "What's New", release-specific
notes) may appear between any two mandatory sections or nested within them.
Do not reorder the 8 mandatory sections.

---

## 1. Consulted Memories

Each runbook author MUST review deploy-relevant memory files before authoring
the runbook and list them here. See `docs/runbook-memory-index.md` for the
full scannable list.

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build + --force-recreate required; three no-op traps documented
  - file: feedback_bind_mount_inode_pitfall.md
    # why-cited: any prometheus.yml git-checkout on VM requires --force-recreate, not just /-/reload
  - file: feedback_deploy_old_jars.md
    # why-cited: mvn clean is mandatory before docker build to avoid stale JAR in image
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: never cat/grep .env.prod or alertmanager.yml — structural checks only
  - file: feedback_smoke_spec_default_target.md
    # why-cited: post-deploy Playwright smoke must use BASE_URL override against findabed.org
  - file: project_live_deployment_status.md
    # why-cited: current prod state (version, containers, compose chain, Flyway HWM, lessons)
  - file: feedback_release_after_scans.md
    not-applicable: omit if this is a docs-only commit with no release tag
  - file: feedback_verify_doc_facts_against_source.md
    # why-cited: before naming rule names / slugs / table lists, grep the source file
```

> **How to fill in this block:** scan `docs/runbook-memory-index.md` for
> entries marked `[deploy]` or `[security]`. Add any that are relevant. Use
> `not-applicable: <reason>` for entries you explicitly reviewed and dismissed.
> Do NOT omit the block — an empty `consulted:` with a reason is better than
> a missing block.

---

## 2. Scope & Non-Scope

**Deploying:** vX.Y.Z — one-line description of the user-visible change

**From:** `vA.B.C` live at `findabed.org` (confirm current version via
`curl -s https://findabed.org/api/v1/version`)

**To:** `vX.Y.Z` (describe what ships)

**What does NOT change in this deploy** (explicit list reduces cognitive load
during a stressful deploy):

- Backend Java code — no change / changed
- Frontend — no change / rebuilt (if rebuilt, docker build step required)
- Postgres / pgaudit — no restart / restart required
- Flyway schema — no new migrations / migrations VNN–VMM
- FORCE RLS posture — unchanged

---

## 3. Service-Recreate Matrix

Check each row before writing deploy steps. "Changed?" refers to whether the
service's config or image changed in this release. "Recreate required?" is
the action consequence.

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` + `frontend` | Any backend image rebuild — recreating backend without frontend leaves docker-network stale (v0.49 issue #3); host nginx serves 502s | ☐ | ☐ |
| `prometheus` | `prometheus.yml` replaced via `git checkout` / `git pull` — inode changes, `/-/reload` insufficient (`feedback_bind_mount_inode_pitfall.md`) | ☐ | ☐ |
| `alertmanager` | Rendered `~/fabt-secrets/alertmanager.yml` re-rendered (new inode on `envsubst` output) | ☐ | ☐ |
| `postgres` | `pgaudit.conf` edited in place (`sed -i` / `vim` OK; `cp` / `git checkout` requires recreate) | ☐ | ☐ |
| Host `nginx` | `/etc/nginx/sites-available/fabt` edited — `nginx -s reload` sufficient (no bind-mount, in-place edit) | ☐ | ☐ |

> **Rule:** if a row is checked "Changed? ☑" you MUST also check "Recreate
> required? ☑" and include an explicit `--force-recreate <service>` in the
> Deploy Steps.

---

## 4. Pre-Deploy Gates

Check each gate before starting any deploy action. Every gate has a pass/fail
criterion — do not proceed if a gate fails.

- [ ] **Env-var trailing-space lint** — `grep -nE "^FABT_[A-Z_]*= " ~/fabt-secrets/.env.prod` must return NO output. A trailing space after `=` breaks `source <(grep ...)` at render time. (v0.49 issue #1)
- [ ] **mvn clean** — run `mvn -B -DskipTests -f backend/pom.xml clean package -q` (the repository root has no `pom.xml`); verify exactly one JAR, `*-X.Y.Z.jar`, in `backend/target/` before `docker build`. v0.58.0 built an image tagged with the new version around the old JAR. (`feedback_deploy_old_jars.md`)
- [ ] **Container UID vs perms** — any config file bind-mounted into a container must be readable by the container's UID. Alertmanager runs as UID 65534 (`nobody`): needs `chmod 644`. Backend runs as UID 1000. (`project_live_deployment_status.md` v0.49 issue #2)
- [ ] **pg_dump backup** — `docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-vX.Y.Z-$(date -u +%Y%m%d-%H%M%S).dump` Take it in its own SSH command. If it sets `umask 077`, a deploy script started from the same shell builds files the containers cannot read; the script itself starts with `umask 022`.
- [ ] **CI green** — `gh run list --branch main --limit 3` — all runs green. (`feedback_release_after_scans.md`)
- [ ] **Git tag + GitHub release published** — `git tag vX.Y.Z && git push origin vX.Y.Z`, then `gh release create vX.Y.Z --generate-notes` (or via the GitHub UI). Verify with `gh release view vX.Y.Z`. The deploy MUST checkout the tag, not main HEAD — `git pull origin main` couples the deployed commit to whatever happens to be on main when SSH runs, breaking the audit trail between the tag, the GitHub release page, and the running JAR. Tagging also satisfies the `rehearsal-green-within-72h` process gate in `deploy/release-gate-pins.txt`.
- [ ] **SSH access confirmed** — open an SSH session to the VM before starting. Do not assume it will be reachable mid-deploy. (`feedback_no_ssh_tunnels.md`)
- [ ] **Compose dry-render** — `docker compose -f docker-compose.yml -f ~/fabt-secrets/docker-compose.prod.yml ... config > /tmp/vX.Y.Z-config.rendered.yml` — inspect for expected changes; diff against prior render if available.

---

## 5. Deploy Steps

Number every step. The first step is always "preserve last-good image tags."

### 1. Preserve last-good image tags

```bash
docker tag fabt-backend:latest fabt-backend:vPREV-lastgood
docker tag fabt-frontend:latest fabt-frontend:vPREV-lastgood
docker images | grep -E "fabt-(backend|frontend)"
# Confirm: latest + vPREV-lastgood both present; IMAGE IDs will match (same image, two tags)
```

### 2. Checkout the release tag on the VM

```bash
cd ~/finding-a-bed-tonight
git fetch origin --tags
git checkout vX.Y.Z
git log --oneline -1
# Confirm: HEAD is the tagged commit (detached HEAD is expected and correct)
```

> **Do NOT `git pull origin main`.** The deployed commit must equal the tag for
> audit traceability. Pulling main couples deploy to whatever SHA happens to be
> on main when SSH runs, which can drift forward if PRs merge mid-deploy.

### 3. [Release-specific steps]

Use `feedback_prod_docker_build_pattern.md` for the canonical build sequence:
1. `mvn -B -DskipTests -f backend/pom.xml clean package -q; echo "maven exit $?"` — must be 0. Do not pipe it into `tail`, which hides a failure.
2. `ls backend/target/*.jar` — exactly one, `*-X.Y.Z.jar`. Otherwise STOP.
3. `docker build --no-cache -f infra/docker/Dockerfile.backend -t fabt-backend:vNEW -t fabt-backend:latest .`
4. `sha256sum backend/target/*.jar` equals `docker run --rm --entrypoint sha256sum fabt-backend:latest /app/app.jar`. Otherwise STOP. **Keep this step in any script made from this list**: it also proves the image's user can read the JAR. The first v0.75.0 attempt left it out and took the site down for 4 minutes.
5. `docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:vNEW -t fabt-frontend:latest .` (skip if no frontend change)
6. `unset $(compgen -e | grep -E '^(FABT_|POSTGRES_|SPRING_)'); env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'` — must be 0. An exported variable beats `--env-file`.
7. `docker compose <FULL_CHAIN> --env-file ~/fabt-secrets/.env.prod --profile alerting up -d --force-recreate backend frontend`

> **`<FULL_CHAIN>` — every compose override must be included.** Per
> `project_live_deployment_status.md`, the live stack uses a 5-file chain:
> ```
> -f docker-compose.yml \
> -f ~/fabt-secrets/docker-compose.prod.yml \
> -f ~/fabt-secrets/docker-compose.prod-v0.43-flyway-ooo.yml \
> -f ~/fabt-secrets/docker-compose.prod-v0.44-pgaudit.yml \
> -f ~/fabt-secrets/docker-compose.prod-v0.52-oci-anchor.yml
> ```
> Omitting `prod-v0.44-pgaudit.yml` causes compose to recreate `postgres` with
> stock `postgres:16-alpine` (lacking pgaudit config dir), triggering a crash
> loop and cascading backend failure. (v0.50 post-deploy lesson.)

### N. Wait for backend readiness

```bash
# Use internal management port — NOT the public URL (returns 404; v0.49 issue #4)
until curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"'; do
    echo "waiting for backend..."; sleep 3
done
echo "backend is UP"
```

---

## 6. Post-Deploy Gates

Run every gate; record the actual value alongside the expected.

### Mandatory smoke gate

```bash
# - FABT_BASE_URL (NOT BASE_URL) is what post-deploy-smoke.spec.ts reads directly
# - --config selects the deploy-isolated config (feedback_deploy_verify_isolation.md)
# - `post-deploy-smoke` positional filter restricts to the smoke spec only
#   (the deploy/ config glob picks up old version-specific specs like
#   deploy-verify-v0.29.x that would fail-by-design against the current version)
cd e2e/playwright && FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test \
    --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke \
    2>&1 | tee ../../logs/post-deploy-smoke-vX.Y.Z.log
```

Since #203 the suite logs the dev-coc roles in once through the API (project
`setup`, state under `deploy/.auth/`, gitignored) and paces tests about eight
seconds apart on the live site (`SMOKE_PACE_MS`) because the container nginx
limiter is one site-wide bucket until `edge-identity-and-rate-limits` is
enforced. Any 429 or 5xx a test observes fails that test with the limiter
named, so a rate-limit trip is never read as a UI regression. The gate is a
first-attempt pass: `SMOKE_RETRIES=0` plus `--fail-on-flaky-tests`. Trace is
always on (`trace: 'on'` in the deploy config), so `--trace on` is redundant.

> **Do NOT skip this gate.** The smoke is the only test that exercises the full
> Cloudflare → host nginx → frontend → backend chain. It is a numbered gate,
> not an "if time permits" footnote.

> **`--retries=1` rationale:** The prod `public_api` nginx zone allows 10r/m
> burst=5 on `/api/v1/version`. Before the v0.50+1 frontend rebuild shipped
> `Cache-Control: public, max-age=60` on that endpoint, the 15-test suite
> could exhaust the burst allowance mid-run and trip 429s on test 13/14,
> which broke `app-tenant-name-footer` rendering. The `--retries=1` is
> belt-and-suspenders: once Cloudflare caches the version endpoint for
> organic traffic, retries should be zero; keep the flag so any residual
> flake does not wedge a deploy. First observed in rehearsal
> (`feedback_deploy_rehearsal_lessons.md`); root-caused during v0.50 deploy
> (`feedback_smoke_config_on_prod.md`).

### Version check

```bash
curl -s https://findabed.org/api/v1/version
```

Expected value depends on release class:

| Release class | Expected value | Why |
|---|---|---|
| Backend-code release (new `mvn clean package` + backend recreate) | `{"version":"X.Y.Z"}` matching the tag | Backend JAR was rebuilt with the new `pom.xml` version |
| Ops-only release (no backend rebuild, e.g. frontend/nginx/alertmanager-only change) | `{"version":"<previous tag>"}` — UNCHANGED | Backend JAR is still the prior release's build; the *repository* tag is newer than the *backend binary* version |

Example: v0.50.0 was ops-only (Phase D nginx + alertmanager TLS parameterization). The `/api/v1/version` endpoint continued to report `"0.49"` post-deploy because no backend rebuild occurred. This is correct behavior — do NOT treat as a deploy failure. (v0.50 post-deploy lesson.)

### Flyway HWM

```bash
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc \
  "SELECT version, description, success FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 3;"
# expect: top row = newest migration, success=t
```

### [Release-specific gates]

Add any gates specific to this release (new container health, config acceptance,
end-to-end smoke for new feature, etc.)

---

**Slowest queries, the day after the deploy.** `docker exec -i <postgres container> psql -U fabt -d fabt < scripts/ops/postgres-slowest-queries.sql`. Note the top entries in the execution record and file an issue for anything unexpected.

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start (Flyway validate error) | Never modify applied migrations. Revert the file to exact pre-deploy byte content, then `docker compose up -d --force-recreate backend`. |
| Frontend serving stale JS after deploy | Old service worker cached. Use incognito or clear site data. (`feedback_stale_sw_on_deploy.md`) |
| Host nginx 502 after backend recreate | Frontend docker-network is stale — recreate frontend too: `docker compose ... up -d --force-recreate frontend`. |
| Prometheus shows stale config after `prometheus.yml` update | `git checkout` changed the inode — `/-/reload` insufficient. Run `docker compose ... up -d --force-recreate prometheus`. (`feedback_bind_mount_inode_pitfall.md`) |
| Alertmanager config error (`function "X" not defined`) | Sprig helper used in template. Replace with Go `with`/`else`. (`feedback_alertmanager_template_funcs.md`) |
| Full rollback needed | `docker tag fabt-backend:vPREV-lastgood fabt-backend:latest` then `docker compose ... up -d --force-recreate backend frontend`. |

---

## 8. Post-Deploy Housekeeping

- [ ] Update `project_live_deployment_status.md` memory — version, Flyway HWM, container list, any new lessons
- [ ] Delete/expire any test alerts fired during deploy verification
- [ ] Update `CHANGELOG.md` `[Unreleased]` section to move items under `[vX.Y.Z]`
- [ ] Archive any spent OpenSpec changes (`/opsx:archive`)
- [ ] Per `feedback_periodic_resume_save.md`: update relevant `project_*_resume_point.md` memory files

---

## Related changes

- `opsx-runbook-draft-skill` — skill that seeds a new `docs/oracle-update-notes-vX.Y.Z.md` from this template, auto-populates the `consulted:` block from `docs/runbook-memory-index.md`
- `ci-runbook-consulted-check` — CI check that lints the `consulted:` block (presence, non-empty entries, valid file names against the memory index)

---

*FABT Deploy Runbook Template v1.1 — applies to all `docs/oracle-update-notes-vX.Y.Z.md` files from v0.50.0 onward*
