# Oracle VM update notes — v0.74.0 — Larger shelter imports; steadier bed search; honest HMIS history; tighter event delivery

> No migration, no new app setting, no compose change. **This release edits the host nginx configuration** (one added block, §5.4) **changes six Postgres settings without a restart** (§5.7), **and adds one hourly host timer with three alert rules** (§5.8). Only the backend and frontend containers are recreated; Prometheus reloads its rules.

**From:** `v0.73.2` LIVE since 2026-12-26 13:17Z (backend `0.73.2`; Flyway HWM 105; 33 Prometheus rules; backup timer active). **To:** `v0.74.0` — backend `0.74.0`, Flyway HWM **105** (unchanged), **36** rules (+3). **One forced tenant re-login** at the backend recreate.

## What's new in v0.74.0 (one-paragraph summary)

Import files up to 10 MB work, and the CSV templates ship with the app. A burst of bed updates causes one search per open page, and a held shelter keeps its name. HMIS export history no longer reports a push that never happened, and Push Now works with a confirmation. Live updates and webhooks go only to the CoC and people they are meant for, and only CoC admins manage webhooks. The server is checked hourly for leftover copies of secrets and database dumps.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.4)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM and asserts one *-0.74.0.jar BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain; the same chain every time, so no container picks up a different setting
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: the host nginx edit in §5.4 was dry-run against the live file on 2026-12-27
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the release PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL, which is required
  - file: feedback_smoke_config_on_prod.md
    # why-cited: --config=deploy/playwright.config.ts with the positional filter
not-applicable:
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # no new setting
```

---

## 2. Scope & Non-Scope

**In scope** (from `git diff --name-status v0.73.2..HEAD`)
- Frontend: `OutreachSearch.tsx`, `groupedRefresh.ts`, both import pages, `importFile.ts`, `HmisExportTab.tsx`, `en.json`, `es.json`, and the two CSV files under `frontend/public/infra/templates/`.
- `infra/docker/nginx.conf.template` (in the frontend image): 11 MB for `/api/v1/import/`.
- Backend: `BedSearchLogRepository` (the statistics row is committed without waiting for the disk), `BedAvailabilityRepository` (the hold count check uses an existing index), `BedSearchService` (shelter rules read in one query), `ImportController`, the HMIS adapters and push service (`NoOpAdapter` removed), `application.yml` (`max-request-size` 11 MB), `pom.xml` `0.74.0`.
- Backend, event delivery: `DomainEvent`, `NotificationService`, `AvailabilityService`, `ReservationService`, `WebhookDeliveryService`, `SubscriptionService`, `SubscriptionRepository`, and `SecurityConfig` (webhook subscriptions: `COC_ADMIN` only).
- `infra/docker/Dockerfile.frontend`: the build stage uses Node 24. The built files are identical.
- **Host nginx**: the same 11 MB block (§5.4).
- **Host timer and alerts** (§5.8): `scripts/ops/sensitive-copies-metric.sh`, `deploy/systemd/fabt-sensitive-copies.{service,timer}`, `deploy/prometheus/sensitive-copies.rules.yml` (3 rules), one line in `rule-metrics.allowlist`.
- **Postgres**: slow queries can be read (§5.7): `scripts/ops/postgres-query-visibility.sql`, `scripts/ops/postgres-slowest-queries.sql`. Preloaded on the VM since v0.45, but never made readable.
- Tests, CI and documents.

**Out of scope**
- Migrations, `docker-compose.yml`, dashboards, env files, `prometheus.yml`, Alertmanager, Cloudflare, KEK, the backup script and timer.
- The chat safety phrases and chat "near": a later release, after their review.

**What users on the demo site will see.** Errors for up to a minute while the app restarts, then the sign-in screen, once.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.73.2
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.73.2
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 105
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 33
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length           # 0
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
sudo grep -c 'client_max_body_size' /etc/nginx/sites-available/fabt                            # 0
find ~/fabt-secrets -type f \( -name '*.pre-*' -o -name '*.bak*' -o -name '*.old' -o -name '*.orig' -o -name '*.save' -o -name '*.swp' -o -name '*~' \) | wc -l   # 0
find ~/fabt-backups -type f \( -name '*.dump' -o -name '*.sql' -o -name '*.dump.gpg' -o -name 'pgdata*.tar.gz' \) -mtime +9 | wc -l   # 0, or FabtDatabaseDumpForgotten fires after §5.8
```

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` + `frontend` | Both images rebuilt | ☑ | ☑ (`--force-recreate`, §5.5) |
| host `nginx` | One added block | ☑ | Reload only (§5.4) |
| `postgres` | Settings and one extension | ☑ | ☐ Reload only (§5.7) |
| `prometheus` | One new rule file in the mounted folder | ☑ | ☐ Reload only (§5.8) |
| Host systemd | new `fabt-sensitive-copies.{service,timer}` | ☑ (new) | `daemon-reload` + `enable --now` (§5.8) |
| `grafana`, `jaeger`, `otel-collector`, `alertmanager`, `node-exporter` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, green, on the release code**, including the new Steps 8.22 and 8.23: PASS 2026-12-27 20:13Z (`logs/rehearsal-v0.74.0-run1-20261227T2013Z.log`). Run it again if the release code changes.
- [x] **Security review of §5.7** (2026-12-27): the application's SQL carries no personal or DV data in its text, only numeric lock keys and timeouts. Values sent separately are left out of the log. Commands such as `DO` blocks are left out of the statistics. A statement typed by hand with a value in its text is still logged if it runs over 500 ms (see §5.7).
- [ ] **Leftover copies are gone**: both `find` lines in §2 print 0. Otherwise follow `docs/operations/runbooks/remove-sensitive-copies.md` first.
- [ ] **Backend suite**, **frontend unit suite, lint and build**, and the **browser suites**: CI on the release PR, and on `main` after the merge.
- [ ] **Legal-language scan** — 0 flagged in tracked files.
- [ ] **Release PR merged; CI green on main** — pom `0.74.0`, CHANGELOG `[v0.74.0]` with its date, this runbook.
- [ ] **Re-login notice, or the operator's waiver.**
- [ ] **Time of day** — not between 03:00 and 03:45 UTC, when the nightly backup runs. Check with `systemctl list-timers fabt-db-backup.timer`.
- [ ] **Git tag + GitHub release** — notes lead with the import size, and the one-line web server change for self-hosters.
- [ ] **SSH access confirmed.**
- [ ] **VM: before-values** — bundle hash; errors in 24 h; active alerts; the §2 lines.
- [ ] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.0. Database dump
```bash
umask 077; docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.74.0-$(date -u +%Y%m%d-%H%M%S).dump
docker exec -i finding-a-bed-tonight-postgres-1 pg_restore -l < "$(ls -t ~/fabt-backups/fabt-pre-v0.74.0-*.dump | head -1)" | grep -c 'TABLE DATA'   # more than 40
```

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:v0.73.2  fabt-backend:v0.73.2-lastgood
docker tag fabt-frontend:v0.73.2 fabt-frontend:v0.73.2-lastgood
```

