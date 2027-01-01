# Platform token signing key rotation runbook

**Version:** v1.0 (2027-01-01, written with the rotation endpoint and rehearsal Step 8.11b; issue #215)
**Scope:** Replace the key that signs platform-operator tokens (`iss=fabt-platform`), stored in `platform_key_material`. One authenticated call. No restart, no file edit, no effect on tenant users or on any tenant key.
**Why rotate:** yearly by policy (`secret-rotation-plan.md` §3), and at once if the key, a database dump holding it, or a platform-operator session may have been exposed.
**Plan reference:** `secret-rotation-plan.md` §4 #5, §6.5. **Template:** [`_template.md`](_template.md).

---

## §0 Gate & risk

| Field | Value |
|---|---|
| Authorization | Green `make rehearse-deploy` **with Step 8.11b** ≤72 h old for a routine rotation. An emergency rotation needs no rehearsal: record `bypass: true` and the reason in the ledger. |
| Blast radius | Platform-operator tokens only. Routine: nobody is signed out; tokens signed by the old key keep working for at most 15 minutes, which is their full lifetime. Immediate: every platform-operator token stops working with the response, including the one that made the call. |
| Rollback | None is needed and none exists: an earlier generation cannot be made active again. If the new key is in doubt, rotate again. |
| Abort | §1 fails → postpone. HTTP 409 → another rotation ran at the same moment; read §4 before doing anything else. Any other non-200 → nothing was changed; read the response. |

**Two forms.** Use **routine** for the yearly rotation. Use **immediate** only for a suspected exposure: it also ends the window of any earlier generation and erases every retired key.

---

## §1 Pre-flight

- [ ] **Rehearsal freshness** (routine only): newest rehearsal with `Step 8.11b: ... PASSED` ≤72 h old → `rehearsal_run_id=________`.
- [ ] Backend healthy; no deploy in flight.
- [ ] You can sign in as a platform operator (password and authenticator code). How that session reaches the server is in the operator's private notes and is deliberately not written here.
- [ ] Current state, read-only, on the server (owner role; prints no key material):
  ```bash
  docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -c \
    "SELECT generation, active, created_at, rotated_at, accept_until, octet_length(key_bytes) AS key_len FROM platform_key_material ORDER BY generation;"
  ```
  Expect exactly one row with `active = t`. Note its generation → `gen_before=____`.

---

## §2 Snapshot

None. The rotation adds a row and changes one; it deletes nothing, and a retired key is not something to restore. The nightly database backup is unaffected. Do **not** take a dump of `platform_key_material` for this: a dump would be a second copy of the key being retired.

---

## §3 Rotate

Sign in as a platform operator and keep the access token in a shell variable (`$PLAT_TOKEN`). Never paste it into a file or a chat.

**Routine:**
```bash
curl -sS -X POST "$API/api/v1/platform/key-material/rotate" \
  -H "Authorization: Bearer $PLAT_TOKEN" \
  -H "X-Platform-Justification: Yearly rotation of the platform signing key" \
  -H 'Content-Type: application/json' -d '{}'
```

**Immediate (suspected exposure):**
```bash
curl -sS -X POST "$API/api/v1/platform/key-material/rotate" \
  -H "Authorization: Bearer $PLAT_TOKEN" \
  -H "X-Platform-Justification: <what was exposed, in a sentence>" \
  -H 'Content-Type: application/json' -d '{"immediate": true}'
```

Expect HTTP 200 and a body with `oldGeneration`, `newGeneration` (one higher), `newKid`, `immediate` and `acceptOldUntil`. The body never contains the key. `unset PLAT_TOKEN` afterwards.

---

## §4 Verify

- [ ] The §1 query again: exactly one `active = t` row, generation `gen_before + 1`; the previous row has `rotated_at` and `accept_until` set. After an immediate rotation every retired row has `key_len = 0`.
- [ ] Sign in again as a platform operator: it works, and a platform page loads.
- [ ] Immediate only: the token used for the call is now refused (HTTP 401).
- [ ] Audit (owner role; platform events sit in the system chain):
  ```bash
  docker exec finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -c \
    "SELECT timestamp, action, details FROM audit_events WHERE action LIKE 'PLATFORM_SIGNING_KEY_%' ORDER BY timestamp DESC LIMIT 4;"
  ```
  Expect one `PLATFORM_SIGNING_KEY_ROTATION_REQUESTED` and, after it, one `PLATFORM_SIGNING_KEY_ROTATED` naming both generations. A request row with no outcome row after it means the rotation did not happen.
- [ ] No new backend errors.

**After HTTP 409:** run the §1 query. If the generation is `gen_before + 1`, the other rotation went through and this one did nothing; find out who ran it before rotating again.

---

## §5 Rollback

There is none (see §0). To stop using a generation, rotate again; use the immediate form if the generation must not be trusted.

---

## §6 Record

Add an entry to `docs/operations/rotation-ledger.json`: `secret_id: "platform_key_material"`, `tier: 2`, `rotated_at` (from the response or the audit row), this runbook at its commit, the rehearsal run id (or `bypass: true` with the reason), `backup_path: null`, `snapshot_path: null`, `next_due` one year on, and in `notes` the old and new generation and whether it was immediate. Open a pull request with that one change.

---

## §7 After the run

- Routine: nothing. The retired key stops being accepted 15 minutes after the rotation, and its bytes are erased at the next rotation.
- Immediate: if the cause was an exposed database dump or backup, that copy also holds other material. Follow `remove-sensitive-copies.md`, and consider the master key runbook.

## §8 Limits and follow-ups

- **More than one backend instance:** each instance re-reads the table at most every 60 seconds. On the instance that did not perform the rotation, an immediate rotation can take that long to be seen. One instance runs today.
- A rotation made by writing to the table directly is not audited by the application. Detection is tracked in #214; an alert on key age in #207.
- No button in the platform operator pages yet.

## §9 Provenance & execution history

| Date | Form | Generations | Operator | Ledger entry | Notes |
|---|---|---|---|---|---|
| | | | | | |
