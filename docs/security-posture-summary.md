# Security Posture Summary

One page for a city IT security reviewer: what is in place, what has been checked and by whom, and what is still open. As of v0.73.1 (2026-12-25).

> **AI-assisted document.** Written with an AI assistant and checked against the source code. Have your own security staff review it before relying on it.

## In short

- **No independent review yet.** No third party has done a penetration test, a security audit or an accessibility audit of this project.
- The controls below are in the code, which anyone can read.
- We make no claim of certification against any framework. Our working notes against several are in the [compliance posture matrix](security/compliance-posture-matrix.md).

## Controls in place

| Control | In plain words |
|---|---|
| Tenant separation | Each community's records carry its own identifier. The application checks it, and PostgreSQL row-level security applies a second check inside the database |
| Limited database account | The application connects with an account that cannot change the database structure, and cannot edit or delete audit records |
| Sign-in | Passwords of 12 characters or more, optional authenticator-app codes, and optional Google, Microsoft or Keycloak sign-in |
| Slowing password guessing | Limits per network address, plus growing delays on an account after 5 failed attempts |
| Encryption at rest | Authenticator secrets, sign-in provider secrets and optional client details on holds are encrypted by the application with keys kept outside the database |
| Audit trail | Security-relevant actions are recorded, and records are chained so that later changes can be detected |
| Backups | A script makes nightly encrypted copies in separate storage. The adopting organization must set it up |
| Library checks | Every code change is checked against public vulnerability databases. A high or critical problem fails the check |

Domestic violence protections are described separately in [DV-OPAQUE-REFERRAL.md](DV-OPAQUE-REFERRAL.md).

## What has been checked

| Check | By whom | Last done |
|---|---|---|
| Automated web security scan (OWASP ZAP) | The project, on a local copy without HTTPS | April 2026 |
| Library vulnerability check | The project, automated | Every code change since v0.73.1 |
| Backup restore drill | The project. Passed; did not include proving the encryption key | 2026-12-13 |
| Accessibility self-assessment | The project. No testing with real screen readers | See [WCAG-ACR.md](WCAG-ACR.md) |
| Penetration test | Nobody yet | Not done |

## Open items

| Item | Tracked in |
|---|---|
| Communities sharing one deployment: more isolation work is planned | [#126](https://github.com/ccradle/finding-a-bed-tonight/issues/126) |
| One person operates the project's own deployment, with no named backup | [#208](https://github.com/ccradle/finding-a-bed-tonight/issues/208) |
| HMIS data sharing: hiding very small counts | [#259](https://github.com/ccradle/finding-a-bed-tonight/issues/259) |
| HMIS data sharing: not yet tested with a real vendor | [#350](https://github.com/ccradle/finding-a-bed-tonight/issues/350) |

## Before you go live

1. Run your own security scan against your deployment, including HTTPS and your firewall.
2. Allow only web traffic from outside. Keep the database and monitoring tools on a private network.
3. Set up backups, then restore one to prove they work.
4. Name who applies updates and how quickly.

## Reporting a vulnerability

Use **Report a vulnerability** on the Security tab of the [GitHub repository](https://github.com/ccradle/finding-a-bed-tonight). It is private. Please do not open a public issue.
