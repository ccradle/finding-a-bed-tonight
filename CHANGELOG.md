# Changelog

All notable changes to this project are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

---

## [Unreleased]

## [v0.79.0] — 2027-01-01 — The search results on a map the site serves itself; a DV shelter is never drawn

### Added
- **The search results can be shown on a map the site serves itself (location-and-map L7).** A "Map" button above the results loads the map as its own chunk (about 81 KB gzipped), drawn from one PMTiles file on the site's own address: no request goes to another host and the content-security policy is unchanged. Each marker carries the shelter's open-bed count as text, has the shelter's name as its label, and opens the same card as the list by click, Enter or Space. A DV shelter is never drawn and nothing marks its absence. Offline the button is disabled and says why; a deployment with no map data has no button. `docs/map-tiles.md` says how to supply the file. New dependency: `protomaps-leaflet` 5.1.0 (BSD-3-Clause). Map data © OpenStreetMap contributors. The Spanish text is unreviewed (#396).

### Changed
- **"What's new" in the app is brought up to date.** Added: the map, searching from a place and My Requests for outreach workers, and the address lookup for CoC admins. Retired: the Bed Maintenance and first chat entries, which newer ones cover. When the strip appears by itself it shows the newest three; the "What's new" link lists them all. The new Spanish text is unreviewed (#396).

### Removed
- **`react-leaflet` is no longer a dependency (#445).** It was imported nowhere, so nothing of it was in the built app, and it is under the Hippocratic License 2.1, which is not an OSI-approved licence. The planned map uses plain Leaflet.

## [v0.78.0] — 2027-01-01 — The platform sign-in key can be rotated; a shelter's coordinates from its address, never a DV address

The key that signs platform-operator tokens can now be replaced with one authenticated call, routinely or at once after a suspected exposure (#215). A CoC admin can find a shelter's coordinates from its street address; a DV shelter's address is never sent to the outside address service. Migration V106. Deploying restarts the backend, so everyone signs in again once.

### Added
- **A shelter's coordinates can be found from its address (location-and-map L8).** In a shelter's form a CoC admin can press "Find coordinates from the address". The server asks the US Census Bureau's address service and shows the match; nothing changes until the admin accepts it. The Shelters tab says how many active shelters have no coordinates. **A DV shelter's address is never sent:** the button is absent for one, the server refuses when the form or the record says DV shelter, and an address that belongs to any DV shelter in the CoC is answered as "no match" without being sent, whoever asks. A slow or failing service is reported as unavailable and leaves hand typing. New endpoints `POST /api/v1/shelters/geocode` and `GET /api/v1/shelters/missing-coordinates`, CoC admin only. The lookup can be switched off with `fabt.geocoder.census.enabled=false`.
- **The key that signs platform-operator tokens can be rotated (#215).** A platform operator calls `POST /api/v1/platform/key-material/rotate` (MFA-verified token and a justification). A routine rotation signs nobody out: tokens signed by the old key keep working for at most 15 minutes, their full lifetime. An immediate rotation, for a suspected exposure, refuses every earlier token at once and erases the retired keys. Each rotation is audited twice, the request and the outcome, with no key material. Migration V106 adds two columns and one database function; the application's database role still cannot write the table directly. The deploy rehearsal rotates for real (Step 8.11b). Runbook: `docs/operations/runbooks/rotate-platform-jwt-key.md`.

### Tests
- **Three browser tests that needed a retry in CI no longer race (#370).** Accessibility scans now go through one helper that runs the scan inside the page under test instead of opening a second page, after which the page sometimes stopped drawing and the next click waited until the test timed out. The My Requests test no longer closes a panel that had opened by itself, and the overflow-beds test no longer reads a card while the results refresh. The typecheck fails if a test builds its own scanner.

## [v0.77.0] — 2026-12-31 — DV figures and DV shelters stay protected in reports, analytics and import; chat fixes

Three changes tighten how DV shelters are protected. A combined DV figure is now held back everywhere when it is too small to protect anyone. Analytics never lists a DV shelter and never lets a total give away a figure that is being held back. Importing shelters needs DV access wherever DV shelter operations are on. The chat gets four fixes, among them a microphone button that can now work.

**What changes for people using it:** an admin with DV access may see smaller capacity totals in analytics on days when the DV figure is held back. An admin without DV access can no longer import shelters in a CoC with DV shelter operations on, and is told why. Deploying restarts the application, so everyone signs in again once.

**Not yet reviewed:** the new Spanish message on the import pages has not been read by a native Spanish speaker (#396).

### Fixed

- **Chat offered a coordinator every shelter.** A coordinator updating counts in chat was shown every shelter of the CoC, and the server then refused the save for any shelter they are not assigned to. The chat now asks for the same list as the dashboard: the assigned shelters for a coordinator, all of them for an administrator (#357).

- **Combined DV figures could still be too small to protect anyone (#259).** DV shelters are reported as one combined figure in the HMIS push and its preview, the HIC and PIT exports and the analytics DV summary, and that figure was held back only when a CoC had fewer than three shelters flagged DV. Three gaps are closed, with one rule (`DvAggregatePolicy`) now deciding all four outputs:
  - a shelter flagged DV that reports no beds no longer counts toward the three, so one shelter's own figures can no longer go out as a "combined" figure;
  - the five-bed minimum, which only the analytics summary applied, now applies to the HMIS push and the HIC and PIT exports as well;
  - a count of people between 1 and 4 is never published. The HMIS record, the PIT row and the analytics summary are left out whole in that case, since a bed total beside a missing count would give the count away. Zero is allowed.

  A CoC with three or more DV shelters reporting beds and five or more people in them sees no change. The minimums are fixed at 3 shelters and 5 beds or people; a per-CoC setting is not part of this change.

- **Chat could show a shelter or county under the wrong name (#325).** A shelter named after a group the application knows, such as `VETERAN`, was shown in chat replies as "Veterans", and one named like one of the application's own message keys was shown as that message. Names are now always shown exactly as they were entered. Nothing was sent or run; only the name shown was wrong.

- **The chat's microphone button could never work (#342).** The site told browsers that no page may use the microphone, so pressing the button in chat failed every time. The site's own pages may now ask for the microphone (`Permissions-Policy: microphone=(self)`); content from any other site still may not, and the camera stays off for everyone. The browser still asks the person for permission first. If the microphone is ever forbidden again, the button is hidden instead of failing. The tests did not catch this because they replaced the browser's speech feature with a stand-in; they now check the header as well.

- **A load test changed what a demo user sees (#409).** The notification load test signed in as the demo DV coordinator and marked that user's notifications read. On a database kept between runs, a browser test of the critical-notification banner then had nothing to show and failed. The load test now creates and uses its own coordinator. Tests only; nothing changes for people using the application.

- **Stopping the local development app left things running (#430).** `./dev-start.sh stop` left the Vite process on port 5173 on Windows, and with no backend running it ended with an error before taking the containers down. It now ends this checkout's Vite, takes the containers down either way, and says which of its ports are still in use instead of always reporting a clean stop. Developer laptops only.

- **The chat kept the last conversation until it was opened again (#370).** Closing the chat panel left the conversation in memory, and it was in the page for an instant the next time the panel opened, before the new conversation replaced it. The conversation is now cleared the moment the panel closes, and an answer that arrives after closing is not kept. A browser test watches every change to the page while the panel reopens.

- **Analytics could show DV shelters one by one, and totals could give away a held-back DV figure (#425).** For an admin with DV access, the utilization figures listed each DV shelter by day, and the capacity totals always contained the DV beds, even when the combined DV figure was being held back as too small. Now no DV shelter is ever listed in utilization, for any admin, and DV beds are part of a day's capacity total only when that day's combined DV figure may be published. An admin with DV access sees smaller capacity totals on days when the DV figure is held back; each day says whether DV is included. Nothing changes for an admin without DV access.

- **Importing shelters needs DV access where DV shelter operations are on (#344).** An import, and its preview, compares the file with every shelter in the CoC. In a CoC with DV shelter operations switched on, importing and previewing are now for CoC admins who have DV access. An admin without it sees a message saying so and who to ask. Nothing changes for an admin with DV access, or in a CoC where DV shelter operations are off.

## [v0.76.0] — 2026-12-29 — My Requests: bed holds and screening requests on one page

An outreach worker's screening requests now have a place of their own. "My Holds" becomes "My Requests": one page with a worker's bed holds and, for people with DV access, their screening requests, with the intake phone as a call link once a shelter accepts. The search page shows the requests above the results and confirms when one is sent. No migration and no new setting. Everyone signs in again once.

**Not yet reviewed:** the new wording on the page, in English and Spanish, has not been read by a DV advocate or a native Spanish speaker (#396).

### Changed
- **"My Holds" is now "My Requests".** The page lists a worker's bed holds and, for people with DV access, their own screening requests: pending ones, then answered ones for as long as the server keeps them (about a day). An accepted request goes to the top with the intake phone as a link to call. The address of the page has not changed, so older notification links still work.
- A notification that a screening request was answered opens that request on My Requests. It used to open the bed search.
- People without DV access see no trace of screening requests on the page.
- The chat's list of your requests shows the status in your language and links to My Requests.
- Search page: "My DV Referrals" now sits above the results, next to the holds, and opens by itself when a screening request is sent or answered. Sending a request from the form now says so, with a reminder not to send anyone until it is accepted (#419).

### Fixed
- Demo site: opening a notification's link is counted again. The demo guard refused the count, so the click metric stayed at zero there (#418).
- The click count accepts only the four kinds of link the app sends. Before, any signed-in person could send any text as the kind, and each new text became a new metric series.
- The backend image can read its application file whatever file permissions the build machine uses. A build under a restrictive setting produced an image that could not start.

## [v0.75.0] — 2026-12-28 — Referrals follow shelter assignment; live updates in every window; chat searches from a place

DV referrals go to the coordinators assigned to the shelter, and only they and CoC admins can open and answer them. Live updates keep working when the same person has several windows open, and end when that person's access changes. Chat can search from a ZIP code, a town or the device's location, recognises more messages from people in danger, and always shows 911 and the hotline. No migration and no new setting. Everyone signs in again once.

**Before upgrading your own installation**, check that each DV shelter has at least one assigned coordinator with DV access. A DV shelter without one sends its referrals to the CoC admins.

**Not yet reviewed:** the chat's new danger wordings and Spanish text have not been read by a DV advocate or a native Spanish speaker (#396).

### Fixed
- Live updates keep working in every window. The same person can have the app open in several windows or on several devices (up to 10 streams; one more closes the oldest, which reconnects later). The page also reconnects when the server ends a stream normally; before, it showed "Reconnecting to live updates…" and never did (#404, #381).
- After someone accepts, declines or cancels, their notifications about that referral or hold are marked as handled however many notifications they have. Before, a person with 50 or more critical notifications kept seeing them as unread (#403). One request replaces up to six.
- Chat recognises more messages from people in danger, in English and Spanish, including ones that name no violence. A word list does not reach every way of saying this.

### Added
- Chat always shows a line with 911 and the National Domestic Violence Hotline.
- Chat searches from a place: "beds near 27601", "near Durham" or "near me" lists shelters nearest first, with the same distance rules as the search page. Nothing is hidden by distance, and DV shelters carry no distance.

### Security
- A person's live update streams end when their roles or DV access change, when their password or authenticator changes, and when they are deactivated. The page reconnects with the current sign-in.
- The tenant exit export writes named columns only. It leaves out sign-in secrets and their hashes, webhook secrets, stored HMIS vendor keys and values encrypted with a key the tenant does not hold. A test fails when a table gains a column that nobody has decided about. The tenant lifecycle feature stays off by default.

### Changed
- A new DV referral notifies the coordinators assigned to that shelter who have DV access, not every DV coordinator in the CoC (#375). When the shelter has none, the CoC admins are notified at once. Reminders follow the same rule.
- Referrals follow shelter assignment throughout: a coordinator works with the referrals of the shelters they are assigned to, and CoC admins with all of them. Handing a referral to a named person requires that person to be a CoC admin or assigned to the shelter.
- The chat bundle's size limit is 96 KB (was 80 KB).

## [v0.74.0] — 2026-12-27 — Larger shelter imports; steadier bed search; honest HMIS history; tighter event delivery

Shelter import files up to 10 MB are accepted. The bed search page no longer repeats its search for every bed update, and a held shelter keeps its name. The HMIS export history says what happened. Live updates and webhooks go only to the CoC and people they are meant for. No database or setting changes. One forced sign-in.

**If you run your own web server in front of the app**, allow request bodies of 11 MB for `/api/v1/import/`; nginx's default is 1 MB.

### Fixed
- Shelter import files between 1 MB and 10 MB were refused by the web server although the app accepts them (#355). Only the import addresses take the larger size. A file over 10 MB is refused on the page, with the reason.
- The CSV template and example are part of the application, so the import page's links work on every installation (#111).
- My Reservations shows a held shelter's name when the current search does not include that shelter (#377). It showed a code.
- A burst of bed updates causes one search on each open search page, after a short wait that differs from page to page, instead of one search per update (#380). The list stays on screen while it refreshes. Filtering and holding a bed are still immediate.
- An HMIS push to WellSky is recorded as failed, with the reason (#350). Delivery to WellSky is not implemented, and the history said it had succeeded. The documents no longer list it as working, and say that no push to a real vendor has been tested.
- The HMIS export page's Push Now button works (#383). It asks for confirmation, says what happened, and is off when no vendor is set up. It failed without a message.
- A bed search no longer waits for the database's disk to save its statistics row (#144). A disk pause made the search pause too. If the database crashes, the last moment of search statistics can be lost.
- A bed search reads all shelters' rules in one query instead of one query per shelter (#391).
- The five-minute check of bed hold counts reads each shelter's latest count instead of the whole bed history, which only grows.

### Security
- Each live update and webhook is sent only to the CoC and the people it is meant for, also when a page reconnects. Events about a shelter say whether it is a DV shelter (`dv_shelter`), and webhooks carry only events where it is not.
- Webhook subscriptions can be created, listed and changed by CoC admins only. A subscription past its expiry date receives nothing.

### Operations
- The server is checked every hour for leftover copies of secrets and old database dumps, with three alerts and a runbook (#214).
- The application is built with Node 24. Node 20 no longer receives security fixes.
- GitHub build steps are pinned to exact versions and updated monthly.
- `scripts/ops/postgres-query-visibility.sql` lets an administrator see which queries are slow, without logging the values people type. `scripts/ops/postgres-slowest-queries.sql` prints them.

## [v0.73.2] — 2026-12-26 — Service ports on the server itself only

The database, dashboard and tracing ports listen on 127.0.0.1 instead of every network address. No feature, database schema or setting changes. The database container restarts, and everyone signs in again once.

### Security
- `docker-compose.yml` publishes every port on 127.0.0.1. Docker does not follow the host's ufw rules, and Compose adds port lists together, so an override file with `ports: []` does not close a port. If your deployment reached one of these ports from another machine, use an SSH tunnel. CI and the deploy rehearsal check it.
- The API documentation page's scripts are not packaged in the shipped JAR. The page still works in development, with springdoc 3.0.3 and swagger-ui 5.36.0.

### Documentation
- Government adoption guide: who owns the data when self-hosted or hosted, what the city operates and decides. New one-page security summary. The support model says plainly that nobody is on call (#258).
- "What does free mean" no longer quotes prices without a source, and says what running the software takes.

## [v0.73.1] — 2026-12-26 — Backend library security update

The backend libraries move to their current patch versions, and CI now checks the libraries we ship. No feature, database or setting changes. One forced sign-in.

### Security
- Spring Boot 4.0.5 to 4.0.11, with the Spring, Tomcat, Jackson, Micrometer, Logback and PostgreSQL driver versions it manages. Published advisories in the shipped backend libraries go from 107 to 3, none high or critical.
- CI looks up the shipped backend and frontend libraries in a public advisory database and fails on a high or critical one. The earlier backend scan was switched off in CI while the documents said it was running.

## [v0.73.0] — 2026-12-26 — Coordinators see their own shelters; batch history kept; header fits on tablets

A coordinator's dashboard lists only assigned shelters. Batch job history is stored and survives a restart. The header fits at tablet widths, and the Grafana dashboards show what the app records. Migration V105 adds three indexes. One forced re-login.

### Security
- Updated `es-toolkit` (used by the analytics charts) and `minimatch`; the shipped frontend packages have no open audit alerts.

### Fixed
- The node-exporter container starts again after a host reboot. Without it the backup alerts had no data.
- Platform operator dashboard: View on "List tenants" scrolls to the list and moves focus to it, and the button reads Hide while it is open (#236).
- The user drawer no longer says "no shelters assigned" before the list has loaded, or when loading it failed.
- Text boxes across the app use the app's background in dark mode instead of the browser's grey.
- On tablets and small laptop windows (768 to 1279 px) the page no longer scrolls sideways with Sign out off the screen. The language, password, security and sign-out controls are in the header's menu at those widths, as on phones.
- The Grafana dashboards query only metrics the app records (#356). Eight of nine on the CoC analytics dashboard did not exist, so its panels were empty. Bed capacity, occupied and open beds at non-DV shelters are now recorded; the HMIS circuit breaker panel is removed because there is no such breaker. A test checks every dashboard.
- A coordinator's dashboard lists only the shelters assigned to them (#357). It listed every shelter in the CoC as assigned and then refused the update.
- Changing a user's status without giving one returns 400 instead of 500, the two-step sign-in box fits its card, and the shelter search box has the app's background in dark mode (#358).
- Removed statements about DV referrals that the product does not support: that no audit record of a referral remains, that a shelter address is never stored or displayed, and that nothing could be subpoenaed. Referrals are deleted within 24 hours; audit records of each request and decision, without client details, remain.
- The documents no longer offer the Standard (Redis) and Full (Redis, Kafka) deployments, which are placeholders (#41). One setup is supported: the application and PostgreSQL on one server.
- Batch job history is stored again and survives a restart (#299). Since the Spring Boot 4 migration, runs were kept in memory only. Runs older than 30 days are deleted nightly, except each job's latest. Migration V105 adds three indexes.

## [v0.72.0] — 2026-12-24 — Search by distance; DV address policy on every shelter response

Search from a place or the device's location, with distance on each card. A DV shelter's address and coordinates now follow the tenant's address policy on every response, not only on reads. No migration. One forced re-login.

### Added
- Bed search applies a starting point (#319). `location.latitude` and `location.longitude` give each located shelter a `distanceMiles` and put the located shelters nearest first among those with an open bed (and again among those with none); `location.radiusMiles` leaves out located shelters beyond it. A shelter with no coordinates has no distance, is not left out, and keeps the place it has in a search with no location. Half a starting point, coordinates off the globe, or a radius not above 0 and at most 500 return 400. No screen sends a starting point yet.

- **Search near a place.** The search page has a "Near" field: a ZIP code, city or county orders the list nearest first and shows each shelter's distance, with an optional radius of 5, 10, 25 or 50 miles. A shelter with no distance says so and is never left out. The place table is bundled with the application (US Census Bureau Gazetteer, 2026, North Carolina); `POST /api/v1/queries/places` looks it up and no outside service is called. `fabt.places.states` names the states; `scripts/build-places-data.py` rebuilds a table each year.

- **"Use my location" on the search page.** The device is asked only when the button is pressed. The position is rounded to three decimal places (about 110 m) before it is sent, held in memory only, and a refusal leaves the place field to type in.

### Changed
- The `Permissions-Policy` header is now `geolocation=(self), microphone=(), camera=()`: the site's own pages may ask for the device's location; embedded third-party content may not.
- Shelter responses carry `locationWithheld`. The shelter form hides the address and coordinate fields when it is true.

### Fixed
- **Nightly backup manifest.** The row counts in a backup's manifest were taken after the dump, in separate statements, so a row written in between made the manifest disagree with a sound dump and the restore drill report a table as different. The dump and the counts now share one database snapshot. The dump itself was never affected.
- Deploy rehearsal: the check of what a rate-limited response looks like sends its requests at once, so it no longer depends on how fast the machine starts programs.

### Security
- What a person types in "Near" is sent in a request body and is not logged. The chosen place is held in memory only: not in browser storage or the address bar.
- A DV shelter cannot be located through distance: no distance is computed for one, a radius never includes or excludes it, and it keeps the place it has in a search with no location, which does not depend on where it is.
- The starting point is used for the one request and is not written to the search log, metrics or logs. The debug line for an unreadable request body no longer quotes the value that could not be read.
- **A DV shelter's address and coordinates follow the tenant's DV address policy on every response.** Saving, deactivating, reactivating or creating a DV shelter returned them to the caller whatever the policy said; only reads applied it. Those responses now apply it too.
- A caller the policy does not allow to see a DV shelter's location cannot change it, and cannot remove the shelter's DV status (403). Their save no longer needs, sends or blanks the address.
- A CSV re-import never changes a DV shelter's address or coordinates; the import result says so. Change them in the shelter form, where the change is audited.
- A change to a DV shelter's coordinates alone now writes the address-change audit entry.

## [v0.71.2] — 2026-12-24 — Chat: "open" an own shelter by name

### Fixed
- "Open Oak Commons for the night" got "I did not catch that" while "Reopen Oak Commons" worked. "Open" with one of the user's own shelters named now starts the same card; a shelter that is already accepting gets a sentence and no card. Found on the live site after v0.71.1.

No server change beyond the version number. No migration and no new setting.

## [v0.71.1] — 2026-12-24 — Chat: a rule asked by position, and closing an own shelter by name

### Added
- **"Close Oak Commons for the night", "reopen Oak Commons".** A coordinator or CoC admin can name one of their own shelters with "close" or "reopen" in chat (English and Spanish). Chat reads the counts and shows the same card as "we are closed tonight"; nothing is sent before Confirm. It is the switch for new guests, not a way to remove a shelter, and the card says so.

### Fixed
- "The first one max stay" got "I did not catch that": the words that say which shelter counted against the limit for a question with no question word. Found on the live site after v0.71.0.

No server change beyond the version number. No migration and no new setting.

## [v0.71.0] — 2026-12-23 — Chat understands everyday wording

### Changed
- **Chat reads a request by its ideas when no pattern knows the wording.** A hold and somebody being here is an arrival; counts and "same as before" is "counts are still right"; a shelter on the list and a word about one of its rules is a rules question ("do they card people at the first one", "Oak Commons max stay"). English and Spanish. The danger, location and topic checks still come first, the strict patterns still win, and anything that changes data still goes through a card and Confirm.
- On two sets of 148 messages written blind and scored once, chat handled 66% and 68%; v0.70.0 handled 35% and 28% of the same messages.
- The chat chunk budget is 80 KB gzipped (was 70 KB); the chunk is 78,054 bytes and still loads only when chat is opened.
- "Sober living" is read as a kind of shelter in a search.

### Fixed
- A polite word after a position ("numero del segundo porfa") is no longer taken for a shelter's name.
- A CoC admin asking about holds that never cleared is no longer sent to the outreach past-holds page.

No server change beyond the version number. No migration and no new setting.

## [v0.70.0] — 2026-12-23 — Chat everyday tasks, "accepting new guests" takes effect, door requirements on cards, tenant checks

### Added
- **"Accepting new guests" takes effect.** A group that is not accepting shows no open or temporary bed in search and is labelled "Not accepting new guests"; new holds and DV screening requests for it are refused (409, `context.errorCode` `shelter.notAcceptingNewGuests`). Holds already placed stay. Coordinator dashboard: a switch per group, a banner while any group is off, a badge in the shelter list. Chat: "we are closed tonight" and "we are accepting guests again", after a card, for the whole shelter. A write that changes only this value is not a count report.
- **Search results say why they matched and what could stop someone at the door.** Search and chat cards show the searched-for rule that matched, and always show ID, referral and sobriety requirements. Chat cards have a Details button (other rules, intake hours, papers, a number to tap); a rule that is not listed is shown as "not listed". Curfews read "9:00 PM". None of this is shown for a DV shelter in chat.
- **Chat, everyday tasks.** Phone number of a listed shelter; search by kind of shelter; one's own referral status and past holds; confirm one's own hold ("the client arrived"); a note when placing a hold; current counts; "counts are still right"; waiting screening requests (number only); shelters that have not updated; how full the CoC is; links to admin pages. When a word cannot be used in a search, the reply says the list is not limited by it. A search for "accepts felonies" keeps the filter and adds "Policies on criminal records are self-reported. Call before sending anyone."
- **DV screening request in chat.** For a user with DV access, from a DV result with an open bed: "Open the form" or "Answer here". In chat: household size, urgency and a callback number, one at a time, with optional special needs, then a card; nothing is sent before Confirm. The answers are sent only to the referral endpoint, are removed from the conversation when the request is sent, refused or cancelled, and voice input is off throughout.
- **Shelter staff can confirm an arrival.** `PATCH /api/v1/reservations/{id}/confirm` now also accepts a coordinator assigned to the hold's shelter; each such confirmation writes a `BED_HOLD_CONFIRMED_BY_STAFF` audit row. In chat, "the person with the hold arrived" lists the active holds at the coordinator's shelter (group and expiry only, from the new `GET /api/v1/shelters/{id}/reservations/summary`, which reads no client detail) with a "Client arrived" button.
- What's-new entries for the above.

### Security
- The list of active holds at a shelter (`GET /api/v1/shelters/{id}/reservations`) and the admin release-all route now answer 404 for a shelter outside the caller's tenant. Before, the list answered for any shelter id the caller supplied.
- DV referrals: the pending list for a shelter (`GET /api/v1/dv-referrals/pending`), claim and release now answer 404 for a shelter or referral outside the caller's tenant, and the pending list answers 403 for a coordinator who is not assigned to the shelter.
- Assigning a coordinator to a shelter answers 404 when the user is not in the caller's tenant.
- Found by an independent review of this release and a follow-up sweep of every endpoint that takes an id. The site holds demonstration data only.

### Fixed
- The shelter list's open-bed total no longer counts beds of a group that is not accepting new guests.
- Search cards no longer run past the edge of a phone screen, which cut off the bed count and its age. The coordinator card's beds-available badge no longer runs past the edge on small phones.
- Coordinator dashboard badges such as "10 avail" follow the app's language.
- API docs: the confirm and cancel descriptions said a CoC admin could confirm or cancel any hold, which the server never allowed. They now say what it does: cancel is creator-only (admins release through Bed Maintenance), and confirm is as described above.
- Participation guide: the answer for a temporarily closed shelter described a setting that had no effect.

## [v0.69.0] — 2026-12-23 — Shelter facts in answers: old-count advice, rules questions in chat, "Counts are still right"

### Added
- Coordinator dashboard: "Counts are still right" confirms unchanged counts in one tap. It reads the counts again first and sends nothing if they changed; it is disabled while there are unsaved edits and is never queued offline.
- Bed search results carry `curfewTime`, `maxStayDays`, `intakeHours` and `documentationRequired` inside `constraints` when stored. They are never sent for a DV shelter.
- **Old-count advice.** A count that is 8 hours old or more, or of unknown age, carries a sentence in words on search results and chat cards ("This count is 20 hours old. Check with the shelter before sending anyone."), once above the list when every count is old, and before a hold is confirmed on the search page and in chat. Holds are not blocked.
- Search and chat cards show curfew and longest stay when stored. Not for a DV shelter.
- **Rules questions in chat.** "Do they accept pets?", "what's the curfew at the second one?", "¿piden identificación?": pets, wheelchair access, ID, sobriety, referral, curfew, longest stay, intake hours and papers for a shelter in the newest results, by position, by listed name, or for the only result. Answered from the loaded results with no request. A DV-flagged result gets one sentence for every rule; a name outside the results gets one fixed reply.
- **"Is tonight a White Flag night?" in chat**: whether a surge is on now, since when, and its planned end and reason. A failed read is "could not check", not "no".
- Admin Shelters tab: "Old or unknown counts (N)" filter, unknown first and then oldest.
- What's-new entries: "Counts are still right" for coordinators, rules questions in chat for outreach workers.

### Fixed
- Bed search: beds at DV shelters are shown consistently to users with DV access. For up to a minute at a time they could be shown as having none. A search at the instant a count changes no longer keeps the old count for a minute.
- Analytics: the capacity, utilization and demand figures each admin sees follow that admin's own DV access.
- Old-count advice on a DV shelter says not to send anyone until a screening request is accepted, not to check with the shelter.
- Chat: the screening button opens the request form for that shelter and group; a DV shelter with no open bed says so and offers no button. The form names the shelter and group. A shelter with no counts is shown as "No bed counts listed", not as full.
- Chat: closing and reopening it clears the earlier search results, and the microphone stays off while a DV answer is on screen.
- Chat: a question about service, guide or support animals is no longer answered with the pets rule. Shelter names with an ordinal ("Second Street") or that are part of another name are matched to the right shelter.
- Coordinator dashboard: saving a count no longer switches "accepting new guests" back on; the stored value is sent back unchanged.
- Chat search: "service dog", "service animal", "guide dog", "perro de servicio" and "perro guía" no longer apply the pets filter, which hid every shelter that takes no pets. The words are named as not used and the search runs without that filter.

### Changed
- CI type-checks the Playwright specs. 36 type errors had built up unseen; five were failure messages passed where they were dropped.
- Chat visual baselines use fixed search rows, and were regenerated (they predated the brand mark in the header).
- Ages over 48 hours are shown in days. The age tooltips now state the 2 and 8 hour limits the labels use (they said "last hour" and "1–8 hours").
- Rules on shelter details are worded as stored: "ID required" or "No ID requirement listed", and the same for pets, wheelchair access, sobriety and referral. The badges were hardcoded English and are now translated.
- Held beds on search results are shown to coordinators and administrators only, and never for a DV shelter. They were shown to every user.
- Bed search results: `constraints` is absent when a shelter has no stored rules. It used to be sent with every rule set to false, which read as "no ID needed".
- `PUT /api/v1/tenants/{id}/config` no longer changes configuration keys that have their own endpoint (`dv_address_visibility`, `dv_policy_enabled`, `contact.email`, `hold_duration_minutes`, `observability.temperature_threshold_f`). They keep their stored value whether or not the request includes them; a request that sends a different value gets 400 with `tenant.config.keyHasDedicatedEndpoint` and writes nothing. Other keys are replaced as before.
- The same endpoint now writes a `TENANT_CONFIG_UPDATED` audit row for every call, with the names of the keys added, removed and changed and no values.

## [v0.68.0] — 2026-12-22 — Total and temporary beds, and surge start and end, by chat

### Added
- **Total and temporary beds by chat** (#316): coordinators and CoC admins can change a group's total beds ("we now have 60 beds", "add 10 beds") and, during a surge, its temporary beds ("set overflow to 15"), in English and Spanish. Every change shows a card with the old and new number and needs Confirm. CoC admins also get the occupied-count report in chat.
- **Surge start and end by chat** (#316): a CoC admin can start a CoC-wide surge with a reason and an optional end time, and end the active one. The card states that coordinators are notified. The demo site's refusal is shown as the server words it.
- What's-new entries for both.

### Changed
- Chat metrics accept the intent names `surge_start` and `surge_end` (52 series). Backend restart: one sign-in for everyone.
- CI now runs the frontend unit suite; it had not been part of any CI job.

### Fixed
- A count change typed in chat before the user's shelter list had loaded was asked "Which shelter?" with nothing to pick; the question is asked again once the shelters arrive.
- On a short or narrow phone, a long list of chat suggestions pushed the text box and Send below the screen. The list now scrolls inside its own box (about a third of the screen) and the conversation keeps room. Found by this release's CI run, where the runner's fonts put each suggestion on its own row.
- Tests: the escalation policy editor tests run one at a time. They reset and write the same policy, and in parallel one test's reset removed what another had just saved.

## [v0.67.0] — 2026-12-21 — Brand refresh, app side; critical banner counts

Brand refresh on the app, plus two fixes found while doing it. Backend and frontend; no migration. One forced re-login at the backend restart.

### Added

- A product mark (a map pin with a moon inside) in the header and on the sign-in page. The name is unchanged.
- Real icons for the browser tab and the installable app, including a maskable icon and an Apple touch icon. The two icons the app manifest named did not exist before, and the tab icon was the build tool's default.
- "What's new" strip under the header: Bed Maintenance for CoC admins, and plain-word chat for outreach workers and coordinators. It never blocks the page, is dismissed with one button, and stays dismissed on that device. A "What's new" link in the footer and the phone menu shows it again.
- `brand-tokens.css`, generated from the app's colours and type, for the static site to read.
- Visual baselines for seven main screens in light and dark, at desktop and phone widths (run locally; see `docs/FOR-DEVELOPERS.md`).

### Changed

- Shadows and overlays read colour tokens. Dark mode now has its own, stronger values; before, it used the light-mode ones.
- The app runs edge to edge: the browser's default 8 pixel page margin, which framed every screen in white, is gone.
- The build fails on a raw colour value in a component or page.

### Fixed

- The red critical banner now counts every unread critical notification and keeps its "Review pending escalations" link. It used to work from the newest 20 notifications only, so a user with more than 20 newer critical alerts of another kind saw a count capped at 20 and no escalation link. `GET /api/v1/notifications/count` now also returns `critical`, `criticalEscalations` and `oldestEscalationReferralId` (#307).
- The header no longer scrolls off screen when a page loads. Since March 2026 the app moved keyboard focus to the main area on every page load and navigation, and the browser scrolled the page with it, hiding the menu, notifications, chat and sign-out until the user scrolled up. Focus still moves; the page stays where it is.

## [v0.66.0] — 2026-12-21 — Chat understands plain questions

Chat understands plain questions. Backend and frontend; no migration.

### Added

- **Plain questions search.** "What beds are available for men?", "are there beds for a family tonight?", "¿hay camas para mujeres?" now search, without an AI service. The reply says what was searched and names any words it could not use before the count. Questions that could mean two groups get a clarifying question.
- **Fixed replies for safety and location.** A message that describes danger gets the emergency number and the National Domestic Violence Hotline and sends no search. A question about where a shelter is gets a reply that chat does not give addresses, directions or distance.
- **Follow-ups and changes.** "What about number 2" re-shows that shelter. At a hold's confirmation card, "actually the second one" or "for a family instead" shows a new card; nothing is held until it is confirmed.
- **Coordinator reports in everyday words.** "We are full", "we have 3 open beds", "someone just left". The card shows occupied, held and open; held beds are never changed; counts are read again at Confirm.
- **Questions about holds** ("how long does a hold last", "extend my hold") get plain answers.
- Bed search accepts `alsoPopulationTypes`; chat telemetry has a `partial` outcome, shown as "Partly understood" on the Chat coverage card.

### Fixed

- Chat count updates always sent "accepting new guests" as yes. They now send back what was read.
- The conversation log could not be reached by keyboard when it held only text (WCAG 2.1.1).
- A count with no report time showed "Unknown · Unknown".
- The legal-language scan ignored its allowlist on a checkout with Windows line endings.

### Changed

- The chat's search example and input hint are a question. The chat chunk budget is 55 KB gzipped.

## [v0.65.0] — 2026-12-20 — Count ages you can trust; DV beds go through screening

Backend and frontend. Two migrations (V103, V104). Everyone signs in again after the deploy.

### Changed
- A bed count's age is now when a person last reported it. Placing, cancelling or expiring a hold, the reconciliation job, and saving shelter details no longer make an old count read as "just now". A shelter shows the age of its oldest group; if any group was never reported, the age shows as unknown. The fallback to the shelter's last edit is removed.
- `POST /api/v1/reservations` answers 409 for a DV shelter, for every role. Beds there go through a screening request. Staff holds (`manual-hold`) and existing holds are unchanged.
- The stale-shelter gauge (`fabt.shelter.stale.count`) counts active shelters across all communities. It used to show whichever community was checked last, and it counted deactivated shelters.

### Added
- Demo count refresh: tenants listed in `FABT_DEMO_COUNT_REFRESH_TENANT_IDS` re-report their unchanged counts on a schedule (`FABT_DEMO_COUNT_REFRESH_CRON`, `FABT_DEMO_COUNT_REFRESH_ZONE`). Off by default; for demo tenants only. One `DEMO_COUNTS_REFRESHED` audit row per tenant per run.
- `fabt.http.client_error.count` counter for requests rejected as client errors.

### Fixed
- An import or shelter save that says 0 beds occupied now sets 0. It was ignored.
- Requests with the wrong method, an unreadable body, or an id of the wrong type answer 405 or 400. They used to log an error and answer 500 (#268).
- Ten security alert rules that could never fire now do: counters created on their first event are caught on that event, and the two "job has not run" rules read a last-run time that survives restarts (#270, #271).
- An unknown count age no longer risks showing as `NaN` in the browser.

## [v0.64.5] — 2026-12-15 — Chat lists only active holds (#257)

Frontend only. No migration, no API change, no re-login.

### Fixed
- Chat: "My holds" lists only active holds. It also listed holds from the last day whose guest had already arrived, with a Release button that the server refused.

## [v0.64.4] — 2026-12-15 — Shelter form keeps curfew and longest stay

Frontend only. No migration, no API change, no re-login.

### Fixed
- Saving the shelter form no longer clears the curfew and longest stay. Both can now be entered on the form. Values cleared by earlier saves cannot be restored: check these two fields for each shelter.
- Bed Maintenance: the Overdue and Unbacked badges, and the page's warning message, can be read in dark mode.

## [v0.64.3] — 2026-12-15 — Chat: buttons that work and fewer dead ends (#257)

Frontend only. No migration, no API change, no re-login.

### Fixed
- Hold and Release buttons act on the shelter or hold on their own card. Before, Hold on an earlier list acted on the newest list.
- The Unmet demand button works. Its answer names the period in words and says that it counts searches, not people.
- A coordinator with several shelters sees the resulting number before Confirm. Chat loads the current counts first, and offers no Confirm if it cannot.
- Chat offers holds only for shelters in its search results. When a DV shelter is named, it goes straight to the screening request.
- Suggested phrases no longer name a county or shelter that a CoC may not have.

### Added
- CoC admins can place, see and release their own holds in chat, and open Bed Maintenance with a button or "show all holds".
- Cards show how long ago a count was updated, as the search page does.
- "Show all" when a search finds more than eight shelters.
- After a search with no matches, buttons to search again without one of the filters.
- Short replies to greetings and thanks, which no longer count as misses.

### Changed
- After two messages chat does not understand, it stays open and offers the form. Before, it closed and opened the form.

## [v0.64.2] — 2026-12-15 — Privacy on shared devices and in chat (#257)

Frontend only. No migration, no API change, no re-login.

### Security
- Text typed into chat no longer goes into the page address. After a sentence chat did not understand, "Open in form" and the automatic fallback put that text in the URL, which the browser then sent to the server as the Referer, where the web server logged it (#257).
- Data saved on a device for offline use now belongs to the user it was loaded for. It is deleted at sign-in and sign-out, and is never shown to another user of the same browser.
- Holds and bed updates saved while offline are sent only by the user who made them.
- Signing out in one tab signs out the other tabs.
- Chat cards for DV shelters no longer show the county.
- A browser that is left open now switches to a new version as soon as it finds one. Before, an open tab kept the old version until every tab was closed.

### Fixed
- The search form opened from chat shows its results. Before this, the typed sentence was applied as a shelter name filter, which usually left the list empty.

## [v0.64.1] — 2026-12-15 — Chat: correct open-bed counts and refused holds (#257)

### Fixed
- Chat result cards no longer show Hold when a shelter has no beds open.
- Chat counts temporary beds while a surge is active, as the search page does. Before this, a shelter with only temporary beds showed "No beds open".
- A chat search that names no group shows the count for each group instead of one combined total.
- When the server refuses a hold because the shelter is full or closed, chat says so and offers other shelters with beds from the last search. It no longer offers Retry.
- After a shelter is chosen, chat offers only the groups it has beds for, and skips the question when there is one. Before this it offered every group, so a hold for a single adult at a women-only shelter was refused.
- The Send button's label is no longer cut off on 320 px screens in Spanish.

## [v0.64.0] — 2026-12-15 — Chat command interface, stage 1: bilingual structured chat without an LLM (#257)

### Added
- **Chat panel** for every signed-in role, opened from a speech-bubble button beside the notification bell (`VITE_CHAT_ENABLED`, on by default). Plain English or Spanish sentences, or buttons, drive the same REST endpoints the forms use: find beds, hold a bed, release a hold, my holds, my referral requests (outreach); record arrivals / departures / set counts (coordinator); unmet demand (CoC admin); help and cancel from every state. No LLM, no new third-party code and no utterance ever leaves the browser: 52 en/es templates (`frontend/src/chat/parser/catalogue.ts`) compile to regexes, slot values resolve through lexicons derived from the i18n catalogues with one-edit typo tolerance, numbers and periods come from a built-in table. Anything that changes server state shows a recap card and waits for Confirm. Two misses in a row open the regular form with the parsed slots carried in the URL; the search page now reads `?pop=&county=&types=&petsAllowed=&wheelchairAccessible=&acceptsFelonies=&q=`.
- Chips-first dialogue: one question at a time with person-first option chips, contextual help listing only the user's intents with an example each, disambiguation chips when a typo sits one edit from several values, nearest-intent suggestions on a miss.
- Accessibility and layout contract: `role="dialog"` with focus trap and restore, `role="log" aria-live="polite"` message list, 44 px chips, Escape closes from any state, Confirm auto-focused when a recap appears; bottom sheet under 768 px with the composer and first chip row anchored above the keyboard (`100dvh` + safe-area inset); `--motion-duration` token collapsing to 0 ms under `prefers-reduced-motion`; bubble token pairs pinned by the contrast test in both themes; axe scans in four states. The sheet, grammar and lexicons lazy-load as one chunk (17 KB gzipped, 40 KB budget enforced in CI by `frontend/scripts/check-chat-chunk-size.sh`).
- Voice: one `SpeechRecognition` utterance into the same parser, hidden where the API is absent, on-device processing requested where the browser exposes it and a disclosure plus one-time notice where it cannot; the microphone is disabled while safety-shelter content is on screen.
- DV guardrails verified by tests: no template can request an address or location, flagged shelters are never described in replies, a hold request on a flagged shelter offers the screening request instead of calling the API.
- Telemetry and alerting: the sheet posts `{intent, outcome}` to `POST /api/v1/metrics/chat-turn` after each turn (DemoGuard-allowlisted); new module `org.fabt.chat` registers all 33 `fabt_chat_turns_total{intent,outcome}` series at zero; `deploy/prometheus/chat.rules.yml` derives a 24 h miss ratio and fires `FabtChatMissRateHigh` (warning) at > 30 % of ≥ 50 turns; Grafana dashboard `fabt-chat-coverage`; CoC admin **Chat coverage** card under Analytics backed by `GET /api/v1/metrics/chat-summary`; runbook `docs/operations/runbooks/chat-coverage.md`.
- Shared `RateLimitedNotice` component: `api.ts` now surfaces `Retry-After` on 429 as `context.retryAfterSeconds`, and `ErrorBox` renders a countdown with auto and manual retry when given one (#224 leftover).
- Playwright: `chat-command.spec.ts` (axe in four states, keyboard, offline, help, two-miss fallback), `chat-voice.spec.ts` (stubbed recogniser), `chat-call-budget.spec.ts` (per-route API request budget, #224 leftover), `chat-visual.spec.ts` (opt-in light/dark baselines at 320 and 768 px, `CHAT_VISUAL=1`).

### Docs
- FOR-COORDINATORS "Can I Use Chat Instead of the Forms?", FOR-COC-ADMINS "Chat Commands and Chat Coverage", FOR-DEVELOPERS intent catalogue and how to add a template. Spanish templates and replies are AI-drafted pending native-speaker review (tracked on #257).

## [v0.63.1] — 2026-12-14 — Negative cache for unknown JWT kids (#232)

### Security
- Unknown JWT `kid`s are remembered for 10 s in `KidRegistryService` (Caffeine, 10 k entries) so a repeated forged bearer token no longer costs a `kid_to_tenant_key` SELECT per request (#232, from PR #252 by an outside contributor). Scope stated plainly: repeats of one forged kid are served from memory; a flood of distinct random kids still costs one SELECT each and stays bounded by the nginx `api_addr`/`api_global` zones. Both kid caches are now bound to Micrometer (`cache.gets{cache="fabt.security.kid.resolution|fabt.security.kid.unknown"}`); the negative entry is evicted after the registering transaction commits; rehearsal Step 8.18 probes 20 forged tokens and asserts identical 401s plus a rising hit counter. Follow-up #275: `resolveKid` still takes a pool connection per call via `@Transactional`.

## [v0.63.0] — 2026-12-14 — Bed Maintenance: tenant admins see and release bed holds (#101)

### Added
- **Bed Maintenance** top-level page for `COC_ADMIN`: every live hold in the tenant (who, when, expires, state), release one hold or all holds for a shelter+population with a required reason. Release cancels the backing reservation and recomputes `beds_on_hold` through the existing path; `beds_on_hold` is never written directly. New endpoints under `/api/v1/admin/bed-holds`; audit `BED_HOLD_FORCE_RELEASED`; notification `bed_hold.released_by_admin` to the hold creator and a summary to coordinators; `V102` adds `reservation.cancelled_by_user_id` + `cancellation_reason`; My Past Holds shows "Released by your CoC admin". Blocked on the demo by DemoGuard with a friendly message.
- CI: every metric named in a Prometheus rule must be exported by a freshly started backend, and `increase()`/`rate()` targets must be born at zero (#245). `scripts/ci/check-rule-metrics-exported.sh` runs in the `dv-canary` job after seed; `deploy/prometheus/rule-metrics.allowlist` carries the 14 names a fresh backend legitimately lacks (3 node-exporter backup gauges, 2 `_created` series Micrometer never emits, 9 lazily registered counters — each a known dead-alert risk until registered at zero; the first CI run on a cold backend found two of them that a warm local backend hides).

### Fixed
- bucket4j login/refresh minute window now uses `refill-speed: interval`. The greedy default refilled one token every 3 s, so 20 failures spread over more than 3 s never exhausted the window; rehearsal Step 8.15 caught it at ~285 ms/attempt (passed on faster runs only). The spec scenario "21st sequential failure within a minute is 429" now holds regardless of pace; pinned in `AuthRateLimitingTest`.
- Coordinator dashboard deep link (#106 path): the referral-row focus could be skipped when the shelter list was reloading at the moment the link resolved; readiness now also waits for the cards to be mounted. Found via the #101 Playwright full run (6/6 green after, 5/6 red before).
- Dark mode: Bed Maintenance release buttons used a fill token as text (2.75:1); My Past Holds population label on a deep-link-highlighted row was 4.48:1. Both now meet WCAG AA (#229 class, caught by the new axe scans).
- Playwright: flipping `prefers-color-scheme` in place starts CSS colour transitions; axe scans now wait for animations to finish (`bed-maintenance.spec.ts` helper).
- Karate: `admin-bed-holds.feature` creates its own shelter per scenario instead of sharing seed shelter 2 with other features.
- Dark mode: text-tint tokens used as fills in 24 components → `*-mid` fill tokens; contrast test pins every token pair (#229). Sweep covered `color.{success,error,warning}` + white text on buttons (2.37–2.39:1 dark, warning 1.68:1), `color.errorMid`/`successMid`/`successBright`/`primary` used as *text* on page surfaces (2.28–3.57:1), the surge banner gradient whose `--color-error` end stop went pastel in dark mode, and the skip-link (`headerText` on `primary` 4.06:1). `frontend/src/theme/contrast.test.ts` parses `global.css` and asserts AA for 29 (fg, bg) pairs in both schemes.
- Directions link uses the shelter's street address when present; coordinates only as fallback (#63). Centralised in `frontend/src/utils/directionsUrl.ts`; DV shelters never get a directions link, and the backend already nulls both address and coordinates when redacting a DV location.

### CI
- Maven dependencies are now seeded once per pom hash by a `maven-deps` job (`scripts/ci/mvn-seed-cache.sh`: go-offline + resolve-plugins for backend incl. `pgaudit-tests`, packaging + build-info, surefire provider, and `e2e/gatling -Pperf`), saved only on success, and every Maven job restores that exact key with `fail-on-cache-miss` — no job asks Maven Central in the hot path (#227). Replaces setup-java's shared `cache: maven`, whose key was seeded by whichever job finished first (a `mvn test` job that never fetched `maven-jar-plugin`), leaving every packaging job to hit Central and its HTTP 429 consumption limit — the cause of eight CI failures 2026-11-29 → 2026-12-13.
- `mvn-retry.sh` backs off 60 s → 120 s (Central asks consumers not to retry harder) and drops the resolver's cached-failure markers between attempts.

### Changed
- CI: Playwright E2E runs through the nginx proxy image (security headers, cache headers, SSE buffering now covered on every PR) (#227). The job builds `infra/docker/Dockerfile.frontend` — the same image prod and `dev-start.sh --nginx` use — and runs the `nginx` + `platform` projects against `http://localhost:8081` instead of starting Vite on :5173; the `nginx` project now excludes the platform specs so no spec runs twice.

## [v0.62.0] — 2026-12-13 — Nightly encrypted off-VM database backups + restore drill (#244) + DV toggle first-paint fix

**Added**
- Nightly `pg_dump -Fc` of the production database, encrypted on the host with `age` to an operator-held recipient (the identity never exists on the VM), paired with a JSON manifest (Flyway high-water mark, master-KEK generation, image ids, sizes, sha256 of plaintext and ciphertext, per-table row counts) and uploaded to a private OCI Object Storage bucket by a bucket-scoped service user that can create and read but not delete; 14-day lifecycle rule. `systemd` timer 03:17 UTC with `Persistent=true` and an `OnFailure=` ntfy notification (`scripts/ops/db-backup.sh`, `deploy/systemd/fabt-db-backup.*`).
- `node-exporter` compose service (textfile collector only, no published port) carrying `fabt_backup_last_run_success`, `fabt_backup_last_success_timestamp_seconds`, `fabt_backup_last_size_bytes`, `fabt_backup_kek_generation`, `fabt_backup_last_run_duration_seconds` into Prometheus (job `fabt-host`).
- Alert rules `FabtBackupStale` (no success for 36 h, critical), `FabtBackupFailed`, `FabtBackupKekMismatch` (manifest generation ≠ backend generation for a full nightly cycle) and `FabtBackupExporterDown`, with promtool unit tests (`deploy/prometheus/backup.rules.yml`; rule count 25 → 29).
- `scripts/ops/restore-drill.sh` (operator laptop): downloads the newest pair, verifies both checksums, decrypts, restores into a throwaway Postgres, asserts HWM / row counts / `tenant_dek` generation, optionally proves the master KEK decrypts, and appends a row to `docs/operations/backup-restore-ledger.md`.
- `scripts/ops/install-backup-tooling.sh`: `age` v1.4.0 and `rclone` v1.76.1 for linux/arm64, pinned by sha256.
- Deploy rehearsal Step 8.17: dry-upload backup against the rehearsal database → manifest, metrics and loaded-rules assertions → decrypt → `pg_restore` into a throwaway Postgres → assertions. CI `ops-scripts` job runs `db-backup.test.sh` (12 checks).
- Runbooks: `docs/operations/runbooks/restore-from-offsite-backup.md` (drill path and full-VM-loss path), `docs/oracle-update-notes-v0.62.0.md`.

**Fixed**
- Admin panel DV-policy toggle derives its initial `aria-pressed` state from the already-loaded tenant config instead of copying it in an effect after the first paint; removes the one-frame wrong state (and the CI Playwright flake) introduced with the shared tenant-config fetch in v0.61.0.

**Changed**
- `rotate-master-kek.md` §6 now records the new key generation in the operator's password manager as a gated step (the rotation script never displays it; without an off-VM copy a restored dump cannot decrypt tenant secrets).

**Operational notes**
- No backend rebuild, no migration, no `.env.prod` change, no sign-out; the frontend image is rebuilt and recreated alone for the toggle fix. First manual backup and a laptop restore drill within the week are the acceptance gates.

## [v0.61.0] — 2026-12-13 — OAuth2 redirect fix, admin fan-out, DemoGuard logout, CI retry (#233 / #224 / #254 / #227)

**Fixed**
- OAuth2 authorize redirect now expands `{baseUrl}` from the public origin of the request and URL-encodes every parameter; the same `redirect_uri` is sent at token exchange. Container nginx proxies `/oauth2/` to the backend (the IdP callback previously landed on the SPA). #233
- DemoGuard allowlists `POST /api/v1/auth/logout`, so a public-path sign-out on the demo revokes the refresh-token family (v0.60.0 regression). #254

**Changed**
- Admin page fetches the tenant config once (`TenantConfigProvider`) instead of three times; a saved value is published to the sibling panels. #224
- API client refreshes the access token single-flight and redirects to `/login` at most once when the session is gone (under rotation, parallel refreshes replayed a consumed token). #224
- Admin Users and Shelters tables show an announced "could not load" banner with a Retry button on non-2xx (`admin-users-error`, `admin-shelters-error`) instead of an empty table. #224
- Outreach search guards the mount-time beds query against StrictMode's dev-only double run. #224

**CI**
- Every `mvn` step runs through `scripts/ci/mvn-retry.sh`, which retries only on repository transfer failures (five Maven Central stalls between 2026-11-29 and 2026-12-13). #227

**Docs**
- README and FOR-DEVELOPERS: the "OAuth2 known broken" caveats are replaced by the routing note.

## [v0.60.0] — 2026-12-13 — Login throttling and refresh-token rotation (`auth-brute-force-and-refresh-rotation`, #247 / #248 / #249)

**Security**
- Per-account login throttle (V100): from the 5th consecutive failed password the account enters a cooldown of `min(5 s · 2^(n−5), 15 min)`; at 100 failures the password path is disabled for 24 h. Any success or password reset clears the streak. Every refusal path returns the same `401 {"message":"Invalid credentials"}` after exactly one password-hash comparison (a decoy hash on the paths with no real one), so unknown tenant, unknown email, wrong password, cooldown and disabled are indistinguishable by response or timing shape. Deactivated accounts keep their distinct message.
- Refresh-token rotation (V101, `refresh_token` table under FORCE RLS): every refresh consumes the presented token and returns a successor in the same family. A replay within 10 s returns the byte-identical successor (concurrent tabs); a replay later than that revokes the whole family and audits `REFRESH_TOKEN_REUSE_DETECTED` + `REFRESH_TOKEN_FAMILY_REVOKED`. Tokens issued before the deploy are enrolled on first use (`FABT_AUTH_REFRESH_ENROL_BEFORE`), so nobody is signed out by the change itself.
- `POST /api/v1/auth/logout` (always `204`) revokes the family; the SPA calls it on sign-out with `keepalive`.
- Password reset (self-service and admin) now also revokes every refresh family of the user.
- bucket4j volumetric backstop on `/api/v1/auth/(login|refresh)`: 20 failures/min and 100/h per true client address, consumed only on 4xx/5xx responses (`post-execute-condition` binds on the rate-limit entry, not the filter). Re-enabled on prod by `FABT_BUCKET4J_ENABLED=true`; the startup log line states the live state.
- New audit types `LOGIN_COOLDOWN_STARTED`, `LOGIN_PASSWORD_AUTH_DISABLED`, `LOGIN_SUCCESS_AFTER_FAILURES`, `REFRESH_TOKEN_REUSE_DETECTED`, `REFRESH_TOKEN_FAMILY_REVOKED`; details carry ids, counts, timestamps and the client address only.

**Observability**
- Counters `fabt.auth.login_attempts.count{tenant,outcome}`, `fabt.auth.login_cooldown.count{tenant}`, `fabt.auth.password_auth_disabled.count`, `fabt.auth.refresh_reuse.count` (plus rotation bookkeeping counters). Alerts `FabtLoginCooldownSpike` (with an attempts floor) and `FabtRefreshTokenReuse` in `deploy/prometheus/auth-throttle.rules.yml` with promtool unit tests; `AuthThrottleCounterPrometheusNameTest` pins the exported names against the rule file.

**Testing**
- Integration: `LoginThrottleServiceIntegrationTest`, `AuthControllerThrottleTest`, `RefreshTokenRotationIntegrationTest`, rewritten `AuthRateLimitingTest` (X-Forwarded-For addresses, failures-only consumption). Karate `auth/throttle.feature`, `auth/refresh-rotation.feature`. Vitest for the SPA logout call. The Playwright auth fixture writes rotated tokens back to its cached state and re-logs-in on a stale refresh token.
- Rehearsal Steps 8.14 (per-account throttle), 8.15 (volumetric backstop), 8.16 (rotation, reuse alert in Mailpit); Step 9 now matches the synthetic alert by subject.

**Docs**
- `docs/security/authentication-controls.md` (new), triage runbook entries, FOR-DEVELOPERS auth table, `phase-b-audited-write-sites.md`, DBML and policy snapshot.
- OAuth2 login documented as not usable end to end (#233: unexpanded `redirect_uri` template; `/oauth2/*` not routed by the container nginx) in README and FOR-DEVELOPERS until the fix ships.

**Dependencies (#204)**
- Frontend: `react-router-dom` 7.18.7 (clears the last runtime high), `vite` 7.3.8, `npm audit fix` for the dev-only advisories (`cross-spawn` critical and the rest); `npm audit --omit=dev` reports 0. Playwright `@playwright/test` 1.66; the E2E workflow returns to `ubuntu-latest` (the 24.04 pin from #191 is no longer needed).


_Nothing yet._

---

## [v0.59.1] — 2026-12-12 — Ops-only: edge step 3 enforcement + DV burst alert fix

### Changed

- **Edge identity step 3: nginx rate limits enforced (#231).** `FABT_NGINX_LIMIT_REQ_DRY_RUN=off` after four business days of dry-run with zero would-have-rejected requests and three green smoke runs; zone numbers stay at the image defaults (design D7). Frontend recreate only; no sign-out. Steps 1 (v0.59.0) and 2 (origin lockdown, 2026-12-08) complete the change.

### Fixed

- **`FabtDvReferralBurstFromSingleIp` could never fire (#234).** The rule and three docs queried `fabt_dv_referrals_created_total`; the counter is registered as `fabt.dv.referrals.created` but the Prometheus Java client strips the reserved OpenMetrics `_created` suffix, so it is scraped as `fabt_dv_referrals_total`. Rule and docs now use the exported name; a backend test pins it (`DvReferralCounterPrometheusNameTest`) and a promtool unit test (`deploy/prometheus/tests/dv-defenses.test.yml`) proves the rule fires on a 15/min burst and stays quiet at 5/min or on non-prod series. Ops-only deploy: Prometheus recreate.

---

## [v0.59.0] — 2026-12-07 — Edge identity: real client addresses end to end, identity-keyed nginx limits (dry-run), SSE `?token=` removed

### CI

- **The Playwright E2E steps now gate the build (#225).** Since the pipeline was created on 2026-03-21 they ran with `continue-on-error`, and 27 tests failed every attempt on `main` while the job reported green. After the triage and fixes in #226 (platform specs on one worker, screenshot captures opt-in, stale selectors, isolated test users and shelters, CSP tests skipped off-nginx, two dark-mode contrast defects) three consecutive runs on `main` were clean, and the flag is removed from both Playwright steps and from the Karate step, which also carried it (and has been 95/95 throughout). The remaining retry-passer (footer mailto href read before contact-info resolved) is fixed with a web-first assertion.

### Fixed

- **Dark mode: the "reconnecting" connection banner failed WCAG 1.4.3 contrast (1.74:1).** `ConnectionStatusBanner` drew `--color-text` (#e2e8f0 in dark mode) on the amber `--color-warning-mid` fill. New token `--color-warning-mid-text` keeps the text dark on that fill in both themes (9.4:1 dark, 5.6:1 light). Surfaced by the axe scans in CI once the Playwright gate work started (#225).
- **Dark mode: platform dashboard "destructive" action buttons failed contrast (2.37:1).** `ObservabilityActionCard` filled them with `--color-error`, which in dark mode is a light red meant for text; white text on it is unreadable. Now uses the `--color-error-mid` fill token (6.7:1 dark, 4.5:1 light). Same axe scan, same issue. The backup-codes "Low" and "Critical" badges had the same latent defect (fills from text tokens with white text) and now use the mid fill tokens with contrast-safe text.

### Changed

- **Edge identity and rate limits (OpenSpec `edge-identity-and-rate-limits`, #231).** The container nginx limiter keyed on the Docker bridge address and was one bucket for the whole site; host nginx forwarded a Cloudflare edge address as the client; the origin was reachable without Cloudflare. Now: host nginx recovers the client from `CF-Connecting-IP` for Cloudflare ranges only (weekly gated refresh via `scripts/ops/refresh-cloudflare-ranges.sh` + systemd timer, ufw allow set maintained incrementally), overwrites `X-Real-IP`/`X-Forwarded-For` to one address; the container nginx (now `nginx:1.31.10-alpine`, both files env-rendered templates) trusts only the compose subnet, passes `X-Forwarded-Proto` through, and limits per bearer session (`api_user`), per anonymous address (`api_anon`), per address for all traffic (`api_addr`), on auth paths (`auth_ip`), on public endpoints (`public_api`, resized) and site-wide (`api_global`), all in dry-run until `FABT_NGINX_LIMIT_REQ_DRY_RUN=off`; nginx 429s are JSON with `Retry-After` and the security headers. Backend: Tomcat `RemoteIpValve` trusts `FABT_TRUSTED_PROXY_CIDR` only, `ClientIpResolver` is `getRemoteAddr()`, startup logs the effective trust. **Removed:** the deprecated `?token=` SSE query auth (`SseTokenFilter`); the SPA has sent the bearer header since fetchEventSource landed. Origin lockdown (firewall + Authenticated Origin Pulls) and zone enforcement are operator steps in the runbook, sequenced after the dry-run window. Rehearsal: new Step 8.12 edge drill; rehearsal rates now come from `.env.rehearsal` (the old `00-rate-limit-dev.conf` bind-mount is gone); teardown stops the profile services too and the smoke log is no longer deleted by Playwright's output-dir cleanup.
- **Post-deploy smoke suite restructured (#203).** Root cause of the first-attempt flake on tests 9 and 14 was the container nginx `api_edge` zone, which keys on the Docker bridge address and is therefore one bucket for the whole site; twelve UI logins plus 9 to 12 API calls per page load exhausted it. Test-side fix: a `setup` project logs the three dev-coc roles in once through the API and writes Playwright storage state; only the five tests that exist to prove the login flow still use the form; every `waitForTimeout` and non-awaiting `isVisible()` replaced with web-first assertions or response waits; an auto-fixture fails any test that observed a 429 or 5xx, naming the limiter; tests are paced on the live site until the limiter is replaced by the `edge-identity-and-rate-limits` change. Test 3 now actually confirms the hold dialog and asserts on the `POST /api/v1/reservations` status; the previous version waited two seconds with the dialog open and never held a bed. Runbook template smoke command updated (`SMOKE_RETRIES=0 --fail-on-flaky-tests`).

---

## [v0.58.1] — 2026-11-29 — Patch: SSE client disconnect no longer logs ERROR

**Release class: backend-only patch.** No Flyway (HWM V99), no env vars, no frontend.

### Fixed

- **A client dropping an SSE stream no longer surfaces as `ERROR GlobalExceptionHandler "Unhandled exception"` plus a failed JSON write onto `text/event-stream`** (#219). Observed 5× on prod during the v0.58.0 post-deploy smoke. Cause: the heartbeat caught the broken pipe but called `completeWithError`, which Spring dispatches back through the DispatcherServlet into the `Exception.class` catch-all. Now: a specific `@ExceptionHandler(AsyncRequestNotUsableException)` (void, nothing written, DEBUG, counter `fabt.http.async_client_disconnect.count`), and the heartbeat / event-send paths log at INFO and call `complete()` instead. `sse.send.failures.total` still counts disconnects. Regression tests: resolver pin + mocked-emitter stability case.

---

## [v0.58.0] — 2026-11-29 — Master-KEK rotation path + real per-tenant JWT key rotation

**Release class: backend rebuild (BREAKING: one scheduled forced re-login) + frontend rebuild (login-page notice).** Flyway V99 (`tenant_dek.kek_generation`). No env change required at deploy (generation defaults to 1); the first KEK rotation is a separate, scheduled ops event (`docs/operations/runbooks/rotate-master-kek.md`).

### BREAKING

- **Every tenant access and refresh token is invalidated when this release starts.** Per-tenant JWT signing keys move to a generation-aware derivation context (`fabt:v2:<tenant>:jwt-sign:<generation>`); tokens signed under the old context no longer verify. Users are asked to sign in again once. Platform-operator tokens are unaffected. Announce the window 24 h ahead (CoC admins by e-mail; `VITE_MAINTENANCE_NOTICE` on the login page). Decision D6 of `master-kek-dual-key-accept`: no dual-accept for JWTs.

### Added

- **Master-KEK rotation path (#200).** Env contract `FABT_ENCRYPTION_KEY` / `FABT_ENCRYPTION_KEK_GENERATION` / `FABT_ENCRYPTION_KEY_PREVIOUS`; `tenant_dek.kek_generation`; generation-bound AES-KWP wrapping-key derivation (generation 1 keeps the v1 context, so existing rows unwrap unchanged); dual-key unwrap limited to the configured previous generation, counted + audited; `KekRewrapService` (startup runner before readiness, `POST /api/v1/admin/kek/rewrap`, `GET /api/v1/admin/kek/status`, platform operators only); legacy v0 / legacy-HKDF decrypt paths accept the previous KEK during a window; gauges `fabt_kek_*`; alerts `FabtKekPreviousKeyLingering` / `FabtKekRewrapIncomplete` with promtool tests; `scripts/rotate-master-kek-env.sh`; runbook `rotate-master-kek.md`; rehearsal **Step 8.13** with TOTP plaintext proof and fail-closed tamper controls.
- **Per-tenant JWT key rotation is now a real rotation (#210).** `KeyDerivationService.deriveJwtSigningKey(tenant, generation)`; the read path enforces the grace rule (`fabt.jwt.kid-grace`, default 7 d): an inactive generation older than that is rejected even after its `jwt_revocations` row is pruned (`JWT_KID_PAST_GRACE` audit). Rollback is `TenantKeyRotationService.reactivateGeneration()` / `POST /api/v1/admin/tenants/{id}/reactivate-jwt-key-generation`, audited in both directions (`JWT_KEY_GENERATION_REACTIVATED`). Rehearsal **Step 8.11** proves immediate revocation and post-grace rejection.
- Login page: optional maintenance notice (`VITE_MAINTENANCE_NOTICE` build arg). Playwright `session-expiry-redirect.spec.ts`: all tokens invalid → exactly one redirect to `/login`, tokens cleared.

### Changed

- `secret-rotation-plan.md` §1 row 6, §3, §4 #4/#6, §6.4/§6.6, §7 items 12/13/16, §11 corrected to the F-6.0 model: KEK rotation re-wraps `tenant_dek` rows; no envelope back-fill exists or is needed.
- `deploy/prod-state.json` HWM refreshed to 98 (prod has been at V98 since v0.57.0).

### Security notes

- What this release does **not** do: replace DEKs. Re-wrapping leaves DEKs unchanged (OWASP Key Management Cheat Sheet). KEK rotation remediates exposure of the KEK value; DEK rotation is tracked as #216.
- Audit payloads for the new events carry generations and counts only (unit-tested).

---

## [v0.57.6] — 2026-11-28 — Alert hygiene: Phase C cache rules (ops-only release)

**Release class: ops-only.** Prometheus rule file + `--force-recreate prometheus`. No backend or frontend
rebuild (pom stays `0.57.5`), no Flyway (HWM V98), no env vars. Runbook: `docs/oracle-update-notes-v0.57.6.md`.

### Changed

- **`FabtPhaseCCacheHitRateCollapse` no longer fires on sparse demo traffic.** It was active 193 of the 720
  hours before 2026-11-28 with no regression behind any firing: ~12 gets/hour on `shelter-availability`
  against a 60 s L1 TTL is a structural 0% hit rate, and post-deploy smoke bursts set the 7-day baseline at
  0.3%. The rule is retained as the secondary signal, gated on `increase(gets[1h]) >= 200` so the ratio is
  a statistic rather than noise. (#201)
- **New primary rule `FabtPhaseCCacheNoHitsUnderLoad`** detects what the Phase C runbook actually describes
  (put-key / get-key divergence after a migration): `increase(gets[1h]) >= 300` AND `increase(puts) > 0`
  AND `increase(hits) == 0`, for 30 m. The 300 floor is derived from the TTL (one get per 12 s), not from
  a deployment tier, so it stays correct as traffic grows. Absent hit series count as zero. (#201)

### Added

- **promtool unit tests** for both rules in `deploy/prometheus/tests/` (8 cases: the demo steady state and
  the burst-inflated baseline must stay quiet; genuine divergence and genuine collapse must fire; non-prod
  env label and no-puts shapes must stay quiet). Run by the new CI job `prometheus-rules` and by rehearsal
  **Step 4.5** with the pinned `prom/prometheus:v2.51.0`.

### Documentation

- Phase C cache-isolation runbook "Alert 3" rewritten for the two rules and the floors' rationale.
- Secret-rotation-plan §7 items 18 (key-material insert rate) and 19 (stale-backup age) split to **#214**:
  neither has a metric source on the VM yet.

---

## [v0.57.5] — 2026-11-28 — Hotfix: DV-policy mailto gate defeated by browser HTTP cache

**Release class: backend + frontend rebuild (bundle changes).** No Flyway (HWM V98). No env vars.

### Fixed

- **`GET /api/v1/public/contact-info` anonymous response now carries `Vary: Authorization`.** The v0.57.4
  post-deploy gate §6.4 passed at the API (authenticated callers get `tenant.dvPolicyEnabled: true`) but
  failed in a real browser: the anonymous response was `Cache-Control: public, max-age=3600` with no
  `Vary: Authorization` (a deliberate choice in the controller to avoid "fragmenting shared-cache hits"),
  so a browser that loaded the login page cached it and reused it for the SPA's authenticated request to
  the same URL. The footer "Report a Problem" link therefore stayed on the public GitHub URL on DV-policy
  tenants — the exact outcome the Casey-veto gate exists to prevent. Proven on prod 2026-11-28 with a CDP
  cache-disabled control (cache on → GitHub href; cache off → `mailto:`). Shared-cache fragmentation is
  moot: Cloudflare reports the endpoint `DYNAMIC`.
- **Frontend `ContactInfoContext` fetches with `cache: 'no-cache'`** (always revalidates; ETag/304 still
  cheap) as belt-and-suspenders. `api.get()` gained an optional `RequestCache` argument.
- **Regression test:** `feedback-link-discipline.spec.ts` §6.4 — real login flow, fresh browser context,
  **no API mocks**, asserts the footer href is `mailto:` and that an authenticated contact-info response
  with a tenant block reached the page. The pre-existing DV-gate coverage mocked the endpoint and could not
  see this. The new test is red against v0.57.4 prod and green against the fixed stack.
- `ContactInfoControllerTest.unauthedCacheHeaders` now asserts `Vary: Authorization` is present.

### Operator note

Browsers that cached the anonymous body before this deploy keep it for up to 1 h (`max-age=3600`); the old
entry has no `Vary`, so it can still be reused until it expires. A hard reload clears it. After v0.57.5 the
anonymous entry carries `Vary: Authorization` and the frontend revalidates, so the condition cannot recur.

## [v0.57.4] — 2026-11-28 — In-app issue reporting + feedback links (issue-reporting-feedback); backend catch-up for the July frontend push

> **Deployment history disclosure.** The frontend portion of this release (footer/kebab
> Report-a-Problem links, `<noscript>` fallback, `feedback.*` i18n keys, and the npm CVE
> sweeps from PRs #186/#188) was deployed to findabed.org **out-of-band on 2026-07-19**
> from untagged `main@3c02372` with no runbook, tag, or CHANGELOG entry. The backend
> half (`tenant.dvPolicyEnabled` on `GET /api/v1/public/contact-info`) did **not** ship
> then, so from 2026-07-19 until this release the DV-policy `mailto:` gate was inert on
> prod (frontend treats the missing field as `false`). v0.57.4 ships the backend, rebuilds
> the frontend image from the tag for provenance (bundle byte-identical), and ships the
> docs-repo landing page "Feedback & Support" section that the July push omitted.
>
> **Also in this release window (operator-side):** per-scenario Karate reporting (#192 —
> the JUnit 6 bridge had reported only each feature's last scenario since 2026-03-26),
> DV-referral Karate isolation fix + E2E runner pin to ubuntu-24.04 + duplicate
> `spring-boot-starter-aspectj` removed (#191), canary artifact upload (#190),
> `ci-runbook-consulted-check` (#181), kernel-reboot runbook v3.1/v3.2 (#185/#189),
> Step 8.9 SMTP-rotation rehearsal drill (#187).

**Release class: frontend + small backend delta.** No Flyway migrations (HWM stays at V98). One new env-var-free backend field on the existing public `/api/v1/public/contact-info` response; frontend rebuild required for `Layout.tsx` changes + new `ReportProblemLink.tsx` + `index.html` `<noscript>` block; static-content scp for the docs-repo landing-page `index.html` "Feedback & Support" section.

### Added

- **Footer "Report a Problem" link** on every authenticated page (`Layout.tsx`) — renders below the version line. URL builder is allowlist-constrained: `template=report-a-problem.yml` + `labels=triage` + `fabt_version` (when `appVersion` is non-null) — NO reads from `window.location`, route params, JWT claim values, or any user input (warroom B1 + H1 — prevents PII funneling into a world-readable GitHub issue body and label-injection via hostile URL shares).
- **Mobile kebab "Help" menu item** positioned between Security and Sign Out. Opens the GitHub issue chooser in a new tab.
- **Landing page "Feedback & Support" section** in `index.html` with three GitHub paths: Report a Problem, Request a Feature, Ask a Question (Discussions Q&A). 44px touch targets, flex-wrap reflow at 320px, theme-aware dark mode via `var(--accent)`.
- **DV-policy authenticated-surface gate (Casey veto, warroom B3 + R2-B1)** — when the calling tenant has `dv_policy_enabled === true`, the authenticated footer + kebab Help links replace the GitHub URL with `mailto:{platformContactEmail}` from the existing `useContactInfo()` hook. Survivors borrowing a coordinator's screen — or the coordinator herself — must not have the path-of-least-resistance be "type PII into a public issue." The landing-page surface is unauthenticated and continues to expose the GitHub paths (the gate is render-time, not URL-borne).
- **Backend `tenant.dvPolicyEnabled` field on `GET /api/v1/public/contact-info`** — surfaced from the existing `Tenant.isDvPolicyEnabled` evaluation (no new DB read). Sourcing the flag here is the minimal-scope path; the JWT decode does not carry it, and `GET /api/v1/tenants/{id}/config` is `@PreAuthorize("hasRole('COC_ADMIN')")` so OUTREACH and COORDINATOR roles cannot read it elsewhere. New scenarios in `ContactInfoControllerTest` (`authedDvPolicyOn...`, `authedDvPolicyOff...`, `unauthedHasNoTenantBlock` regression).
- **`<noscript>` fallback** in `frontend/index.html` outside `#root` — surfaces a static GitHub issues index link when JavaScript is disabled (lives outside the React-mounted tree so it survives mounting).
- **5 new `feedback.*` i18n keys** in `en.json` + `es.json` (Report a Problem, Help, Request a Feature, Ask a Question, mailto fallback label). ES strings are AI-synthetic per `reference_es_json_ai_synthetic_reviewed.md` pattern; native-speaker review batched.
- **CI guard `scripts/ci/check-feedback-link-discipline.sh`** — lints frontend code for `target="_blank"` + `rel="noopener noreferrer"` pairing and asserts new GitHub-issue URLs go through the allowlisted `buildReportProblemUrl()` helper (not inline-strings).

### Process

- **3 rounds of warroom review** applied to the OpenSpec change pre-implementation. R1: 3 BLOCKERs + 5 HIGHs. R2: 1 BLOCKER (DV-policy source-of-truth → `useContactInfo()` hook, NOT JWT) + 2 HIGHs (mailto injection guard + tests math). R3: 0 BLOCKERs + 2 HIGHs + 1 MEDIUM polish. All B+H verdicts applied to proposal/design/specs/tasks before code was written. Spec carryover MEDIUMs/NITs documented as non-blocking polish.
- **Reused `useContactInfo()` infra** shipped in info-email-contact (archived 2026-05-12). The forward-compat hook is the single subscription point for the new feedback surfaces — no new fetcher, no new endpoint construction in the frontend.

---

## [v0.57.2] — planned (drafted 2026-05-10) — Backend patch: SYSTEM_TENANT bind + SSE cleanup race + rehearsal hardening

**Release class: backend-only patch.** No spec changes, no Flyway migrations (HWM stays at V98), no env-var additions, no frontend bundle change. Frontend container is recreated only to refresh docker-network coupling per the standard backend-rebuild matrix. Three small fixes roll up; none are user-visible behavior changes.

### Fixed

- **`ReferralTokenPurgeService.purgeExpiredHoldAttribution`** (#178, closes GH #177) — bind `TenantContext.SYSTEM_TENANT_ID` explicitly. The pre-fix `runWithContext(TenantContext.getTenantId(), true, ...)` from a `@Scheduled` thread received `null` for `getTenantId()` (no request context bound), so the downstream `RESERVATION_PII_PURGED` audit row hit the SYSTEM_TENANT fallback path in `AuditEventService.onAuditEvent`. The row landed correctly under the SYSTEM sentinel — but via fallback, which increments `fabt_audit_system_insert_count_total` and trips the `FabtPhaseBSystemTenantFallback` warning alert (firing on prod since 2026-05-05 12:04 UTC). Action is legitimately platform-scope (one summary row per scheduled invocation), so SYSTEM_TENANT_ID is the correct binding. Regression test in `HoldAttributionIntegrationTest#scheduledEntryPoint_doesNotIncrementSystemFallbackCounter` asserts the canonical fallback signal (counter delta = 0 across the @Scheduled invocation). Sweep verified 3 sibling sites (`ReferralTokenService.fabtDvReferralPendingGauge` — read-only SELECT; `ReferralTokenService.expireTokens` — Marcus M4 documented intentional, only DomainEvents emitted; `ReferralTokenPurgeService.purgeTerminalTokens` — hard-DELETE per VAWA, no audit row by design); only the `purgeExpiredHoldAttribution` emitter site needed the fix.
- **`NotificationService` SSE emitter cleanup race** (#179) — value-conditional cleanup via `ConcurrentHashMap.remove(key, value)`. Pre-fix the per-emitter `Runnable cleanup` closure called `emitters.remove(userId)` by KEY only. On reconnect, the previous emitter's `complete()` scheduled its `onCompletion` to fire async via Spring's DeferredResult lifecycle. If `register()` re-entered and put a new entry under the same key BEFORE that stale callback fired, the callback would still `remove(userId)` — evicting the newer entry. The next `pushNotification(userId, ...)` then silently no-op'd (entry == null path), the catch-up never delivered, and `SseNotificationIntegrationTest.sseCatchupDeliversUnreadNotifications` timed out at exactly 5.020s in CI. Memory `project_sse_catchup_severity_order_flake.md` had the wrong test name + wrong root-cause hypothesis (corrected post-fix). Regression test in `SseStabilityTest#test_staleCleanupCallback_doesNotEvictNewerEmitter` exercises the bug deterministically — no async timing dependency.

### Process

- **Rehearsal harness gates** (#180) — closes the v0.57.0 abort gap. Two new fail-fast gates in `scripts/deploy-rehearsal.sh`:
  - **Step 8.1 — `assert_version_match`**: `/api/v1/version` major.minor must equal `backend/pom.xml`'s `<version>` major.minor. If pom is not bumped on a release tag, the JAR ships with the prior version baked into MANIFEST.MF and the version endpoint silently lies (v0.57.0 cause #1).
  - **Step 8.2 — `assert_env_passthrough`**: parse FABT_* keys from the rehearsal compose's `backend.environment:` block, then `docker exec env` to assert each one reaches the running container. Catches the v0.57.0 cause #2 — adding a var to `.env.prod` without the corresponding `environment:` mapping (compose `--env-file` controls interpolation, not container env).
- **Rehearsal config drift backfill**: `FABT_PLATFORM_CONTACT_EMAIL` was missing from `deploy/rehearsal-prod-overlay.yml` AND `deploy/rehearsal.env.example`, even though it had been added to `~/fabt-secrets/docker-compose.prod.yml` during v0.57.1 recovery. The pre-fix rehearsal harness was rubber-stamping the same broken state we hit on prod. Now mirrored.
- **Memory correction**: `project_sse_catchup_severity_order_flake.md` rewritten with corrected ground-truth diagnosis (the 5-day-old memory cited the wrong test, leading to a wrong fix hypothesis). Lessons section added: stack traces from passing tests aren't failures; verify against current CI logs before acting.
- **Verification** — `make rehearse-deploy` validated end-to-end against this branch in two `REHEARSAL PASS` runs on 2026-05-10: (a) initial run before the renumber commit `45bb745` (gates fired under `8.6/8.7` labels — `/tmp/deploy-rehearsal-20260510-140105/`); (b) post-pom-bump re-run with renumbered labels firing as `Step 8.1` and `Step 8.2` (`/tmp/deploy-rehearsal-20260510-145518/`). All 10 steps + 13/15 Playwright smoke green in both runs (2 expected non-prod skips). Bash syntax + awk parser + version regex sanity-checked separately.

### Not changed

- **Flyway HWM**: V98. No new migrations.
- **Env vars**: no new FABT_* on prod. The `FABT_PLATFORM_CONTACT_EMAIL` mapping in `~/fabt-secrets/docker-compose.prod.yml` (added DURING the v0.57.0→v0.57.1 hotfix sequence on 2026-05-05 to recover from the abort, not before it) stays. Verified 2026-05-10 against VM: container has 22 FABT_* vars; the prod compose backend env block lists 14 explicit FABT_* keys (the others are derived from FABT_DB_* into SPRING_DATASOURCE_*).
- **Frontend bundle**: byte-identical to v0.57.1 (no `npm run build`). Container recreated only to refresh docker-network ARP per standard backend-rebuild matrix.
- **Static content** (`/var/www/findabed-docs/`): no scp step.
- **Compose chain**: same 4 files, same line counts, no edits.

### Operational impact

- After deploy, the `FabtPhaseBSystemTenantFallback` alert auto-resolves within ~30 min (one purge cycle on the 15-min `fixedDelay` schedule + alert's `for: 15m` clause).
- No data backfill; existing `RESERVATION_PII_PURGED` rows remain under `tenant_id = SYSTEM_TENANT_ID` (correct per design — platform-scope action).
- Rollback path: simple image-only retag to `v0.57.1-lastgood` (created at deploy §5.1). Forward-compatible — V98 schema is identical.

---

## [v0.57.1] — 2026-05-05 — Hotfix for v0.57.0 deploy abort

**Release class: hotfix.** No spec, no code, no migration changes vs v0.57.0. Backend rebuild required (pom.xml bump baked into MANIFEST.mf); frontend image retagged from v0.57.0 (bundle bytes identical).

The v0.57.0 deploy on 2026-05-05 ~11:21 UTC reached the `--force-recreate` step and produced two simultaneous post-deploy failures: the version endpoint reported `0.56` (the new code was running but the JAR's `Implementation-Version` was 0.56.0) and the new `FABT_PLATFORM_CONTACT_EMAIL` env var was absent inside the container. Site was rolled back to v0.56-lastgood images per runbook §7 within ~5 minutes (no user-visible breakage on the dynamic surface; static-site footers fell back to GitHub-Issues link as the documented degraded-but-safe state).

### Fixed

- **`backend/pom.xml` 0.56.0 → 0.57.1** (skipping 0.57.0 to avoid republishing the broken tag). The v0.57.0 §4 pre-deploy gate "pom.xml version bumped" was checklisted but never executed; cutting the v0.57.0 tag from a pom that still read 0.56.0 produced a JAR with the wrong version embedded in `META-INF/MANIFEST.MF` → `/api/v1/version` silently lied.
- **`~/fabt-secrets/docker-compose.prod.yml`** (operator-managed, NEVER in git): added `FABT_PLATFORM_CONTACT_EMAIL: ${FABT_PLATFORM_CONTACT_EMAIL}` line to the `backend.environment:` block, between `FABT_DEPLOYMENT_TIER` and `MANAGEMENT_SERVER_ADDRESS`. Compose `--env-file` only handles compose-file variable interpolation; container env-var injection requires explicit `KEY: ${KEY}` mappings under `environment:` (or an `env_file:` directive). Adding the var only to `.env.prod` was a silent no-op. The diff is preserved as `~/fabt-secrets/docker-compose.prod.yml.pre-platform-contact-email-20260505-113009`.

### Process gaps surfaced

- **Rehearsal harness blindspot.** `make rehearse-deploy` exercises the dev `docker-compose.yml` env block (which has no explicit `FABT_*` mappings — bind-by-default for the dev stack), so a new var added only to the prod `~/fabt-secrets/docker-compose.prod.yml` is not eligible for rehearsal verification at all. Rehearsal returned `REHEARSAL PASS — safe to tag` for v0.57.0 because backend started + smoke specs passed; the gap is that "started" is a strictly weaker assertion than "started with the new env var visible to application code". Captured in `feedback_rehearsal_must_test_new_env_vars.md`.
- **Pre-deploy §4 gate-as-checklist vs gate-as-runnable-command.** The pom.xml-bump gate is currently a `[ ]` operator-trust checkbox, not a command whose exit code blocks deploy. v0.57.1 follow-up: rewrite §4 gates to be runnable assertions.

### Operational impact

- Deploy abort + rollback was clean. Pre-deploy `pg_dump` backup at `~/fabt-backups/fabt-pre-v0.57.0-20260505-111649.dump` was untouched (no migration). Static-site footers were already serving the v0.57 markup with `/contact.js`; during the 5-minute v0.57 backend window + the rollback window, hydration silently fell back to the GitHub-Issues link (intended behavior — see runbook §5.0).
- Secret leak — operator inspection during diagnosis used `docker inspect ... .Config.Env` which dumps the whole container env, exposing `FABT_JWT_SECRET`, `FABT_DB_*_PASSWORD`, `FABT_ENCRYPTION_KEY` to the operator session log. Per `feedback_never_print_rendered_secrets.md`, those credentials are queued for rotation (not in this release; tracked separately).

### v0.57.1 deploy summary

- Tagged 2026-05-05 ~11:31 UTC at main HEAD `5a820b3`; release: https://github.com/ccradle/finding-a-bed-tonight/releases/tag/v0.57.1.
- Backend rebuilt + recreated from v0.57.1; frontend retagged from v0.57.0 (no bundle change).
- Post-deploy verification (added: explicit `docker exec env | grep FABT_PLATFORM_CONTACT_EMAIL` assertion BEFORE declaring success): version `0.57` ✓, env passthrough ✓, startup log "platform contact email configured: present" ✓, `/api/v1/public/contact-info` returns expected JSON with correct Cache-Control split ✓, all 14 static pages return ≥1 placeholder ✓, bot-UA email-leak scan clean ✓.
- Cloudflare Purge Everything completed post-deploy.

---

## [v0.57.0] — 2026-05-05 — Per-tenant + platform contact email (info-email-contact)

One openspec change ships in this release: `info-email-contact`. Backend rebuild + frontend rebuild + 14 modified static HTML pages (in the docs repo) + new `/contact.js` asset (also docs repo). **No Flyway migration** — Flyway HWM remains at `V98` (per-tenant email reuses the existing `tenant.config` JSONB column under a new `contact.email` sub-key). The deferred items from v0.56 (`issue-reporting-feedback` GH #67, `opsx-runbook-draft-skill`, `ci-runbook-consulted-check`) remain on the v0.57.1 / v0.57.2 backlog.

### info-email-contact

- **New env var `FABT_PLATFORM_CONTACT_EMAIL`** — read by Spring at startup via `application.yml` (`fabt.platform.contact-email: ${FABT_PLATFORM_CONTACT_EMAIL:}`), backed by `PlatformContactProperties` (`@ConfigurationProperties(prefix = "fabt.platform")`, no `@Email` / `@Validated` — startup does NOT fail on a malformed value). Empty/unset = "not configured" → public endpoint returns `platform.email: null` and the static-site footers fall back to the GitHub-Issues link (intentional degraded-but-safe state). The literal value is operator-managed in `~/fabt-secrets/.env.prod` and never appears in this repo (anti-bot-scrape posture: see CI guard below).
- **`PATCH /api/v1/admin/tenants/{tenantId}/contact-email`** — COC_ADMIN-scoped via `@PreAuthorize`, tenant-scoped via in-method check against the JWT tenant claim (cross-tenant attempts return **403** and emit a defense-in-depth audit row). Accepts `{ email: <RFC-5322-shape, ≤254 chars> | null | "" }` — both `null` and empty-string clear the per-tenant override and let the platform value take effect. Persists to `tenant.config.contact.email`. Emits a `TENANT_CONFIG_UPDATED` audit row capturing old + new email values for forensic trace (values are NOT masked at audit-write time; `audit_events` carries them as plaintext under JSONB `details`). No new `AuditEventType` enum value — reuses the existing v0.55 entry per the JSONB-key convention. **DV-policy gated**: returns `400` with `errorCode: tenant.contactEmail.dvPolicyForbidden` if the tenant has `dv_policy_enabled=true` (clearing always allowed, even DV-on). The DV-policy gate is enforced server-side; the admin UI mirrors it as a UX cue (input + Save button disabled). `DemoGuardFilter` (active under the `demo` profile) blocks all PATCH writes on `/admin/**`, so on the prod (`lite,demo,observability`) container this endpoint is operator-only via SSH-tunnel platform login — same posture as the v0.56 dv-policy and observability writes.
- **`GET /api/v1/public/contact-info`** — anonymous OR authenticated. Bucket4j rate limit 60 req/min keyed on `X-Real-IP` with fallback to `getRemoteAddr()` when the header is missing or blank (capacity / refill / cache-key spec in `application.yml`; Caffeine cache backing in `application.conf`). Response shape: authed → `{ platform: { email }, tenant: { slug, email } }`; unauthed → `{ platform: { email }, tenant: null }`. **Cache-Control split by auth state** — unauthed responses ship `Cache-Control: public, max-age=3600` + `ETag` (Cloudflare may cache); authed responses ship `Cache-Control: private, max-age=3600` + `Vary: Authorization` + `ETag` (browsers cache, shared caches must NOT). The split was added after spec-review caught a gap in an earlier draft that would have allowed Cloudflare's edge to serve one tenant's authenticated body to a different caller. Authed responses also enforce the v0.56 DV-policy read-side suppression — `tenant.email` returns `null` when the calling tenant has `dv_policy_enabled=true`.
- **New ArchUnit allowlist guard** — `PublicEndpointAllowlistTest` enumerates every controller method mapped under `/api/v1/public/**` and fails the build if a new one ships without explicit allowlist + reviewer sign-off. Closes the design-review concern that the public endpoint surface needs a hard gate against future expansion drift.
- **Structured error code registry expanded.** `org.fabt.shared.errors.ErrorCodes` (introduced in v0.56) gains `tenant.contactEmail.dvPolicyForbidden` and the per-field bean-validation codes the PATCH endpoint surfaces via `context.detail` (RFC-5322 shape rejection, ≤254-char rejection). Surfaced via `context.errorCode` / `context.detail` in 400 response bodies for client-parseable UX (frontend `parseContactEmailError` keys off these).
- **Frontend — login-page footer + admin Settings panel.** New `ContactInfoProvider` + `useContactInfo` hook hydrate the React app from the public endpoint at boot; the `LoginPage` footer renders the platform email (or GH-Issues fallback). New `ContactSettings.tsx` panel is the first card in the admin Settings tab — modal-confirm Save flow, RFC-5322 client-side shape validation, structured-error parsing via the extracted `parseContactEmailError` helper. Input + Save button are disabled when the tenant has `dv_policy_enabled=true` (mirroring the backend gate). The bundled `ApiError.context` parsing fix from v0.56 carries forward — the structured `tenant.contactEmail.dvPolicyForbidden` rejection surfaces as a localized inline message rather than a generic 400 toast.
- **Static-site contact-info hydration (docs repo).** New `/contact.js` asset deployed to `/var/www/findabed-docs/contact.js` (source lives in the docs repo, NOT this code repo) fetches `/api/v1/public/contact-info` and hydrates `<a class="contact-email" hidden>` placeholders to `mailto:` links. Lang-aware (EN/ES dictionary embedded; reads `document.documentElement.lang`). Falls back to the GH-Issues link with a `console.warn` on any fetch failure. **14 modified HTML pages** gain the canonical `<p class="footer-contact">` placeholder + `<noscript>` GH-fallback + `<script defer src="/contact.js"></script>` near `</body>`: `index.html`, `404.html`, `demo/index.html` + `dvindex.html` + `hmisindex.html` + `analyticsindex.html` + `reentry-story.html`, `demo/for-cities.html` + `for-coc-admins.html` + `for-coordinators.html` + `for-funders.html`, `demo/outreach-one-pager.html` + `pitch-briefs.html` + `shelter-onboarding.html`. **Audience-page CTA upgrades** ship in 5 of those pages (demo/for-cities + for-coc-admins + for-coordinators + for-funders + outreach-one-pager) — the existing CoC-admin email links and "contact us" prose now route through the same hydration path so the contact surface is unified.
- **CI guard `scripts/ci/check-contact-placeholder.sh` (docs repo).** Lives in the docs repo (NOT this code repo); runs on every push there. Five per-page assertions: (1) `class="contact-email"` placeholder present, (2) `aria-live="polite"` on the placeholder, (3) `<script defer src="/contact.js">` near `</body>`, (4) `<noscript>` block with GH-Issues fallback link, (5) **no literal `[A-Za-z0-9._%+-]+@findabed.org` anywhere in committed HTML/JS**. The fifth check is the anti-scrape primary defense (Cloudflare Email Address Obfuscation is the secondary; see `reference_cloudflare_email_obfuscation_dependency.md`). The guard is documented in the docs-repo README; a `--selftest` mode is on the v0.57.1 backlog.
- **Cloudflare posture unchanged.** Email Address Obfuscation remains `On` (defense-in-depth alongside the JS-injection primary). Bot Fight Mode unchanged. The new public endpoint flows through the existing zone — no new rules.
- **i18n.** 10 new EN keys covering the admin panel (input label + helper text + DV-policy-disabled tooltip + save success/error toasts) and the login-footer placeholder. ES counterparts are AI-synthetic (Claude with web-citation grounding, NOT a native speaker) per `feedback_truthfulness_above_all`; tracked at `reference_es_json_ai_synthetic_reviewed.md` for native-speaker review. Audience-page HTML CTAs are pure markup with English-only copy at this release; ES audience-page localization is a v0.57.1+ follow-up.
- **Tests.** Backend: 6 new test classes — `ContactEmailControllerTest` (12 cases incl. cross-tenant 403, DV-policy 400 with errorCode + count, RFC-5322 shape rejection, audit-row content), `ContactInfoControllerTest` (14 cases incl. unauthed-vs-authed cache headers, ETag round-trip, DV-suppression for authed callers on flag-on tenants), `ContactInfoControllerEmptyPlatformTest` (3 cases for the unset-env-var fallback), `PlatformContactPropertiesTest` (3 cases), `TenantContactEmailHelperTest` (11 cases for the read-side helper on `Tenant.readContactEmail(...)`), `PublicEndpointAllowlistTest` (ArchUnit). Frontend: new `ContactInfoContext.test.ts` (provider + `deriveContactInfoState` helper) and `ContactSettings.test.ts` (8 cases on `parseContactEmailError`). Playwright: new `e2e/playwright/tests/contact-info-static.spec.ts` covering JS-disabled (`<noscript>` fallback rendering) + lang-aware (`document.documentElement.lang` switching the dict) on root + for-cities + 404 pages.
- **Save-path coverage gap (disclosed).** `scripts/deploy-rehearsal.sh` does not exercise the contact-email PATCH end-to-end — the rehearsal stack lacks a tenant-JWT acquisition step, and `DemoGuardFilter` blocks the PATCH on the prod (`demo`-profile) container so a real-prod-call validation isn't possible from the rehearsal harness either. Save-path is unit-tested + integration-tested in the backend suite; a v0.57.1 follow-up extends the rehearsal to PATCH a throwaway contact-email + assert the audit row.
- **Deploy notes:** see `docs/oracle-update-notes-v0.57.0.md` (this repo) — ground-truthed runbook with the new env-var injection step, the static-content scp + Cloudflare Purge sequence, the empty-string sentinel for unset env, and the all-3-demo-tenants-are-DV-policy-on caveat (authed `/contact-info` curls return `tenant.email: null` post-deploy on every demo tenant; this is read-side suppression by design, not a bug).

---

## [v0.56.0] — 2026-05-04 — DV-policy tenant flag + platform-observability split

Two openspec changes ship in this release: `dv-policy-tenant-flag` (tenant-scoped acknowledgement that gates per-shelter DV writes) and `platform-observability-split` (move tenant-agnostic observability config from /admin to platform tier). Backend rebuild + frontend rebuild + two new Flyway migrations (V97, V98). The originally-planned `info-email-contact` + GH #67 items did not make this bundle and are deferred to a later release.

### dv-policy-tenant-flag

- **New tenant config key `dv_policy_enabled`** (boolean, default `false` on absent). Gates per-shelter `dv_shelter=true` writes via service-layer invariant in `ShelterService.create / update / activate`. Mirrors the v0.55 `features.reentryMode` JSONB-config pattern.
- **Flyway V97 backfill** (`V97__backfill_dv_policy_enabled.sql`): sets `dv_policy_enabled=true` on every tenant that already has at least one shelter with `dv_shelter=true` at migration time. Idempotent; safe to re-run. The 3 demo tenants all backfill (each seeds at least one DV shelter). `seed-data.sql` defensively also sets the key on `--fresh` reseeds.
- **`PATCH /api/v1/admin/tenants/{tenantId}/dv-policy`** — dedicated endpoint, COC_ADMIN-scoped + requires `dvAccess=true` (RLS coupling — see design D10). Tenant-scoping check fires before any DV-shelter inventory query so cross-tenant probes do not leak inventory state via timing or response data. Disable path (`true → false`) is forbidden while active DV shelters exist on the tenant; rejection includes a count of remaining DV shelters and emits a `TENANT_CONFIG_UPDATED` audit row with `outcome: "rejected"` (audit-first-then-throw ordering preserves the forensic record). Cross-tenant probe attempts also emit a defense-in-depth audit row with `rejection_code: "tenant.crossTenantAccess"`.
- **Structured error code registry** (`org.fabt.shared.errors.ErrorCodes` + `StructuredErrorException`). New convention introduced as part of this change; three codes registered (`tenant.dvPolicy.cannotDisableWhileDvSheltersExist`, `shelter.dvShelter.requiresDvPolicy`, `tenant.crossTenantAccess`). Surfaces via `context.errorCode` in 400 response bodies for client-parseable UX.
- **Admin UI**: new `DvPolicySettings.tsx` panel adjacent to `ReservationSettings` in admin Settings. Toggle with extra-confirm modal (distinct enable / disable copy). Disable-rejection error renders the count and links to the admin Shelters tab filtered to active DV shelters. No-optimistic-update (toggle does not flip until backend confirms).
- **i18n**: 13 new EN strings; 13 ES strings (AI-synthetic, marked for native-Spanish review at `reference_es_json_ai_synthetic_reviewed.md`).
- **Frontend bug fix bundled**: `ApiError` class now captures the backend `context` field (was `details` previously, but the backend always sent `context`; the field-name mismatch silently dropped structured error payloads for all 400 responses, not just dv-policy).
- **`ShelterImportService` 211 CSV import path**: per-row reject is preserved by the existing `try/catch` infrastructure — DV rows on flag-off tenants are reported per-row rather than failing the whole batch. Behavior locked in by a dedicated IT.
- **Tests**: 1489+ backend + 210+ Vitest, all green. Plus new dv-policy-specific coverage: 16 unit tests on the helper / service-write, 6 V97 migration IT scenarios (Riley's 4-tenant multi-state fixture), 10 controller IT scenarios (cross-tenant no-leak, audit-row content assertion, dvAccess gate), 10 ShelterService invariant scenarios, 3 211 import IT scenarios. Existing tests across 16+ classes were updated to enable the flag on test tenants — `TestAuthHelper.setupTestTenant` and `setupSecondaryTenant` default the flag to `true` (test fixtures represent operational CoCs; the flag-off case is exercised by raw-JDBC test setup in dedicated specs).
- **Deploy notes**: see `openspec/changes/dv-policy-tenant-flag/runbook-fragments.md` (in the docs repo) for the v0.56 oracle-update-notes input — pre-deploy backfill scope query, Flyway HWM transition (V96 → V97), `--fresh` behavior clarification, onboarding sequence for fresh CoCs, rollback policy.

### platform-observability-split

- **New `platform_config` singleton table** (`V98__platform_config.sql`). Houses 6 tenant-agnostic observability fields (prometheus_enabled, tracing_enabled, tracing_endpoint, monitor_stale_interval_minutes, monitor_dv_canary_interval_minutes, monitor_temperature_interval_minutes). Single-row invariant enforced by `platform_config_singleton` CHECK on a canonical UUID. Seeds default values matching the prior `@Scheduled` literal cadences (5/15/60 minutes) so behavior is identical immediately after migration.
- **`GET /api/v1/platform/observability`** (PLATFORM_OPERATOR + `@PlatformAdminOnly`) reads the platform config; **`PUT /api/v1/platform/observability`** (same + `X-Platform-Justification` header) writes a partial-merge update. Per-field audit emission (`PLATFORM_OBSERVABILITY_UPDATED` AuditEventType) with `field`, `old_value`, `new_value`, `value_changed`, `outcome=applied` payload. `SELECT … FOR UPDATE` row lock on the singleton row prevents lost updates under concurrent operator writes.
- **`PUT /api/v1/tenants/{id}/surge-threshold`** (COC_ADMIN, no platform-justification header). Replaces the broken-since-G-4.4 `PUT /api/v1/tenants/{id}/observability` for the one tenant-specific field (Fahrenheit threshold for surge activation). Validation `-50 ≤ threshold ≤ 150` with `tenant.surgeThreshold.outOfRange` error code; emits `TENANT_CONFIG_UPDATED` audit. Read-modify-write preserves sibling JSONB keys.
- **`OperationalMonitorService` rewired** (`SchedulingConfigurer` + `TaskScheduler` + dynamic `ScheduledFuture`). Replaces the literal `@Scheduled(fixedRate=…)` annotations so platform-operator interval changes take effect on the next reschedule cycle without a backend restart. Mirrors the existing `BatchJobScheduler` pattern.
- **`OperationalMonitorService.rescheduleFromConfig()`** is invoked from `PlatformObservabilityController` on every successful PUT that touches an interval field; non-interval fields skip the reschedule.
- **Removed**: `/admin#observability` tab. **Moved**: temperature threshold to `/admin#surge` (operator suggestion 2026-05-02 — surge thresholds belong alongside surge activation controls).
- **Frontend**: new `frontend/src/pages/admin/components/SurgeTemperatureSettings.tsx` (modal + inline-edit form for the threshold; mirrors the dv-policy parseTemperatureError extracted-helper pattern). Platform Operator Dashboard gains a new `'observability'` ActionCategory with 6 inline-edit cards via the new `frontend/src/pages/platform/components/ObservabilityActionCard.tsx` (toggle / number / url field types per W3C ARIA APG; bounded number inputs; URL inputs with placeholder hints; current-value display row; 2-step destructive confirm with operator justification textarea).
- **Accessibility**: PlatformActionCard switched from native `disabled` attribute to `aria-disabled="true"` + click guard. Per W3C ARIA APG (https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/#focusabilityofdisabledcontrols), keeping the button focusable lets a keyboard-only operator land on it and discover the disabled-state tooltip via screen reader; native `disabled` removes it from tab order entirely.
- **Tenant-list View card** wired to an inline TenantListPanel via `platformFetch` (carries the JWT). Replaces the prior `window.open` flow that stripped the JWT in a new tab.
- **Structured error code registry** extended: `platform.observability.intervalOutOfRange`, `platform.observability.tracingEndpointMalformed`, `platform.observability.fieldTypeMismatch`, `platform.observability.unknownField`, `tenant.surgeThreshold.outOfRange`. `parseObservabilityError` extracted helper covered by 10 Vitest cases.
- **i18n**: 4 new EN keys (`admin.observability.thresholdDescription`, `admin.observability.thresholdError`, `admin.observability.confirmTitle`, `admin.observability.confirmBody`) + 4 ES keys. ES additions are AI-synthetic (Claude with web-citation grounding, NOT a native speaker) per `feedback_truthfulness_above_all`; tracked at `reference_es_json_ai_synthetic_reviewed.md`.
- **Frontend bug fix**: `observability.spec.ts` cleanup-logic bug where `if (wasEnabled) PUT true` skipped the restore branch when `wasEnabled === false`, polluting dev DB on first run. Fixed to unconditional `PUT { tracing_enabled: wasEnabled }`.
- **Tests**: 1538/1538 backend (13 new `PlatformObservabilityControllerTest` IT scenarios + 10 new `TemperatureThresholdControllerTest` scenarios incl. COORDINATOR/OUTREACH forbidden, audit row content assertion, sibling-key preservation; updated `PlatformConfigServiceIntegrationTest` for new error codes; `TenantPathGuardIntegrationTest` expects 404 for cross-tenant `/surge-threshold`); 228/228 Vitest (10 new `ObservabilityActionCard.test.ts` + 8 new `SurgeTemperatureSettings.test.ts`); 32/32 Playwright (16 dashboard / inline-edit + 16 regression — `platform-dashboard-inline-flows.spec.ts` is new; existing `platform-ui-dashboard.spec.ts`, `platform-training-walkthrough.spec.ts`, `observability.spec.ts` updated for `aria-disabled` and the new endpoint surface).
- **BREAKING (operator-facing)**: COC_ADMINs lose write access to the 6 platform-wide observability fields. They never reliably had write access (G-4.4 broke it; the UI was visible but every save 400'd), but the surfaced UI is gone now and the endpoint stays PLATFORM_OPERATOR-only. Operators looking for "where do I configure tracing?" should use the Platform Operator Dashboard (requires platform login + justification).
- **Deploy notes**: V98 is additive (singleton table seeded with prior literal defaults). The pre-existing per-tenant `tenant.config.observability.*` JSONB keys remain readable for one release cycle (design D3 backward-read); a v0.58+ Flyway migration drops them once prod observability confirms zero reads. Service rollback (revert the JAR) is fully safe — old code reads from per-tenant config which still exists.

---

## [v0.55.1] — 2026-05-01 — v0.55.0 follow-up (ops-only release)

**Release class: ops-only.** No DB migration. No backend image rebuild.
Frontend bundle + static-content + test-suite + documentation only.
Backend `0.55.0` JAR continues to run unchanged in production. Flyway
HWM remains at `V96` (no new migrations).

This release ships the v0.55.1 carryover items the
`reentry-release-readiness` warroom (Round 5 consensus 2026-04-30)
elected to defer out of v0.55.0.

### Tests

- **HMIS contract test (O1).** New `HmisPushContractTest.java` asserts
  hold-attribution PII columns (`held_for_client_name_encrypted`,
  `held_for_client_dob_encrypted`, `hold_notes_encrypted`) and PII field
  names (`heldForClient*`, `clientName`, `clientDob`, `holdNotes`)
  are absent from HMIS push payloads regardless of the tenant
  `features.reentryMode` flag state. Closes the warroom-flagged gap that
  doc claims (`hmisindex.html`, AsyncAPI scope sentence) had no
  automated assertion behind them.
- **Screen-reader probe scope-fix (T1).** `screen-reader.spec.ts:65`
  ("freshness badges announce status text") now scopes the virtual
  screen-reader probe to the search-results region landmark via a
  tiered selector (`[data-testid="search-results-region"]` →
  `[role="region"][aria-label]` → `<main>` → body) and asserts ≥3
  distinct freshness-badge announcements (was ≥1). The §10 page
  expansion (shelter-type chips + county dropdown + advanced-filters +
  accepts-felonies toggle) had pushed the badges past the prior
  100-step probe window. Scoping to the results region also better
  reflects how AT users navigate — by landmark, not sequentially
  through filters.
- **WCAG VPAT verification split (T2).** `wcag-vpat-verification.spec.ts`
  single 3-page color-contrast test split into 3 per-page tests
  (outreach + admin + coordinator) via the extracted
  `assertColorContrastForPage(page, pagePath)` helper. Each test fits
  the 30s budget and produces cleaner per-page failure attribution.

### Frontend

- **Search-results landmark (B1).** `OutreachSearch.tsx` results map is
  now wrapped in `<div role="region" aria-label={search.resultsRegion}
  data-testid="search-results-region">`. Adds a navigable landmark for
  screen-reader users (aligns with WAI-ARIA APG region pattern) and
  provides the stable `data-testid` for the T1 probe scoping. New i18n
  key `search.resultsRegion` ("Search results" / "Resultados de
  búsqueda").

### Localization

- **Spanish review revisions (D2 — partial).** Three reentry keys
  revised based on AI-synthetic linguistic review with web-citation
  grounding:
  - `hold.help.clientDob`: `solo` → `únicamente` (formal register more
    appropriate for a privacy/legal disclosure).
  - `hold.help.notes`: `del navegador` → `del navegador de servicios`
    (clarifies role; bare `navegador` more naturally reads as a web
    browser in service-delivery contexts).
  - `shelter.eligibility.notes.help`: `extensión` → `alcance comunitario`
    (closer to the `community outreach` source meaning; `extensión`
    is more typical of agricultural-extension contexts).
- One key (`hold.help.clientName`'s `navegador de servicios`)
  flagged borderline for future native-speaker review (see Truthfulness
  disclosure below). Web search surfaced `navegador de pacientes`,
  `enlace comunitario`, and `asesor` as stronger pan-Latin alternatives.
  Re-revising on uncertain ground compounds error, so the flag rolls
  forward to v0.55.2+ as an option (not a gate).

### Documentation / Demo polish

- **Demo capture script (D3).** `demo/capture.sh` now enumerates all
  10 capture specs explicitly in a canonical array, accepts a
  positional filter argument (run only matching specs), defaults
  `BASE_URL=http://localhost:8081` (nginx), and adds `--nginx` health
  check guidance.
- **Dark-mode screenshots (S1).** Re-captured `dark-search.png`,
  `dark-admin.png`, and `dark-coordinator.png` against the post-§11
  hold-dialog reshape and §16.C frontend reentry-mode gates.

### Accessibility

- **Walkthrough semantic markup (S2).** `demo/dvindex.html` 7
  `<div class="card">` walkthrough steps promoted to `<li class="card">`
  wrapped in 3 `<ol class="walkthrough-steps" role="list" start="N">`
  blocks (W3C HTML spec + MDN: numbered procedural steps are an
  ordered list, not `<article>` content). Adds list-style CSS reset
  to keep the existing card visual treatment.

### Truthfulness disclosure

This release contains a Spanish localization review pass that was
performed by an AI assistant (Claude playing the synthetic "Maria"
linguistic-review persona, with web-search-grounded research and
per-key citations to RAE / Linguee / formal-register guidance), **NOT
by a native Spanish speaker**. The review applied an 8-dimension
analytical framework (formal register fit, role-noun precision,
preposition naturalness, dialectal neutrality, technical-vs-everyday
register, ambiguity, idiomatic strength, source-meaning fidelity) to
each of the 5 reentry keys, revised 3 keys, and flagged 1 key as
borderline pending future native-speaker review. The audit document
(`openspec/changes/archive/2026-05-01-v0-55-1-followup/audit/synthetic-maria-pass.md`)
contains per-key reasoning and citations. AI-synthetic linguistic
review is functionally useful for catching obvious word-choice issues
but does not match real-native review on nuance, regional register,
or community-specific terminology. The remaining 5 reentry
keys plus the revised 3 should receive a real-native-speaker review
pass when one becomes available. Tracked in
`project_v055_1_backlog.md` D2 as an option (not a gate) for v0.55.2+.

### Deploy notes

- Single-service force-recreate: only `fabt-frontend` was rebuilt and
  recreated on the VM (Created 2026-05-01 ~20:49 UTC). Backend,
  postgres, and observability stack untouched.
- Static-content scp: 1 HTML (`demo/dvindex.html` for S2) + 3 PNG
  (`dark-*.png` for S1) to `/var/www/findabed-docs/`.
- Cloudflare Purge Everything executed by operator post-deploy
  (1-2 min refill).
- Smoke gate: 14/15 pass + 1 retry-success on test 14 (Pamlico Sound
  admin tenant-scoped login — known prod rate-limit flake; not a
  v0.55.1 regression).

### Known carryover (v0.55.2+)

- Real-native-speaker Spanish review pass on the 5 reentry keys
  (option, not gate)
- §13.D detail-endpoint refinement (defer until opt-in tenant
  accumulates read-traffic patterns warranting it)
- §11.5a mobile + a11y multi-viewport Playwright (significant separate
  scope)
- §13.C.3 >10K-row purge load-style test (Testcontainers volume cost)
- §13.A.4 audit-attribution refinement (optional; design-correct as-is)
- 7-test pre-existing flake long-tail triage
- `<div class="section-divider">` → `<h2>` on `demo/index.html`
  (lower-priority semantic-markup cleanup)

---

## [v0.55.0] — 2026-05-01 — transitional-reentry-support (slice 4) + reentry-release-readiness

Backend JAR `0.54.0 -> 0.55.0`. Flyway HWM advances `V90 -> V96`
(six migrations, ground-truthed against `flyway_schema_history`):

- **V91** `shelter_type_county_and_reentry_flag` — adds `shelter_type`
  VARCHAR (default `EMERGENCY`) + indexed `county` VARCHAR to `shelter`,
  backfills `shelter_type='DV'` for `dvShelter=true` rows, adds
  `shelter_dv_implies_dv_type` CHECK constraint, and seeds the
  `features.reentryMode` key (default `false`) into existing
  `tenant.config` rows.
- **V92** `eligibility_criteria_jsonb` — adds `eligibility_criteria`
  JSONB column to `shelter_constraints` plus a GIN index for the
  search-time evaluator path.
- **V93** `reservation_pii_encrypted` — adds the three
  `held_for_client_*_encrypted` columns to `reservation` and extends
  `tenant_dek.purpose` to include `RESERVATION_PII` (purpose-keyed
  per-tenant DEK family).
- **V94** `shelter_requires_verification_call` — adds the
  `requires_verification_call` BOOLEAN column to `shelter` (default
  `false`); used by `AcceptsFeloniesEvaluator` branch (c) for the
  any-null inclusion decision.
- **V95** `seed_reentry_demo_shelters_east_west` — inserts demo
  reentry shelters into `dev-coc-east` (Onslow Womens Reentry,
  Beaufort Reentry Annex) and `dev-coc-west` (Henderson Reentry House)
  with realistic `eligibility_criteria`, county values, and
  coordinator_assignment rows.
- **V96** `seed_third_reentry_shelter_east` — adds a third reentry
  shelter to `dev-coc-east` to support the §7.1 reentry-06
  empty-state capture path (TRANSITIONAL + Buncombe + accepts-felonies
  → 0 results because Mountain View Transitional has no eligibility
  data, triggering the §8/§9 H4 empty-state banner).

No breaking API changes. All migrations are additive and forward-
compatible with v0.54 backend code.

### Privacy / Security

v0.55 introduces an **opt-in** PII collection capability on non-DV navigator holds. When a navigator places a third-party hold, they may optionally enter a client name, date of birth, and free-text notes — used by the shelter coordinator to identify the client at intake. These three fields are encrypted at rest with a per-tenant data-encryption key (`tenant_dek.purpose='RESERVATION_PII'`, V93) and erased automatically **no later than 25 hours** after the hold reaches a terminal status (CANCELLED / CONFIRMED / EXPIRED). The DV referral path is unchanged and continues to use the opaque-token zero-PII model — the V91 `shelter_dv_implies_dv_type` CHECK constraint enforces structural separation. Operators evaluating v0.55 should review the updated `docs/government-adoption-guide.md` and `docs/hospital-privacy-summary.md` (two-column data-path table) before exposing the new capability to navigators. The Prometheus metric proving the 25-hour purge SLA at scale is **not yet wired** in v0.55 (tracked for v0.56, target Q2-2026); operator log-parse + audit-event-count fallback is documented in `docs/security/compliance-posture-matrix.md` "Hold-attribution PII (v0.55+)" section and `docs/oracle-update-notes-v0.55.0.md` §6.5.

Reentry-specific UI (advanced filters, eligibility section, hold-attribution PII fields, coordinator dashboard PII display) is now gated behind the `features.reentryMode` tenant configuration flag; default off. Tenants must affirmatively opt in by setting `tenant.config.features.reentryMode = true`. The gate has two layers: (a) the API serialization layer strips the three PII fields from `ReservationResponse` for tenants without the flag (defense-in-depth — even a frontend regression cannot leak PII over the API), and (b) four frontend conditional renders hide the reentry surfaces (UX polish). Token-TTL caveat: flag changes propagate at the next access-token refresh (15-min bound), not instantly. See `docs/operations/reentry-mode-user-guide.md` §1 for operator guidance and `openspec/changes/reentry-release-readiness/design.md` D14 for the design rationale.

### Added

- **Shelter type taxonomy.** New `shelter_type` column on `shelter`
  with values EMERGENCY (default), TRANSITIONAL, REENTRY_TRANSITIONAL,
  DV, OVERFLOW. V91 backfills `shelter_type='DV'` for every existing
  `dv_shelter=true` row and adds a `shelter_dv_implies_dv_type` CHECK
  constraint so the two flags can never diverge.
- **County metadata + tenant active_counties.** `shelter.county`
  nullable column (no DB enum per design D3); `tenant.config.active_counties`
  drives the COC_ADMIN-curated dropdown via the new
  `GET /api/v1/active-counties` endpoint.
- **Eligibility criteria.** `shelter_constraints.eligibility_criteria`
  JSONB carries `criminal_record_policy` (with `accepts_felonies`
  tri-state + `offense_types` blocklist), `vawa_protections_apply`
  flag, `program_requirements` tag list, and `intake_hours`. New
  `<EligibilityCriteriaSection>` (admin write) and
  `<EligibilityCriteriaDisplay>` (outreach read) surface these fields
  with empty-state placeholders. The `<CriminalRecordPolicyDisclaimer>`
  must co-render alongside any criminal_record fields — enforced by a
  CI guard at `scripts/ci/check-criminal-record-disclaimer-co-rendering.sh`.
- **Search filters.** Outreach search advanced-filters `<details>`
  exposes shelter-type chips, a county dropdown, and a tri-state
  accepts-felonies toggle. Empty-state banner when filters return no
  matches.
- **Navigator hold dialog.** New modal at hold-creation time accepts
  optional client attribution (name + DOB + notes) inside a collapsed
  `<details>` section. Confirm auto-focused so a routine
  no-attribution hold remains a single-keystroke flow. Privacy note
  renders inside the open details (operator sees the privacy posture
  at the moment they decide whether to enter PII). DOB validation:
  HTML5 min/max + JS guard (1900-01-01 floor, future blocked) + 400
  surface from the backend service-layer floor.
- **Coordinator hold-list.** Per-hold rows on the coordinator dashboard
  surface populationType + remaining-time countdown + the optional
  `heldForClientName` (label + value rendered ONLY when name is present;
  omitted entirely when null — never "N/A" or empty).
- **Hold attribution PII purge.** Spring Batch job nulls the
  `held_for_client_name`, `held_for_client_dob`, `hold_notes`
  ciphertext columns 24h after a reservation expires, preserving the
  rest of the row for analytics. Crypto-shred via the existing
  `tenant_dek` family with the new `RESERVATION_PII` `KeyPurpose`.
- **Bed Hold Duration admin panel** (always-visible at top of Admin
  page, above the tab bar). Range 30-480 minutes; toast confirms
  with the saved value; load-failed banner disables Save when the
  GET fails so a default-value cannot overwrite the server value.
  Wired to the dedicated `PATCH /api/v1/admin/tenants/{id}/hold-duration`
  endpoint that emits a `TENANT_CONFIG_UPDATED` audit row and enforces
  tenant-scoping (a COC_ADMIN of tenant A cannot modify tenant B's
  config even with B's UUID).
- **Read-side DTOs.** `ShelterResponse`, `BedSearchResult` carry
  `shelterType`, `county`, `requiresVerificationCall`. Search-result
  cards display these.

### Fixed

- **Latent G-4.4 SecurityConfig gap (TenantConfigController).**
  Catch-all URL rule `/api/v1/tenants/**` short-circuited the
  controller's `@PreAuthorize("hasRole('COC_ADMIN')")`; COC_ADMIN
  reading their own tenant's config got 403. Added a more-specific
  rule `/api/v1/tenants/*/config` -> COC_ADMIN before the catch-all.
  Regression test in `TenantConfigEndpointTest` (5 cases) prevents
  silent re-drift. Symptom was masked on prod by `DemoGuardFilter`
  blocking hold-duration save anyway, so no separate hotfix.
- **JsonString wire format on shelter create.** Backend
  `ShelterConstraintsDto.eligibilityCriteria` is a `JsonString`
  wrapper that Jackson can serialize via `@JsonValue` but cannot
  deserialize from an object literal. Frontend now JSON.stringify's
  on write to mirror the read-side wire format. Caught by §14
  E2E setup which had to stringify in its API helper.

### Tests

- Backend: 1399/1399 GREEN (1394 baseline + 5 new
  `TenantConfigEndpointTest`).
- Playwright E2E: 11/11 GREEN against `BASE_URL=http://localhost:8081`
  (`reentry-search-filters.spec.ts`, `reentry-eligibility-display.spec.ts`,
  `reentry-hold-dialog.spec.ts`, `reentry-integrated-navigator.spec.ts`).
  All tests create their own data via API per `feedback_isolated_test_data.md`.
- CI guard: 71/71 file co-rendering check (criminal record disclaimer).
- Frontend: `npm run build` clean.

---

## [v0.54.0] — 2026-04-28 — Phase F F-11: platform-operator UI

Backend JAR `0.53.0 → 0.54.0`. Flyway HWM advances `V89 → V90`.
Operator action required: review `docs/oracle-update-notes-v0.54.0.md`
for the two-stage deploy procedure (Stage A flag-off cold deploy →
Stage B flag-flip activation) and the SSH-tunnel access pattern for
`/platform/*`.

### Added

- **Platform-operator SPA at `/platform/*`** (login, MFA enroll, MFA
  verify, dashboard) gated by `VITE_PLATFORM_UI_ENABLED` build-time
  flag. When the flag is `false`, all platform chunks are removed from
  the bundle by Rollup tree-shake — verified by
  `frontend/scripts/verify-platform-chunk-tree-shake.sh` in CI.
  Concrete rollback is a one-step rebuild + redeploy of the frontend
  container (~6 min RTO, no DB or backend rollback required).

- **Backend `GET /api/v1/auth/platform/me`** — returns
  `{id, email, mfaEnabled, lastLoginAt, mfaEnrolledAt, backupCodesRemaining}`
  for an MFA-verified platform JWT. Backed by V90 SECURITY DEFINER
  function `platform_user_get_me`. Wrong-scope (mfa-setup) tokens get
  403 via `PlatformScopeMismatchException`.

- **Backend `POST /api/v1/auth/platform/logout`** — server-side no-op
  (returns 204) for SPA wipes-sessionStorage cleanup. Operator
  logout does not mutate `last_login_at`.

- **V90 migration** adds `platform_user_record_failure_with_state`
  function returning `(now_locked, account_locked, attempts_used)`
  so the SPA can render MFA-verify failure copy with the
  attempts-remaining count without separate round-trips.

- **New Prometheus counter `fabt.platform.mfa.verify{outcome}`**
  (success | failure) — drives the new `FabtPlatformMfaFailureSpike`
  warning alert (rate > 1/min sustained 5 min). Companion alert
  `FabtPlatformBackend5xx` (critical) fires on any 5xx response from
  `/api/v1/auth/platform/*`. Both rules in
  `deploy/prometheus/f11-platform-operator-ui.rules.yml`. Existing
  G-4.5 `FabtPlatformUserLockedOut` (info) covers the
  spec'd `PlatformLockoutTriggered` alert (consolidation per F11
  design D14 — single lockouts auto-clear via cron + manual unlock,
  not page-grade).

- **Persistent platform-operator banner** across `/platform/*` —
  burnt-orange `#C2410C` (5.4:1 contrast on white text), masked
  operator email (`p***@dev.fabt.org` per operator decision 9.2),
  per-second 15-min countdown (amber ≤2min, red ≤30s), best-effort
  POST-then-clear logout button, anonymized-row force-logout via
  `/me` 410.

- **Action-card dashboard** driven by config (`platformActions.ts`).
  v0.54 ships every tenant-lifecycle card (incl. `tenant-list`)
  flag-gated to disabled-with-tooltip via
  `fabt.tenant.lifecycle.enabled=false` (per design D3 — render
  disabled, not hidden). Two enabled cards: System Health and
  Platform Version (both `permitAll` endpoints, both open in a new
  tab). Backup-codes badge carries a non-color text-urgency label
  (Healthy / Low / Critical) per WCAG 1.4.1.

### Documentation

- `docs/operations/platform-operator-user-guide.md` — operator
  onboarding, daily-login, lost-phone recovery, escalation tree.
- `docs/observability/platform-admin-monitoring.md` extended with
  the new MFA-verify counter + alerts + Panel 6a/6b PromQL.
- `docs/oracle-update-notes-v0.54.0.md` — two-stage deploy
  runbook with concrete rollback recipe.

### Verification

- Backend: 1294/1294 (was 1285 baseline + 9 new across V90 IT).
- Frontend vitest: 195/195 (was 185 + 10 across new
  PlatformMetadataContext / ConfirmActionModal predicate /
  isPlatformAuthFlowPath suites).
- Playwright: 54 new platform-operator-UI tests across 8 specs
  (5 banner + 8 routing + 5 mfa-verify-errors + 8 dashboard +
  12 a11y+CSP + 6 screenshot-capture + 5 mfa-enroll +
  5 print-codes), plus 1 manual training walkthrough spec
  (CI-skipped, operator-rehearsal tool). All 54 GREEN against
  `./dev-start.sh` + nginx@8081.
- Real bugs caught + fixed during axe sweep:
  `PlatformActionCard` opacity-on-disabled blended text-secondary to
  3.25:1 contrast (fixed by removing opacity, relying on disabled
  button + tooltip + cursor); `PlatformMfaVerify` locked-input
  carried the symmetric anti-pattern (fixed defensively).

---

## [v0.53.0] — 2026-04-26 — Phase G-4: platform admin split + access log + lifecycle REST

Backend JAR `0.52.0 → 0.53.0`. Flyway HWM advances `V85 → V89` (V87 + V88 + V89).
Operator action required: review `docs/oracle-update-notes-v0.53.0.md` for the
customer-comms note about PLATFORM_ADMIN deprecation + the new platform-operator
login flow + the §5.10 bootstrap-operator activation procedure.

### Changed (BREAKING for fresh-token issuance, NOT for existing JWTs)

- **PLATFORM_ADMIN role deprecated** (`Role.java` `@Deprecated(forRemoval=true,
  since="0.53.0")`). V87 backfills `COC_ADMIN` onto every existing app_user
  whose roles array contained `PLATFORM_ADMIN`, so existing operator
  accounts continue to work for tenant-scoped admin tasks (user management,
  shelter management, OAuth2 provider config, API keys, TOTP admin
  endpoints). The PLATFORM_ADMIN value is preserved in the enum for the
  deprecation window so legacy JWTs still parse; cleanup release will
  remove the value entirely. New ArchUnit rule
  `NoPlatformAdminPreauthorizeTest` prevents re-introduction of the role
  in `@PreAuthorize` expressions on controller methods.

- **Tenant-lifecycle endpoints + per-tenant JWT key rotation + OAuth2
  test-connection + batch-job control require PLATFORM_OPERATOR + MFA**.
  These actions previously accepted any PLATFORM_ADMIN-bearing JWT; they
  now require a separate platform-operator login at
  `POST /api/v1/auth/platform/login` (different identity table, different
  JWT issuer, mandatory TOTP). Activation runbook in
  `docs/oracle-update-notes-v0.53.0.md`. Existing tenant operators do NOT
  lose tenant-scoped capability (V87 backfill grants COC_ADMIN); only the
  cross-tenant / platform-action surface moves behind the new role.

- **HMIS push (`POST /api/v1/hmis/push`) — F16 mitigation.** Endpoint
  remains COC_ADMIN-only (tenant-scoped). NEW: requires
  `X-Confirm-HMIS-Push: CONFIRM` header to prevent accidental triggers
  (mirrors the X-Confirm-Policy-Change pattern). Each push writes a
  per-tenant `HMIS_EXPORT_TRIGGERED` audit_event row capturing actor
  identity + vendor type list + outbox entry count. Replaces the
  G-4.3 platform_admin_access_log audit trail that was attached during
  the brief @PlatformAdminOnly migration window. Pre-G-4.3 baseline
  required PLATFORM_ADMIN; the V87 backfill broadened that to COC_ADMIN —
  operators with COC_ADMIN-only roles (no historical PLATFORM_ADMIN) are
  now authorized to push. Audit chain captures the actor for review.
  F14 captures the future cross-tenant operator-driven endpoint at
  `POST /api/v1/admin/tenants/{id}/hmis/push` (deferred post-v0.53).

### Added

- **`platform_user` schema (V87)** — separate identity table for platform
  operators. iss=`fabt-platform` JWT distinct from tenant JWTs. Bootstrap
  row at id `00000000-0000-0000-0000-000000000fab` is inserted locked
  with no credentials; activate via fabt-cli + manual UPDATE.

- **`platform_user_lockout_columns` (V88)** — per-account 5-fail TOTP
  lockout with 15-minute auto-unlock cron. Failed attempts tracked as a
  rolling timestamp array; threshold trip flips `account_locked=true`.
  V88 SECURITY DEFINER functions enforce REVOKE on platform_user.

- **`platform_admin_access_log` (V89)** — append-only audit table for
  every `@PlatformAdminOnly` controller method invocation. Captures
  operator id, action, justification (operator-asserted text), request
  fingerprint, and links to a chained `audit_event` row.

- **`@PlatformAdminOnly` AOP aspect** with `JustificationValidationFilter`
  + `MFA_VERIFIED` authority check. Defense-in-depth: even if a tenant
  JWT somehow has PLATFORM_OPERATOR in its roles array, the aspect
  rejects without the platform-JWT-only `MFA_VERIFIED` authority.

- **`HMIS_EXPORT_TRIGGERED` audit event type** (tenant-scoped) — captures
  COC_ADMIN-driven HMIS pushes per the F16 mitigation above.

- **`TestPlatformUnlockController`** (`@Profile("dev | test")`) at
  `POST /api/v1/test/platform/unlock-expired` for E2E lockout-spec
  cleanup. ArchUnit rule `TestControllerProfileGuardTest` enforces the
  profile gate on every `Test*Controller`.

### Added — G-4.5 demo expansion + DV defenses + accessibility + monitoring

- **Multi-tenant demo seed** — `seed-data.sql` expanded from one
  `dev-coc` tenant + 5 users to three CoC tenants (`dev-coc`,
  `dev-coc-west`, `dev-coc-east`) × 6 roles each = 17 demo users.
  Each tenant has two CoC Admins, one Outreach Worker, one DV
  Coordinator, and one DV Outreach Worker. All passwords `admin123`.
  Try-It-Live matrix on findabed.org main page + demo/index.html
  documents the full grid with semantic `<table>` + `<caption>`.

- **DV referral abuse defenses** (5 layers around
  `POST /api/v1/dv-referrals`):
  - Bucket4j per-IP throttle: 5 creates per source IP per hour
    (`rate-limit-dv-referral-create`); reads X-Real-IP header so the
    bucket keys on the actual client IP behind nginx, not nginx's
    container IP. New shared `ClientIpResolver` utility used here +
    by the §6.8 Prometheus counter.
  - `DvReferralCrossSiteFilter` — rejects 403 on
    `Sec-Fetch-Site: cross-site`; allows same-origin / same-site /
    none / absent. Documented as "raise abuse cost slightly", not
    "block abuse" (bypassable by non-browser clients).
  - `fabt.dv.referrals.created{source_ip}` counter +
    `FabtDvReferralBurstFromSingleIp` Prometheus alert (rate >10/min
    sustained 2 min). Cardinality nuance captured as F22.
  - `dvReferralDemoCleanup` batch job (`@Profile("demo")`, every
    6h): deletes PENDING DV referrals >48h old from tenants with
    slug starting `dev-`. Per-tenant
    `DV_REFERRAL_DEMO_CLEANUP` audit row.
  - `docs/security/dv-incident-response.md` operator triage
    runbook with FORCE-RLS-aware psql queries + 7-step tabletop.

- **Accessibility refinements** on platform-operator MFA flows:
  - TOTP inputs (LoginPage + TotpEnrollmentPage):
    `autoComplete="one-time-code"` for mobile autofill,
    `pattern="[0-9]{6}"` for constraint validation, proper
    `<label>`/`aria-labelledby` association.
  - QR canvas wrapped with `role="img"` + `aria-label`; manual-entry
    secret + keyboard-accessible Copy button via `<details>` disclosure.
  - Backup codes rebuilt as semantic `<ol>` with `<h2>` heading,
    per-code Copy buttons, new Print button, `@media print` rule
    rendering codes at 18pt black-on-white.
  - LoginPage error region: `role="alert"` + `aria-atomic="true"`
    always rendered (fixes display:none AX-tree fragility);
    lockout messages now announce reliably.
  - Try-It-Live `<table>` carries `<caption>` describing the
    multi-tenant matrix purpose for sighted + assistive users.

- **Platform-admin monitoring** (G-4.5 §6.17–§6.19):
  - `fabt.platform.login.failures{reason}` counter (4 reasons:
    bad_email / locked / bad_password / mfa_disabled) →
    `FabtPlatformLoginFailureBurst` warning alert.
  - `fabt.platform.user.locked_out` counter (transition only) →
    `FabtPlatformUserLockedOut` info alert.
  - `fabt.platform.action.without_justification{action}` counter +
    aspect-side defense-in-depth check that throws AccessDeniedException
    if the X-Platform-Justification header is missing →
    `FabtPlatformActionWithoutJustification` critical alert.
  - All rules in `deploy/prometheus/phase-g-platform-admin.rules.yml`
    with `env="prod"` matchers so CI runs don't false-page.
  - SLF4J MDC marker `platform_action=true` on every
    `@PlatformAdminOnly` aspect log line + the V88 lockout audit-failure
    error path; SOC log filters can isolate the platform-action surface.
  - `docs/observability/platform-admin-monitoring.md` documents what
    v0.53 emits + 6 Grafana panel sketches for Phase H+.

### Added — G-4.6 TenantLifecycleController REST endpoints

- 4 new platform-operator REST endpoints over the existing
  `TenantLifecycleService` (which has shipped since v0.51 but had no
  HTTP surface — operators previously invoked lifecycle actions via psql
  against the DB owner, breaking the audit posture):
  - `POST /api/v1/tenants/{id}/suspend` — ACTIVE → SUSPENDED + bumps
    JWT key generation + deactivates all API keys
  - `POST /api/v1/tenants/{id}/unsuspend` — SUSPENDED → ACTIVE
    (intentionally asymmetric — neither re-rotates JWT keys nor
    re-activates API keys, per Decision 11 post-compromise hygiene)
  - `POST /api/v1/tenants/{id}/offboard` — ACTIVE-or-SUSPENDED →
    OFFBOARDING + generates GDPR-Art-20 export receipt URI
  - `DELETE /api/v1/tenants/{id}` — ARCHIVED → DELETED, fires the
    Phase F crypto-shred CASCADE (22 FKs including `tenant_dek`)
- All 4 endpoints carry the full platform-operator authority stack:
  `@PreAuthorize("PLATFORM_OPERATOR")` + `@PlatformAdminOnly` aspect
  (commits PAL row + chained AE row pre-proceed per Decision 11) +
  `X-Platform-Justification` header (≥10 chars, validated by
  `JustificationValidationFilter`) + MFA-verified-JWT requirement.
  State-capture allowlist limited to `slug, name, state, archived_at`.
- Gated behind `fabt.tenant.lifecycle.enabled` (default false until
  G-4.6 promotion) — same flag that gates the underlying service.
- New `TenantLifecycleExceptionAdvice` with `@Order(HIGHEST_PRECEDENCE)`
  maps `IllegalStateTransitionException` → 409, `TenantStateGuardException`
  → 404 (read) / 503 (write) per the existing D3 no-existence-leak
  pattern. Order is load-bearing — without it the global catch-all
  `Exception` handler wins and FSM rejections surface as 500.
- `PlatformAdminLogger.resolveActionTenantId` now WARNs + bumps a new
  `fabt.platform.audit.tenant_id_fallback{action=...}` Counter when a
  tenant-scoped action falls back to SYSTEM_TENANT_ID due to a
  controller missing a `tenantId` UUID parameter. Steady-state value
  should be 0 — any non-zero rate indicates a controller misconfigured
  the path-variable name and is silently miswriting AE chains.
  Operators should add a `>0` alert rule.

### Changed — G-4.5 user-facing role labels (post-G-4.4)

- Demo + onboarding pages updated from "Platform Admin" → "CoC Admin"
  for actions that map to the COC_ADMIN role under G-4.4. Affects
  `index.html`, `demo/index.html`, `demo/hmisindex.html`,
  `demo/shelter-onboarding.html`,
  `docs/training/admin-onboarding-checklist.html`, and
  `demo/shelter-edit-walkthrough.md`. Internal references
  (PLATFORM_OPERATOR, OpenSpec, runbook) are unchanged.

- `dvEscalations.policy.error.role` i18n string (en + es) updated to
  reflect the post-G-4.4 role taxonomy.

### Fixed

- **CI seed-data.sql guard hotfix** (post-merge of 9067d53). The
  tightened guard refuses to run against any DB whose name doesn't
  contain `dev` or `test`. CI workflow + dev-setup.sh + rehearsal
  harness updated to pass `PGOPTIONS='-c fabt.seed_force=1'` for the
  dockerized `fabt` default.

- **Bucket4j cache `rate-limit-dv-referral-create` declared in
  `application.conf`** (Caffeine JCache requires explicit cache list).
  Earlier addition in `application.yml` alone caused
  `JCacheNotFoundException` at startup when `bucket4j.enabled=true`.

### Deferred follow-ups (in design.md F1-F34)

Severity matches design.md classification.

- **F14** (MEDIUM) — cross-tenant operator-driven HMIS push endpoint
- **F17** (HIGH) — Playwright fixture caching across tests (CI runtime)
- **F18** (MEDIUM) — Prometheus alert on per-operator tenant-update rate
- **F19** (MEDIUM) — Platform-operator observability config persistence IT
- **F22** (MEDIUM) — `fabt_dv_referrals_created_total{source_ip}` cardinality
  posture before any non-demo tenant
- **F23** (HIGH) — sweep pre-existing bucket4j entries to use ClientIpResolver
  (currently collapse to nginx's container IP in prod)
- **F24** (MEDIUM) — partial index for `deleteStalePendingForTenant` query
- **F25** (MEDIUM) — move demo-cleanup + escalation cron to JSONB-driven
  `batch_schedules` for runtime retuning
- **F26** (MEDIUM) — TOTP secret copy-to-clipboard toast + 30s auto-clear
- **F27** (MEDIUM) — print template "retrieve from printer immediately"
  warning banner
- **F28** (MEDIUM) — `FabtPlatformUserDelayedActivation` alert + V94
  SECURITY DEFINER `platform_user_count_unactivated_older_than` function
- **F29** (LOW debate) — synthetic audit row for defense-in-depth
  aspect rejections (Marcus / Casey unresolved)
- **F30** (MEDIUM) — `FabtPlatformLoginFailureBurst` slow-drip
  distributed-enumeration second-tier alert (defer to first-deployment
  calibration window)
- **F31** (HIGH, partial) — `@PlatformAdminOnly` `tenantId`-param
  ArchUnit pin (the runtime WARN + Counter half shipped in G-4.6;
  ArchUnit guard deferred to v0.54)
- **F32** (LOW) — ArchUnit guard against reflection-based regression
  of state-capture allowlist
- **F33** (LOW) — controller-level IT for the 3 remaining
  `TENANT_*_REJECTED` audit-row paths (only suspend covered today)
- **F34** (LOW) — push `fabt.tenant.lifecycle.enabled=true` into
  shared `application-lifecycle-test.yml` profile to share Spring
  contexts across lifecycle ITs

None are v0.53 blockers. F23 is the highest-priority post-deploy item
(closes a per-IP throttle gap on the highest-risk endpoints — login,
password change, MFA verify).

---

## [v0.52.0] — Phase G slices 0–3: tamper-evident audit chain + OCI external anchor

**Backend-code release.** Backend JAR bumped `0.51.0 → 0.52.0`. Flyway HWM
advances `V84 → V85` (one new migration). New runtime dependency: OCI Java
SDK 3.85.0. Operator action required: provision an OCI Object Storage
bucket with a 7-year locked retention rule + service principal + key
deployment per `docs/security/phase-g-anchor-operator-setup.md`. Deploy
runbook: `docs/oracle-update-notes-v0.52.0.md`.

**Important window**: the OCI retention rule's lock-activation date is
**14 days after rule creation**. Deploy promptly so the bucket sees real
production data during the validation window — once locked, the bucket is
committed for 7 years.

### Added

- **`AuditEventType` enum migration (G-0, closes #98).** `AuditEventRecord.action`
  typed from `String` to `org.fabt.shared.audit.AuditEventType`. 44 enum cases
  cover every action emitted across FABT plus a `TEST_PROBE` sentinel for
  audit-infrastructure tests. Compile-time typo prevention; wire-name
  stability pinned by `AuditEventTypeTest` so `.name()` of every case is
  contract-stable across releases. Ships an ArchUnit rule (Family G-0) that
  forbids production references to `TEST_PROBE`. `AuditEventRecord` compact
  constructor now rejects null action — null-action audit rows are
  forensically meaningless.

- **Per-tenant audit hash chain (G-1).** Every `audit_events` INSERT becomes
  a link in a per-tenant SHA-256 chain, computed inside the writer's
  transaction. Two persister paths (`AuditEventPersister` REQUIRED +
  `DetachedAuditPersister` REQUIRES_NEW) both call `AuditChainHasher` to
  read the previous head with `SELECT ... FOR UPDATE` (per-tenant
  serialisation), compute `row_hash = SHA-256(prev_hash || canonical_json(row))`,
  stamp the entity, save, then UPDATE `tenant_audit_chain_head`. Atomic with
  the audit row INSERT; rollback rolls both back. SYSTEM_TENANT_ID orphans
  skip hashing by design.

- **Canonical JSON utility + retrofit (G-2 §8.6a).** `AuditCanonicalJson`
  bridges Jackson insertion-order output (writer) and PostgreSQL JSONB
  `::text` form (verifier reading from DB) into a single hash-stable form.
  Applied identically at both ends so the verifier reproduces the writer's
  hash bit-for-bit. Single source of truth for the canonical form.

- **Daily audit-chain verifier (G-2 §8.6 + §8.15).** Spring Batch job in
  `org.fabt.observability.batch.AuditChainVerifierJobConfig` re-walks every
  tenant's chain in cursor-style keyset pagination (constant memory),
  recomputes every row_hash, checks chain continuity (row N+1's prev_hash
  matches row N's row_hash), and verifies chain-head alignment. Daily cron
  `0 0 4 * * *`. Three Prometheus alerts: `FabtAuditChainDriftDetected`
  (CRITICAL), `FabtAuditChainVerifierError` (WARN), `FabtAuditChainVerifierStalled`
  (WARN, >36h since last run). On-demand via existing
  `POST /api/v1/batch/jobs/auditChainVerifier/run`.

- **Weekly OCI Object Storage external anchor (G-3 §8.5).** Spring Batch
  job uploads `{tenant_id, last_hash_hex, last_row_id, anchored_at, run_id,
  anchor_format_version="v1"}` to OCI on Mondays 05:00 UTC. Bucket has a
  7-year locked retention rule (Oracle-enforced WORM); IAM policy
  explicitly omits `OBJECT_DELETE` and `OBJECT_OVERWRITE`; service
  principal has only `can-use-api-keys`. Default disabled
  (`fabt.oci.audit-anchor.enabled=false`); production opts in via 9
  `FABT_OCI_AUDIT_ANCHOR_*` env vars + a private-key bind-mount. Two new
  Prometheus alerts: `FabtAuditAnchorUploadFailing` (WARN),
  `FabtAuditAnchorStalled` (WARN, >10 days since last run). Operator
  runbook: `docs/security/phase-g-anchor-operator-setup.md`.

- **Flyway V85.** Adds nullable `prev_hash BYTEA` and `row_hash BYTEA`
  columns to `audit_events`, plus a 32-byte CHECK constraint on each.
  Pre-V85 historical rows have NULL hashes (verifier skips them by
  design). Metadata-only ALTER on small tables; near-instant on FABT
  prod scale.

### Changed

- Microsecond truncation on `AuditEventEntity.timestamp` so DB round-trip
  matches the original value (PostgreSQL TIMESTAMPTZ is microsecond
  precision; without truncation, nanoseconds are dropped and the verifier
  computes a different hash).

- `.gitignore` extended for crypto-key file patterns: `*.pem`, `*.key`,
  `*.p8`, `*.p12`, `*.pfx`, `*.jks`, `*-private-key*`, `.fabt-oci-keys/`,
  `oci-keys/`. Defense-in-depth against accidental key commits.

### Deprecated

- `AuditEventTypes` constants class — superseded by `AuditEventType` enum.
  Removed in this release; new code MUST use `AuditEventType.<CASE>`.

### Tests

- 100+ new tests across the four slices: `AuditEventTypeTest` (56 cases),
  `AuditChainHasherIntegrationTest`, `AuditChainVerifierIntegrationTest`,
  `AuditCanonicalJsonTest`, `AnchorPayloadShapeTest`,
  `AuditChainAnchorJobTaskletTest`, `OciAuditAnchorDisabledByDefaultTest`,
  `AuditChainAnchorJobConfigDisabledTest`, `FamilyG0ArchitectureTest`,
  `AuditEventRecordLiteralGuardrailTest`, `AuditEventG0RoundTripIntegrationTest`.
  Full backend regression: 1147/1147 green.

### Operational notes

- **OCI retention rule lock activates 14 days after rule creation.** Deploy
  promptly so production audit anchors flow through the bucket during the
  validation window — once locked, the bucket is committed for 7 years.
- New env vars must be set BEFORE the backend starts when `fabt.oci.audit-anchor.enabled=true`
  — the config validates required properties at boot and fails fast on any
  missing value. No risk to non-OCI builds (default `enabled=false`).
- Compose chain extended with `~/fabt-secrets/docker-compose.prod-v0.52-oci-anchor.yml`
  to bind-mount the service-principal private key into the backend container
  at `/etc/fabt/oci/audit-anchor.pem`.

---

## [v0.51.0] — Phase F F-6: real crypto-shred via per-tenant wrapped DEKs

**Backend-code release.** First since v0.49 (v0.50 was ops-tier). Backend
JAR bumped `0.49.0 → 0.51.0`. Flyway HWM advances V78 → V84. Frontend,
nginx, alertmanager, prometheus images all unchanged.

**Operator action required before deploy:** `pg_dump` backup to
`~/fabt-backups/` — V82/V83/V84 are irreversible without `pg_restore`.
Deploy runbook: `docs/oracle-update-notes-v0.51.0.md`.

### Added

- **Real crypto-shred for per-tenant data (`TenantLifecycleService.hardDelete`).**
  Phase F slice F-6 converts the `§D11` crypto-shred claim from a design
  statement into a verifiable cryptographic property. Per-tenant data-
  encryption DEKs are now random (not HKDF-derived), wrapped via AES-KWP
  per RFC 5649 under a master-KEK-derived wrapping key, and stored in a
  new `tenant_dek` table. `hardDelete` fires a single `DELETE FROM tenant`
  that unwinds 22 `ON DELETE CASCADE` FKs including `tenant_dek`; post-
  commit, the wrapped DEKs exist nowhere in the live database or in any
  application cache. A TDD anchor test
  (`CryptoShredGapIntegrationTest`) asserts an adversary with the master
  KEK and a pre-shred ciphertext cannot recover plaintext after the
  shred. Designed to support NIST SP 800-88 Rev 2 §2.5 "Cryptographic
  Erase" as the operational-data destruction mechanism. Not a compliance
  certification; backup/PITR retention and master KEK posture remain
  separate controls documented in `docs/security/crypto-shred-runbook.md`.

- **V79–V84 Flyway migrations.**
  - V79 converts `tenant.state` from a native Postgres enum to
    `VARCHAR(32) + CHECK`. Spring Data JDBC simple-type handling is
    cleaner without the custom enum converter.
  - V80 creates `tenant_audit_chain_head` with `ON DELETE CASCADE` +
    backfills existing tenants with a 32-byte zero-hash sentinel.
  - V81 adds `offboard_export_receipt_uri` + `archived_at` columns to
    `tenant`. Starts the 30-day retention clock on archive.
  - V82 creates `tenant_dek` with FORCE RLS + PERMISSIVE+RESTRICTIVE
    policy pair (V68 shape) + a SECURITY DEFINER `BEFORE DELETE`
    trigger guard that raises unless `fabt.shred_in_progress` session
    GUC matches the row's `tenant_id`.
  - V83 Java migration re-encrypts the 4 V74-era ciphertext columns
    (app_user.totp_secret_encrypted, subscription.callback_secret_hash,
    tenant_oauth2_provider.client_secret_encrypted,
    tenant.config→hmis_vendors[].api_key_encrypted) under fresh random
    DEKs. Per-row tx with round-trip verify. Includes an integrated
    rotation-readiness probe that exercises the atomic generation flip.
  - V84 flips 18 child-table FKs to `ON DELETE CASCADE` via a
    `DO $$` block using `NOT VALID` + `VALIDATE CONSTRAINT` to avoid
    the full-table ACCESS EXCLUSIVE window a naive `ALTER TABLE` would
    hold.

- **Seven §11 test-strategy tests** pinning the crypto-shred property:
  - `CryptoShredGapIntegrationTest` — adversary-vs-shred TDD anchor
  - `NTenantCanaryShredTest` — 10-seed property-style 400-ciphertext
    regression suite
  - `RotationReadinessProbeTest` (via V83 IT) — atomic generation flip
  - `TenantDekRlsTest` — 6-assertion PERMISSIVE+RESTRICTIVE RLS boundary
  - `TenantChildCascadeAuditTest` — Flyway CI drift guard for the 22-FK
    CASCADE invariant
  - `V83MigrationIntegrationTest` — idempotency + completeness +
    rotation probe
  - `TenantDekShredGuardTest` — trigger positive + no-GUC + cross-tenant
    GUC-poisoning paths

- **ArchUnit Family F rules** (`CryptoShredArchitectureTest`):
  - 7.8h: only `TenantDekService` may call
    `KeyDerivationService.deriveKekWrappingKey`.
  - 7.8j: only `TenantLifecycleService` and the V83 migration may
    reference the `fabt.shred_in_progress` session GUC. Source-file
    scan (comment-stripped) because ArchUnit cannot match against SQL
    string contents inside a JDBC call.

- **`PurposeMismatchException extends SecurityException`** — raised by
  `SecretEncryptionService.decryptForTenant` when the caller's
  `KeyPurpose` disagrees with the `tenant_dek` row's recorded purpose.
  Explicit check upstream of the GCM-tag failure so incident responders
  can distinguish "programming bug" from "forged ciphertext."

- **Retention-days floor guard** on `TenantLifecycleService` — rejects
  negative `fabt.tenant.hard-delete.retention-days`; logs WARN on zero
  (valid only for test profiles). Prod default stays 30.

- **Feature runbook:** `docs/security/crypto-shred-runbook.md` — operator
  procedures, 5-query post-shred verification checklist, backup-hygiene
  scope, V84 rollback template, known-edge-cases (pod-crash window,
  PITR-into-shred-window).

### Changed

- **`SecretEncryptionService.encryptForTenant` / `decryptForTenant` now
  route through `TenantDekService`** (the new service that owns
  `tenant_dek`). Both methods reject `KeyPurpose.JWT_SIGN` at the boundary
  — JWT signing has its own lifecycle in `kid_to_tenant_key` and is
  deliberately excluded from `tenant_dek.purpose`'s `CHECK` constraint.
  A bounded backward-compat shim in `decryptV1LegacyHkdf` continues to
  decrypt pre-V83 v1-HKDF envelopes so nothing breaks during the V82
  → V83 deploy window. Post-V83 (runs automatically on first backend
  boot after the upgrade) the shim handles only legacy/cached values;
  the `secret.decrypt.v1.legacy_hkdf` counter trends to zero. Phase L
  retires the shim.

- **Cache invalidation on `OFFBOARDING` and `ARCHIVED` transitions.**
  `TenantLifecycleService.doOffboard` / `doArchive` now invalidate both
  `TenantStateGuard` AND `TenantDekService` caches via a single after-
  commit hook. Closes the hot-JVM decrypt window during retention that
  the 1-hour `resolveDek` cache TTL would otherwise leave open.

### Deprecated

- `KeyDerivationService.deriveTotpKey`, `.deriveWebhookSecretKey`,
  `.deriveOauth2ClientSecretKey`, `.deriveHmisApiKey` — marked
  `@Deprecated(since="v0.51.0", forRemoval=true)`. Retained for the
  backward-compat shim (reads pre-V83 envelopes) and the
  `CryptoShredGapIntegrationTest` adversary simulation. Phase L removes
  them entirely. `deriveJwtSigningKey` and the new private
  `deriveKekWrappingKey` stay; JWT signing remains HKDF-derived.

### Security

- **CVE-adjacent:** the cross-primitive key-reuse vector through the
  backward-compat shim (a caller passing `KeyPurpose.JWT_SIGN` + a v1
  envelope whose kid lived in `kid_to_tenant_key`) is closed by the
  symmetric `JWT_SIGN` guard added to `decryptForTenant` at method
  entry. Discovered in warroom code-review pass-3 (2026-04-24) before
  ship; no known exploitation.

- **CVE-2026-41305 / GHSA-qx2v-qp2m-jg93 (postcss <8.5.10, CVSS 6.1
  Medium):** transitive dev dependency bumped via `frontend/package.json`
  overrides. postcss is used only at `npm run build` time; output is a
  static `.css` file served via `<link rel="stylesheet">`, never re-
  embedded into runtime `<style>` tags. FABT does not accept user-
  submitted CSS anywhere, so the CVE's attack path is structurally
  unreachable. Bumped for clean Dependabot + audit signal; no production
  behavior change. Dependabot alert #16 auto-closed on PR #151 merge.

---

## [v0.50.0] — Ops hardening: Phase D nginx header stripping + deploy rehearsal harness

**Operations-tier release.** No backend code change, no schema migrations.
Flyway HWM stays at V78. The only containers that change are `frontend`
(nginx.conf baked into the image) and `alertmanager` (config re-rendered
with new `FABT_ALERT_SMTP_REQUIRE_TLS` env var).

**Operator action required before deploy:** add `FABT_ALERT_SMTP_REQUIRE_TLS=true`
to `~/fabt-secrets/.env.prod` before re-rendering alertmanager.yml. If
omitted, alertmanager will refuse to start (literal `${FABT_ALERT_SMTP_REQUIRE_TLS}`
in the rendered config).

### Added

- **Phase D nginx tenant-header stripping (D11 defence-in-depth):** The
  frontend nginx proxy now explicitly blanks `X-FABT-Tenant-Id`,
  `X-Scope-OrgID`, and `X-Tenant-Id` on all proxied requests. Backend has
  always resolved tenant from JWT claims only — this closes any future code
  path that might accidentally trust a client-supplied header. Covered by
  `e2e/playwright/tests/nginx-tenant-header-stripping.spec.ts`.

- **Deploy rehearsal harness:** `make rehearse-deploy` runs a 10-gate
  prod-mirror rehearsal on the operator laptop before any tag. Catches the
  class of failure that produced the v0.49 post-deploy hotfixes (trailing-
  space env vars, UID/perm mismatches, alertmanager routing errors).
  Required within 72h of any release tag per `deploy/release-gate-pins.txt`.
  First release the harness is used.

- **`smtp_require_tls` parameterized:** `FABT_ALERT_SMTP_REQUIRE_TLS` env
  var replaces a hardcoded value in `deploy/alertmanager.yml.tmpl`. Prod
  stays `true` (Gmail). Allows the rehearsal harness to use Mailpit
  (plaintext SMTP) without touching the production template.

### Changed

- **Docs:** Canonical runbook template (`docs/runbook-template.md`)
  introduced. All `oracle-update-notes-vX.Y.Z.md` from this release onward
  follow this template, including a `consulted-memories` YAML block
  documenting which institutional-memory files applied during authoring.

---

## [v0.49.0] — Operational alerting: Prometheus → Alertmanager → email + ntfy push (+ v0.48.1 roll-in)

**Operations-tier release.** The 9 Prometheus rules (5 Phase B + 4 Phase C)
that have been loading since v0.47 but firing into a dashboard no one
watches now actually deliver notifications. With three tenants live on
prod post-v0.48, the "loaded but silent" gap had a 3× blast radius —
this release closes it.

**v0.48.1 content rolled in.** v0.48.1 was tagged 2026-04-20 with the
V78 seed migration (coordinator_assignment gap-fix for Blue Ridge +
Pamlico) but never shipped as a separate deploy. Prod was hot-patched
with the 14 rows directly via psql on 2026-04-20 ~15:40 UTC. v0.49.0
rolls V78 forward via Flyway so the rows are codified in
`flyway_schema_history`; the migration is a data-level no-op on prod
(ON CONFLICT DO NOTHING on the already-hot-patched rows). Future
deploys will find V78 as an applied entry.

No backend Java code change. No frontend change. No Postgres restart.

### Added

- **Alertmanager container** (`prom/alertmanager:v0.27.0`) under a new
  compose profile `alerting` (deliberately NOT `observability` so dev
  workflows running `dev-start.sh --observability` don't crashloop on
  the unrendered template). Localhost-only port binding (`127.0.0.1:9093`);
  operator access via SSH tunnel.

- **Two parallel receivers**:
  - `email_default` — Gmail SMTP with app password; handles WARN + CRITICAL
  - `ntfy_urgent` — ntfy.sh webhook; handles CRITICAL only (to avoid push fatigue)

  Route tree uses `continue: true` on first CRITICAL match so a single
  alert fans out to both receivers. Inhibit rule: CRITICAL suppresses
  WARNING with same `alertname`+`tenant_id` (prevents double-paging on
  escalations). Group by `alertname`+`tenant_id`, `group_wait: 15s`,
  `group_interval: 5m`, `repeat_interval: 4h`.

- **`deploy/alertmanager.yml.tmpl`** — config template with 8
  `${FABT_ALERT_*}` placeholders. `prom/alertmanager:v0.27.0` does NOT
  interpolate env vars natively in its YAML, so the operator renders
  the template via `envsubst` into `~/fabt-secrets/alertmanager.yml`
  (0600, VM-only, never committed) during deploy. Rendered config
  validated via `amtool check-config`: 1 global + 1 route + 1 inhibit
  + 2 receivers + 1 template.

- **`deploy/alertmanager-templates.tmpl`** — shared email Subject +
  HTML + text message templates. Severity color-coding, tenant_id
  grouping, pass-through of `runbook:` annotation links from the alert
  rules. Legal-scan-safe language throughout.

- **`prometheus.yml`** — new `alerting:` block pointing Prometheus at
  `alertmanager:9093` over the compose network. No change to scrape
  targets or rule files.

- **`docs/oracle-update-notes-v0.49.0.md`** — deploy runbook with
  v0.48.1 roll-in gates (pre-deploy: verify 14 hot-patched rows still
  intact; post-deploy: V78 recorded in `flyway_schema_history`,
  assignment count unchanged, banner-endpoint smoke for DV coordinator).
  Includes the three canonical prod-deploy patterns codified post-v0.48
  live-deploy (`docker build --no-cache -f infra/docker/Dockerfile.*`
  before compose up; explicit `-f docker-compose.yml` first; mandatory
  `--force-recreate`).

- **`docs/security/alertmanager-triage-runbook.md`** (NEW) — triage
  runbook for alerts routed through the new pipeline. Supersedes the
  scope creep in `phase-c-cache-isolation-runbook.md`.

### Changed

- **`docs/security/compliance-posture-matrix.md`** — new
  "## Alerting Tier Posture (v0.49+)" section documenting demo-tier
  (ntfy public shared-secret topic, Gmail SMTP) vs regulated-tier upgrade
  path (authenticated ntfy or PagerDuty with BAA + HA). The prior matrix
  note flagging "Phase C MUST complete rule loading + Alertmanager
  routing" is retired.

- **`README.md`** + **`docs/FOR-DEVELOPERS.md`** — version / migration-
  count / test-count refresh to reflect v0.48+v0.48.1+v0.49 state
  (V78 latest Flyway migration, 3 demo tenants, 961 backend tests).

- **V78 `coordinator_assignment` Flyway migration** (rolled in from
  v0.48.1) — adds 14 rows mapping coordinator / cocadmin / admin /
  dv-coordinator users to their shelters in Blue Ridge + Pamlico,
  mirroring dev-coc's pattern.

### Deprecated, Removed, Fixed, Security

- **Fixed:** `CoordinatorReferralBanner` now renders for Blue Ridge +
  Pamlico DV coordinators when pending referrals exist (via V78 —
  rolled in from v0.48.1).

- **Security:** Demo-tier alerting posture documented as explicitly
  NOT suitable for regulated-tier (HIPAA / VAWA / CJIS). Upgrade path
  in `compliance-posture-matrix.md`.

### Test posture

Full backend suite: 961/961 green (unchanged from v0.48.1 — no Java
code change in v0.49). Frontend build clean. `amtool check-config`
validates the Alertmanager template with dummy env values.

### Deploy notes

Backend-only rebuild (no frontend change). V78 Flyway migration is a
5ms no-op on already-hot-patched prod. Alertmanager container starts
under `--profile alerting`. Prometheus SIGHUP picks up the new
`alerting:` block. Expected window ~5 min.

Documented fully in `docs/oracle-update-notes-v0.49.0.md`.

---

## [v0.48.1] — Seed hotfix: coordinator_assignment gap for Blue Ridge + Pamlico

**Data-only hotfix release.** v0.48.0's V76 + V77 migrations created the
Blue Ridge + Pamlico Sound tenant + user + shelter rows correctly, but
missed the `coordinator_assignment` rows that map each coordinator to
the shelters they oversee. Without those assignments, the
`GET /api/v1/dv-referrals/pending/count` endpoint (which filters by
assigned shelters via `ReferralTokenController.countPending` +
`countPendingByShelterIds`) returned `{count:0, firstPending:null}` for
every coordinator in the two new tenants — the `CoordinatorReferralBanner`
never rendered and DV referral wayfinding was a dead end.

Caught live on 2026-04-20 during the v0.48.0 post-deploy 3-tenant
walkthrough — `dv-coordinator@pamlico.fabt.org` created a PENDING
referral against Safe Haven Demo DV East and saw no banner. Prod was
hot-patched (direct INSERT via psql) to unblock the walkthrough; V78
codifies the fix so any future `--fresh` reseed reproduces the
correct state.

### Added

- **Flyway `V78__seed_coordinator_assignments_blue_ridge_pamlico.sql`** —
  6 rows mapping DV coordinator + regular coordinator to their
  respective shelters in both new tenants, mirroring dev-coc's pattern
  in `seed-data.sql:247-258`. Idempotent via `ON CONFLICT DO NOTHING`
  (PK on `(user_id, shelter_id)`) so running against prod's already-
  hot-patched state is a no-op.

- **`infra/scripts/seed-data.sql`** — parallel `INSERT INTO
  coordinator_assignment` block for dev-stack parity, so local
  `dev-start.sh --fresh` reproduces the assignments too.

### Changed

None beyond the seed + migration.

### Fixed

- `CoordinatorReferralBanner` now renders for Blue Ridge + Pamlico
  coordinators when pending referrals exist, with correct
  `firstPending` routing hint for click-to-jump to the referral's
  shelter row.

### Deprecated, Removed, Security, Test posture

No changes. Full backend suite (961 tests) unchanged. Frontend build
unchanged. Prometheus / compose / pgaudit / FORCE RLS / JWT signing
keys all unchanged.

### Deploy notes

Backend-only rebuild (no frontend change, no Postgres touch). V78 is a
6-row INSERT with `ON CONFLICT DO NOTHING`, execution time under 5ms.
Prod is already hot-patched so the Flyway apply on next deploy is a
no-op at the data level but records V78 in `flyway_schema_history`.

---

## [v0.48.0] — Phase D core: URL-path-sink tenant guard + two demo tenants live in prod

**Behavioural-change release.** Two axes:

1. **D11 URL-path-sink guard live on 9 write-path endpoints.** Any HTTP
   request whose URL path tenantId differs from the caller's JWT
   tenantId now receives `404 Not Found` — symmetric with D3's existence-
   leak posture for reads. Previously an admin could rename or
   reconfigure a foreign tenant via path manipulation (the service layer
   blocked the data mutation but the controller returned OK-ish shapes);
   now the controller boundary itself rejects. Per D15, PLATFORM_ADMIN
   is tenant-scoped — bootstrap-era cross-tenant writes are deliberately
   gone. Phase F will restore a narrow platform-operator path.

2. **Blue Ridge CoC (demo) + Pamlico Sound CoC (demo) land in prod.**
   Flyway `V76` + `V77` seed two new demo tenants alongside the existing
   `dev-coc` (Development CoC). Each ships with its six-role user
   matrix, three shelters, bed availability, and a per-tenant NOAA
   station (`KAVL` for Blue Ridge / Appalachian; `KEWN` for Pamlico /
   coastal — wired to the per-tenant-weather-station feature shipped
   idle in v0.47.0 code).

No schema change beyond the two seed migrations (neither alters tables
or indexes). No pgaudit config change. No compose / Prometheus config
change. Phase B FORCE RLS `1.0` posture on the seven regulated tables
is unchanged.

### Added

- **`TenantPathGuard.requireMatchingTenant(UUID)`** — new shared helper
  in `org.fabt.shared.web`. Throws `NoSuchElementException` (rendered as
  `404` by `GlobalExceptionHandler`) when the URL-path tenantId differs
  from `TenantContext.getTenantId()`. 27-line class with full Javadoc
  covering the threat model + the 404-over-403 existence-leak rationale.
  Called as the first line of every guarded controller method.

- **9 controller endpoints now guarded by `TenantPathGuard`** (Phase D
  tasks 5.2 + 5.3 + 5.4):
  - `TenantController` — `update (PUT /{id})`, `getObservabilityConfig
    (GET /{id}/observability)`, `updateObservabilityConfig (PUT same)`,
    `updateDvAddressPolicy (PUT /{id}/dv-address-policy)`
  - `TenantConfigController` — `getConfig (GET /{tenantId}/config)`,
    `updateConfig (PUT same)`
  - `OAuth2ProviderController` — `create (POST)`, `list (GET)`,
    `update (PUT /{providerId})`, `delete (DELETE /{providerId})`.
    Existing inline D11 block on `create` refactored to the shared
    helper for consistency.

- **`TenantPathGuardIntegrationTest`** (Phase D task 5.9) — 11 cases:
  10 cross-tenant attack vectors + 1 same-tenant control. Covers every
  guarded endpoint plus two nested-resource attacks
  (`PUT /tenants/{A}/oauth2-providers/{B-provider-id}` and DELETE
  counterpart) that verify the service-layer
  `findByIdAndTenantId` defence-in-depth — not just assert it in a code
  comment.

- **Flyway `V76__seed_blue_ridge_demo_tenant.sql`** — creates
  `dev-coc-west` tenant, 6-role user matrix (`admin`, `cocadmin`,
  `coordinator`, `outreach`, `dv-coordinator`, `dv-outreach` — all
  password `admin123`, same shared demo bcrypt as `dev-coc`), three
  shelters in Boone / Waynesville / undisclosed, bed_availability for
  all three, tenant.config including `noaa_station_id: KAVL`. Idempotent
  via `ON CONFLICT DO UPDATE` on tenant / user / shelter /
  shelter_constraints; `DO NOTHING` on bed_availability (no natural
  unique key).

- **Flyway `V77__seed_pamlico_sound_demo_tenant.sql`** — parallel to
  V76. `dev-coc-east` tenant, 6 users, three shelters in New Bern /
  Washington, NC / undisclosed, bed_availability, `noaa_station_id:
  KEWN`. Same idempotency semantics.

- **Tenant-identity header chip** (`Layout.tsx`) — neutral
  border-only pill left of the user menu, `data-testid="app-tenant-name"`,
  desktop-only with `header-overflow-tenant-name` entry in the mobile
  kebab dropdown. Uses `color.headerText` token (WCAG-verified against
  `color.headerBg` in both light + dark modes) instead of rgba opacity
  to avoid contrast failures on theme change.

- **Augmented footer** (`Layout.tsx`) — appends
  ` — {user.tenantName}` after the version string, wrapped in a
  separate `data-testid="app-tenant-name-footer"` so tests assert
  without string-parsing the combined line.

- **Smoke tests 13 + 14** (`post-deploy-smoke.spec.ts`) extended to
  assert both header chip and footer tenant-name testids render the
  expected tenant string after login (Blue Ridge / Pamlico Sound).

### Changed

- **`TenantIntegrationTest.test_updateTenant`** split into
  `test_updateTenant_selfTenant_ok` (own-tenant PUT → 200, with
  name restoration in try/finally) + `test_updateTenant_otherTenant_rejectedBy_D11_guard`
  (cross-tenant PUT → 404). The single pre-existing test exercised a
  legitimate cross-tenant rename under the pre-D15 model — that
  workflow is deliberately removed.

- **`OAuth2ProviderController.create` inline D11 block** replaced by
  `TenantPathGuard.requireMatchingTenant(tenantId)`. Functionally
  identical; consolidates the guard.

- **`seed-data.sql` Blue Ridge + Pamlico tenant INSERT clauses**
  flipped to `ON CONFLICT (slug) DO UPDATE SET name, config, updated_at`
  (from `DO NOTHING`) so a re-run with an edited seed actually updates
  the row rather than silently skipping. Matches V76/V77 semantics so
  dev and prod stay in lock-step on tenant config edits.

- **`dev-start.sh`** — `Login credentials:` banner rewritten to list
  all three demo tenants with their NOAA stations. Stale
  `(13 shelters, 4 users, 1 tenant)` seed-load log line corrected to
  `(19 shelters across 3 tenants: dev-coc + dev-coc-west + dev-coc-east)`.

### Deprecated

- **Cross-tenant write paths via URL-path manipulation.** Not a
  documented API — but some tests (notably
  `TenantIntegrationTest.test_updateTenant` in its old form) implicitly
  depended on it. Callers relying on this implicit capability now
  receive `404`; migration is to bind a JWT scoped to the target
  tenant. Phase F's platform-operator role will offer a narrow,
  audited, optional re-opening of this path for documented operational
  workflows.

### Removed

None in this release.

### Fixed

None directly — this release hardens an attack surface rather than
fixing a reported bug. The nested-resource guard adds a test pinning a
capability the service layer already had (via
`findByIdAndTenantId`) but which was previously only documented in a
code comment.

### Security

- **URL-path-sink cross-tenant writes blocked at the controller
  boundary.** Per the threat model documented in
  `TenantPathGuard.java`, pre-fix an attacker with a valid JWT in
  tenant A could construct `PUT /api/v1/tenants/{B-uuid}/config` and
  mutate tenant B's configuration row. The service layer already
  routed writes through `TenantContext.getTenantId()` so the
  ciphertext of the MUTATION would land on tenant A, but the HTTP
  response shape and side-effect observability could still leak B's
  existence. Post-fix the controller returns `404` before the service
  is invoked; no observability, no side-effect.

- **Defence-in-depth verified**, not claimed. The nested-resource
  attack tests (`PUT /tenants/{A}/oauth2-providers/{B-provider-id}`
  + DELETE counterpart) exercise the service layer's
  `findByIdAndTenantId` guard directly, confirming the guard-helper
  and the service-layer guard together form a complete defence.

### Test posture

Full backend suite: **961/961 green** (949 baseline + 11
`TenantPathGuardIntegrationTest` + 1 net `TenantIntegrationTest`
delta — one test split into two). Frontend `npm run build` clean, 0
TypeScript errors. Playwright post-deploy smoke 13 + 14 + 15: 3/3 green
with new tenant-identity UI assertions.

### Design trail

- Phase D URL-path-sink rationale: `openspec/changes/multi-tenant-production-readiness/design.md` — D11
- PLATFORM_ADMIN tenant-scoping: same change, D15 + requirement
  `platform-admin-tenant-scoping-v0.48`
- Per-tenant NOAA station (code shipped v0.47.0; first tenant exercising it in prod = v0.48.0):
  `openspec/.../specs/per-tenant-observability-isolation/spec.md` —
  requirement `per-tenant-weather-station`
- Blue Ridge / Pamlico branding: D12 (fictional-regional, no real CoC
  collision) + spec `multi-tenant-demo-seed`

---

## [v0.47.0] — Phase C completes: cache isolation active across all application call sites

**Behavioural-change release.** The `TenantScopedCacheService` wrapper
bean — shipped idle in v0.46.0 — is now in the request path of every
application-layer cache caller. Nine call sites in `AnalyticsService`
(6 methods), `BedSearchService`, `AvailabilityService`, and
`ShelterService` route reads and writes through the wrapper instead
of raw `CacheService`. Every cached value is now stamped with the
writer's `TenantContext.getTenantId()` and verified on read; the
`PENDING_MIGRATION_SITES` ArchUnit allowlist is empty — this is the
release gate per spec requirement `pending-migration-sites-drained`.

No Flyway migrations. No schema change. No pgaudit config change.
No frontend. No API change. Phase B FORCE RLS `1.0` posture on the
seven regulated tables is unchanged.

### Added

- **9 call sites migrated to `TenantScopedCacheService`** (Phase C task 4.b) —
  `AnalyticsService.getUtilization`, `getDemand`, `getCapacity`,
  `getDvSummary`, `getGeographic`, `getHmisHealth`;
  `BedSearchService.doSearch`; `AvailabilityService.createSnapshot`;
  `ShelterService.evictTenantShelterCaches`. Composite-key callers
  strip the caller-side tenant prefix (wrapper re-prefixes with `|`
  separator). Singleton-per-tenant callers collapse to the `"latest"`
  constant logical key per design-c D-4.b-2. Two `ShelterService`
  evicts retained explicit per-cache form (D-4.b-3 rejects
  `invalidateTenant` refactor — 5.5× evict amplification + audit
  surface pollution). Three orphan evicts (SHELTER_PROFILE +
  SHELTER_LIST — no production put-site) kept with inline comment
  markers as defensive posture for future put paths.

- **Four new Prometheus alert rules** (`deploy/prometheus/phase-c-cache-isolation.rules.yml`)
  carrying `env="prod"` label filter so CI / dev scrapes cannot
  false-page: `FabtPhaseCCrossTenantCacheRead` (CRITICAL, immediate
  page on any envelope-mismatch); `FabtPhaseCMalformedCacheEntry`
  (WARN, 15m — caller wrote raw non-envelope value);
  `FabtPhaseCCacheHitRateCollapse` (WARN, 30m — per-cache hit-rate
  under half of 7-day moving avg); `FabtPhaseCDetachedAuditPersistFailure`
  (WARN, 15m — `DetachedAuditPersister` swallowed a persistence
  exception, losing a security-evidence audit row).

- **`external_labels: env=prod` in `prometheus.yml`** — added to the
  `global:` block so every scraped time-series in prod carries the
  label. `prometheus.dev.yml` (dev-compose override via
  `docker-compose.dev-observability.yml`) deliberately omits the
  block so dev scrapes stay unlabelled. Prometheus reload (SIGHUP
  via `curl -X POST :9090/-/reload`) is a mandatory post-deploy
  step; without it the new alerts are silent.

- **`docs/security/phase-c-cache-isolation-runbook.md`** — 240-line
  triage runbook for the four alerts. Each alert section: symptom,
  possible causes, triage steps with actual bash and SQL commands,
  rollback criterion. Referenced by every alert's `runbook:`
  annotation.

- **`docs/oracle-update-notes-v0.47.0.md`** — deploy runbook mirroring
  the v0.45 / v0.46 shape with pre-deploy checklist + 3-step deploy
  sequence + 9-gate post-deploy sanity + 1-hour active-watch matrix +
  single-command rollback.

- **`Task4bCacheHitRateTest`** — parametrized `@MethodSource` × 7
  rows (6 Analytics + 1 BedSearch). Warm cache, invoke twice under
  bound `TenantContext`, assert `fabt_cache_get_total{result="hit"}`
  delta is exactly 1 and `result="miss"` delta is exactly 1.
  Catches the migration put-key ≠ get-key regression (composite-key
  `toString()` drift, caller-prefix-strip mismatch) before it
  flat-lines hit-rate in prod.

- **`Tenant4bMigrationCrossTenantAttackTest`** — parametrized × 8
  rows, one per cache name populated by a migrated site. Each row
  stages a poisoned envelope stamped tenant A under tenant B's
  prefixed key via raw `CacheService`, then reads via the wrapper
  under tenant B. Asserts `IllegalStateException` with exact message
  `CROSS_TENANT_CACHE_READ` + one `audit_events` row committed via
  `DetachedAuditPersister` REQUIRES_NEW under Phase B FORCE RLS.

- **`CacheIsolationDiscoveryTest`** (Phase C task 4.6) — ArchUnit +
  `Class.getFields()` reflection over `CacheNames` produces a
  parametrized `@MethodSource` of every cache name in the inventory.
  Per cache: tenant A put → tenant A get HIT (precondition) →
  tenant B get MISS (isolation). Silent-empty floor = 8; expected
  exact count pin = 11 via `.hasSize(EXPECTED_SITES)` so future
  additions fire the reminder to update per-cache tests. Companion
  positive-discovery assertion of zero `@Cacheable` methods in
  `org.fabt` (mirror of Family C rule C2 — catches a rule-scope
  typo that would silently re-admit `@Cacheable`).

- **`docs/performance/probe-bedsearch-4b.sql`** — operator-runnable
  100-probe `pg_stat_statements` harness measuring the DB-floor
  latency of `BedAvailabilityRepository.findLatestByTenantId` (the
  canonical recursive skip-scan BedSearch issues on cache miss).
  Explicitly NOT a wrapper A/B/C — harness bypasses Spring so
  before/after-migration scenarios would measure identical paths.
  Baseline tool for future SQL-shape changes.

### Changed

- **`FamilyCArchitectureTest.PENDING_MIGRATION_SITES`** drained from 9
  entries to `Set.of()`. The empty state is the v0.47.0 release gate.

- **`AnalyticsIntegrationTest` DV suppression tests** — raw
  `cacheService.evictAll("analytics-dv-summary")` at lines 320 + 353
  swapped to tenant-scoped
  `cacheService.evict(CacheNames.ANALYTICS_DV_SUMMARY, "latest")`
  wrapped in `TenantContext.runWithContext`. Per-tenant eviction
  instead of global cache wipe.

### Deprecated, Removed, Fixed, Security

None in this release beyond the cache-isolation activation above.
Exception messages propagated from the wrapper into HTTP responses
continue to carry only short action tags (`CROSS_TENANT_CACHE_READ`,
`MALFORMED_CACHE_ENTRY`, `TENANT_CONTEXT_UNBOUND`) — never tenant
UUIDs, keys, or cached payload fragments. UUID-leak hygiene verified
by `TenantScopedCacheServiceUnitTest`.

### Test posture

Full backend suite: **949/949 green** in 2:20 min.
The new test classes add 29 assertions (7 hit-rate rows + 8 attack
rows + 14 discovery tests). Reverting Phase C would fail 50+ tests
across the `architecture` package, `shared.cache` package, and the
`notification.service` `EscalationPolicyService` tests.

### Design trail

Phase C design decisions are captured in
`openspec/changes/multi-tenant-production-readiness/design-c-cache-isolation.md`:
D-C-1 through D-C-13 (initial design warroom + skeleton-review
amendments) + D-4.b-1 through D-4.b-7 (task 4.b plan + post-commit
test-quality warroom).

---

## [v0.46.0] — Phase C groundwork: TenantScopedCacheService bean (not yet wired)

**Preparatory release.** This release adds `TenantScopedCacheService` and
supporting machinery to the Spring context but does NOT yet route any
production call site through it. Tenant-scoped cache isolation as a live
defence activates in a later release (v0.47 series) when task 4.b
migrates the seven existing cache call sites in `BedSearchService`,
`AvailabilityService`, and `AnalyticsService`. This v0.46.0 release
exists so the wrapper contract can be reviewed and deployed in isolation
before the behavioural-change migration lands.

No user-visible behaviour change. No Flyway migrations. No frontend
changes. No API changes. Prod's FORCE RLS `1.0` posture for the seven
regulated tables is unchanged.

### Added

- **`TenantScopedCacheService`** (`@Service` bean in `org.fabt.shared.cache`)
  — wrapper around the existing `CacheService` that, once callers migrate,
  will enforce four isolation contracts: (1) key prefix `<tenantUuid>|`
  sourced from `TenantContext.getTenantId()` (unbound → `TENANT_CONTEXT_UNBOUND`
  `IllegalStateException`); (2) value stamp-and-verify via
  `TenantScopedValue<T>(UUID tenantId, T value)` envelope stamped at write
  and checked at read (mismatch → `CROSS_TENANT_CACHE_READ`, defending
  the write-side leak pattern flagged as #1 cache-leak cause in the
  2025-2026 industry survey per the Redis pooling ADR);
  (3) `invalidateTenant(UUID)` iterating an eager-seeded registry of
  cache names with idempotent retry semantics, emitting
  `TENANT_CACHE_INVALIDATED` audit rows with per-cache eviction counts;
  (4) Micrometer observability via `fabt.cache.get{cache,tenant,result}`
  + `fabt.cache.put{cache,tenant}` counters. Published as a distinct
  bean name (`tenantScopedCacheService`), explicitly NOT `@Primary` over
  the underlying `CacheService` so the migration of the seven call
  sites can be done one at a time in PR review. Counter references are
  cached per tag-combination so hot-path callers don't re-walk the
  `MeterRegistry` tag map on every invocation. 34 tests green
  (33 unit + 1 integration against Testcontainers Postgres). (Phase C
  tasks 4.1, 4.1b, 4.8, 4.9, 4.9b-h)

- **`TenantScopedValue<T>(UUID tenantId, T value)`** — Java `record`
  envelope used by the wrapper for value stamp-and-verify. Self-describing
  for future Redis L2 wire format per `docs/architecture/redis-pooling-adr.md`.

- **`DetachedAuditPersister`** (`@Service` bean in `org.fabt.shared.audit`)
  — sibling to `AuditEventPersister` using `@Transactional(propagation =
  REQUIRES_NEW)` so `CROSS_TENANT_CACHE_READ` security-evidence audit
  rows survive attacker-triggered caller rollback. Scope is deliberately
  narrow (see JavaDoc at file top); the event-bus + REQUIRED path
  remains correct for normal audits. Failures emit
  `fabt.audit.detached_failed.count{action}` Micrometer counter so the
  swallow is observable, matching the existing
  `fabt.audit.rls_rejected.count` alerting pattern. Not called by any
  existing code path until task 4.b. (Phase C design-c D-C-9)

- **`CacheService.evictAllByPrefix(String cacheName, String prefix)`** —
  new interface method returning count of entries evicted. Caffeine
  implementation filters `cache.asMap().keySet()` by prefix; Tiered
  implementation carries a documented TODO for the future Redis L2
  `SCAN MATCH <prefix>* COUNT 1000` + `UNLINK` shape per Redis Inc.
  Feb 2026 guidance (explicitly NOT `KEYS` / `DEL`). Not called by any
  production path in this release. (Phase C task 4.1a)

- **Three new `AuditEventTypes` constants** — `TENANT_CACHE_INVALIDATED`,
  `CROSS_TENANT_CACHE_READ`, `MALFORMED_CACHE_ENTRY`. `AuditEventTypesTest`
  adds contract-pinning tests (11 constants pinned total; 3 new).

- **`fabt.cache.registered_cache_names` Micrometer gauge** — single
  time-series reporting the count of cache names seeded into
  `TenantScopedCacheService` at `@PostConstruct` from `CacheNames`
  reflection. INFO log `TenantScopedCacheService eager-seeded with N
  cache names: [...]` fires once per JVM startup. Bean fails-fast with
  `IllegalStateException` if reflection returns an empty set (prevents
  silent `invalidateTenant` no-ops after pod restart).

### Changed

- `docs/architecture/redis-pooling-adr.md` (v0.45.0 deliverable) is now
  referenced from the new wrapper's JavaDoc for the three-shape Redis
  deployment posture that gates any future L2 wiring.

### Preparatory (does nothing in this release)

Bean is present in the Spring context but no caller invokes it. Expect
to see the eager-seed INFO log and the `fabt.cache.registered_cache_names`
gauge reporting `11` at boot; zero `fabt.cache.get`/`fabt.cache.put`
counter activity until v0.47 migration.

---

## [v0.45.0] — Phase B close-out: PG floor + pgaudit tenant tag + Flyway HWM guard

Three multi-tenant-production-readiness close-out items agreed in the
v0.45.0 warroom. All three tighten existing Phase B invariants rather
than adding new surface; the release keeps prod's FORCE RLS 1.0 posture
unchanged.

### Added

- **`PgVersionGate`** (`@Component`/`@PostConstruct` in `org.fabt.shared.security`)
  halts JVM boot when the live PostgreSQL server reports
  `server_version_num < 160005` (PostgreSQL 16.5). Catches prod image
  drift on every deploy. Paired `PgVersionGateTest` asserts the CI image
  sits above the same floor — dual-layer because an IT alone
  tautologically passes whatever image CI tells it to run. Floor doubles
  as a CVE gate: 16.5 is the first release containing the fix for
  CVE-2024-10977. Runbook entry "PostgreSQL Minor-Version Bump Checklist"
  tracks the revisit-on-every-minor responsibility. Unit test covers the
  fail-fast path (mocked low version → `IllegalStateException`). (#167)

- **`application_name = 'fabt:tenant:<uuid>'`** now set alongside
  `app.tenant_id` in `RlsDataSourceConfig.applyRlsContext`, co-located in
  the same prepared statement so the two values cannot drift. pgaudit
  log lines now carry the tenant UUID via a new `%a` in
  `deploy/pgaudit.conf` `log_line_prefix`. `PgauditApplicationNameDriftTest`
  guards the invariant with three `@Test` cases — sequential alternating
  tenants, null-tenant transition, and a concurrent virtual-thread load
  (50 threads/tenant × 2 tenants × 20 iterations) asserting drift-count
  is zero. Null-tenant case resets to `'fabt:tenant:none'` so the tag
  never carries a stale prior tenant. Known skew documented for the
  seven service-layer `set_config('app.tenant_id', ?, is_local=true)`
  callers (all run from SYSTEM_TENANT_ID context; pgaudit will tag their
  rows with `fabt:tenant:none` while RLS sees the real tenant —
  misleading but not wrong). (#168)

- **`deploy/prod-state.json`** — committed snapshot (with explicit
  `"schemaVersion": 1`) of prod's applied Flyway HWM (74 at v0.44.3).
  Updated post-deploy per the new runbook section "Flyway Out-of-Order
  Posture". `scripts/ci/check-flyway-migration-versions.sh` + new
  `flyway-hwm-guard` job in `.github/workflows/ci.yml` reject PRs whose
  new migration files are at or below the HWM. Enforces the
  renumber-forward posture chosen in the v0.45 warroom — avoids the
  permanent `spring.flyway.out-of-order=true` relaxation while still
  leaving the v0.43 bridge compose on the VM for v0.45 belt-and-suspenders.
  Manually verified pass (no new migrations in this diff) + fail (adding
  a below-HWM `V68_5__*.sql` triggers exit 1). (#151)

### Changed

- `docs/runbook.md` gains two new sections: "Flyway Out-of-Order Posture"
  explains why prod's `installed_rank` is permanently out-of-order until
  the ~v0.60 B-baseline, documents the renumber-forward rule, and gives
  the post-deploy HWM-snapshot update procedure; "PostgreSQL
  Minor-Version Bump Checklist" lists the six-step revisit protocol for
  CVE-gate bumps when the PG image advances.

- `docs/FOR-DEVELOPERS.md` Tech Stack row updates PostgreSQL floor from
  "16.6+" (stale) to "16.5+ (enforced by `PgVersionGate` at boot)".

### Release Gate

Phase B release-gate artifacts pinned for this tag so operator-side
rollback can verify the deploy bit-for-bit (W-CHANGELOG-1 and
W-CHANGELOG-3):

- **`pg_policies` snapshot SHA-256 pinned** in `deploy/release-gate-pins.txt`
  (7 regulated tables × USING + WITH CHECK clauses). CI job
  `release-gate-pin-verify` reruns `scripts/ci/verify-release-gate-pins.sh`
  on every PR, which recomputes `sha256sum docs/security/pg-policies-snapshot.md`
  and fails the build on any drift. Pin format + update rules are
  documented in the header of the pins file.
- **Named signer** — `@ccradle`, per `.github/CODEOWNERS` lines 18-26
  (new in this release). The named-signer + SHA-256 pair satisfies the
  release-gate #4 acceptance criterion from the Phase B warroom.
- **Supporting artifacts** — `deploy/prod-state.json` captures the prod
  Flyway HWM (74) + schemaVersion:1. `PgVersionGate` + its test assert
  the runtime PG floor (16.5) is above the CVE-2024-10977 gate.

### Added (test infrastructure)

These are test-only additions that ship with v0.45.0 but don't change
production behavior. All referenced above; listed here for
release-gate counting.

- `PgVersionGateTest` (2 ITs) + `PgVersionGateUnitTest` (4 unit tests).
- `PgauditApplicationNameDriftTest` (4 ITs — sequential + null +
  concurrent + transaction-scoped drift documentation).
- `PhaseBRlsEnforcementTest` (4 ITs covering task 3.19 + 3.21 + 3.22).
- `RlsAwareDataSourceFailureTest` (3 unit tests for task 3.18 B12).
- `ForceRlsHealthGaugeTest` (1 IT validating the W-GAUGE-3
  `java.sql.Array` fix + gauge publication).
- `TenantKeyRotationSetConfigReuseTest` (2 ITs — W-B-FIXA-1 pinning no
  pool-reuse leak from is_local=true override).
- `MigrationLintTest` (1 lint test — task 3.14 SECURITY DEFINER ban
  with empty allowlist).

---

## [v0.44.3] — 2026-04-19 — i18n hygiene: missing keys + coverage test (#173)

User-reported 2026-04-18 post-v0.44.2 deploy: the "Security" menu item in
`Layout.tsx` remained in English when switching to Spanish. Root cause —
`<FormattedMessage id="totp.settingsButton" defaultMessage="Security" />`
references a key that doesn't exist in either en.json or es.json, so
react-intl falls back to the `defaultMessage` for ALL locales. Fourth
i18n-missing-key bug caught in two releases.

### Fixed

- **`totp.settingsButton`** — added to en.json ("Security") and es.json
  ("Seguridad"). Used at `Layout.tsx:375` + `:497`. Spanish users now see
  "Seguridad" on the Security menu item.
- **`referral.requestTitle`** — changed the DV-referral-modal `aria-label`
  in `OutreachSearch.tsx` to reuse the existing `referral.title` key
  ("Request DV Shelter Referral" / "Solicitar Derivación de Refugio VD").
  Matches the visible `<h3>` in the modal; avoids creating a redundant
  new key.

### Added

- **`frontend/src/i18n/i18n-coverage.test.ts`** — Vitest suite with three
  assertions enforced on every frontend CI gate:
  1. Every `<FormattedMessage id="…">` + `formatMessage({ id: '…' })`
     reference in `frontend/src` must exist in `en.json`.
  2. Same for `es.json`.
  3. `en.json` + `es.json` must have matching key sets (no locale drift).
  Fails fast with the missing key names in the assertion output. No new
  CI job; runs in the existing Vitest suite.

### Audit snapshot (2026-04-18)

- 513 unique i18n IDs referenced across `frontend/src`.
- 41 of them use `defaultMessage=` as a fallback.
- en.json + es.json: 662 keys each pre-fix → 663 each post-fix.
- 0 missing keys in either locale post-fix.

### Related

- PR #133 (merge commit `f359dcd`)
- Task #173 (Phase C i18n hygiene audit)

### Performance sanity (separate investigation)

During this release prep, user noticed CI's Performance (Gatling) job failing
at 6.15% failure rate on `AvailabilityUpdateSimulation` (threshold: 1%).
Investigation on a dev laptop with `--observability + --nginx`: same
simulation ran at **0.0% failure rate** with zero lock contention, Hikari
pool never saturated (0 active connections at snapshot across 29,567
borrows), zero 422 responses in backend log, and top SQL queries all
under 5 ms mean exec time per `pg_stat_statements`. Conclusion: the CI
failure is GitHub runner under-provisioning (Testcontainers Postgres +
mvn + Gatling Scala/JVM + dependency download contending for 2-vCPU),
not a real backend regression. No action needed; documented in the
session memory for future CI-flake triage.

---

## [v0.44.2] — 2026-04-18 — Forgot-password link wire-up + demo UX polish (#153)

Frontend-only patch. No backend code changes beyond the pom version bump;
no database migrations; no operational changes. Deploy = rebuild + recreate
the `fabt-frontend` container (and `fabt-backend` for version-stamp
consistency). Backend + frontend containers restart; postgres is untouched.

### Added

- **`/login` now surfaces a "Forgot password?" link** alongside the existing
  "Have an access code?" link. The `ForgotPasswordPage` at `/login/forgot-password`
  + `login.forgotPassword` i18n strings shipped with #36 email-password-reset
  in v0.29, but `LoginPage.tsx` never got the navigation link. Users had to
  type the URL directly for ~4 months. Task #153.
- **Demo-aware submit UX** on the forgot-password form. When `DemoGuardFilter`
  blocks `POST /api/v1/auth/forgot-password` with `demo_restricted`,
  `ForgotPasswordPage` now surfaces a friendly "Password reset email is
  disabled in the demo environment" message instead of the
  enumeration-safe "check your email" confirmation (which was misleading on
  demo where the email never arrives). Non-demo errors still silently
  succeed per the original anti-enumeration design.

### Fixed

- **Three pre-existing i18n gaps on `/login/forgot-password`** (shipping
  since v0.29, discovered during this PR's audit):
  - `<FormattedMessage id="login.organization" />` — key did not exist in
    `en.json` or `es.json`. Rendered as literal text "login.organization".
    Changed code to use existing `login.tenant` key ("Organization" /
    "Organización").
  - `login.organizationPlaceholder` — missing key, rendered literal
    placeholder. Added "my-organization" (en) / "mi-organización" (es).
  - `login.emailPlaceholder` — missing key, rendered literal placeholder.
    Added "you@example.com" (en) / "usted@ejemplo.com" (es).

### Testing

- **Playwright `data-testid` coverage** added for ForgotPasswordPage's
  three secondary navigation elements:
  - `forgot-password-back-button` — "Back to Sign In" button in the
    confirmation / demo-blocked state
  - `forgot-password-back-link` — "Back to Sign In" link in the form state
  - `forgot-password-access-code-link` — "Have an access code?" link
  - `forgot-password-demo-blocked` — new testid on the demo-branch
    wrapper (conditional sibling of `forgot-password-confirmation`)
- **`login-forgot-password-link` testid** added on the new login-page link.
- **Post-deploy smoke Test 11** rewritten to click the link from `/login`
  instead of navigating directly to `/login/forgot-password`. Regression
  guard against future link removal.
- **Post-deploy smoke Test 12** added to assert the demo-blocked message
  renders when `BASE_URL` matches `findabed.org`; skipped on non-demo
  targets.

### Infrastructure

- **Release discipline**: this release returns to the original pre-v0.42
  process — merge PR to main, bump pom on main, tag from main, create
  GitHub release, then deploy. The v0.42.0 → v0.44.1 campaign used
  release branches as catch-up scaffolding; that pattern is retired.
- pom bumped from `0.40.0` (stale since v0.40) to `0.44.2`. Main now
  tracks the released version again.

### Related

- PR #132 (merge commit `818ba92`)
- Task #153 (Phase C forgot-password link)

---

## [v0.44.1] — 2026-04-18 — V73 pgaudit config + Debian Postgres image swap (DEPLOYED)

Legal-scan reword of v0.44.0 CHANGELOG phrasing; scope identical. Deployed to findabed.org 2026-04-18 21:40 UTC. See v0.44.0 below for the full scope.

**Deployment note:** required `SPRING_FLYWAY_OUT_OF_ORDER=true` at deploy time because V73 ships numerically below the already-applied V74 (from v0.42.1). Bridge captured in `~/fabt-secrets/docker-compose.prod-v0.43-flyway-ooo.yml`; the same override was needed for v0.43.1. Both env-var overrides become unnecessary once future migrations settle above the V74 high-water mark (tracked as a Phase C decision per task #151).

## [v0.44.0] — V73 pgaudit + Debian image (CI-only; superseded by v0.44.1)

### Added

- **V73 `ALTER DATABASE` pgaudit session parameters** (config-only; no `CREATE EXTENSION` in the migration). Sets `pgaudit.log = write,ddl`, `log_level = log`, `log_relation = on`, `log_parameter = off`. Uses a `DO` block with `format('ALTER DATABASE %I SET pgaudit.log = %L', current_database(), 'write,ddl')` for database-name portability.
- **`deploy/pgaudit.Dockerfile`** — Debian bookworm + PGDG `postgresql-16-pgaudit` package. `shared_preload_libraries = 'pgaudit'` wired via `/etc/postgresql/conf.d/pgaudit.conf` and an `include_dir` line injected into the server config template.
- **`infra/scripts/pgaudit-enable.sh`** — one-time superuser `CREATE EXTENSION pgaudit` step (Flyway runs as `fabt` owner and cannot `CREATE EXTENSION`). Carries `--dry-run` + `--drop` flags.
- **`infra/scripts/pgaudit-alert-tail.sh`** — systemd-service tailing postgres container logs for `AUDIT: SESSION,.*NO FORCE ROW LEVEL SECURITY` events. 5-minute per-table cooldown; heartbeat file at `/var/lib/fabt/pgaudit-alert-tail.heartbeat`.
- **Surefire `<excludedGroups>pgaudit</excludedGroups>`** default + `pgaudit-tests` Maven profile (`combine.self="override"` empties the exclusion) so the pgaudit Testcontainers test only runs under its dedicated image-test CI job.
- **`PgauditLogEntryTest`** `@Tag("pgaudit")` Testcontainers IT using pre-built `fabt-pgaudit:ci` image via `DockerImageName.asCompatibleSubstituteFor("postgres")`.
- **New CI job** `pgaudit-image-tests (Debian + PGDG)` on push/PR + `release/**` branches.

### Changed

- **Postgres container image** for prod: `postgres:16-alpine` → `fabt-pgaudit:v0.44.0` (Debian 16.6 + PGDG pgaudit). Alpine has no PGDG pgaudit package.
- **pgdata volume UID flip** 70 → 999 at image swap time (Alpine postgres uses UID 70; Debian uses 999). Documented in `docs/oracle-update-notes-v0.44.0.md` and the v0.44.1 amendments. Not reversible in-place without `chown -R 70:70` — `pg_dump` restore onto a fresh Alpine volume is the recommended rollback.

---

## [v0.43.1] — 2026-04-18 — Phase B: D14 tenant-RLS + FORCE RLS + audit-path hardening (DEPLOYED)

Legal-scan reword of v0.43.0 CHANGELOG phrasing; scope identical. Deployed to findabed.org 2026-04-18 20:08 UTC. First deploy attempt failed on Flyway out-of-order validation (V67–V72 ship numerically below the already-applied V74 from v0.42.1); recovered in ~5 min via backend image rollback; succeeded on the second attempt with `SPRING_FLYWAY_OUT_OF_ORDER=true` env-var bridge (`~/fabt-secrets/docker-compose.prod-v0.43-flyway-ooo.yml`).

See v0.43.0 below for the full Phase B scope.

## [v0.43.0] — Phase B: tenant-RLS + FORCE RLS + audit-path hardening (CI-only; superseded by v0.43.1)

### ⚠️ v0.43 release gate — Phase B RLS hardening preconditions

v0.43 ships Phase B (V67–V72 + FORCE RLS + the audit-path fix bundle). Tag and deploy only after **all** of the following are green within the same 7-day window:

1. Backend suite green (encryption/auth/JWT/audit/hmis/webhook/rotation/kid-registry/D59/subscription/V59/V74 surface + 29 ArchUnit rules including new **B11 `@Transactional`-must-not-call-`runWithContext`** rule — 163+ tests, all passing locally on feature branch).
2. `scripts/phase-b-audit-path-smoke.sh` passes against staging (5-step D55 verification: publisher-forgot-TenantContext binding → SYSTEM_TENANT_ID row, rollback semantics, WARN rate-limit, Bug A+D regression guards).
3. `scripts/phase-b-rehearsal.sh` passes against a restored production pg_dump (D58 rehearsal — V67–V72 apply cleanly, the panic script rollback is reversible, smoke re-runs green post-rollback).
4. `docs/security/pg-policies-snapshot.md` regenerated from the staging DB + CODEOWNERS sign-off on the diff — the 4-section snapshot (pg_policies, role grants, FORCE RLS flags, SECURITY DEFINER functions, LEAKPROOF functions) must match the expected shape documented in the file header.
5. `scripts/phase-b-rls-panic.sh --dry-run` produces the atomic SQL transaction as documented in `docs/security/phase-b-silent-audit-write-failures-runbook.md`; operator has the panic environment variables provisioned (1Password `fabt-oracle-vm-postgres-owner` + optional `FABT_PANIC_ALERT_WEBHOOK`).
6. Prometheus + Grafana wired to the `deploy/prometheus/phase-b-rls.rules.yml` alert rules. **All five alerts must route + page successfully in staging before prod promotion** — `FabtPhaseBSystemTenantFallback`, `FabtPhaseBRlsRejection`, `FabtPhaseBAuditPersistFailure`, `FabtPhaseBForceRlsCleared`, `FabtPhaseBTenantContextEmpty`.
7. **Postgres ≥ 16.6 verified on the target host.** `psql -c "SELECT version();"` run against the staging DB MUST show a version string of `PostgreSQL 16.6` or newer (D64 / Marcus C-B-N4 / CVE-2024-4317 — FORCE RLS bypass via `SECURITY DEFINER` function on earlier 16.x patch releases). The version output is pasted verbatim into the rehearsal-doc signoff; no handshake, no substitute.

Phase B is **not panic-proof** — the rollback surface is the panic script, not a reverse Flyway. If any precondition above slips, hold the release and re-warroom. The D61 rollback script re-opens the pre-V68/V69 attack surface and is only acceptable under active Sev-1 incident command.

### Phase B — Database-layer RLS hardening (Phase B section)

**D14 tenant-RLS + B3 FORCE + G2 audit-table write restriction + Phase B operational surface.** Closes the "owner session has unrestricted DML across every tenant's audit row" latent risk that Phase 0–A could not address from the application layer.

#### Added — Phase B

**Migrations.**
- **V67 `fabt_current_tenant_id()`** — `LANGUAGE sql`, `STABLE`, `LEAKPROOF`, `PARALLEL SAFE` helper used by every Phase B RLS predicate. The SQL is a CASE-guarded `current_setting('app.tenant_id', true)::uuid` with an explicit regex gate so a malformed GUC value returns `NULL` rather than raising. D59 prepared-statement-plan-caching gate (`D59PreparedStatementPlanCachingTest`) proves PostgreSQL does NOT inline the LEAKPROOF STABLE function into the plan at PREPARE time — each execution re-reads the session GUC.
- **V68 tenant-RLS policies** on the seven regulated tables: `audit_events`, `hmis_audit_log`, `hmis_outbox`, `password_reset_token`, `one_time_access_code`, `tenant_key_material`, `kid_to_tenant_key`. Three tables get a single canonical `FOR ALL` policy (`USING + WITH CHECK = tenant_id = fabt_current_tenant_id()`); the four pre-auth tables (`password_reset_token`, `one_time_access_code`, `tenant_key_material`, `kid_to_tenant_key`) get the D45 PERMISSIVE-SELECT + RESTRICTIVE-WRITE split because they are queried BEFORE TenantContext binding (JWT validate, password reset, kid lookup).
- **V69 `ALTER TABLE ... FORCE ROW LEVEL SECURITY`** on all seven — owner sessions now enforce the same policies as `fabt_app`. Closes G2's "pg_dump with owner creds ignores RLS" surface.
- **V70 `CREATE INDEX CONCURRENTLY`** per-table indexes on `(tenant_id, …)` for the seven regulated tables. Each V70* migration carries the `flyway:executeInTransaction=false` header required by CONCURRENTLY semantics. Runbook section "Flyway + CONCURRENTLY" documents the abort-recovery procedure.
- **V71** supporting `(tenant_id, …)` indexes on `password_reset_token` and `one_time_access_code` — the pre-auth RESTRICTIVE-WRITE split benefits from the composite index for the FK-lookup-then-policy-check sequence. (Partition rewrite deferred to a future phase per warroom scope decision.)
- **V72 `REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES`** on `audit_events` + `hmis_audit_log` from `fabt_app`. `fabt_app` retains only SELECT + INSERT on the audit tables. The TRUNCATE + REFERENCES revokes were added in the checkpoint-2 warroom amendment; REFERENCES closes the "declare a FK to the audit table from an attacker-owned schema" side-channel.
- **V74 amendment** — the A5 reencrypt migration now uses a `bindTenantGuc()` helper + `SYSTEM_TENANT_ID` for its own audit row, so V74's audit INSERT passes the new FORCE RLS policy on `audit_events`.

**Service layer.**
- **`TenantContext.SYSTEM_TENANT_ID` sentinel** (D55) — the reserved UUID `00000000-0000-0000-0000-000000000001` every scheduler / background / migration path binds before writing a regulated-table audit row. No real tenant may ever claim this UUID.
- **`AuditEventService` three-level tenant lookup** — (1) `TenantContext.getTenantId()`, (2) `current_setting('app.tenant_id', true)` fallback for services that `set_config` directly (TenantKeyRotationService, KidRegistryService), (3) SYSTEM_TENANT_ID + WARN log + `fabt.audit.system_insert.count` counter. Unbinds are visible in telemetry instead of silent 404s on the audit surface.
- **`AuditEventPersister`** extracted as a separate Spring bean so the `@Transactional(REQUIRED)` proxy actually engages — the Phase B "Bug A+D" fix. Self-invocation inside `AuditEventService` previously bypassed the proxy and left `set_config(is_local=true)` running in an implicit single-statement tx, which reverted before the INSERT and produced FORCE RLS rejections on orphan paths. The persister is package-private.
- **Task 3.27 SYSTEM_TENANT_UUID scheduled-job sweep** — every `@Scheduled`, `@EventListener`, `ApplicationRunner`, `CommandLineRunner`, and `@Async` method that writes to a regulated table is now audited for a `TenantContext.runWithContext(...)` wrap. One pre-auth endpoint (`AuthController.accessCodeLogin`) was retrofitted with the pattern.
- **`TenantKeyRotationService.bumpJwtKeyGeneration` + `KidRegistryService.findOrCreateActiveKid`** now call `set_config('app.tenant_id', ...)` at method entry so their audit INSERTs pass FORCE RLS even when the caller did not pre-bind TenantContext.
- **`ForceRlsHealthGauge`** — 60-second `pg_class.relforcerowsecurity` poller exposing `fabt.rls.force_rls_enabled{table}` (1 = enabled, 0 = cleared, -1 = pre-first-poll). If a rogue migration or the panic script clears FORCE RLS the alert (`FabtPhaseBForceRlsCleared`) pages within 2 minutes.
- **`RlsDataSourceConfig` tenant-empty counter** — every Hikari connection borrowed with `TenantContext.getTenantId() == null` increments `fabt.rls.tenant_context.empty.count`. Upstream signal for the SYSTEM_TENANT_ID fallback — if this counter climbs so does the audit fallback counter, naming the hot path.
- **Logback `DuplicateMessageFilter`** rate-limits the SYSTEM_TENANT_ID WARN log so a misbehaving publisher does not flood storage.

**Observability.**
- **`deploy/prometheus/phase-b-rls.rules.yml`** — five alert rules validated with `promtool check rules`: `FabtPhaseBSystemTenantFallback`, `FabtPhaseBRlsRejection` (SQLState 42501), `FabtPhaseBAuditPersistFailure` (non-42501 persist error), `FabtPhaseBForceRlsCleared` (gauge goes to 0), `FabtPhaseBTenantContextEmpty` (rate > 1/s).
- **Micrometer counters** — `fabt.audit.system_insert.count{action}` (D55 fallback fires), `fabt.audit.rls_rejected.count{action,sqlstate}` (every audit-persist error, SQLState-tagged so 42501 RLS-rejects are distinguishable from schema failures).

**Architecture rules.**
- **B11 ArchUnit rule** (`TenantContextTransactionalRuleTest`) — methods annotated `@Transactional` at method or class level must NOT call `TenantContext.runWithContext` / `callWithContext`. Fires on lexical call (including nested lambdas). Two self-invocation patterns (`HmisPushService.processOutbox`, `ReservationService.expireReservation`) are ALLOWLISTED with documented justifications covering the virtual-thread-executor-submit and @TenantUnscoped system-expirer carve-outs. Adding entries requires warroom review.

**Operational surface.**
- **`scripts/phase-b-audit-path-smoke.sh`** — 5-step pre-tag smoke test covering publisher-forgot-TenantContext → SYSTEM_TENANT_ID row shape, rollback semantics, WARN throttling, and counter contract.
- **`scripts/phase-b-rls-panic.sh`** — D61 atomic rollback script. Single BEGIN/COMMIT block: `NO FORCE ROW LEVEL SECURITY` on all seven tables + `DROP POLICY IF EXISTS` on all Phase B policies + `SYSTEM_PHASE_B_ROLLBACK` audit row (attributed to SYSTEM_TENANT_ID). Warranty: running this re-opens the pre-V68/V69 attack surface; operator/reason/timestamp are required.
- **`scripts/phase-b-rehearsal.sh`** — D58 restored-dump rehearsal script. 6-step recipe to verify V67–V72 apply + smoke-test + panic-script-reversibility on a prod-dump replica.
- **`scripts/phase-b-rls-snapshot.sh`** + **`docs/security/pg-policies-snapshot.md`** — deterministic Markdown snapshot covering `pg_policies`, `information_schema.role_table_grants`, FORCE RLS flags, SECURITY DEFINER functions (MUST be empty per D52), and LEAKPROOF functions (expect exactly one — `fabt_current_tenant_id`). CI drift guard regenerates against a fresh Testcontainers Postgres on every PR touching migrations.
- **`docs/security/phase-b-silent-audit-write-failures-runbook.md`** — 3 AM operator triage for the five alert rules + Flyway+CONCURRENTLY recovery + panic-script preconditions.
- **`.github/workflows/ci.yml`: `phase-b-rls-test-discipline` job** — grep-guard rejecting naked `jdbcTemplate` queries against regulated-table audit artifacts in new tests.

#### Test coverage — Phase B
- **`D59PreparedStatementPlanCachingTest`** (1) — Postgres does not inline LEAKPROOF STABLE at PREPARE time.
- **`AuditEventPhaseBRegressionTest`** (2) — Bug A+D regression guard + counter contract.
- **`AuditTableAppendOnlyTest`** (checkpoint-2) — asserts `fabt_app` cannot UPDATE / DELETE / TRUNCATE / REFERENCES `audit_events` + `hmis_audit_log` post-V72.
- **`WithTenantContext` test helper** (`org.fabt.testsupport`) — `readAs`/`doAs`/`readAsSystem`/`doAsSystem` covering both TenantContext and JDBC session-GUC binding for integration tests.
- **163/163 tests green** across encryption / auth / JWT / audit / hmis / webhook / rotation / kid-registry / D59 / subscription / V59 / V74 surface + 29 ArchUnit rules (Family A/B/C + Master KEK visibility + B11 Phase B) on feature branch.

#### Design — Phase B
- **`openspec/changes/multi-tenant-production-readiness/design-b-rls-hardening.md`** v2 — APPROVED post-warroom, 16 decisions (D42–D62) + Q2 (pgaudit image source) + Q4 (D59 failure path) resolved.

---

## [v0.42.1] — 2026-04-18 — Phase 0 + A + A5 with V74 plaintext-tolerance hotfix (DEPLOYED)

Same Phase 0 + Phase A + Phase A5 scope as v0.42.0 plus a V74 plaintext-tolerance patch. Deployed to findabed.org 2026-04-18 16:46 UTC after v0.42.0 failed at V74 on seed placeholder plaintext webhook secrets.

### Fixed

- **V74 plaintext-tolerance** now uniform across all 4 re-encrypt paths (TOTP, webhook, OAuth2, HMIS). Prior state: OAuth2 + HMIS paths caught non-envelope plaintext gracefully; TOTP + webhook paths did not, which caused V74 to abort on 3 seed-data `subscription.callback_secret_hash` rows containing `placeholder_webhook_s` plaintext.
- **V74 audit row** extended with four `{totp,webhook,oauth2,hmis}_plaintext_fallback` counters in the JSONB `details` so operators can see which columns hit the fallback path. Verified live: `webhook_plaintext_fallback=3` on v0.42.1 deploy (matches the 3 seed rows).

### Testing

- **`V74ReencryptIntegrationTest.t12_plaintextFallback_uniformAcrossColumns`** — seeds `placeholder_totp_plac` + `placeholder_webhook_s`, asserts V74 completes + wraps values in v1 envelope.

See v0.42.0 below for the full Phase 0 + A + A5 scope.

## [v0.42.0] — Phase 0 + A + A5 (FAILED at V74; superseded by v0.42.1)

First attempt of the Phase 0 + Phase A + Phase A5 bundle. Tagged from `e006ee9`; deploy started 2026-04-18 15:51 UTC. V59/V60/V61 applied cleanly; the V74 Java migration failed on 3 seed rows whose `callback_secret_hash` was pre-Phase-0 plaintext (e.g., `placeholder_webhook_s`) — V74's `decryptV0()` raised on these values. Flyway rolled V74 back atomically; the backend entered a restart loop; the operator rolled back to the v0.41 backend image to restore public service. The v0.42.1 hotfix added uniform plaintext-tolerance to the re-encrypt loop.

### ⚠️ v0.41 → v0.42 is effectively ONE-WAY

V74 re-encrypts every existing TOTP / webhook / OAuth2 / HMIS ciphertext from the single-platform-key v0 envelope to per-tenant-DEK v1 envelopes. **v0.41 container images do NOT understand v1 envelopes** — deploying v0.41 against a post-V74 database breaks TOTP login, webhook signing, OAuth2 SSO, and HMIS outbound calls silently at request time. Rollback requires restoring the pre-deploy pg_dump backup (runbook 2.16).

**Release gate:** v0.42 MUST ship Phase 0 + Phase A + Phase A5 (V74) together. No valid Phase-0-only v0.41.x release line exists. Per C-A5-N8, the V74 migration itself refuses to run without V60 + V61 applied — release-process belt-and-suspenders.

### Phase A5 — V74 re-encrypt migration + callsite refactor (task 2.13)

**Completes Phase A** — sweeps every existing v0 ciphertext (single-platform-key) to a v1 per-tenant-DEK envelope; refactors all encrypt/decrypt callsites to the typed `encryptForTenant` / `decryptForTenant` API.

#### Added — Phase A5
- **`V74__reencrypt_secrets_under_per_tenant_deks.java`** — idempotent Java Flyway migration sweeping four columns: `app_user.totp_secret_encrypted`, `subscription.callback_secret_hash`, `tenant_oauth2_provider.client_secret_encrypted`, and `tenant.config → hmis_vendors[].api_key_encrypted`. Preflights Phase A presence (fails loudly without V60+V61), bounds `lock_timeout`+`statement_timeout`, filters `WHERE tenant_id IS NOT NULL`, takes `FOR UPDATE` row locks, round-trip-verifies each re-encrypted row before commit, hardens the JSONB parser with explicit `StreamReadConstraints`, and emits a `SYSTEM_MIGRATION_V74_REENCRYPT` audit row with expanded JSONB (`duration_ms`, master-KEK fingerprint, Flyway session role, per-column reencrypted/skipped-v1/skipped-null-tenant counts).
- **`SecretEncryptionService` v0-fallback observability (C-A5-N4)** — every v0 decrypt post-V74 increments `fabt.security.v0_decrypt_fallback.count` (tagged by purpose + tenant_id) and emits a throttled `CIPHERTEXT_V0_DECRYPT` audit event (≤ 1 per tenant+purpose per 60s). Catches both stuck-row repair cases AND hostile v0-forgery downgrade attacks.
- **Service-layer per-tenant refactor (D38 + D39).** `TotpService.encryptSecret/decryptSecret`, `SubscriptionService.decryptCallbackSecret`, and `HmisConfigService.encryptApiKey/decryptApiKey` now take `UUID tenantId` explicitly. `SubscriptionService.create` + `TenantOAuth2ProviderService.create`/`update` + `DynamicClientRegistrationSource.decryptClientSecret` internally call `encryptForTenant` / `decryptForTenant` with the appropriate `KeyPurpose`. All four controllers/delivery paths (`TotpController` x2, `AuthController` MFA verify, `WebhookDeliveryService` x2) pass the tenantId from the `User` / `Subscription` in hand.
- **`design-a5-v74-reencrypt.md`** — 42 decisions (D30–D42) + 10 warroom-resolved questions + 12-row risk register + 10 critical + 7 strong-warning items from the Marcus + Jordan + Sam warroom.

#### Hardened — Phase A5
- **`SecretEncryptionService.encrypt/decrypt` legacy methods** marked `@Deprecated(since = "v0.42", forRemoval = true)` targeting Phase L. Retained only for V74 migration internal use; ArchUnit Family F will block application-code use post-Phase-L.
- **`CiphertextV0Decoder`** class-level Javadoc carries an explicit "DO NOT REMOVE — defense-in-depth contract per design-a5-v74 D42" statement with pointer to the design doc, protecting the permanent v0 fallback path from future YAGNI-deletion.

#### Test coverage — Phase A5
- **`V74ReencryptIntegrationTest`** (6 cases) — T1 happy-path round-trip, T2 idempotency on re-run, T3 cross-tenant DEK separation, T5 empty-state no-op, T9 audit row shape, T11 `KeyPurpose.values()` round-trip.
- **Existing service ITs (`HmisEncryptionRoundTripIntegrationTest`, `OAuth2EncryptionRoundTripIntegrationTest`, `TotpAndAccessCodeIntegrationTest`, `TenantGuardUnitTest`, `PerTenantEncryptionIntegrationTest`, `V59ReencryptPlaintextCredentialsTest`)** updated to assert v1 envelope production post-refactor — 49/49 green.

#### Migrations — Phase A5
- **V74** — single Java migration. One transaction. Commit semantics: Flyway atomic rollback on mid-migration failure; no reverse migration. See runbook 2.16 for pre-deploy pg_dump procedure.

### Phase A — Per-tenant JWT signing keys + DEK derivation (PR forthcoming)

**Builds on Phase 0 below. Both ship together as v0.42.**

#### Added — Phase A
- **Per-tenant JWT signing keys via HKDF.** `KeyDerivationService` derives per-tenant keys from the same `FABT_ENCRYPTION_KEY` Phase 0 already validates, using HKDF-SHA256 with context `"fabt:v1:<tenant-uuid>:<purpose>"`. Five canonical purposes: `jwt-sign`, `totp`, `webhook-secret`, `oauth2-client-secret`, `hmis-api-key`. Verified against RFC 5869 Appendix A test vectors via `KeyDerivationServiceKatTest`. Determinism is the load-bearing property — DEKs are never persisted; recomputed per call.
- **`MasterKekProvider`** — single source of truth for `FABT_ENCRYPTION_KEY` validation. Phase 0's `SecretEncryptionService` and Phase A's `KeyDerivationService` both consume it. `getMasterKekBytes()` is package-private + ArchUnit-guarded so the raw KEK can never escape `org.fabt.shared.security`.
- **v1 ciphertext envelope.** `[FABT magic + version + kid + iv + ct+tag]` Base64-encoded. The kid is an opaque random UUID (no tenant identity leak via header inspection). Decrypt-on-read detects v0 (Phase 0 single-platform-key) vs v1 by magic-bytes-absence; v0 path stays alive forever as defense-in-depth.
- **`KidRegistryService`** — opaque-kid registry mapping kid → (tenant, generation). Lazy registration on first encrypt; race-safe via UNIQUE `(tenant_id, generation)` + `ON CONFLICT DO NOTHING`. Caffeine-cached (`tenantToActiveKidCache` 5-min TTL, `kidToResolutionCache` 1-hour TTL) for sub-µs validate.
- **`RevokedKidCache`** — fast-path JWT revocation lookup against `jwt_revocations`. 100k entries, 1-min TTL. `invalidateKid` + `invalidateAll` bypass methods for emergency revocation + bulk-evict on rotation.
- **`SecretEncryptionService.encryptForTenant(tenantId, KeyPurpose, plaintext)` + `decryptForTenant(...)` typed API.** Per-tenant DEK derivation + AES-GCM. `KeyPurpose` enum eliminates the unbounded-String purpose footgun. Cross-tenant decrypt rejected with `CrossTenantCiphertextException` → 403 + audit event `CROSS_TENANT_CIPHERTEXT_REJECTED`.
- **`JwtService` dual-validate refactor.** Sign emits `kid` header + signs with per-tenant HKDF-derived key. Validate splits into `validateLegacy` (no kid → `FABT_JWT_SECRET`) and `validateNew` (kid present → revocation check → kid resolve → per-tenant key derive → cross-tenant claim cross-check). Path selection is explicit if/else on header presence (NOT try/catch fallback) per warroom W2. Refresh + MFA tokens now carry `tenantId` for the cross-tenant guard.
- **`TenantKeyRotationService.bumpJwtKeyGeneration(tenantId, actorUserId)`** — atomic 8-step rotation under one `@Transactional`: snapshot current gen + `pg_advisory_xact_lock` for serialization, mark inactive, insert next gen (`ON CONFLICT DO NOTHING` for retry idempotency), bulk-add prior kids to `jwt_revocations` (`ON CONFLICT DO UPDATE GREATEST(expires_at)`), bump `tenant.jwt_key_generation`, publish `JWT_KEY_GENERATION_BUMPED` audit event with `{tenantId, oldGen, newGen, actorUserId, revokedKidCount}` (joins same tx so rollback rolls audit too), register after-commit hook to invalidate caches.
- **Admin endpoint `POST /api/v1/admin/tenants/{tenantId}/rotate-jwt-key`** — `PLATFORM_ADMIN` only, returns 202 + rotation summary. Per-tenant rate limit (1/min) deferred to Phase E task 6.1 (current FABT rate-limit infrastructure is per-IP).
- **`CrossTenantJwtException` → 403** with W1-enriched audit JSONB `{kid, expectedTenantId, actualTenantId, actorUserId, sourceIp, claimsTenantId, claimsSub, claimsIat, claimsExp}`. Distinct from `RevokedJwtException` → 401 (no audit per anti-flood; counter-only signal).
- **Dual-validate cutover window (D28).** Pre-A JWTs (no kid header, signed under `FABT_JWT_SECRET`) continue to validate via the legacy path for ~7 days post-deploy (refresh-token max lifetime). `fabt.security.legacy_jwt_validate.count` counter monitors usage; spike during the window indicates either forgotten clients OR forgery attempts presenting old-format tokens.
- **`docs/architecture/design-a3-encryption-envelope.md`** + **`design-a4-jwt-refactor.md`** in OpenSpec — pre-implementation design records covering 14 architectural decisions (D17–D29) + warroom enhancements W1–W9.

#### Migrations — Phase A
- **V60** — adds `tenant.state` (TenantState enum), `jwt_key_generation`, `data_residency_region`, `oncall_email` columns. Single combined `ALTER TABLE` (one ACCESS EXCLUSIVE lock).
- **V61** — creates `tenant_key_material(tenant_id, generation, created_at, rotated_at, active)`, `kid_to_tenant_key(kid, tenant_id, generation, created_at)`, `jwt_revocations(kid, expires_at, revoked_at)` tables + UNIQUE `(tenant_id, generation)` index on `kid_to_tenant_key` for lazy-registration race safety.

#### Hardened — Phase A
- **`SecretEncryptionService` prod-profile fail-fast on missing Phase A4 deps.** A Spring wiring error nullifying `KeyDerivationService` / `KidRegistryService` / `RevokedKidCache` would silently downgrade prod JWT signing to legacy v0 tokens forever. Constructor now throws at startup if any is null in the prod profile. Mirrors Phase 0 C2's `MasterKekProvider` pattern.
- **`pg_advisory_xact_lock` per tenant** in `TenantKeyRotationService.bumpJwtKeyGeneration` prevents concurrent-rotation race that would produce duplicate `JWT_KEY_GENERATION_BUMPED` audit rows for one logical rotation.
- **`clock_timestamp()` over `NOW()`** in step 3's `UPDATE tenant_key_material SET rotated_at` — avoids violating the V61 CHECK constraint `rotated_at >= created_at` when a concurrent transaction's `created_at = clock_timestamp()` lands BETWEEN the two transactions' start times.
- **`JwtService` OWASP audit Javadoc** — class-level documentation maps each defended attack class (alg-none, algorithm confusion, signature tamper, expiry bypass, cross-tenant kid confusion) to where in code the defense lives. Re-evaluate triggers documented (Phase F asymmetric signing → switch to nimbus-jose-jwt; file > 1000 lines; regulated procurement disqualification).

#### Test coverage — Phase A
- **`MasterKekProviderTest`** (10) — prod fail-fast / non-prod DEV_KEY fallback / dev-key-prod-rejection / wrong-length / clone-defensive contract.
- **`KeyDerivationServiceTest`** (10) — HKDF reproducibility (tasks 2.19) + separation by tenant/purpose/master KEK (task 2.20) + null/blank rejection.
- **`KeyDerivationServiceKatTest`** (3) — RFC 5869 Appendix A.1, A.2, A.3 SHA-256 known-answer vectors.
- **`EncryptionEnvelopeTest`** (13) — wire format round-trip, magic-byte detection (incl. FABT-prefixed-v0 boundary), shape validation.
- **`MasterKekProviderArchitectureTest`** (1) — ArchUnit Family A: `getMasterKekBytes()` callable only from `org.fabt.shared.security`.
- **`PerTenantEncryptionIntegrationTest`** (8) — round-trip, cross-tenant rejection, v0 fallback, concurrent first-encrypt race, FABT-prefixed-v0 boundary, purpose mismatch, perf SLO, unknown-kid sentinel.
- **`KidRegistryServiceCacheInvalidationTest`** (2) — invalidate hooks for rotation + hard-delete (caught a latent bug in `ensureActiveGeneration` that would have shipped to A4 unfixed).
- **`RevokedKidCacheIntegrationTest`** (4) — cache miss + invalidate bypass + bulk eviction + pre-existing DB row detection.
- **`GlobalExceptionHandlerCrossTenantTest`** (5) + **`GlobalExceptionHandlerJwtTest`** (9) — handler contract for both ciphertext + JWT cross-tenant exceptions including W1 enriched JSONB shape + C-A4-1 unknown-kid NPE-guard verification.
- **`JwtServiceSecurityAttackTest`** (16) — OWASP attack-class regression suite: alg-none, alg-RS256/HS512/ES256/lowercase, signature tamper, payload tamper, empty signature, expired token, missing exp, malformed shape + legacy_jwt_validate counter increment.
- **`JwtServiceV1IntegrationTest`** (8) — v1 round-trip, opaque kid header, cross-tenant rejection (sign for A, swap body to B, validate as A's tenant), unknown-kid sentinel, revoked-kid rejection, legacy-no-kid routes to legacy path, refresh + MFA tokens carry tenantId.
- **`TenantKeyRotationServiceIntegrationTest`** (10) — rotation flips active gen, old kids revoked, post-rotation old JWTs throw `RevokedJwtException`, cache invalidation, audit row contract, cross-tenant isolation, unbootstrapped-tenant rejection, double-rotation, concurrent-rotation serialization (advisory lock), atomicity contract.
- **`TenantKeyRotationControllerIntegrationTest`** (4) — `PLATFORM_ADMIN` 202, `COC_ADMIN` 403, anonymous 401, `OUTREACH_WORKER` 403.
- **`SecurityStartupTest`** extended to 10 cases — prod-profile fail-fast on missing Phase A4 deps + non-prod tolerance.
- **`V59ReencryptPlaintextCredentialsTest`** (6) + **`TenantGuardUnitTest`** (7) + **`OAuth2EncryptionRoundTripIntegrationTest`** (4) + **`HmisEncryptionRoundTripIntegrationTest`** (5) — Phase 0 tests still green; no regressions.

**Phase A total: 135 tests green** (was 86 pre-Phase-A safety-net + 49 net-new in A1–A4).

#### Deferred to Phase A.5 / Phase B follow-up
- Task 2.13 — Flyway V74 re-encrypt of TOTP + webhook callback secrets under per-tenant DEKs (separate PR; needs dual-key-accept grace window planning)
- Task 2.15 — HashiCorp Vault Transit adapter for regulated tier (no current pilot needs it)
- Task 2.16 — `docs/security/key-rotation-runbook.md` (operator triage tree for `JWT_KEY_GENERATION_BUMPED` events; lands as a docs PR alongside deploy notes)
- Per-tenant rate limit on `POST /rotate-jwt-key` (Phase E task 6.1 builds the per-tenant rate-limit-config table)

---

### Phase 0 — Latent credential encryption fix (PR #127, merged 2026-04-17)

#### Added — Phase 0
- **OAuth2 client secret encryption at rest** — `TenantOAuth2ProviderService.create/update` now wrap the `client_secret` value with `SecretEncryptionService.encrypt()` before persisting to `tenant_oauth2_provider.client_secret_encrypted`. `DynamicClientRegistrationSource.findByRegistrationId` decrypts on read so OAuth2 login receives plaintext. Closes the latent A4 plaintext-at-rest exposure flagged in the predecessor audit (#117).
- **HMIS API key encryption at rest** — `HmisConfigService.getVendors` now decrypts `tenant.config -> hmis_vendors[].api_key_encrypted` so adapters (`ClientTrackAdapter`, `ClarityAdapter`) receive plaintext. New `HmisConfigService.encryptApiKey(String)` helper exposed for the typed vendor-CRUD endpoints that platform-hardening will add.
- **Plaintext-tolerant decrypt fallbacks** — both `DynamicClientRegistrationSource.decryptClientSecret` and `HmisConfigService.decryptApiKey` return the stored value on decryption failure (logged at debug). Keeps every existing pre-V59 deployment working through the brief window between Phase 0 ship and the V59 migration completing, and preserves dev-environment workflows.
- **`docs/architecture/tenancy-model.md`** — pool-by-default + silo-on-trigger ADR. Documents the hybrid tenancy model FABT offers (discriminator + RLS pooled tier; per-CoC silo tier on HIPAA BAA / VAWA-DV / data-residency / procurement triggers). Per-component isolation spectrum matrix. Sign-offs from Marcus / Alex / Casey / Jordan / Sam / Maria / Devon / Riley.
- **`docs/security/timing-attack-acceptance.md`** — UUID-not-secret ADR. Authoritative acceptance of the 404-timing residual risk on `findByIdAndTenantId` paths. Documents revisit conditions.

#### Migrations — Phase 0
- **V59** (Java migration) — `db.migration.V59__reencrypt_plaintext_credentials` re-encrypts existing plaintext OAuth2 client secrets and HMIS API keys idempotently. `looksLikeCiphertext` try-decrypt guard skips already-encrypted rows; safe to re-run after partial failure. Writes one `audit_events` row (`SYSTEM_MIGRATION_V59_REENCRYPT`) inside the same transaction. Skips silently when `FABT_ENCRYPTION_KEY` is unset (dev/CI without encryption configured); the runtime services tolerate plaintext storage in that mode.

#### Hardened — Phase 0
- **`SecretEncryptionService` constructor — prod profile fail-fast on missing key.** Production deployments that omit `FABT_ENCRYPTION_KEY` (or supply a blank value) now throw `IllegalStateException` at startup. Non-prod profiles transparently fall back to the committed `DEV_KEY` with a warn log so dev/CI workflows continue without env-var churn. Implements the pattern from `feedback_dev_keys_prod_guard.md`. **Operator action required before next prod deploy:** export `FABT_ENCRYPTION_KEY` (32-byte base64) on the Oracle VM. Generate with `openssl rand -base64 32`.
- **`TenantOAuth2ProviderService.create` null-guards `clientSecret`** — matches the existing `update()` pattern. Prevents NPE in `encryptionService.encrypt(null)` when callers pass null.

#### Test coverage — Phase 0
- **`MasterKekProviderTest`** (ex-`SecretEncryptionServiceConstructorTest`, post-A3 D17 rename) — 10 tests covering prod no-key / blank-key / dev-key throws, prod real-key happy path, non-prod DEV_KEY auto-fallback, wrong-length key rejection, no-profile default behaviour, defensive-clone contract.
- **`V59ReencryptPlaintextCredentialsTest`** — 6 reflection-driven tests on the migration's duplicated AES-GCM helpers (round-trip, non-determinism, ciphertext-acceptance, plaintext-rejection, foreign-key-rejection, short-Base64-rejection).
- **`OAuth2EncryptionRoundTripIntegrationTest`** — 4 Testcontainers tests: create-persists-ciphertext, findByRegistrationId-returns-plaintext, update-rewraps, legacy-plaintext-resolves-via-fallback.
- **`HmisEncryptionRoundTripIntegrationTest`** — 5 Testcontainers tests: encryptApiKey round-trip, null/blank passthrough, getVendors decrypt-on-read, legacy plaintext fallback, getEnabledVendors filters disabled.
- **`TenantGuardUnitTest`** — 2 new tests for OAuth2 provider create's null-guard contract (encrypts non-null secret, no encryption call when secret is null).

---

## [v0.40.0] — 2026-04-16 — cross-tenant-isolation-audit (Issue #117)

### Added
- **Build-time tenant-isolation guards** — `TenantGuardArchitectureTest` (4 ArchUnit rules: bare `findById` on tenant-owned repos, `UUID tenantId` parameters on service writes, `findByIdForBatch` caller scoping, `*Internal` subscription method scoping) + `TenantPredicateCoverageTest` (JSqlParser + JavaParser SQL static analysis for missing `tenant_id` predicates). New violations now fail the build.
- **`@TenantUnscoped("justification")` + `@TenantUnscopedQuery("justification")`** annotations for explicit, reviewed bypass of the tenant-guard convention. 21 placements across batch jobs, scheduled tasks, and FK-scoped queries — each carrying a non-empty rationale.
- **`SafeOutboundUrlValidator`** — three-layer SSRF guard (scheme/syntax + DNS resolution + dial-time re-resolution) on every outbound URL the platform dials. Designed to mitigate the DNS rebinding bypass class (CVE-2026-27127). Applied to webhook callback URLs, OAuth2 issuer URIs, HMIS endpoints. 31 unit tests covering loopback, link-local (cloud metadata), RFC1918, ULA IPv6, multicast, malformed schemes.
- **`fabt.security.cross_tenant_404s`** Micrometer counter — increments on every `NoSuchElementException`-derived 404, tagged by `resource_type`. Per design D9 intentionally indistinguishable between cross-tenant probes and legitimate "not found" (D3 prevents existence leak). Grafana dashboard `fabt-cross-tenant-security.json` with 7 panels + `$tenant` template variable.
- **Per-tenant metric tagging (D16)** — 9 per-request Micrometer metrics now carry `tenant_id` tag (bed search, availability update, reservation, webhook delivery, HMIS push, DV referral, SSE failures, HTTP not_found, deeplink click). Cardinality budget ≤200 tenants × 9 metrics = ≤1800 series. Batch timers excluded.
- **`app.tenant_id` PostgreSQL session variable** — set on every connection borrow alongside `app.dv_access` and `app.current_user_id`. Defense-in-depth infrastructure for the companion change `multi-tenant-production-readiness` (D14 — tenant-RLS on regulated tables). `TenantIdPoolBleedTest` runs 100 alternating-tenant iterations to confirm no pool bleed.
- **E2E cross-tenant smoke specs** — Playwright `cross-tenant-isolation.spec.ts` + Karate `cross-tenant-isolation.feature` exercise the 5 admin surfaces (OAuth2, API key, TOTP, subscription, access code) with foreign UUIDs against the live deployed system. Run in post-deploy smoke; ≤30s runtime delta per spec.

### Fixed (security)
- **5 VULN-HIGH cross-tenant leaks** — `TenantOAuth2ProviderService.update/delete`, `ApiKeyService.rotate/deactivate`, `TotpController.disableUserTotp`/`adminRegenerateRecoveryCodes`, `SubscriptionService.delete`, `AccessCodeController.generateAccessCode`. Pre-fix: a CoC admin in Tenant A could mutate Tenant B resources by UUID. Post-fix: `findByIdAndTenantId` returns empty → 404 (D3 — no existence leak).
- **2 VULN-MED cross-tenant leaks** — `AccessCodeController.generateAccessCode` admin lookup + `EscalationPolicyService.update`.
- **2 LIVE VULN-HIGH leaks** found during audit — `audit_events` cross-tenant read (V57 added `tenant_id` column + backfill + service-layer filter); webhook callback URL SSRF (D12 three-layer validator above).
- **Final D11 sweep** — `NotificationPersistenceService.send/sendToAll`, `HmisPushService.createOutboxEntries`, `SubscriptionService.updateStatus`, `OAuth2AccountLinkService.linkOrReject`, `ShelterImportService.importShelters` — dropped `UUID tenantId` parameters; sourced from `TenantContext` internally. Family B ArchUnit rule now strict with zero exceptions.
- **`NotificationPersistenceService:169` Javadoc** — corrected misleading "can't happen under RLS" comment (notification table has no RLS — service-layer is the guard per D1).
- **Demo allowlist threat-model audit (`DemoGuardFilter.ALLOWED_MUTATIONS`)** — closed 4 cross-visitor break / persistent-abuse vectors that had been allowlisted on the public demo (`https://findabed.org`) since the original `DemoGuardFilter` commit (`bd14ebe`, 2026-04-02): (1) `POST /api/v1/auth/enroll-totp`, (2) `POST /api/v1/auth/confirm-totp-enrollment` — sets `totp_enabled=true` + bumps `token_version` on the shared seed account, locking out every subsequent visitor (account-hijack vector, severity HIGH per internal triage); (3) `POST /api/v1/subscriptions`, (4) `DELETE /api/v1/subscriptions/*` — outbound-dial amplification + exfiltration via attacker-chosen public webhook URL + persistent state pollution. All 4 now return `403 demo_restricted` with a friendly message. Operators verify these flows via the SSH tunnel pattern (Design D2). 4 regression-guard tests added to `DemoGuardFilterTest`. No real-user impact — the demo personas don't use these surfaces during demos.

### Migrations
- **V57** — `audit_events.tenant_id` column + backfill from `target_user_id`/`actor_user_id` joins + composite index `(tenant_id, target_user_id, timestamp DESC)`. Forward-only, idempotent.
- **V58** — `COMMENT ON POLICY dv_referral_token_access ON referral_token` correction (D5). Comment-only — no behavioral change.

### Docs
- **`docs/security/rls-coverage.md`** — RLS coverage map: 9 RLS-enabled tables + 14 service-layer-only tenant-owned tables, each with policy name, what it enforces, service-layer guard, and cross-tenant test reference.
- **`docs/security/safe-tenant-bypass-sites.md`** — SAFE-sites registry: 16 methods that call bare `findById` on tenant-owned repos but are verified safe (self-path JWT-keyed, FK-chain-scoped, token-hash-keyed, pre-validated). Companion to `TenantGuardArchitectureTest.SAFE_SITES`.
- **`docs/runbook.md`** — new "Cross-Tenant Isolation Observability" section: counter alert thresholds (spike-vs-baseline), SSRF investigation playbook (3 categories), tenant-tagged metrics list, `app.tenant_id` verification SQL.
- **`CONTRIBUTING.md`** — new tenant-owned table allowlist rule: new migrations adding `tenant_id` columns must update both `TENANT_OWNED_TABLES` (TenantPredicateCoverageTest) and `TENANT_OWNED_REPO_NAMES` (TenantGuardArchitectureTest). Build fails on drift.

### Security scanner findings
- **ZAP baseline scan (2026-04-16):** 0 High, 1 Medium, 0 Low. The single Medium is the pre-existing `CSP: style-src unsafe-inline` (4 instances) introduced by IBM Carbon Design System. Accepted risk per warroom review (Marcus Webb + Alex + Jordan + Casey, 2026-04-16) — no realistic exploit path for FABT's no-user-HTML data model; tracked for removal upon IBM resolution of [carbon-design-system/ibm-products#5678](https://github.com/carbon-design-system/ibm-products/issues/5678). Full rationale + compensating controls: `docs/security/csp-policy.md`. Cross-tenant-specific ZAP probes (8 admin surfaces × Tenant A token + foreign UUIDs, 4 SSRF guard probes) all pass: 0 findings.

### Companion change
- `openspec/changes/multi-tenant-production-readiness/` — proposal authored for the architectural items deferred from this audit (per-tenant JWT signing keys via HKDF, per-tenant encryption DEKs, `TenantScopedCacheService`, tenant-RLS on regulated tables realizing D14, per-tenant rate/pool/SSE buffer, file-storage audit, backup runbook). Ships in a follow-up release.

---

## [v0.39.0] — 2026-04-15 — notification-deep-linking Phases 1-4 (Issue #106)

### Added
- **Notification deep-linking** — clicking a bell notification now navigates to the specific referral / hold / escalation row across 3 host pages (coordinator, admin, outreach) via a shared `useDeepLink` hook with an explicit finite-state machine (idle → resolving → awaiting-confirm → expanding → awaiting-target → done | stale). Idempotency guard prevents re-triggering on re-render; unsaved-state confirm guard protects outreach workers from losing in-flight edits; role-aware routing dispatches each notification type to the correct host page.
- **Three-state notification bell** — unread / read-but-not-acted / acted (✓ icon) with a "Hide acted" toggle persisted to `localStorage`. Unread badge continues to count unread only.
- **`CoordinatorReferralBanner` genesis-gap fix** — `GET /api/v1/dv-referrals/pending/count` now returns `firstPending: { referralId, shelterId } | null` as a routing hint. Banner click deep-links to the oldest PENDING referral the caller is authorized to see (design decision D-BP). Click-precedence: if the URL carries a stale referralId from a prior action, server-current `firstPending` wins; if the URL already matches `firstPending`, the click is a no-op (`useDeepLink` is already processing it).
- **"My Past Holds" page** — new top-nav `/outreach/my-holds` for outreach workers. Lists HELD + terminal holds (CANCELLED / EXPIRED / CANCELLED_SHELTER_DEACTIVATED) with status-specific actions. `GET /api/v1/reservations` extended with `status=CSV&sinceDays=N` (back-compat preserved — callers that send only `status=HELD` still work).
- **Admin escalation queue deep-link** — `/admin#dvEscalations?referralId=X` auto-opens the detail modal.
- **`CriticalNotificationBanner` coordinator CTA** — coordinators get a one-click path to their oldest CRITICAL referral (picks via `pickOldestEscalationReferralId`).
- **3 new notification type mappings** — `SHELTER_DEACTIVATED`, `HOLD_CANCELLED_SHELTER_DEACTIVATED`, `referral.reassigned` (previously rendered as `"notifications.unknown"` in the bell dropdown).
- **Observability** — 3 Micrometer metrics (`fabt.notification.deeplink.click.count`, `fabt.notification.time_to_action.seconds` histogram with percentile publishing, `fabt.notification.stale_referral.count`) + 3 Grafana panels on the DV Referrals dashboard.
- **Test coverage** — Playwright: Section 16 banner genesis-gap regression, URL-stale banner regression (D-BP), concurrent-coordinators stale path, 6 axe scans (surfaced 4 Carbon-token dark-mode contrast bugs). Vitest: 28 `useDeepLink` reducer tests, `computeBannerClickTarget` 7 cases, 136 total frontend tests green. Backend: 43/43 `DvReferralIntegrationTest` including 3 cross-tenant 404 tests.

### Fixed
- **Cross-tenant DV referral leak** (security) — `getById`, `accept`, `reject`, `claim`, `release`, `reassign` on `/api/v1/dv-referrals/{id}` routed through `repository.findById(UUID)`, which was tenant-unscoped (RLS on `referral_token` only enforces `dv_access`, not tenant). A dv-access coordinator in Tenant A could read/accept/reject Tenant B referrals by UUID. Renamed repository method to `findByIdAndTenantId(UUID, UUID)`; all 7 service call sites routed through shared `findByIdOrThrow(UUID)` which pulls `tenantId` from `TenantContext`. Returns 404 (not 403) — no existence leak. Broader `findById(UUID)` audit across services tracked in #117.
- **4 dark-mode Carbon-token contrast violations** surfaced by axe — Approve button (EscalatedReferralDetailModal), `CoordinatorReferralBanner`, Accept + Reject buttons (CoordinatorDashboard). Root cause: Carbon text-variant tokens (`color.success`, `color.error`) used as button-fill backgrounds in dark mode gave ~2.4:1 contrast with white text (WCAG AA requires 4.5:1). Added `color.successMid` token; banner now uses `color.errorMid`. All ratios now pass AA in both modes.
- **`CriticalNotificationBanner` 0→1 crash** — rules-of-hooks violation (`useMemo` after early return when `count === 0`) threw `Minified React error #310` when the first CRITICAL notification arrived and blanked the page. `useMemo` moved above the early return.
- **Nav double-highlight** — `Layout.tsx` `isActive` used `pathname.startsWith(path)` which matched both `/admin` and `/admin/dv-escalations`. Rewritten to longest-match + whole-segment. Regression test tracked in #118.

### Migrations
- **V55** — `CREATE INDEX IF NOT EXISTS idx_referral_token_pending_created_at ON referral_token (created_at ASC) WHERE status = 'PENDING'; ANALYZE referral_token;` — partial index specifically shaped for `findOldestPendingByShelterIds`. 14× speedup at NYC pilot scale (1.71 ms → 0.12 ms per `/pending/count`) validated via `pg_stat_statements` A/B/C with 100 runs (canonical harness at `docs/performance/probe-ab-test.sql`). Non-concurrent CREATE INDEX — brief SHARE lock on `referral_token`; sub-second at current scale.

### Docs
- **DBML + ERD** synced to V55 (backfilled 4 previously-drifted `referral_token` indexes).
- **AsyncAPI** synced — 5 previously-undocumented events added (`dv-referral.expired`, `referral.queue-changed`, `referral.claimed`, `referral.released`, `referral.policy-updated`).
- **`FOR-DEVELOPERS.md`** — Section 16 genesis-gap notes, cross-tenant hardening rationale, `useDeepLink` host contract.
- **`docs/runbook.md`** — new "v0.39 Deploy" section with operator-awareness items, post-deploy smoke sequence, rollback criteria.
- **`docs/oracle-update-notes-v0.39.0.md`** — this deploy's Oracle VM runbook.

---

## [v0.38.0] — 2026-04-14 — shelter-activate-deactivate (Issue #108)

### Added
- **Shelter deactivation with cascade** — `PATCH /api/v1/shelters/{id}/deactivate` with reason enum (TEMPORARY_CLOSURE, SEASONAL_END, PERMANENT_CLOSURE, CODE_VIOLATION, FUNDING_LOSS, OTHER). Active bed holds cascade to `CANCELLED_SHELTER_DEACTIVATED` with outreach worker notifications. Deactivation metadata recorded: `deactivated_at`, `deactivated_by`, `deactivation_reason`.
- **DV shelter safety gate** — deactivating a DV shelter with pending referrals returns 409 with `DV_CONFIRMATION_REQUIRED` until `confirmDv: true` is sent. DV deactivation broadcast restricted to dvAccess=true users (VAWA). No shelter address in notification payload.
- **Shelter reactivation** — `PATCH /api/v1/shelters/{id}/reactivate` clears deactivation metadata, publishes `SHELTER_REACTIVATED` audit event with previous reason. Coordinator must update availability after reactivation.
- **Admin shelter list UI** — active/inactive status badges per row, deactivate/reactivate buttons with aria-labels, deactivation confirmation dialog with reason selector, DV safety warning, reactivation confirmation dialog. Full i18n (EN+ES, 22 new keys).
- **Coordinator inactive shelter rendering** — inactive shelters show with muted background, "Inactive" badge, disabled bed update controls (`aria-disabled="true"`), and "Deactivated on {date}" message.
- **Availability + hold guards** — coordinator availability PATCH and outreach hold creation return 409 for inactive shelters.
- **DemoGuard** — `/deactivate` and `/reactivate` blocked with friendly messages for public demo visitors.
- **Sealed `DeactivationResult` interface** — type-safe controller response replacing unsafe `Object` cast.
- **`CancelledHoldSummary` DTO** — cross-module boundary DTO that satisfies ArchUnit module rules for hold cascade.
- **12 integration tests** — deactivation, reactivation, hold cascade, DV safety gate (both branches), notification restriction, audit events, idempotency guards, availability/hold guards, RBAC (coordinator + outreach worker blocked), invalid reason validation.
- **5 Playwright E2E tests** — admin deactivate flow, reactivate flow, DV safety warning dialog, coordinator inactive controls, demo guard API check.

### Fixed
- **CriticalNotificationBanner dark mode contrast** — `color.error` (`#ff8389` in dark mode) replaced with `color.errorMid` (`#b91c1c`) for banner background. White text on light pink = 2.2:1 (fail) → white text on dark red = 6.7:1 (pass). Pre-existing bug, now fixed.
- **Inactive shelter opacity WCAG violation** — `opacity: 0.6` on container elements degraded all child text contrast below AA thresholds. Replaced with `backgroundColor: color.bgSecondary`/`color.bgTertiary` which preserves text contrast. Status badges + "Inactive" label provide the visual distinction instead.
- **Column headers hardcoded English** — admin shelters tab table headers now use `<FormattedMessage>` with i18n keys (EN+ES).

### Migrations
- **V53** — `ALTER TABLE shelter ADD COLUMN deactivated_at TIMESTAMPTZ, deactivated_by UUID REFERENCES app_user(id), deactivation_reason VARCHAR(50)`
- **V54** — `ALTER TABLE reservation ALTER COLUMN status TYPE VARCHAR(50)` + CHECK constraint updated to include `CANCELLED_SHELTER_DEACTIVATED`

---

## [v0.37.0] — 2026-04-14 — shelter-import-documentation (Issue #65)

### Added
- **Import preview endpoint** — `POST /api/v1/import/211/preview-import` returns a dry-run summary (upserts, skipped, errors) without writing to the database. Outreach workers can validate CSV content before committing.
- **Quick-start card on import page** — template download link, example CSV link, format documentation link, and keyboard hint on drop zone. All links use `aria-label` for screen reader clarity.
- **Import preview summary UI** — upsert/skip/error counts displayed with `aria-live="polite"` after preview. Download-errors-CSV button for rows that failed validation.
- **Shelter import format documentation** (`docs/shelter-import-format.md`) — full column reference with 18+ fields, header synonyms, boolean parsing rules, population type enum values, and capacity semantics.
- **CSV templates** — `infra/templates/shelter-import-template.csv` (headers-only) and `shelter-import-example.csv` (3 example rows: emergency, DV, constrained).
- **65+ header synonyms** in TwoOneOneImportAdapter — 10 new synonym blocks covering beds_total, beds_occupied, phone, website, population_types_served, wheelchair_accessible, pets_allowed, ada_accessible, has_transportation, accepting_guests. Flexible boolean parsing (`true/yes/1/Y`) and null-safe integer parsing.
- **bedsOccupied flow** — ShelterCapacityDto extended from 2-arg to 3-arg (populationType, bedsTotal, bedsOccupied). ShelterService.create() and update() plumb occupied counts through. Backward-compatible 2-arg constructor defaults bedsOccupied to 0.
- **Capacity conflict validation** — negative bedsTotal, bedsOccupied > bedsTotal flagged during import with friendly error messages.
- **7 new import integration tests** — preview dry-run, capacity conflict, DV flag notice, bedsOccupied round-trip, null populationTypesServed, and template/example CSV format validation.
- **5 Playwright import tests** — template download, example download, preview flow, error download, and format documentation link.
- **logback-test.xml** — plain-text console output for test runs (replaces JSON encoder), with commented-out SQL_FILE appender for diagnostics.
- **Spanish i18n** — 17 new import-related strings in both EN and ES.

### Fixed
- **@Transactional + RLS ordering** — removed `@Transactional` from `ShelterImportService.importShelters()`. The annotation acquired a DB connection before `callWithContext()` set `dvAccess=true`, causing INSERT RETURNING * on DV shelters to fail RLS SELECT policy (SQL state 42501 misreported as "bad SQL grammar").
- **populationTypesServed NOT NULL** — Spring Data JDBC sends null explicitly, overriding DB DEFAULT. Fixed in `ShelterService.toConstraints()` with null → `new String[0]`.
- **Capacity inflation** — bedsTotal was duplicated across all population types. Fixed: first type receives bedsTotal, others receive 0.
- **DV flag notice** — import notice previously warned "DV status will change" but `buildUpdateRequest` passes null for dvShelter. Corrected to "DV flag is NOT changed by re-import."
- **Bed search filters inactive shelters** — added `AND s.active = TRUE` to `ShelterService.findFiltered()` SQL.

### Changed
- **Admin imports always use dvAccess=true** — `callWithContext()` wrapper ensures DV shelters are visible during CSV import regardless of the admin's personal dvAccess flag.

---

## [v0.36.0] — 2026-04-13 — referral-shelter-name-visibility (#92)

### Added
- **Shelter name in My Referrals** — outreach workers see shelter name + creation time in the referral list, replacing the indistinguishable population-type-only display. Shelter name is snapshotted at referral creation (denormalized for offline resilience, 24h purge cycle makes redundancy negligible).
- **Safety check for deactivated shelters** — `GET /mine` performs a batch shelter lookup; PENDING referrals for inactive or non-DV shelters are flagged as `SHELTER_CLOSED` with phone withheld. ACCEPTED/REJECTED referrals keep their terminal status (Keisha Thompson: "showing 'Shelter closed' on a completed referral causes unnecessary panic").
- **Shelter active flag** (V52) — `shelter.active BOOLEAN NOT NULL DEFAULT TRUE`. Bed search query filters inactive shelters at the SQL level (`AND s.active = TRUE`). BedSearchService retains an in-memory filter as defense-in-depth.
- **Expiry tooltip** — hover over the referral headline shows "Expires at {time} ({N} min remaining)" following the DataAge.tsx native `title=` pattern.
- **DV_REFERRAL_REQUESTED audit event** — audit trail captures shelter_id, shelter_name, and urgency at referral creation.
- **Safety check Micrometer counter** — `fabt.dv.referral.safety.check.count` tagged by reason (SHELTER_CLOSED, SHELTER_MISSING, SHELTER_NOT_DV).
- **10 new integration tests** — accepted-keeps-status, shelter-rename-preserves-snapshot, multiple-referrals-distinct-names, null-shelter-name-backward-compat, inactive-shelter-excluded, audit-event-details, audit-resilience, and the original 3 Gemini-authored tests.
- **Active Changes section in README** — all 8 OpenSpec changes listed with status.

### Fixed
- **i18n: hardcoded English pluralization** — `person/persons` replaced with ICU plural form `{count, plural, one {# person} other {# persons}}` in EN and ES.
- **i18n: Spanish "VD" abbreviation** — replaced with "violencia doméstica" in sentence contexts (4 strings). Short UI labels kept abbreviated.
- **Accessibility: ARIA list semantics** — referral list container uses `role="list"` with `role="listitem"` children. Screen readers now announce "My DV Referrals, list, N items."
- **Mobile overflow** — referral headline reduced from 4-part to 3-part format (`{status} — {shelter} — {time}`) with CSS `text-overflow: ellipsis`. Population type moved to secondary line.
- **Playwright silent skip** — referral list assertion changed from conditional `if (count > 0)` to `await expect(toggle).toBeVisible()` per `feedback_never_skip_silently`.
- **Wrong package.json** — `playwright` accidentally added to `frontend/package.json` devDependencies instead of `e2e/playwright/`. Removed.
- **@Transactional on controller** — removed from `listMine()` and `listPending()`. Project convention: transactions on service methods, not controllers.
- **Dead 2-arg overload** — removed unused `ReferralTokenResponse.from(token, phone)`.
- **Metric naming** — `fabt.dv-referral.safety-check.count` → `fabt.dv.referral.safety.check.count` (dots, not hyphens).
- **CORS + nginx documentation** — added FABT_CORS_ALLOWED_ORIGINS and Playwright BASE_URL guidance to FOR-DEVELOPERS.md.

### Changed
- **V51 migration includes backfill** — existing referral tokens receive `shelter_name` from their associated shelter via `UPDATE ... FROM shelter WHERE shelter_name IS NULL`. Elena Vasquez overruled the original "avoid backfilling" note.

### Migrations
- **V51** — `ALTER TABLE referral_token ADD COLUMN shelter_name VARCHAR(255)` + backfill UPDATE
- **V52** — `ALTER TABLE shelter ADD COLUMN active BOOLEAN NOT NULL DEFAULT TRUE`

---

## [v0.35.1] — 2026-04-12 — coordinator UX hotfix

### Fixed
- **Escalation CTA dead-end for coordinators** — "Review pending escalations" button only renders for COC_ADMIN and PLATFORM_ADMIN roles. Coordinators still see the CRITICAL banner text.
- **Coordinator dashboard status text** — "Total Beds" label replaced with "{N} assigned shelters" ICU plural form.

---

## [v0.35.0] — 2026-04-12 — coc-admin-escalation (#82)

### Added
- **CoC admin DV escalation queue** — pending DV referrals surface in the admin panel with claim/release/reassign/accept/deny lifecycle. Atomic claim with TOCTOU-safe `UPDATE ... RETURNING`. Soft-lock for 10 minutes, `Override-Claim` header for stealing, SPECIFIC_USER reassign breaks the escalation chain.
- **Per-tenant escalation policy** (V46) — append-only, versioned, configurable thresholds per CoC operational rhythm. Frozen-at-creation: each referral records the policy version active at creation time; mid-flight policy edits only affect new referrals (chain-of-custody invariant).
- **Escalation policy admin UI** at `/admin#dvEscalations` — table + detail modal + policy editor on desktop, card list on mobile. 4 SSE event types keep every admin's queue live (`referral.claimed`, `referral.released`, `referral.queue-changed`, `referral.policy-updated`).
- **CriticalNotificationBanner CTA** — "Review N pending escalations →" navigates to the escalation queue tab.
- **4 Micrometer metrics** — `fabt.escalation.batch.duration` (histogram), escalation policy Caffeine cache stats via CaffeineCacheMetrics, `fabt.dv-referral.claim.duration` (histogram by outcome), `fabt.dv-referral.claim.auto-release.count` (counter). 4 Grafana panels on the DV Referrals dashboard.
- **T-55a /manual-hold API Playwright** — 3 API-level scenarios including Prometheus counter-increment regression guard for Issue #102 RCA SecurityConfig fix.
- **ReferralEscalationPerfTest** — 200-referral regression guard (763ms measured, 60s budget).
- **EscalationPolicyServiceCacheMetricsTest** — 3 assertions pinning Caffeine cache stats as FunctionCounter.
- **Tomás Herrera accessibility persona** added to PERSONAS.md — WCAG 2.1 AA engineering advocate, former GSA 18F.

### Fixed
- **Dark mode `--color-error-mid` contrast** — `#f87171` (2.76:1 vs white) → `#b91c1c` (6.7:1). Pre-existing bug newly exercised by the cocadmin notification seed row. NotificationBell unread-count badge was the failing element. color-system.spec.ts now 6/6 green.

### Changed
- **cocadmin `dv_access` flipped to `true`** in seed-data.sql (fresh installs) and V50 migration (existing Oracle demo). Required for the escalation queue — CoC admins operating the DV workflow must see DV-protected data through RLS.
- **DV canary test** updated — creates a dedicated `dvAccess=false` COC_ADMIN user inline instead of depending on cocadmin's seed state. Per isolated test data policy.
- **Pre-release documentation audit** — version numbers updated to v0.35.0 across README, FOR-DEVELOPERS, architecture.md, WCAG-ACR, sustainability-narrative, theory-of-change. "VAWA Compliance Checklist" → "VAWA Self-Assessment Checklist" across 6 files. DBML updated with escalation_policy table and referral_token columns. Stale test counts corrected (586/338/42). Fabricated pilot city references removed from MCP-BRIEFING, proposal, and load test plan. Demo pages updated: "not yet deployed" → accurate demo-deployment framing, v0.12.0 badge removed, "Privacy Guarantee" → "Privacy Design", grant template placeholders replaced.

### Migrations
- **V46** — `CREATE TABLE escalation_policy` (append-only, per-tenant, NULLS NOT DISTINCT unique constraint, platform default seed)
- **V47** — `ALTER TABLE referral_token ADD COLUMN escalation_policy_id, claimed_by_admin_id, claim_expires_at` + partial index for auto-release scheduler
- **V48** — `ALTER COLUMN audit_events.actor_user_id DROP NOT NULL` (no-op — V44 already applied this in v0.34.0; preserved for lineage)
- **V49** — `ALTER TABLE referral_token ADD COLUMN escalation_chain_broken BOOLEAN DEFAULT FALSE`
- **V50** — `UPDATE app_user SET dv_access = true` for dev cocadmin UUID (idempotent, fresh-install safe)

---

## [v0.34.0] — 2026-04-11 — bed-hold-integrity (Issue #102 RCA)

> v0.33.0 (coc-admin-escalation) has not yet shipped at the time of this
> release. bed-hold-integrity branched directly from v0.32.3. Both
> branches' database migrations renumbered their `V4x` files to avoid
> collision when the branches eventually land on main. See the
> [bed-hold-integrity IMPLEMENTATION-NOTES](../openspec/changes/bed-hold-integrity/IMPLEMENTATION-NOTES.md)
> for the migration rename rationale.

### Fixed

- **CRITICAL — phantom `beds_on_hold` drift corrupting bed search**
  (Issue [#102](https://github.com/ccradle/finding-a-bed-tonight/issues/102)).
  `bed_availability.beds_on_hold` is the denormalized count that drives the
  bed search formula `beds_available = beds_total - beds_occupied - beds_on_hold`.
  Three independent write paths could write the cache out of sync with the
  source of truth (`COUNT(*)` of `HELD` reservations): delta-math-against-stale-
  baseline in `ReservationService.adjustAvailability`, lower-bound-only
  validation in the `PATCH /availability` path, and seed file inserting
  `beds_on_hold > 0` rows without matching reservation rows. Once drift was
  introduced, no path corrected it. Live demo had 17 shelter+population pairs
  with phantom holds totalling 24 beds through v0.32.3. **Program-harm risk in
  real-tenant deployments:** outreach workers searching for beds are silently
  routed away from shelters that actually have capacity — a person seeking
  shelter is told "no" when there's a bed available. Sam Okafor's framing:
  the worst kind of bug for FABT, silently invisible, biased toward affecting
  the most vulnerable populations.
- **CRITICAL — coordinator `/manual-hold` endpoint returned 403 at the
  Spring Security filter level.** `SecurityConfig.java:172` had a POST
  `/api/v1/shelters/**` catch-all that only admitted `COC_ADMIN` and
  `PLATFORM_ADMIN`. The new `POST /api/v1/shelters/{id}/manual-hold` endpoint
  matched this wildcard, so every coordinator call was rejected at the filter
  chain before `@PreAuthorize` or the controller's `isAssigned` check could
  run. Discovered during the pre-ship smoke test for bed-hold-integrity; the
  original IMPLEMENTATION-NOTES documented it as a "test infra wrinkle" when
  it was actually a production bug. Had this shipped unfixed, every
  coordinator in every real-tenant deployment who tried to create an offline
  hold (phone reservation, expected guest) would have been silently 403'd.
  See [IMPLEMENTATION-NOTES §A](../openspec/changes/bed-hold-integrity/IMPLEMENTATION-NOTES.md).

### Added — structural fix bundle

- **Single write-path discipline for `beds_on_hold`**
  (`ReservationService.recomputeBedsOnHold`). Replaces delta math in all
  four call sites (`createReservation`, `confirmReservation`,
  `cancelReservation`, `expireReservation`). Every write reads the actual
  `COUNT(HELD)` from the reservation table and writes a fresh
  `bed_availability` snapshot — no more trust in stale baselines.
- **`POST /api/v1/shelters/{id}/manual-hold` endpoint**
  (`ManualHoldController`) — creates a real `reservation` row for the
  legitimate "coordinator marks beds as held for offline reasons" use case
  (phone reservations, expected guests). Goes through
  `recomputeBedsOnHold` so `beds_on_hold` stays consistent. Idempotency
  key derived from `(userId, shelterId, populationType, current_minute)`
  hashed via `UUID.nameUUIDFromBytes` to fit the 36-char column width.
  `DemoGuardFilter` friendly-blocks this path in demo profile (would
  interfere with other visitors' bed search results).
- **`AvailabilityController` PATCH ignores client-supplied `bedsOnHold`**.
  Field is deprecated (Javadoc on `AvailabilityUpdateRequest.bedsOnHold`),
  logged as WARN if non-null and non-zero, will be hard-rejected in
  v0.35.0. Eliminates drift source #2.
- **Spring Batch reconciliation tasklet
  (`BedHoldsReconciliationJobConfig`)** — 5-minute cadence, defense in depth.
  `findDriftedRows()` SELECT-JOINs latest snapshots with HELD counts; every
  drifted pair gets a corrective `recomputeBedsOnHold` call plus a
  `BED_HOLDS_RECONCILED` audit row. Wrapped in per-row
  `TenantContext.runWithContext(tenantId, true, ...)` so DV shelter rows
  are visible under RLS and corrections bind the right tenant. Uses
  `ResourcelessTransactionManager` on the step so per-row failures don't
  mark the outer transaction rollback-only (the
  `feedback_transactional_eventlistener` gotcha applies here too).
- **`AuditEventTypes.BED_HOLDS_RECONCILED` constant** — shared audit event
  action string used by both the reconciliation tasklet AND the V45 backfill
  migration.
- **`V44__audit_events_allow_null_actor.sql`** — drops `NOT NULL` on
  `audit_events.actor_user_id` so system-actor audit writes can use `NULL`.
  Idempotent with coc-admin-escalation's V42.
- **`V45__backfill_phantom_beds_on_hold.sql`** — one-time correction
  migration. Writes corrective `bed_availability` snapshots for every
  drifted `(shelter, population)` pair, plus matching
  `BED_HOLDS_RECONCILED` audit rows (compound CTE with `INSERT ...
  RETURNING` → audit row join). Per Casey Drummond's chain-of-custody ask
  in the war room — the backfill is a system-initiated state change and
  must be auditable.
- **Seed `infra/scripts/seed-data.sql` backs 3 orphan `beds_on_hold > 0`
  rows with 5 HELD reservations**, plus a Component 6 ordering fix block
  that writes fresh `bed_availability` snapshots after the reservation
  inserts. Without the ordering fix, V45 runs during Spring context init
  before the seed reservations exist, writes corrective snapshots of 0,
  then the seed reservations get inserted → reverse drift that
  reconciliation catches 5 minutes later but leaves a 5-minute phantom-LOW
  window on every `--fresh` restart. The ordering fix block uses
  `clock_timestamp()` (strictly later than V45's rows) and is wrapped in
  a single `BEGIN; ... COMMIT;` transaction with the reservation inserts
  per Elena Vasquez (war room).
- **`BedHoldsInvariantTest`** — Riley Cho's gating test class. Asserts
  `beds_on_hold === COUNT(HELD reservations)` after every lifecycle event
  (create, cancel, expire, confirm, manual hold, explicit recompute).
  Load-bearing regression guard — any future refactor that reintroduces
  delta math fails this test loudly.
- **`BedHoldsReconciliationJobTest`** — 4 tests covering the tasklet end
  to end: seeded drift correction, audit row write, no-drift-no-work,
  per-row failure continuation.
- **`OfflineHoldEndpointTest`** — 5 tests covering the new `/manual-hold`
  endpoint. **The `coordinator_creates_offline_hold_succeeds_when_assigned`
  test uses real `coordinatorHeaders()` (not admin bypass)** — this is the
  production-path coverage that was originally missing and that caught the
  SecurityConfig filter bug. The
  `coordinator_not_assigned_to_shelter_403` test now asserts that the
  `fabt.http.access_denied.count` counter incremented by 1, which proves
  the rejection came from the controller's `isAssigned` branch
  (GlobalExceptionHandler increments the counter) and not from the
  SecurityConfig filter chain (does not). Regression guard for Marcus
  Webb's concern that the two 403 paths were indistinguishable.
- **`ManualHoldController.create()` Javadoc** documents the two-layer
  authorization contract (filter chain admits roles, controller body
  enforces shelter assignment) so a future refactor of either layer can
  see the contract it's breaking.

### Changed

- `SecurityConfig.java:172` — added explicit
  `POST /api/v1/shelters/*/manual-hold` matcher admitting `COORDINATOR`,
  `COC_ADMIN`, `PLATFORM_ADMIN` BEFORE the broader `POST /shelters/**`
  rule. Spring matchers are first-match-wins.
- `DemoGuardFilter.getBlockMessage` — friendly-block message for
  `/api/v1/shelters/{id}/manual-hold` ("Manual offline holds are disabled
  in the demo environment — would interfere with other visitors' bed
  search results"). Path is intentionally NOT allowlisted (cross-visitor
  impact, like reassign).
- Three pre-existing tests updated for server-managed `bedsOnHold`:
  `BedAvailabilityHardeningTest.tc_1_7_*` rewritten to place real
  reservations first; `OverflowBedsIntegrationTest.overflow_doesNot_*`
  and `AvailabilityIntegrationTest.test_shelterDetail_*` changed hold
  inputs from non-zero to zero since the cached value is no longer
  client-supplied.

### Migration ordering and sequencing

- V44 and V45 renumbered from the IMPLEMENTATION-NOTES' original V40/V41
  to avoid collision with coc-admin-escalation's V40-V43 on shared
  volumes. V44/V45 were also **swapped** late in the cycle after the war
  room: V44 is now the `NOT NULL` drop (previously V45), V45 is now the
  backfill (previously V44). This ordering is required so V45's audit
  row inserts can use `actor_user_id = NULL`. Flyway runs migrations in
  version order, so V44 → V45 is guaranteed.

### Pre-existing non-blockers tracked separately

4 Playwright failures discovered during the pre-ship verification are
pre-existing on main and do not block this release. Tracked in
[#103](https://github.com/ccradle/finding-a-bed-tonight/issues/103):
`notifications.spec.ts:101` test isolation, `persistent-notifications.spec.ts:54`
seed dependency, two `totp-and-access-code.spec.ts` copy/testid drifts,
plus a Playwright-config Vitest contamination from the v0.32.3 hotfix.

### Affected versions (phantom beds_on_hold)

- **Introduced:** gradually over multiple releases, starting from the
  initial seed-data.sql orphan rows. Delta math in `adjustAvailability`
  has been the primary propagator since the reservation lifecycle was
  added.
- **Detected in:** v0.32.3 live demo (2026-04-11 founder RCA —
  [GH #102](https://github.com/ccradle/finding-a-bed-tonight/issues/102)).
- **Fixed in:** v0.34.0 (this release).

### Deployment notes

- V44 + V45 migrations run automatically during backend startup.
- V45 backfill on the live demo is expected to correct **17 drifted
  pairs** (24 total phantom beds) and write 17 `BED_HOLDS_RECONCILED`
  audit rows with `correction_source = 'V45_backfill'`.
- Post-deploy verification includes a real-coordinator curl against
  `POST /api/v1/shelters/{id}/manual-hold` to confirm the SecurityConfig
  fix is live. See `docs/runbook.md` for the exact command.
- Rollback: redeploy v0.32.3 backend jar. V44 and V45 leave append-only
  state (no UPDATE, no DELETE), so rolling back the code does not
  corrupt existing data — it just re-introduces the original drift until
  the next forward deploy.

### Disclosure

If any coordinator was trained on `/manual-hold` between the merge of
`bed-hold-integrity` and the v0.34.0 deploy, notify them that the
coordinator path was unavailable in that window and verify they can
reach the endpoint now. See
[`docs/runbook.md`](docs/runbook.md) "Disclosures" section for the
trainer email template (same pattern as the v0.32.3 hotfix disclosure).

---

## [v0.32.3] — 2026-04-11 — Notification Bell Accept/Reject Render Fix (Hotfix)

### Fixed
- **CRITICAL — Persistent DV referral notifications rendered as "rejected" regardless of actual status.** `NotificationBell.getNotificationMessageId` read `data.status` directly, but persistent notifications loaded from the database carry their domain-event payload as a JSON **string** under `data.payload`. For every persisted `dv-referral.responded` or `referral.responded` notification, `data.status` was `undefined`, the check fell through to the else branch, and the UI rendered `notifications.referralRejected` — even when the backend had correctly published `status: 'ACCEPTED'` and the database row carried that value in the payload. Live SSE push notifications received during an active session were unaffected because the domain event puts the status directly on `data`.
- **Secondary — Shelter name on `availability.updated` notifications failed to render** for persistent notifications via the same payload-shape bug at `NotificationBell.tsx` line 322. Users saw "A shelter updated availability" with no shelter name attached when the notification was loaded from the database. Live SSE events rendered correctly. Same fix, same module.

### Affected versions
- **Introduced:** commit `8ebb666` (2026-04-08), "Add persistent notifications: DB-backed bell badge, coordinator banner, DV escalation (#77)". Before this commit, the codebase only had SSE push notifications, which always carry status on `data` directly, and the code was correct.
- **Shipped in:** v0.31.0, v0.31.1, v0.31.2, v0.32.1, v0.32.2.
- **Live impact on findabed.org:** every user who logged in and viewed the notification bell saw "rejected" text for their accepted DV referrals, and missing shelter names on availability updates, from the v0.31.0 deploy until this hotfix. This is a demo site with synthetic data — **no real survivors were affected** — but trainers, funders, and onboarding CoC admins who used the demo during this window may have formed incorrect mental models of the workflow. If you trained anyone between 2026-04-08 and today, a brief heads-up email noting the visual bug and the correct behavior is recommended. See [docs/runbook.md](docs/runbook.md) for the disclosure note template.

### Added
- **`frontend/src/components/notificationMessages.ts`** — extracted `parseNotificationPayload`, `getNotificationMessageId`, `getNotificationMessageValues`, `getNavigationPath` from `NotificationBell.tsx` into a standalone module so they can be unit-tested in isolation without mounting the React component. Every future read of notification payload fields must use `parseNotificationPayload` + the `data.x ?? payload.x` fallback pattern documented in that file's header comment.
- **`frontend/src/components/notificationMessages.test.ts`** — 20 Vitest unit tests covering both data shapes (live SSE direct `data.*` + persistent `data.payload` JSON string) across both directions (ACCEPTED + REJECTED) across both event type spellings (`dv-referral.responded` + `referral.responded`), plus `parseNotificationPayload` happy path + malformed + missing + wrong-type edge cases, plus `getNotificationMessageValues` for `shelterName`/`status`/`count` extraction. These tests are the load-bearing regression guard. A future refactor that reintroduces the single-shape read fails all four `persistent …` tests loudly.
- **`frontend/package.json` test script** — `"test": "vitest run"` and `"test:watch": "vitest"` added so the test infrastructure is discoverable to CI and future contributors. Previously there was no npm test script despite Vitest being installed.

### Changed
- `NotificationBell.tsx` — imports the extracted helpers; the inline `getNotificationMessageId`, `getNotificationMessageValues`, and `getNavigationPath` definitions are removed. Behavior is identical for live SSE events; persistent notifications now render correctly.
- The `availability.updated` shelter name render path at the former line 322 now routes through `getNotificationMessageValues(notification).shelterName` so persistent availability notifications display the shelter name consistently with live ones.

### Test Results
- Frontend: **35 passed** (20 new notification tests + 15 pre-existing offlineQueue tests), 0 failures
- `npm run build` — tsc strict + Vite production build pass clean, 0 errors, 0 warnings beyond the existing chunk-size notice
- Manual verification: create a DV referral as dv-outreach, accept as cocadmin via the escalation queue, log back in as dv-outreach, open notification bell — correctly shows "A shelter accepted your referral"

### Not included in this hotfix (deferred to v0.33.0)
- Playwright E2E spec for the full create → accept → verify-rendered-text round-trip. The Vitest unit tests + manual verification are sufficient for a targeted hotfix; the broader E2E build-out is part of Riley Cho's Session 7 testing work.
- Related notification bell empty-state test fix (different bug, task #123) — deferred to v0.33.0.

### Deployment
- No database migrations.
- No backend code changes (version bump only — the backend was already publishing the correct payload).
- Frontend-only change, single JS bundle rebuild.
- Rollback plan: redeploy v0.32.2 backend jar + frontend dist. No schema state change to undo.

---

## [v0.32.2] — 2026-04-10 — Webhook Read Timeout Fix

### Fixed
- **Webhook delivery read timeout** — `WebhookDeliveryService` documented a 30s read timeout in design D3 but only the connect timeout (10s) was actually wired into `JdkClientHttpRequestFactory`. JDK `HttpClient` has no per-client read timeout, so a hanging webhook subscriber would block a virtual thread until the JVM died. Marcus Webb's lens: documented timeouts that don't exist are a security gap. Discovered while writing `WebhookTimeoutTest` — exactly what the test was for.

### Added
- **Configurable webhook timeouts** — both timeouts are now constructor-injected and configurable:
  - `fabt.webhook.connect-timeout-seconds` (env: `FABT_WEBHOOK_CONNECT_TIMEOUT_SECONDS`, default `10`)
  - `fabt.webhook.read-timeout-seconds` (env: `FABT_WEBHOOK_READ_TIMEOUT_SECONDS`, default `30`)
  - Defaults preserve the original D3 contract. Slow legacy partners can be granted extended timeouts via env var without code changes.
- **`WebhookTestEventDeliveryTest`** (T-25) — 4 integration tests covering the `POST /api/v1/subscriptions/{id}/test` endpoint: HMAC signing format, X-Test-Event header, JSON body shape, success/failure recording, 404 on missing subscription. Uses WireMock to verify the full transport path.
- **`WebhookTimeoutTest`** (T-25a) — 2 integration tests verifying the read timeout fires (1s configured timeout vs 3s WireMock delay → completes in ~1.1s, failure recorded, never reports the upstream's would-be 200) and that fast endpoints under the timeout still succeed.
- **WireMock 3.13.2** test dependency (`org.wiremock:wiremock-standalone`, test scope). Spring Framework explicitly recommends mock web servers over `MockRestServiceServer` for RestClient testing because they exercise the real transport layer and can simulate timeouts. Validated against Java 25 / Spring Boot 4. Matches portfolio standard `PLATFORM-STANDARDS.md §10`.

### Changed
- `WebhookDeliveryService` constructor signature: added `@Value("${fabt.webhook.connect-timeout-seconds:10}")` and `@Value("${fabt.webhook.read-timeout-seconds:30}")` parameters. Spring DI handles defaults — existing test contexts continue to work without overrides.

### Test Results
- Backend: **502 passed**, 0 failures, 0 errors (up from 425 at v0.30.0)
- ArchUnit: **22 passed** — modular monolith boundaries intact
- Webhook test classes: 20 (existing) + 4 (T-25) + 2 (T-25a) + 6 (resilience) = 32, all green

### Spec
- `openspec/changes/platform-hardening/`: tasks T-25, T-25a, T-43, T-PD-2, T-9a, T-24g marked done with evidence; T-24b and T-64l marked REJECTED with rationale (the implementation pattern eliminated the cases the tests would have covered); design D3a documents the timeout configurability decision.

---

## [v0.32.1] — 2026-04-09 — Bed Search Performance Optimization

### Changed
- **Bed search query optimized** — rewrote `findLatestByTenantId()` from `SELECT DISTINCT` subquery to recursive CTE skip scan. Uses existing indexes (no schema change). Verified functionally equivalent across multiple tenants. All 44 availability tests pass.

---

## [v0.32.0] — 2026-04-09 — Charlotte Pilot Readiness

### Added
- **Coordinator-shelter assignment UI** (#91) — searchable combobox + removable chips on shelter edit (W3C APG), read-only chips on user edit drawer. `GET /users/{id}/shelters`, `GET /shelters/{id}/coordinators` endpoints.
- **Notification pagination** (#83) — `GET /notifications?page=0&size=20` with `{items, page, size, hasMore}` response. "Load more" button in bell dropdown.
- **Email password reset** (#36) — `POST /forgot-password` + `POST /reset-password`. SHA-256 token hashing (OWASP), 256-bit SecureRandom tokens, 30-min expiry. DV users blocked (NNEDV). Generic email (no platform name). GreenMail test infrastructure.
- **Webhook retry + circuit breaker** (#51) — resilience4j Retry (3 attempts, exponential backoff) + CircuitBreaker (sliding window 20, 50% threshold). Config-driven via application.yml.

### Fixed
- **DV referral expiry** (v0.31.2) — `@Transactional` on `expireTokens()` acquired JDBC connection before dvAccess=true was set, making DV tokens invisible. 3 stuck tokens on demo site (oldest 7 days).
- **Notification dismiss** — X button now calls mark-read API (was client-only, CRITICAL notifications reappeared on refresh).
- **tokenVersion on password change** — `PasswordController.changePassword()` and admin `resetPassword()` now increment tokenVersion to invalidate all existing JWTs immediately.

### Changed
- Notification `GET /notifications` response changed from `List<Notification>` to `{items, page, size, hasMore}` (breaking API change, documented in @Operation).
- Scheduled job logging: `log.debug` for zero-result runs, `log.info` when rows affected (reduces log volume).
- `EmailService` conditionally loaded (`@ConditionalOnProperty("spring.mail.host")`).

---

## [v0.31.2] — 2026-04-09 — DV Referral Expiry Fix

### Fixed
- **DV referral tokens stuck in PENDING** — `@Transactional` on `expireTokens()` eagerly acquired a JDBC connection before `TenantContext.runWithContext()` set dvAccess=true. The RLS-aware DataSource read dvAccess=false, making DV shelter referral tokens invisible to the UPDATE query. Tokens remained PENDING indefinitely (3 stuck on demo site, oldest 7 days).
- **DV terminal tokens never purged** — same root cause in `purgeTerminalTokens()`. EXPIRED DV tokens were never hard-deleted by the hourly purge job.

### Changed
- Removed `@Transactional` from `expireTokens()` and `purgeTerminalTokens()` — single-statement SQL is already atomic. JdbcTemplate now acquires connections lazily inside `runWithContext` where dvAccess=true.
- Added fail-fast assertion: `if (!TenantContext.getDvAccess()) throw IllegalStateException` — prevents silent zero-row failures.
- Added diagnostic logging: every scheduled run now logs dvAccess state and affected row count, even when 0 rows.

### Added
- `DvReferralExpiryRlsTest` — integration test calling `expireTokens()` without outer TenantContext (as `@Scheduled` does). Proves DV tokens are correctly expired.
- Troubleshooting entry in FOR-DEVELOPERS.md: `@Transactional + runWithContext` pattern rule.

---

## [v0.31.1] — 2026-04-09 — Notification RLS Hotfix

### Fixed
- **Escalation dedup failure** — per-user RLS policy blocked the dedup SELECT, causing 144 duplicate escalation notifications in 2 hours on demo site. Root cause: per-user RLS has no "see all" value for system operations.
- **Cleanup job silent failure** — DELETE WHERE clause evaluation went through per-user SELECT RLS policy, matching zero rows.
- **INSERT RETURNING failure** — Spring Data JDBC's `save()` triggers SELECT policy on RETURNING clause.

### Changed
- **V38 migration**: replaced per-user SELECT + UPDATE RLS policies with unrestricted `USING (true)`. Service layer enforces per-user access via `WHERE recipient_id = ?` in all repository queries.
- **markRead/markActed**: controller now extracts userId from JWT and passes to repository (replaces RLS as security boundary).
- **Removed all RESET ROLE hacks**: eliminated raw connections, set_config overrides, and @Transactional workarounds from NotificationPersistenceService and ReferralEscalationJobConfig.

---

## [v0.31.0] — 2026-04-09 — Persistent Notifications (#77)

### Added
- **Persistent notification store** — PostgreSQL `notification` table with JSONB payload, severity tiers (INFO, ACTION_REQUIRED, CRITICAL), 4 granular RLS policies. Notifications survive logout/restart.
- **Bell badge from DB** — REST count on mount (source of truth), SSE real-time increment/decrement, dedup by notification ID. Badge shows accurate unread count immediately on login.
- **Coordinator referral banner** — persistent red banner with pending DV referral count, SSE real-time updates, not dismissable (resolves when referrals are actioned).
- **CRITICAL notification banner** — persistent at top of page until acted on (Design D3), `role="alert"` for screen readers.
- **DV referral escalation** — Spring Batch job (every 5 min): T+1h reminder to coordinator, T+2h CRITICAL to CoC admin, T+3.5h expiry warning to coordinator + worker, T+4h expired to worker. Dedup via functional index on `payload->>'referralId'`.
- **Notification event listeners** — `@TransactionalEventListener(AFTER_COMMIT)` for referral requested/responded, surge activated/deactivated, reservation expired.
- **Notification REST API** — 6 endpoints: list, count, stream (SSE), mark read, mark acted, mark all read. "Mark all read" excludes CRITICAL (Design D3).
- **DV coordinator seed user** — `dv-coordinator@dev.fabt.org` (COORDINATOR + dvAccess=true), assigned to all 3 DV shelters. Receives referral notifications.
- **Coordinator pending count endpoint** — `GET /api/v1/dv-referrals/pending/count` for dashboard banner.
- **33 backend integration tests** — RLS policies, escalation batch job, referral/surge/reservation notifications, cleanup, cross-tenant isolation, zero-PII payloads.
- **8 Playwright E2E tests** — bell badge, CRITICAL banner, mark-as-read, DV isolation, i18n rendering, WCAG compliance.
- **11 i18n keys** (en + es) for surge, reservation expiry, escalation thresholds, coordinator banner, critical banner.

### Changed
- **TenantContext** extended with `userId` for notification RLS (`app.current_user_id` set on every JDBC connection).
- **RlsDataSourceConfig** sets `app.current_user_id` (nil UUID when no user context — fails closed).
- **BatchJobScheduler** supports `dvAccess` flag — wraps job execution in TenantContext before Spring Batch acquires connections.
- **JsonString** `@JsonValue` annotation for correct REST serialization of JSONB payloads.
- **DemoGuard** allowlists notification mutation endpoints (read/acted/read-all).
- **Duplicate referral error** — descriptive "You already have a pending referral for this shelter" instead of generic 409.

### Database
- V35: `notification` table, 4 RLS policies (SELECT/UPDATE by recipient, DELETE/INSERT unrestricted), partial index on unread, tenant index
- V36: Functional index on `notification((payload ->> 'referralId'))` for escalation dedup
- V37: Partial index on `referral_token(status, expires_at) WHERE status = 'PENDING'` for expiry job

---

## [v0.30.1] — 2026-04-08 — Surge Banner Contrast Fix (#79)

### Fixed
- **WCAG 1.4.3 Contrast** — Admin Surge tab "Active since" timestamp used `color.textTertiary` (gray) on dark red gradient background. Changed to `color.textInverse` (white). Same pattern as the v0.29.5 fix for outreach search and coordinator dashboard surge banners — this instance was missed during the admin panel extraction.

---

## [v0.30.0] — 2026-04-08 — Platform Hardening (#51)

### Added
- **API key lifecycle** — rotate with 24h grace period (old + new key both authenticate), revoke (immediate, clears grace), 256-bit key entropy (32 bytes), `lastUsedAt` tracking. Admin UI: confirm dialogs, 3-state status badges (Active/Grace Period/Revoked), grace period countdown.
- **Webhook subscription management** — pause/resume toggle, send test event (inline result), expandable delivery log (last 20 attempts, secrets redacted, 1KB truncated), delete with confirmation. 5-state status badges (Active/Paused/Failing/Deactivated/Cancelled). Auto-disable at 5 consecutive failures, reset on re-enable.
- **Per-IP API key rate limiting** — Bucket4j + Caffeine cache (10K max IPs, 10m TTL). Returns 429 with `Retry-After`, `X-RateLimit-Limit/Remaining/Reset` headers. Nginx edge rate limit at 1r/s with burst=20.
- **Server-side retry** — Spring Framework 7 native `@Retryable` on availability snapshots (2 retries, 100ms backoff, exponential). AOP self-invocation fix: separate `AvailabilityRetryService` class.
- **AES-256-GCM secret encryption** — generalized `SecretEncryptionService` (from TOTP-only `TotpEncryptionService`). Webhook callback secrets encrypted at rest, decrypted for HMAC computation. Dev-key-in-prod rejection.
- **7 Playwright tests** for API key and subscription management UI
- **Seed data** — 3 API keys (all badge states), 3 subscriptions (Active/Failing/Deactivated), 6 delivery log entries
- 63 i18n keys (en + es) for API key lifecycle and webhook management

### Changed
- **Backend DTOs** — `ApiKeyResponse` now includes `lastUsedAt`, `oldKeyExpiresAt`; `SubscriptionResponse` includes `consecutiveFailures`
- **`SubscriptionStatus` union type** — compile-time safety for 5 status values
- **Dev nginx rate limits** — relaxed to 30r/s (vs 1r/s production) in `00-rate-limit-dev.conf` for Playwright test reliability

### Fixed
- **9 pre-existing Playwright failures** — 7 caused by nginx `api_edge` rate limiting throttling rapid test API calls (RCA: 1r/s limit on all `/api/` paths in dev). 2 caused by reservation panel double-toggle bug (hold handler opens panel, test re-toggled it closed) + shelter detail modal missing Escape key support.
- **WCAG 2.1.1 Keyboard** — shelter detail and DV referral modals now support Escape dismiss (WAI-ARIA dialog pattern: `tabIndex={-1}`, `ref`, `useEffect` auto-focus, `role="dialog"`, `aria-modal`).
- **CI: DV canary job** — added `FABT_TOTP_ENCRYPTION_KEY` env var (required since `KarateRunnerTest` runs all features including subscription-crud which encrypts webhook secrets).

### Security
- API key entropy: 128-bit → 256-bit (32 bytes, `SecureRandom`)
- Webhook response body redaction: Bearer tokens, AWS keys, API keys, emails, SSNs, credit card numbers — 6 regex patterns applied before database persistence
- `WebhookDeliveryLog` truncates response body to 1KB in entity constructor
- Demo guard blocks all new mutation endpoints (revoke, rotate, pause, test) on public demo site

### Database
- V33: `old_key_hash`, `old_key_expires_at` columns on `api_key` table (grace period support)
- V34: `webhook_delivery_log` table + `consecutive_failures` column on `subscription`

### Documentation
- `schema.dbml`: webhook_delivery_log, api_key grace period, subscription failures
- `asyncapi.yaml`: webhook.test-delivered, subscription.auto-disabled channels
- `FOR-DEVELOPERS.md`: API reference for 6 new endpoints, rate limit configuration
- `erd.svg`: regenerated from updated DBML
- `WCAG-ACR.md`: updated to v0.30.0 with modal Escape fixes

### Test Results
- Backend: 425 passed, 0 failures (including 22 ArchUnit rules)
- Playwright: 299 passed, 0 failures (through nginx, `--trace on`)
- Karate: 82 API scenarios across 29 features
- ESLint + TypeScript: 0 errors

---

## [v0.29.6] — 2026-04-07 — Admin Panel Extraction (#74)

### Changed
- **Admin panel refactored from 2,136-line monolith to 15 focused files** — `AdminPanel.tsx` is now a 128-line orchestrator with `React.lazy()` + `Suspense` for code splitting. Each of the 10 tabs is a separate Vite chunk, downloaded only when activated.
- **New `TabErrorBoundary`** — a failing tab shows an error message with "Try Again" button instead of crashing the entire admin panel. Tab bar stays functional. Resets on tab switch via `key={activeTab}`.
- **Deploy-verify specs isolated** — 5 deployment verification scripts moved from `e2e/playwright/tests/` to `e2e/playwright/deploy/` with standalone `playwright.config.ts`. These were silently corrupting seed credentials (outreach password changed on non-demo runs), causing cascading 401 failures across the test suite.

### Added
- `frontend/src/pages/admin/types.ts` — shared interfaces (User, ShelterListItem, ApiKeyRow, etc.)
- `frontend/src/pages/admin/styles.ts` — shared style objects (tableStyle, thStyle, tdStyle, etc.)
- `frontend/src/pages/admin/components/` — StatusBadge, RoleBadge, ErrorBox, NoData, Spinner, ReservationSettings, TabErrorBoundary
- `frontend/src/pages/admin/tabs/` — UsersTab, SheltersTab, ApiKeysTab, ImportsTab, SubscriptionsTab, SurgeTab, ObservabilityTab, OAuth2ProvidersTab, HmisExportTab, AnalyticsTab

### Fixed
- **WCAG 2.4.1 skip-to-content test** — rewritten to verify existence, focus visibility, and activation instead of fragile Tab-from-body order that conflicted with route-change focus management.
- **App-version admin test** — waits for element to be attached before `scrollIntoViewIfNeeded()` (version footer renders conditionally after API call).

### Removed
- `frontend/src/pages/AdminPanel.tsx` (2,136 lines) — replaced by `admin/AdminPanel.tsx` (128 lines) + extracted modules
- `frontend/src/pages/AnalyticsTab.tsx` — moved to `admin/tabs/AnalyticsTab.tsx`

### Test Results
- Playwright: 286 passed, 2 pre-existing failures (#64), 11 skipped (through nginx, `--trace on`)
- `npm run build`: zero TS/Vite errors, 10 separate tab chunks
- axe-core: zero new violations

---

## [v0.29.5] — 2026-04-06 — Audit Fix, Clickable Reservations, Contrast Fixes

### Fixed
- **#58 ACCESS_CODE_USED audit event** — `actor_user_id` was null, causing NOT NULL constraint violation. Set to `target_user_id` (self-authentication). IP address now recorded. 4 integration tests.
- **#72 Low-contrast text on dark gradient heroes** — `color.textTertiary` on dark `linear-gradient` backgrounds across outreach search, coordinator dashboard, and admin panel subtitle text. Surge banner "Active since" timestamp had same issue. All replaced with `color.headerText` / `color.textInverse`.
- **#64 My Reservations shelter names not clickable** — shelter names in the reservations panel are now clickable buttons that open the shelter detail modal. Includes `data-testid`, `aria-label` with i18n (en/es), and `stopPropagation` to preserve countdown timer. 6 Playwright tests.
- **seed-reset.sql** — `--fresh` flag now resets all users (was commented out), preventing stale passwords and test user accumulation. Correct FK dependency order using DELETE (not TRUNCATE — safe while backend runs). `seed-data.sql` ON CONFLICT DO UPDATE restores canonical passwords on reload.

### Changed
- **Surge-active axe-core scan** — new accessibility test activates surge via API, verifies banner renders, scans for WCAG violations, deactivates in `finally` block. Closes the gap where axe-core never scanned conditional UI.
- **`logIncomplete()` on all axe-core scans** — gradient contrast items that axe marks as "incomplete" (manual review needed) are now visible in test output instead of silently ignored.

### Test Results
- Playwright: 323 passed, 6 skipped, 4 known non-regressions (through nginx, `--trace on`)
- axe-core: zero violations including surge-active scan (9/9 accessibility tests)
- Backend: compiles clean with 4 new audit integration tests

---

## [v0.29.4] — 2026-04-06 — WCAG 2.1 AA Accessibility Fixes (#52)

### Fixed
- **WCAG 1.3.5 Identify Input Purpose** — added `autocomplete` attributes to all login form inputs (`email`, `current-password`, `organization`). Change password modal and admin password reset already had them. Eliminates the only "Does Not Support" finding in the ACR.
- **WCAG 2.4.7 Focus Visible** — added global `:focus-visible` CSS rules in `global.css` using `var(--color-border-focus)` token. Inputs get `border-color` + `box-shadow` highlight; buttons/tabs get 2px solid outline. Removed `outline: 'none'` from 5 interactive input elements across `OutreachSearch.tsx`, `AdminPanel.tsx`, and `ChangePasswordModal.tsx`. Focus token switches correctly in dark mode (`#1a56db` light, `#78a9ff` dark).

### Changed
- **WCAG-ACR.md** rewritten for v0.29.4: 36 Supports, 3 Partially Supports, **0 Does Not Support**, 11 N/A. AI preparation disclosure added. Previous version (v0.12.1) was 17 versions behind.
- **18 VPAT verification tests** added (`wcag-vpat-verification.spec.ts`) — hard assertions on autocomplete attributes, focus visibility (light + dark mode), keyboard operability, skip links, reflow, text spacing, contrast, and aria-live regions.

### Test Results
- Playwright: 267 passed, 0 failed (full suite through nginx with `--trace on`)
- axe-core: zero WCAG 2.1 AA violations across all pages (light + dark mode)
- Focus visible verified on login inputs, search input, admin tabs (live spot check + automated)

---

## [v0.29.3] — 2026-04-05 — DemoGuard SSH Tunnel Bypass

### Fixed
- **SSH tunnel admin bypass now works** — administrators can open SSH tunnel to :8081, login in browser, and perform all admin operations (create users, activate surge, edit shelters). Previously returned 403 due to X-Forwarded-For header behavior in container nginx.
- **nginx `map` directive** detects traffic source based on XFF presence: tunnel (no XFF) → bypass, public (XFF from Cloudflare) → guard applies. Header set by `proxy_set_header` (unforgeable).
- **DemoGuardFilter** checks `X-FABT-Traffic-Source` header first, retains IP-chain fallback for port 8080 direct access. Diagnostic logging shows traffic source on every block/bypass decision.

### Security
- Port 8081 bound to 127.0.0.1 only (verified `ss -tlnp`)
- iptables default DROP, only 22/80/443 allowed (80/443 Cloudflare IPs only)
- `proxy_set_header` always replaces client-sent values — header forgery impossible
- Forged header test: `X-FABT-Traffic-Source: tunnel` + XFF → nginx overwrites to "public" → blocked

---

## [v0.29.2] — 2026-04-05 — SSE Emitter Lifecycle Fix

### Fixed
- **SSE cascading errors eliminated** — `sendHeartbeat()` called `completeWithError()` inside `forEach()`, triggering `onError` callback that modified the emitter map during iteration. Spring Security then re-challenged the async dispatch against an already-committed response. Root cause of persistent "Reconnecting to live updates..." banner.
- **Remove-before-completeWithError pattern** — emitter removed from registry before calling `completeWithError()` in both `sendHeartbeat()` and `sendEvent()`. Prevents `onError` callback race.
- **Idempotent callbacks** — `onError`, `onCompletion`, `onTimeout` check `containsKey` before cleanup. Prevents double-removal when heartbeat has already cleaned up.
- **DispatcherType.ASYNC permitAll** — prevents Spring Security 401 re-challenge on async dispatch (spring-security#16266).
- **Async timeout 600s** — was 30s default, dangerously close to 20s heartbeat interval. SSE connections no longer timeout prematurely.
- **WARN-level logging** on emitter failures — was DEBUG, invisible in production. Now visible in Grafana/Loki.
- **Cloudflare HTTP/3 disabled** — QUIC protocol kills long-lived SSE streams with `ERR_QUIC_PROTOCOL_ERROR`. HTTP/2 over TLS 1.3 is equally secure and improves WAF consistency.

### Test Results
- Backend: 388 tests (4 new SSE lifecycle tests), 0 failures
- SSE error recovery, broadcast isolation, 30s+ timeout survival, auth regression all verified

---

## [v0.29.1] — 2026-04-04 — Mobile Header + Dark Mode WCAG Contrast

### Added
- **Kebab overflow menu** on mobile (< 768px): notification bell and queue indicator stay visible, username/language/password/security/sign-out collapse into dropdown. (#55)
- **App title shortens to "FABT"** on mobile via i18n key `app.nameShort` (same in en/es). Full title on desktop unchanged.
- **16 Playwright tests** for mobile header: kebab interaction, Escape/Tab/click-outside, dark mode contrast, breakpoint boundaries (768/767), Galaxy S25 Ultra (480px), desktop regression.
- `data-testid` on locale selector and DV shelter indicator for deploy verification scripts.

### Fixed
- **88 dark mode WCAG contrast violations → 0** across all routes. Root cause: `color.primary` (#0f62fe, 3.56:1) used as text color where `color.primaryText` (#78a9ff, 7.58:1) should be used. Fixed in AdminPanel (active tabs, role badges, role selector, DV filters), OutreachSearch (syncing text, population badges), CoordinatorDashboard (bed hold badges).
- **`--color-text-muted`** bumped from #64748b (3.75:1) to #8494a7 (5.76:1) — comment claimed 4.5:1 but axe measured 3.75:1.
- **ConnectionStatusBanner** reconnecting banner: white on amber (2.14:1) → dark text on amber (8.31:1).
- **Dropdown clipped by `overflow-x: hidden`** — replaced with `position: relative; z-index: 100` on header. Lesson learned: always screenshot-verify UI changes, don't trust test pass alone.

### Test Results
- Backend: 384 tests, 0 failures
- Playwright: 268 tests (203 full suite pass, 0 regressions)
- Dark mode axe-core: 0 contrast violations across all 4 routes

---

## [v0.29.0] — 2026-04-04 — DV Referral Expiration UI + README Accuracy + Audience Pages

### Added
- **DV referral countdown timer** on coordinator dashboard — live decrementing display with format switch at 5 minutes (`{N}m remaining` → `{M}m {S}s remaining`). (#31)
- **Expired referral badge** — disabled Accept/Reject buttons with "Expired" badge when countdown reaches zero or SSE expiration event received. Design decision: disable, don't hide (Smashing Magazine UX research). (#31)
- **SSE `dv-referral.expired` event** — backend publishes via `UPDATE...RETURNING` (atomic, no race condition), NotificationService pushes to coordinators, useNotifications.ts hook dispatches window event. (#31)
- **Specific error handling** for expired token API responses — shows i18n expiration message instead of generic error. (#31)
- **i18n** for all expiration text: `referral.expired`, `referral.expiredError`, `referral.remainingMinutes`, `referral.remainingMinutesSeconds` in en.json and es.json. (#31)
- **3 audience HTML pages** — `demo/for-coordinators.html`, `demo/for-coc-admins.html`, `demo/for-funders.html` following `for-cities.html` template (FAQ schema, OG tags, dark mode, WCAG). (#39)
- **Audience-specific card link text** — "Quick Start Guide", "Admin Overview", "Impact Report" instead of generic "Read more". (#39)
- **9 axe-core accessibility tests** for audience pages (a11y scan, skip links, FAQ schema). (#39)
- **2 Karate API contract tests** — 409 response shape for non-pending token actions. (#31)
- **7 Playwright tests** — countdown timer, expired badge via SSE, expired accept/reject errors, format switch, Spanish locale verification. (#31)

### Fixed
- **README test counts** — Flyway 30→33, Karate 73→75, Playwright 217→241, ArchUnit 351→378, Vitest 15→20. Fixed in README.md and all 7 locations in FOR-DEVELOPERS.md. (#40)
- **ArchUnit rule count** — internal consistency fix (line 66 said 21, line 1257 said 22, both now 22). (#40)
- **README version** — was stuck at v0.27.0, now v0.29.0. (#40)
- **GitHub markdown links** — 3 "Who It's For" cards on findabed.org no longer link to github.com. (#39)

### Test Results
- Backend: 384 tests (356 @Test + 22 @ArchTest + 6 parameterized), 0 failures
- Playwright: 241 tests, 0 regressions
- Karate: 75 API scenarios

---

## [v0.28.3] — 2026-04-03 — Availability Validation + Test Cleanup

### Added
- **Population type validation** in `AvailabilityService.createSnapshot()` — rejects mismatched types with 422 and descriptive error message. NULL or empty constraints remain permissive. (#34)
- **3 new backend integration tests**: matching type accepted, mismatched type rejected, no-constraints shelter permissive.

### Fixed
- **shelter-edit.spec.ts** restores original shelter name after editing — prevents seed data corruption from accumulating "(edited)" on DV shelters. (#44)
- **Karate reservation tests** used wrong population types (VETERAN on SINGLE_ADULT shelter, SINGLE_ADULT on FAMILY shelter) — silently accepted before validation, now correctly matched.

---

## [v0.28.2] — 2026-04-03 — WCAG Contrast Fix

### Fixed
- **Offline referral button**: replaced `opacity: 0.5` with explicit disabled colors (`borderLight` bg + `textMuted` fg) for WCAG 4.5:1 contrast. Button already had `aria-disabled={!isOnline}`. (#35)
- **Header display name**: replaced `opacity: 0.9` with `color.headerText` token — guaranteed contrast on dark header.
- **Surge timestamp**: replaced `opacity: 0.85` with `color.textTertiary` token.
- **Landing page stat citations**: replaced `opacity: 0.7` with `color: var(--muted)` — contrast ratio 6.4:1 on white (was 3.59, below WCAG 4.5:1 minimum). This was introduced by the same-day stat cleanup.

### Fixed (cache + SSE)
- **sw.js served with 1-year immutable cache** — prevented browsers from detecting new service worker versions after deployments. Added explicit nginx `location = /sw.js` with `no-cache` headers. (#45)
- **Service worker intercepted SSE connections** — Workbox `NetworkFirst` route matched `/api/v1/notifications/stream`, causing the SW to get stuck holding the streaming connection open (Workbox issue #2692). Excluded SSE from SW routing. This also resolved intermittent SSE flakiness (+5 passing tests in regression suite).
- **manifest.webmanifest** — added `no-cache` header and correct `application/manifest+json` content type.

### Principle
`opacity` on text is fragile for WCAG — the computed color depends on background blending. Explicit color tokens from the design system guarantee contrast ratios in both light and dark modes.

---

## [v0.28.1] — 2026-04-03 — Shelters Tab Fix + Stat Cleanup

### Fixed
- **Admin Shelters tab "Updated" column** — was showing `shelter.updatedAt` (profile edit date, stuck at seed creation) instead of `availabilitySummary.dataAgeSeconds` (actual bed data freshness). Every shelter showed "4 days ago" even with recent availability updates. (#32)
- **Removed redundant Freshness column** — the Updated column's DataAge component already renders both the freshness badge (Fresh/Stale/Aging) and the time. The separate Freshness column displayed the same information without the time context.

### Changed
- Added `dataAgeSeconds` to `availabilitySummary` TypeScript interface
- Landing page: replaced unsourced "55-140 minutes" stat with "1 in 4 shelter beds sit empty" (LA City Controller audit, 2024)
- Landing page: added "hours to days" context (NBC San Diego, 2025) to body copy
- FOR-FUNDERS.md: updated impact section and grant language with government-audited sources
- Playwright test: `shelters-updated-column.spec.ts` verifies Updated column shows recent times

---

## [v0.28.0] — 2026-04-02 — Demo Guard + Error Handling + SSE Cloudflare Fix

### Added
- **DemoGuardFilter**: `@Profile("demo")` servlet filter blocks destructive API operations (user CRUD, shelter edit, password changes, surge, import, batch jobs, API keys, OAuth2 providers) for public traffic. Returns 403 with context-specific `demo_restricted` messages. Fail-secure allowlist — new endpoints blocked by default.
- **Admin bypass**: Requests without `X-Forwarded-For` from localhost/private IPs pass through — SSH tunnel to `:8081` gives full admin access while public visitors are guarded.
- **Safe mutation allowlist**: Login, bed search, holds, referrals, availability updates, webhooks functional in demo mode.
- **Frontend demo_restricted enhancement**: `api.ts` appends "This feature is available in a full deployment" to demo-restricted errors.
- **`--demo` flag for dev-start.sh**: `./dev-start.sh --nginx --demo` activates DemoGuardFilter locally.
- **SSE Cloudflare compatibility**: `X-Accel-Buffering: no` header on SSE endpoint (NotificationController + container nginx).
- **Playwright E2E**: `demo-guard-verify.spec.ts` — admin create user blocked, outreach search passes.
- **25 backend tests**: 20 unit (DemoGuardFilterTest) + 5 integration (DemoGuardIntegrationTest).

### Fixed
- **29 swallowed API error catch blocks** across AdminPanel.tsx (17), CoordinatorDashboard.tsx (6), ShelterEditPage.tsx (1) — now display actual API error messages with intl fallback.
- **5 intentionally silent catch blocks** documented with comments.
- **Container nginx SSE**: `add_header X-Accel-Buffering "no" always` — nginx strips `X-Accel-*` from upstream by default.

### Changed
- Backend version: 0.27.0 → 0.28.0
- Oracle update notes: nip.io URLs replaced with findabed.org
- dev-start.sh: new `--demo` flag

---

## [v0.27.0] — 2026-04-01 — Password Recovery + TOTP 2FA

### Added
- **TOTP two-factor authentication**: "Sign-in verification" via Google Authenticator / Authy. Two-phase login: password → mfaRequired → 6-digit TOTP code → JWTs. TOTP secrets AES-256-GCM encrypted at rest with key from env var (never in DB). 8 single-use backup codes (bcrypt-hashed, displayed once). mfaToken single-use (jti blocklist) with 5-attempt rate limit. Clock drift ±1 step tolerance (RFC 6238).
- **Admin-generated one-time access codes**: 15-minute expiry, single-use, bcrypt-hashed. Primary recovery path for locked-out field workers. DV safeguard: generating code for dvAccess user requires dvAccess admin.
- **PasswordChangeRequiredFilter**: After access-code login, blocks all API calls except password change with 403 `password_change_required`.
- **Auth capabilities endpoint**: `GET /api/v1/auth/capabilities` returns `{emailResetAvailable, totpAvailable, accessCodeAvailable}` — frontend adapts UI based on server config.
- **Frontend**: TotpEnrollmentPage (client-side QR via `qrcode` npm — secret never leaves browser), two-phase login screen in LoginPage, AccessCodeLoginPage, ForgotPasswordPage, admin "Access Code" button + modal, "Security" button in Layout header.
- **10 backend integration tests**: Enrollment, two-phase login, backup codes, access code, DV safeguard, mfaToken single-use, rate limiting, PasswordChangeRequiredFilter, auth capabilities.
- **6 full-flow Playwright E2E tests**: TOTP enrollment (QR → code → backup codes), two-phase login (password → TOTP → logged in), access code (admin generates → worker enters → mustChangePassword).
- **7 Playwright page-render tests**: Enrollment page, login UI, forgot password, access code form, capabilities, security button.
- **Gatling simulation**: TotpVerificationSimulation — 100 concurrent TOTP verifications.
- **Documentation**: FOR-COORDINATORS sign-in verification guide, FOR-CITIES CJIS AAL2 note, government adoption guide MFA details, Oracle update notes with one-time encryption key step.

### Changed
- Backend version: 0.26.0 → 0.27.0
- Flyway migrations: 30 → 32 (V31: TOTP columns, V32: one_time_access_code table)
- Language: "Sign-in verification" not "2FA" in all user-facing copy (D15: Simone/Devon)
- Test counts: 351 backend (+10), 217 Playwright (+10), 73 Karate, 15 Vitest, 8 Gatling (+1)
- Rate limiting: added forgot-password (3/60min) and verify-totp (20/15min) bucket4j rules
- SecurityConfig: 7 new auth endpoint matchers (TOTP enrollment/admin authenticated, admin TOTP role-gated)
- Filter chain: PasswordChangeRequiredFilter after SseTokenFilter, before ApiKeyAuthenticationFilter
- AsyncAPI: 4 new auth event channels (totp-enabled, totp-disabled, access-code-generated, access-code-used)

### Fixed
- **SpotBugs HIGH**: `HicPitExportService.generateInventoryId()` — `.getBytes()` → `.getBytes(StandardCharsets.UTF_8)` to prevent platform-dependent UUID generation.
- **SpotBugs HIGH**: `TotpEncryptionService` — `new SecureRandom()` per call → class-level field to avoid wasteful entropy gathering.
- **Dependabot HIGH + MEDIUM**: lodash 4.17.23 → 4.18.1 via npm overrides (transitive via vite-plugin-pwa → workbox-build).
- **CI Gatling job**: Added `FABT_TOTP_ENCRYPTION_KEY` to performance test backend environment.

### Security
- TOTP secrets AES-256-GCM encrypted at rest. Encryption key from `FABT_TOTP_ENCRYPTION_KEY` env var — MUST be configured before deploy.
- mfaToken is NOT an access token — JwtAuthenticationFilter skips tokens with `purpose: "mfa"` (D9)
- External QR code service removed — QR rendered client-side via `qrcode` npm, TOTP secret never leaves browser
- OWASP ZAP scan: 116 PASS, 0 FAIL, 2 WARN (unchanged from baseline)
- Designed to support NIST 800-63B AAL2 and CJIS Security Policy MFA requirements

### Issues Found During Implementation
- Jackson 3.x namespace (`tools.jackson.*` not `com.fasterxml.jackson.*`) — broke entire Spring context
- `@Transactional` + synchronous `@EventListener` — audit event marked transaction rollback-only even when caught
- JCache cache definitions required for new bucket4j rate limit rules
- TOTP encryption key gap: ALL TOTP tests silently skipped without key — found by Riley's verify, fixed with D16/D17

---

## [v0.26.0] — 2026-04-01 — Overflow Beds Management

### Fixed
- **Holds rejected at overflow-only shelters**: A shelter with 0 permanent beds available but 20 temporary cots showed "no beds available" and rejected hold requests. `ReservationService` now uses `effectiveAvailable = bedsAvailable + overflowBeds`. Three code paths updated (initial check, post-hold INV-5 verification, snapshot preservation).
- **INV-5 invariant too restrictive**: `occupied + on_hold <= total` did not account for overflow capacity. Updated to `occupied + on_hold <= total + overflow` in both `AvailabilityService` and `ReservationService`.
- **Overflow wiped on hold/confirm/cancel**: `createSnapshot` calls in `ReservationService` passed `overflowBeds=0`, erasing coordinator's reported temporary capacity. Now preserves overflow from the latest snapshot.
- **Shelter detail API missing overflow**: `ShelterDetailResponse.AvailabilityDto` and `AvailabilitySnapshot` record did not include `overflowBeds`. Coordinator dashboard couldn't pre-populate the value.

### Added
- **Coordinator overflow stepper**: "Temporary Beds" input visible only during active surge events. Uses existing `StepperButton` pattern (44px, ±). Pre-populated from latest snapshot. Hint: "Cots, mats, and emergency space during surge."
- **Combined outreach display**: During active surge, outreach workers see one number: `effectiveAvailable = bedsAvailable + overflowBeds`. Transparency note "(includes N temporary beds)" in muted text. No red "+N overflow" jargon.
- **Hold/Referral buttons use effective availability**: A shelter with 0 regular + 10 overflow shows "Hold This Bed" during surge (previously hidden).
- **Search ranking includes overflow during surge**: Shelters with temporary capacity rank higher than empty shelters.
- **9 backend integration tests**: Hold with overflow (positive/negative), search ranking, INV-5 preservation, 3 concurrency tests (last-overflow-bed race, concurrent update+hold, surge deactivation during hold).
- **7 Playwright E2E tests**: Coordinator stepper visibility/persistence, combined outreach display, Hold button on overflow-only, regression (no surge = no stepper/no temporary text).
- **FOR-COORDINATORS.md**: "White Flag Nights and Emergency Capacity" section with step-by-step instructions.

### Changed
- Backend version: 0.25.1 → 0.26.0
- Language: "Temporary Beds" replaces "Overflow Beds" in all user-facing copy (Simone/Keisha: human, not jargon)
- i18n: `surge.overflowBeds` → "Temporary Beds" / "Camas Temporales", new `search.includesTemporary` key (EN + ES)
- Test counts: 341 backend (+9), 207 Playwright (+6), 73 Karate, 15 Vitest, 7 Gatling
- Accessibility: `color.textTertiary` for transparency note (WCAG AA contrast on `successBg` in both modes), aria-labels on stepper

### Architecture
- No cross-module dependencies added. `BedAvailability.getOverflowBeds()` was already on the domain object that `ReservationService` reads via `availability.repository`. No ArchUnit violations.
- `beds_total` stays pure (permanent capacity). `overflow_beds` is additive at the consumption layer only. HIC/PIT export accuracy preserved (Dr. Kenji).
- Cache key unchanged — availability data cached per tenant, ranking computed per-request from `surgeActive` parameter.

---

## [v0.25.1] — 2026-04-01 — DV Referral Offline Guard

### Fixed
- **DV referral silent failure offline**: Request Referral button stayed enabled offline, modal opened, submit failed with error hidden behind modal. Now: button is `aria-disabled` when offline, modal blocked, inline message shows shelter phone as clickable `tel:` link.
- **Captive portal z-index bug**: When `navigator.onLine` lies (captive portals, broken WiFi), `submitReferral()` network errors now render inside the modal, not behind it.

### Added
- **Inline offline referral message**: "Referral requests need a connection. Call [phone] to request a referral by phone." — action-oriented per crisis UX research, shelter phone is a clickable `tel:` link.
- **16 Playwright E2E tests**: 8 positive (aria-disabled, inline message, tel: link, modal blocked, captive portal, banner copy, connectivity restore) + 8 regression (online flow, hold buttons unaffected, rapid toggle)
- **FOR-COORDINATORS.md**: "What works offline" green/red checklist with phone fallback for DV referrals

### Changed
- Offline banner: "DV referral requests require a connection" appended (EN + ES)
- Test counts: 201 Playwright, 73 Karate (corrected from stale counts)
- Documentation sync: DBML (overflow_beds, V25 index, header V30), AsyncAPI (4 user lifecycle channels), ERD (SVG from DBML), CONTRIBUTING (6→14 modules), DV-OPAQUE-REFERRAL + FOR-COC-ADMINS (offline rationale)

### Security
- DV referral data (callback number, household size) intentionally NOT queued in IndexedDB — zero-PII threat model requires server-only storage with 24-hour hard delete (VAWA/FVPSA spirit, NNEDV Safety Net confirms no sector precedent for offline DV referral)
- `aria-disabled="true"` instead of `disabled` attribute — preserves keyboard focus per WCAG (Adrian Roselli guidance)

---

## [v0.25.0] — 2026-04-01 — Sprint 2 Quick Wins

### Added
- **DV outreach worker seed user**: `dv-outreach@dev.fabt.org` (OUTREACH_WORKER, dvAccess=true) — the missing test persona for DV-certified field workers who need DV shelter visibility with address redaction
- **5 Playwright E2E tests for DV outreach worker**: DV shelter visibility, address redaction ("Address withheld for safety"), Request Referral button (not Hold This Bed), referral modal submit, non-DV shelters show full address and Hold This Bed
- **`dvOutreachPage` Playwright auth fixture**: reusable across future DV outreach test scenarios
- **Backend integration test**: DV outreach worker bed search API contract (3 tests)
- **App version endpoint**: `GET /api/v1/version` returns `{"version":"X.Y"}` (major.minor only, `@ConditionalOnResource` for dev-mode graceful degradation)
- **Nginx rate limiting**: `00-rate-limit.conf` defines `limit_req_zone` for public API endpoints (10 req/min/IP, burst=5, HTTP 429 on excess) — reusable zone for future public endpoints
- **Version footer on login page**: inside card with separator line, `data-testid="app-version"`
- **Version footer in Layout**: "Finding A Bed Tonight vX.Y" at bottom of authenticated pages
- **2 Playwright tests for version display**: login page + admin panel

### Fixed
- **QueueStatusIndicator React purity violation**: `Date.now()` called during render — captured in state on panel open instead
- **Layout.tsx stale eslint-disable directive**: rule no longer reports, directive was dead code

### Changed
- Backend version: 0.24.0 → 0.25.0
- Test counts: 332 backend (+4), 193 Playwright (+5 DV outreach, +2 version, -2 removed), 15 Vitest, 26 Karate, 7 Gatling
- SecurityConfig: `GET /api/v1/version` added to permitAll
- Dockerfile.frontend: copies `00-rate-limit.conf` for nginx rate limiting
- dev-start.sh: runs `spring-boot:build-info` during compile so version endpoint works in dev mode; updated seed data count to 4 users; DV outreach worker in credentials printout
- FOR-DEVELOPERS.md: DV outreach worker row in demo credentials table

### Security
- Version endpoint returns major.minor only (OWASP WSTG-INFO-02 mitigation — reduces CVE fingerprinting value)
- Nginx rate limiting on `/api/v1/version` prevents abuse of unauthenticated endpoint
- Rate limit zone (`public_api`) is reusable for future public endpoints (e.g., health, OAuth discovery)

---

## [v0.24.0] — 2026-04-01 — Offline Honesty

### Fixed
- **Offline banner lied**: "Actions will sync when connection returns" was false — only shelter creation queued offline. Bed holds and availability updates silently failed. Replaced with honest copy: "Bed holds and updates will be queued and sent when you reconnect."
- **`replayQueue()` never called**: The offline queue existed but nothing triggered replay on reconnect. Now wired to the `online` DOM event with jittered delay.
- **Misleading Playwright offline tests**: Tests used `context.setOffline()` which does NOT fire DOM events or change `navigator.onLine`. All tests now explicitly dispatch `online`/`offline` events.
- **React hook ordering crash in production build**: `fetchReservations` referenced before initialization in minified bundle. Found via Playwright trace analysis — invisible in Vite dev mode.
- **nginx missing CORP header**: Static assets lacked `Cross-Origin-Resource-Policy: same-origin`, breaking the app when `Cross-Origin-Embedder-Policy: require-corp` was set. Found via nginx E2E testing.

### Added
- **Offline queue wired to bed holds and availability updates**: Darius's test ("hold a bed, lose signal, come back online — what happened to my hold?") now passes. Actions enqueue to IndexedDB when offline or when online requests fail (try/catch fallback for `navigator.onLine` lies).
- **Single-queue architecture**: Removed Workbox BackgroundSyncPlugin. App-level IndexedDB queue is the sole retry mechanism — fully testable, works on all browsers including hospital locked-down Chrome. See design.md for rationale.
- **Idempotency key deduplication**: `X-Idempotency-Key` header on POST /reservations. Backend returns existing hold (200) instead of creating duplicate (201). Flyway V30 adds `idempotency_key` column.
- **Queue status indicator**: Badge in header shows pending queued action count. Click to see details. Disappears after replay.
- **6-state UI for queued actions**: QUEUED (amber clock), SENDING (spinner), CONFIRMED (transitions to countdown), CONFLICTED (red "bed taken"), EXPIRED (gray), FAILED (amber retry).
- **Reconnect jitter**: 0-2 second random delay before replay to prevent thundering herd when shelter WiFi reconnects.
- **Concurrent replay guard**: Module-level lock + synchronous Layout guard prevent duplicate replay from rapid `online` events.
- **Persistent storage request**: `navigator.storage.persist()` at startup protects IndexedDB from browser eviction.
- **Custom service worker**: Switched from `generateSW` to `injectManifest`. SW handles precaching and NetworkFirst GET caching only (no BackgroundSync).
- **15 Vitest unit tests** for offlineQueue.ts: expiry boundaries, conflict handling, concurrent guard, idempotency key uniqueness.
- **14 Playwright E2E tests through nginx**: offline banner, queue/replay, hold flow, expiry, conflict, double-event guard, try/catch fallback, multi-action order, FAILED state, toast notification, hospital SW-blocked.
- **5 Gatling performance scenarios**: concurrent replay (p95=260ms), idempotent dedup (p95=55ms), mixed storm (0% errors), shelter WiFi outage 10 users (p95=304ms), citywide ISP outage 20 users (p95=298ms).

### Changed
- Backend version: 0.23.0 → 0.24.0
- Flyway migrations: 29 → 30 (V30: `idempotency_key` on `reservation`)
- Test counts: 328 backend (+3 idempotency), 188 Playwright (+14 offline, -4 old), 15 Vitest unit (new), 7 Gatling simulations (+1)
- vite-plugin-pwa strategy: `generateSW` → `injectManifest`
- FOR-COORDINATORS.md: honest offline claims
- nginx.conf: added `Cross-Origin-Resource-Policy: same-origin` on static assets

---

## [v0.23.0] — 2026-03-31 — SSE Stability & Cache Fix

### Fixed
- **SSE notification stream causing page refresh**: SseEmitter 5-minute timeout caused periodic disconnects, each triggering full data refetch. Changed to -1L (no timeout) with 20-second heartbeat-based dead connection detection.
- **Stale data after shelter edit**: Workbox `StaleWhileRevalidate` served cached API responses after PUT, showing old phone numbers and settings. Changed to `NetworkFirst` with 5-second timeout — users always see fresh data after saves.
- **Misleading offline test**: Removed Playwright test that asserted "page doesn't crash" as proof of offline queue replay. Real queue tests will come in the offline-honesty change.
- **Test isolation**: Coordinator dashboard/beds/availability-math tests targeted specific shelter by name instead of fragile "first shelter" index.

### Added
- **SSE Last-Event-ID replay buffer**: Server maintains 100 most recent events (5-minute window). On reconnect, replays only missed events filtered by tenant and DV access. Sends `refresh` event if gap too large.
- **@microsoft/fetch-event-source**: Replaces native EventSource. Auth via Authorization header (eliminates query-param token leak), exponential backoff with jitter on reconnect, auto-close when tab backgrounded (Page Visibility).
- **SSE Micrometer metrics**: `sse.connections.active` gauge, `sse.reconnections.total` counter, `sse.event.delivery.duration` timer, `sse.send.failures.total` counter.
- **Grafana SSE health panels**: Reconnection Rate and Send Failures panels in FABT Operations dashboard.
- **SseStabilityTest**: 4 backend integration tests (timeout behavior, initial event format, Last-Event-ID replay, metrics registration).
- **SseTokenFilter deprecation warning**: Logs WARN when query-param token auth is used for SSE.
- **Graceful shutdown**: `@PreDestroy` closes all SSE emitters, triggering immediate client reconnection.
- `test.describe.serial` for import lifecycle tests (dependent test ordering enforced).
- Color-system tests migrated from CDN axe-core injection to `@axe-core/playwright` AxeBuilder (CSP-compatible).

### Changed
- Heartbeat: 30-second SSE comments → 20-second named events with `id:` (advances Last-Event-ID for accurate replay)
- Backend version: 0.22.0 → 0.23.0
- Test counts: 325 backend (+4), 174 Playwright (-1 misleading test removed, +2 SSE connectivity)

---

## [v0.22.2] — 2026-03-30 — Nginx Dev Parity

### Added
- `--nginx` flag on `dev-start.sh`: serves frontend through the real nginx proxy (port 8081) instead of Vite dev server, catching proxy-specific bugs before they reach production
- `--no-build` flag: restart nginx without rebuilding frontend (quick nginx.conf iteration)
- `docker-compose.dev-nginx.yml`: dev override with volume-mounted nginx container using `host-gateway` for backend connectivity
- Playwright `nginx` project: run full E2E suite through nginx (`NGINX=1 npx playwright test --project=nginx`)
- SSE connectivity test (`sse-connectivity.spec.ts`): verifies notification stream stays connected 15+ seconds without reconnecting — would have caught the v0.22.1 SSE buffering bug
- CORS auto-configuration: `--nginx` mode sets `FABT_CORS_ALLOWED_ORIGINS` to include both Vite (:5173) and nginx (:8081) origins
- FOR-DEVELOPERS.md: "Testing with nginx proxy" section with usage guidance

### Changed
- `dev-start.sh stop` now also cleans up nginx dev container
- Playwright config uses `NGINX=1` env var to opt-in to nginx project (keeps default runs on Vite only)

---

## [v0.22.1] — 2026-03-30 — SSE Proxy Fix

### Fixed
- **SSE notification stream broken through nginx proxy**: The frontend container's nginx was buffering SSE responses, causing the EventSource to disconnect and reconnect every ~5 seconds. Each reconnect triggered a full refetch of bed search results and DV referrals, creating constant page refreshing. Added dedicated SSE proxy location with `proxy_buffering off`, `proxy_cache off`, and `proxy_read_timeout 86400s`.
- **catchUp storm on SSE reconnect**: Every `onerror` on the EventSource fired `catchUp()` which dispatched refetch events with no cooldown. Added 30-second debounce to prevent API hammering during flaky connectivity.

---

## [v0.22.0] — 2026-03-30 — Import Hardening

### Fixed
- **Import navigation bug**: Admin panel import links used `<a href="/import/211">` — a full page navigation to a non-existent route. Replaced with React Router `<Link to="/coordinator/import/211">`. The 211 and HSDS import buttons were completely broken for all users.
- **CSV injection (CWE-1236)**: Imported CSV and JSON data was stored unsanitized. A malicious `=CMD('calc')` in a shelter name would execute when exported and opened in Excel. New `CsvSanitizer` strips dangerous `=`, `+`, `@` prefixes while preserving legitimate patterns (`+1-919-555-0100`, `-123 Main St`). Applied to both 211 CSV and HSDS JSON import paths.
- **Headers-only CSV**: Importing a CSV with only headers and no data rows silently proceeded to preview. Now shows "no data rows" error immediately after preview.

### Added
- MIME type validation on import endpoints (rejects non-CSV/JSON uploads)
- Field length validation on all imported fields (matches DB column sizes, row-level errors)
- 18 `CsvSanitizer` unit tests (`@ParameterizedTest`)
- 7 negative backend integration tests (empty file, headers-only, malformed CSV, injection, field length, missing column)
- 3 Playwright E2E negative tests (empty file, headers-only, injection sanitization)
- 1 Playwright admin panel click-through test (the test that would have caught the navigation bug)

---

## [v0.21.0] — 2026-03-29 — Color System, Dark Mode, HIC/PIT FY2024+, Training Materials

### Added
- **Color system**: 30 semantic color tokens as CSS custom properties in `global.css`, shared TypeScript constants in `colors.ts`. Follows Radix/Carbon split pattern: `primaryText` for links/labels, `primary` for button fills — resolves the dark mode dual-contrast problem.
- **Dark mode**: System-only `prefers-color-scheme: dark` support across all views. No manual toggle. Dark palette sourced from Carbon Design System (Blue-60/40, Green-40, Red-40, Yellow-30). `color-scheme: light dark` for native dark scrollbars and form controls.
- **HIC export rewrite**: Matches HUD Inventory.csv schema (FY2024+) — 17 columns, integer codes for all coded fields (HouseholdType 1/3/4, ProjectType 0, Availability 1, ESBedType 1). Veteran bed breakdown columns (CHVet/YouthVet/Vet/CHYouth/Youth/CH/Other). CoCCode, InventoryID, InventoryStartDate. DV aggregate row with small-cell suppression.
- **PIT export update**: Integer codes for ProjectType (0) and HouseholdType (1/3/4). Code comment documents HDX 2.0 submission note.
- **Training materials**: Coordinator quick-start card (print-ready HTML, front: 5-step flow, back: 5 troubleshooting scenarios). Admin onboarding checklist (fillable, per-shelter). Freshness badge tooltips on DataAge component (4 i18n keys EN/ES).
- **Freshness tooltips**: Hover/focus on freshness badges shows plain-language guidance ("Over 8 hours old. Call the shelter before driving there.")
- Playwright TDD test guards: axe-core contrast scan in dark mode, source-level hex grep (501→0), light mode regression guard
- Playwright E2E: click Download HIC/PIT → receive file → validate HUD schema content
- 6 new backend integration tests (HIC row-by-row validation, CSV round-trip, unknown type rejection, DV suppression boundary)

### Changed
- **18 component files migrated** from 501 hardcoded hex values to semantic `color.*` tokens (OAuth provider brand colors excluded)
- HIC CSV columns use HUD integer codes instead of strings (HouseholdType: "Families" → 3)
- `mapHouseholdTypeCode()` throws on unknown population types (was silent pass-through)
- HMIS vendor endpoints return 501 (was fake 200 success)
- WCAG-ACR updated to note dark mode coverage
- SPM mapping doc updated for HIC FY2024+ schema

### Fixed
- **Download bug**: `<a href download>` doesn't send JWT auth headers — changed to `fetch()` + blob download in AnalyticsTab. HIC/PIT downloads were broken for all users.
- 4 pre-existing typography drift fixes (NotificationBell, UserEditDrawer) — hardcoded px → tokens

---

## [v0.20.0] — 2026-03-29 — Shelter Edit & Import/Export Hardening

### Added
- **Shelter edit mode**: ShelterForm supports create and edit via `initialData` prop. PUT on save for edit, POST for create. Route: `/coordinator/shelters/:id/edit`.
- **Edit navigation**: "Edit" link on each Admin Shelters tab row, "Edit Details" button on Coordinator dashboard expanded card. `?from=` param for return navigation.
- **DV shelter safeguards**: `dvShelter` field on `UpdateShelterRequest`. COC_ADMIN+ can change DV flag (403 for COORDINATOR). Confirmation dialog on true→false with "Remove DV Protection?" warning. All DV flag and address changes audit-logged via `audit_events`.
- **Demo 211 import → edit flow**: `e2e/fixtures/nc-211-sample.csv` (3 fictitious NC shelters with iCarol-style headers). Playwright e2e tests for full lifecycle.
- **GitHub Pages**: `demo/shelter-onboarding.html` — 7-card walkthrough (import → edit → DV safeguards). "Shelter Onboarding" link in main walkthrough footer. 7 new screenshots (20-26).
- **Import preview contract fix**: `POST /api/v1/import/211/preview` now accepts file upload (was GET with headerLine). Returns `{columns: [{sourceColumn, targetField, sampleValues}], totalRows, unmapped}` matching frontend.
- **Apache Commons CSV**: Replaced hand-rolled CSV parser. Handles UTF-8 BOM, RFC 4180 escaped quotes, embedded newlines.
- **Coordinate validation**: Import sanitizes lat/lng outside valid ranges (-90..90, -180..180) to null with warning log.
- **File upload size limit**: `spring.servlet.multipart.max-file-size=10MB`. `MaxUploadSizeExceededException` → 413 response.
- **CSV injection protection**: `HicPitExportService.escCsv()` tab-prefixes cells starting with `=`, `+`, `-`, `@` per OWASP guidance.
- 8 backend integration tests (DV safeguards: coordinator phone edit, DV flag 403, COC_ADMIN DV change, unassigned shelter 403; CSV edge cases: BOM, escaped quotes, invalid coordinates; file size limit)
- 4 Playwright e2e tests (admin edit name, coordinator edit phone, DV toggle, DV confirmation dialog)
- 3 Playwright demo lifecycle tests (import → phone edit → DV flag)
- 25 i18n keys (EN/ES) for shelter edit + import pages

### Changed
- `ImportResultResponse.errors` is now `List<String>` (human-readable "Row N: field — message") instead of `int` count. Frontend contract aligned.
- `ImportLogResponse` fields renamed: `createdCount` → `created`, `updatedCount` → `updated`, `skippedCount` → `skipped`, `errorCount` → `errors`. Frontend contract aligned.
- HMIS vendor endpoints (`/api/v1/hmis/vendors`) marked `@Deprecated(forRemoval=true)`, return 501 instead of fake success.
- Card 11 caption in demo walkthrough updated to mention edit and import capability.

### Fixed
- **Import preview endpoint**: Was `GET` with `headerLine` query param but frontend sent `POST` with file upload. Now `POST` matching frontend contract.
- **Import result crash**: Frontend expected `errors: string[]` but backend returned `errors: int`. Import success page would show `[object Object]`.
- **Import history blank values**: Frontend expected `created/updated/skipped` but backend returned `createdCount/updatedCount/skippedCount`.
- Typography drift: 4 hardcoded font sizes in `NotificationBell.tsx` and `UserEditDrawer.tsx` replaced with typography tokens.

---

## [v0.19.0] — 2026-03-29 — Admin User Management

### Added
- User edit drawer: slide-out panel from admin Users table — display name, email, roles (multi-select), dvAccess toggle
- User deactivation: soft-delete with `status` field (ACTIVE/DEACTIVATED), confirmation dialog, admin can reactivate
- JWT token versioning: `ver` claim in JWT, `token_version` column on app_user. Incremented on role change, dvAccess change, deactivation, reactivation. Existing JWTs immediately invalidated.
- Audit trail: `audit_events` table (V29) with BRIN index. Records: ROLE_CHANGED, USER_DEACTIVATED, USER_REACTIVATED, DV_ACCESS_CHANGED, PASSWORD_RESET. Query endpoint: `GET /api/v1/audit-events?targetUserId={id}`
- `UserService` extracted from controller (tech debt — business logic was in controller layer)
- `NotificationService.completeEmitter(userId)` — disconnects SSE on user deactivation
- ArchUnit boundary rule for notification module (22 rules total)
- Deactivated user in seed data (former@dev.fabt.org) for screenshots
- 5 backend integration tests (role edit, deactivate, JWT rejection, audit persistence, reactivate)
- 7 Playwright e2e tests (drawer, edit, deactivate confirm, status badge, Escape, dialog role)
- 11 i18n keys (EN/ES) for user management

### Changed
- `UserResponse` includes `status` field
- `UpdateUserRequest` includes `email` field
- Login rejects deactivated users with "Account deactivated. Contact your administrator."
- `JwtAuthenticationFilter` checks user status + token version before password-change timestamp
- `shared.audit` package with proper ArchUnit boundaries (api, repository sub-packages)

### Fixed
- Playwright test pollution: user-management tests no longer modify seed user roles (edits deactivated test user instead)

---

## [v0.18.1] — 2026-03-29 — SSE Emitter Cleanup Fix

### Fixed
- SSE emitter cleanup double-decrement: Spring fires `onCompletion` after `onTimeout`/`onError`, causing the `activeConnections` gauge to go negative (-234 observed). Guard with `emitters.remove()` return value for idempotent cleanup.
- Cascading SSE send failures on `availability.updated` events eliminated — dead emitters no longer accumulate in the map.
- Gatling AvailabilityUpdate KO rate: 14.1% → 2.05% (remaining 8 are expected 409 Conflict from same-shelter concurrent writes).

---

## [v0.18.0] — 2026-03-29 — SSE Real-Time Notifications

### Added
- Server-Sent Events endpoint: `GET /api/v1/notifications/stream?token=<jwt>` with per-user SseEmitter, tenant-scoped event filtering, 30s keepalive heartbeat
- `NotificationService`: ConcurrentHashMap emitter management, `@EventListener` for DomainEvent dispatch, Spring #33421/#33340 callbacks
- `SseTokenFilter`: JWT extraction from query parameter for EventSource API limitation (standard approach per GitHub, Slack)
- `NotificationController` with `@Operation` annotation for MCP discoverability
- SecurityConfig rule for SSE endpoint, filter chain ordering (JWT → SSE → API key)
- Notification bell UI: WAI-ARIA disclosure pattern (`aria-expanded`, `aria-controls`, Escape-to-close, focus management)
- Connection status banner: Slack disconnect-only model, `role="status"` + `aria-live="polite"`, 3s reconnected toast
- `useNotifications` hook: EventSource connection, window custom events for page-level auto-refresh
- Auto-refresh: OutreachSearch refreshes referral list on `dv-referral.responded`, bed search on `availability.updated`
- Person-centered i18n: "A shelter accepted your referral" (not "Referral response received"), 15 keys EN/ES
- Micrometer metrics: `fabt.sse.connections.active` gauge, `fabt.sse.events.sent.count` counter (tagged by eventType)
- Grafana: SSE Active Connections gauge + Events Sent rate panels on operations dashboard
- Gatling `SseSearchConcurrentSimulation`: concurrent SSE + bed search load test (p99=116ms with 20 SSE connections)
- 5 backend integration tests (HttpClient.sendAsync wire-level DV safety assertion)
- 13 Playwright e2e tests (bell visibility, WCAG disclosure, Escape-to-close, connection status)
- 3 dedicated notification screenshot captures
- Runbook: SSE architecture, metrics, troubleshooting (proxy blocking, connection accumulation)
- `SchedulingConfig`: `@EnableScheduling` gated by `fabt.scheduling.enabled` property (disabled in tests)
- Testcontainers PostgreSQL `max_connections=200` for multi-context test safety

### Changed
- DV referral demo caption: "Darius's notification bell lights up instantly" (was "when Darius refreshes")
- `@EnableScheduling` moved from Application.java to dedicated SchedulingConfig (ConditionalOnProperty)
- Virtual screen reader test: added `globalThis.CSS` polyfill for @guidepup/virtual-screen-reader

### Fixed
- SSE integration tests: `HttpClient.shutdownNow()` + `awaitTermination()` + `NotificationService.completeAll()` prevent Tomcat shutdown hang and JDBC pool exhaustion
- `@Scheduled` DV canary firing on test context startup, exhausting HikariCP pool (gated by property)
- Accessibility scan: ConnectionStatusBanner green toast contrast ratio 3.76:1→5.48:1 (#047857)

---

## [v0.17.0] — 2026-03-28 — Story-Aligned Seed Data + Observability

### Added
- 13-shelter Wake County CoC network (was 10): 3 family, 3 DV, 7 general/specialized
- Day-in-the-life seed data timestamps: Crabtree Valley ~12min, Capital Blvd ~10min, New Beginnings ~7min
- 28-day demo activity with deterministic metrics: 47 zero-result searches on target Tuesday, upward utilization trend (72%→85%, avg ~78%), reservation conversion trending 65%→80%
- `infra/scripts/seed-reset.sql`: clears all seed data for fresh reload
- `dev-start.sh --fresh`: runs seed-reset.sql before loading seed data
- `e2e/playwright/helpers/test-cleanup.ts`: shared `cleanupTestData()` utility
- `afterAll` cleanup in 6 Playwright test files (admin-panel, password-change, admin-password-reset, dv-referral, outreach-search, coordinator-dashboard)
- TestResetController: now also deletes test-created users (email patterns: pwdtest-*, e2e-*, test-*)
- `publishPercentileHistogram()` on bed search, availability update, and webhook delivery timers
- Availability update timer: `fabt.availability.update.duration` with histogram buckets
- 3 new Grafana operations panels (10→13): Bed Search Latency p50/p95/p99, Availability Update Latency, HikariCP Connection Acquire Time
- `data-testid` on shelter cards in OutreachSearch for reliable Playwright locators
- "Language and Values" section in README
- Cost savings quantification in FOR-FUNDERS.md ($31,545/person, NAEH Housing First source linked)

### Changed
- Walkthrough restructured: bed search at position 1 (was login), split into 4 parts (Darius's Night / Behind the Scenes / Operations / Trust), 19→15 screenshots
- Trust/proof closing section: WCAG ACR, DV privacy, Apache 2.0, deployment tiers
- Audience-specific CTAs: For Funders, For City Officials, For Developers
- Capture scripts: select FAMILY_WITH_CHILDREN filter, click Crabtree Valley by data-testid
- Analytics captions: removed specific numbers that didn't match 30-day dashboard view
- DV referral caption: "notified instantly" corrected to "refreshes referral list" (no notification mechanism)
- Person-first language: 7 instances fixed across both repos
- Karate test shelter IDs updated for new structure (DV 009→011, availability 001→004)

### Fixed
- WCAG color-contrast: Call button #059669→#047857 (3.76:1→5.48:1)
- Spring Batch 6 sequence names in demo-activity-seed.sql (BATCH_JOB_SEQ→batch_job_instance_seq)
- Target Tuesday calculation in demo-activity-seed.sql (was producing Sunday)
- Grafana datasource UID mismatch on new panels

---

## [v0.16.0] — 2026-03-28 — Self-Service Password Management

### Added
- `PUT /api/v1/auth/password` — self-service password change (current + new, min 12 chars per NIST 800-63B)
- `POST /api/v1/users/{id}/reset-password` — admin-initiated password reset (COC_ADMIN/PLATFORM_ADMIN, same-tenant)
- JWT invalidation via `password_changed_at` timestamp — tokens issued before password change are rejected
- SSO-only users return 409 Conflict (no local password to change)
- Rate limiting: 5/15min password change, 10/15min admin reset (bucket4j + Caffeine JCache)
- Micrometer metrics: `fabt.auth.password_change.count`, `fabt.auth.password_reset.count`, `fabt.auth.token_invalidated.count`
- Change Password modal (header button, all roles), Admin Reset Password button per user row
- 24 i18n keys (EN + ES), Flyway V27, `@Operation` annotations for MCP
- 11 backend integration tests, 4 Playwright e2e tests, OWASP ZAP scan (0 new findings)
- Login form `data-testid` attributes for reliable Playwright locators

### Fixed
- JWT `iat` vs `password_changed_at` sub-second precision mismatch (truncate to seconds)
- False pilot/deployment claims removed from FOR-FUNDERS.md, sustainability-narrative.md

---

## [v0.15.3] — 2026-03-28 — README Restructure + Raw Enum Fix

README slimmed from 1,300 to 123 lines with 5 audience-specific pages. Raw API enum values removed from all user-facing display text.

### Added
- 5 audience-specific documentation pages: FOR-COORDINATORS, FOR-COC-ADMINS, FOR-CITIES, FOR-DEVELOPERS (full technical reference), FOR-FUNDERS
- `populationTypeLabels.ts` shared utility — maps API enum values to i18n display labels with multi-language support
- 2 Playwright "raw enum prevention" tests — scan visible text as admin for any raw API enum values across all views

### Fixed
- 8 locations displaying raw `DV_SURVIVOR`, `SINGLE_ADULT` etc. as visible text — now use i18n labels with full Spanish translation
- CVE-2026-34043: serialize-javascript 7.0.4 → 7.0.5 (medium severity, CPU exhaustion DoS)

### Changed
- README restructured: parking lot story first, "No more midnight phone calls," audience routing within 25 lines
- All technical content preserved in `docs/FOR-DEVELOPERS.md` (1,175 lines)

### Tests
- 124 Playwright (+2 raw enum prevention), 256 backend, 26 Karate — all green

**Diff:** [v0.15.2...v0.15.3](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.15.2...v0.15.3)

---

## [v0.15.2] — 2026-03-28 — Dignity-Centered Copy

User-facing labels reviewed through Keisha Thompson (AI persona, Lived Experience) and Simone Okafor (AI persona, Brand Strategist) lenses.

### Changed
- Population type filter: "DV Survivors" → "Safety Shelter" (EN) / "Refugio Seguro" (ES) — protects client dignity when outreach worker's screen is visible. Internal enum `DV_SURVIVOR` unchanged.
- `DataAge` component refactored from hardcoded strings to i18n — freshness badges now translate to Spanish
- Offline banner: added "your last search is still available" reassurance
- Error messages humanized: "Failed to load shelters" → "Couldn't reach shelter data. Check your connection and try again." (EN + ES)

### Tests
- 4 new Playwright copy-dignity tests (Safety Shelter dropdown, no-DV-terminology, freshness age, Spanish locale)
- 122 total Playwright, 256 backend, 26 Karate — all green

**Diff:** [v0.15.1...v0.15.2](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.15.1...v0.15.2)

---

## [v0.15.1] — 2026-03-27 — Typography System + Lint Cleanup

Centralized typography system with CSS custom properties, consistent font rendering across all platforms, and zero ESLint errors.

### Added
- `global.css`: system font stack (`system-ui`), CSS custom properties for font sizes/weights/line-heights, universal font-family inheritance, base line-height 1.5 (WCAG 1.4.12)
- `typography.ts`: shared TypeScript constants referencing CSS custom properties — single source of truth for all typography
- Monospace fallback chain: `ui-monospace, Cascadia Code, Source Code Pro, Menlo, Consolas, Courier New`
- 4 Playwright typography tests: font consistency, no-serif verification, form element inheritance, WCAG 1.4.12 text spacing override

### Changed
- All 13 component files migrated from hardcoded font values to `var()` token references
- All `fontFamily: 'monospace'` replaced with `var(--font-mono)` (proper fallback chain)
- WCAG-ACR updated: criteria 1.4.4 and 1.4.12 now reference typography system + automated Playwright verification
- Government adoption guide updated: design token system noted in WCAG posture

### Fixed
- 16 pre-existing ESLint errors resolved (AuthContext window mutation, AuthGuard export, Layout route announcement, SessionTimeoutWarning Date.now purity, AdminPanel `any` types, AnalyticsTab catch types, OutreachSearch dep array)
- 2 fragile Playwright selectors replaced with `data-testid` (admin-panel API key reveal, outreach-search freshness badge)
- `AdminPanel.tsx`: 3 `any` types replaced with proper `HmisStatus`/`HmisVendorStatus` interfaces + null safety fixes

### Tests
- 256 backend, 118 Playwright (+4 typography), 26 Karate — all green
- ESLint: 0 errors (was 16)
- TypeScript: 0 errors

**Diff:** [v0.15.0...v0.15.1](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.15.0...v0.15.1)

---

## [v0.15.0] — 2026-03-27 — Security Hardening Pre-Pilot

Security hardening based on Marcus Webb AI persona (AppSec) static review. 12 findings addressed, 20 new security tests, OWASP ZAP baseline established.

### Added
- JWT startup validation: `@PostConstruct` rejects empty, short, or default-dev secret with actionable error message
- Universal exception handler: catch-all with Micrometer counter (`fabt.error.unhandled.count`), honors `@ResponseStatus` annotations
- Access denied handler: 403 with `fabt.http.access_denied.count` metric (role + path_prefix tags)
- Not-found handler: 404 with `fabt.http.not_found.count` metric (path_prefix tag for endpoint probing detection)
- Security headers: X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy (Spring Security DSL + nginx defense-in-depth)
- Auth rate limiting: bucket4j, 10 req / 15 min per IP on login/refresh (disabled in lite profile for Karate compatibility)
- Rate limit logging: custom `RateLimitLoggingFilter` — WARN with client IP (bucket4j has no built-in logging)
- Cross-tenant isolation test: 100 concurrent virtual threads with CountDownLatch barrier, database-level SQL verification, connection pool stress test
- DV shelter concurrent isolation test: 100 simultaneous dvAccess=true/false requests, bed search endpoint coverage, unique tenant per run
- OWASP ZAP API scan baseline: 116 PASS, 0 HIGH/CRITICAL (local dev — TLS/infra scanning deferred to deployment)
- SecurityConfig `permitAll()` audit documented with justification per path
- Runbook: rate limiting profile behavior, JWKS circuit breaker graceful degradation
- Government adoption guide: SSO resilience, rate limiting, ZAP baseline (with honest scope limitations)

### Changed
- `server.error.include-stacktrace: never`, `include-message: never`, `include-binding-errors: never`

### Security
- DV shelter data: verified not leaked via bed search endpoint under concurrent dvAccess toggling (100 iterations)
- Multi-tenant: verified no cross-contamination under 100 concurrent virtual thread requests (CountDownLatch barrier)
- Connection pool: verified `applyRlsContext()` correctly resets `app.dv_access` on every connection checkout

### Tests
- 256 backend (+20), 26 Karate (+1 security-headers), 114 Playwright — all green
- CI: DV Canary, E2E (Playwright+Karate), Gatling — all passed

**Diff:** [v0.14.1...v0.15.0](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.14.1...v0.15.0)

---

## [v0.14.1] — 2026-03-27 — Shutdown Fixes + Release Notes

Post-migration fixes for Java 25 deployment reliability and project release infrastructure.

### Added
- `CHANGELOG.md` with full backfill (v0.1.0 through v0.14.0)
- `scripts/create-github-releases.sh` for populating GitHub Releases tab
- README: table of contents, Grafana Dashboards section (5 dashboards documented)
- README: Guides & Policy Documents moved after Business Value for visibility

### Fixed
- `Dockerfile.backend`: stale `eclipse-temurin:21-jre-alpine` updated to Java 25
- `e2e/gatling/pom.xml`: upgraded Gatling 3.11.5 → 3.14.9 + plugin 4.9.6 → 4.21.5 (ASM Java 25 support)
- Spring Boot graceful shutdown: `server.shutdown=graceful`, 30s lifecycle timeout
- `VirtualThreadConfig`: added `taskTerminationTimeout(30s)` — scheduler now interrupts tasks on shutdown
- `BoundedFanOut`: await reduced from 5 minutes to 60 seconds with `shutdownNow` escalation
- `dev-start.sh stop`: finds actual JVM PID by port (not Maven PID), platform-aware shutdown (PowerShell on Windows, POSIX kill on Linux/macOS), graceful stop in ~1s under load

### Tests
- 236 backend, 114 Playwright, 25 Karate, 1 Gatling — all green on JDK 25
- CI: all 3 E2E jobs passed (DV Canary, Playwright+Karate, Gatling)

**Diff:** [v0.14.0...v0.14.1](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.14.0...v0.14.1)

---

## [v0.14.0] — 2026-03-26 — Java 25 + Spring Boot 4.0

Runtime migration from Java 21 / Spring Boot 3.4 to Java 25 / Spring Boot 4.0 with virtual threads.

### Added
- Virtual thread support: `VirtualThreadConfig` with `SimpleAsyncTaskScheduler`
- `BoundedFanOut` utility: semaphore-bounded virtual thread fan-out for multi-tenant operations
- `ConnectionPoolMonitor`: HikariCP pool metrics exposed via Micrometer gauges
- Gatling virtual thread performance test plan (`fabt-virtual-thread-performance.json`)

### Changed
- Java 21 → 25 LTS (Temurin), Spring Boot 3.4.13 → 4.0.5
- `TenantContext` migrated from `ThreadLocal` to `ScopedValue` (JEP 506)
- `TenantContextCleanupFilter` removed (scoped values are garbage-collected automatically)
- `ApiKeyAuthenticationFilter` and `JwtAuthenticationFilter` rewritten for Spring Security 6.x
- `RlsDataSourceConfig` simplified — removed manual connection wrapping
- Spring Batch 5 → 6 schema migration
- Karate 1.x → 2.0, Surefire/Failsafe updated for JUnit Platform
- CI workflows updated: JDK 25 in all GitHub Actions jobs

### Database
- V26: Spring Batch 5 → 6 schema migration

### Tests
- 236 backend integration tests, 114 Playwright, 25 Karate, 1 Gatling simulation

**Diff:** [v0.13.5...v0.14.0](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.13.5...v0.14.0)

---

## [v0.13.5] — 2026-03-26 — Theory of Change Evidence Basis

### Added
- "How do you know?" evidence basis section in theory-of-change document

**Diff:** [v0.13.4...v0.13.5](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.13.4...v0.13.5)

---

## [v0.13.4] — 2026-03-26 — Documentation Audit

### Changed
- README: fixed test counts, added glossary terms, linked all Tier 2 documents

**Diff:** [v0.13.3...v0.13.4](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.13.3...v0.13.4)

---

## [v0.13.3] — 2026-03-26 — UX Polish

### Changed
- App title is now a clickable home link (reviewer feedback)

**Diff:** [v0.13.2...v0.13.3](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.13.2...v0.13.3)

---

## [v0.13.2] — 2026-03-26 — Frontend Null Safety

### Fixed
- 19 potential null/undefined crashes on API responses across 4 frontend pages

**Diff:** [v0.13.1...v0.13.2](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.13.1...v0.13.2)

---

## [v0.13.1] — 2026-03-26 — Hold Duration Admin UI

Configurable hold duration per tenant, default increased from 45 to 90 minutes.

### Added
- Admin UI hold duration config section (per-tenant, reads/writes tenant config JSONB)
- Tenant name and user name displayed in header bar
- Hospital PWA resilience test (service worker blocked scenario)
- 8 Tier 2 pre-demo policy documents (AI-generated, attributed)

### Changed
- Default hold duration: 45 → 90 minutes (ReservationService + seed data)
- JWT now includes `tenantName` claim

### Fixed
- Swagger UI 401: `web.ignoring()` for static resources
- Test stability: data-testid locators, scoped selectors, JWT expiry handling

**Diff:** [v0.13.0...v0.13.1](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.13.0...v0.13.1)

---

## [v0.13.0] — 2026-03-26 — WCAG 2.1 AA Accessibility

Self-assessed WCAG 2.1 Level AA support with automated testing enforcement and conformance documentation.

### Added
- axe-core CI gate: 8-page scan blocks builds on any WCAG violation
- Session timeout warning with ARIA live region (215-line React component)
- Virtual screen reader test suite (6 tests using `@guidepup/virtual-screen-reader`)
- Recharts accessibility: table toggle for chart data
- Accessibility Conformance Report (`docs/WCAG-ACR.md`, VPAT 2.5 WCAG edition)
- Skip-to-content link, focus management on route changes
- Touch targets: minimum 44x44px on all interactive elements

### Changed
- Color-independent status indicators (text labels alongside color, WCAG 1.4.1)
- Keyboard navigation follows W3C APG tabs pattern
- `lang` attribute switches between `en`/`es` for screen reader voice selection

### Security
- picomatch upgraded 2.3.1 → 2.3.2 and 4.0.3 → 4.0.4 (Dependabot)

### Tests
- 236 backend, 114 Playwright (+8 accessibility, +6 screen reader), 25 Karate

**Diff:** [v0.12.1...v0.13.0](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.12.1...v0.13.0)

---

## [v0.12.1] — 2026-03-25 — Search Optimization + Observability

### Added
- Exception logging added to 22 previously silent catch blocks across 12 files
- Demo activity seed: 28 days of realistic analytics data (407-line SQL)

### Changed
- Bed search optimized: V25 composite index, lateral join, connection pool sized via Little's Law

### Database
- V25: Composite index for bed search lateral join optimization

**Diff:** [v0.12.0...v0.12.1](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.12.0...v0.12.1)

---

## [v0.12.0] — 2026-03-25 — CoC Analytics

Analytics pipeline designed to support HUD reporting, with Spring Batch, aggregate dashboards, and HIC/PIT export.

### Added
- Analytics dashboard: utilization trends, demand signals, shelter performance
- Spring Batch jobs: daily aggregation, HIC export, PIT export, HMIS push scheduling
- HIC/PIT one-click CSV export designed to align with HUD format specifications
- Admin UI: batch job management (schedule, history, manual trigger, restart)
- Unmet demand tracking: bed search zero-result logging (`bed_search_log` table)
- Grafana CoC Analytics dashboard (utilization gauge, zero-result rate, batch metrics)
- Separate HikariCP pool for analytics (3 read-only connections, 30s timeout)
- Recharts lazy-loaded via `React.lazy()` (~200KB bundle, on-demand)
- Gatling mixed-load simulation: bed search p99 136ms under concurrent analytics

### Security
- DV small-cell suppression (D18): minimum 3 distinct DV shelters AND 5 beds required before aggregated data is displayed — designed to prevent individual DV shelter identification

### Database
- V23: Analytics tables (`bed_search_logs`, `daily_utilization_summaries`, + 3)
- V24: Spring Batch standard metadata schema

### Tests
- 236 backend (+13 analytics), 114 Playwright (+7 analytics), 25 Karate (+19 analytics), 2 Gatling

**Diff:** [v0.11.0...v0.12.0](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.11.0...v0.12.0)

---

## [v0.11.0] — 2026-03-24 — HMIS Bridge

Async push of bed inventory data to HMIS vendors with DV shelter aggregation.

### Added
- HMIS push adapter: outbox-pattern async delivery to Clarity (REST), WellSky (CSV), ClientTrack (REST)
- DV shelter aggregation: individual DV shelter occupancy never pushed — summed across all DV shelters
- Admin UI: HMIS Export tab (status, data preview, history, push controls)
- Grafana HMIS Bridge dashboard (push rate, failures, latency, queue depth)

### Database
- V22: 4 new tables (`hmis_outbox_entries`, `hmis_audit_entries`, `hmis_vendor_configs`, `hmis_inventory_records`)

### Tests
- 10 integration tests, 5 Playwright, 6 Karate scenarios

**Diff:** [v0.10.1...v0.11.0](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.10.1...v0.11.0)

---

## [v0.10.1] — 2026-03-24 — DV Address Redaction

### Added
- Configurable tenant-level DV address visibility policy: ADMIN_AND_ASSIGNED (default), ADMIN_ONLY, ALL_DV_ACCESS, NONE
- API-level address redaction on shelter detail, list, and HSDS export
- Policy change endpoint: PLATFORM_ADMIN + confirmation header (internal only)

### Tests
- 13 integration tests, 6 Karate scenarios

**Diff:** [v0.10.0...v0.10.1](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.10.0...v0.10.1)

---

## [v0.10.0] — 2026-03-23 — DV Opaque Referral

Privacy-preserving referral system for domestic violence shelters.

### Added
- Token-based opaque referral: designed to avoid client PII persistence, designed to support VAWA/FVPSA
- Warm handoff: shelter phone shared on acceptance, address shared verbally only
- Token purge: hard-delete within 24 hours, no individual audit trail
- Defense-in-depth RLS: restricted DB role + service-layer `dvAccess` check
- DV Referral Grafana dashboard (separate from operations)
- Test data reset endpoint: `DELETE /api/v1/test/reset` (dev/test profile only)
- Documentation: `docs/DV-OPAQUE-REFERRAL.md` with VAWA checklist
- Demo walkthrough: 7 DV referral screenshots

### Tests
- 12 integration tests, 7 Playwright, 6 Karate scenarios

**Diff:** [v0.9.2...v0.10.0](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.9.2...v0.10.0)

---

## [v0.9.2] — 2026-03-23 — Availability Hardening

### Added
- 9 server-side invariants validated in `AvailabilityService.createSnapshot()` (422 on violation)
- Single source of truth: eliminated `shelter_capacity` table (V20)
- Concurrent hold safety: PostgreSQL advisory locks + `clock_timestamp()`
- 27 integration tests (Groups 1-7), `AvailabilityInvariantChecker` utility

**Diff:** [v0.9.1...v0.9.2](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.9.1...v0.9.2)

---

## [v0.9.1] — 2026-03-22 — Security Dependency Upgrade

### Security
- Spring Boot 3.4.4 → 3.4.13, springdoc 2.8.6 → 2.8.16
- 16 CVEs resolved (CVE-2024-38819, CVE-2024-38820, CVE-2025-22228, and 13 others)

### Tests
- Full regression: 179 backend, 62 Playwright, 36 Karate, 3 Gatling

**Diff:** [v0.9.0...v0.9.1](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.9.0...v0.9.1)

---

## [v0.9.0] — 2026-03-22 — OAuth2 Single Sign-On

### Added
- OAuth2 authorization code flow with PKCE (Google, Microsoft, Keycloak)
- Dynamic client registration per tenant with Caffeine cache
- Branded SSO buttons on login page
- Admin UI OAuth2 Providers tab (CRUD, OIDC test connection)
- Keycloak dev profile (`docker-compose --oauth2`)
- JWKS circuit breaker with auto-recovery

### Tests
- 9 integration tests, 5 Playwright

**Diff:** [v0.8.0...v0.9.0](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.8.0...v0.9.0)

---

## [v0.8.0] — 2026-03-22 — Operational Monitoring

### Added
- 10 custom Micrometer metrics (bed search, availability, reservation, surge, webhook, DV canary)
- OpenTelemetry tracing with runtime toggle via tenant config
- 3 @Scheduled monitors: stale shelter (5min), DV canary (15min), temperature/surge gap (1hr)
- Resilience4J circuit breakers: NOAA API + webhook delivery
- Admin UI Observability tab (toggles, intervals, temperature display)
- Grafana dashboard: 10 panels
- Docker Compose observability profile (Prometheus, Grafana, Jaeger, OTel Collector)
- Operational runbook (`docs/runbook.md`)

### Tests
- 24 backend tests, 4 Playwright, 5 Karate @observability

**Diff:** [v0.7.1...v0.8.0](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.7.1...v0.8.0)

---

## [v0.7.1] — 2026-03-21 — Security Patch

### Security
- Fixed high-severity serialize-javascript RCE vulnerability (Dependabot #1)

**Diff:** [v0.7.0...v0.7.1](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.7.0...v0.7.1)

---

## [v0.7.0] — 2026-03-21 — Surge Mode

### Added
- Surge event lifecycle (ACTIVE → DEACTIVATED/EXPIRED) with auto-expiry
- Overflow capacity: coordinators report temporary beds during surges
- Bed search: surgeActive flag + overflowBeds per population type
- Frontend: surge banner, admin Surge tab, overflow field
- 4 Karate scenarios + 1 Playwright admin surge tab test

**Diff:** [v0.6.0...v0.7.0](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.6.0...v0.7.0)

---

## [v0.6.0] — 2026-03-21 — RLS Enforcement + E2E Hardening

### Added
- Row Level Security: JDBC connection interceptor, restricted `fabt_app` DB role
- DV canary blocking CI gate
- Concurrent hold safety tests

### Tests
- Playwright + Karate + Gatling CI pipeline

**Diff:** [v0.5.0...v0.6.0](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.5.0...v0.6.0)

---

## [v0.5.0] — 2026-03-21 — E2E Test Automation

### Added
- Playwright UI tests, Karate API tests, Gatling performance suite
- CI pipeline with blocking quality gates

**Diff:** [v0.4.0...v0.5.0](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.4.0...v0.5.0)

---

## [v0.4.0] — 2026-03-21 — Security Hardening

### Added
- OWASP dependency check gate
- AsyncAPI event contract
- Infrastructure security hardening

**Diff:** [v0.3.0...v0.4.0](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.3.0...v0.4.0)

---

## [v0.3.0] — 2026-03-20 — Reservation System

### Added
- Soft-hold bed reservations (HELD → CONFIRMED/CANCELLED/EXPIRED)
- Configurable hold duration, dual-tier auto-expiry
- Frontend: "Hold This Bed" buttons, countdown timer, confirm/cancel flow

**Diff:** [v0.2.0...v0.3.0](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.2.0...v0.3.0)

---

## [v0.2.0] — 2026-03-20 — Bed Availability

### Added
- Append-only bed availability snapshots
- Bed search endpoint with ranked results and constraint filters
- Data freshness indicators (FRESH/AGING/STALE/UNKNOWN)
- Cache-aside pattern with synchronous invalidation

**Diff:** [v0.1.0-foundation...v0.2.0](https://github.com/ccradle/finding-a-bed-tonight/compare/v0.1.0-foundation...v0.2.0)

---

## [v0.1.0-foundation] — 2026-03-20 — Platform Foundation

### Added
- Modular monolith backend (Java, Spring Boot, 6 modules, ArchUnit boundaries)
- PostgreSQL 16 with Row Level Security for DV shelters
- Multi-tenant auth: JWT + API keys, 4 roles
- Shelter module: CRUD, constraints, HSDS 3.0 export
- React PWA: outreach search, coordinator dashboard, admin panel
- CI/CD (GitHub Actions), Docker, dev-start.sh

---

[Unreleased]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.15.3...HEAD
[v0.15.3]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.15.2...v0.15.3
[v0.15.2]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.15.1...v0.15.2
[v0.15.1]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.15.0...v0.15.1
[v0.15.0]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.14.1...v0.15.0
[v0.14.1]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.14.0...v0.14.1
[v0.14.0]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.13.5...v0.14.0
[v0.13.5]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.13.4...v0.13.5
[v0.13.4]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.13.3...v0.13.4
[v0.13.3]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.13.2...v0.13.3
[v0.13.2]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.13.1...v0.13.2
[v0.13.1]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.13.0...v0.13.1
[v0.13.0]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.12.1...v0.13.0
[v0.12.1]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.12.0...v0.12.1
[v0.12.0]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.11.0...v0.12.0
[v0.11.0]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.10.1...v0.11.0
[v0.10.1]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.10.0...v0.10.1
[v0.10.0]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.9.2...v0.10.0
[v0.9.2]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.9.1...v0.9.2
[v0.9.1]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.9.0...v0.9.1
[v0.9.0]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.8.0...v0.9.0
[v0.8.0]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.7.1...v0.8.0
[v0.7.1]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.7.0...v0.7.1
[v0.7.0]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.6.0...v0.7.0
[v0.6.0]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.5.0...v0.6.0
[v0.5.0]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.4.0...v0.5.0
[v0.4.0]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.3.0...v0.4.0
[v0.3.0]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.2.0...v0.3.0
[v0.2.0]: https://github.com/ccradle/finding-a-bed-tonight/compare/v0.1.0-foundation...v0.2.0
[v0.1.0-foundation]: https://github.com/ccradle/finding-a-bed-tonight/releases/tag/v0.1.0-foundation