### 5.2. Checkout the tag and verify the window
```bash
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.74.0 && git describe --tags --exact-match   # v0.74.0
git diff --name-only v0.73.2..v0.74.0 -- backend/src/main/resources/db docker-compose.yml prometheus.yml grafana/   # nothing
git diff --name-only v0.73.2..v0.74.0 -- deploy/   # rule-metrics.allowlist, sensitive-copies.rules.yml, its test, and the two fabt-sensitive-copies units
```
Anything else listed means the window is not the one rehearsed: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build
Run §5.1 to §5.3 and §5.5 as a script **copied to the VM as a file** (`scp`), checksum compared, started detached. The site stays up during the build. The build cache was cleared on 2026-12-27, so the first build downloads its base images again.
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.74.0.jar — if it says 0.73.2, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.74.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.74.0 -t fabt-frontend:latest .
```

### 5.4. Host nginx: 11 MB for import files
Do this before §5.5; on its own it changes nothing for users, because the old frontend container still refuses the file. Copy the script below to the VM as `add_import_block.py`. It copies the existing `/api/` block, so the proxy headers stay the same, and stops if it finds anything unexpected.
```python
import re, sys
src = sys.stdin.read()
if "location /api/v1/import/" in src:
    sys.exit("already there: nothing to do")
m = re.search(r"^    location /api/ \{\n.*?^    \}\n", src, re.S | re.M)
if not m or len(re.findall(r"^    location /api/ \{", src, re.M)) != 1:
    sys.exit("expected exactly one /api/ block: STOP")
