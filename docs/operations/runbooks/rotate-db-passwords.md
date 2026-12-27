# DB role password rotation runbook (`fabt_app` + `fabt`)

**Version:** v1.0 (2026-11-28 — authored with `scripts/rotate-db-role-password.sh` and rehearsal Step 8.8; pre-flight ground-truthed against the live VM the same day; READY TO EXECUTE once Step 8.8 is green ≤72 h)
**Scope:** Rotate the two Postgres role passwords the backend uses — `fabt_app` (datasource, `FABT_DB_APP_PASSWORD`) and `fabt` (owner; Flyway + RLS-bypass jobs, `FABT_DB_OWNER_PASSWORD`) — via `ALTER ROLE`, update `~/fabt-secrets/.env.prod`, recreate backend + frontend, prove the backend path, ledger, destroy backups. **Out of scope:** `POSTGRES_PASSWORD` (container superuser; needs a Postgres container recreate = real outage; not part of the 2026-05-05 exposure), `FABT_JWT_SECRET`, `FABT_ENCRYPTION_KEY` (own runbooks / plan items 12-16).
**Plan reference:** `docs/operations/secret-rotation-plan.md` §0, §4 #1/#2, §6.1 (Step 8.8), §7 items 1, 6-8, §11 MC-C1/C2/C3.
**Shape donor:** `rotate-smtp-password.md` v1.1. **Template:** [`_template.md`](_template.md)

**How to use:** `<VM_HOST>` = prod VM IP from operator memory. **NEVER-PRINT INVARIANT** applies to `.env.prod`, its backups, and any `docker inspect ... .Config.Env` (the 2026-05-05 exposure was exactly that). The script prints statuses and lengths only; keep it that way.

---

## §0 Gate & risk

| Field | Value |
|---|---|
| Trigger | 2026-05-05 exposure: `docker inspect` dumped the backend env (both DB passwords, JWT secret, encryption key) to an operator session log. Never rotated since. Also Tier 0 cadence (never rotated; set at first deploy). |
| Authorization (plan §0) | Green `make rehearse-deploy` **with Step 8.8** ≤72 h old. Record `rehearsal_run_id` + `rehearsal_script_sha`. |
| Blast radius | Backend only. `ALTER ROLE` is online; existing pooled sessions keep working until the backend is recreated. Recreate = the same ~20 s host-nginx 502 window as a deploy. Postgres, Prometheus, Alertmanager untouched. |
| Why both roles in one window | The backend holds both; recreating once for both halves the disruption. Order: `fabt_app` first, then `fabt`; the script's pre-check refuses to rotate a role whose current env value no longer authenticates, so a half-done state is detected, not masked. |
| Rollback | `--restore-from <backup>` per role (ALTER back + byte-identical env restore), then recreate. Exercised by Step 8.8 on every rehearsal. |
| Abort | §1 fails → postpone. Script exits non-zero → it has already rolled the DB back for that role; read its output, do not continue. §4 health not UP in 90 s → §5. |
| Comms | None. Sole operator. |

---

## §1 Pre-flight (all must pass)

**Pre-flight capture 2026-11-28 ~20:40Z (read-only, names only):** `pg_hba`: local/loopback **trust** (so `docker exec psql -U fabt` needs no password), network **scram-sha-256** (so the network-path probe is a real auth test). Roles `fabt` (superuser) and `fabt_app` exist, no `rolvaliduntil`. Backend + Postgres share network `finding-a-bed-tonight_default`; Postgres DNS alias `postgres`. `postgres:16-alpine` image present (throwaway client). `.env.prod` carries `FABT_DB_APP_PASSWORD` / `FABT_DB_OWNER_PASSWORD` once each on **indented** lines (compose accepts; naive `^VAR=` scans miss them — plan §1 was wrong about this). Current pool: ~23 sessions as `fabt_app`, ~2 as `fabt`. Key-material tables present: `tenant_key_material`, `platform_key_material`, `kid_to_tenant_key`, `jwt_revocations`, `tenant_dek`. Old `~/fabt-secrets/rotate-db-password.sh` targets container `fabt-postgres` (does not exist) — superseded by the repo script.

