# Support Model — Finding A Bed Tonight

> **AI-Generated Document:** This description was produced by an AI assistant (Claude) to describe how the project is supported today. Review by the project team is recommended.

## The Honest Answer to "Who Do You Call at 2am?"

### Current Reality

FABT is maintained by a very small team, and one person operates the project's own site ([#208](https://github.com/ccradle/finding-a-bed-tonight/issues/208)). Support is best effort: someone reads reports and responds when they can. **Nobody is on call at 2am.** If your shelters depend on the system overnight, you need your own on-call person or contractor, and a phone process to fall back on.

**What this means practically:**

| Scenario | What Happens |
|---|---|
| Bug found during business hours | File a GitHub Issue. There is no promised response time. |
| Something breaks at 2am | Consult the operational runbook (docs/runbook.md). The runbook covers common failure scenarios with investigation and resolution steps. File a GitHub Issue if the runbook doesn't cover it. |
| SSO provider goes down | Password-authenticated users continue working without interruption — the two authentication paths are architecturally independent. SSO users are locked out until the provider recovers. See runbook "IdP outage" section. Recommendation: maintain at least one password-based admin account per tenant as a fallback. |
| Feature request | File a GitHub Issue with the feature description. The project team sets priorities. |
| Security vulnerability | Report it privately with "Report a vulnerability" on the repository's Security tab. We look at these first, without a promised time. |
| Need help with deployment | Documentation covers step-by-step deployment. GitHub Discussions for questions. |

### What You Get Without Paying Anything

- **Operational runbook** (docs/runbook.md) — covers health checks, common issues, database operations, DV referral operations, HMIS bridge operations, batch job monitoring
- **GitHub Issues** — bug tracking, answered by the project team
- **Source code** — full transparency, ability to debug and fix issues yourself
- **Documentation** — architecture, API docs (in development setups), schema (DBML), deployment guide

### What You Do NOT Get

- Guaranteed response times (no SLA)
- 24/7 phone support
- Dedicated account manager
- Guaranteed fix timelines for non-critical issues

### For Organizations That Require an SLA

Cities, counties, or CoCs that require contractual service level agreements have two paths:

**Path 1: Contract with a systems integrator**

Engage a local IT services firm or managed services provider to:
- Deploy and maintain the FABT instance
- Provide 24/7 monitoring and alerting
- Respond to incidents per an agreed SLA
- Apply updates and security patches

The Apache 2.0 license allows anyone to sell support. We do not know of a firm offering it for FABT today, so allow time for a contractor to learn the system.

**Path 2: City IT department maintenance**

Include FABT in the city's existing IT infrastructure portfolio:
- Treat it like any other self-hosted application (alongside email, CRM, website)
- City IT staff handle deployment, monitoring, and updates
- Leverage existing on-call rotation for infrastructure incidents

### What a Paid Arrangement Would Need to Cover

The project has no paid tier. If you contract for support, ask for:

- Hours covered, and how fast someone responds to an outage
- Who installs security updates, and how quickly
- Who runs and tests backups
- Who holds the encryption keys, and how you get them if the contract ends

---

*Finding A Bed Tonight — Support Model*
*AI-generated document. Review by project team recommended.*