block = m.group(0).replace("location /api/ {\n", "location /api/v1/import/ {\n        client_max_body_size 11m;\n", 1)
sys.stdout.write(src[:m.start()] + "    # Import files: the app accepts 10 MB. Everything else stays at nginx's 1 MB.\n" + block + "\n" + src[m.start():])
```
```bash
F=/etc/nginx/sites-available/fabt
sudo cat $F | python3 add_import_block.py > /tmp/fabt.site.new && diff $F /tmp/fabt.site.new    # added lines only
sudo cp -p $F /root/fabt.site.pre-v0.74.0 && sudo cp /tmp/fabt.site.new $F
if sudo nginx -t; then sudo systemctl reload nginx; else sudo cp -p /root/fabt.site.pre-v0.74.0 $F; echo "RESTORED: STOP"; fi
```

### 5.5. Recreate backend + frontend — THE RE-LOGIN MOMENT
```bash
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
docker exec fabt-frontend nginx -t 2>&1 | tail -1                          # syntax is ok
```

**Keep `--no-deps` and the two service names.** Since the Docker upgrade of 2026-12-27 (Compose 5.8.1), a plain `up` recreates all nine containers once, Postgres included. That is harmless but a longer outage, and it is not part of this release.

### 5.6. Let the app serve the CSV templates
Host nginx serves files from the website folder first, so the hand-copied templates would hide the app's. Move them aside (the folder holds only those two files):
```bash
ls -R /var/www/findabed-docs/infra                                       # templates/ with two CSV files, nothing else
mv /var/www/findabed-docs/infra ~/fabt-backups/website-infra-pre-v0.74.0
```

### 5.7. Make slow queries readable
No restart. Run it once the backend is UP. The script turns off logging of typed values before it turns on the 500 ms limit, and keeps the statistics from the application's role. A statement typed by hand with a value in its text is still logged if it runs over 500 ms: in a manual session that touches personal data, run `SET log_min_duration_statement = -1;` first.
```bash
P=finding-a-bed-tonight-postgres-1
docker exec $P psql -U fabt -d fabt -tAc "SHOW shared_preload_libraries"          # contains pg_stat_statements; if not, skip §5.7
docker exec -i $P psql -U fabt -d fabt < scripts/ops/postgres-query-visibility.sql
docker exec $P psql -U fabt -d fabt -tAc "SELECT name||'='||setting FROM pg_settings WHERE name IN ('log_min_duration_statement','log_parameter_max_length','log_parameter_max_length_on_error','pg_stat_statements.track_utility') ORDER BY name"   # 500, 0, 0, off
docker exec $P psql -U fabt -d fabt -tAc "SELECT has_table_privilege('fabt_app','pg_stat_statements','select')"   # f
```

### 5.8. Hourly check for leftover copies, and its three alerts
Install the check first and look at its numbers; load the rules only when both counts are what §2 said. The rule file is already in the folder Prometheus reads, from the checkout in §5.2.
```bash
sudo install -m 755 scripts/ops/sensitive-copies-metric.sh /opt/fabt/sensitive-copies-metric.sh
sudo cp deploy/systemd/fabt-sensitive-copies.service deploy/systemd/fabt-sensitive-copies.timer /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now fabt-sensitive-copies.timer
sudo systemctl start fabt-sensitive-copies.service && grep -v '^#' /var/lib/fabt/metrics/sensitive-copies.prom
# count{kind="secret"} 0; count{kind="dump"} = the dumps from the last days, including §5.0's
curl -fsS -X POST http://localhost:9090/-/reload && sleep 5
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 36
curl -s http://localhost:9090/api/v1/rules | jq -r '.data.groups[] | select(.name=="fabt_sensitive_copies") | .rules[].name'   # 3 names
```

## 6. Post-Deploy Gates

### 6.1. Uploads, version, schema, metric series, alerts, errors
```bash
# from the laptop, not signed in; nothing is stored
head -c 2000000 /dev/zero > 2mb.bin
curl -s -o /dev/null -w '%{http_code}\n' -F "file=@2mb.bin" https://findabed.org/api/v1/import/211                  # 401 (413 before this release)
curl -s -o /dev/null -w '%{http_code}\n' -X POST --data-binary @2mb.bin https://findabed.org/api/v1/queries/beds     # 413
curl -s https://findabed.org/infra/templates/shelter-import-template.csv | head -1                                    # the column names
# on the VM
curl -s https://findabed.org/api/v1/version                              # {"version":"0.74"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.74.0
docker ps -q | wc -l                                                     # 9
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 105
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 36
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[] | select(.health!="ok")] | length'   # 0
# after one Prometheus scrape (about a minute):
curl -s 'http://localhost:9090/api/v1/query?query=count(fabt_chat_turns_total)' | jq -r '.data.result[0].value[1]'   # 80
curl -s 'http://localhost:9090/api/v1/query?query=fabt_backup_last_run_success' | jq -r '.data.result[0].value[1]'   # 1
curl -s 'http://localhost:9090/api/v1/query?query=fabt_sensitive_copies_count' | jq -r '.data.result[] | .metric.kind+"="+.value[1]'   # secret=0, dump=as in §5.8
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.74.0.log
# Expect every test to pass on the first attempt. FABT_BASE_URL is required.
```

### 6.3. Behaviour checks (public path, demo tenants, private window)
- Sign in, sign out, sign in again; search for a bed; the live connection stays open.
- Two windows as an outreach worker without DV access and a CoC admin: a bed update at an ordinary shelter refreshes the worker's search; the admin panel's Subscriptions tab still lists and creates webhooks.
- Admin: the import page downloads both templates; the HMIS export page says no vendor is set up and Push Now is off.

### 6.4. Slowest queries (the day after, and after each release from now on)
```bash
docker exec -i finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt < scripts/ops/postgres-slowest-queries.sql
docker logs finding-a-bed-tonight-postgres-1 --since 24h 2>&1 | grep -c 'duration: '      # how many took over 500 ms
```
Note the top entries in the execution record. File an issue for anything unexpected.

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| `nginx -t` fails | §5.4 puts the old file back and nothing was reloaded. The site is unaffected. |
| The site misbehaves after the reload | `sudo cp -p /root/fabt.site.pre-v0.74.0 /etc/nginx/sites-available/fabt && sudo nginx -t && sudo systemctl reload nginx`. |
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.73.2-lastgood fabt-backend:latest`; re-run §5.5. |
| The Postgres log grows or shows something it should not | `ALTER SYSTEM RESET log_min_duration_statement; SELECT pg_reload_conf();` as the owner. Takes effect at once; the statistics can stay. |
| A new alert fires at once | Read `/var/lib/fabt/metrics/sensitive-copies.prom`; follow `remove-sensitive-copies.md`. To take the rules out: `git checkout v0.73.2 -- deploy/prometheus/` is not needed; `sudo systemctl disable --now fabt-sensitive-copies.timer`, move `sensitive-copies.rules.yml` out of `deploy/prometheus/`, and reload Prometheus. |
| A template link is broken | `mv ~/fabt-backups/website-infra-pre-v0.74.0 /var/www/findabed-docs/infra`. |
| Full rollback | Retag both `-lastgood`; `git checkout v0.73.2`; re-run §5.5; put the templates back. The host nginx block can stay. No schema change to undo. |