- [ ] **Rehearsal freshness** — newest `/tmp/deploy-rehearsal-*` on the laptop with `Step 8.8: DB role-password rotation drill PASSED` is ≤72 h old. Record `rehearsal_run_id=__________`.
- [ ] **Rehearsal script sha** — `git rev-parse origin/main:scripts/deploy-rehearsal.sh` → `__________`. Script sha: `git rev-parse origin/main:scripts/rotate-db-role-password.sh` → `__________`.
- [ ] **Script present on the VM checkout** — `ls -l ~/finding-a-bed-tonight/scripts/rotate-db-role-password.sh` (the VM is on the last deployed tag; if the script is newer than that tag, `git fetch && git checkout <tag-or-main-sha>` first and record the sha).
- [ ] **No deploy in flight**, SSH works, no active alerts.
- [ ] **Backend healthy** — `curl -s http://localhost:9091/actuator/health` on the VM → UP.
- [ ] **Env-file shape** (names only) — on the VM:
  ```bash
  for v in FABT_DB_APP_PASSWORD FABT_DB_OWNER_PASSWORD FABT_DB_APP_USER FABT_DB_OWNER_USER; do printf '%s: %s\n' $v "$(grep -cE "^[[:space:]]*$v=" ~/fabt-secrets/.env.prod)"; done   # expect 1 each
  grep -nE '^[[:space:]]*FABT_[A-Z_]*= ' ~/fabt-secrets/.env.prod || echo 'trailing-space lint ok'
  ```
- [ ] **Ops PGP key usable on the laptop** — `echo probe | gpg --encrypt --armor --recipient ops@findabed.org | head -1` prints `-----BEGIN PGP MESSAGE-----`. `~/fabt-backups/` exists on the laptop.
- [ ] **Ledger** — `docs/operations/rotation-ledger.json` on main.

---

## §2 Snapshot

### §2.1 Encrypted pre-rotation dump (plan §4 DB step 0a / MC-C3) — laptop-encrypted, nothing new on the VM

```bash
TS=$(date -u +%Y%m%d-%H%M%SZ); echo "TS=$TS"
ssh -i ~/.ssh/fabt-oracle ubuntu@<VM_HOST> \
  'docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc \
     -t tenant_key_material -t platform_key_material -t kid_to_tenant_key -t jwt_revocations -t tenant_dek' \
  | gpg --batch --yes --encrypt --recipient ops@findabed.org -o ~/fabt-backups/pre-db-rotation-$TS.dump.gpg
ls -l ~/fabt-backups/pre-db-rotation-$TS.dump.gpg          # record snapshot_path; retention 30 days (plan §4 step 0a)
gpg --list-packets ~/fabt-backups/pre-db-rotation-$TS.dump.gpg 2>/dev/null | grep -c 'encrypted'   # expect ≥1
```

- [ ] `snapshot_path` recorded. (A full-DB `pg_dump -Fc` was also taken today before v0.57.5; this one is the key-material-specific rollback primitive the plan requires.)

### §2.2 State record (names/counts only, on the VM)

```bash
echo "=== $(date -u +%Y-%m-%dT%H:%M:%SZ) pre-rotation ==="
stat -c '%n %U:%G %a %y' ~/fabt-secrets/.env.prod
docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "select usename, count(*) from pg_stat_activity where usename in ('fabt','fabt_app') group by 1"
docker inspect fabt-backend --format '{{.Id}} {{.State.StartedAt}}' | cut -c1-12,65-
ls -la ~/fabt-secrets/ | grep -cE '\.pre-|\.bak'        # expect 0 (cleaned 2026-11-28)
```

---

## §3 Rotate

### §3.0 Shell hygiene (plan MC-C2) — in the VM shell used for §3

```bash
unset HISTFILE; set +o history; trap 'history -c' EXIT
cd ~/finding-a-bed-tonight
```

> The script takes no secret on its command line and prints none, so history exposure is already structurally prevented; the preamble is the plan's standing rule and costs nothing.

### §3.1 Rotate `fabt_app`

```bash
./scripts/rotate-db-role-password.sh --role fabt_app --env-file ~/fabt-secrets/.env.prod \
    --container finding-a-bed-tonight-postgres-1 --network finding-a-bed-tonight_default
```

