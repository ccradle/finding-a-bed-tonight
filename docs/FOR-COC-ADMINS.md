# For CoC Administrators

> This page is written for Continuum of Care administrators and program managers. For technical details, see [FOR-DEVELOPERS.md](FOR-DEVELOPERS.md).
>
> **Note on personas:** Marcus Okafor is an AI-generated persona defined in [PERSONAS.md](../PERSONAS.md) to guide design decisions. He represents the type of CoC administrator this platform is built for, not a real individual.

---

## What Problem Does This Solve?

Right now, when an outreach worker needs to place a family in emergency shelter, they make serial phone calls. They call shelters that may be closed, full, or unable to serve that family's needs. There is no shared, real-time system for bed availability in most US communities.

Finding A Bed Tonight gives your outreach workers a live view of every shelter bed in your CoC. Coordinators update their bed counts through a simple dashboard. Workers search, filter, and place a temporary hold on a bed in under a minute. You, as the CoC administrator, see the whole picture: which shelters are full, where demand exceeds supply, and what your community's unmet need looks like over time.

---

## What Can You Do Right Now?

The platform is functional today with these capabilities:

- **Manage shelters and users** -- create shelter profiles, assign coordinators, manage accounts
- **Real-time bed availability** -- coordinators update counts; workers search and filter by population type, constraints (pets, wheelchair, sobriety), and location
- **Bed holds** -- outreach workers hold a bed while transporting a client (default 90 minutes, configurable per tenant; hospital discharge planners can use 2-3 hour holds)
- **Bed Maintenance** -- see every live hold in your CoC and release one that is blocking a bed (see [Bed Maintenance](#bed-maintenance) below)
- **Surge events** -- activate White Flag or emergency overflow with one action
- **DV opaque referrals** -- privacy-preserving referral flow for domestic violence shelters (zero client PII, address hidden by role)
- **HMIS bridge** -- prepares and queues bed inventory for HMIS vendors (Clarity, ClientTrack) with DV aggregation; not yet tested with a real vendor
- **CoC analytics** -- utilization trends, demand signals, batch job management
- **HIC/PIT export** -- available through the analytics dashboard, designed to align with HUD export format
- **Multi-language** -- English and Spanish interface
- **Observability** -- Grafana dashboards, structured logging, health monitoring

---

## Bed Maintenance

**Who:** CoC administrators only. Coordinators and outreach workers do not see this page.

**Where:** the **Bed Maintenance** item in the main navigation.

A bed hold keeps a bed out of the search results while an outreach worker brings someone in. Most holds end on their own: the worker confirms arrival, cancels, or the hold expires. Occasionally a hold outlives its purpose, for example a worker goes off shift with a hold still open and a bed is needed tonight. Bed Maintenance is where you see those holds and end them.

### What the page shows

- **Live holds** -- one row per active hold: shelter, population, who placed it, when it was placed, when it expires, and how it was placed (app, navigator, or manual).
- **Shelter snapshots** -- one row per shelter and population with a count on hold: the number the search results use, next to the number of live holds backing it.

Each row carries a state badge:

| Badge | Meaning | What to do |
|---|---|---|
| **Active** | A live hold inside its window. | Nothing, unless it is blocking a bed you need. |
| **Overdue** | Past its expiry; the system clears these every 30 seconds. | Nothing. It will disappear on its own. |
| **Consistent** | Beds on hold equals the live hold count. | Nothing. |
| **Unbacked** | The snapshot and the live count disagree; reconciliation corrects this within 5 minutes. | Nothing. Refresh in a few minutes. |

Overdue and Unbacked are diagnostic only. There is no button for them because the system repairs them itself.

### Releasing a hold

**Release** ends one hold. **Release all** ends every live hold for that shelter and population. Both ask for a reason (up to 500 characters) before anything happens. The reason is shared with the person who placed the hold, so keep it operational and do not include anything about the client.

When you release a hold:

- The hold is cancelled and the bed returns to the search results right away.
- The person who placed it gets a notification with your reason, and their **My Requests** page shows "Released by your CoC admin" with the reason, so they know they did not cancel it themselves.
- For **Release all**, the shelter's coordinators also receive one summary.
- An audit record is written with who released it, why, and the state of the hold at the time.

Holds placed for domestic violence shelters appear only to administrators who have DV access. Without it, those holds are not listed and cannot be released from this page.

In the public demo, releasing holds is turned off so one visitor cannot remove another visitor's holds.

---

## Old or Unknown Counts

Each count carries the time a person last reported it. A count that is 8 hours old or more, or whose report time is not recorded, is treated as old.

**What outreach workers see.** Beside an old count, on the search page and in chat: "This count is 20 hours old. Check with the shelter before sending anyone." When every result is old the sentence is shown once above the list. It also appears before a hold is confirmed. Holds are not blocked.

**Finding the shelters that need a nudge.** On the **Shelters** tab, **Old or unknown counts (N)** lists your active shelters with an old count: those with no report time first, then the oldest. N is the number of such shelters among the ones you can see.

**What coordinators can do.** Save a count, or press **Counts are still right** on their shelter card when nothing changed. Either one resets the age. A hold being placed, released or expiring does not.

**Rules are worded as stored.** Search results, shelter details and chat say "ID required" when the box is ticked and "No ID requirement listed" when it is not. An unticked box is not shown as "no". Curfew and longest stay now appear on search results. Ask coordinators to check both, and to tick every rule that applies.

**DV shelters.** Curfew, longest stay, intake hours and required papers are not included in search results for a DV shelter, for any user. Chat gives no rule for a DV shelter and points to the screening request. A shelter name that is not in the user's latest results gets one fixed reply, whether or not a shelter of that name exists.

---

## Chat Commands and Chat Coverage

Every signed-in user has a chat panel (the speech-bubble button in the header) that performs the common actions through plain English or Spanish sentences or, more often, through buttons. There is no AI service behind it: it recognises a fixed catalogue of commands, nothing typed leaves the device, and the only thing it ever sends to the server is the action the user confirms. Coordinators record arrivals and set counts; outreach workers find and hold beds; you can ask "what was the unmet demand last week" and get the number of searches that found no open bed, with a link into Analytics. That figure counts searches, not people. You can also place, see and release your own holds. For holds placed by other people, the **Bed Maintenance** button (or "show all holds") opens the page above; chat does not release them itself.

**Knowing when the chat is not understanding people.** Each turn reports two words to the server, the matched command and whether it matched, missed, or missed twice in a row. No text. The **Chat coverage** card at the bottom of the Analytics tab shows turns, misses, the miss ratio and matched turns by command, platform-wide since the last restart. When misses exceed 30 percent of at least 50 turns over a day, the platform operator receives a `FabtChatMissRateHigh` warning. The fix for a high miss rate is to widen the catalogue with the wording people actually use, never to raise the threshold; the operator runbook `docs/operations/runbooks/chat-coverage.md` describes the triage.

**Reading "Partly understood".** Plain questions ("are there beds for a family tonight?") search without an AI service: fixed word tables pick out who the bed is for, the county and the needs. When a search ran but some of the words could not be used, the turn is counted as **Partly understood**, not as a miss, and the person sees those words named in the reply. A falling miss ratio together with a rising Partly understood count means the chat is searching more often while leaving words out, which is a vocabulary gap of a different kind: ask staff which words were named back to them. Still no text is recorded, only the command and one of four outcomes (matched, partly understood, missed, missed twice).

**Oversight questions in chat.** "Which shelters have not updated" lists shelters with old or unknown counts, oldest first. "How full are we" gives the open, occupied and total beds across the CoC from the last reported counts. A request such as "add a user" or "edit a shelter" gets a link to the right page.

**"Accepting new guests" now takes effect.** A coordinator or CoC admin can switch a group off on the shelter card, or type "we are closed tonight" in chat for the whole shelter. While it is off, search shows the group as not accepting new guests, and new holds and screening requests for it are refused. Holds already placed stay. Bed counts are not changed, and the switch does not count as a count report. Nothing switches it back on automatically; a banner on the shelter card and a badge in the shelter list show while any group is off.

**Confirming an arrival.** The worker who placed a hold can confirm the arrival. A coordinator assigned to that shelter can now confirm it too ("the person with the hold arrived" in chat). A CoC admin cannot confirm another user's hold; to end a stuck hold, use Bed Maintenance. Each such confirmation writes an audit row, `BED_HOLD_CONFIRMED_BY_STAFF`, naming who confirmed. Chat shows the hold's group and expiry time, not the client's name.

**Bed counts and surge by chat (v0.68.0).** CoC admins can now report and change counts in chat as coordinators do (occupied, total, and temporary beds during a surge), at any shelter in the CoC. You can also start and end a surge:

- "Start a surge", "activate white flag", "activar emergencia". The chat asks for the reason (extreme cold, extreme heat, severe storm, or your own words) and when it should end (no end time, 12 hours, 24 hours, 8 AM tomorrow, or a time you type such as "until 6am tomorrow").
- The card states the effect before anything is sent: the surge covers the whole CoC and coordinators are notified. Nothing starts until you press Confirm.
- "End the surge" shows the active surge's reason and asks you to confirm.
- Only one surge runs at a time. If one is active, the chat says so and offers to end it.
- A surge limited to one area is still set up in the form; the chat opens it for you.
- Your typed reason is sent to the server as the surge reason and is shown to coordinators. It is not included in chat metrics.
- On the public demo site, surge changes are disabled and the chat shows that message.

**Safety shelters.** The chat applies the same DV rules as the rest of the application. Flagged shelters are never described in chat replies, addresses are never requested or shown, and the microphone is disabled while any safety-shelter content is on screen.

## HUD Reporting

The analytics module includes HIC/PIT data export aligned with the HUD Inventory.csv schema (FY2024+).

**HIC export columns:** InventoryID, ProjectID, CoCCode, HouseholdType, Availability, UnitInventory, BedInventory, veteran bed breakdown (CHVet/YouthVet/Vet/CHYouth/Youth/CH/Other), ESBedType, InventoryStartDate, InventoryEndDate. All coded fields use HUD integer values (e.g., HouseholdType: 1=without children, 3=adult+child, 4=children only).

**PIT export:** Working document for CoC administrators showing sheltered counts by household type. Note: PIT data is submitted via direct entry in HDX 2.0, not CSV upload. This CSV supports your preparation workflow.

**DV shelters:** Combined into a single row in both exports, never listed one by one. The row is left out altogether unless at least 3 DV shelters have beds in it and the combined total is at least 5 beds; the PIT row, which is a count of people, is also left out when it would show 1 to 4 people (small-count protection). A DV shelter that is on file but reports no beds does not count toward the 3. DV shelters report HMISParticipation=2 (Comparable Database).

**DV shelters on the Analytics tab:** The utilization chart and its figures never list a DV shelter, for any admin. The capacity table includes DV beds in a day's totals only for an admin with DV access, and only on a day when the combined DV figure could be published under the same rule (at least 3 DV shelters with beds, at least 5 beds, and no count of people between 1 and 4). On other days the totals are for the other shelters alone, so a total never gives away a DV figure that is being held back.

**Important clarification:** The export is designed to support HUD reporting requirements. It has not been certified by HUD. You should review exported data against your existing submission process before relying on it as your sole source.

The [CoC Analytics SPM Mapping](coc-analytics-spm-mapping.md) document details how platform metrics align with HUD System Performance Measures.

---

## How to Onboard a New Shelter

A typical onboarding takes about 7 days:

**Day 1-2: Setup**
1. Create the shelter profile in the admin panel — either one at a time, or bulk-import from a 211 CSV file (Admin → Imports → 2-1-1 Import). If DV shelter operations are on for your CoC, importing needs an admin with DV access
2. Review imported data and edit any details that need correction (phone numbers, addresses) via the Edit link on the Shelters tab
3. If the shelter serves DV survivors, enable the DV Shelter toggle on the edit form — this activates address redaction and audit logging
4. Create a coordinator user account for the shelter's point person
5. Assign the coordinator to the shelter

**Day 3-4: Verification**
4. The coordinator logs in and verifies the shelter information is correct
5. They make their first bed count update to confirm the flow works
6. You review the data on your admin dashboard to confirm it appears correctly

**Day 5-7: Go Live**
7. The shelter begins regular updates (2-4 times per day recommended)
8. Outreach workers can now see the shelter's availability in search results

No developer is needed for any of these steps. The entire process is done through the admin interface.

For shelters that want to participate at a limited level (bed counts only, no reservations), see the [Partial Participation Guide](partial-participation-guide.md).

---

## DV Shelter Protection

This is the most important section for your DV shelter directors. Here is what they need to know, in plain language:

### What the system stores about a DV shelter

- The shelter exists (name, general service area, population types)
- Current bed availability (number only)
- **No client names. No client information of any kind. Zero PII.** *(DV referral path; the v0.55+ non-DV navigator-hold path may optionally collect client name, DOB, and notes — encrypted at rest, erased no later than 25 hours after the hold ends. The structural separation is enforced by the V91 `shelter_dv_implies_dv_type` CHECK constraint.)*
- **The shelter's address, if someone enters one.** By default it is hidden from outreach workers; CoC administrators and the shelter's assigned coordinators can see it. Your community's address setting can change who sees it. If a location must stay confidential, ask the shelter what, if anything, to enter.

### How referrals work

DV shelters are invisible in public search results. An outreach worker cannot see them, find them, or contact them through the platform unless they use the opaque referral flow:

1. The outreach worker requests a referral (no client name entered)
2. The DV shelter coordinator receives the request and screens it
3. If accepted, the coordinator calls the outreach worker directly (warm handoff)
4. The shelter address is shared verbally

### What happens to referral data

Referral tokens are hard-deleted within 24 hours.

### Offline behavior for referrals

DV referral requests require a connection. They are intentionally **not** queued offline because referral data (callback numbers, household details) should never be stored on a worker's device. If an outreach worker loses signal, the app shows the shelter's phone number so they can call and request a referral directly. This is a safety decision, not a limitation.

Bed holds and availability updates DO work offline — they queue locally and send when the worker reconnects.

### Legal framing

The DV protection architecture is designed to support VAWA and FVPSA requirements. It has not been independently certified as compliant. *(v0.55+ note: the non-DV navigator-hold path optionally collects client name, DOB, and notes for third-party hold workflows like reentry housing navigators; these are encrypted at rest, erased no later than 25 hours after the hold ends, and structurally separated from the DV path by the V91 `shelter_dv_implies_dv_type` CHECK constraint.)*

For the full technical and legal basis, see [DV-OPAQUE-REFERRAL.md](DV-OPAQUE-REFERRAL.md).

---

## HMIS Connectivity

The HMIS bridge module prepares bed inventory and queues it for your HMIS vendor (Clarity or ClientTrack). It has not been tested with a real vendor yet, and delivery to WellSky is not implemented. Key points:

- **DV shelter data is aggregated before transmission** -- individual DV shelter counts are combined into a single aggregate so no individual shelter is identifiable. The aggregate is not sent at all unless at least 3 DV shelters have beds in it, it totals at least 5 beds, and its occupied count is 0 or at least 5
- **Outbox pattern** -- data is queued reliably and retried on failure
- **Audit trail** -- every push is logged for your records
- **You control when data is pushed** -- manual trigger or scheduled

---

## What Does It Cost to Deploy?

Finding A Bed Tonight is free, open-source software (Apache 2.0 license). You pay only for the server it runs on.

It runs on one server, together with its database. We estimate $15-30 a month for a small server; your hosting provider sets the price, and a larger CoC may need a larger server.

Setups that spread the work over several servers are planned and not built yet. If your CoC is large, ask us before you plan a budget.

For a plain-language explanation of what "free and open-source" means in practice, see [What Does Free Mean?](what-does-free-mean.md).

---

## Support Model

This is a community-supported open-source project. Support is best-effort through GitHub Issues and documentation. There is no 24/7 support hotline.

For communities that need formal support, the platform is designed so that any qualified IT professional or integrator can maintain a deployment. See the [Support Model](support-model.md) for details.

---

## Your Checklist Before Bringing This to Partner Agencies

- [ ] Review the admin panel: can you add a shelter, create a user, assign a coordinator?
- [ ] Walk a coordinator through the 3-tap bed update flow
- [ ] Review the DV protection summary so you can explain it to DV shelter directors
- [ ] Check the HIC/PIT export against your current reporting workflow
- [ ] Understand the hosting cost for your tier
- [ ] Review the [Support Model](support-model.md) so you can answer "who do we call?"

---

*Finding A Bed Tonight -- For CoC Administrators*