---

## 8. Post-Deploy Housekeeping

- [ ] `project_live_deployment_status.md` — v0.74.0; both image ids; bundle hash; HWM 105; 36 rules; 80 series; the new timer.
- [ ] Execution record below.
- [ ] At least 24 h after: remove the `v0.73.1` image tags. After a week: the v0.73.x and v0.74.0 dumps (the dump alert fires at 10 days).
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## 9. Execution record

**2026-12-27, 21:46Z to 21:53Z. Deployed as written; no deviation.** Sign-in notice waived by the operator.

- Before: `v0.73.2`, HWM 105, 33 rules, 0 alerts, 0 errors in 24 h, backup success 1, no leftover secret copies. Dump taken (43 tables).
- Script (§5.1 to §5.8) ran 21:47:12Z to 21:48:50Z. Host nginx: 12 lines added, test passed, reloaded. Backend UP at 21:48:44Z, about 17 s after the recreate.
- After: backend `0.74.0`, images `fabt-backend:v0.74.0` `5d344b59fc3c` and `fabt-frontend:v0.74.0` `24178200ca62`, bundle `index-Clvyw72p.js`, 9 containers, HWM 105, **36 rules, all healthy**, 80 chat series, 0 alerts, 0 errors.
- §6.1: a 2 MB import returns 401 without sign-in (reaches the app); 2 MB to the search address returns 413; the CSV template is served by the app.
- §5.7: `log_min_duration_statement=500`, both parameter lengths 0, `pg_stat_statements.track_utility=off`; the application's role cannot read the statistics.
- §5.8: timer active; `secret=0`, `dump=6`. **`FabtDatabaseDumpForgotten` went pending** because of one schema-only file from April in the backups folder; the operator approved deleting it, and it was removed at about 22:00Z before the alert fired.
- §6.2 smoke: 23 passed on the first attempt (`logs/post-deploy-smoke-v0.74.0.log`).
- Open: §6.3 two-window check by the operator; §6.4 slowest queries the day after; §8 housekeeping.

