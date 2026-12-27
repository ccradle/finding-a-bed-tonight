# Master KEK (`FABT_ENCRYPTION_KEY`) rotation runbook

**Version:** v1.0 (2026-11-29 — authored with `scripts/rotate-master-kek-env.sh`, `KekRewrapService`, and rehearsal Step 8.13; OpenSpec `master-kek-dual-key-accept`, issues #200 / #210)
**Scope:** Replace the master KEK with a new generation while keeping every `tenant_dek` row readable: open a dual-key window (previous + current key both configured), let the backend re-wrap every `tenant_dek.wrapped_dek` under the new key, verify, then close the window by removing the previous key. Data columns are **not** re-encrypted: v1 envelopes reference a `tenant_dek` kid, and only the DEK wrapping layer depends on the KEK.
**What this rotation does and does not remediate (design D11):** it retires exposure of the KEK **value** (the 2026-05-05 `.env.prod` exposure). It does **not** replace DEKs — re-wrapping leaves them unchanged (OWASP Key Management Cheat Sheet) — so it does not help against an attacker who also held a copy of `tenant_dek.wrapped_dek` while holding the old KEK. DEK rotation is issue #216. Say exactly this if asked; nothing stronger.
**Plan reference:** `secret-rotation-plan.md` §0, §4 #6 (rewritten 2026-11-29), §6.6 (Step 8.13), §11 MC-C1/C2. **Shape donor:** `rotate-jwt-env-secret.md`. **Template:** [`_template.md`](_template.md)
**User impact:** every tenant access and refresh token is invalidated at each backend recreate in this procedure (per-tenant JWT keys are HKDF outputs of the KEK; design D6: no JWT dual-accept). Two recreates = users signed out twice unless both happen inside one announced window. Platform-operator tokens are unaffected (stored key).

---

## §0 Gate & risk

| Field | Value |
|---|---|
| Authorization (plan §0) | Green `make rehearse-deploy` **with Step 8.13 `PASSED`** ≤72 h old; v0.58.0 (or later) live on prod ≥24 h (§6 gates of its deploy runbook green). |
| Announce | 24 h ahead to each CoC admin by e-mail, plus the login-page notice (`VITE_MAINTENANCE_NOTICE` build arg) during the window. Wording: "Scheduled maintenance <date> <start>–<end> ET: you will be signed out once and asked to sign in again. No action is needed." No "security", "incident", "key", "encryption". |
| No onboarding | No tenant creation / first-encrypt activity between §2 snapshot and §4.2 close (a row written during the window is not in the snapshot). |
| Blast radius | Two backend recreates (~20 s host-nginx 502 each); forced re-login at each. Wrong key material = backend refuses to start (fail-fast) or rows refuse to unwrap (fail-closed, 5xx on TOTP/OAuth2/webhook paths) — both visible in §4 within 60 s. |
| Rollback | §5: env restore + `tenant_dek` restore from the §2 snapshot. **There is no in-app downgrade** (the env contract cannot express "current = old, previous = new"). |
| Abort | §1 fails → postpone. `--open` non-zero → it restored the file; read the error. §4.1 pending ≠ 0 after 60 s → do NOT close; §5 or re-run re-wrap. |

---

## §1 Pre-flight

- [ ] **Rehearsal freshness** — newest `/tmp/deploy-rehearsal-*` with `Step 8.13: ... PASSED` ≤72 h old → `rehearsal_run_id=________`; `git rev-parse origin/main:scripts/deploy-rehearsal.sh` → `rehearsal_script_sha=________`.
- [ ] **Scripts on the VM** — `~/fabt-ops/rotate-master-kek-env.sh` sha256 equals `sha256sum scripts/rotate-master-kek-env.sh` on main (scp from the laptop; the VM checkout stays at the release tag).
- [ ] **Prod compose maps the three variables** (operator file, not in git): `grep -cE 'FABT_ENCRYPTION_(KEY|KEY_PREVIOUS|KEK_GENERATION)' ~/fabt-secrets/docker-compose.prod.yml` → 3. If 1, add the two `${...}` lines beside `FABT_ENCRYPTION_KEY` first (same shape as `deploy/rehearsal-prod-overlay.yml`), then `--force-recreate backend` once *before* the rotation so the deploy and the rotation are separate events.
- [ ] **Current state is clean** (on the VM):
  ```bash
  curl -s http://localhost:9091/actuator/prometheus | grep -E '^fabt_kek_(generation|previous_configured|rows_pending_rewrap) '
  # expect: generation = <N> (1 on first rotation), previous_configured 0, rows_pending_rewrap 0
  grep -cE '^[[:space:]]*FABT_ENCRYPTION_KEY=' ~/fabt-secrets/.env.prod        # 1
  grep -nE "^[[:space:]]*[A-Z_]+= " ~/fabt-secrets/.env.prod | wc -l           # 0 (trailing-space lint)
  env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                    # 0 (compose precedence)
  curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # 0
  ```
- [ ] **Inventory for §4 proof** (counts only): `docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -tAc "SELECT kek_generation, count(*) FROM tenant_dek GROUP BY 1 ORDER BY 1;"` → record. The proof read in §4 is a **TOTP login** by an operator-controlled test account on a demo tenant, enrolled *before* the rotation (decrypts `app_user.totp_secret_encrypted`); enrol it now if none exists. Keep its secret in an authenticator app, never in a file.
- [ ] Backend UP; no deploy in flight; SSH works; the maintenance notice is live on the login page.

---

## §2 Snapshot (MC-C1 — mandatory; this is the only rollback after §4.2)

```bash
mkdir -p ~/fabt-backups && export GPG_TTY=$(tty) && TS=$(date -u +%Y%m%d-%H%M%SZ)
docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc \
  | gpg --symmetric --cipher-algo AES256 --pinentry-mode loopback -o ~/fabt-backups/pre-kek-rotation-$TS.dump.gpg
# GPG_TTY + loopback are required: stdin is the pg_dump pipe, so without them gpg fails with
# "problem with the agent: Inappropriate ioctl for device" and writes nothing (run #1, 2026-12-12).
# Run this block in an interactive SSH session: the passphrase is typed twice and never scripted.
ls -la ~/fabt-backups/pre-kek-rotation-$TS.dump.gpg          # record snapshot_path; passphrase stays in the operator's head/password manager
echo "=== $TS pre-rotation ==="; stat -c '%n %U:%G %a %y' ~/fabt-secrets/.env.prod
docker inspect fabt-backend --format '{{.Id}} {{.State.StartedAt}}' | cut -c1-12,65-
```
Why a full dump (Elena, warroom round 2): consistency; the DB is small. Restore is **table-scoped** (§5). Destroy within 72 h of `smoke_clean_at` (ledger `backup_destroyed_at`).

---

## §3 Rotate — open the window

```bash
unset HISTFILE; set +o history; trap 'history -c' EXIT             # plan MC-C2
~/fabt-ops/rotate-master-kek-env.sh --open --env-file ~/fabt-secrets/.env.prod
```
Expected lines: `backup=.env.prod.pre-master-kek-<ts>`, `state: generation=N previous_configured=no`, `WINDOW OPEN: generation N -> N+1; previous key set; new key set (32 bytes). Names added: ...` (first rotation adds the two names; later rotations add none). No value is ever printed.

### §3.3 Recreate backend (+ frontend per matrix row a; compose-precedence guard first)

```bash
unset FABT_JWT_SECRET FABT_DB_APP_PASSWORD FABT_DB_OWNER_PASSWORD FABT_ENCRYPTION_KEY FABT_ENCRYPTION_KEY_PREVIOUS FABT_ENCRYPTION_KEK_GENERATION
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                       # expect 0
cd ~/finding-a-bed-tonight && docker compose \
    -f docker-compose.yml -f ~/fabt-secrets/docker-compose.prod.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.43-flyway-ooo.yml -f ~/fabt-secrets/docker-compose.prod-v0.44-pgaudit.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.52-oci-anchor.yml --env-file ~/fabt-secrets/.env.prod --profile alerting \
    up -d --force-recreate backend frontend
until curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"'; do sleep 3; done; echo "backend is UP"
```
Readiness waits for the startup re-wrap (`KekRewrapStartupRunner` runs before `ACCEPTING_TRAFFIC`). Expect one extra log line `MASTER_KEK_REWRAP generation N -> N+1: rowsRewrapped=<count> rowsPending=0`.

---

## §4 Verify

### §4.1 Window open, re-wrap complete
- [ ] `curl -s http://localhost:9091/actuator/prometheus | grep -E '^fabt_kek_'` → `generation = N+1`, `previous_configured = 1`, `rows_pending_rewrap = 0`.
- [ ] `docker logs --since 5m fabt-backend 2>&1 | grep -E 'MASTER_KEK_REWRAP|KEK re-wrap'` → one line with `rowsRewrapped` equal to the §1 inventory total and `rowsPending=0`; **no** `Startup KEK re-wrap failed`.
- [ ] `psql ... "SELECT kek_generation, count(*) FROM tenant_dek GROUP BY 1;"` → every row at N+1.
- [ ] Audit: `psql ... "SELECT action, details->>'rowsRewrapped' FROM audit_events WHERE action='MASTER_KEK_REWRAP' ORDER BY timestamp DESC LIMIT 1;"` (as the owner role under a system tenant context if RLS hides it) → matches.
- [ ] **Plaintext proof:** decrypt a pre-rotation ciphertext under the re-wrapped DEK. Pick by the §1 inventory's `purpose` column: `TOTP` → TOTP login of the test account; `WEBHOOK_SECRET` (prod, run #1) → `POST /api/v1/subscriptions/<active-id>/test` as the tenant's COC_ADMIN — the delivery service decrypts the secret and signs the payload **before** the outbound-URL check, so a 200 result (even "URL rejected") is the proof; DemoGuard returns 403 for this endpoint on the public path, so call it through the operator path (see `feedback_platform_login_via_ssh_tunnel`). Confirm `fabt_security_kek_previous_unwrap_count_total` does not increase during the proof (the read used the current key).
- [ ] New login works; a fresh refresh works (`POST /api/v1/auth/refresh` → 200).
- [ ] `fabt_security_kek_previous_unwrap_count_total` ≥ 1 (the re-wrap used the previous key) and stops increasing after this point.
- [ ] No alert firing (`FabtKekRewrapIncomplete` would fire after 1 h of pending > 0; it must not).

If pending ≠ 0 after 60 s: `POST /api/v1/admin/kek/rewrap` as a platform operator (via the SSH tunnel per `feedback_platform_login_via_ssh_tunnel`; `X-Platform-Justification` required) and re-check. Still ≠ 0 → §5. **Do not proceed to §4.2 with pending > 0.**

### §4.2 Close the window
```bash
~/fabt-ops/rotate-master-kek-env.sh --close --env-file ~/fabt-secrets/.env.prod
# then §3.3 again (unset / count 0 / up -d --force-recreate backend frontend / wait UP)
```
- [ ] `fabt_kek_previous_configured = 0`, `fabt_kek_generation = N+1`, `rows_pending_rewrap = 0`.
- [ ] TOTP login of the test account succeeds again (reads work under the new key alone).
- [ ] `docker logs --since 3m fabt-backend 2>&1 | grep -ciE 'FABT_ENCRYPTION_KEY|IllegalState|kek_generation'` → 0.
- [ ] Record `smoke_clean_at`. Remove the maintenance notice at the next frontend build.

---

## §5 Rollback

| When | Action |
|---|---|
| `--open` failed | Nothing changed (the script restored the file). Read the error. |
| Backend will not start after §3.3 | Env contract rejected (message names the variable). `rotate-master-kek-env.sh --env-file ~/fabt-secrets/.env.prod --restore-from ~/fabt-secrets/.env.prod.pre-master-kek-<ts>`; recreate. No rows were re-wrapped (the runner runs after startup validation). |
| Re-wrap partial / pending stuck, window still open | Rows still read (previous key). Fix the cause; `POST /api/v1/admin/kek/rewrap`. If abandoning: env restore **and** `tenant_dek` restore (below) — rows already at N+1 would otherwise be unreadable at N. |
| After §4.2 (previous key removed) | **The snapshot is the only rollback.** Env restore to the pre-rotation backup, then: `gpg -d ~/fabt-backups/pre-kek-rotation-<ts>.dump.gpg > /tmp/pre.dump && docker cp /tmp/pre.dump finding-a-bed-tonight-postgres-1:/tmp/ && docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -c "BEGIN; TRUNCATE tenant_dek; COMMIT;"` *(TRUNCATE does not fire the BEFORE DELETE shred guard; verified on the rehearsal DB — task 8.1)* then `docker exec finding-a-bed-tonight-postgres-1 pg_restore -U fabt -d fabt --data-only -t tenant_dek /tmp/pre.dump`; `shred -u /tmp/pre.dump`; recreate backend. Treat as an incident; rows created during the window are lost (hence "no onboarding"). |

---

## §6 Record

Ledger entry (`secret_id` `FABT_ENCRYPTION_KEY`, tier 3, `snapshot_path` set, `next_due` +365 d per plan §3, notes = the two `[kek]` lines + `rowsRewrapped`). Shred the env backups once §4.2 passed: `shred -u -n 3 ~/fabt-secrets/.env.prod.pre-master-kek-*`; set `backup_destroyed_at`. The encrypted dump is destroyed NLT 72 h after `smoke_clean_at` (`shred -u`), then the entry is CLOSED. `ls -la ~/fabt-secrets/ | grep -cE '\.pre-|\.bak'` → 0.

**Record the new key off-VM (added 2026-12-13, #244 task 1.5).** The script writes the new generation's key into `.env.prod` and never displays it. Before §4.2 closes the window, the operator (not the assistant) prints the two lines and stores them in the password manager with the generation number: `grep -E '^FABT_ENCRYPTION_KEY=|^FABT_ENCRYPTION_KEK_GENERATION=' ~/fabt-secrets/.env.prod` in a session with `HISTFILE` unset, then clear the terminal scrollback. Keep the **previous** generation's entry until one nightly backup has been taken under the new generation **and** a restore drill has passed against it (`restore-from-offsite-backup.md` §2); then delete it. Without this copy a restored off-VM dump cannot decrypt `tenant_dek`, which is the failure the first rotation (2026-12-12) left open until the secrets inventory of 2026-12-13.

**Audit events this procedure leaves** (counts and generations only, never key material): `MASTER_KEK_REWRAP` (one per run, SYSTEM tenant), `KEK_PREVIOUS_UNWRAP` (throttled, per tenant, while the window is open), plus the platform-admin access-log row if the endpoint was used.

---

## §7–§8 Follow-ups

- #216 — DEK rotation (new random DEK per tenant/purpose + envelope re-encrypt): the control this runbook does not provide.
- #215 — platform JWT signing-key rotation tooling (stored key; unaffected by this runbook).
- Retiring `FABT_TOTP_ENCRYPTION_KEY` fallback property (plan §8 Q3, design Q4) — out of scope here.

## §9 Provenance & execution history

- Code-verified 2026-11-28/29 (OpenSpec `master-kek-dual-key-accept` design §Context): KEK consumers are the `tenant_dek` wrapping key (re-wrapped here), per-tenant JWT keys (invalidated → forced re-login), the v0 / legacy-HKDF decrypt fallbacks (0 prod rows; dual-key aware), and `platform_key_material.key_bytes` (stored at bootstrap; unaffected). Prod inventory at authoring: 3 tenants, 2 `tenant_dek` rows, 6 v1 envelopes all resolving to `tenant_dek`.
- Rehearsal Step 8.13 exercises: open → startup re-wrap → fail-closed tamper (down and up) → endpoint re-wrap → close → env byte-identical restore, with TOTP plaintext proof at each stage.
- **Run #1 — 2026-12-12 21:02–21:10Z, generation 1 → 2.** Pre-flight clean (script sha `51a56313…` = main; compose maps 3 vars; 0 exports; 0 alerts; rehearsal `deploy-rehearsal-20261212-142418` Step 8.13 PASSED). Inventory: 2 `tenant_dek` rows (dev-coc `OAUTH2_CLIENT_SECRET`, `WEBHOOK_SECRET`), both gen 1. Snapshot `pre-kek-rotation-20261212-210402Z.dump.gpg` (3.3 MB; first attempt failed on the gpg TTY issue fixed in §2). `--open` 21:05:00Z, recreate, UP 21:05:18Z, `MASTER_KEK_REWRAP 1 -> 2 rowsRewrapped=2 rowsPending=0`, audit row present, `previous_unwrap_count_total` 2 and flat afterwards; login/read/refresh 200; plaintext proof via webhook test delivery (§4.1 note). `--close` 21:08:54Z, recreate, UP 21:09:11Z; gauges 2 / 0 / 0; 0 key-name or IllegalState log lines; proof 200 under the new key alone; 0 alerts/errors; post-rotation smoke 18/18. Env backups shredded. 24 h notice **waived** by the operator (demo tenants). Snapshot destruction due 2026-12-15. Closes plan item 16 (the last unrotated value from the 2026-05-05 exposure); DEK rotation stays #216. **Snapshot destroyed** 2026-12-15T10:32:54Z (`shred -u`, 3 passes); operator told to delete the passphrase from the password manager the same day. The 72-h target was missed by ~37 h because the operator was unavailable on 12-13/14; ledger field `snapshot_destroyed_at` added so the gap is visible.
