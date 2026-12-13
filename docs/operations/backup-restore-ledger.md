# Backup restore ledger

One row per restore drill or real restore of the FABT database from the off-VM bucket (`db-backup-offsite-restore-drill`, #244). Appended by `scripts/ops/restore-drill.sh`; real restores are added by hand with the same columns. Identifiers and timestamps only — never key material, OCIDs or passwords. Cadence: quarterly drill minimum (plan: `docs/operations/secret-rotation-plan.md` §7), plus one drill after every master-KEK rotation and after any change to `db-backup.sh`.

| date (UTC) | object | duration | result | kek proof | asserts | operator |
|---|---|---|---|---|---|---|
| 2026-12-13 | prod/2026/12/fabt-20261213T223122Z | 11s | PASS | skipped | 12 ok | CC |
