# Government Adoption Guide — Finding A Bed Tonight

> **AI-Generated Document:** This guide was produced by an AI assistant (Claude) based on published open-source procurement guidance, Apache 2.0 license terms, and civic technology adoption precedents. It should be reviewed by qualified legal counsel before use in any procurement or adoption process. This document does not constitute legal advice.

## Audience

City attorneys, CoC board members, and government procurement officers evaluating FABT for adoption.

## What Is This Software?

Finding A Bed Tonight (FABT) is an open-source emergency shelter bed availability platform licensed under **Apache License 2.0**. It matches individuals and families experiencing homelessness to available shelter beds in real time. It is designed to be self-hosted by the adopting organization.

## Who Owns the Data

The project claims no ownership of any data entered into the software. Who controls it day to day depends on who runs the server.

| | You run it (self-hosted) | Someone else runs it for you (hosted) |
|---|---|---|
| Where the data is | Your servers or your cloud account | The host's servers or cloud account |
| Who can reach the database | Your staff, and any contractor or cloud provider you use | The host's staff. You use the application only |
| What sets the rules | Your own policies | A written agreement between you and the host |
| Leaving | You already have the database | The host must hand it over, so put that in the agreement |

**The project does not offer hosting to cities today.** It runs one demonstration site with sample data, at findabed.org. If another organization hosts for you, the agreement should state who owns the data, who may see it, how quickly you are told about a breach, what you receive when you leave and in what format, and when the host's copies are deleted.

### What leaves the server

The software sends no usage tracking to the project. These connections do reach outside services:

