# Runbook — Restore the FABT database from an off-VM backup

**Scope:** Recover the `fabt` database from the nightly encrypted dump in the OCI bucket `fabt-db-backups`, either onto a rebuilt VM (total loss) or into a throwaway database (drill, forensic read). Companion to `scripts/ops/db-backup.sh` (what writes the backups), `scripts/ops/restore-drill.sh` (what rehearses this on the laptop), and `backup-restore-ledger.md` (where each drill is recorded). OpenSpec: `db-backup-offsite-restore-drill` (#244).

> **Read on the bad night, before typing anything:** a dump is only half of a restore. Every `tenant_dek` row inside it is wrapped by the master KEK generation recorded in the manifest (`kek_generation`). Without that exact generation's `FABT_ENCRYPTION_KEY` the rows restore but every encrypted column (TOTP secrets, webhook secrets, redacted DV data) is unreadable. The KEK, the age identity and the other `.env.prod` values live in the operator's password manager (inventory 2026-12-13). Check they are reachable first.

## §0 What you need

| Item | Where | Why |
|---|---|---|
| age identity (`AGE-SECRET-KEY-1…`) | password manager, also `~/.fabt-oci-keys/fabt-db-backup-age-identity.txt` on the operator laptop | decrypts the dump; the VM never holds it |
| `FABT_ENCRYPTION_KEY` for the manifest's `kek_generation` (+ `FABT_ENCRYPTION_KEK_GENERATION`) | password manager | unwraps `tenant_dek`; wrong generation = unreadable encrypted columns |
| the other `.env.prod` secrets (`FABT_DB_APP_PASSWORD`, `FABT_DB_OWNER_PASSWORD`, `FABT_JWT_SECRET`, `FABT_ALERT_SMTP_PASSWORD`) | password manager | only for the full-VM-loss path |
| a reader for the bucket | laptop `rclone` with the operator's OCI profile, **or** the VM's `/etc/fabt/rclone.conf` (service user: read + write, no delete) | downloads the pair |
| `age` ≥ 1.4.0, `rclone`, `jq`, Docker | laptop or rebuilt VM (`scripts/ops/install-backup-tooling.sh` pins them for the VM) | tooling |

Never paste any of these values into a chat, a ticket or a shell history. Export them for one command with `read -s`, or type them into `vim` with `HISTFILE` unset.

## §1 Pick the backup

```bash
rclone lsf fabt:fabt-db-backups/prod/ --recursive --files-only | sort | tail -6     # newest pair at the bottom
rclone cat fabt:fabt-db-backups/prod/<YYYY>/<MM>/<name>.manifest.json | jq '{created_at,flyway_hwm,kek_generation,size_bytes_cipher,row_counts}'
```

Rules: the pair is complete only if **both** `.dump.age` and `.manifest.json` exist (the script uploads the manifest last). Prefer the newest pair whose `kek_generation` matches a KEK you hold. The lifecycle rule deletes objects after 14 days, so "the newest" is never older than that.

## §2 Drill path (laptop, throwaway database) — the quarterly exercise

```bash
cd <laptop checkout>
scripts/ops/restore-drill.sh --from latest --operator <initials>            # download → checksum → decrypt → pg_restore → assertions → ledger row
scripts/ops/restore-drill.sh --from latest --with-kek --operator <initials> # adds the plaintext proof: prompts for the KEK (hidden), starts the backend image against the restored DB, fails closed on a wrong generation
```

Expected: every `assert … ok` line, `PASS <object> in <n>s`, and a new row in `docs/operations/backup-restore-ledger.md`. Commit the ledger row. A failed assertion is a **stop**: open an issue with the assertion name and the manifest's `created_at`; do not "fix" the assertion.

## §3 Full-VM-loss path (rebuild, then restore)

1. **Rebuild the host** per `docs/runbook.md` (Ubuntu 22.04 arm64, Docker, host nginx, Cloudflare realip include, ufw Cloudflare-only). Clone the repo at the **tag that was live** (`project_live_deployment_status.md` or the manifest's `image_tags`), run `scripts/ops/install-backup-tooling.sh`.
2. **Recreate `~/fabt-secrets/`** from the password manager: `.env.prod` with every secret at the values recorded there (the KEK at the manifest's generation; set `FABT_ENCRYPTION_KEK_GENERATION` to that number; no `FABT_ENCRYPTION_KEY_PREVIOUS`), the five compose override files from the runbook history, `oci/db-backup.pem`.
3. **Start Postgres only**, with the pgaudit override:
   ```bash
   docker compose -f docker-compose.yml -f ~/fabt-secrets/docker-compose.prod.yml -f ~/fabt-secrets/docker-compose.prod-v0.43-flyway-ooo.yml \
     -f ~/fabt-secrets/docker-compose.prod-v0.44-pgaudit.yml -f ~/fabt-secrets/docker-compose.prod-v0.52-oci-anchor.yml \
     --env-file ~/fabt-secrets/.env.prod --profile alerting up -d postgres
   until docker exec finding-a-bed-tonight-postgres-1 pg_isready -q -U fabt -d fabt; do sleep 2; done
   ```
   A fresh volume gives an empty `fabt` database owned by `fabt`; the `fabt_app` role is created by the image init only if the init SQL ran — check `\du` and create it with the `.env.prod` password if missing.
4. **Download, verify, decrypt** (as `ubuntu`, in a 0700 temp dir):
   ```bash
   T=$(mktemp -d) && chmod 700 "$T"
   rclone --config /etc/fabt/rclone.conf copyto fabt:fabt-db-backups/prod/<YYYY>/<MM>/<name>.manifest.json "$T/m.json"
   rclone --config /etc/fabt/rclone.conf copyto fabt:fabt-db-backups/prod/<YYYY>/<MM>/<name>.dump.age "$T/d.age"
   [ "$(sha256sum "$T/d.age" | cut -d' ' -f1)" = "$(jq -r .sha256_cipher "$T/m.json")" ] && echo cipher-ok
   read -r -s -p "age identity line: " ID; echo; printf '%s\n' "$ID" > "$T/id.txt"; unset ID; chmod 600 "$T/id.txt"
   age -d -i "$T/id.txt" -o "$T/d.dump" "$T/d.age" && shred -u "$T/id.txt"
   [ "$(sha256sum "$T/d.dump" | cut -d' ' -f1)" = "$(jq -r .sha256_plain "$T/m.json")" ] && echo plain-ok
   ```
5. **Restore** (stream over stdin; no plaintext left in the container):
   ```bash
   docker exec -i finding-a-bed-tonight-postgres-1 sh -c 'cat > /tmp/d.dump && pg_restore -U fabt -d fabt --no-owner --no-privileges --exit-on-error /tmp/d.dump; rc=$?; rm -f /tmp/d.dump; exit $rc' < "$T/d.dump" && echo restored
   docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "select version from flyway_schema_history where success order by installed_rank desc limit 1"   # == manifest flyway_hwm
   docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "select count(*) from tenant_dek where kek_generation = $(jq -r .kek_generation "$T/m.json")"       # > 0
   rm -rf "$T"
   ```
   `--no-owner --no-privileges` because ownership is re-established by the role setup; RLS policies and `FORCE ROW LEVEL SECURITY` are part of the schema and restore with it (verify with `docs/security/pg-policies-snapshot.md` after the backend starts).
6. **Start the rest of the stack** with the full chain (`up -d`), wait for `/actuator/health` UP, then the standard post-deploy gates from the last release runbook: version, Flyway HWM, **a TOTP login or the webhook test delivery** (proves the KEK generation decrypts), smoke 18/18 from the laptop, 0 ERROR lines. A backend log line containing `IllegalState` or `unwrap` at startup means the KEK generation is wrong: stop, fix `.env.prod`, recreate the backend.
7. **Re-enable the backup timer** (`systemctl enable --now fabt-db-backup.timer`) and run one backup by hand so the next manifest records the rebuilt host. Record the event in `backup-restore-ledger.md` and `rotation-ledger.json` (every secret was re-entered; nothing was rotated unless you chose to).

## §4 What a restore does NOT recover

- Anything after the dump's `created_at` (at most ~24 h of writes; the timer runs 03:17 UTC).
- Prometheus TSDB history, Alertmanager silences, Grafana state, the nginx dry-run evidence files, `~/fabt-backups/` snapshots — none are in scope of #244. Audit events are in the database and do restore.
- Cloudflare settings (zone, AOP, ranges) — those live at the edge and are documented in `docs/security/cloudflare-settings.md`.

## §5 Failure modes seen in drills

| Symptom | Cause | Action |
|---|---|---|
| `age: error: no identity matched any of the recipients` | wrong identity file (the recipient is `age1pq1…`, post-quantum hybrid) or `age` < 1.4.0 | use the recorded identity; `age --version` |
| `sha256` mismatch on the ciphertext | partial download | re-run `rclone copyto`; if it persists, pick the previous pair |
| `pg_restore: error: could not execute query: ERROR: role "fabt_app" does not exist` | restoring into a database without the app role | create the role first (step 3) |
| backend starts but TOTP login / webhook test fails, log shows `AEADBadTag` or `unwrap` | KEK generation mismatch | compare `FABT_ENCRYPTION_KEK_GENERATION` with the manifest; use that generation's key |
| `FabtBackupKekMismatch` fires after a restore | the first post-restore manifest records a different generation than the backend reports | run one manual backup; if it persists the env and the data disagree — investigate before the next rotation |

## §6 Provenance

- 2026-12-13 — written with the first implementation (v0.62.0). First laptop drill: see the ledger.

> **pgaudit note (first drill, 2026-12-13).** Prod dumps contain `CREATE EXTENSION pgaudit` (v0.44). Restoring into the prod
> pgaudit image needs nothing extra. Restoring into a stock `postgres:16` (the laptop drill default) fails under
> `--exit-on-error` on that entry; `restore-drill.sh` filters it from the TOC (`pg_restore -l` → `-L`) when the
> extension is absent. Data assertions are unaffected.