Expected output lines, in order: `backup=.env.prod.pre-db-fabt_app-<ts>`, `pre-check: current password authenticates`, `ALTER ROLE fabt_app applied (new len=43)`, `old password REJECTED`, `new password ACCEPTED`, `exactly 1 line changed; names unchanged: yes`, `trailing-space lint ok`, `DONE`, and the exact rollback command.

- [ ] All lines present; exit 0. Record `backup_path(fabt_app)=__________`.

### §3.2 Rotate `fabt`

```bash
./scripts/rotate-db-role-password.sh --role fabt --env-file ~/fabt-secrets/.env.prod \
    --container finding-a-bed-tonight-postgres-1 --network finding-a-bed-tonight_default
```

- [ ] Same expected lines; exit 0. Record `backup_path(fabt)=__________`.

> Between §3.2 and §3.3 the running backend still works (pooled sessions already authenticated). New connections from the OLD backend would fail — do not restart anything else in this window; go straight to §3.3.

### §3.3 Recreate backend + frontend (full chain; same as a deploy)

> **Compose precedence trap (found by drill runs #3/#5):** for `${VAR}` interpolation, a variable already
> **exported in the operator's shell beats `--env-file`**. If this shell (or a parent) ever ran
> `set -a; source ~/fabt-secrets/.env.prod` (the SMTP runbook §3.4 does exactly that), the recreate would
> silently use the STALE password and the backend would fail Flyway auth as `fabt`. Clear and assert first:

```bash
unset FABT_DB_APP_PASSWORD FABT_DB_OWNER_PASSWORD FABT_DB_APP_USER FABT_DB_OWNER_USER FABT_DB_URL
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'   # expect 0; if not: env | cut -d= -f1 | grep -E '^FABT_' and unset each (names only)
```

```bash
docker compose \
    -f docker-compose.yml \
    -f ~/fabt-secrets/docker-compose.prod.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.43-flyway-ooo.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.44-pgaudit.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.52-oci-anchor.yml \
    --env-file ~/fabt-secrets/.env.prod \
    --profile alerting \
    up -d --force-recreate backend frontend
until curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"'; do echo "waiting for backend..."; sleep 3; done; echo "backend is UP"
```

- [ ] Backend UP within 90 s. (Frontend recreated too — docker-network coupling, template §3.)

---

## §4 Verify (all must pass)

```bash
echo "--- Flyway under rotated owner ---"; docker logs --since 3m fabt-backend 2>&1 | grep -ciE 'Successfully validated|is up to date|No migration necessary'   # expect ≥1
echo "--- auth/DB errors ---";             docker logs --since 3m fabt-backend 2>&1 | grep -ciE 'password authentication failed|FATAL|HikariPool.*Exception'   # expect 0
echo "--- sessions by role (new pool) ---"; docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "select usename, count(*), min(backend_start) from pg_stat_activity where usename in ('fabt','fabt_app') group by 1"   # fabt_app sessions start AFTER §3.3
echo "--- build version unchanged ---";    curl -sf http://localhost:9091/actuator/info | python3 -c 'import sys,json;print(json.load(sys.stdin)["build"]["version"])'
```

From the laptop, a DB-backed authenticated request (the seed demo login; password per `reference_demo_seed_credentials.md`):

```bash
TOK=$(curl -s -H 'Content-Type: application/json' -d '{"tenantSlug":"dev-coc-east","email":"coordinator@pamlico.fabt.org","password":"<demo seed pw>"}' https://findabed.org/api/v1/auth/login | jq -r .accessToken)
curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $TOK" https://findabed.org/api/v1/shelters   # expect 200 (reads through fabt_app under RLS)
```

- [ ] Flyway line ≥1, errors 0, `fabt_app` sessions newer than §3.3, version unchanged, authenticated read 200.
- [ ] Record `smoke_clean_at=__________Z`. Backup destruction deadline = +72 h.
- [ ] The network-path proofs (old rejected / new accepted, both roles) were produced by the script in §3.1/§3.2 — paste those output lines into the run record.

---

## §5 Rollback

| Symptom | Action |
|---|---|
| Script exits non-zero in §3.1/§3.2 | It already restored that role's DB password and env file. Read the error; fix; re-run. Nothing else changed. |
| §3.3 backend not UP in 90 s, log shows `password authentication failed` | Env and DB disagree for one role. `--restore-from` **both** roles (order: `fabt`, then `fabt_app`), then re-run §3.3. |
| Backend UP but Flyway/validation errors | Owner role issue. Restore `fabt` only, re-run §3.3, investigate. |
| Anything else | Restore both roles, re-run §3.3, file a post-incident note before retrying (plan R5). |

```bash
./scripts/rotate-db-role-password.sh --role fabt     --env-file ~/fabt-secrets/.env.prod --container finding-a-bed-tonight-postgres-1 --network finding-a-bed-tonight_default --restore-from ~/fabt-secrets/.env.prod.pre-db-fabt-<ts>
./scripts/rotate-db-role-password.sh --role fabt_app --env-file ~/fabt-secrets/.env.prod --container finding-a-bed-tonight-postgres-1 --network finding-a-bed-tonight_default --restore-from ~/fabt-secrets/.env.prod.pre-db-fabt_app-<ts>
# then §3.3
```

> **Ordering subtlety:** the `fabt` backup was taken AFTER `fabt_app` was rotated, so it contains the NEW `fabt_app` value. Restoring `fabt` first and `fabt_app` second leaves the file byte-identical to the pre-rotation state. Step 8.8 verifies this exact sequence on every rehearsal.

---

## §6 Record

### §6.1 Ledger — two entries (`docs/operations/rotation-ledger.json`), both OPEN until §6.2

`secret_id` = `FABT_DB_APP_PASSWORD` / `FABT_DB_OWNER_PASSWORD`, `tier` 0, `rotated_at` = `smoke_clean_at`, `runbook` = this file@sha, `rehearsal_run_id`, `rehearsal_script_sha`, `bypass` false, `backup_path` per role, `snapshot_path` = the `.dump.gpg` from §2.1, `next_due` = +90 d, `notes` = script output lines (lengths/statuses only).

### §6.2 Backup destruction (MC-C1) — NLT `smoke_clean_at` + 72 h; same session is fine once §4 passed

```bash
shred -u -n 3 ~/fabt-secrets/.env.prod.pre-db-fabt_app-<ts> ~/fabt-secrets/.env.prod.pre-db-fabt-<ts> && date -u +%Y-%m-%dT%H:%M:%SZ
ls -la ~/fabt-secrets/ | grep -cE '\.pre-|\.bak'    # expect 0
```

- [ ] Both entries get `backup_destroyed_at`. The encrypted `.dump.gpg` on the laptop is **kept 30 days** (plan §4 step 0a), then deleted.
- [ ] Retire `~/fabt-secrets/rotate-db-password.sh` (old, wrong container name): `shred -u` it and note in the ledger `notes` (plan §7 item 1 decision: **replaced** by the repo script).

### §6.3 Shell clean + memory

`history -c`; update `project_live_deployment_status.md` (rotated date, next due) and `project_resume_point.md`.

---

## §7 Post-run record → §9. ## §8 Open follow-ups

1. `POSTGRES_PASSWORD` (superuser) rotation needs its own window with a Postgres recreate; not covered here.
2. Audit emit `DB_ROLE_ROTATED` / `DB_ROLE_ROTATION_ROLLED_BACK` does not exist (plan item 21); ledger is the record.
3. Plan §1 "Location B" text must be corrected: all core secrets live in `.env.prod` on indented lines; nothing comes from the operator shell.
4. Extract `_template.md` from the three ops runbooks (plan item 0).

---

## §9 Provenance & execution history

- Pre-flight 2026-11-28 ~20:40Z via read-only SSH (names/counts only): pg_hba, roles, networks, DNS alias, client image, env-file name counts, pool sessions, key-material tables, old script contents (redacted).
- Script `scripts/rotate-db-role-password.sh` v1 + harness Step 8.8 authored 2026-11-28; drill rotates AND rolls back both roles on every rehearsal.
- **Drill run #1 (laptop) failed by design-catch:** the Windows OpenSSL build emits `=\r\n`; the generator kept the `\r`, `ALTER ROLE` stored it, the env-file path did not carry it, and the network probe rejected the new value — the script rolled the DB back automatically. Fix: generate `[A-Za-z0-9]{43}` via `tr -cd`, strip `\r` on env-file reads, assert charset. Reproduced and verified on a disposable Postgres before the second rehearsal. This is exactly the failure class the plan's "rehearsal is the gate" rule exists for; on the Linux VM it would not have occurred, which is why the probe step (old rejected / new accepted over the real network path) stays mandatory.
- **Drill run #2 (laptop) failed by design-catch:** `sed -i` on Git Bash rewrote every CRLF line of the Windows-checked-out `.env.rehearsal` ("expected 2 changed diff lines, got 146"); MSYS gawk has the same text-mode behaviour. The script restored file + DB automatically. Fix: a pure-bash byte-exact `read -r` loop for the in-place edit, preserving each line's own ending and a missing final newline. Verified on CRLF, LF and no-final-newline files against a disposable Postgres. Prod `.env.prod` is LF today, but the script must not be the thing that changes that.
- **Drill runs #3/#4/#5 (laptop):** #3 and #5 rotated both roles cleanly but the backend did not come up after the recreate. Captured log (run #5): Flyway `password authentication failed for user "fabt"`. A controlled experiment (rehearsal backend image + disposable Postgres, deliberately wrong `SPRING_FLYWAY_PASSWORD`) proved Spring honors that env var, so Flyway had received a stale value: **Docker Compose gives shell-exported variables precedence over `--env-file`**, and the harness's Step 2 had exported the pre-rotation values with `set -a; source`. Fix: the drill re-sources the env file after every edit (Step 8.9 already did). This runbook's §3.3 now unsets/asserts before the recreate. The drill's failure path then skipped its own rollback and deleted the pre-drill backup, so #4 booted a fresh DB against a still-rotated env file and the backend exited(1) at Step 7. Fix: the drill always restores `.env.rehearsal` from the pre-drill backup before resetting the trap, success or failure. Lesson for prod: a half-applied rotation is detectable only if the file and the DB are compared explicitly — the script's pre-check does exactly that and refuses to proceed when they disagree.

### Run #1 — 2026-11-28 21:43Z–21:48Z (v1.0)
- Authorized by `REHEARSAL PASS 20261128-161801` (Step 8.8 green, 1.5 h old). Script staged at `~/fabt-ops/rotate-db-role-password.sh` (sha256 `3fb598e35b247527`, = main@`05e1efa`); VM checkout left on tag v0.57.5.
- §2.1 encrypted dump of the 5 key-material tables → laptop `~/fabt-backups/pre-db-rotation-20261128-214314Z.dump.gpg` (6036 B; tables near-empty; retain 30 d).
- §3.1 `fabt_app` 21:44:24Z, §3.2 `fabt` 21:44:25Z — both: pre-check OK (len 44), new len 43, old REJECTED / new ACCEPTED over `finding-a-bed-tonight_default`, 1 line changed each. Running backend kept serving on its pool between §3.2 and §3.3 (health 200).
- §3.3 recreate 21:46:16Z with 0 exported `FABT_/POSTGRES_/SPRING_` vars → backend UP 21:46:36Z (**20 s**). §4: Flyway validated ×2, 0 auth errors, 23 new `fabt_app` sessions, version 0.57.5 unchanged, authenticated `/api/v1/shelters` 200 → `smoke_clean_at` **21:47:10Z**.
- Observation: `pg_stat_activity` showed one `fabt` session from 16:50 — the `logical replication launcher` background worker, not a client. Nothing outside the backend uses the owner credential.
- §6.2 at 21:47:45Z: both `.pre-db-*` backups shredded; old `~/fabt-secrets/rotate-db-password.sh` shredded (plan §7 item 1: replaced). `~/fabt-secrets/` has 0 credential-bearing backups.
- Active alert during the run: `FabtPhaseCCacheHitRateCollapse` (warning, sparse-traffic false positive; unrelated). Total wall-clock §2→§6: 5 min.
