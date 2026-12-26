# For City and County Officials

> This page is written for city housing officials, procurement officers, and city attorneys evaluating this platform for municipal adoption. For technical details, see [FOR-DEVELOPERS.md](FOR-DEVELOPERS.md).
>
> **Note on personas:** Teresa Nguyen is an AI-generated persona defined in [PERSONAS.md](../PERSONAS.md) to guide design decisions. She represents the type of city official this platform is built for, not a real individual.

---

## What Is This?

Finding A Bed Tonight is free, open-source software that provides real-time emergency shelter bed availability for a community. Outreach workers see which shelters have open beds, filter by need (families, individuals, wheelchair access, pets), and place a temporary hold on a bed while transporting someone to the shelter.

It replaces the current process in most communities: serial phone calls to shelters that may be closed, full, or unable to serve the person's needs.

---

## Who Owns the Data?

**You do.** When you host it yourself, the data stays on your servers or in your cloud account. Nothing is sent to the project. If another organization hosts it for you, put ownership and hand-over in a written agreement. A few features contact outside services, such as weather lookups and map links; the [adoption guide](government-adoption-guide.md) lists them.

The Apache 2.0 open-source license means:
- You can run the software indefinitely, for free
- You can modify the source code to meet your needs
- You can hire any contractor to maintain or extend it
- There is no vendor lock-in, no per-seat licensing, no subscription fee
- The license is irrevocable -- it cannot be changed retroactively

---

## Accessibility (WCAG 2.1 AA)

The platform has undergone a self-assessed accessibility review targeting WCAG 2.1 Level AA conformance. The self-assessment is documented in an Accessibility Conformance Report (ACR) using the VPAT 2.5 WCAG edition format.

**What this means:** The development team has evaluated the platform against WCAG 2.1 AA criteria and documented conformance and known gaps. This is a self-assessment, not an independent third-party audit. A third-party audit is a planned next step and would be enabled by additional funding.

See [WCAG-ACR.md](WCAG-ACR.md) for the full self-assessed conformance report.

---

## Security Posture

The platform implements defense-in-depth security practices:

- **Library vulnerability check** -- since v0.73.1, CI looks up the backend and frontend libraries we ship in public vulnerability databases, and fails on any rated high or critical. Before v0.73.1 this document said such a check was running when it was not
- **Row Level Security (RLS)** -- PostgreSQL enforces tenant isolation and DV shelter access at the database layer, not just the application layer
- **Rate limiting** -- API endpoints are rate-limited to prevent abuse
- **ZAP scan baseline** -- OWASP ZAP automated security scanning is used as part of the security review process
- **Restricted database role** -- the application connects as a non-superuser role (`fabt_app`) with DML-only permissions
- **CSV injection prevention (CWE-1236)** -- all imported data is sanitized to prevent formula injection when exported to spreadsheets
- **JWT authentication** -- stateless authentication with configurable secret strength
- **Multi-factor authentication (TOTP)** -- NIST 800-63B AAL2 designed: time-based one-time passwords via authenticator apps (Google Authenticator, Authy). TOTP secrets encrypted at rest with AES-256-GCM. 8 single-use backup codes. Admin-generated one-time access codes for field worker recovery. Designed to support CJIS Security Policy MFA requirements (effective Oct 2024 for organizational users).
- **Multi-tenant isolation** -- each CoC's data is isolated by tenant at every layer
- **Encrypted off-site backups** -- the database is dumped nightly, encrypted on the server to a key held only by the operator, and copied to a separate object-storage bucket under a write-only identity; a restore drill is run against those backups on a recorded schedule (v0.62)

**What this means:** The build pipeline includes automated security checks. No third party has done a penetration test. The security posture is designed to support municipal security requirements, not certified against a specific compliance framework. The MFA implementation is designed to support CJIS AAL2 requirements — it has not been independently certified as CJIS compliant.

For one page with the controls, checks and open items, see the [security posture summary](security-posture-summary.md).

---

## Apache 2.0 and City Procurement

The Apache 2.0 license is one of the most permissive and well-understood open-source licenses. Key points for your procurement process:

