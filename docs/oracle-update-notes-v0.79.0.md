# Oracle VM update notes — v0.79.0 — The search results on a map the site serves itself; a DV shelter is never drawn

> No migration. No new setting, no compose change, no host nginx change, no Postgres or Prometheus change. Only the backend and frontend containers are recreated. No new outside connection: the map is drawn from a file already on the server (§2).

**From:** `v0.78.0` LIVE since 2027-01-01 16:59Z (backend `0.78.0`; Flyway HWM 106; 36 Prometheus rules). **To:** `v0.79.0` — backend `0.79.0`, Flyway HWM **106** (unchanged), **36** rules (unchanged). **One forced tenant re-login** at the backend recreate.

## What's new in v0.79.0 (one-paragraph summary)

The search page has a "Map" button above the results (location-and-map L7). Pressing it loads the map as its own chunk and draws it from one PMTiles file on the site's own address; no request goes to another host and the content-security policy is unchanged. Each marker carries the open-bed count as text, has the shelter's name as its label, and opens the same card as the list by click, Enter or Space. A DV shelter is never drawn and nothing marks its absence. Offline the button is disabled and says why; a site with no map data has no button. "What's new" in the app announces the map, the place search, My Requests and the address lookup, retires two old entries, and shows the newest three when it appears by itself. `react-leaflet`, which nothing imported, is no longer a dependency (#445); `protomaps-leaflet` 5.1.0 is new. The backend's code is unchanged; it is rebuilt so the version it reports matches the release.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_deploy_umask_077_broke_image.md
    # why-cited: the v0.75.0 outage. §5.0 dump in its own SSH command; the script starts with umask 022 and reads the JAR inside the image before the recreate
  - file: feedback_prod_docker_build_pattern.md
    # why-cited: explicit docker build --no-cache for BOTH images + --force-recreate backend frontend (§5.4)
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: §5.3 runs mvn package on the VM and asserts one *-0.79.0.jar BEFORE docker build
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain; the same chain every time, so no container picks up a different setting
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: the §2 lines were run read-only on the live VM on 2027-01-01, including the map file's size, checksum and pointer
  - file: feedback_no_ip_in_repo.md
    # why-cited: the VM address never appears here
  - file: feedback_platform_login_via_ssh_tunnel.md
    # why-cited: §6.3 asks the operator to confirm platform sign-in after the backend recreate; how that session reaches the server is not written here
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the release PR's CI is green
  - file: feedback_smoke_spec_default_target.md
    # why-cited: smoke runs from the operator laptop with FABT_BASE_URL, which is required
  - file: feedback_smoke_config_on_prod.md
    # why-cited: --config=deploy/playwright.config.ts with the positional filter
  - file: feedback_stale_sw_on_deploy.md
    # why-cited: the search page changes; §6.3 uses a private window so the old cached app is not what is checked
  - file: feedback_rls_hides_dv_data.md
    # why-cited: §6.3 checks that no DV shelter is drawn; any count of shelters with coordinates uses the fabt owner and is read-only
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: no secret-bearing file is read; the env file is passed to compose by path only
not-applicable:
  - file: feedback_rehearsal_must_test_new_env_vars.md
    # no new environment variable: the map is found by a pointer file the site serves, not by a setting
```

---

## 2. Scope & Non-Scope

**In scope** (from `git diff --name-status v0.78.0..HEAD`)
- Frontend: `src/whatsNew/` (four entries added, two retired, the strip shows the newest three by itself) and their text.
- Frontend: new `src/map/` (`ResultsMap.tsx`, `ShelterMap.tsx`, `mapShelters.ts`, `mapTiles.ts`, `shelterMap.css`); `pages/OutreachSearch.tsx` (the button); `en.json`, `es.json`; `package.json` and its lock (`protomaps-leaflet` 5.1.0 added, `react-leaflet` removed).
- Frontend image: `infra/docker/nginx.conf.template` gains `location /tiles/` (a real 404 for a missing file, byte ranges, the same security headers); `infra/docker/Dockerfile.frontend` creates the empty directory it serves. **On this server that location is not reached**: the host web server answers `/tiles/` from its static directory first.
- `pom.xml` `0.79.0`. No backend source change.
- Laptop and CI only: `docker-compose.dev-nginx.yml`, `.github/workflows/e2e-tests.yml`, `e2e/fixtures/tiles/` (a 778 KB test map), `.gitattributes`, browser and unit tests, 14 approved pictures.
- Documents: new `docs/map-tiles.md`; `docs/government-adoption-guide.md`.

**Already on the server, placed 2027-01-01 19:36Z with the operator's go — not part of this deploy**
- `tiles/20261231/nc.pmtiles` in the host web server's static directory: North Carolina, zoom 0 to 15, 799,431,128 bytes, sha256 `bd3f5cdd45167d4c2115f949f477b29cb2112781f59674a1f0bf326fd96882c5` (also in a text file beside it). Extracted on the server from the Protomaps build of 2026-12-31 (OpenStreetMap data, ODbL).
- `tiles/current.json`: `{"file":"/tiles/20261231/nc.pmtiles","maxZoom":15,"build":"20261231"}`.
- Checked through Cloudflare that day: the pointer answers as JSON; byte-range requests answer 206 and are not cached by Cloudflare.

**Out of scope**
- `docker-compose.yml`, `deploy/`, dashboards, env files, Prometheus, Alertmanager, Postgres settings, host nginx, Cloudflare, KEK, backups, the database.
- A missing file under `/tiles/` answers 200 with the app's page on this server, not 404 (#452). No effect while the pointer and the file are both present; §6.1 checks that they are.
- No key is rotated. The first live rotation of the platform signing key remains its own operator step.
- Review of new wording by a native Spanish speaker (#396): open. The map's Spanish text ships unreviewed.
- Marker grouping: shelters a few blocks apart overlap until zoomed in.

**What users on the demo site will see.** Errors for up to a minute while the app restarts, then the sign-in screen, once. After signing in, a "Map" button above the search results. Pressing it reads about 190 KB of map data for the first view and under 1 MB when zoomed all the way in. Nothing of the map is downloaded by someone who does not press it.

**From-state check (read-only, on the VM):**
```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                                   # v0.78.0
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'                          # 0.78.0
P=finding-a-bed-tonight-postgres-1
docker exec $P psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 106
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'            # 36
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length           # 0
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                                    # 0
umask                                                                                          # 0002 or 0022, never 0077
docker exec fabt-frontend sh -c 'ls /usr/share/nginx/html/assets | grep -c "^ShelterMap-.*\.js$"'   # 0 (1 after)
T=/var/www/findabed-docs/tiles
stat -c '%s %a' $T/20261231/nc.pmtiles                                                         # 799431128 644
cut -c1-64 $T/20261231/nc.pmtiles.sha256.txt                                                   # bd3f5cdd…882c5
jq -c . $T/current.json                                                                        # {"file":"/tiles/20261231/nc.pmtiles","maxZoom":15,"build":"20261231"}
curl -s -o /dev/null -w '%{http_code}\n' -H 'Range: bytes=0-126' https://findabed.org/tiles/20261231/nc.pmtiles   # 206
```

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `backend` + `frontend` | Both images rebuilt (JAR 0.79.0; frontend with the map) | ☑ | ☑ (`--force-recreate`, §5.4) |
| host `nginx` | — | ☐ | ☐ |
| `postgres` | — | ☐ | ☐ |
| `prometheus` | — | ☐ | ☐ |
| `grafana`, `jaeger`, `otel-collector`, `alertmanager`, `node-exporter` | — | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [x] **Rehearsal within 72 h, green, on the release code**: PASS 2027-01-01 21:27Z on the final code, commit `0e4176ec` with pom `0.79.0` (`logs/rehearsal-v0.79.0-run3-20270101T2126Z.log`, id 20270101-162659; the checkout stayed on that branch throughout). One `Permissions-Policy` header on pages and the API; the file-owner check ran for both images; Step 8.11b passed; all 21 smoke tests passed. The three lines under `WARNINGS` are the two known ones in #440. **Run 1** (19:47Z, id 20270101-144700) passed on the code before the "What's new" update. **Run 2** (21:04Z) FAILED at the smoke gate: smoke test 18 looked for the "What's new" entry `chat-plain-questions` by name, and that entry was retired in this release; the test now looks for any entry. The rehearsal stack has no map file, so it exercises the release with no "Map" button; the map itself is covered by the eight browser tests in CI.
- [x] **Backend suite**, **frontend unit suite, lint and build**, and the **browser suites**: CI on the release PR, and on `main` after the merge.
- [x] **Legal-language scan** — 0 flagged in tracked files.
- [x] **Release PR merged; CI green on main** — pom `0.79.0`, CHANGELOG `[v0.79.0]` with its date, this runbook.
- [x] **Re-login notice, or the operator's waiver.**
- [x] **Time of day** — not between 03:00 and 03:45 UTC, when the nightly backup runs. Check with `systemctl list-timers fabt-db-backup.timer`.
- [x] **Git tag + GitHub release** — notes lead with the map, say that it asks no other host for anything and never draws a DV shelter, and credit OpenStreetMap.
- [x] **SSH access confirmed.**
- [x] **VM: before-values** — bundle hash; errors in 24 h; active alerts; the §2 lines.
- [x] **Laptop**: `rm -rf e2e/playwright/deploy/.auth`.

---

## 5. Deploy Steps

### 5.0. Database dump — in its own SSH command
```bash
docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-v0.79.0-$(date -u +%Y%m%d-%H%M%S).dump
chmod 600 "$(ls -t ~/fabt-backups/fabt-pre-v0.79.0-*.dump | head -1)"
docker exec -i finding-a-bed-tonight-postgres-1 pg_restore -l < "$(ls -t ~/fabt-backups/fabt-pre-v0.79.0-*.dump | head -1)" | grep -c 'TABLE DATA'   # more than 40
```
The file is protected with `chmod`, not with `umask 077`. **Do not start the deploy script from this command.** On 2026-12-28 a `umask 077` set here carried into the build and took the site down for 4 minutes.

### 5.1. Preserve last-good image tags
```bash
docker tag fabt-backend:v0.78.0  fabt-backend:v0.78.0-lastgood
docker tag fabt-frontend:v0.78.0 fabt-frontend:v0.78.0-lastgood
```

### 5.2. Checkout the tag and verify the window
```bash
umask 022
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.79.0 && git describe --tags --exact-match   # v0.79.0
git diff --name-only v0.78.0..v0.79.0 -- backend/src/main docker-compose.yml prometheus.yml grafana/ deploy/ infra/   # exactly: infra/docker/Dockerfile.frontend and infra/docker/nginx.conf.template
find . -path ./.git -prune -o -path ./backend/target -prune -o ! -perm -004 -print | wc -l   # 0
```
Any other file listed means the window is not the one rehearsed: STOP. A number other than 0 on the last line means unreadable files in the checkout: STOP.

### 5.3. Build both images — `mvn package` FIRST, assert the JAR, THEN docker build, THEN read the JAR inside the image
Run §5.1 to §5.4 as a script **copied to the VM as a file** (`scp`), checksum compared, started detached **in a new SSH command**. The script starts with `umask 022` and keeps every line below. The site stays up during the build.
```bash
mvn -B -DskipTests -f backend/pom.xml clean package -q
ls -la backend/target/*.jar            # exactly one *-0.79.0.jar — if it says 0.78.0, STOP
docker build --no-cache -f infra/docker/Dockerfile.backend  -t fabt-backend:v0.79.0  -t fabt-backend:latest  .
docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:v0.79.0 -t fabt-frontend:latest .
# the images can read their own files, and the image holds the JAR just built. Otherwise STOP: nothing has been recreated yet.
docker run --rm --entrypoint sh fabt-backend:v0.79.0 -c 'test -r app.jar && echo readable'                                   # readable
[ "$(sha256sum backend/target/*.jar | cut -d' ' -f1)" = "$(docker run --rm --entrypoint sha256sum fabt-backend:v0.79.0 /app/app.jar | cut -d' ' -f1)" ] && echo same-jar   # same-jar
docker run --rm --entrypoint sh fabt-frontend:v0.79.0 -c 'find /usr/share/nginx/html /etc/nginx/templates /usr/share/nginx/tiles ! -perm -004 | wc -l'   # 0
docker run --rm --entrypoint sh fabt-frontend:v0.79.0 -c 'ls /usr/share/nginx/html/assets | grep -c "^ShelterMap-.*\.js$"'   # 1: the map chunk is in the image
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
until curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"'; do echo "waiting..."; sleep 3; done; echo "backend is UP"
docker exec fabt-frontend nginx -t 2>&1 | tail -1                          # syntax is ok
```

**Keep `--no-deps` and the two service names.** Since the Docker upgrade of 2026-12-27 (Compose 5.8.1), a plain `up` recreates all nine containers once, Postgres included. That is harmless but a longer outage, and it is not part of this release.

## 6. Post-Deploy Gates

### 6.1. Version, schema, rules, the map's files, headers, alerts, errors
```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.79"}
curl -sf http://localhost:9091/actuator/info | jq -r '.build.version'    # 0.79.0
docker ps -q | wc -l                                                     # 9
P=finding-a-bed-tonight-postgres-1
docker exec $P psql -U fabt -d fabt -tAc "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"   # 106 (unchanged)
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[]] | length'   # 36
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[] | select(.health!="ok")] | length'   # 0
docker exec fabt-frontend sh -c 'ls /usr/share/nginx/html/assets | grep -c "^ShelterMap-.*\.js$"'   # 1 (0 before)
docker exec fabt-backend sh -c 'ls -l app.jar' | cut -c1-10                                        # -rw-r--r--
# the map's data, as a browser gets it
curl -s https://findabed.org/tiles/current.json | jq -c .                # {"file":"/tiles/20261231/nc.pmtiles","maxZoom":15,"build":"20261231"}
curl -s -o /dev/null -w '%{http_code} %{size_download}\n' -H 'Range: bytes=0-126' https://findabed.org/tiles/20261231/nc.pmtiles   # 206 127
# headers: still one of each, and the policy still names no other host
curl -s -D - -o /dev/null https://findabed.org/login | tr -d '\r' | grep -ic '^permissions-policy:'            # 1
curl -s -D - -o /dev/null https://findabed.org/login | tr -d '\r' | grep -i '^content-security-policy:' | grep -c "connect-src 'self'"   # 1
# after one Prometheus scrape (about a minute):
curl -s 'http://localhost:9090/api/v1/query?query=fabt_backup_last_run_success' | jq -r '.data.result[0].value[1]'   # 1
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # same as §4 (expect 0)
docker logs fabt-backend --since 15m 2>&1 | grep -c '"level":"ERROR"'                  # 0
```

### 6.2. Mandatory smoke gate (run from the OPERATOR LAPTOP)
```bash
cd <laptop checkout>/e2e/playwright && rm -rf deploy/.auth
FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium \
    --reporter=list --fail-on-flaky-tests post-deploy-smoke 2>&1 | tee ../../logs/post-deploy-smoke-v0.79.0.log
# Expect every test to pass on the first attempt. FABT_BASE_URL is required.
```

### 6.3. Behaviour checks
- **The map, public path, private window, as the demo outreach worker:** the search page shows "Map" above the results. Pressing it draws the map with a marker for each listed shelter that has coordinates; zooming in shows street names; a marker opens the same card as the list; the corner credit reads "© OpenStreetMap". In the browser's network panel every map request is to `findabed.org` and answers 206, and the console shows no content-security error.
- **As the demo DV outreach worker:** the DV shelter is in the list and not on the map, and the map says nothing about it.
- **Platform operator sign-in still works** after the backend recreate (no platform code changed).
- Sign-in, search, and a shelter's card work as before for someone who never presses "Map".

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| Backend won't start | `docker logs fabt-backend`; `docker tag fabt-backend:v0.78.0-lastgood fabt-backend:latest`; re-run the §5.4 compose line. The schema is the same for both versions. |
| The map is blank, slow, or breaks the search page | Fastest, no restart and no re-login: move `tiles/current.json` out of the static directory. The "Map" button disappears at the next page load and the rest of the page is as before. Put the file back to restore it. |
| Search page broken even without the pointer | Frontend rollback: `docker tag fabt-frontend:v0.78.0-lastgood fabt-frontend:latest`, then the §5.4 compose line with `frontend` only. No re-login. |
| Platform operator cannot sign in | Full rollback. |
| Full rollback | Retag both `-lastgood` as `latest`; `git checkout v0.78.0`; re-run §5.4. Everyone signs in again once more. The map file can stay: nothing in 0.78.0 asks for it. |

---

## 8. Post-Deploy Housekeeping

- [x] `project_live_deployment_status.md` — v0.79.0; both image ids; bundle hash; HWM 106; 36 rules; the map file and its build.
- [x] Execution record below.
- [ ] At least 24 h after: remove the `v0.73.x` to `v0.77.0` image tags. After a week: the v0.78.0 and v0.79.0 dumps (the dump alert fires at 10 days).
- [ ] The map file is refreshed by `docs/map-tiles.md`; once a year is enough.
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## 9. Execution record

**Deployed 2027-01-01 22:46Z. Live and verified.** Tag `v0.79.0` on `a52b8680`. Sign-in notice waived by the operator.

| Step | Result |
|---|---|
| §2 from-state, 22:44Z | checkout `v0.78.0`; backend `0.78.0`; HWM 106; 36 rules; 0 alerts; 0 errors in 24 h; 9 containers; no exported app variables; umask 0002; map chunk 0; map file 799,431,128 bytes, mode 644, pointer as recorded; bundle `index-KPNEVhpl.js` |
| §5.0 dump | Own SSH command; 4,382,483 bytes; 43 tables |
| Script | Copied as a file; checksums equal; started detached in a new SSH command (umask 0002 there; the script sets 022) |
| §5.1 to §5.3 | Last-good tags kept; window exactly the two expected files; one `*-0.79.0.jar`; both images built; `same-jar`; frontend image readable and carries the map chunk |
| §5.4 recreate | 22:46:31Z; backend UP by 22:46:48Z (17 s); 9 containers |
| §6.1 | Public `{"version":"0.79"}`; backend `0.79.0`; HWM 106; 36 rules, 0 unhealthy; map chunk 1; `app.jar` `-rw-r--r--`; pointer answers as JSON; byte range 206 with 127 bytes; one `Permissions-Policy` header; policy still `connect-src 'self'`; backup metric 1; 0 alerts; 0 errors |
| §6.2 smoke | 23 passed on the first attempt (`logs/post-deploy-smoke-v0.79.0.log`) |
| Images | backend `624e6c3d079f`, frontend `9267781cce3a`; last-good `2db8297cd8fb` / `7ab8e236a3ae`; bundle `index-BHN_1_aW.js` |

**§6.3 behaviour, in a real browser from the operator laptop, read-only**
- Demo outreach worker, phone width: "Map" above the results; 10 markers for 10 listed shelters; every map request went to the site's own address and answered 206; first view read about 380 KB in 6 requests, and four zoom steps brought the total to about 1.1 MB in 20; a marker opened the shelter's card by keyboard. These are higher than the figures measured on the laptop (about 190 KB and 940 KB) with a file of the Raleigh area only.
- Demo DV outreach worker: 13 results, 3 of them DV shelters, none with a position in the server's answer; 10 markers, none for a DV shelter; no DV shelter's name in the map's text or labels; nothing beside the map says anything is missing.
- **Not checked by hand:** the "What's new" strip on the live site, Safari, a real phone. Platform operator sign-in is the operator's check.

**Found during the check, both filed**
- #455: Cloudflare adds its analytics script to pages in a browser; the content-security policy refuses it, leaving one console error per page. Not from this release. Switching it off is an operator step in Cloudflare.
- #456: the map's credit line repeats itself. The required OpenStreetMap credit is shown.

**Rehearsal history for this release:** three runs; run 2 failed at the smoke gate on a test that named a retired "What's new" entry (§4).
