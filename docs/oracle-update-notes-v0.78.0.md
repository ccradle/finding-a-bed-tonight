# Oracle VM update notes — v0.78.0 — The platform sign-in key can be rotated; a shelter's coordinates from its address, never a DV address

> One migration (V106: two columns, one constraint and one function on `platform_key_material`). No new setting is required, no compose change, no host nginx change, no Postgres or Prometheus change. Only the backend and frontend containers are recreated. One new outside connection from the backend, used only when a CoC admin presses a button (§2).

**From:** `v0.77.0` LIVE since 2027-01-01 00:41Z (backend `0.77.0`; Flyway HWM 105; 36 Prometheus rules). **To:** `v0.78.0` — backend `0.78.0`, Flyway HWM **106** (+1), **36** rules (unchanged). **One forced tenant re-login** at the backend recreate.

## What's new in v0.78.0 (one-paragraph summary)

The key that signs platform-operator tokens can be rotated with `POST /api/v1/platform/key-material/rotate` (#215): a routine rotation signs nobody out and accepts the retired key for at most 15 minutes; an immediate one refuses every earlier token at once and erases retired keys; each is audited twice. A CoC admin can press "Find coordinates from the address" in a shelter's form; the server asks the US Census Bureau's address service, and a DV shelter's address is never sent (location-and-map L8). The Shelters tab counts active shelters with no coordinates. The deploy rehearsal's file-owner check now really runs (#436), and browser tests scan for accessibility without opening a second page (#370, part).

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_deploy_umask_077_broke_image.md
    # why-cited: the v0.75.0 outage. §5.0 dump in its own SSH command; the script starts with umask 022 and reads the JAR inside the image before the recreate
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.4)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM and asserts one *-0.78.0.jar BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain; the same chain every time, so no container picks up a different setting
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: the §2 lines were run read-only on the live VM on 2027-01-01 15:21Z, including the key table's one row and the Census service answering from the host
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_platform_login_via_ssh_tunnel.md
    # why-cited: §6.3's platform checks need a platform-operator session; how that session reaches the server is not written here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the release PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL, which is required
  - file: feedback_smoke_config_on_prod.md
    # why-cited: --config=deploy/playwright.config.ts with the positional filter
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: the shelter form and the Shelters tab change; §6.3 uses a private window so the old cached app is not what is checked
  - file: feedback_rls_hides_dv_data.md
    # why-cited: the shelter count in §2 and §6 uses the fabt owner and is read-only
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: every query on platform_key_material prints octet_length(key_bytes), never the bytes
not-applicable:
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # no new environment variable: the three fabt.geocoder.census.* properties have defaults and are not set on the VM
```

---

## 2. Scope & Non-Scope

**In scope** (from `git diff --name-status v0.77.0..HEAD`)
- Migration `V106__platform_key_rotation.sql`: columns `rotated_at`, `accept_until`; constraint `platform_key_material_retired_fields`; function `platform_key_material_rotate` (the one write path; `fabt_app` keeps SELECT only).
- Backend, key rotation (#215): new `PlatformKeyMaterialController`; `PlatformKeyRotationService`, `PlatformJwtService`, `PlatformAdminLogger`, `AuditEventType` (two new audit actions).
- Backend, address lookup: new `ShelterGeocodeController`, `ShelterGeocodeService`, `CensusGeocoderClient`; `ErrorCodes`.
- Frontend: `ShelterForm.tsx` (the button; the "Total Beds" label), `admin/tabs/SheltersTab.tsx` (the count), `en.json`, `es.json`.
- `pom.xml` `0.78.0`.
- `scripts/deploy-rehearsal.sh`: the file-owner check (#436) and Step 8.11b, the rotation drill. Laptop only.
- Tests (backend, browser), `docs/schema.dbml`, `docs/government-adoption-guide.md`, `docs/operations/secret-rotation-plan.md`, new runbook `docs/operations/runbooks/rotate-platform-jwt-key.md`.

**Out of scope**
- **No key is rotated by this deploy.** The live table holds one row, generation 1, active since 2026-04-26. A first live rotation is a separate operator step with its own go, by `rotate-platform-jwt-key.md`.
- `docker-compose.yml`, `deploy/`, `infra/`, dashboards, env files, Prometheus, Alertmanager, Postgres settings, host nginx, Cloudflare, KEK, backups.
- The map (location-and-map group 6): not built.
- Review of new wording by a native Spanish speaker (#396): open. The address lookup's Spanish text ships unreviewed.

**The new outside connection.** When a CoC admin presses "Find coordinates from the address", the backend container sends that shelter's street address, city, state and ZIP code to `geocoding.geo.census.gov` over HTTPS. Never for a DV shelter. Nothing is sent at startup or on a schedule. It can be switched off with `fabt.geocoder.census.enabled=false` (env `FABT_GEOCODER_CENSUS_ENABLED=false`), which is not set here.

**What users on the demo site will see.** Errors for up to a minute while the app restarts, then the sign-in screen, once. The demo protection refuses every shelter change from the public address, and the lookup is a POST under `/api/v1/shelters`, so on the public demo the new button answers "The lookup could not be done". The Shelters tab's count line appears only when a shelter lacks coordinates; on 2027-01-01 none does.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.77.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.77.0
P=finding-a-bed-tonight-postgres-1
docker exec $P psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 105
docker exec $P psql -U fabt -d fabt -tAc "SELECT generation, active, octet_length(key_bytes) FROM platform_key_material ORDER BY generation"   # 1|t|32 — one row
docker exec $P psql -U fabt -d fabt -tAc "SELECT count(*) FROM information_schema.columns WHERE table_name='platform_key_material'"   # 6
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 36
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length           # 0
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
umask                                                                                          # 0002 or 0022, never 0077
docker exec fabt-frontend sh -c 'grep -rl "Find coordinates" /usr/share/nginx/html/assets | wc -l'   # 0 (1 or more after)
curl -s -o /dev/null -m 15 -w '%{http_code}\n' https://geocoding.geo.census.gov/geocoder/benchmarks   # 200 from the host; if not, the lookup will answer "unavailable" — not a reason to stop
```

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` + `frontend` | Both images rebuilt (JAR 0.78.0 with V106) | ☑ | ☑ (`--force-recreate`, §5.4) |
| host `nginx` | — | ☐ | ☐ |
| `postgres` | — (V106 is applied by the backend at start) | ☐ | ☐ |
| `prometheus` | — | ☐ | ☐ |
| `grafana`, `jaeger`, `otel-collector`, `alertmanager`, `node-exporter` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, green, on the release code**: PASS 2027-01-01 15:27Z on the release branch with pom `0.78.0` (`logs/rehearsal-v0.78.0-run1-20270101T1527Z.log`, id 20270101-102732; the checkout stayed on the release branch throughout). Step 8.11b, the rotation drill, passed on schema 106: routine with its window, immediate with none, both audited. Step 3's file-owner check ran for both images (user 65534), the first release rehearsal in which it did (#436). The three lines under `WARNINGS` are the two known ones in #440 (the mail drill cannot tell a new password from a cached one; no `api_addr` line yet); neither concerns what this release changes. Run it again if the release code changes.
- [x] **Backend suite**, **frontend unit suite, lint and build**, and the **browser suites**: CI on the release PR, and on `main` after the merge.
- [x] **Legal-language scan** — 0 flagged in tracked files.
- [x] **Release PR merged; CI green on main** — pom `0.78.0`, CHANGELOG `[v0.78.0]` with its date, this runbook.
- [x] **Re-login notice, or the operator's waiver.** Waived by the operator, 2027-01-01.
- [x] **Time of day** — not between 03:00 and 03:45 UTC, when the nightly backup runs. Check with `systemctl list-timers fabt-db-backup.timer`.
- [x] **Git tag + GitHub release** — notes lead with the key rotation and say that the address lookup contacts an outside service.
- [x] **SSH access confirmed.**
- [x] **VM: before-values** — bundle hash; errors in 24 h; active alerts; the §2 lines.
- [x] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.0. Database dump — in its own SSH command
```bash
docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.78.0-$(date -u +%Y%m%d-%H%M%S).dump
chmod 600 "$(ls -t ~/fabt-backups/fabt-pre-v0.78.0-*.dump | head -1)"
docker exec -i finding-a-bed-tonight-postgres-1 pg_restore -l < "$(ls -t ~/fabt-backups/fabt-pre-v0.78.0-*.dump | head -1)" | grep -c 'TABLE DATA'   # more than 40
```
The file is protected with `chmod`, not with `umask 077`. **Do not start the deploy script from this command.** On 2026-12-28 a `umask 077` set here carried into the build and took the site down for 4 minutes.

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:v0.77.0  fabt-backend:v0.77.0-lastgood
docker tag fabt-frontend:v0.77.0 fabt-frontend:v0.77.0-lastgood
```

