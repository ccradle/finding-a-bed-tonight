# Authentication controls: throttling, rotation and the volumetric backstop

**Since:** v0.60.0 (`auth-brute-force-and-refresh-rotation`, issues #247 / #248 / #249)
**Scope:** tenant-user password login (`POST /api/v1/auth/login`), refresh
(`POST /api/v1/auth/refresh`), logout (`POST /api/v1/auth/logout`) and the
password-reset paths. Platform-operator login has its own controls
(`platform-operator-identity`) and issues no refresh token.

This page records what the controls are designed to do and the values they
run with, so an operator or reviewer can check behaviour against intent
without reading code. Standards are quoted where they shaped a number; the
project does not claim certification against any of them. The authoritative
values are the `fabt.auth.*` properties in `backend/src/main/resources/application.yml`.

## 1. Per-account login throttle

| Setting | Property | Value |
|---|---|---|
| Failures before the first cooldown | `fabt.auth.throttle.start-after` | 5 |
| First cooldown | `fabt.auth.throttle.base` | 5 s |
| Longest cooldown | `fabt.auth.throttle.cap` | 15 min |
| Ceiling | `fabt.auth.throttle.ceiling` | 100 consecutive evaluated failures |
| Disablement window | `fabt.auth.throttle.disable-window` | 24 h |

**Formula.** From the fifth consecutive evaluated failure the account enters a
cooldown of `min(5 s × 2^(n−5), 15 min)`: 5, 10, 20, 40, 80, 160, 320, 640 s,
then 15 minutes from the thirteenth failure onward. At 100 the password path is
disabled until `now + 24 h` or until a reset path clears it. Reaching the
ceiling therefore costs an attacker the sum of the cooldowns (about 21 hours at
the cap), not 100 requests in a burst.

**What counts.** Only an *evaluated* failure: the tenant and email resolve to
an active account, no cooldown or disablement is in force, and the password
does not match. Attempts that arrive during a cooldown or disablement are
refused without evaluating the password, do not increment the counter and do
not extend the window. Unknown tenants and unknown emails have no account and
nothing to count. OAuth2 login for the same user presents no password and is
unaffected.

**What clears it.** Any successful password login resets the counter. Both
password-reset paths (self-service token redemption and admin reset) clear the
throttle state and revoke every refresh-token family of the user. A success
after a streak of three or more writes `LOGIN_SUCCESS_AFTER_FAILURES` so the
pattern "many failures then a success" is visible in the audit trail.

**Where the numbers come from.** The OWASP Web Security Testing Guide treats
five to ten attempts as the typical lockout threshold, and NIST SP 800-63B
(§5.2.2) bounds consecutive failed attempts on a single account at 100 before
stronger measures. The project synthesises both: a short first step so an
honest typo costs seconds, a hard ceiling so a patient attacker cannot run
forever. The 5-second first step replaces OWASP's one-second example so the
rehearsal drill and the integration tests are not racing a one-second window.
These are tunable properties, not mandated values.

## 2. Identical refusal on every path

Unknown tenant, unknown email, wrong password, active cooldown and disabled
password authentication all return

```
401 {"message":"Invalid credentials"}
```

with no `Retry-After`, and each performs exactly one password-hash
comparison: against the real hash when there is one, otherwise against a decoy
hash generated at startup with the real cost factor. A client therefore cannot
tell account existence or throttle state from the status, the body or the
coarse timing shape. `AuthControllerThrottleTest` pins the five-way equality
and the single matcher call.

**Accepted divergence.** A deactivated account keeps its own message
("Account deactivated. Contact your administrator."). It discloses only that
an administrator acted, which the user already knows, and the text is useful
to a legitimate deactivated worker.

**Residual timing variance.** The known-account failure path additionally runs
the counter update and, on entering cooldown, an audit insert. Those are a few
milliseconds against a bcrypt comparison of tens of milliseconds and are
accepted. The presented email is never logged at WARN or above.

## 3. Recovery paths

1. **Wait.** Cooldowns end on their own; the longest is 15 minutes.
2. **Forgot password** (`POST /api/v1/auth/forgot-password`) stays available
   during cooldown and disablement. It needs SMTP configured for the
   deployment, is limited to 3 requests per hour per address, and is silently
   blocked for DV-flagged users by existing policy.
3. **Admin reset** (`POST /api/v1/users/{id}/reset-password`, COC_ADMIN, same
   tenant). Clears the throttle, bumps `token_version`, revokes all refresh
   families.
4. **If SMTP is not configured** the only recovery is an admin reset.
5. **If the tenant's admin is also disabled** a platform operator intervenes
   over the SSH tunnel (see the platform-operator runbook; the public path is
   blocked by DemoGuard). There is no runtime kill switch for the per-account
   throttle: thresholds change only through the properties above and a backend
   restart.

## 4. Volumetric backstop (bucket4j)

Identity-blind limits per **true client address** behind the per-account
throttle, so a spraying run across many accounts from one address still hits a
wall. The address is `getRemoteAddr()` after Tomcat's `RemoteIpValve`, which
trusts only `FABT_TRUSTED_PROXY_CIDR` (the compose subnet the container nginx
forwards from); headers are never read directly. The container nginx `auth_ip`
zone (`edge-identity-and-rate-limits`) sits in front of both.

| Path | Budget | Counts |
|---|---|---|
| `/api/v1/auth/(login\|refresh)` | 20 per minute (interval refill: the whole budget returns at once each minute, so the 21st failure inside a minute is always 429) **and** 100 per hour | responses with status ≥ 400 only |
| `/api/v1/auth/forgot-password` | 3 per hour | every request (the response is always 200) |
| `/api/v1/auth/verify-totp` | 20 per 15 minutes | every request |
| `/api/v1/auth/platform/login` | 5 per 15 minutes | every request (not matched by the login\|refresh filter) |

Successful logins and refreshes consume nothing on the first filter, so an
office of 20 to 50 people behind one NAT address is not limited by its own
normal traffic. Because the starter estimates before the request and consumes
after it, N concurrent failing requests can all pass when one token remains:
the cap is soft under bursts, which is acceptable for a backstop. The
rejection is `429` with the JSON body
`{"error":"rate_limited","message":"Too many requests. Try again later.","status":429}`,
a static `Retry-After: 60`, and the starter's
`X-Rate-Limit-Retry-After-Seconds`.

**Enablement and kill switch.** `bucket4j.enabled` reads
`FABT_BUCKET4J_ENABLED` (default `false`; prod sets `true`). The startup log
line `Rate-limit backstop: bucket4j ACTIVE|INACTIVE` states the live state.
The kill switch is unsetting the variable and recreating the backend. The
rehearsal asserts the variable reaches the container (Step 8.2) and drives the
21st failure to a 429 (Step 8.15).

## 5. Refresh-token rotation

| Setting | Property | Value |
|---|---|---|
| Access-token lifetime | `fabt.jwt.access-token-expiry-minutes` | 60 min |
| Refresh-token lifetime | `fabt.jwt.refresh-token-expiry-days` | 7 days |
| Replay leeway | `fabt.auth.refresh.leeway` | 10 s |
| Enrolment cutover | `fabt.auth.refresh.enrol-before` (`FABT_AUTH_REFRESH_ENROL_BEFORE`) | the deploy timestamp on prod |

Every refresh token belongs to a **family** (`fam` claim) that starts at
login and is tracked in the `refresh_token` table, keyed by the SHA-256 of the
token's signature. A refresh **consumes** the presented token and returns a
successor with a new `jti` in the same family; clients must store the returned
token every time (the SPA and the Playwright fixtures do).

- **Replay within the leeway** (two tabs refreshing together, a retried
  request) returns the byte-identical successor that the first presenter
  received. Concurrent presenters are serialised by a compare-and-set update,
  so exactly one successor exists.
- **Replay after the leeway** is treated as reuse: the whole family is revoked,
  the request gets `401 {"message":"Invalid refresh token"}`, and
  `REFRESH_TOKEN_REUSE_DETECTED` plus `REFRESH_TOKEN_FAMILY_REVOKED` are
  audited with the client address, `jti` and `familyId` only. The legitimate
  user signs in again.
- **Enrolment.** A token with no row whose `iat` is before the cutover is
  enrolled on first use, so sessions issued before the deploy keep working;
  a rowless token issued after the cutover is rejected.
- **Logout** (`POST /api/v1/auth/logout`) revokes the presented token's family
  and always answers `204`, including for unknown or malformed tokens. The SPA
  calls it with `keepalive` on sign-out and clears local storage regardless.
- **Password reset** on either path revokes every family of the user.
- Expired rows are pruned daily per tenant.

The table is under FORCE row-level security with the tenant binding set as the
first statement of every transaction, like `password_reset_token`
(`docs/security/rls-coverage.md`, `docs/security/phase-b-audited-write-sites.md`).

## 6. Audit, metrics and alerts

**Audit types** (`details` carries ids, counts, timestamps and the client
address, never an email, password length or token):
`LOGIN_COOLDOWN_STARTED`, `LOGIN_PASSWORD_AUTH_DISABLED`,
`LOGIN_SUCCESS_AFTER_FAILURES`, `REFRESH_TOKEN_REUSE_DETECTED`,
`REFRESH_TOKEN_FAMILY_REVOKED`. Failure-path rows are written through
`DetachedAuditPersister` because the response is a 401.

**Counters** (Prometheus appends `_total`):
`fabt.auth.login_attempts.count{tenant,outcome}`,
`fabt.auth.login_cooldown.count{tenant}`,
`fabt.auth.password_auth_disabled.count`, `fabt.auth.refresh_reuse.count`,
plus rotation bookkeeping (`refresh_rotated`, `refresh_leeway_reissue`,
`refresh_enrolled`, `refresh_unknown`). `AuthThrottleCounterPrometheusNameTest`
pins the exported names against the rule file.

**Alerts** (`deploy/prometheus/auth-throttle.rules.yml`, triage in
`alertmanager-triage-runbook.md`):

- `FabtLoginCooldownSpike` (warning): more than 20 cooldown events on one
  tenant in 15 minutes **and** more than 50 login attempts in the same window.
  The attempts floor keeps a single hammered account from paging anyone.
- `FabtRefreshTokenReuse` (warning): any reuse beyond the leeway in the last
  hour. Fires by design during the deploy gate probe and rehearsal Step 8.16.

## 7. Verification

- Backend: `LoginThrottleServiceIntegrationTest`, `AuthControllerThrottleTest`,
  `RefreshTokenRotationIntegrationTest`, `AuthRateLimitingTest`,
  `AuthThrottleCounterPrometheusNameTest`; promtool unit tests in
  `deploy/prometheus/tests/auth-throttle.test.yml`.
- Karate: `features/auth/throttle.feature`, `features/auth/refresh-rotation.feature`.
- Rehearsal: Steps 8.14 (per-account throttle), 8.15 (backstop), 8.16
  (rotation, reuse alert in Mailpit).
- Deploy gates: `docs/oracle-update-notes-v0.60.0.md` §6.

## Change log

- 2026-12-12: first version, written with the v0.60.0 implementation.