| Question | Answer |
|---|---|
| Can the city use this software? | Yes. Apache 2.0 permits use by any organization, including government. |
| Can we modify it? | Yes. You can modify the source code for any purpose. |
| Do we have to share our modifications? | No. Apache 2.0 does not require you to publish changes (unlike GPL). |
| Is there patent risk? | Apache 2.0 includes an explicit patent grant from contributors. |
| Who is liable? | The software is provided "as is" with no warranty, consistent with standard open-source terms. Your liability posture is comparable to other open-source software your city already uses (PostgreSQL, Linux, etc.). |
| Can the license change? | Not retroactively. Code released under Apache 2.0 remains under Apache 2.0 forever. |

Many government agencies already use Apache 2.0 software (Apache HTTP Server, Kubernetes, Android). The license is well-tested in government procurement contexts.

For a comprehensive procurement and adoption guide, see the [Government Adoption Guide](government-adoption-guide.md).

---

## What Happens If You Stop Using It?

Your data remains yours. If you host it, the full database is already in your hands and can be copied with standard PostgreSQL tools. From the application you can also download HIC and PIT data as CSV, and one shelter's details at a time in HSDS 3.0, an open format for human services data.

If you stop using the platform:
- Your server continues to run until you shut it down
- If you set up nightly encrypted backups, they stay in your own storage for the period you choose (14 days in the project's setup), and the restore procedure is documented, so the data can be brought up elsewhere
- There is no contract to terminate, no cancellation fee, no data hostage scenario

---

## Support Model

This is a community-supported open-source project. Current support is best-effort via documentation and GitHub Issues.

For municipalities that require formal support arrangements, the platform is designed so that any qualified IT professional or managed services provider can maintain a deployment. The architecture is documented, the deployment is containerized, and the codebase uses mainstream technologies (Java, Spring Boot, PostgreSQL, React).

See [Support Model](support-model.md) for a detailed description of support tiers and options.

---

## How Is This Different from Commercial Alternatives?

| | Finding A Bed Tonight | Commercial Platforms |
|---|---|---|
| **Cost** | Free software. Hosting is about $15-100+ a month by our estimate, plus staff time | Varies; ask for a quote |
| **Data ownership** | You own it, on your infrastructure | Depends on the contract |
| **Vendor lock-in** | None. Apache 2.0, standard formats. | Depends on the contract |
| **Customization** | Full source code access | Usually through the vendor |
| **DV privacy** | DV referral path: zero-PII, zero-address, 24-hour hard delete. Non-DV navigator-hold path (v0.55+): optional client identifiers, encrypted at rest, erased ≤25 hours after hold ends. | Varies by vendor |
| **Transparency** | Open source, auditable | Often closed source |
| **Support** | Community + self-hosted | Usually from the vendor |

The tradeoff is honest: commercial platforms include dedicated vendor support. This project relies on community support and your own IT capacity. For many communities, the cost savings and data sovereignty outweigh that tradeoff. For others, a commercial platform may be the right choice.

---

## Government Adoption Guide

A comprehensive guide covering procurement, deployment, security, accessibility, and ongoing operations is available at [Government Adoption Guide](government-adoption-guide.md). It is designed to answer the questions your city attorney and IT security team will ask.

---

## Summary for Decision-Makers

| Question | Answer |
|---|---|
| Who owns the data? | You do. Self-hosted, your infrastructure. |
| What does it cost? | The software is free. We estimate $15-100+/month for hosting, plus staff time. |
| Is it accessible? | Self-assessed WCAG 2.1 AA. Third-party audit planned. |
| Is it secure? | It has layered controls and automated checks, but no independent review yet. See the [security posture summary](security-posture-summary.md). |
| What if we stop using it? | Keep your database, and export HIC/PIT data as CSV. No contract with the project. |
| Who supports it? | Best effort from a small team. Plan for your own IT staff or a contractor. |
| What is the license? | Apache 2.0 -- permissive, irrevocable, government-friendly. |

---

*Finding A Bed Tonight -- For City and County Officials*
