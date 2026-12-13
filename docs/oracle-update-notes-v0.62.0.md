# Deploy Runbook — v0.62.0 (nightly encrypted off-VM database backups + restore drill; one frontend fix)

**Release class:** Ops + frontend image — no backend rebuild, no migration, no `.env.prod` change, **no sign-out**. The frontend image IS rebuilt for one fix (DV policy toggle initial state, `DvPolicySettings.tsx`; a one-frame race that made the CI Playwright suite flaky since v0.61.0) and recreated alone (a few seconds of 502 at host nginx; sessions survive). Adds to the host: two pinned binaries (`age`, `rclone`), a nightly systemd timer, three config files under `/etc/fabt/` and a textfile metrics directory. Adds to compose: the `node-exporter` service (textfile collector only, no published port). Changes Prometheus: new scrape job `fabt-host` (bind-mounted `prometheus.yml`, new inode → `--force-recreate prometheus`) and the rule file `backup.rules.yml` (25 → 29 rules).

**From:** `v0.61.0` LIVE since 2026-12-13 19:26Z (HWM V101; 25 Prometheus rules; bucket4j ACTIVE; nginx limits enforced; AOP + Cloudflare-only origin). No scheduled backup exists today: the only dumps are pre-deploy snapshots in `~/fabt-backups/` on the VM's own disk.
**To:** `v0.62.0` — warroom 2026-12-13 item 1 (#244): nightly `pg_dump -Fc`, `age`-encrypted on the host to an operator-held recipient, manifest with Flyway HWM / KEK generation / checksums / row counts, uploaded by a bucket-scoped OCI service user that cannot delete, 14-day lifecycle, four alert rules, and a laptop restore drill with a ledger. Also closes the metric half of #214.

> **Steps inherited from v0.59.1** (`docs/oracle-update-notes-v0.59.1.md`, the previous ops-only Prometheus release) plus the host-timer install pattern from `docs/runbook.md` → "Edge Identity and Origin Lockdown" (Cloudflare range refresh timer). New here: §5.4–5.6 (tooling, operator-filled config, units) and §6.7 (laptop restore drill within the week).

---

## What's new in v0.62.0 (one-paragraph summary)

Until now the production database existed in exactly one place. `fabt-db-backup.timer` (03:17 UTC, `Persistent=true`) runs `/opt/fabt/db-backup.sh`: it dumps the database through `docker exec` into a 0700 temp dir, encrypts the dump with `age` to a recipient whose identity never exists on the VM, writes a JSON manifest (created_at, `flyway_hwm`, `kek_generation`, image ids, sizes, sha256 of plaintext and ciphertext, per-table row counts), uploads dump then manifest to the private bucket `fabt-db-backups` with `rclone` under the service user `fabt-db-backup-svc` (create/read/overwrite only; delete is refused — probed 2026-12-13), and writes `fabt_backup_*` gauges to `/var/lib/fabt/metrics/backup.prom`. The `node-exporter` compose service exposes that file to Prometheus; `FabtBackupStale` (36 h, critical), `FabtBackupFailed`, `FabtBackupKekMismatch` and `FabtBackupExporterDown` watch it; `OnFailure=` pings ntfy the same night. `scripts/ops/restore-drill.sh` on the laptop downloads the newest pair, verifies both checksums, decrypts, restores into a throwaway Postgres, asserts HWM / row counts / `tenant_dek` generation, optionally proves the KEK decrypts, and appends a ledger row.

---

## 1. Consulted Memories

```yaml
consulted:
  - file: feedback_runbook_compose_chain.md
    # why-cited: 5-file chain + --profile alerting on every compose command; prometheus + node-exporter named explicitly (profile-gated services never start by accident)
  - file: feedback_bind_mount_inode_pitfall.md
    # why-cited: prometheus.yml is a single-file bind mount — git checkout gives a new inode, so --force-recreate prometheus, never reload
  - file: feedback_never_print_rendered_secrets.md
    # why-cited: /etc/fabt/{backup.env,rclone.conf,oci-backup.config} are filled by the operator in vim and verified by NAME/COUNT only; never cat them
  - file: feedback_no_ip_in_repo.md
    # why-cited: VM address, OCIDs, fingerprints and the operator email stay in the operator's local record; templates carry placeholders only
  - file: feedback_runbook_groundtruth_vm.md
    # why-cited: container name finding-a-bed-tonight-postgres-1, owner role fabt, ports 9090/9091/9093 read from the VM 2026-12-13 (v0.61.0); re-check in §2
  - file: feedback_verify_doc_facts_against_source.md
    # why-cited: metric names from db-backup.sh write_metrics; rule names from backup.rules.yml; flags from the systemd units; env names from fabt-db-backup.env.example
  - file: feedback_counter_born_at_one_increase_zero.md
    # why-cited: gauges are written on the FIRST run (success or failure) so no rule evaluates against an absent series for long; FabtBackupExporterDown covers true absence
  - file: feedback_release_after_scans.md
    # why-cited: tag only after the PR's CI is green (ops-scripts job now runs db-backup.test.sh)
  - file: feedback_deploy_rehearsal_lessons.md
    # why-cited: two green rehearsal runs within 72 h of the tag; Step 8.17 is the backup+restore drill
  - file: feedback_rehearsal_drill_authoring_pitfalls.md
    # why-cited: files are streamed into containers over stdin — docker cp / in-container path args are rewritten by Git Bash
  - file: feedback_smoke_config_on_prod.md
    # why-cited: the smoke still runs after an ops-only deploy (§6.6); it proves nothing about backups but proves the stack was untouched
  - file: feedback_vm_mvn_package_before_docker_build.md
    # why-cited: NOT applicable — no image is built this release; §5.2 asserts the window is ops-only so this cannot regress silently
  - file: feedback_platform_login_via_ssh_tunnel.md
    # why-cited: not needed — no DemoGuard-protected call in these gates
  - file: feedback_cleanup_old_artifacts.md
    # why-cited: prune v0.60.x image tags ≥24 h after (#209); the old ~/fabt-backups snapshots keep their own 72 h / ledger rules
  - file: project_oci_db_backup_credentials.md
    # why-cited: LOCAL-ONLY record of namespace, user OCID, fingerprint, key path and the age recipient the operator types into /etc/fabt
  - file: project_live_deployment_status.md
    # why-cited: From-state v0.61.0; update to v0.62.0 with "29 rules; backup timer; node-exporter" in §8
  - file: project_priorities_2026_12_13.md
    # why-cited: warroom item 1 (#244) ships here; #214 metric half closes with it
  - file: feedback_legal_claims_review.md
    # why-cited: docs say "designed to support" recovery; no retention or compliance claim beyond the 14-day lifecycle rule that exists
```

---

## 2. Scope & Non-Scope

**Deploying:** v0.62.0 — nightly off-VM backups, their monitoring, and the restore drill tooling.

**From:** `v0.61.0`. Confirm on the VM:

```bash
cd ~/finding-a-bed-tonight && git describe --tags --always                        # v0.61.0
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules] | add | length'   # 25
curl -s http://localhost:9090/api/v1/targets | jq '[.data.activeTargets[].labels.job] | unique'   # no "fabt-host" yet
systemctl list-timers --all | grep -c fabt-db-backup                               # 0
docker ps --format '{{.Names}}' | grep -c node-exporter                            # 0
ls /etc/fabt/                                                                      # cloudflare-ranges.env only
command -v age rclone | wc -l                                                       # 0
```

**To:** `v0.62.0`. `/api/v1/version` stays `0.61`; `/actuator/info` stays `0.61.0` (backend not rebuilt, pom unchanged — same convention as v0.59.1); the backend container is **not** recreated; the frontend container IS rebuilt and recreated (DV toggle fix).

**What does NOT change:** backend image; Flyway V101; `.env.prod` (unchanged — the backup reads nothing from it); host nginx; ufw (no new listener: node-exporter publishes no port); Alertmanager config (existing ntfy + email receivers route the new `severity` labels).

**Non-scope:** per-tenant DEK rotation (#216); backup of Prometheus TSDB / Grafana / evidence files; a second bucket region; restoring to a different schema version.

---

## 3. Service-Recreate Matrix

| Service | What triggers recreate | Changed? | Recreate required? |
|---|---|---|---|
| `prometheus` | `prometheus.yml` (new job `fabt-host`) + `deploy/prometheus/backup.rules.yml` replaced by `git checkout` (bind mounts, new inodes) | ☑ | ☑ — `--force-recreate prometheus` |
| `node-exporter` | new compose service (observability profile, named explicitly) | ☑ (new) | ☑ — `up -d node-exporter` |
| `backend` | no source / pom / env change | ☐ | ☐ (no forced re-login) |
| `frontend` | `DvPolicySettings.tsx` initial-state fix → image rebuild (bundle hash changes) | ☑ | ☑ — `docker build --no-cache` + `--force-recreate frontend` (no backend touch, no sign-out) |
| `alertmanager` | unchanged | ☐ | ☐ |
| `postgres` | unchanged (dump is read-only) | ☐ | ☐ |
| Host systemd | new `fabt-db-backup.{service,timer}`, `fabt-db-backup-failed.service` | ☑ (new) | `daemon-reload` + `enable --now` |
| Host `nginx` / ufw | unchanged | ☐ | ☐ |

---

## 4. Pre-Deploy Gates

- [ ] **Rehearsal within 72 h** — `logs/rehearsal-v0.62.0-run*.log` ends `REHEARSAL PASS` twice; Step 4.5 shows 8 rule files valid + 6 test files SUCCESS; Step 8.17 green (dry-upload → decrypt → pg_restore → assertions).
- [ ] **CI green on the PR, then on main** (`ops-scripts` runs `db-backup.test.sh` 12/12; `prometheus-rules` runs `backup.test.yml`).
- [ ] **CHANGELOG `[v0.62.0]`** heading carries the ship date (flip from "planned" in §8).
- [ ] **Git tag + GitHub release** — `git tag v0.62.0 && git push origin v0.62.0`; `gh release create v0.62.0 --generate-notes`; notes lead with "ops-only; nightly off-VM backups; no sign-out".
- [ ] **Operator has the local record open** (`project_oci_db_backup_credentials.md`): namespace, compartment OCID, user OCID, fingerprint, tenancy OCID, age recipient, and the service key file on the laptop. **Password manager** holds the age identity and `FABT_ENCRYPTION_KEY` gen 2 (inventory 2026-12-13).
- [ ] **ntfy URL + topic** values available (same as `/etc/fabt/cloudflare-ranges.env`; copy by name with `grep -E '^FABT_ALERT_NTFY_(URL|TOPIC)=' /etc/fabt/cloudflare-ranges.env | sudo tee -a /etc/fabt/backup.env` — never echo them).
- [ ] **VM: no shell-exported vars** — `env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'` → 0.
- [ ] **VM: before-values** — rule count 25; 0 alerts; 0 ERROR lines; `df -h /` (the dump is written to `/tmp` then removed; ~5 MB today).
- [ ] **Laptop: `rclone` installed** for §6.7 (`winget install Rclone.Rclone`) and a read-capable remote (`~/.fabt-oci-keys/db-backup-svc.ociconfig` profile, or the operator's own OCI profile).

---

## 5. Deploy Steps

### 5.1. Preserve last-good tags, then checkout v0.62.0 on the VM

```bash
docker tag fabt-frontend:latest fabt-frontend:v0.61.0-lastgood && docker tag fabt-backend:latest fabt-backend:v0.61.0-lastgood
cd ~/finding-a-bed-tonight && git fetch origin --tags && git checkout v0.62.0 && git log --oneline -1
```

### 5.2. Verify the window is ops-only

```bash
git diff --stat v0.61.0..v0.62.0 -- backend/src/main/ infra/docker/ backend/pom.xml   # expect EMPTY (no backend change)
git diff --stat v0.61.0..v0.62.0 -- frontend/src/ | tail -1                            # 1 file: DvPolicySettings.tsx
git diff --stat v0.61.0..v0.62.0 -- deploy/ scripts/ops/ prometheus.yml docker-compose.yml | tail -1
```

### 5.3. Validate the rules Prometheus is about to load, with the prod image

```bash
docker run --rm -v "$HOME/finding-a-bed-tonight/deploy/prometheus:/rules:ro" --entrypoint sh prom/prometheus:v2.51.0 \
  -c 'set -e; for f in /rules/*.rules.yml; do promtool check rules "$f"; done; for f in /rules/tests/*.test.yml; do promtool test rules "$f"; done'
# Expect 8x "SUCCESS: N rules found" (backup.rules.yml: 4) and 6x "SUCCESS". A failure here means STOP.
docker run --rm -v "$HOME/finding-a-bed-tonight/prometheus.yml:/p.yml:ro" --entrypoint promtool prom/prometheus:v2.51.0 check config /p.yml   # SUCCESS
```

### 5.4. Install the pinned host tooling

```bash
sudo apt-get install -y unzip >/dev/null
sudo bash scripts/ops/install-backup-tooling.sh        # age v1.4.0 + rclone v1.76.1, sha256-checked; creates /var/lib/fabt/metrics /etc/fabt /opt/fabt
age --version; rclone version | head -1
```

### 5.5. Operator-filled configuration (three files; never print them)

From the **laptop** (one `scp`; the key is the service user's private key, 0600):

```bash
ssh <vm> 'mkdir -p ~/fabt-secrets/oci && chmod 700 ~/fabt-secrets/oci'
scp ~/.fabt-oci-keys/fabt-db-backup-svc.pem <vm>:~/fabt-secrets/oci/db-backup.pem && ssh <vm> 'chmod 600 ~/fabt-secrets/oci/db-backup.pem'
```

On the **VM**, copy the three templates and fill the placeholders in `vim` from the local record (`HISTFILE` unset):

```bash
unset HISTFILE
sudo install -m 600 -o root -g root deploy/systemd/oci-backup.config.example /etc/fabt/oci-backup.config && sudo vim /etc/fabt/oci-backup.config   # user, fingerprint, tenancy; key_file already correct
sudo install -m 600 -o root -g root deploy/systemd/rclone.conf.example      /etc/fabt/rclone.conf       && sudo vim /etc/fabt/rclone.conf        # namespace, compartment
sudo install -m 600 -o root -g root deploy/systemd/fabt-db-backup.env.example /etc/fabt/backup.env      && sudo vim /etc/fabt/backup.env         # AGE_RECIPIENT (the full age1pq1… line), ntfy URL + topic
# Structural checks (names/counts only):
sudo grep -cE '^(user|fingerprint|tenancy|region|key_file)=' /etc/fabt/oci-backup.config     # 5
sudo grep -cE 'REPLACE|replace-me|example\.invalid' /etc/fabt/oci-backup.config /etc/fabt/rclone.conf /etc/fabt/backup.env   # 0 (each file)
sudo grep -cE '^AGE_RECIPIENT=age1pq1' /etc/fabt/backup.env                                  # 1
sudo rclone --config /etc/fabt/rclone.conf lsd fabt:fabt-db-backups >/dev/null && echo "bucket reachable as the service user"
```

### 5.6. Install the units and start the timer

```bash
sudo install -m 755 scripts/ops/db-backup.sh /opt/fabt/db-backup.sh
sudo cp deploy/systemd/fabt-db-backup.service deploy/systemd/fabt-db-backup.timer deploy/systemd/fabt-db-backup-failed.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now fabt-db-backup.timer
systemctl list-timers fabt-db-backup.timer --no-pager | sed -n 2p            # NEXT = tomorrow 03:17–03:22 UTC
```

### 5.7. Rebuild the frontend image (one source file changed)

```bash
cd ~/finding-a-bed-tonight && docker build --no-cache -f infra/docker/Dockerfile.frontend -t fabt-frontend:latest . 2>&1 | tail -2
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}} {{.CreatedSince}}' | grep '^fabt-frontend:latest'   # new id, seconds ago
```

### 5.7b. Recreate prometheus, start node-exporter, recreate frontend (full compose chain)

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
    up -d --no-deps --force-recreate prometheus node-exporter frontend
until curl -fsS http://localhost:9090/-/ready >/dev/null 2>&1; do sleep 2; done; echo "prometheus ready"
docker ps --format '{{.Names}} {{.Status}} {{.Ports}}' | grep node-exporter        # Up …, NO published ports
until curl -fsS http://localhost:8081/api/v1/version >/dev/null 2>&1; do sleep 1; done; echo "frontend serving"
docker tag fabt-frontend:latest fabt-frontend:v0.62.0
```

### 5.8. First backup, by hand

```bash
sudo systemctl start fabt-db-backup.service && journalctl -u fabt-db-backup -n 20 --no-pager | grep -E 'db-backup\]'
# Last line: "[db-backup] … OK fabt-<ts> flyway=101 kek_gen=2 cipher=<n>B dest=fabt-db-backups/prod/<YYYY>/<MM> dry_upload=0"
```

---

## 6. Post-Deploy Gates

### 6.1. Rules loaded (the monitoring deliverable)

```bash
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules] | add | length'                                  # 29
curl -s http://localhost:9090/api/v1/rules | jq -r '.data.groups[] | select(.name=="fabt_backup") | .rules[].name'       # FabtBackupStale FabtBackupFailed FabtBackupKekMismatch FabtBackupExporterDown
curl -s http://localhost:9090/api/v1/rules | jq '[.data.groups[].rules[] | select(.health!="ok")] | length'              # 0 (after the first evaluation, ≤60 s)
```

### 6.2. node-exporter scraped; gauges present and sane

```bash
curl -s http://localhost:9090/api/v1/targets | jq -r '.data.activeTargets[] | select(.labels.job=="fabt-host") | .health'   # up
curl -s 'http://localhost:9090/api/v1/query?query=fabt_backup_last_run_success' | jq -r '.data.result[0].value[1]'          # 1
curl -s 'http://localhost:9090/api/v1/query?query=fabt_backup_kek_generation' | jq -r '.data.result[0].value[1]'            # 2
curl -s 'http://localhost:9090/api/v1/query?query=time()-fabt_backup_last_success_timestamp_seconds' | jq -r '.data.result[0].value[1]'   # small (seconds since §5.8)
cat /var/lib/fabt/metrics/backup.prom | grep -vE '^#'                                                                       # 5 gauges
```

### 6.3. The pair is in the bucket and readable; the manifest says what the DB says

```bash
sudo rclone --config /etc/fabt/rclone.conf lsf fabt:fabt-db-backups/prod/ --recursive --files-only   # <name>.dump.age + <name>.manifest.json
sudo rclone --config /etc/fabt/rclone.conf cat fabt:fabt-db-backups/prod/$(date -u +%Y/%m)/$(sudo rclone --config /etc/fabt/rclone.conf lsf fabt:fabt-db-backups/prod/ --recursive --files-only | grep manifest | sort | tail -1 | xargs basename) \
  | jq '{flyway_hwm,kek_generation,size_bytes_cipher,row_counts:{tenant,shelter,tenant_dek}}'
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "select count(*) from tenant"                   # == row_counts.tenant
```

### 6.4. Least privilege still holds (delete refused) and nothing secret leaked

```bash
sudo rclone --config /etc/fabt/rclone.conf delete fabt:fabt-db-backups/prod/<the manifest object> 2>&1 | grep -ciE 'notauthorized|bucketnotfound|403|404'   # ≥1: refused
sudo rclone --config /etc/fabt/rclone.conf lsf fabt:fabt-db-backups/prod/ --recursive --files-only | wc -l                                              # still 2
journalctl -u fabt-db-backup --no-pager | grep -ciE 'AGE-SECRET|ocid1\.|password'                                                                         # 0
ls -la /tmp | grep -c fabt-backup                                                                                                                         # 0 (temp dir removed)
```

### 6.5. Failure path wired (optional, 1 minute)

```bash
sudo systemctl start fabt-db-backup-failed.service && echo "ntfy message received on the operator phone"   # one high-priority test message; no secrets in it
```

### 6.6. Application untouched; alerts quiet

```bash
curl -s https://findabed.org/api/v1/version                              # {"version":"0.61"}
docker ps --format '{{.Names}} {{.Status}}' | grep fabt-backend                     # Up <unchanged, days>
curl -s https://findabed.org/login | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js'  # CHANGED bundle (frontend rebuilt); verify /admin DV toggle in incognito shows the tenant's real state on first paint
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # 0 (give FabtBackupExporterDown 15 min if it was pending)
docker logs fabt-backend --since 30m 2>&1 | grep -c '"level":"ERROR"'    # 0
# Laptop smoke (paced): FABT_BASE_URL=https://findabed.org SMOKE_RETRIES=0 npx playwright test --config=deploy/playwright.config.ts --project=chromium --reporter=list --fail-on-flaky-tests post-deploy-smoke  → 18/18
```

### 6.7. Laptop restore drill — within the week (acceptance gate for #244)

```bash
cd <laptop checkout>
scripts/ops/restore-drill.sh --from latest --with-kek --operator <initials> --rclone-remote <read-capable remote>
# Expect: cipher_sha256 ok, plain_sha256 ok, flyway_hwm ok, rows_* ok (8), tenant_dek_generation ok, kek_plaintext_proof ok, "PASS … ledger row appended"
git add docs/operations/backup-restore-ledger.md && git commit -m "ops(#244): first restore drill"
```

---

## 7. Rollback Matrix

| Symptom | Action |
|---|---|
| `install-backup-tooling.sh` sha256 MISMATCH | STOP. Nothing installed. Re-pin from the upstream release page in a PR; do not bypass the check. |
| §5.5 `rclone lsd` fails (auth) | Re-check the three files by field count; typical slips: fingerprint copied with a trailing space, wrong tenancy OCID, key file mode ≠ 0600. Nothing has been written anywhere. |
| §5.8 fails at `upload` | Backup metrics show `success 0`; `FabtBackupFailed` fires in 5 min. Fix config; re-run `systemctl start fabt-db-backup.service`. The dump never leaves `/tmp` unencrypted. |
| Prometheus refuses the config / rules | `git checkout v0.61.0 -- prometheus.yml deploy/prometheus/` then `--force-recreate prometheus`; investigate on the laptop. |
| Frontend regression on /admin | `docker tag fabt-frontend:v0.61.0-lastgood fabt-frontend:latest` then `--force-recreate frontend` (§5.1 preserves last-good tags first). |
| Need to back the whole release out | `systemctl disable --now fabt-db-backup.timer`; `docker compose <chain> rm -sf node-exporter`; `git checkout v0.61.0`; `--force-recreate prometheus`; frontend last-good as above. Objects already in the bucket are harmless and expire in 14 days. |

No step touches the application containers or the database contents; there is no data rollback to consider.

---

## 8. Post-Deploy Housekeeping

- [ ] CHANGELOG: `[v0.62.0] — planned` → ship date; append the execution record (§9) to this runbook; PR to main.
- [ ] `project_live_deployment_status.md` — v0.62.0; 29 rules; backup timer live (03:17 UTC); node-exporter; first pair object name.
- [ ] `project_resume_point.md` — drill due date (≤7 days), then quarterly.
- [ ] Issues: close **#244** with §6 evidence; comment **#214** (backup-age metric + alert shipped; rotation-metric half remains); **#209** prune `v0.60.x` image tags ≥24 h after.
- [ ] OpenSpec: archive `db-backup-offsite-restore-drill` (spec sync: `offsite-database-backup`, `backup-observability`, `backup-restore-drill`, `deploy-rehearsal` delta).
- [ ] Rotation plan: `docs/operations/secret-rotation-plan.md` gains the rule that every KEK rotation is followed by one backup + one drill under the new generation (and the previous generation's key stays in the password manager until that drill passes).

## Related changes

- `db-backup-offsite-restore-drill` (#244) — this release.
- `master-kek-dual-key-accept` (#200) — the KEK generation the manifest records; rotation runbook now records the new key off-VM (task 1.5).
- `edge-identity-and-rate-limits` — the systemd timer + ntfy `OnFailure=` pattern reused here.

## 9. Execution Record (2026-12-13)

| Step | Time (UTC) | Result |
|---|---|---|
| Merge #261 → main `aef9a88` | 21:58 | CI + Push green; E2E failed on Maven Central HTTP 429 (jar-plugin pom; cache was a hit but lacked it) → re-run green 22:25. Logged on #227. |
| Tag + release `v0.62.0` | 22:27 | https://github.com/ccradle/finding-a-bed-tonight/releases/tag/v0.62.0 |
| §5.1 last-good tags, checkout | 22:28 | `fabt-{frontend,backend}:v0.61.0-lastgood`; HEAD `aef9a88` |
| §5.2 diff class | 22:28 | backend/infra/pom: 0 lines; frontend/src: 1 file (`DvPolicySettings.tsx`) |
| §5.3 promtool (prod image v2.51.0) | 22:30 | `check rules` 4 found; `test rules` SUCCESS. (An ad-hoc gate that mounted `tests/` alone reported FAILED because `../backup.rules.yml` was outside the mount — the runbook command above mounts the whole directory and is correct.) |
| §5.4 tooling | 22:29 | age v1.4.0, rclone v1.76.1 (sha256-pinned); `unzip` installed |
| §5.5 config | 22:02 | key `scp`'d (sha256 identical to laptop, CRLF stripped), three `/etc/fabt` files 600 root; structural checks 5/0/1/2; `rclone lsd` reachable |
| §5.6 units | 22:30 | timer enabled, next `Mon 2026-12-14 03:18 UTC` |
| §5.7 frontend | 22:30 | `fabt-frontend:latest` `02543eff4d88` → tagged `v0.62.0` |
| §5.7b recreate | 22:30 | prometheus + node-exporter + frontend; frontend serving in 1 s; backend untouched (Up 3 h) |
| §5.8 first backup | 22:31 | `fabt-20261213T223122Z` flyway=101 kek_gen=2 cipher=3,544,725 B; dump + manifest in `prod/2026/12/`; duration 2 s |
| §6 gates | 22:33 | 29 rules (4 `fabt_backup`); `fabt-host` target up; `fabt_backup_last_run_success{env="prod"}=1`; `fabt_backup_kek_generation=2`; delete as svc user refused (`BucketNotFound`, 2 objects remain); TSDB history intact; 0 alerts; 0 ERROR; bundle `index-Bc4siKmb.js`; `/login` 200 |
| Smoke (laptop) | 22:36 | 18/18, `logs/post-deploy-smoke-v0.62.0.log` |

Open: §6.7 laptop restore drill (acceptance, within the week; ledger row #1) and the OpenSpec archive after it.