### 5.2. Checkout the tag and verify the window
```bash
umask 022
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.78.0 && git describe --tags --exact-match   # v0.78.0
git diff --name-only v0.77.0..v0.78.0 -- backend/src/main/resources/db docker-compose.yml prometheus.yml grafana/ deploy/ infra/   # exactly: backend/src/main/resources/db/migration/V106__platform_key_rotation.sql
find . -path ./.git -prune -o -path ./backend/target -prune -o ! -perm -004 -print | wc -l   # 0
```
Any other file listed means the window is not the one rehearsed: STOP. A number other than 0 on the last line means unreadable files in the checkout: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build, THEN read the JAR inside the image
Run §5.1 to §5.4 as a script **copied to the VM as a file** (`scp`), checksum compared, started detached **in a new SSH command**. The script starts with `umask 022` and keeps every line below. The site stays up during the build.
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.78.0.jar — if it says 0.77.0, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.78.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.78.0 -t fabt-frontend:latest .
# the images can read their own files, and the image holds the JAR just built. Otherwise STOP: nothing has been recreated yet.
docker run --rm --entrypoint sh fabt-backend:v0.78.0 -c 'test -r app.jar && echo readable'                                   # readable
[ "$(sha256sum backend/target/*.jar | cut -d' ' -f1)" = "$(docker run --rm --entrypoint sha256sum fabt-backend:v0.78.0 /app/app.jar | cut -d' ' -f1)" ] && echo same-jar   # same-jar
docker run --rm --entrypoint sh fabt-frontend:v0.78.0 -c 'find /usr/share/nginx/html /etc/nginx/templates ! -perm -004 | wc -l'   # 0
```

### 5.4. Recreate backend + frontend — THE RE-LOGIN MOMENT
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
# V106 runs here, at backend start, as the database owner (a few milliseconds: two columns, one constraint, one function).
until curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"'; do echo "waiting..."; sleep 3; done; echo "backend is UP"
docker exec fabt-frontend nginx -t 2>&1 | tail -1                          # syntax is ok
```