| Connection | When | What is sent |
|---|---|---|
| National Weather Service | On by default | The location of the weather station being checked |
| Google Maps | When a user opens a map or directions link | The shelter's address, from the user's own browser |
| US Census Bureau address service | When a CoC admin presses "Find coordinates" in a shelter's form. Can be switched off (`fabt.geocoder.census.enabled=false`) | That shelter's street address, city, state and ZIP code, from the server. Never for a DV shelter: the button is absent and the server refuses |
| Google, Microsoft or Keycloak sign-in | Only if you set it up | What that sign-in service needs |
| HMIS vendor | Only if you set it up | Bed inventory data. Not yet tested with a real vendor ([#350](https://github.com/ccradle/finding-a-bed-tonight/issues/350)) |
| Webhooks, email, off-site backups and audit copies | Only if you set them up | What each one is configured to send |

The map on the search page adds no connection: it is drawn from a file your own deployment serves ([map-tiles.md](map-tiles.md)), and it never shows a DV shelter.

## What the City Operates and Decides

**If you host it, your staff or contractor will need to:**

- Run a Linux server, PostgreSQL and the application, and keep all three updated
- Set up nightly backups, and test restoring one
- Watch for alerts and decide who responds after hours
- Create the first administrators, and remove people who leave
- Keep the encryption keys safe. Without them, encrypted fields in a backup cannot be read

**Decisions to make before launch:**

1. Who hosts: the city, the CoC, or a contractor?
2. Who is responsible when it stops working at night, and what is the fallback? Shelters should keep their phone process.
3. Which agency owns the data, and what agreements do the participating shelters sign?
4. Will optional client details on holds be used? They are off by default.
5. How long are records and backups kept, and how does that fit your public records law?
6. Will domestic violence shelters take part? If so, involve your legal counsel and a local DV organization first.

## Software License — Apache 2.0

Apache License 2.0 is a widely used open-source license. Android, Apache HTTP Server and Kubernetes use it.

**What Apache 2.0 permits:**
- Free use for any purpose, including commercial and government use
- Modification and redistribution, as long as the license and notices are kept
- No per-seat licensing, no annual renewal fees, no usage limits
- Patent grant from contributors (protection against patent claims)

**What Apache 2.0 does NOT provide:**
- Warranty of any kind (software is provided "AS IS")
- Indemnification from the project or its contributors
- Guaranteed support or maintenance obligations

## Procurement Path

### Is open-source software procurable?

Governments do use it, and some have written policies for it:

- **California** has an [open source and code reuse policy](https://www.dgs.ca.gov/Resources/SAM/TOC/4900/4984/12-16-2024) in its State Administrative Manual.
- **Federal agencies** must share custom-developed code with each other under the [SHARE IT Act](https://www.congress.gov/118/plaws/publ187/PLAW-118publ187.htm) (Public Law 118-187, December 2024).

Neither one sets the rules for your city. Check your own procurement code, including whether adopting free software needs an approval.

### How to procure FABT

FABT is free to download and deploy. There is no license to buy. What you may need to buy:

1. **Hosting infrastructure** — A cloud VM or on-premises server running PostgreSQL and the FABT application. Our estimate for a small deployment is $15-30 a month for the server alone. It does not include staff time
2. **Deployment services** — An IT services firm to perform initial setup, configuration, and integration
3. **Support contract** — A systems integrator to provide ongoing monitoring, updates, and on-call support (if SLA required)

The Apache 2.0 license allows anyone to sell support. We do not know of a firm offering it for FABT today.

### Sample RFP language

A starting point for your procurement staff and counsel to adapt:

> "The City seeks a shelter bed availability platform. Open-source solutions licensed under OSI-approved licenses (Apache 2.0, MIT, GPL) are acceptable. The selected solution must be self-hostable, document its conformance with WCAG 2.1 AA, and support HUD HIC/PIT data export."

## Security Posture

The [security posture summary](security-posture-summary.md) lists the controls, what has been checked and by whom, and the open items. **No third party has reviewed the software yet.**

On domestic violence data specifically:

- **RLS:** PostgreSQL Row Level Security protects DV shelter data at the database layer
- **DV Protection:** Defense-in-depth — database RLS + service-layer access checks + DV referral path stores zero client PII (opaque-token model). Non-DV navigator holds may optionally collect client name, DOB, and notes; these are encrypted at rest with a per-tenant DEK and erased no later than 25 hours after the hold reaches a terminal status. The DV referral path is unchanged and remains zero-PII.

## Accessibility

The project assessed itself against WCAG 2.1 Level AA and lists known gaps in its [accessibility report](WCAG-ACR.md). It has not been tested with real screen readers or reviewed by a third party.

The federal ADA Title II web rule applies to state and local governments. After a 2026 change, its dates are April 26, 2027 for populations of 50,000 or more, and April 26, 2028 for smaller ones. Confirm the dates and how the rule applies with your counsel.

## Support Model

Support is best effort, from a very small project team. There is no guaranteed response time and no after-hours contact. The [support model](support-model.md) says what to expect and what to arrange yourself. If you need guaranteed response times, plan for city IT staff or a contractor to provide them.

## What Happens If the City Leaves

**Self-hosted:** you already have everything. A standard PostgreSQL copy (`pg_dump`) contains the full database, and its structure is documented in [schema.dbml](schema.dbml). Keep the encryption keys too, or encrypted fields cannot be read.

**Hosted by someone else:** you depend on the host for the full copy, so the agreement should require it.

**From the application itself**, an administrator can download:

- Housing Inventory Count (HIC) and Point-in-Time (PIT) data as CSV
- One shelter's details at a time in HSDS 3.0, an open format for human services data

There is no button that exports the full history. That needs the database copy. There is no contract with the project to end and no exit fee.

## What Happens If the Project Is Abandoned?

The source code is permanently available under Apache 2.0 on GitHub. Even if the project team stops maintaining it:

- Your deployment keeps running, but it stops receiving security updates unless someone maintains it
- You retain full rights to modify the code
- An IT team with Java, React and PostgreSQL skills can maintain it
- The copyright license is irrevocable under its terms: code already released stays available under Apache 2.0

## DV Shelter Liability — VAWA Protection

FABT is designed to support VAWA (34 U.S.C. 12291(b)(2)), FVPSA, and HUD HMIS confidentiality requirements. Key protections:

- **DV referral path: zero client PII** — DV referrals contain no client names, SSNs, DOBs, or addresses
- **Non-DV navigator hold (optional, opt-in):** client name, DOB, and free-text notes may be collected on third-party holds (e.g., reentry housing navigators), encrypted at rest with a per-tenant DEK (`tenant_dek.purpose='RESERVATION_PII'`), and erased no later than 25 hours after the hold reaches a terminal status. **PII fields are NOT surfaced in the UI or returned by the API unless the CoC administrator has affirmatively enabled `features.reentryMode = true` on the tenant configuration.** Default-off is the production-correct posture; the v0.55 §16.B API serialization gate strips the three PII fields from every response for tenants that have not opted in, and four frontend conditional renders hide the reentry-specific UI surfaces. A CoC adopting FABT does not become a PII collector by default — the platform stays zero-PII for the deployment until the CoC administrator makes an explicit, audited decision to enable reentry collection.
- **Opaque referral** — DV referral tokens contain only household size, urgency, and worker callback number
- **24-hour hard delete** — terminal DV referral tokens are permanently deleted within 24 hours
- **Address redaction** — DV shelter addresses are never exposed in API responses to unauthorized users
- **Small-cell suppression** — DV aggregate data is suppressed when fewer than 3 DV shelters exist (Design D18)

See docs/DV-OPAQUE-REFERRAL.md for the complete legal basis, architecture, and VAWA self-assessment checklist.

**v0.55 hold-attribution PII is NOT used in the DV referral path.** v0.55 introduces an optional, opt-in PII collection capability (client name, DOB, free-text notes) for non-DV navigator holds — used by reentry housing navigators and other third-party hold workflows. This optional capability is structurally segregated from the DV referral path: the V91 CHECK constraint `shelter_dv_implies_dv_type` enforces that any shelter flagged `dv_shelter=true` must carry `shelter_type='DV'`, and the platform's service layer routes DV-flagged inventory exclusively through the opaque-token DV referral path which collects no client identifiers. The new hold-attribution fields are available only on non-DV navigator holds, are encrypted at rest with a per-tenant DEK (`tenant_dek.purpose='RESERVATION_PII'`), and are erased no later than 25 hours after the hold reaches a terminal status.

**Important:** This design is intended to support compliance but does not constitute legal compliance certification. Organizations deploying FABT for DV referrals should consult qualified legal counsel regarding applicable federal, state, and local confidentiality requirements.

## Frequently Asked Questions

**Q: Can multiple CoCs share one deployment?**
A: The software supports it: each CoC has its own shelters, users and settings, kept apart by the application and by row-level security in the database. More isolation work is still open ([#126](https://github.com/ccradle/finding-a-bed-tonight/issues/126)), so we suggest one deployment per organization until it is finished.

**Q: Is there a staging/test environment?**
A: The dev-start.sh script creates a complete local environment with seed data for training and testing. Production and staging environments are standard DevOps — deploy to separate infrastructure with separate databases.

**Q: How do software updates get deployed?**
A: Updates are published as numbered versions on GitHub. Your staff or contractor installs them. Database changes are applied automatically at startup, and users may need to sign in again. The [runbook](runbook.md) has the steps.

**Q: Is any city using it today?**
A: No. The public site is a demonstration with sample data.

---

*Finding A Bed Tonight — Government Adoption Guide*
*AI-generated document. Review by qualified legal counsel recommended before use in procurement.*
