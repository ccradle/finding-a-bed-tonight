# Operations docs

Operator-facing documentation that does not belong in the
top-level [`runbook.md`](../runbook.md) (general FABT operations)
or the version-pinned `oracle-update-notes-v*.md` (per-deploy
procedures).

## Contents

- [`platform-operator-user-guide.md`](./platform-operator-user-guide.md)
  — F11 v0.54 — onboarding and daily-use guide for platform-operator
  users (the small group who hold cross-tenant operational
  responsibility for a running FABT deployment). Covers first-time
  setup, daily login, lost-phone recovery, operator-2 onboarding,
  and the escalate-vs-self-serve decision tree.
- [`runbooks/restore-from-offsite-backup.md`](./runbooks/restore-from-offsite-backup.md)
  — #244 v0.62 — how to restore the database from the nightly
  encrypted off-VM backup: the laptop drill path and the
  full-VM-loss path, what you need from the password manager
  (age identity, master-KEK generation), and what a restore does
  not recover.
- [`backup-restore-ledger.md`](./backup-restore-ledger.md) — one row
  per restore drill or real restore; appended by
  `scripts/ops/restore-drill.sh`. Quarterly cadence plus one drill
  after every master-KEK rotation.
- [`runbooks/`](./runbooks) — secret-rotation runbooks
  (`rotate-*.md`), package-upgrade runbooks (`upgrade-*.md`), the
  clean-up of leftover secret copies (`remove-sensitive-copies.md`) and the
  kernel-reboot runbook. Start a new one
  from [`runbooks/_template.md`](./runbooks/_template.md).
- [`screenshots/`](./screenshots) — annotated screenshots used by
  the user guide. Captured via
  `e2e/playwright/tests/capture-platform-operator-screenshots.spec.ts`
  against the local dev stack; re-run after UI copy or layout
  changes.

## Related

- [`../runbook.md`](../runbook.md) — top-level FABT operator runbook.
- [`../observability/platform-admin-monitoring.md`](../observability/platform-admin-monitoring.md)
  — Prometheus metrics, alert rules, and runbook anchors for the
  platform-operator surface.
- `../oracle-update-notes-v*.md` — per-version deploy procedures.