**Keep `--no-deps` and the two service names.** Since the Docker upgrade of 2026-12-27 (Compose 5.8.1), a plain `up` recreates all nine containers once, Postgres included. That is harmless but a longer outage, and it is not part of this release.

If the backend does not come up and its log names V106, the migration's transaction rolled back and the schema is still at 105: go to §7.

## 6. Post-Deploy Gates

### 6.1. Version, schema, the key table, rules, the new files, alerts, errors
```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.78"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.78.0
docker ps -q | wc -l                                                     # 9
P=finding-a-bed-tonight-postgres-1
docker exec $P psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 106
docker exec $P psql -U fabt -d fabt -tAc "SELECT success FROM flyway_schema_history WHERE version='106'"                    # t
docker exec $P psql -U fabt -d fabt -tAc "SELECT generation, active, rotated_at IS NULL, accept_until IS NULL, octet_length(key_bytes) FROM platform_key_material ORDER BY generation"   # 1|t|t|t|32 — still one row, untouched
docker exec $P psql -U fabt -d fabt -tAc "SELECT has_table_privilege('fabt_app','platform_key_material','INSERT,UPDATE,DELETE'), has_function_privilege('fabt_app','platform_key_material_rotate(uuid,text,bytea,boolean,integer)','EXECUTE')"   # f|t
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 36
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[] | select(.health!="ok")] | length'   # 0
docker exec fabt-frontend sh -c 'grep -rl "Find coordinates" /usr/share/nginx/html/assets | wc -l'   # 1 or more (0 before)
docker exec fabt-backend sh -c 'ls -l app.jar' | cut -c1-10                                        # -rw-r--r--
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://localhost:8080/api/v1/platform/key-material/rotate   # 401: not signed in
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' -d '{"street":"x"}' http://localhost:8080/api/v1/shelters/geocode   # 401: not signed in
curl -s -o /dev/null -w '%{http_code}\n' https://findabed.org/api/v1/shelters/missing-coordinates   # 401
# after one Prometheus scrape (about a minute):
curl -s 'http://localhost:9090/api/v1/query?query=fabt_backup_last_run_success' | jq -r '.data.result[0].value[1]'   # 1
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.78.0.log
# Expect every test to pass on the first attempt. FABT_BASE_URL is required.
```

