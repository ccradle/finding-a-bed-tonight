# SMTP password rotation runbook (`FABT_ALERT_SMTP_PASSWORD`)

**Version:** v1.2 (2026-12-27: §3.4 renders in a subshell and asserts no exported variables, #205; not yet run on the server). v1.1 (2026-11-28 — executed once the same day as authored; §4.1 amtool `--end` quirk fixed, `/metrics` counters added as the VM-side proof, Gmail revoke moved after the delivery proof)
**Scope:** Rotate the Gmail app password that Alertmanager uses to send FABT alert email, re-render `~/fabt-secrets/alertmanager.yml`, recreate the `alertmanager` container, prove delivery with a real test alert, record the rotation in `docs/operations/rotation-ledger.json`, and destroy the cleartext pre-rotation backup within 72 h.
**Plan reference:** `docs/operations/secret-rotation-plan.md` — §0 (rehearsal is the gate), §4 #7 (procedure sketch this runbook makes executable), §6.2 / rehearsal Step 8.9 (the drill), §7 items 3-5, §11 MC-C1/MC-C2 (backup destruction, shell hygiene).
**Template:** [`_template.md`](_template.md)
**Shape donor:** `oracle-vm-kernel-reboot.md` v3.2 (§0 gate → §1 pre-flight → §2 snapshot → execute → verify → rollback → record).

**How to use this runbook:**
- `<VM_HOST>` = the FABT prod VM public IP, held in operator memory (`feedback_no_ip_in_repo`). Substitute at run time.
- The operator does step §3.1 (Gmail console) by hand. Everything else is a copy-paste command.
- **NEVER-PRINT INVARIANT:** no `cat`, `head`, `tail`, `grep`, `echo $VAR`, `docker inspect ... .Config.Env`, or `set` on `~/fabt-secrets/.env.prod`, the rendered `alertmanager.yml`, or any backup of them. Checks below use `grep -c`, `grep -q`, `awk -F= '{print $1}'` (names only), `stat`, `ls`, `md5sum`. (`feedback_never_print_rendered_secrets.md` — the v0.49 deploy leaked this exact secret this exact way.)
- Checkbox each item. If an acceptance criterion fails, stop and read §5 before doing anything else.

---

## §0 Gate & risk

| Field | Value |
|---|---|
| Trigger | Tier 0 cadence (plan §3; 90 d recommended, last rotated **2026-04-22**, so 7 months overdue) OR confirmed exposure. |
| Authorization (plan §0) | A green `make rehearse-deploy` **including Step 8.9** no more than **72 h** old. Current: `REHEARSAL PASS 20261128-135930` (artifacts `/tmp/deploy-rehearsal-20261128-135930`, operator laptop) → window closes **2026-12-01 ~19:00Z**. If expired, re-run the rehearsal first; do not bypass. |
| Blast radius | Alert e-mail delivery only. Backend, frontend, Postgres, Prometheus untouched. ntfy push receiver unaffected (separate creds). A wrong password = alerts silently undelivered by e-mail until rolled back — that is why §4 has a mandatory real-delivery gate. |
| Expected downtime | None user-visible. `alertmanager` container recreate ≈ 5 s; alerts firing during that window are re-sent on the next evaluation. |
| Rollback | §5: restore the pre-rotation `.env.prod` backup, re-render, recreate. The OLD app password stays valid until §4.3, so a rollback before §4.3 is a true rollback. After §4.3 it means creating another new app password. |
| Abort criteria | §1 any item fails → postpone, do not retry in the same window. §3.4 placeholder check ≠ 0 → STOP (do not recreate). §4.2 no e-mail within 10 min AND alertmanager log shows an SMTP auth error → §5 rollback immediately. |
| Comms | None. Sole operator. |

---

## §1 Pre-flight (must all pass before §3)

**Pre-flight capture 2026-11-28 ~20:05Z (read-only, names only):** envsubst/gpg/shred/vim present on VM; `$EDITOR` unset; `.env.prod` is `ubuntu:ubuntu 600`, mtime 2026-05-05; it carries all 9 `FABT_ALERT_*` names; `alertmanager.yml` is `ubuntu:ubuntu 644`, mtime 2026-04-23, bind-mounted `:ro` into the container which runs as `nobody` (65534); `amtool check-config` SUCCESS (global, route, 1 inhibit rule, 2 receivers); Alertmanager v0.27.0; 7 cleartext `.pre-*`/`.bak` backups from April 2026 still on disk (MC-C1 overdue — see §2.5).

- [ ] **Rehearsal freshness** — `ls -d /tmp/deploy-rehearsal-*` on the laptop; the newest green run with `Step 8.9: SMTP rotation drill PASSED` is ≤72 h old. Record its id: `rehearsal_run_id=__________`.
- [ ] **Rehearsal script sha** (plan MC-S3) — `git -C ~/finding-a-bed-tonight rev-parse HEAD:scripts/deploy-rehearsal.sh` on the laptop at main. Record: `rehearsal_script_sha=__________`.
- [ ] **No deploy in progress / none planned in the next hour** on either repo (`gh pr list --state open`; `gh run list --branch main --status in_progress`).
- [ ] **SSH works** — `ssh -i ~/.ssh/fabt-oracle ubuntu@<VM_HOST> 'uptime'`.
- [ ] **Gmail console access** — operator can reach *Google Account → Security → 2-Step Verification → App passwords* for the alert mailbox account (the `FABT_ALERT_SMTP_USER` identity; do not print it). If the account requires a device you do not have, STOP here.
- [ ] **Alert mailbox access** — operator can read the `FABT_ALERT_EMAIL_TO` inbox (needed for the §4.2 delivery gate).
- [ ] **Alertmanager healthy before we touch it** — on the VM:
  ```bash
  docker ps --format '{{.Names}} {{.Status}}' | grep alertmanager          # Up
  curl -s http://localhost:9093/api/v2/status | python3 -c 'import sys,json;d=json.load(sys.stdin);print("am", d["versionInfo"]["version"], "config loaded:", bool(d.get("config")))'
  curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | python3 -c 'import sys,json;print(len(json.load(sys.stdin)),"active alerts")'
  ```
- [ ] **`.env.prod` shape** (names only) — on the VM:
  ```bash
  awk -F= '/^[A-Z]/ {print $1}' ~/fabt-secrets/.env.prod | grep -c '^FABT_ALERT_'     # expect 9
  grep -nE '^FABT_[A-Z_]*= ' ~/fabt-secrets/.env.prod || echo 'trailing-space lint ok'   # expect lint ok
  ```
- [ ] **Template present on the VM checkout** — `grep -c '\${FABT_ALERT_' ~/finding-a-bed-tonight/deploy/alertmanager.yml.tmpl` → **9** (one per var: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_REQUIRE_TLS, EMAIL_FROM, EMAIL_TO, NTFY_URL, NTFY_TOPIC). The VM checkout is at the last deployed tag; the template has not changed since v0.49 except the TLS var — verify with `git -C ~/finding-a-bed-tonight log --oneline -1 -- deploy/alertmanager.yml.tmpl`.
- [ ] **Ledger exists** — `docs/operations/rotation-ledger.json` on main (this runbook's companion). The entry for this rotation is written in §6.

---

## §2 Snapshot (rollback breadcrumb + MC-C1 inventory)

On the VM. Names, sizes, checksums only.

```bash
echo "=== $(date -u +%Y-%m-%dT%H:%M:%SZ) pre-rotation ==="
stat -c '%n %U:%G %a %y' ~/fabt-secrets/.env.prod ~/fabt-secrets/alertmanager.yml
md5sum ~/fabt-secrets/alertmanager.yml | cut -c1-12          # record: pre_render_md5=____________
docker inspect finding-a-bed-tonight-alertmanager-1 --format '{{.Id}} {{.State.StartedAt}}' | cut -c1-12,65-
ls -la ~/fabt-secrets/ | grep -E '\.pre-|\.bak' | awk '{print $6, $7, $9}'   # the MC-C1 inventory
```

- [ ] `.env.prod` is `600`, `alertmanager.yml` is `644` (container UID 65534 must read it — v0.49 issue #2).
- [ ] `pre_render_md5` recorded.
- [ ] MC-C1 inventory recorded (expected 2026-11-28: 3 × `.env.prod.pre-*` + 4 × compose `.pre-*`/`.bak`, all April 2026).

### §2.5 Destroy stale cleartext backups (plan §11 MC-C1; one-time catch-up)

These files hold **old** secrets in cleartext and should have been shredded 72 h after their smokes in April. The current `.env.prod` is the live truth; none of these is a rollback target for anything in flight. Operator confirms the list, then:

```bash
cd ~/fabt-secrets
ls -la | grep -E '\.pre-|\.bak' | awk '{print $9}'            # review the exact list first
for f in .env.prod.pre-alertmanager-20260420-200701 .env.prod.pre-rename-20260419T004024Z .env.prod.pre-typo-fix-20260420-213757 \
         docker-compose.prod-v0.52-oci-anchor.yml.bak-pre-envfix docker-compose.prod.yml.pre-alertmanager-20260420-214545 \
         docker-compose.prod.yml.pre-platform-contact-email-20260505-113009 docker-compose.prod.yml.pre-rename-20260419T004024Z; do
  [ -f "$f" ] && shred -u -n 3 "$f" && echo "shredded $f"
done
ls -la | grep -cE '\.pre-|\.bak'                                 # expect 0
```

- [ ] 7 files shredded; count 0. Record `stale_backups_destroyed_at=__________` (goes into the ledger `notes` of this rotation's entry).

---

## §3 Rotate

### §3.0 Shell hygiene (plan MC-C2) — run FIRST in the VM shell you will use for §3

```bash
unset HISTFILE; set +o history; trap 'history -c' EXIT
export EDITOR=vim          # $EDITOR is unset on the VM (pre-flight 2026-11-28)
```

- [ ] `echo $HISTFILE` prints nothing. (The VM's `.bashrc` sets `HISTCONTROL=ignoreboth`, which is NOT sufficient — it only skips commands with a leading space.)

### §3.1 Gmail: create the NEW app password, revoke the OLD one

Operator, in the browser, signed in as the alert mailbox account:

1. Google Account → Security → 2-Step Verification → **App passwords**.
2. Create a new app password; name it `fabt-alertmanager-YYYYMMDD`. Google shows a 16-character value with spaces — **the value to use has the spaces removed**. Keep this tab open until §4 passes.
3. Do **not** revoke the old entry yet — that happens in §4.3, after the new one has proven delivery. (v1.0 revoked here; v1.1 moved it so a failed rotation still has a working credential to fall back to, which also simplifies §5.)

- [ ] New app password created. Do not paste the value anywhere except the §3.3 editor.

### §3.2 Backup the env file (this IS the rollback primitive — and a cleartext liability with a 72 h clock)

```bash
TS=$(date -u +%Y%m%d-%H%M%SZ); echo "TS=$TS"              # record: backup_path=.env.prod.pre-smtp-$TS
cp -p ~/fabt-secrets/.env.prod ~/fabt-secrets/.env.prod.pre-smtp-$TS
chmod 600 ~/fabt-secrets/.env.prod.pre-smtp-$TS
ls -l ~/fabt-secrets/.env.prod.pre-smtp-$TS
```

- [ ] Backup exists, mode 600. `backup_path` recorded. **Destruction deadline = smoke-clean time + 72 h** (§6.2).

### §3.3 Edit `.env.prod` — replace the password value only

```bash
$EDITOR ~/fabt-secrets/.env.prod
```

In vim: `/^FABT_ALERT_SMTP_PASSWORD=` then change the value after `=` to the new app password (no spaces, no quotes), `:wq`. Do not touch any other line.

```bash
# names-only verification: value changed, nothing else did
diff <(awk -F= '/^[A-Z]/ {print $1}' ~/fabt-secrets/.env.prod.pre-smtp-$TS) <(awk -F= '/^[A-Z]/ {print $1}' ~/fabt-secrets/.env.prod) && echo 'same variable set'
diff ~/fabt-secrets/.env.prod.pre-smtp-$TS ~/fabt-secrets/.env.prod | grep -c '^[<>] FABT_ALERT_SMTP_PASSWORD=' # expect 2 (one old, one new line) — this prints only the count
grep -nE '^FABT_[A-Z_]*= ' ~/fabt-secrets/.env.prod || echo 'trailing-space lint ok'
```

- [ ] `same variable set`; diff count **2**; lint ok. If the count is not 2, re-open the editor and fix before continuing.

### §3.4 Re-render `alertmanager.yml` (whitelist envsubst, exactly as v0.49 + Step 8.9 do)

```bash
cd ~/finding-a-bed-tonight
# A subshell, so no value stays exported in this one: an exported variable beats --env-file in §3.5.
( set -a; source ~/fabt-secrets/.env.prod; set +a
envsubst '${FABT_ALERT_SMTP_HOST}${FABT_ALERT_SMTP_PORT}${FABT_ALERT_SMTP_USER}${FABT_ALERT_SMTP_PASSWORD}${FABT_ALERT_SMTP_REQUIRE_TLS}${FABT_ALERT_EMAIL_FROM}${FABT_ALERT_EMAIL_TO}${FABT_ALERT_NTFY_URL}${FABT_ALERT_NTFY_TOPIC}' \
    < deploy/alertmanager.yml.tmpl > ~/fabt-secrets/alertmanager.yml )
chmod 644 ~/fabt-secrets/alertmanager.yml
grep -c '\${FABT_' ~/fabt-secrets/alertmanager.yml                    # expect 0
md5sum ~/fabt-secrets/alertmanager.yml | cut -c1-12                   # expect ≠ pre_render_md5
docker run --rm -v ~/fabt-secrets/alertmanager.yml:/c.yml:ro --entrypoint /bin/amtool prom/alertmanager:v0.27.0 check-config /c.yml 2>&1 | grep -E 'SUCCESS|FAILED|error'
unset $(compgen -e | grep -E '^(FABT_|POSTGRES_|SPRING_)')            # in case this shell sourced the file earlier
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                           # expect 0, or stop
```

- [ ] Placeholder count **0**. md5 changed. `check-config` prints `SUCCESS`. Exported variables **0**. (`>` truncates the existing inode in place, so the `:ro` bind mount sees the new bytes; Alertmanager still needs a recreate to load them.)

### §3.5 Recreate `alertmanager` — full compose chain, alerting profile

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
    up -d --force-recreate --no-deps alertmanager
sleep 5
docker ps --format '{{.Names}} {{.Status}}' | grep alertmanager
curl -s http://localhost:9093/api/v2/status | python3 -c 'import sys,json;d=json.load(sys.stdin);print("config loaded:", bool(d.get("config")))'
docker logs --since 2m finding-a-bed-tonight-alertmanager-1 2>&1 | grep -ciE 'error|fail'    # expect 0 (counts only; never print the lines unfiltered)
```

> Plan §4 #7 step 6 lists two compose files. That is wrong for this VM: the live stack is a 4-override chain and `alertmanager` sits behind `--profile alerting` (`feedback_runbook_compose_chain.md`, v0.57.2 runbook §5.5). `--no-deps` keeps the recreate scoped to alertmanager only.

- [ ] Container `Up`, config loaded, error count 0.

---

## §4 Verify (all must pass)

### §4.1 Fire a test alert through the recreated Alertmanager

```bash
TEST_ID="smtp-rotation-$(date -u +%Y%m%dT%H%M%SZ)"; echo "$TEST_ID"
# No --end: with only --end, amtool sets startsAt=endsAt (in the future) and nothing notifies (run #1). The alert
# auto-resolves after resolve_timeout (5 min). Hyphenate label values — spaces trip amtool's matcher parser.
docker exec finding-a-bed-tonight-alertmanager-1 /bin/amtool --alertmanager.url http://127.0.0.1:9093 \
    alert add "SmtpRotationCheck" severity=test "test_alert_id=$TEST_ID" "summary=fabt-smtp-rotation-check-$TEST_ID"
docker exec finding-a-bed-tonight-alertmanager-1 /bin/amtool --alertmanager.url http://127.0.0.1:9093 alert query alertname=SmtpRotationCheck
```

- [ ] Alert accepted and listed. (Same shape as rehearsal Step 8.9 / Step 9; the route config is the same template, so `severity=test` reaches the e-mail receiver.)

### §4.2 Real delivery gate — the e-mail arrives (this is the prod analogue of the Mailpit count delta)

Operator checks the `FABT_ALERT_EMAIL_TO` inbox. Alertmanager `group_wait` is 15 s; allow up to 10 min for Gmail.

- [ ] E-mail with subject/body containing `SmtpRotationCheck` and the `TEST_ID` received at `__________Z`. Record `smoke_clean_at` = this time; **backup destruction deadline = smoke_clean_at + 72 h**.
- [ ] VM-side positive evidence (Alertmanager logs nothing on success at the default level; the counters do):
  ```bash
  curl -s http://localhost:9093/metrics | grep -E '^alertmanager_notifications(_failed)?_total\{integration="email"'
  # expect: notifications_total{integration="email"} >= 1 and every _failed_total{integration="email",...} = 0 (counters reset at recreate)
  ```
- [ ] Meanwhile on the VM, the SMTP path shows no auth failure (counts only):
  ```bash
  docker logs --since 10m finding-a-bed-tonight-alertmanager-1 2>&1 | grep -ciE 'smtp|notify'      # some lines are normal
  docker logs --since 10m finding-a-bed-tonight-alertmanager-1 2>&1 | grep -ciE '535|authentication failed|auth.*fail|BadCredentials'   # expect 0
  ```

### §4.3 Revoke the old credential (plan step 8)

Only after §4.2 passed: in the Google app-passwords page, click the trash icon on the previous `FABT Alertmanager` / `fabt-alertmanager-*` entry and confirm. Google rejects it immediately; there is nothing to test from the VM without re-introducing the old value, which we do not do.

- [ ] Old entry gone; only `fabt-alertmanager-<today>` remains.

### §4.4 Audit-emit (plan §4 #7 step 9) — NOT AVAILABLE

The backend has no `SMTP_PASSWORD_ROTATED` audit event (only `PLATFORM_KEY_ROTATED` exists in `AuditEventType` as of v0.57.5). The ledger entry in §6 is the record of this rotation. Tracked as a new plan §7 item (see §8).

### §4.5 Expire the test alert and leave the system quiet

```bash
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | python3 -c 'import sys,json;print(len(json.load(sys.stdin)),"active")'   # expect 0 once the 20-min --end passes; or just wait
```

- [ ] No lingering test alert after its end time.

---

## §5 Rollback / escalation

| Symptom | Action |
|---|---|
| §3.4 placeholder count ≠ 0 or `check-config` FAILED | Do NOT recreate. Re-source `.env.prod` (did you `set -a`?), re-render. If still failing, the new password likely contains a YAML-significant char: the template single-quotes the value, so only a literal `'` breaks it — generate another app password. |
| §3.5 container not Up / config not loaded | `docker logs --tail 50 finding-a-bed-tonight-alertmanager-1 2>&1 \| grep -viE 'password'` and read the YAML error. Fix and re-render. |
| §4.2 no e-mail in 10 min AND auth-failure count > 0 | **Rollback (R1-R6 below).** |
| §4.2 no e-mail in 10 min, auth-failure count 0 | Delivery may be delayed or filtered: check spam; re-fire §4.1 once. If still nothing after 20 min, treat as failed → rollback. |
| Rollback itself fails to deliver | The OLD app password is already revoked (§3.1). Create a THIRD app password in Gmail and run §3.2-§4 again with it. File a post-incident note before any further attempt (plan R5). |

**Rollback steps (R1-R6, adjusted for "old Gmail password is revoked"):**

```bash
# R1 — put the pre-rotation env back (keeps the backup file; it is still the audit breadcrumb)
cp -p ~/fabt-secrets/.env.prod.pre-smtp-$TS ~/fabt-secrets/.env.prod && chmod 600 ~/fabt-secrets/.env.prod
# R2 — re-render + perms (same as §3.4)
# R3 — recreate alertmanager (same as §3.5)
# R4 — NOTE: the old password was revoked in Gmail, so R1-R3 restore the *file state* but NOT a working credential.
#      Create a new app password in Gmail and repeat §3.3-§4 with it. The rollback only buys a clean baseline.
# R5 — post-incident note: what failed, before retrying.
# R6 — the 72 h destruction clock on .env.prod.pre-smtp-$TS keeps running from the FIRST smoke attempt.
```

Escalation: sole operator; no secondary. Alert e-mail being down is tolerable for hours (ntfy push receiver is independent), not days.

---

## §6 Record

### §6.1 Ledger entry (`docs/operations/rotation-ledger.json`, on the laptop, PR to main)

Append to `entries`:

```json
{
  "secret_id": "FABT_ALERT_SMTP_PASSWORD",
  "tier": 0,
  "rotated_at": "<smoke_clean_at>",
  "operator": "sole_operator",
  "runbook": "docs/operations/runbooks/rotate-smtp-password.md@<blob sha>",
  "rehearsal_run_id": "<from §1>",
  "rehearsal_script_sha": "<from §1>",
  "bypass": false,
  "bypass_reason": null,
  "backup_path": ".env.prod.pre-smtp-<TS>",
  "backup_destroyed_at": null,
  "snapshot_path": null,
  "next_due": "<rotated_at + 90 d>",
  "grandfathered": null,
  "notes": "test_alert_id=<TEST_ID>; e-mail received <time>; stale April backups shredded <stale_backups_destroyed_at> (§2.5)"
}
```

- [ ] Entry committed. The entry is **open** until `backup_destroyed_at` is set.

### §6.2 Backup destruction (plan §11 MC-C1) — NLT smoke_clean_at + 72 h

```bash
shred -u -n 3 ~/fabt-secrets/.env.prod.pre-smtp-$TS && date -u +%Y-%m-%dT%H:%M:%SZ
ls ~/fabt-secrets/.env.prod.pre-smtp-* 2>/dev/null || echo 'no smtp backups remain'
```

- [ ] Shredded; `backup_destroyed_at` written to the ledger entry (second PR or same session). Entry closed.

### §6.3 Shell clean

```bash
history -c; unset TS TEST_ID
```

### §6.4 Memory + follow-ups

- [ ] `project_live_deployment_status.md`: "SMTP password rotated <date>; next due <date>".
- [ ] `project_resume_point.md` per `feedback_periodic_resume_save.md`.

---

## §7 Post-run record

Append a "Run #N" block to §9 with: date, rehearsal_run_id, time from §3.5 recreate to §4.2 e-mail, anything that surprised you.

---

## §8 Open follow-ups

1. **Audit emit** — add `SMTP_PASSWORD_ROTATED` (and the other `*_ROTATED` events plan §3 assumes) to `AuditEventType` + an operator-invocable emit path. New plan §7 item.
2. **Cadence** — plan §8 Q2 (90 vs 180 d) still unsigned; this runbook assumes 90 d for `next_due`.
3. ~~**Runbook template**~~ — done: [`_template.md`](_template.md) (#205).
4. **Alertmanager reload without recreate** — `--config.file` is bind-mounted `:ro`; `kill -HUP` or `POST /-/reload` would avoid the 5 s recreate. Not needed at this scale; recreate is the proven path (Step 8.9).
5. **Plan §4 #7 step 6** cites a 2-file compose chain; update the plan to the 4-file chain + `--profile alerting` (this runbook is authoritative).

---

## §9 Provenance & execution history

- Pre-flight 2026-11-28 ~20:05Z via read-only SSH (names only): tool presence, file modes/mtimes, container user, `amtool check-config`, env var NAMES (9 `FABT_ALERT_*`), template placeholder count, history settings, stale backup inventory.
- Procedure derived from plan §4 #7 + rehearsal Step 8.9 (`scripts/deploy-rehearsal.sh`, merged in #187) + the v0.49.0 runbook's render precedent (whitelisted envsubst, 644 for UID 65534).
- Rehearsal gate at authoring: `REHEARSAL PASS 20261128-135930` with Step 8.9 green (laptop, `logs/rehearsal-v0.57.5-rc-20261128.log`).

### Run #1 — 2026-11-28 19:58Z–20:10Z (v1.0)
- Authorized by `REHEARSAL PASS 20261128-135930` (Step 8.9 green, 6 h old). rehearsal_script_sha recorded in the ledger.
- Snapshot 19:58:17Z; backup `.env.prod.pre-smtp-20261128-195817Z` (600). Operator created the Gmail app password and edited `.env.prod` in their own SSH session with the §3.0 hygiene lines; verification by diff count only (2 lines, value length 16, `[a-z]`).
- Render: md5 `0c99d56fc55a` → `c6beced4cb12`, 0 placeholders, `check-config` SUCCESS. Recreate 20:08Z, config loaded, 0 error lines.
- Smoke: `alertmanager_notifications_total{integration="email"}` 0 → 1, failed 0; e-mail received **20:09Z** (`smoke_clean_at`). Backup destruction deadline **2026-12-01 20:09Z**.
- **Runbook bug found:** §4.1 `amtool alert add ... --end=<t>` without `--start` sets **startsAt = endsAt** (future), so nothing notifies until then. Fixed in v1.1: no `--end`; the alert auto-resolves after `resolve_timeout` (5 min). Also: a label value with spaces triggers amtool's matcher-parser warning; use hyphens.
- **Positive-evidence source:** Alertmanager logs nothing on a successful send at the default log level. The `/metrics` counters `alertmanager_notifications_total` / `_failed_total{integration="email"}` are the VM-side proof; added to §4.2 in v1.1.
- Old app password revoked in the Google console after delivery (§3.1 step 3 moved to §4.3 in v1.1 — revoke only after the new one is proven).
- §2.5 catch-up executed 20:15:24Z: 7 stale April backups shredded.
- §6.2 executed 20:23:51Z: `.env.prod.pre-smtp-20261128-195817Z` shredded; `~/fabt-secrets/` holds zero `.pre-*`/`.bak` files. Ledger entry CLOSED. Total run #1 wall-clock 19:58Z → 20:24Z.
