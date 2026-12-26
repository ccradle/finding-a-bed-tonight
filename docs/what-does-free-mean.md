# What Does "Free" Mean? — Finding A Bed Tonight

> **AI-Generated Document:** This explanation was produced by an AI assistant (Claude) to help non-technical audiences understand open-source software costs. Review by the project team is recommended before sharing with external audiences.

## For Faith Community Boards, Volunteer Shelter Operators, and Non-Technical Decision-Makers

### The Short Answer

**The software is free. Running it is not: you need a server, about $15-30 a month by our estimate for a small community, and someone's time to look after it.**

Think of it like a free building plan. The plan is free — anyone can use it. But you still need land and materials. For FABT, the "land and materials" is a small cloud server.

### What "Free" Means

| What You Get | Cost |
|---|---|
| The software itself | **$0 — forever** |
| Updates and new features | **$0** |
| Number of users | **Unlimited — no per-seat fees** |
| Annual license renewal | **None — there is no license to renew** |

FABT is released under the Apache License 2.0, which means:
- You can use it for free, forever
- There are no hidden fees, no upsells, no "free tier that expires"
- Versions already released stay available under this license
- The project claims no ownership of your data

### What You Do Pay For

| What You Pay For | Typical Cost | What It Is |
|---|---|---|
| Cloud server hosting | $15-30/month (our estimate) | A small computer in the cloud that runs the app and database |
| Domain name (optional) | Often $10-20/year | A web address like "beds.yourorg.org" |
| SSL certificate | $0 | Encrypted connection — included free with Let's Encrypt |

These are the bills. The larger cost is usually people's time, described next.

### What "Free" Does NOT Include

These are real costs, and for a small organization they matter more than the server bill:

- **Someone to set it up** — This is technical work: a Linux server, a database, backups and secure web access. Plan on an experienced IT person, whether staff, volunteer or paid.
- **Someone to keep it running** — Security updates come out often and need installing promptly. Someone also has to check that backups work.
- **Someone to call when it breaks** — The project gives best-effort help through GitHub. Nobody is on call. See the [Support Model](support-model.md).

### How This Compares to Other Options

| Option | What you pay | Who looks after it | Your data |
|---|---|---|---|
| **FABT (self-hosted)** | A server, plus staff or volunteer time | You | On your server |
| Commercial shelter software | Varies; ask for a quote | Usually the vendor | Depends on the contract |
| Spreadsheets and phone calls | Staff time | You | Spread across phones and files |

### Can We Participate With Just Bed Counts?

**Yes.** You can use FABT for bed count updates only — no reservations, no DV referrals, no surge events. A coordinator logs in, updates the occupied count, and logs out. That's it. The system is designed so each organization can participate at the level that works for them.

### What Happens If We Stop Using It?

Your data stays on your server, and you can copy the whole database. You can also download shelter inventory as CSV. There is no contract to cancel, no early termination fee, and no vendor to notify. If your shelter is seasonal (like White Flag nights), the system sits idle during off-season at no cost beyond the hosting fee.

### What Happens If the Project Disappears?

The software is permanently available on GitHub under an irrevocable open-source license. If the project team stops working on it, your copy keeps running, but security updates stop unless someone with the right skills takes over.

### Who Pays for the $15-30/Month?

Some ways to cover it:
- The CoC includes it in their operating budget
- A participating city or county covers hosting as part of IT infrastructure
- A foundation grant covers the first year
- Multiple organizations split the cost evenly

### Questions to Ask Your Board

1. "Are we currently spending staff time making phone calls to find beds?" (If yes, FABT may reduce it)
2. "Who will set this up, install updates and check the backups?" (Name a person before you start)
3. "Can we try it without committing?" (Yes — set up a test environment for $0 using the free development tools)

---

*Finding A Bed Tonight — What Does "Free" Mean?*
*AI-generated document. Review by project team recommended before sharing externally.*
