# <What this does> runbook

**Version:** v0.1 (YYYY-MM-DD, author's note: rehearsed or not, facts checked against the live server or not)
**Scope:** One sentence on what changes. One on what is **out of scope**.
**Why now:** The trigger or the issue number.
**Shape:** [`_template.md`](_template.md)

> **Using this template.** For operations work on the live server: rotating a secret, upgrading packages, rebooting, restoring. A release uses [`docs/runbook-template.md`](../../runbook-template.md) instead. Copy this file, keep the section numbers, and delete the parts marked *(if …)* that do not apply, together with this note. Check every name, path and expected value against the live server before the first run, and write down when you did.

**How to use this runbook**
- `<VM_HOST>` is the server's address, kept in operator memory. Never write it in this file.
- Work from top to bottom and tick each item. If a check fails, stop and read §5 before doing anything else.
- **Never print a secret.** No `cat`, `head`, `tail`, `grep` without `-c` or `-q`, `echo $VAR`, `set`, `docker inspect … .Config.Env` or `docker compose config` to the screen for `~/fabt-secrets/.env.prod`, the rendered `alertmanager.yml`, or any copy of them. Check with counts, names (`awk -F= '{print $1}'`), `stat` and checksums.
- A secret value is typed by the operator into an editor or a hidden prompt. It never goes on a command line, in a chat or in a ticket.

---

## §0 Gate & risk

| Field | Value |
|---|---|
| Trigger | |
| Authorization | Rehearsal step and how old the green run may be (72 h for a secret, plan §0). If the rehearsal cannot cover this, say so and say what gives confidence instead. |
| What users notice | Outage length, sign-ins lost. |
| Blast radius | Services restarted, and services that must not be. |
| Rollback | One line; the steps are in §5. State whether the rollback itself has been tried. |
| Point of no return | The step after which §5 no longer applies, or "none". |
| Abort | Which failures mean "postpone". |
| Announcement | Who is told, when and in what words, or "none" with the reason. |

---

## §1 Pre-flight (all must pass before §3)

- [ ] **Go** from the operator for this run.
- [ ] **Rehearsal** green within the limit in §0 → `rehearsal_run_id=________`; `git rev-parse origin/main:scripts/deploy-rehearsal.sh` → `________`.
- [ ] **Nothing else in flight:** no deploy, no pull request being merged, `gh run list --branch main --limit 3` finished and green.
- [ ] **Not between 03:00 and 03:45 UTC** (nightly backup).
- [ ] SSH works, and the server is healthy *(run on the server)*:
  ```bash
  curl -s http://localhost:9091/actuator/health                                          # UP
  curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # 0
  docker ps --format '{{.Names}} {{.Status}}'                                            # record
  df -h / | tail -1                                                                      # record
  ```
- [ ] **Env file** *(if it is read or changed)*:
  ```bash
  grep -cE '^[[:space:]]*<VARIABLE>=' ~/fabt-secrets/.env.prod        # 1
  grep -cE '^[[:space:]]*[A-Z_]+= ' ~/fabt-secrets/.env.prod          # 0 (a space after "=" breaks "source")
  ```
- [ ] **Scripts on the server** *(if any)* are copied as files with `scp`, and their `sha256sum` equals the one on `main`. The checkout on the server stays at the deployed tag.

---

## §2 Snapshot

Record what "before" looked like, as names, counts and versions, and take whatever §5 needs.

```bash
umask 077; TS=$(date -u +%Y%m%d-%H%M%SZ); echo "TS=$TS"
```

- [ ] *(if data can change)* Database dump, and proof that it can be read:
  ```bash
  docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-<work>-$TS.dump
  docker exec -i finding-a-bed-tonight-postgres-1 pg_restore -l < ~/fabt-backups/fabt-pre-<work>-$TS.dump | grep -c 'TABLE DATA'   # more than 40
  ```
- [ ] *(if the env file changes)* Copy it. **The copy holds every secret and must be destroyed within 72 h (§6.2).**
  ```bash
  cp -p ~/fabt-secrets/.env.prod ~/fabt-secrets/.env.prod.pre-<work>-$TS
  stat -c '%n %U:%G %a' ~/fabt-secrets/.env.prod.pre-<work>-$TS       # 600
  ```
- [ ] Paths and before-values recorded here: `________`

---

## §3 Execute

### §3.0 Shell hygiene: run first, in the shell you will use for §3

```bash
unset HISTFILE; set +o history; trap 'history -c' EXIT
```

If you lose the connection, run this again in the new shell, and set `TS` from the §2 record.

### §3.1 <The change>

One action per step. After each, the command that proves it worked and the value to expect.

For anything that takes minutes or must not stop halfway: write it as a script, copy it to the server, compare checksums and start it detached (`setsid nohup … > log 2>&1 &`), so that a dropped connection cannot cut it off. Have it log a line before each stage.

### §3.2 Load values from the env file *(if a config file is rendered from it)*

Do it in a subshell, so nothing stays in yours:

```bash
( set -a; source ~/fabt-secrets/.env.prod; set +a
  envsubst '${ONLY}${THESE}' < <template> > <output> )
```

### §3.3 Build an image *(if one is built on the server)*

Three separate checks, because each has failed once. The root of the repository has no `pom.xml`, so Maven needs `-f`; the image copies whatever JAR is in `target/`; and an image tag says nothing about the JAR inside.

```bash
cd ~/finding-a-bed-tonight && set -o pipefail
mvn -B -DskipTests -f backend/pom.xml clean package -q; echo "maven exit $?"          # 0; never pipe this into tail
ls backend/target/*.jar                                                               # exactly one, *-<version>.jar
docker build --no-cache -f infra/docker/Dockerfile.backend -t fabt-backend:v<version> -t fabt-backend:latest .
sha256sum backend/target/*.jar | cut -d' ' -f1
docker run --rm --entrypoint sha256sum fabt-backend:latest /app/app.jar | cut -d' ' -f1   # the same value
```

### §3.4 Restart services *(if a container is recreated)*

**An exported variable beats `--env-file`.** If this shell, or the one that started it, ever sourced the env file, Compose silently uses the old value. Clear and count first:

```bash
unset $(compgen -e | grep -E '^(FABT_|POSTGRES_|SPRING_)')
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                                           # 0, or stop
```

Always give all five files and the alerting profile. Leaving one out has taken the database down. Add `--no-deps` to restart only what you name.

```bash
cd ~/finding-a-bed-tonight && docker compose \
    -f docker-compose.yml \
    -f ~/fabt-secrets/docker-compose.prod.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.43-flyway-ooo.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.44-pgaudit.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.52-oci-anchor.yml \
    --env-file ~/fabt-secrets/.env.prod --profile alerting \
    up -d --no-deps --force-recreate <service>
```

Restart `backend` and `frontend` together; one alone leaves the site answering 502.

---

## §4 Verify (all must pass)

- [ ] **The change itself** is in effect. Prove it from the outside where possible, not from the config you just wrote.
- [ ] *(for a secret)* The new value works **and the old one is refused**.
- [ ] The site answers: `/`, `/login` and `/api/v1/version` give 200.
- [ ] Backend UP, the same containers as in §1, 0 active alerts.
- [ ] `docker logs --since 10m fabt-backend 2>&1 | grep -c '"level":"ERROR"'` → 0.
- [ ] `smoke_clean_at=________` (UTC). The 72 h in §6.2 start here.

---

## §5 Rollback

| Symptom | Action |
|---|---|
| | |

Give complete commands, not "undo §3". End with the checks that show the rollback worked. If there is no rollback after some step, say which step and what to do instead.

---

## §6 Record

### §6.1 Ledger

- Secret: append an entry to [`rotation-ledger.json`](../rotation-ledger.json) with the same keys as the newest one. `backup_destroyed_at` stays `null` until §6.2, and the entry is open until then.
  ```json
  {
    "secret_id": "<VARIABLE>", "tier": 0, "rotated_at": "<smoke_clean_at>", "operator": "sole_operator",
    "runbook": "docs/operations/runbooks/<file>.md@<blob sha>",
    "rehearsal_run_id": "<§1>", "rehearsal_script_sha": "<§1>", "bypass": false, "bypass_reason": null,
    "backup_path": ".env.prod.pre-<work>-<TS>", "backup_destroyed_at": null,
    "snapshot_path": null, "snapshot_destroyed_at": null,
    "next_due": "<date>", "grandfathered": null, "notes": ""
  }
  ```
- Restore: a row in [`backup-restore-ledger.md`](../backup-restore-ledger.md).
- Anything else: the run entry in §9 is the record.

### §6.2 Destroy the copies *(if §2 or §3 made any that hold secrets)*: within 72 h of `smoke_clean_at`

```bash
shred -u -n 3 ~/fabt-secrets/.env.prod.pre-<work>-$TS && date -u +%Y-%m-%dT%H:%M:%SZ   # → backup_destroyed_at
ls ~/fabt-secrets/ | grep -c '\.pre-<work>-'                                           # 0
```

Nothing raises an alert if this is forgotten, so put the deadline in the calendar. A rollback does not extend it.

### §6.3 Close the shell

```bash
history -c; unset TS
```

---

## §7 After the run

- [ ] Add a "Run #N" entry to §9 and open a pull request with it and the ledger entry.
- [ ] Update the live-status and resume notes in operator memory.
- [ ] Fix this runbook wherever it was wrong, in the same pull request. Fix this template too if the next runbook would inherit the mistake.

## §8 Open follow-ups

## §9 Provenance & execution history

- Facts checked against the live server on YYYY-MM-DD (read-only).

### Run #1: YYYY-MM-DD HH:MMZ (v1.0)
- Times, actual values, and anything that surprised you.
