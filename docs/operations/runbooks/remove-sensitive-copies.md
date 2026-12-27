# Remove leftover copies of secrets and database dumps

**Version:** v1.0 (2026-12-27; not yet run)
**When:** one of the alerts `FabtSecretCopyForgotten`, `FabtDatabaseDumpForgotten` or `FabtSensitiveCopiesNotChecked`, or the housekeeping list of a release.
**What users notice:** nothing. **Rollback:** none, a destroyed file is gone. That is why §1 comes first.

Never open or print these files. Names, dates and checksums are enough.

## §1 Look, on the server

```bash
cd ~/fabt-secrets && find . -type f \( -name '*.pre-*' -o -name '*.bak*' -o -name '*.old' -o -name '*.orig' -o -name '*.save' -o -name '*.swp' -o -name '*~' \) -printf '%CY-%Cm-%Cd %p\n' | sort
cd ~/fabt-backups && find . -type f \( -name '*.dump' -o -name '*.sql' -o -name '*.dump.gpg' -o -name 'pgdata*.tar.gz' \) -printf '%CY-%Cm-%Cd %s %p\n' | sort
```

- [ ] The live files are **not** in the list: `.env.prod`, `docker-compose.prod*.yml`, `alertmanager.yml`, `oci/`.
- [ ] No rotation or release is under way, and the release that made each copy has been live and healthy for longer than its rollback period (72 h for a secret, a week for a dump).
- [ ] For dumps: the last nightly backup succeeded, `fabt_backup_last_run_success` = 1.
- [ ] The operator has seen the list of names and said go.

## §2 Destroy

Name each file; no wildcard.

```bash
shred -u ~/fabt-secrets/<file> [<file> ...]
rm ~/fabt-backups/<file> [<file> ...]
```

`shred` overwrites the file in place, but on a cloud disk older blocks may survive. **If a copy held a secret that is still in use and it may have been read by someone else, rotate that secret**; deleting the copy is not enough.

## §3 Verify

```bash
sudo systemctl start fabt-sensitive-copies.service && grep -v '^#' /var/lib/fabt/metrics/sensitive-copies.prom
ls ~/fabt-secrets/.env.prod && curl -s http://localhost:9091/actuator/health        # still there; UP
```

- [ ] Counts are what you expect, and the alert clears within about 15 minutes.

## §4 The check itself is not running

`systemctl status fabt-sensitive-copies.timer`, then `journalctl -u fabt-sensitive-copies -n 20 --no-pager`. "cannot read a folder" means a folder was moved or renamed. If the file is fresh but the alert stays, look at the `node-exporter` container.

## §5 Execution history

None yet.