### 6.3. Behaviour checks
- **Platform operator sign-in still works** (the verifier changed): sign in as a platform operator and open a platform page. Do not rotate the key as part of this deploy.
- **Address lookup, by the API on the VM, as the demo CoC admin** (the public demo address refuses it): look up a public landmark address and expect `FOUND` with coordinates; send `"dvShelter": true` and expect 400 with `shelter.geocode.dv_address_not_sent`.
- Public path, private window, as the CoC admin: open a non-DV shelter's edit form and see the "Find coordinates from the address" button; open a DV shelter's edit form and see no such button. Pressing the button on the public demo answers "The lookup could not be done", which is the demo protection.
- Admin → Shelters loads; no count line while every active shelter has coordinates.

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start, V106 named in the log | The migration's transaction rolled back; the schema is still at 105. `docker tag fabt-backend:v0.77.0-lastgood fabt-backend:latest`; re-run the §5.4 compose line; keep the log for diagnosis. |
| Backend won't start, other cause | `docker logs fabt-backend`; retag `v0.77.0-lastgood`; re-run §5.4. If V106 has applied, leave it: 0.77.0 reads only the active row and ignores the two new nullable columns and the function. Confirm in the 0.77.0 startup log that Flyway validation passed with the schema one ahead of the JAR. **This start of 0.77.0 on schema 106 has not been rehearsed.** If Flyway refuses, run the undo below as the database owner, then start 0.77.0 again. |
| Platform operator cannot sign in | Full rollback. Tenant users are unaffected by the platform key. |
| Address lookup always "unavailable" | Not a rollback reason: hand typing works. Check that the VM reaches `geocoding.geo.census.gov`. To stop trying, set `FABT_GEOCODER_CENSUS_ENABLED=false` in the env file and recreate the backend (a re-login). |
| Frontend rollback | `docker tag fabt-frontend:v0.77.0-lastgood fabt-frontend:latest`, then the §5.4 compose line with `frontend` only. No re-login. The button and the count line disappear. |
| Full rollback | Retag both `-lastgood` as `latest`; `git checkout v0.77.0`; re-run §5.4. Leave V106 in place (see above). Everyone signs in again once more. |

**Undo of V106, only if 0.77.0 will not start on schema 106.** Valid whether or not a rotation has happened: the active row stays as it is.
```sql
DROP FUNCTION IF EXISTS platform_key_material_rotate(uuid, text, bytea, boolean, integer);
ALTER TABLE platform_key_material DROP CONSTRAINT IF EXISTS platform_key_material_retired_fields;
ALTER TABLE platform_key_material DROP COLUMN IF EXISTS rotated_at, DROP COLUMN IF EXISTS accept_until;
DELETE FROM flyway_schema_history WHERE version = '106';
```

---

## 8. Post-Deploy Housekeeping

- [x] `project_live_deployment_status.md` — v0.78.0; both image ids; bundle hash; HWM 106; 36 rules.
- [x] Execution record below.
- [ ] At least 24 h after: remove the `v0.73.x` to `v0.76.0` image tags. After a week: the v0.77.0 and v0.78.0 dumps (the dump alert fires at 10 days).
- [ ] First live rotation of the platform signing key: its own operator go, by `docs/operations/runbooks/rotate-platform-jwt-key.md`; then the ledger entry.
- [x] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## 9. Execution record

**Deployed 2027-01-01, live at 16:59Z.** Operator go: "Waive and deploy". Re-login notice waived.

| Step | Result |
|---|---|
| Before (16:57Z) | v0.77.0 / build 0.77.0 / HWM 105 / one key row `1|t|32`, 6 columns / 36 rules / 0 alerts / 9 containers / 0 exported vars / umask 0002 / 0 backend errors in 24 h; the Census service answers 200 from the host; bundle `index-Qkqb9Jpw.js` |
| §5.0 dump | `fabt-pre-v0.78.0-20270101-165740.dump`, 4.4 MB, mode 600, 43 tables; its own SSH command, umask 0002 |
| Script | Copied to the VM, checksums equal, started detached in a new SSH command at 16:57:57Z |
| §5.1 to §5.3 | Last-good tags kept; tag `v0.78.0`; window exactly `V106__platform_key_rotation.sql`; one `finding-a-bed-tonight-0.78.0.jar` holding V106; both images built; image reads its JAR, `same-jar`; frontend image carries the address lookup |
| §5.4 | Recreate at 16:59:10Z; backend UP and script done at 16:59:27Z. Flyway: "Successfully applied 1 migration", now at v106. |
| §6.1 (17:00Z) | `{"version":"0.78"}` / build 0.78.0 / 9 containers / HWM 106, V106 success / key row `1|t|t|t|32`, untouched / `fabt_app` rights `f|t` / 36 rules, 0 unhealthy / JAR `-rw-r--r--` / rotate, geocode and missing-coordinates without sign-in 401 / backup metric 1 / 0 alerts / 0 errors; bundle `index-KPNEVhpl.js` |
| §6.2 smoke | 23 of 23 passed on the first attempt, from the operator laptop (`logs/post-deploy-smoke-v0.78.0.log`) |
| §6.3, by API on the VM as the demo CoC admin | A public landmark address: `FOUND`, one candidate, coordinates correct to the building. `"dvShelter": true`: 400 `shelter.geocode.dv_address_not_sent`. Missing-coordinates: `{"count":0}`. The looked-up address does not appear in the backend log. 0 errors after. |
| §6.3, platform operator | The operator signed in as platform operator with an authenticator code after the deploy: works. |
| §6.3, not done | The shelter form and the Shelters tab were not opened by hand in a browser on the live site. |
| Rollback images | `fabt-backend:v0.77.0-lastgood`, `fabt-frontend:v0.77.0-lastgood` |

**No key was rotated.** The first live rotation remains a separate operator step.
