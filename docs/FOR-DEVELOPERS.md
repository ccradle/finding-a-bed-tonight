# For Developers — Finding A Bed Tonight

> This document contains the full technical reference for the FABT platform.
> For non-technical audiences, see the main [README](../README.md) which links to
> audience-specific pages for [Cities](FOR-CITIES.md), [CoC Administrators](FOR-COC-ADMINS.md),
> [Shelter Coordinators](FOR-COORDINATORS.md), and [Funders](FOR-FUNDERS.md).

---

## Architecture

The backend is a Spring Boot 4.0 modular monolith with virtual threads. Each bounded context lives in its own top-level package under `org.fabt.*` with enforced boundaries (22 ArchUnit rules). A shared kernel provides cross-cutting infrastructure (security filters, caching, event bus, JDBC configuration).

## Deployment

There is one supported setup today, called **Lite**: the application and PostgreSQL on one server. It is what findabed.org runs and what the test suite covers. We estimate $15-30 a month for a small server; your hosting provider sets the price.

Two larger setups, **Standard** (adds Redis) and **Full** (adds Redis and Kafka), are planned and not built. Their profiles exist in the code as placeholders: do not deploy them (#41).

---

## Tech Stack

| Layer | Technology |
|---|---|
| Backend | Java 25, Spring Boot 4.0, Spring MVC, Spring Data JDBC, Virtual Threads |
| Database | PostgreSQL 16.5+ (enforced by `PgVersionGate` at boot; floor doubles as CVE gate), Flyway (75 migrations, latest V89 platform_admin_access_log; renumber-forward posture from v0.45 — see `deploy/prod-state.json`), Row Level Security (D14 tenant-RLS + FORCE RLS on 7 regulated tables: `audit_events`, `hmis_audit_log`, `hmis_outbox`, `password_reset_token`, `one_time_access_code`, `tenant_key_material`, `kid_to_tenant_key`; plus DV shelters + notifications), pgaudit extension (Debian + PGDG image) for detection-of-last-resort, `application_name = 'fabt:tenant:<uuid>'` co-located with `app.tenant_id` so pgaudit log lines carry tenant UUID |
| Cache | Caffeine, in process. Redis L2 is a placeholder (Standard/Full, not built) |
| Events | Spring Events. Kafka is a placeholder (Full, not built) |
| Auth | JWT (per-tenant HKDF-SHA256 signing keys + opaque `kid` header + revocation registry) + OAuth2/OIDC + API Keys (hybrid). Per-tenant DEK-envelope (v1 `FABT` magic + kid + AES-GCM) for secrets at rest — see `design-a3-encryption-envelope.md` + `design-a4-jwt-refactor.md`. |
| Frontend | React 19, Vite, TypeScript, Workbox PWA (injectManifest), react-intl (EN/ES), CSS custom properties design tokens |
| Testing | JUnit 5, Testcontainers, ArchUnit, Playwright (chromium + nginx projects), Vitest, Karate (214 scenarios), Gatling (10 simulations). Aggregate counts grow with each release — current baseline is **1269/1269 backend** (`mvn test`) + **384/384 Playwright** (`BASE_URL=http://localhost:8081 npx playwright test`) verified at v0.53 PR review (PR #164). |
| Infra | Docker, GitHub Actions CI/CD + E2E pipeline, Terraform (3 tiers) |

---

## Module Boundaries

The backend is a **modular monolith** — not a flat package-by-layer structure. Each module owns its own `api/`, `domain/`, `repository/`, and `service/` packages. Cross-module access is prohibited and enforced at build time by ArchUnit tests.

**Modules:**

| Module | Package | Responsibility |
|---|---|---|
| `tenant` | `org.fabt.tenant` | CoC tenant CRUD, configuration, multi-tenancy |
| `auth` | `org.fabt.auth` | JWT login/refresh, user CRUD, API key management, OAuth2 linking |
| `shelter` | `org.fabt.shelter` | Shelter profiles, constraints, capacities, HSDS export, coordinator assignments |
| `availability` | `org.fabt.availability` | Real-time bed availability snapshots, bed search queries, data freshness |
| `reservation` | `org.fabt.reservation` | Soft-hold bed reservations: create, confirm, cancel, auto-expire |
| `surge` | `org.fabt.surge` | White Flag / emergency surge events: activation, deactivation, overflow capacity, auto-expiry |
| `dataimport` | `org.fabt.dataimport` | HSDS JSON import, 211 CSV import (fuzzy matching), CsvSanitizer (CWE-1236), MIME validation, import audit log |
| `observability` | `org.fabt.observability` | Structured JSON logging, Micrometer metrics, health probes, data freshness, i18n |
| `subscription` | `org.fabt.subscription` | Webhook subscriptions, HMAC-SHA256 event delivery, MCP-ready |
| `referral` | `org.fabt.referral` | DV opaque referral tokens: create, accept, reject, expire, warm handoff |
| `hmis` | `org.fabt.hmis` | HMIS bridge: async push to vendors (Clarity/WellSky/ClientTrack), outbox pattern, DV aggregation |
| `analytics` | `org.fabt.analytics` | CoC analytics: utilization trends, demand signals, HIC/PIT export, Spring Batch jobs, separate connection pool |

**Shared kernel:** `org.fabt.shared` — config, cache (`CacheService`, `CacheNames`), event (`EventBus`, `DomainEvent`), security (`JwtAuthenticationFilter`, `ApiKeyAuthenticationFilter`, `SecurityConfig`), web (`TenantContext`, `GlobalExceptionHandler`).

**ArchUnit enforcement:** The architecture test suite (under `backend/src/test/java/org/fabt/architecture/`) enforces module boundaries (modules cannot access each other's `domain`, `repository`, or `service` packages; only `api` and `shared` are cross-module accessible) plus Phase-0/A/B-specific rules: Family A (`getMasterKekBytes()` callable only from `org.fabt.shared.security`), Family B (tenant-guard `findByIdAndTenantId` coverage + tenant-predicate coverage via JSqlParser), Master KEK visibility, and B11 (`@Transactional` methods must NOT call `TenantContext.runWithContext` — Phase B ordering invariant). Adding a new allowlist entry to any of these rules requires warroom review.

---

## Tenant-guard convention (the `findByIdAndTenantId` pattern)

Every tenant-owned repository SHALL expose a `findByIdAndTenantId(UUID id, UUID tenantId)` method (or equivalent multi-key variant). Service-layer code SHALL look up resources via a private `findByIdOrThrow(UUID)` helper that pulls `tenantId` from `TenantContext` and throws `NoSuchElementException` → HTTP 404 on mismatch. Cross-tenant access returns **404 Not Found** (not 403 — 403 would confirm the resource exists in another tenant).

### Reference implementation

The canonical reference is `ReferralTokenService.findByIdOrThrow(UUID)` (introduced in v0.39.0 under Issue #106 Phase 4 Section 8.5/8.6). All seven DV-referral service call sites route through it. See `backend/src/main/java/org/fabt/referral/service/ReferralTokenService.java` and the corresponding `ReferralTokenRepository.findByIdAndTenantId(UUID, UUID)`.

### When to use `@TenantUnscoped`

A small number of methods legitimately need platform-wide visibility — batch jobs, scheduled expirers, reconciliation tasklets, system callers that set `TenantContext` from the fetched row rather than from the request. These methods mark themselves with `@TenantUnscoped("justification")` from `org.fabt.shared.security`. The annotation's value is required and must be non-empty at build time; it documents why the method is safe to bypass the tenant guard.

Example:

```java
@TenantUnscoped("system-scheduled reservation expiry needs platform-wide visibility; tenant context is set from the fetched row")
public void expireReservation(UUID reservationId) {
    Reservation reservation = reservationRepository.findById(reservationId).orElseThrow();
    // ... tenant-context set from reservation.getTenantId() before any further work ...
}
```

### Build-time enforcement

`TenantGuardArchitectureTest` (under `backend/src/test/java/org/fabt/architecture/`) is an ArchUnit rule that fails the build when a class in `org.fabt.*.service` or `org.fabt.*.api` calls `findById(UUID)` or `existsById(UUID)` on a tenant-owned repository without either (a) routing through a `findByIdAndTenantId` variant, or (b) carrying a non-empty `@TenantUnscoped` annotation on the calling method. The rule is strict from day one — advisory rules are ignored.

The rule does NOT cover every repository — non-tenant-owned repositories (e.g., global reference data) are exempt. The Phase 3 activation of this rule encodes the whitelist.

### See also

- Design decisions D1–D10 in `openspec/changes/cross-tenant-isolation-audit/design.md`
- RLS coverage map (**Phase 4 — not yet written**): will land at `docs/security/rls-coverage.md` documenting which tables have RLS, what each policy enforces, and the corresponding service-layer guard
- SAFE-sites registry (**Phase 4 — not yet written**): will land at `docs/security/safe-tenant-bypass-sites.md` enumerating methods the audit cleared and why each is safe

---

## Publishing audit events

FABT emits audit rows via `org.fabt.shared.audit.AuditEventRecord` published on the Spring `ApplicationEventPublisher`. `AuditEventService` consumes the events synchronously and delegates persistence to `AuditEventPersister` (`PROPAGATION_REQUIRED`) or, for security-evidence paths, to `DetachedAuditPersister` (`PROPAGATION_REQUIRES_NEW`).

**Use a typed `AuditEventType` enum case, never a bare string**:

```java
eventPublisher.publishEvent(new AuditEventRecord(
        actorUserId, targetUserId, AuditEventType.ROLE_CHANGED, details, ipAddress));
```

Slice G-0 (issue #98) typed the `action` field from `String` to `AuditEventType` as Phase G preflight — once the Phase G audit chain hashes `canonical_json(row)`, the serialised `action` form becomes permanent hash input. Typo at the Java layer is now compile-impossible; wire-name stability is pinned by `AuditEventTypeTest`.

**Adding a new case**: add the enum case in `AuditEventType.java` with a Javadoc block describing the emitter, the details JSON payload, and actor/target convention. `AuditEventTypeTest`'s `@EnumSource` exhaustiveness check + the per-family pin tests cover contract stability automatically.

**Operator-driven rows carry the operator as actor**: `BED_HOLD_FORCE_RELEASED` (bed-maintenance, #101) is written once per hold a CoC admin releases, with `actor_user_id` = the admin and payload `{reservation_id, shelter_id, population_type, created_by_user_id, reason, state_at_release, hold_age_seconds, release_mode}`. Contrast `BED_HOLDS_RECONCILED`, which is system-driven (`actor_user_id` null). Both go through `ApplicationEventPublisher` from a controller-initiated path; only the batch tasklet writes via the repository directly (see its Javadoc for why).

**Arrival confirmed by staff**: `BED_HOLD_CONFIRMED_BY_STAFF` (chat-task-coverage D8) is written once when `PATCH /api/v1/reservations/{id}/confirm` is called by someone other than the hold's creator, who can only be a coordinator assigned to the hold's shelter (anyone else, a CoC admin included, gets 403). `actor_user_id` is the confirmer, `target_user_id` the creator, payload `{reservation_id, shelter_id, population_type, created_by_user_id, confirmed_as}`. The creator confirming their own hold writes no row. `GET /api/v1/shelters/{id}/reservations/summary` lists a shelter's active holds as id, group and times only; it selects no encrypted column and writes no PII-read row.

**Not accepting new guests**: a hold or screening request for a group whose latest count row has `accepting_new_guests = false` is refused with 409 and `context.errorCode` = `shelter.notAcceptingNewGuests` (`NotAcceptingGuestsException`). Bed search returns `bedsAvailable` 0 and `overflowBeds` 0 for such a group, with `acceptingNewGuests: false`. A `PATCH .../availability` that changes only that value carries the group's report time forward. The shelter list's availability summary has `anyNotAccepting`.

**Demo count refresh rows**: `DEMO_COUNTS_REFRESHED` is written once per listed demo tenant per run of the demo count refresh (`DemoCountRefreshService`, shelter-facts-in-answers D11), with `shelters` and `rows` in the details and no actor. The job acts only on tenant ids in `FABT_DEMO_COUNT_REFRESH_TENANT_IDS` (comma-separated; empty = off, the default; never list a real community) on the schedule `FABT_DEMO_COUNT_REFRESH_CRON` in the zone `FABT_DEMO_COUNT_REFRESH_ZONE` (defaults `0 0 9 * * *`, `UTC`; the public demo uses `0 0 6-22/2 * * *` in `America/New_York`, because one nightly run would read as stale from midday under the 8-hour rule). It re-reports each active shelter's counts unchanged (`updated_by = 'demo-refresh'`), so a demo nobody staffs does not show every count as days old.

**Test-only rows**: use `AuditEventType.TEST_PROBE` for synthetic audit rows fabricated by tests exercising audit plumbing (RLS binding, orphan-path fallback, counter deltas). Pair with a UUID probe token in the details payload for row isolation. Never reuse a business case like `BED_HOLDS_RECONCILED` for test rows — it pollutes operator-facing counters + audit-trail semantics.

**Wire-name stability is a hard contract**. The `.name()` of each enum case is what's stored in `audit_events.action`, what external compliance queries filter on, and what Phase G chain hashing ingests. Renaming a case requires a data migration of historical rows and any external system consuming them.

---

## MCP-Ready API Design

The REST API is designed for future AI agent consumption via the Model Context Protocol (MCP). Six design requirements (REQ-MCP-1 through REQ-MCP-6) are satisfied in Phase 1:

1. **Atomic, single-purpose endpoints** — each endpoint does exactly one thing; maps 1:1 to a future MCP tool
2. **Machine-readable error responses** — structured error bodies with context for agent reasoning
3. **Semantic OpenAPI descriptions** — endpoint descriptions written for AI model consumption
4. **Stable UUID identifiers** — all primary keys are UUIDs, forming predictable resource URIs
5. **Structured domain events** — self-describing events; publishing them to Kafka topics is planned (Full profile, not built)
6. **Stateless query path** — no session state, cookies, or server-side context; every query is self-contained

Phase 2 will add an MCP server as a thin wrapper around the REST API, enabling natural language bed search, proactive availability alerting, and conversational CoC reporting. See [MCP-BRIEFING.md](https://github.com/ccradle/findABed/blob/main/MCP-BRIEFING.md) in the docs repo for the full decision record.

---

## Database Schema

**75 Flyway migrations through V89** (renumber-forward posture from
v0.45 — see `deploy/prod-state.json`). The full list lives in
`backend/src/main/resources/db/migration/`; the inline table below
covers V1–V30 (the load-bearing schema for the original v0.1–v0.15
release line) plus a curated walk through the rest by phase. Run
`ls backend/src/main/resources/db/migration/V*.sql | sort -V` for
the canonical enumeration.

### Foundational schema (V1–V30, original v0.1–v0.15 release line)

| Migration | Description |
|---|---|
| V1 | `tenant` — CoC tenant registration |
| V2 | `app_user` — users with roles and DV access flag |
| V3 | `api_key` — shelter-scoped and org-level API keys |
| V4 | `shelter` — shelter profiles |
| V5 | `shelter_constraints` — accessibility, pets, sobriety requirements |
| V6 | `shelter_capacity` — bed counts by population type (dropped in V20) |
| V7 | `coordinator_assignment` — shelter-to-coordinator mapping |
| V8 | Row Level Security policies — DV shelter protection |
| V8.1 | RLS fix for empty string tenant context |
| V9 | `import_log` — HSDS data import audit trail |
| V10 | `tenant_oauth2_provider`, `user_oauth2_link` — OAuth2 account linking |
| V11 | `subscription` — webhook subscriptions for event-driven notifications |
| V12 | `bed_availability` — append-only bed availability snapshots |
| V13 | RLS for `bed_availability` — inherits DV-shelter access control |
| V14 | `reservation` — soft-hold bed reservations with status lifecycle |
| V15 | RLS for `reservation` — inherits DV-shelter access control |
| V16 | `fabt_app` restricted role — NOSUPERUSER, DML-only for RLS enforcement |
| V17 | `surge_event` — White Flag / emergency surge lifecycle |
| V18 | `overflow_beds` column on `bed_availability` — temporary surge capacity |
| V19 | RLS for `surge_event` — tenant-scoped access |
| V20 | Drop `shelter_capacity` — migrate data to `bed_availability`, single source of truth |
| V21 | `referral_token` — DV opaque referral tokens (zero PII, hard-delete purge, RLS) |
| V22 | `hmis_outbox` + `hmis_audit_log` — async push outbox and audit trail for HMIS bridge |
| V23 | `bed_search_log` + `daily_utilization_summary` — analytics demand logging and pre-aggregation. BRIN index on `bed_availability.snapshot_ts` |
| V24 | Spring Batch schema (6 tables, 3 sequences) — job/step execution history for batch jobs |
| V25 | Composite index on `bed_availability(tenant_id, shelter_id, population_type, snapshot_ts DESC)` — lateral join skip-scan optimization |
| V26 | Spring Batch 6.0 sequence rename (`BATCH_JOB_SEQ` → `BATCH_JOB_INSTANCE_SEQ`) |
| V27 | `password_changed_at` column on `app_user` — tracks last password change for JWT invalidation |
| V28 | `status` + `token_version` columns on `app_user` — user deactivation and JWT invalidation |
| V29 | `audit_events` — audit trail for admin actions (user management, shelter DV changes) |
| V30 | `idempotency_key` on `reservation` — deduplication for offline queue replay (nullable VARCHAR(36)) |

### Phase-grouped highlights (V31–V89)

| Migration band | Phase / release | Highlight |
|---|---|---|
| V31–V46 | Operational hardening (v0.16–v0.34) | Notification persistence, escalation policy, HMIS retry/backoff, batch job tracking, hold-duration config, coordinator-DV-shelter assignment policy, bed-hold integrity rebuild |
| V57 | v0.36 | `audit_events.tenant_id` added — enables tenant-scoped audit chain |
| V67 | v0.42 | `fabt_current_tenant_id()` SECURITY DEFINER function — RLS reads tenant from session GUC |
| V68–V72 | **Phase B FORCE RLS** (v0.45–v0.48) | RLS policies on 7 regulated tables (audit_events, hmis_audit_log, hmis_outbox, password_reset_token, one_time_access_code, tenant_key_material, kid_to_tenant_key) + FORCE attribute + REVOKE UPDATE/DELETE on append-only audit tables |
| V76–V78 | v0.48 | Additional demo tenants (Blue Ridge / Pamlico) + coordinator assignments |
| V80 | v0.49 | `tenant_audit_chain_head` schema — Phase G-1 audit chain |
| V82 | v0.51 | `tenant_dek` schema — Phase F per-tenant wrapped DEKs |
| V84 | v0.51 | `tenant` FK cascade |
| V85 | v0.52 | `audit_events.row_hash` + chain-pointer columns — Phase G-1 chain writer |
| **V87** | **v0.53 (in PR)** | **`platform_user`** + key material — separate platform-operator identity table, REVOKEd from fabt_app, accessed via SECURITY DEFINER functions |
| **V88** | **v0.53 (in PR)** | **`platform_user_lockout_columns`** — per-account 5-fail / 15-min auto-lockout for platform login MFA |
| **V89** | **v0.53 (in PR)** | **`platform_admin_access_log`** — append-only per-action audit table for `@PlatformAdminOnly` controller methods |

V90–V93 are queued for the post-v0.53 `transitional-reentry-support`
slice (Casey's i18n review pending — see
`openspec/changes/transitional-reentry-support/`).

### Entity Relationship Diagram

![ERD](erd.svg)

### Documentation

| Document | Description |
|---|---|
| [docs/schema.dbml](schema.dbml) | DBML source — paste into [dbdiagram.io](https://dbdiagram.io) to edit |
| [docs/erd.svg](erd.svg) | ERD diagram generated from schema.dbml via @softwaretechnik/dbml-renderer |
| [docs/asyncapi.yaml](asyncapi.yaml) | AsyncAPI 3.0 spec — EventBus contract for all 3 deployment tiers |
| [docs/architecture.drawio](architecture.drawio) | Architecture diagram — includes observability stack, NOAA API. Open in [draw.io](https://app.diagrams.net) |
| [docs/runbook.md](runbook.md) | Operational runbook — monitor investigation, Grafana panels, Prometheus queries, management port production security |

---

## Recent Changes

### Brand refresh (`brand-refresh`, #304)

A refresh of the look, not a new identity: the name, the primary blue and the system font stack are unchanged.

**The mark.** `frontend/src/brand/mark.svg` is the single source (a map pin with a moon inside). `Mark.tsx` and `Wordmark.tsx` draw the same path; a unit test fails if they drift apart. The header shows the mark with the full name at 768 pixels and wider, and with "FABT" below that.

**Icons.** The tab icon, the 192 and 512 app icons, the maskable icon and the Apple touch icon are generated from the mark and committed under `frontend/public/`. After changing the mark:

```bash
cd e2e/playwright && node scripts/build-icons.mjs
```

`brand.test.tsx` fails the build if the manifest or `index.html` names an icon file that is not in `public/`.

**Colours come from tokens.** Tokens are CSS custom properties in `frontend/src/global.css` (light values in `:root`, dark values in the `prefers-color-scheme: dark` block), read in code through `src/theme/colors.ts`. ESLint fails on a raw colour (`#rrggbb`, `rgb()`, `hsl()`) in any file outside `src/theme/` and tests. If no token fits, add one to `global.css` in both schemes, add it to `colors.ts`, and add its text and background pair to `theme/contrast.test.ts`. Shadows and overlays have tokens too (`shadowSm` to `shadowXl`, `scrim`, `scrimLight`); dark mode has its own stronger values.

**Token file for the static site.** `frontend/public/brand-tokens.css` is generated from `global.css` so the site and the app cannot drift. A unit test fails when it is out of date:

```bash
cd frontend && npm run build:brand-tokens
```

**Visual baselines.** `visual-main.spec.ts` (the main screens, light and dark, 1280 and 390 pixels wide) and `chat-visual.spec.ts` (the chat panel) compare the app with approved pictures. CI runs them on every pull request, and so can you, with the app running through nginx. Both use the Playwright image, so the fonts are the same everywhere:

```bash
scripts/ci/visual-compare.sh
# after an intended look change, review the pictures in e2e/playwright/playwright-report/visual/, then:
scripts/ci/visual-compare.sh --update-snapshots
```

When CI fails here, download its `playwright-report` artifact and open `visual/index.html`. After a Playwright upgrade, expect to retake the pictures: the image version follows `package.json`.

The rows on each screen come from `fixtures/visual/<screen>.json` and the clock is frozen, so a picture does not change when another test adds a shelter. Re-record the rows only when a screen's data shape changes: run `VISUAL_RECORD=1 NGINX=1 BASE_URL=http://localhost:8081 npx playwright test visual-main --project=nginx --workers=1`, then update the pictures. Recording drops DV shelters, test leftovers and tokens, and refuses to write a file that still holds any. Commit updated pictures in the same commit as the change that caused them.

**What's new.** Entries live in `frontend/src/whatsNew/entries.ts`: an id, the version, the roles that see it, message keys, and an optional link. Add the English and Spanish messages, and the strip under the header shows the entry once per user per device (dismissal is in `localStorage`; nothing is sent to the server). The "What's new" link in the footer and the phone menu shows the entries again. Describe only what the feature does today.

**Unit tests and the drive letter (Windows).** Vitest fails to load every test file with `Cannot read properties of undefined (reading 'config')` when the shell's working directory has a lower-case drive letter (`c:\...`). Run it from `C:\...`.

### Chat natural questions (`chat-natural-questions`, #257)

Plain questions search without a model. Everything is in `frontend/src/chat/`; the only backend changes are one optional field on the bed search and one more telemetry outcome.

**Order of checks for a typed message** (`dialogue/reducer.ts`, design D1). Each step returns before the next runs, and the order is a safety property, so do not reorder it without rerunning the attack suites:

1. a confirm word while a card is open, then cancel;
2. danger phrases (`understand/safety.ts`): fixed reply, no search, the counter is the same as for help;
3. location questions: fixed reply, no shelter data read;
4. topics chat cannot judge (`understand/topics.ts`) and questions about holds (`understand/holds.ts`);
5. hello and thanks, then control commands;
6. an answer to the question that is open;
7. at a hold's Confirm card, a change of choice (`changeChoice`): a position, a group after change wording, the whole shelter name, or change wording followed by a name. Anything else falls through. The new choice goes through the same entry point as a new hold, so the DV rule and Confirm apply again;
8. a coordinator report that names no group (`understand/counts.ts`), only when no template matched. From a user who cannot update counts, only a sentence about their own shelter ("we are full") is a report; a question is never one;
9. a position on the newest list (`understand/followup.ts`), when no template matched or the best one is a search;
10. the question matcher (`understand/question.ts`);
11. templates, ties and misses as before.

**Count arithmetic** lives in `dialogue/counts.ts` and is shared by the Confirm card and the action, so the card shows what Confirm sends. Held beds are never changed. An open-bed figure above the total less the held beds is refused; a delta or occupied figure is cut down to what fits beside the held beds (the server refuses occupied + held above total + overflow) and the card shows the result. The action reads the counts again at Confirm and compares occupied and held with the card: if either differs it sends nothing and returns a `counts` event with `moved`, and the reducer shows a new card. `acceptingNewGuests` is sent back as read.

**Adding words.** Word lists and their meanings are in `understand/question.ts`; one-letter slips are corrected only towards words in those lists, and never when our own vocabulary contains the typed word. After any change run `CORPUS_REPORT=<file> npx vitest run src/chat/questions` and read the file: it lists every entry with its result.

**The question set** (`questions/questions.corpus.ts`) has four gates in `questions.corpus.test.ts`: every safety and location entry gets its fixed reply; nothing flagged `ns` sends a search; at least 90 percent of the other entries per language get the expected result; no entry searches a wrong group. The first, second and fourth allow no failure. Write entries as a person would type them; paraphrase, and drop every personal detail. A held-back set exists outside the repository and is run once per release, never tuned against.

**Backend.** `POST /api/v1/queries/beds` accepts `alsoPopulationTypes` (a list, valid only together with `populationType`): results are the union, used for "women", which searches women-only beds and the groups that also take women. `POST /api/v1/metrics/chat-turn` accepts the outcome `partial`: a search ran and some words were not used. A `partial` turn counts as a turn and not as a miss in the ratio behind `FabtChatMissRateHigh`.

**Tests find replies by mark, not wording.** Every fixed reply carries a `reply` mark on its message (`safety`, `location`, `ask:<what>`, `follow`, `change`, `info`, ...), rendered as `data-reply` on the bubble. `questions/observe.ts` and `e2e/playwright/tests/chat-questions.spec.ts` both read the mark.

**Chunk budget.** The chat chunk is lazy and must stay under 80 KB gzipped (`frontend/scripts/check-chat-chunk-size.sh`, run in CI). The budget was 40 KB at first, 55 KB from v0.66.0, 70 KB from 2026-12-22 and 80 KB from 2026-12-23 (operator decisions: the chunk loads only when chat is opened, and splitting it would add a second wait on first use).

### Chat Command Interface, stage 1 (v0.64.0, `chat-command-interface`, #257)

A bilingual, LLM-free structured chat over the existing REST endpoints, living entirely in `frontend/src/chat/`. Utterances are matched against a **template catalogue** (`parser/catalogue.ts`, en/es templates compiled to regexes by `parser/template.ts`), slot values resolve through **lexicons derived from the i18n catalogues** (`lexicon/lexicon.ts`: population types, shelter types, features, counties from `useActiveCounties`, ordinals) with one-edit typo tolerance, and numbers and periods come from a built-in table (`parser/recognizers.ts`; Recognizers-Text was rejected on size, design D4). A pure **reducer** (`dialogue/reducer.ts`) owns the state machine: idle → slot filling one question at a time → confirmation card → execute; cancel from every state; contextual help; disambiguation chips on a tie; nearest-intent suggestions on a miss; two misses keep the sheet open and offer the form, with parsed slots carried in its URL (`/outreach?pop=&county=…`; never the typed text, because the page address is sent to the server as the Referer). `actions/actions.ts` maps a confirmed intent to the same endpoints the forms call. The UI (`ui/ChatSheet.tsx`) is a modal dialog with a focus trap, `role="log"` message list, 44 px chips, bottom sheet under 768 px, lazy-loaded as one chunk (`scripts/check-chat-chunk-size.sh`, 40 KB gzipped budget, CI-enforced). Voice is one `SpeechRecognition` utterance into the same parser, hidden where unsupported, on-device where exposed, disabled near DV content.

**Intent catalogue** (`parser/intents.ts`; the server stays the authority on permissions):

| Intent | Roles | Required slots | Confirms | Endpoint |
|---|---|---|---|---|
| `search_beds` | all | — (population, county, features, shelter types optional) | no | `POST /api/v1/queries/beds` |
| `place_hold` | all | shelter (card button, or ordinal or name from the last results), population | yes | `POST /api/v1/reservations` |
| `release_hold` | all | reservation (from my holds) | yes | `PATCH /api/v1/reservations/{id}/cancel` |
| `my_holds` | all | — | no | `GET /api/v1/reservations` (held only) |
| `my_referrals` | outreach | — | no | `GET /api/v1/dv-referrals/mine` |
| `update_counts` | coordinator, CoC admin | shelter (implicit when one), counts (occupied `+n`/`-n`/`=n`, total, total `+n`/`-n`, or temporary beds, per population) | yes | `GET /api/v1/shelters/{id}` before Confirm, then `PATCH /api/v1/shelters/{id}/availability` |
| `unmet_demand` | CoC admin | — (period optional) | no | `GET /api/v1/analytics/demand` |
| `bed_maintenance` | CoC admin | — | no | none: opens `/bed-maintenance`, counted as `open_form` |
| `surge_start` | CoC admin | reason (button or typed), end time (optional) | yes | `GET /api/v1/surge-events` first, then `POST /api/v1/surge-events` |
| `surge_end` | CoC admin | — (the active surge, from the lookup) | yes | `GET /api/v1/surge-events` first, then `PATCH /api/v1/surge-events/{id}/deactivate` |
| `my_counts` | coordinator, CoC admin | shelter (implicit when one) | no | `GET /api/v1/shelters/{id}` |
| `not_updated` | CoC admin | — | no | `GET /api/v1/shelters` |
| `how_full` | CoC admin | — | no | `GET /api/v1/shelters` |
| `waiting_referrals` | coordinator, CoC admin (with DV access) | — | no | `GET /api/v1/dv-referrals/pending/count` (the number only) |
| `confirm_hold` | all | reservation (from my holds) | yes | `PATCH /api/v1/reservations/{id}/confirm` |
| `shelter_holds` | coordinator | shelter (own) | no | `GET /api/v1/shelters/{id}/reservations/summary` (id, group and times only); its "Client arrived" button leads to `confirm_hold` |
| `request_referral` | all (with DV access); reached only from the screening buttons of a DV result on screen | shelter, group, household size, urgency, callback number; special needs optional | yes | `POST /api/v1/dv-referrals` |
| `help`, `cancel`, `open_form` | all | — | no | none |

**Rules for the reducer (v0.64.3).** Card buttons carry what they act on (`hold` and `release` chips); only typed ordinals refer to the newest list. Slot defaults belong in `advance()`, which typed text, chips and Retry all pass through. `dialogue/context.ts` remembers the DV flag of every shelter loaded for the user: a hold is sent only when the flag is known and `false`, and the record is cleared when the user, role or DV access changes. `usability.test.ts` taps every chip for every role and fails if one leads to an error.

**Capacity and surge by chat (v0.68.0, `chat-capacity-and-surge`, #316).** No new endpoint and no DemoGuard change. `understand/capacity.ts` and `understand/surge.ts` are strict readers over the folded sentence, run after the cancel, danger and location checks. Rules worth knowing before touching them:

- A change names what it changes. A bare "we have 60 beds" is asked back (total, open or occupied). A minus sign, "no", "none" and a bare article are never a count.
- Total and temporary-bed changes go through the same `loadCounts` → card → Confirm path as occupied counts; `dialogue/counts.ts` (`applyChange`, `problemIn`) holds the arithmetic and the floors. At Confirm the counts are read again and the request changes one field.
- Temporary beds are offered only while a surge is active, checked at the card and again at Confirm. When that lookup fails, nothing is offered: the server does not check this itself.
- A surge start needs a reason (three buttons or the admin's own words, sent as typed and never put in a metric) and may carry an end time: "for N hours" or "until <time> [today|tonight|tomorrow]". Anything else after the time ("until 8am friday") is not read, and the question is asked. A surge for one area opens the form.
- Each reader has two passes. Sentence shapes first; then, when none fits, a pass that goes by what the clause contains (one figure, a word for what it is, a direction word) with vetoes for questions, doubt, the past, denial, people counts, searching, remarks about supplies or other shelters, and (`KNOWN` in `capacity.ts`) clauses made mostly of words that are not about beds. Shapes alone handled 37 of 96 sentences written by someone who had not seen the code; do not go back to adding shapes. The template sweep in `capacity.test.ts` checks that neither pass captures a phrasing of another command.
- Wording is measured on sets written blind (`openspec/changes/chat-capacity-and-surge/question-set-heldback*.csv`, run with `HELDBACK_CSV=… npx vitest run src/chat/questions/heldback.capacity.test.ts`). A set is a measure once; after it has been read it is a development set.
- A typed surge request from any other role gets a fixed reply and makes no request. A chip for an intent the role lacks gets `chat.notPermitted`.
- On the demo site the surge writes are refused by `DemoGuardFilter`; chat shows the server's `message` and does not retry.
- The intent names are listed three times (`parser/intents.ts`, `ChatMetrics.INTENTS`, `ChatMetricsController.INTENT_PATTERN`). `telemetryLabels.test.ts` and `ChatMetricsTest` fail when they differ.

**Adding or widening a template.** Add a `{ lang, intent, template }` entry to `parser/catalogue.ts`. Template syntax: `[optional]`, `(a|b)` alternation, `{slot}` for a lexicon slot (`{population}`, `{county}`, `{feature}`, `{shelterType}`), a number (`{n}`), a period (`{period}`) or free text (`{shelter}`: a shelter name or "number N" against the last results). Run `npx vitest run src/chat` — the seeded corpus test (`parser/corpus.test.ts`) expands every template into up to 500 sentences and asserts the parsed intent and slots, so an ambiguous or over-greedy template fails there before any UI exists. `dvGuardrails.test.ts` fails any template that could request an address or location. Spanish copy and templates are AI-drafted until a native speaker has reviewed them (task 8.3; `reference_es_json_ai_synthetic_reviewed`).

**Telemetry and alerting** (design D8). The sheet posts `{intent, outcome}` to `POST /api/v1/metrics/chat-turn` after every turn (fire-and-forget, DemoGuard-allowlisted); the backend module `org.fabt.chat` registers all 52 `fabt_chat_turns_total{intent,outcome}` series (13 intent names by 4 outcomes) at zero in the constructor (so `increase()` works from the first event and the #245 rule-metric guard passes). `deploy/prometheus/chat.rules.yml` derives a 24 h miss ratio and fires `FabtChatMissRateHigh` (warning) at > 30 % over ≥ 50 turns; `GET /api/v1/metrics/chat-summary` (COC_ADMIN) backs the admin "Chat coverage" card. Runbook: `docs/operations/runbooks/chat-coverage.md`. No utterance text is ever sent, logged or labelled.

### Nightly Encrypted Off-VM Database Backups + Restore Drill (v0.62.0, `db-backup-offsite-restore-drill`, #244)

A host `systemd` timer (`deploy/systemd/fabt-db-backup.timer`, 03:17 UTC, `Persistent=true`) runs `scripts/ops/db-backup.sh`: `pg_dump -Fc` through `docker exec` into a 0700 temp dir, `age -r` encryption to an operator-held recipient (the identity never exists on the VM), a JSON manifest (`flyway_hwm`, `kek_generation`, image ids, sizes, sha256 of plaintext and ciphertext, per-table row counts), then `rclone copyto` of dump **then** manifest to a private OCI bucket under a service user limited to create/read/overwrite on that bucket. A manifest's presence means a complete pair. The script writes `fabt_backup_*` gauges to a textfile that the `node-exporter` compose service (textfile collector only, no published port) exposes to Prometheus; `deploy/prometheus/backup.rules.yml` holds four rules with promtool tests. `scripts/ops/restore-drill.sh` on the operator laptop downloads the newest pair, verifies both checksums, decrypts, restores into a throwaway Postgres, asserts HWM / row counts / `tenant_dek` generation, optionally proves the master KEK decrypts, and appends to `docs/operations/backup-restore-ledger.md`. Rehearsal Step 8.17 runs the whole cycle with `--dry-upload`. A dump is only half of a restore: the matching master-KEK generation must be held off-VM, which the rotation runbook now records as a gated step. Runbook: `docs/operations/runbooks/restore-from-offsite-backup.md`.

### In-app Issue Reporting + Feedback Links (v0.57.4, planned)

Three new feedback surfaces consume the existing `useContactInfo()` hook from info-email-contact: an authenticated-app footer "Report a Problem" link (every page of `Layout.tsx`), a mobile kebab "Help" item (between Security and Sign Out), and a landing-page "Feedback & Support" section (`index.html`) with three GitHub paths (Report a Problem, Request a Feature, Ask a Question → Discussions Q&A). New `ReportProblemLink.tsx` exports the URL-builder helpers (`buildReportProblemUrl`, `buildIssueChooserUrl`, `buildIssuesIndexUrl`, `shouldRouteToMailto`) and the `<FooterReportProblemLink>` component.

**URL construction is allowlist-constrained** (warroom B1 + H1) — pre-fill values are compile-time constants (`template`, `labels=triage`), or version-derived (`fabt_version` from `/api/v1/version`, null-guarded so a pre-resolution click omits the param). The builder SHALL NOT read from `window.location`, `document.title`, route parameters, JWT claim values, user role/email/ID, tenant slug, or any user input — preventing label-injection via hostile share-links and accidentally funneling PII into a world-readable GitHub issue body. CI guard `scripts/ci/check-feedback-link-discipline.sh` enforces both the URL-builder discipline AND that any new `target="_blank"` link in `frontend/src/**/*.tsx` carries `rel="noopener noreferrer"`.

**DV-policy authenticated-surface gate (warroom B3 Casey veto + R2-B1)** — when the authenticated user's tenant has `dv_policy_enabled === true` AND a mailto fallback is available, the footer link + kebab Help item replace the GitHub URL with `mailto:{resolvedEmail}`. Sourced from `useContactInfo().tenant?.dvPolicyEnabled`, NOT from the JWT (the JWT decode doesn't carry the flag and `GET /api/v1/tenants/{id}/config` is `@PreAuthorize("hasRole('COC_ADMIN')")` — OUTREACH and COORDINATOR roles cannot read it elsewhere). The DV gate exists because survivors borrowing a coordinator's screen — or the coordinator herself — must not have the path-of-least-resistance be "type PII into a world-readable issue body." The landing-page surface is unauthenticated and continues to expose the GitHub paths (the gate is render-time only, not URL-borne).

**Small backend delta** — `ContactInfoController.buildResponseBody` surfaces an existing-evaluated boolean (`tenant.dvPolicyEnabled`) on the public `GET /api/v1/public/contact-info` response. No new endpoint, no new DB read (reuses `Tenant.isDvPolicyEnabled` already called for read-side email suppression), no new Flyway migration. Anonymous + platform-operator sessions continue to receive no `tenant` block (anon-leak regression test guards this).

**JS-disabled fallback** lives in `frontend/index.html` outside `#root` so it survives React mounting — a static GitHub-Issues link surfaces when JavaScript is disabled. Three rounds of multi-persona warroom (Marcus, Casey, Sam, Riley, Alex, Jordan, Devon) shaped the design before code; spec carryover MEDIUMs and NITs are documented in `openspec/changes/issue-reporting-feedback/tasks.md` as non-blocking polish.

### Platform + Per-Tenant Contact Email (v0.57, active)

The platform contact email is now public via `GET /api/v1/public/contact-info` (anonymous OR authenticated, Bucket4j rate-limited 60r/m/IP, cache-headers split by auth state — `public` for unauthed, `private` + `Vary: Authorization` for authed, both with ETags). Backed by `FABT_PLATFORM_CONTACT_EMAIL` env var read at startup via `PlatformContactProperties`. CoC admins set a per-tenant override via `PATCH /api/v1/admin/tenants/{id}/contact-email` (mirrors the hold-duration pattern: `@PreAuthorize("hasRole('COC_ADMIN')")` + tenant-scope guard + `TENANT_CONFIG_UPDATED` audit emission + DV-policy gate — non-empty writes return 400 `tenant.contactEmail.dvPolicyForbidden` when the tenant has `dv_policy_enabled=true`; empty-clear always allowed). The admin surface is `ContactSettings.tsx` in the `/admin` Settings tab.

**Read-side DV-policy suppression** belt-and-suspenders the write-side gate: authed `/contact-info` responses return `tenant.email=null` when the calling tenant has DV-policy on, even if a stale value persists in JSONB (e.g. a write that happened before the flag was enabled). **ArchUnit `PublicEndpointAllowlistTest`** enumerates classes permitted to declare `/api/v1/public/**` mappings; new public endpoints require an explicit allowlist update + reviewer sign-off.

**Static-site contact-info hydration** lives in the docs repo: `/contact.js` fetches the public endpoint and hydrates `<a class="contact-email" hidden>` placeholders to `mailto:` links on 14 in-scope HTML pages. Lang-aware (EN/ES dict embedded, reads `document.documentElement.lang`); falls back to a `<noscript>` GitHub-Issues link on any fetch failure. CI guard `scripts/ci/check-contact-placeholder.sh` (also docs repo) asserts 5 per-page invariants and a no-literal-email regex (primary anti-scrape defense; Cloudflare Email Address Obfuscation is the secondary). Forward-compat: the `useContactInfo()` hook is the single subscription point for the upcoming in-app issue-reporting work (GH #67).

**Shipped:** v0.57.0 2026-05-05 (aborted/recovered; pom + env-passthrough hotfix in v0.57.1, documented in `CHANGELOG.md [v0.57.1]` § "Recovery sequence executed" rather than a separate runbook). v0.57.1 + v0.57.2 are backend-only patches over the same Flyway HWM (V98 — no new migration; `contact.email` reuses the existing `tenant.config` JSONB column under a new sub-key). Cache-control split (B1, caught pre-ship in spec review) prevents Cloudflare edge from serving one tenant's authenticated body to a different caller. Deploy specifics: [`oracle-update-notes-v0.57.0.md`](./oracle-update-notes-v0.57.0.md) (info-email-contact ship) + [`oracle-update-notes-v0.57.2.md`](./oracle-update-notes-v0.57.2.md) (SYSTEM_TENANT + SSE + rehearsal hardening patch).

### DV-Policy Tenant Flag + Platform-Observability Split (v0.56, active)

Two openspec changes shipped together. The **DV-policy** flag (`tenant.config.dv_policy_enabled`, V97 backfill) acknowledges at the tenant level that a CoC operates Domestic Violence shelters, and a `ShelterService` invariant rejects per-shelter `dv_shelter=true` writes when the flag is off. Disabling the flag is forbidden while active DV shelters exist. The dedicated `PATCH /api/v1/admin/tenants/{id}/dv-policy` endpoint is COC_ADMIN-scoped and requires `dvAccess=true` on the JWT (RLS coupling per design D10); cross-tenant probes return 403 with no body and emit a `tenant.crossTenantAccess` audit row.

The **platform-observability split** decouples 6 tenant-agnostic config fields (Prometheus on/off, OTel tracing on/off + endpoint, three monitor cadences) from the per-tenant config they were incorrectly stored in. New `platform_config` singleton table (V98) houses them; `GET/PUT /api/v1/platform/observability` (PLATFORM_OPERATOR + `@PlatformAdminOnly` + `X-Platform-Justification` header) flips them on the Platform Operator Dashboard via 6 inline-edit ObservabilityActionCard surfaces. The one tenant-specific field (the Fahrenheit threshold for surge activation) moved to `/admin#surge` with a new `PUT /api/v1/tenants/{id}/surge-threshold` COC_ADMIN endpoint. `OperationalMonitorService` rewired from literal `@Scheduled` rates to a `SchedulingConfigurer` + `TaskScheduler` + dynamic `ScheduledFuture` pattern (mirrors `BatchJobScheduler`), so platform-operator interval changes take effect on the next reschedule cycle without a backend restart.

**Accessibility:** `PlatformActionCard` switched from native `disabled` to `aria-disabled="true"` + click guard per the [W3C ARIA APG keyboard-interface guidance](https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/#focusabilityofdisabledcontrols) — flag-gated buttons now stay focusable so a keyboard-only operator can land on them and discover the disabled-state tooltip via screen reader. **BREAKING (operator-facing):** the `/admin#observability` tab is gone; CoC admins lose write access to the 6 platform-wide fields (which they never reliably had post-G-4.4 — every save 400'd). 5 new structured error codes registered in `ErrorCodes.java` (`platform.observability.intervalOutOfRange`, `tracingEndpointMalformed`, `fieldTypeMismatch`, `unknownField`, `tenant.surgeThreshold.outOfRange`). Per-field audit emission via `PLATFORM_OBSERVABILITY_UPDATED` `AuditEventType`. Bundled bug fix: `ApiError` class now reads `context` (matching backend) instead of `details` — silently dropped structured error payloads for ALL 400s pre-fix.

V97-V98 are additive + forward-compatible — service rollback (revert the JAR) is fully safe; old code reads from per-tenant config which still exists (design D3 backward-read; v0.58+ migration drops the obsoleted JSONB keys). For deploy specifics + post-deploy smoke contract, see [`oracle-update-notes-v0.56.0.md`](./oracle-update-notes-v0.56.0.md). For the dv-policy onboarding sequence on fresh CoCs (operator workflow + audit-first-then-throw ordering on rejected disables), see `openspec/changes/dv-policy-tenant-flag/runbook-fragments.md` in the docs repo.

### Reentry Mode (v0.55, active)

Per-tenant feature flag `tenant.config.features.reentryMode` (boolean, default `false`) gates the reentry-aware UI surfaces (outreach search advanced filters, admin shelter-edit `EligibilityCriteriaSection`, hold-with-attribution `HoldDialog`, coordinator-dashboard inline client-name display) and the API serialization of three `ReservationResponse` PII fields (`heldForClientName`, `heldForClientDob`, `holdNotes`). The serialization gate at `ReservationResponse.from(Reservation, String, String)` (lines 80-92) keys on `TenantContext.getReentryMode()` and is the primary control; the frontend gating sites are defense-in-depth UX, not access control. Flag flip is read at JWT-issuance time and emitted as a `reentryMode` claim, so propagation is bounded by the 15-minute access-token TTL (`JwtService.reentryModeCache` adds a 60s upper bound on stale-cache reads).

V91-V96 deliver the schema: `shelter.shelter_type` + `county` + `requires_verification_call`, `shelter_constraints.eligibility_criteria` JSONB + GIN index, `reservation.held_for_client_*_encrypted` columns + `tenant_dek.purpose='RESERVATION_PII'`, plus V95+V96 reentry-shelter seed inserts (Onslow Womens, Beaufort Reentry Annex, Henderson Reentry House). All migrations are additive + forward-compatible with v0.54 backend (rollback path is image-only; schema stays).

**For enable/disable mechanics** (CoC-admin curl + PLATFORM_OPERATOR SSH-tunnel pattern, both directions, audit-event contract, local-dev quick-flip via direct DB UPDATE, V95+V96 manual replay after `--fresh`), see [`operations/reentry-mode-user-guide.md`](operations/reentry-mode-user-guide.md). **For design rationale** (D1 three-way `acceptsFelonies` evaluator, D3 no-DB-enum for counties, D4 two-layer PII posture, D6 disclaimer co-rendering CI guard, D13 frontend gate posture), see `openspec/changes/archive/2026-05-01-transitional-reentry-support/design.md` in the docs repo (post-archive). Audit-event types: `RESERVATION_HELD_FOR_CLIENT_RECORDED`, `RESERVATION_PII_DECRYPTED_ON_READ` (Caffeine-throttled to one row per coordinator/shelter/hour), `RESERVATION_PII_PURGED`. Verification curl + Flyway HWM expected output: `oracle-update-notes-v0.55.0.md` §6.

### Operational Alerting + v0.48.1 Roll-In (v0.49, historical)

The 9 Prometheus rules (5 Phase B + 4 Phase C) loaded since v0.47 but firing into a dashboard no one watches now actually deliver notifications. New `alertmanager` compose service (profile `alerting`, deliberately separate from `observability` so dev workflows running `dev-start.sh --observability` don't crashloop on an unrendered template) routes via `prom/alertmanager:v0.27.0` to two parallel receivers: `email_default` (Gmail SMTP, WARN + CRITICAL) and `ntfy_urgent` (ntfy.sh push, CRITICAL only). Alertmanager config is rendered from `deploy/alertmanager.yml.tmpl` via `envsubst` into `~/fabt-secrets/alertmanager.yml` (0600, VM-only) — `prom/alertmanager:v0.27.0` does NOT interpolate env vars natively at parse time. Route tree groups by `alertname`+`tenant_id`; inhibit rule suppresses WARNING when CRITICAL is firing on the same `(alertname, tenant_id)` pair. v0.48.1 V78 seed migration (coordinator_assignment gap-fix for `dev-coc-west` + `dev-coc-east`, hot-patched on prod 2026-04-20) is rolled forward via Flyway in this release — data-level no-op on prod, codifies the rows in `flyway_schema_history`. Triage runbook: `docs/security/alertmanager-triage-runbook.md`.

### Multi-Tenant Phase D + Three Live Tenants (v0.48)

Three tenants live on prod, all seeded by Flyway (no manual setup):

- `dev-coc` — "Development CoC" (the original; no `noaa_station_id` set in `tenant.config`, so falls back to `${fabt.monitoring.noaa.station-id:KRDU}` in `NoaaClient`)
- `dev-coc-west` — "Blue Ridge CoC (demo)", V76, `noaa_station_id=KAVL` (Asheville regional airport)
- `dev-coc-east` — "Pamlico Sound CoC (demo)", V77, `noaa_station_id=KEWN` (Craven County Regional, New Bern)

Per-tenant weather stations resolve via `OperationalMonitorService.checkTemperatureSurge` (Option A from the design-c warroom): the hourly job iterates registered tenants, reads each `tenant.config → observability.noaa_station_id`, and de-duplicates NOAA fetches by station so multiple tenants on KAVL hit NOAA once.

**D11 URL-path-sink tenant guard** — new `TenantPathGuard.requireMatchingTenant(UUID)` helper in `org.fabt.shared.web` throws `NoSuchElementException` (→ HTTP 404 via `GlobalExceptionHandler`) when the URL-path `tenantId` differs from `TenantContext.getTenantId()`. Symmetric with the D3 existence-leak posture for reads. Applied to 10 endpoints across `TenantController`, `TenantConfigController`, `OAuth2ProviderController`. **D15** ratified the existing implementation: `Role.PLATFORM_ADMIN` is tenant-scoped (users keyed on `(tenantId, email)`, JWTs carry a hard `tenantId` claim) — Phase F renamed the conceptual split. **Post-G-4.4 (v0.53):** the genuine cross-tenant role is now `PLATFORM_OPERATOR`, backed by a separate `platform_user` table with mandatory MFA (see Platform Operator Surface in REST API Reference). `PLATFORM_ADMIN` is deprecated for new use; the V87 backfill grants `COC_ADMIN` to every existing `PLATFORM_ADMIN`-bearing user so tenant-admin workflows continue without disruption. The aspect-side `@PlatformAdminOnly` + `JustificationValidationFilter` + `MFA_VERIFIED` triple gate replaces the URL-path-guard pattern for cross-tenant endpoints (since platform JWTs do not enter TenantContext, the path-guard's tenant-mismatch check no longer applies).

**Tenant-identity UI** — desktop header carries a neutral border-only pill displaying the full `tenant.name` (`Layout.tsx:319-342`, `data-testid=app-tenant-name`), styled with the WCAG-verified `color.headerText` token. Mobile users get the same name via the kebab-overflow row (`data-testid=header-overflow-tenant-name`) and the footer (`data-testid=app-tenant-name-footer`). Walked back from the original 14.9 proposal that used per-tenant accent colors, per warroom feedback (gimmicky, inconsistent screenshots).

### Multi-Tenant Production Readiness — Phase C Cache Isolation (v0.46 → v0.47, active)

`TenantScopedCacheService` (`@Service` in `org.fabt.shared.cache`) wraps the existing `CacheService` with four load-bearing contracts: key prefix with `|` separator sourced from `TenantContext`; value stamp-and-verify via `TenantScopedValue<T>(UUID tenantId, T value)` envelope; `invalidateTenant(UUID)` backed by `CacheService.evictAllByPrefix`; Micrometer observability (`fabt.cache.{get,put}{cache,tenant,result}`). `DetachedAuditPersister` sibling uses `PROPAGATION_REQUIRES_NEW` so `CROSS_TENANT_CACHE_READ` audit rows survive attacker-triggered caller rollback (Marcus lens, design-c D-C-9).

**v0.46 (preparatory) shipped the idle bean.** v0.47 activates it across all 9 application-layer cache call sites: `AnalyticsService` (6 methods: `getUtilization`, `getDemand`, `getCapacity`, `getDvSummary`, `getGeographic`, `getHmisHealth`), `BedSearchService.doSearch`, `AvailabilityService.createSnapshot`, and `ShelterService.evictTenantShelterCaches`. Composite-key callers strip the caller-side `tenantId` prefix (wrapper re-prefixes); tenant-singleton callers collapse to the `"latest"` literal per D-4.b-2. The `FamilyCArchitectureTest.PENDING_MIGRATION_SITES` allowlist is drained to `Set.of()` — that empty state is the v0.47.0 release gate per spec requirement `pending-migration-sites-drained`. The `fabt.cache.registered_cache_names` gauge stays at 11.0 (`CacheNames` inventory unchanged); `CacheIsolationDiscoveryTest` parametrizes over all 11 constants with exact `.hasSize(11)` pin so future additions fire a build-time reminder to update per-cache tests.

**Observability in v0.47.** Four Prometheus alert rules shipped in `deploy/prometheus/phase-c-cache-isolation.rules.yml`: `FabtPhaseCCrossTenantCacheRead` (CRITICAL, immediate page), `FabtPhaseCMalformedCacheEntry` (WARN 15m), `FabtPhaseCCacheHitRateCollapse` (WARN 30m, dormant until T+7d of scrape history), `FabtPhaseCDetachedAuditPersistFailure` (WARN 15m — silent audit-write loss signal parallel to Phase B's `fabt.audit.rls_rejected.count`). All four filter on `env="prod"` so CI / dev scrapes can't false-page. v0.47 also rewires `docker-compose.yml` + `prometheus.yml` to actually load rule files (base compose Prometheus service gains `--web.enable-lifecycle` + rules volume mount; `rule_files:` glob added — retroactively loads Phase B's 5 rules which had been on disk since v0.43.1 but never read). Alert triage: `docs/security/phase-c-cache-isolation-runbook.md`.

Exception messages propagated from the wrapper to HTTP responses carry short action tags only (`CROSS_TENANT_CACHE_READ`, `MALFORMED_CACHE_ENTRY`, `TENANT_CONTEXT_UNBOUND`) — never UUIDs or payload fragments (OWASP ASVS 5.0 §7.4.1). Pinned at `TenantScopedCacheServiceUnitTest:355-371`.

Cross-references: `docs/architecture/redis-pooling-adr.md` (three-shape deployment taxonomy, HIPAA AES-256/TLS-1.3 scope for silo tier), `openspec/changes/multi-tenant-production-readiness/design-c-cache-isolation.md` (D-C-1..13 + D-4.b-1..7 warroom decisions), `docs/oracle-update-notes-v0.47.0.md` (deploy runbook).

### Multi-Tenant Production Readiness — Phase B Database-Layer Hardening (v0.43 – v0.45)

Row-level security + FORCE RLS + pgaudit + PostgreSQL version floor + Flyway HWM guard across three deploys (v0.43 initial, v0.44 pgaudit, v0.45 close-out).

**V67–V72 shipped in v0.43** — D14 tenant-RLS policies on the 7 regulated tables (`audit_events`, `hmis_audit_log`, `hmis_outbox`, `password_reset_token`, `one_time_access_code`, `tenant_key_material`, `kid_to_tenant_key`) via `USING (tenant_id::text = fabt_current_tenant_id())` where `fabt_current_tenant_id()` is a LEAKPROOF SQL function wrapping `current_setting('app.tenant_id', true)` (avoids index disablement + error-message side-channel leak). `FORCE ROW LEVEL SECURITY` prevents owner bypass. `REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES` on audit tables from `fabt_app`. Supporting `(tenant_id, ...)` indexes for policy-covered queries.

**V73 + image swap shipped in v0.44** — pgaudit session parameters via `ALTER DATABASE ... SET pgaudit.*`. Postgres container migrated from `postgres:16-alpine` to a Debian+PGDG-based `fabt-pgaudit` image because Alpine doesn't carry pgaudit. UID 70 → 999 pgdata volume chown in-place.

**Close-out shipped in v0.45** — `PgVersionGate` (`@PostConstruct` in `org.fabt.shared.security`) halts JVM boot on `server_version_num < 160005` (PostgreSQL 16.5 floor; doubles as CVE-2024-10977 gate). `application_name = 'fabt:tenant:<uuid>'` now co-located with `app.tenant_id` in the same prepared statement in `RlsDataSourceConfig.applyRlsContext` — the two values cannot drift. `deploy/pgaudit.conf` `log_line_prefix = '%m [%p] %q%u@%d app=%a '` so pgaudit log lines carry the tenant UUID. `deploy/prod-state.json` pins Flyway applied-HWM (V74); CI `flyway-hwm-guard` rejects below-HWM PRs (renumber-forward posture). `deploy/release-gate-pins.txt` + CODEOWNERS enforce a SHA-256 pin on `docs/security/pg-policies-snapshot.md`.

Developer implications:

- `@Transactional` methods must NOT call `TenantContext.runWithContext()` — the connection is acquired at `@Transactional` entry, before the ScopedValue binding can fire. Enforced by ArchUnit B11 (`TenantContextTransactionalRuleTest`). See also the Troubleshooting entry "@Scheduled + @Transactional + TenantContext.runWithContext = silent RLS failure".
- New migrations cannot introduce `SECURITY DEFINER` functions (would reintroduce owner-bypass that V69 is built to block). Blocked by `MigrationLintTest`.
- New regulated tables (if any) need the full Phase B treatment: FORCE RLS + D14 policy + LEAKPROOF predicate + supporting indexes + INSERT-only `fabt_app` grant. Use `docs/security/pg-policies-snapshot.md` as the canonical shape.
- Queries run outside a bound `TenantContext` on FORCE-RLS tables will return empty — wrap diagnostic reads in `TenantContext.callWithContext(tenantId, ...)` or they'll look like missing data. This is the v0.46 4.9g IT fix pattern.

### Multi-Tenant Production Readiness — Phase A5 Per-Tenant DEKs (v0.42)

HKDF-derived per-tenant Data Encryption Keys replace the single-platform AES key for secrets at rest. Four secret classes protected: TOTP secrets, webhook callback secrets, OAuth2 client secrets, HMIS vendor API keys.

- **Derivation:** Platform KEK held in `FABT_ENCRYPTION_KEY` env var. Per-tenant DEK = `HKDF-SHA256(platformKEK, context="fabt:v1:<tenant-uuid>:<purpose>", length=32)`. Purpose is one of `totp`, `webhook-secret`, `oauth2-client-secret`, `hmis-api-key`.
- **Envelope format (v1 `FABT` magic):** bytes 0-3 = `FABT` ASCII; byte 4 = version byte (`1`); bytes 5-20 = kid (16-byte UUID); bytes 21-32 = AES-GCM IV (12 bytes); bytes 33+ = ciphertext + 16-byte GCM tag. Self-describing for future key rotations.
- **V74 re-encrypts** existing TOTP + webhook secrets from the single-platform key to per-tenant DEKs. Dual-key-accept decrypt grace during the rollout window (both keys tried before failing).
- **Crypto-shred alignment:** destroying a tenant's DEK makes ciphertext computationally unrecoverable even from backups — the mechanism underlying the future Phase F hard-delete and GDPR Article 17 + EDPB Feb 2026 erasure-in-backups compliance.

See `SecretEncryptionService`, `PerTenantKeyDerivationService`, `design-a3-encryption-envelope.md`.

### Multi-Tenant Production Readiness — Phase A Per-Tenant JWT Keys (v0.42)

Per-tenant HKDF-derived JWT signing keys replace the single platform HMAC key. Opaque `kid` header resolves server-side to `(tenant_id, key_generation)`. **NOT `kid=tenant:<uuid>`** — that would leak tenant UUIDs in every captured token (Marcus lens, rejected at design).

- **Derivation:** `HKDF-SHA256(platformKEK, context="fabt:v1:<tenant-uuid>:jwt-sign", length=32)`.
- **Validate path:** parse JWT → extract random-UUID `kid` → look up in `kid_to_tenant_key` table → `(tenantId, keyGeneration)` → derive signing key → verify signature → cross-check `claim.tenantId == kid-resolved tenantId` (rejects kid-confusion attack with audit event on mismatch).
- **Revocation via `tenant.jwt_key_generation` bump:** incrementing the column invalidates ALL existing JWTs for that tenant atomically. No per-token revocation table needed; fast-path `jwt_revocations(kid, expires_at)` exists for short-lived denylist with daily prune.
- **Kid-lookup cache:** bounded Caffeine cache of `kid → (tenantId, keyGeneration)` for sub-microsecond validate. Annotated `@TenantUnscopedCache("kid is platform-unique lookup")` per Phase C Family C rule.

See `JwtService.sign` / `JwtService.validate` + `KidRegistryService` + `design-a4-jwt-refactor.md`.

### Multi-Tenant Production Readiness — Phase 0 Credential Encryption (v0.41 / v0.42)

Latent-vulnerability fix — `TenantOAuth2Provider.clientSecretEncrypted` and `HmisVendorConfig.apiKeyEncrypted` were stored as plaintext (with TODO comments in code). First PR of the multi-tenant-production-readiness change. Encrypted at rest on day one.

- **V59 Java migration** (`db.migration.V59__reencrypt_plaintext_credentials`) re-encrypts existing rows idempotently via `looksLikeCiphertext` try-decrypt guard. Safe to re-run after partial failure. Writes one `SYSTEM_MIGRATION_V59_REENCRYPT` row to `audit_events` inside the migration transaction.
- **`SecretEncryptionService` constructor fail-fast on prod profile** — missing, blank, or committed-dev-key `FABT_ENCRYPTION_KEY` throws `IllegalStateException` at startup. Pre-v0.41 only WARN-logged and silently degraded.
- **Plaintext-tolerant decrypt fallbacks** preserve OAuth2 login + HMIS push through the brief window between deploy and V59 completing.

Operator requirement: `FABT_ENCRYPTION_KEY` must be set as a 32-byte base64-encoded value in the prod environment (`~/fabt-secrets/.env.prod` on the FABT demo VM). Generate via `openssl rand -base64 32`. **Key loss = loss of access to every encrypted secret (irrecoverable);** the value is never rotated casually — rotation requires a coordinated dual-key-accept migration window.

### Master KEK rotation (v0.58.0, `master-kek-dual-key-accept`)

The master KEK now has a **generation**. Env contract: `FABT_ENCRYPTION_KEY` (current), `FABT_ENCRYPTION_KEK_GENERATION` (int ≥ 1, default 1 — today's prod config is generation 1 with no edit), `FABT_ENCRYPTION_KEY_PREVIOUS` (the prior key, present only during a rotation window). `MasterKekProvider` is the single owner of the trio and fails fast on an inconsistent one.

What depends on the KEK, and what a rotation does to each:

| Consumer | Effect |
|---|---|
| `tenant_dek.wrapped_dek` (AES-KWP under HKDF(KEK, tenant, `kek-wrap`[, generation])) | Rows record `kek_generation` (V99). During a window rows at `current − 1` unwrap with the previous key; `KekRewrapService` re-wraps them under the current key (startup `ApplicationRunner` + `POST /api/v1/admin/kek/rewrap`). A `kek_generation` that does not match the key that wrapped the row **fails closed** (KWP integrity). |
| Per-tenant JWT signing keys (`fabt:v2:<tenant>:jwt-sign:<generation>`) | Invalidated at the recreate → scheduled forced re-login (no dual-accept, design D6). The `generation` here is `tenant_key_material.generation` (#210): bumping it now really changes the key; inactive generations are rejected after `fabt.jwt.kid-grace` (7 d) even if their revocation row was pruned. |
| v0 / legacy-HKDF decrypt fallbacks | Try current, then previous KEK during a window. Zero prod rows; kept per design-a5 D42. |
| `platform_key_material.key_bytes` | Stored at bootstrap — **unaffected**. |

Data envelopes (`EncryptionEnvelope` v1) are **not** touched: they reference a `tenant_dek` kid, never the KEK. Re-wrapping leaves DEKs unchanged, so a KEK rotation remediates exposure of the KEK value and nothing more (DEK rotation is #216).

Operator surface: `scripts/rotate-master-kek-env.sh --open|--close|--restore-from`, runbook `docs/operations/runbooks/rotate-master-kek.md`, gauges `fabt_kek_generation` / `fabt_kek_previous_configured` / `fabt_kek_rows_pending_rewrap`, alerts `FabtKekPreviousKeyLingering` (72 h) and `FabtKekRewrapIncomplete` (1 h), rehearsal Step 8.13. Audit types: `MASTER_KEK_REWRAP`, `KEK_PREVIOUS_UNWRAP`, `JWT_KEY_GENERATION_REACTIVATED`, `JWT_KID_PAST_GRACE` — counts and generations only, never key material.

**Adding a new HKDF-derived purpose?** Put the generation (or an explicit version) in the context string and derive from `MasterKekProvider.getKekBytes(generation)`, not from the raw master bytes; otherwise the next rotation silently breaks it.

### Notification Deep-Linking (Issue #106 — Phases 1-4)

User-clicks-notification → land on the specific item requiring action, with focus on the right element. Implemented as a four-phase rollout. Foundational mechanism is the `useDeepLink` hook (`frontend/src/hooks/useDeepLink.ts`) — an explicit finite state machine `idle → resolving → awaiting-confirm → expanding → awaiting-target → done | stale` with a 5-second `awaiting-target` deadline so stuck states are impossible by construction.

**URL pattern convention** for new notification types:

- `/coordinator?referralId=X` — coordinator-routed referral deep-link
- `/admin#dvEscalations?referralId=X` — admin-queue routed (hash-embedded query because the admin panel uses the hash for tab selection per design D1)
- `/coordinator?shelterId=X` / `/admin?shelterId=X` — shelter deep-link routed by role
- `/outreach/my-holds?reservationId=X` — outreach hold deep-link

Role-aware routing is built into `getNavigationPath(notification, userRoles)` in `frontend/src/components/notificationMessages.ts`. **New pages adding deep-link support MUST consume the `useDeepLink` hook rather than re-implement state machines or idempotency guards.** Provide four host callbacks: `resolveTarget`, `needsUnsavedConfirm`, `expand`, `isTargetReady`. The hook owns intent-equality idempotency, cancellation via AbortController, the 5s timeout, and the stale fallback. Hosts own DOM/UI side effects via a single `useEffect` keyed on `dlState.kind` transitions (gate with a `lastHandledDlKindRef` if your effect dep array also includes data that updates independently — see Phase 2 H-1 fix in `DvEscalationsTab.tsx` and the same pattern in `MyPastHoldsPage.tsx`).

**Phase 4 metrics** (Priya's differentiator):

- `fabt.notification.deeplink.click.count{type, role, outcome}` — counter, incremented on every deep-link terminal state. `type` is the intent shape (`referral-deeplink`, `shelter-deeplink`, `reservation-deeplink`, `admin-escalation-deeplink`; the server refuses any other value, so a new kind of link must be added to `NotificationMetricsController`); `role` is server-derived from the JWT; `outcome` is `success` / `stale` / `offline`. Click-through rate = `success/total`. POST `/api/v1/metrics/notification-deeplink-click` from host effects.
- `fabt.notification.time_to_action.seconds{type}` — histogram with p50/p95/p99 percentile buckets. Measured server-side in `NotificationPersistenceService.markActed` as `Duration.between(notification.createdAt, Instant.now())`. **Primary success metric** — target median < 30s; baseline coordinator self-report 2-5 min. Renders in the `Notification → Action Latency by Type` panel on the FABT DV Referrals dashboard.
- `fabt.notification.stale_referral.count{type, role}` — counter, mirror of the click counter when `outcome=stale` so the Grafana stale-rate panel doesn't need a divisor.

**Phase 4 Section 16 — banner genesis-gap closure.** The `CoordinatorReferralBanner` used to fall back to `shelters.find(s => s.dvShelter)` when clicked without a URL `?referralId` param, which picked the alphabetically-first DV shelter regardless of where the pending referral actually lived. That was the original user story driving this whole change (see `openspec/changes/notification-deep-linking/design.md` decision **D-BP**). Fix:

- Backend: `GET /api/v1/dv-referrals/pending/count` returns `{ count, firstPending: { referralId, shelterId } | null }`. The DTO `PendingReferralCountResponse` uses `@JsonInclude(ALWAYS)` to override the global `non_null` default so `firstPending: null` is emitted explicitly when count is 0 (clients test for `=== null`, not for the field being absent).
- Backend: `ReferralTokenRepository.findOldestPendingByShelterIds(shelterIds)` — `ORDER BY created_at ASC LIMIT 1` across the caller's assigned shelter set. Backed by the partial index `idx_referral_token_pending_created_at` on `(created_at ASC) WHERE status='PENDING'` (V55, benchmarked at 14× vs baseline at NYC pilot scale via `docs/performance/probe-ab-test.sql`).
- Frontend: `computeBannerClickTarget(referralId, firstPending)` is a pure export; URL param wins over hint; banner click calls `setSearchParams({ referralId })` which triggers `useDeepLink` via the existing searchParams effect. **One code path from banner and from notification bell** — both converge on the same state machine.

**Phase 4 cross-tenant hardening (tasks 8.5 + 8.6).** Discovered 2026-04-14: `ReferralTokenRepository.findById(UUID)` had no `tenant_id` predicate, and RLS on `referral_token` only enforces `dv_access`, not tenant boundaries. A dv-access COORDINATOR in Tenant A could read / accept / reject ANY DV referral in any other tenant by UUID.

Fix: renamed the repo method to `findByIdAndTenantId(UUID id, UUID tenantId)` and routed all 7 call sites (getById, accept, reject, claim, release, reassign, diagnostic re-reads) through a shared `findByIdOrThrow(UUID)` helper that pulls `TenantContext.getTenantId()`. Cross-tenant reads now return `Optional.empty()` → 404 (not 403 — matches Marcus D10 contract: no existence leak).

Broader audit of `findById(UUID)` across other services (Subscription, ApiKey, etc.) tracked in **GitHub issue #117** for a post-deploy `cross-tenant-isolation-audit` OpenSpec change. Demo site is single-tenant so no current exploit path; multi-tenant production rollout requires the broader audit first.

#### `useDeepLink` host contract (for new deep-link pages)

When adding deep-link support to a new page, **always consume `useDeepLink`** (`frontend/src/hooks/useDeepLink.ts`). Do NOT re-implement state machines, idempotency guards, or stale fallbacks — the hook owns all of that, and the consistency across hosts is what made the contract gap surfaced by Section 16's task 11.13 fixable in 3 lines × 3 files instead of a per-host rewrite.

Three host pages currently consume the hook — use them as templates:
- `frontend/src/pages/CoordinatorDashboard.tsx` — referral deep-links into shelter cards
- `frontend/src/pages/MyPastHoldsPage.tsx` — reservation deep-links into row highlights
- `frontend/src/pages/admin/tabs/DvEscalationsTab.tsx` — referral deep-links into the escalation modal

**State machine** (D-12 in design.md, also in the hook's Javadoc):

```
idle ──INTENT──> resolving ──RESOLVED──> awaiting-confirm ──CONFIRM_CONTINUE──> expanding ──EXPAND_DONE──> awaiting-target ──TARGET_READY──> done
                     │                          │                                  │                              │
                     └──STALE─────┐             └──CONFIRM_ABORT──> idle           └──STALE──┐                    └──STALE: timeout (5s deadline)──┐
                                  ▼                                                          ▼                                                       ▼
                                stale                                                      stale                                                   stale
```

Every non-terminal state has a defined exit; stuck states are impossible by construction.

**The 4 host callbacks** (`UseDeepLinkOptions` in the hook's TypeScript interface):

| Callback | Signature | Responsibility |
|---|---|---|
| `resolveTarget(intent, signal)` | `(intent: DeepLinkIntent, signal: AbortSignal) => Promise<ResolvedTarget<T>>` | Resolve the URL intent into something the host can act on — typically a backend lookup. The signal fires when a newer URL change supersedes this resolve. Throw on 404/403 (mapped to `stale: 'not-found'`); other throws map to `stale: 'error'`. |
| `needsUnsavedConfirm(resolved)` | `(resolved: ResolvedTarget<T>) => boolean` | Return `true` to pause the machine in `awaiting-confirm` so the host can render an "unsaved changes" dialog. Return `false` to skip directly to `expanding`. |
| `expand(resolved)` | `(resolved: ResolvedTarget<T>) => Promise<void>` | Expand or navigate the host UI to the resolved target. May be a no-op if already at the target. Throw to signal a hard failure (transitions to `stale: 'error'`). |
| `isTargetReady(resolved)` | `(resolved: ResolvedTarget<T>) => boolean` | Polled on every render while in `awaiting-target`. Return `true` once the target is visible/actionable in the host's data model (e.g. the screening row is in the fetched `pendingReferrals` list). |

**Host UI responsibilities** (driven by a single `useEffect` keyed on `dlState.kind` transitions):

- On `'done'`:
  1. Scroll the target into view.
  2. Move keyboard focus to the target row heading (NOT the action button — S-2 safety per design.md).
  3. Set the aria-live `[data-testid="deep-link-announcement"]` region with population/urgency-only copy (no PII).
  4. Call `markNotificationsActedByPayload(<idField>, <id>, 'acted')` AFTER the user successfully completes the terminal action (accept / confirm / cancel) — NOT on `'done'` itself. The `'done'` transition just means "I navigated there"; the markActed call belongs in the action handler. See Phase 3 D3.
  5. Report metric: `reportDeepLinkClick(metricType, classifyDeepLinkOutcome('done', undefined, false))` (Phase 4 9a.1).

- On `'stale'`:
  1. Show the stale toast (use `role="alert"` for screen-reader announcement; D10 unified single-toast shape covers `'not-found'`, `'race'`, `'error'`, and `'timeout'`).
  2. **Call `markNotificationsActedByPayload(<idField>, <id>, 'stale')`** — this PATCH /read marks the notification as "I saw it but did not act" (Phase 3 D3 lifecycle distinction). **Forgetting this call is the bug task 11.13 surfaced** — the toast appearing without the markRead leaves the notification unread forever.
  3. Report metric: `reportDeepLinkClick(metricType, classifyDeepLinkOutcome('stale', dlState.reason, isOffline))`.

- The host effect's dependency array MUST include `dlState` and any data the `'done'` branch reads from. If the dep array also includes data that updates independently of the deep-link transition (e.g. `pendingReferrals` mutates on every SSE event), gate the effect with a `lastHandledDlKindRef` so it only acts when `dlState.kind` actually changed — otherwise every unrelated re-render re-fires the modal-open / scroll / focus side effects (war-room round 2 H-1 fix in `DvEscalationsTab.tsx`, same pattern in `MyPastHoldsPage.tsx`).

**Skeleton for a new host page:**

```tsx
const { state: dlState } = useDeepLink<MyTargetDetail>({
  searchParams,
  resolveTarget: useCallback(async (intent, signal) => {
    if (intent.myIdParam) {
      const detail = await api.get<MyTargetDetail>(`/api/v1/things/${intent.myIdParam}`);
      return { intent, resolvedShelterId: detail.shelterId, detail };
    }
    return { intent, resolvedShelterId: null, detail: null };
  }, []),
  needsUnsavedConfirm: useCallback((resolved) => isDirty() && /* host-specific */, [isDirty]),
  expand: useCallback(async (resolved) => { if (resolved.detail) await openSomething(resolved.detail.id); }, []),
  isTargetReady: useCallback((resolved) => /* host-specific check that the target is now visible */, [...deps]),
});

const lastHandledDlKindRef = useRef<string>('idle');
useEffect(() => {
  if (lastHandledDlKindRef.current === dlState.kind) return;
  lastHandledDlKindRef.current = dlState.kind;
  if (dlState.kind === 'done') {
    // scroll, focus, announce, report metric
  } else if (dlState.kind === 'stale') {
    setStaleToast(intl.formatMessage({ id: 'notifications.deepLink.stale' }));
    if (dlState.intent.myIdParam) {
      markNotificationsActedByPayload('myIdParam', dlState.intent.myIdParam, 'stale')
        .catch(() => { /* best-effort */ });
    }
    reportDeepLinkClick('my-deeplink', classifyDeepLinkOutcome('stale', dlState.reason, !navigator.onLine));
  }
}, [dlState, intl, /* deps for the 'done' branch */]);
```

Tests that pin this contract:
- Reducer + state machine: `frontend/src/hooks/useDeepLink.test.ts` (28 tests covering every transition).
- End-to-end happy path: `e2e/playwright/tests/persistent-notifications.spec.ts:'Issue #106 deep-link'`.
- Stale-fallback markRead contract (the gap that almost shipped): backend `task_9_4_markRead_doesNotSetActedAt` + Playwright `Task 11.13: concurrent coordinators`.

### DV Referral Expiry Fix (v0.31.2)

`@Transactional` on `expireTokens()` and `purgeTerminalTokens()` caused DV referral tokens to remain PENDING indefinitely. Root cause: `@Transactional` eagerly acquires a JDBC connection before `runWithContext()` sets dvAccess=true. See Troubleshooting section for the full pattern rule.

### Color System & Dark Mode (v0.21.0)

CSS custom property color tokens with automatic dark mode (`prefers-color-scheme: dark`). Architecture follows the **Radix/Carbon split pattern**:

- `color.primary` — button fills, solid backgrounds (white text on them)
- `color.primaryText` — links, labels, inline colored text (readable on dark bg)
- `color.primaryLight` — active nav bg, selection (primaryText on it)

In light mode these converge (same value). In dark mode they diverge (Carbon Blue-60 for fills, Blue-40 for text).

**For new components:** Import `{ color } from '../theme/colors'` and use semantic tokens. Never hardcode hex values. See `colors.ts` header comment for usage guide.

Dark mode values sourced from Carbon Design System (Blue-60/40, Green-40, Red-40, Yellow-30) — proven accessible at scale. All token pairs verified via axe-core automated scans in both modes.

### Shelter Edit (v0.20.0)

Shelters can now be edited from both the Admin Shelters tab and the Coordinator dashboard. DV shelter changes have tiered safeguards:

- **Operational fields** (phone, curfew, max stay) — editable by COORDINATOR+
- **Structural fields** (name, address) — editable by COC_ADMIN+, read-only for coordinators
- **DV flag** — COC_ADMIN+ only. Changing dvShelter from true→false requires a confirmation dialog. All DV flag and DV address changes are audit-logged via `audit_events` (V29)
- **RLS enforcement** — writing `dv_shelter=true` requires `dvAccess=true` on the session (PostgreSQL RLS policy)

**Demo flow:** A 211 CSV import → shelter edit lifecycle demonstrates realistic CoC onboarding. See `e2e/fixtures/nc-211-sample.csv` for the demo data file.

---

## OpenSpec Workflow

Specifications and planning artifacts live in the companion [docs repo (ccradle/findABed)](https://github.com/ccradle/findABed). All features are spec-driven: proposal, design, specs, tasks, implementation, verification.

New to OpenSpec? See [https://openspec.dev](https://openspec.dev) and [https://github.com/Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec).

---

## Prerequisites

- **Java:** 25+ (OpenJDK or Eclipse Temurin)
- **Maven:** 3.9+
- **Docker Desktop:** Must be **running** before starting the stack (required for PostgreSQL via Docker Compose and for Testcontainers in tests — engine 29.x+ on Windows requires `api.version=1.44` config)
- **Node.js:** 20+ (for frontend)

---

## Starting the Stack

### Quick start (recommended)

```bash
git clone https://github.com/ccradle/finding-a-bed-tonight.git
cd finding-a-bed-tonight

# macOS/Linux: make script executable (one-time)
chmod +x dev-start.sh

# Start everything: PostgreSQL, backend, seed data, frontend
./dev-start.sh

# Stop everything
./dev-start.sh stop

# Backend only (no frontend)
./dev-start.sh backend

# Reset seed data before loading (use when shelter structure changes)
./dev-start.sh --fresh
```

The script starts PostgreSQL via Docker Compose, builds and launches the backend (with Flyway migrations), loads seed data (**3 CoC tenants** — `dev-coc`, `dev-coc-west`, `dev-coc-east` — with **17 demo accounts** total across roles + ~13 shelters distributed across the tenants), and starts the frontend dev server. The Try-It-Live matrix on `demo/index.html` is the canonical account list. Use `--fresh` when shelter structure has changed — it runs `infra/scripts/seed-reset.sql` before loading seed data, clearing old shelters that would otherwise persist via `ON CONFLICT DO NOTHING`.

### Manual start

```bash
# 1. Start PostgreSQL
docker compose up -d postgres

# 2. Load seed data
docker compose exec -T -e PGOPTIONS='-c fabt.seed_force=1' postgres psql -U fabt -d fabt < infra/scripts/seed-data.sql

# 3. Start backend
cd backend && mvn spring-boot:run

# 4. Start frontend (separate terminal)
cd frontend && npm install && npm run dev
```

### Verify the stack

```bash
# Health check
curl http://localhost:8080/actuator/health/liveness

# Swagger UI (no auth required to browse API docs)
open http://localhost:8080/api/v1/docs

# Frontend
open http://localhost:5173
```

---

## UI Sanity Check

After starting the stack, open **http://localhost:5173** in your browser.

### Login

Use one of the seed data accounts:

Each of the 3 CoC tenants (`dev-coc`, `dev-coc-west`, `dev-coc-east`)
has its own role-keyed accounts. Below shows the `dev-coc` baseline;
the west and east tenants follow the same pattern with their own
domain (`@blueridge.fabt.org`, `@pamlico.fabt.org`) and add a
Coordinator role for 6 accounts each. Full 17-account matrix lives
on the [Try-It-Live block](https://ccradle.github.io/findABed/demo/index.html).

| Role | Email | Password | What you'll see |
|------|-------|----------|----------------|
| **CoC Admin** (`PLATFORM_ADMIN` + `COC_ADMIN`) | `admin@dev.fabt.org` | `admin123` | Admin panel (tenant/user management). Post-G-4.4: holds COC_ADMIN for all tenant-scoped admin work. Cross-tenant operations (tenant create/update, observability config, DV address policy) require a separate platform-operator login at `/api/v1/auth/platform/login`. |
| **CoC Admin** (`COC_ADMIN` only) | `cocadmin@dev.fabt.org` | `admin123` | Coordinator dashboard (5 assigned shelters in dev-coc) |
| **Outreach Worker** | `outreach@dev.fabt.org` | `admin123` | Bed search with live availability |
| **DV Coordinator** | `dv-coordinator@dev.fabt.org` | `admin123` | DV referral escalation queue + assigned DV shelters |
| **DV Outreach Worker** | `dv-outreach@dev.fabt.org` | `admin123` | Bed search with DV shelters visible (addresses redacted by default policy) |

**Tenant slug:** `dev-coc`

### What to verify

1. **Login page** loads with email/password form and tenant slug field
2. **Outreach search** — shelters show beds available (green) and full (red), freshness badges (FRESH/AGING/STALE), "Hold This Bed" buttons
3. **Hold a bed** — click "Hold This Bed" on an available bed, see the reservations panel with countdown timer, confirm or cancel the hold
4. **Coordinator dashboard** — expand a shelter, update occupied/on-hold counts, see availability refresh
5. **Active holds indicator** — coordinator sees which beds are held by outreach workers
6. **Language selector** — switch to Español → UI text changes to Spanish
7. **Offline banner** — toggle airplane mode → yellow "You are offline" banner appears

### API verification (via curl)

```bash
# Login as outreach worker
TOKEN=$(curl -s -X POST http://localhost:8080/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"tenantSlug": "dev-coc", "email": "outreach@dev.fabt.org", "password": "admin123"}' \
  | python3 -c "import sys,json; print(json.load(sys.stdin)['accessToken'])")

# List shelters with availability summary (each result wraps shelter + availabilitySummary)
curl -s http://localhost:8080/api/v1/shelters \
  -H "Authorization: Bearer $TOKEN" | python3 -m json.tool

# List shelters with pagination (page 0, 5 per page)
curl -s "http://localhost:8080/api/v1/shelters?page=0&size=5" \
  -H "Authorization: Bearer $TOKEN" | python3 -m json.tool

# Search for beds (ranked results with availability)
curl -s -X POST http://localhost:8080/api/v1/queries/beds \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"populationType": "SINGLE_ADULT", "limit": 5}' | python3 -m json.tool

# Hold a bed (409 for a DV shelter: use a screening request, POST /api/v1/dv-referrals)
curl -s -X POST http://localhost:8080/api/v1/reservations \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"shelterId": "d0000000-0000-0000-0000-000000000001", "populationType": "SINGLE_ADULT"}' \
  | python3 -m json.tool

# List my active holds
curl -s http://localhost:8080/api/v1/reservations \
  -H "Authorization: Bearer $TOKEN" | python3 -m json.tool

# Shelter detail with availability
curl -s http://localhost:8080/api/v1/shelters/d0000000-0000-0000-0000-000000000001 \
  -H "Authorization: Bearer $TOKEN" | python3 -m json.tool

# Health check (no auth needed)
curl -s http://localhost:8080/actuator/health | python3 -m json.tool
```

---

## Running Tests

```bash
cd backend

# Run all backend tests (1269 at v0.53; count grows per release)
mvn test

# Run E2E tests (requires dev-start.sh stack running)
cd ../e2e/playwright && BASE_URL=http://localhost:8081 npx playwright test    # 339 UI tests (run through nginx)
cd ../e2e/karate && mvn test                   # 82 API scenarios across 29 features
cd ../e2e/gatling && mvn gatling:test           # Gatling performance simulations

# Run E2E tests through nginx proxy (catches proxy-specific bugs like SSE buffering)
# Requires: ./dev-start.sh --nginx --observability
cd ../e2e/playwright && npx playwright test --project=nginx

# Run a specific test class
mvn test -Dtest=ReservationIntegrationTest

# Run a specific test method
mvn test -Dtest="AvailabilityIntegrationTest#test_createSnapshot_appendOnly_preservesPreviousSnapshot"

# Run the pgaudit-tagged tests (task 3.24; v0.44+). Requires pre-built
# Debian image. The default `mvn test` excludes these via the top-level
# Surefire excludedGroups; the `pgaudit-tests` profile inverts that.
docker build -t fabt-pgaudit:ci -f deploy/pgaudit.Dockerfile deploy/
cd backend && mvn test -P pgaudit-tests
```

**Docker is required.** Tests use Testcontainers to start a PostgreSQL 16 container automatically.

### JUnit 5 @Tag filtering

The backend uses one JUnit 5 tag today: `pgaudit`. It marks tests that require the Debian + PGDG Postgres image (`deploy/pgaudit.Dockerfile`) and is EXCLUDED by default because the Testcontainers singleton in `BaseIntegrationTest` uses `postgres:16-alpine`. The opt-in profile `pgaudit-tests` inverts the filter. See `backend/pom.xml` (top-level `<excludedGroups>pgaudit</excludedGroups>` + `<profile id="pgaudit-tests">`). Adding new tags should follow the same pattern — default exclusion via `excludedGroups`, opt-in via a dedicated profile that overrides with `combine.self="override"`.

### Testing with nginx proxy

The dev stack normally uses Vite's dev server (port 5173) which has a built-in proxy. Production uses an nginx container. Proxy behavior differs — SSE streaming, header handling, caching, and timeouts can behave differently through nginx. The v0.22.1 SSE buffering bug was invisible in dev because Vite handles streaming correctly.

**When to use `--nginx` mode:**
- Before any release — run Playwright through nginx to catch proxy-specific bugs
- After any change to `infra/docker/nginx.conf.template` or `infra/docker/00-rate-limit.conf.template` — verify behavior through the real proxy
- When debugging SSE, WebSocket, or streaming behavior
- When testing security headers (CSP, HSTS) that are set at the nginx layer

**When NOT to use it:**
- Active frontend development — use default Vite mode for hot module replacement

**Commands:**
```bash
./dev-start.sh --nginx --observability    # Build the frontend IMAGE (npm build runs inside it), start nginx on :8081
./dev-start.sh --nginx --no-build         # Restart nginx from the existing fabt-frontend:dev image
npx playwright test --project=nginx       # Run E2E through nginx proxy
```

**One image, three environments (edge-identity-and-rate-limits).** Dev, rehearsal and prod all run the image built from `infra/docker/Dockerfile.frontend`. Both nginx files are templates (`infra/docker/*.template`) rendered at container start by the official image's `envsubst` entrypoint from `FABT_NGINX_*` variables; nothing is bind-mounted over `/etc/nginx/conf.d` any more. The variables and their image defaults:

| Variable | Image default | Meaning |
|---|---|---|
| `FABT_NGINX_TRUSTED_PROXY_CIDR` | `127.0.0.1` (trust no proxy) | Peers allowed to set the client address via `X-Real-IP`. `dev-start.sh --nginx` reads the live compose subnet; rehearsal pins `172.28.0.0/24`; prod uses its compose subnet. |
| `FABT_BUCKET4J_ENABLED` | `false` | Backend bucket4j volumetric backstop on `/api/v1/auth/(login\|refresh)`: 20 failures/min and 100/h per client address, consumed only on 4xx/5xx responses. Prod `true`; dev `false` (Playwright exceeds the budget). Startup log line `Rate-limit backstop` states the live value. |
| `FABT_AUTH_REFRESH_ENROL_BEFORE` | `1970-01-01T00:00:00Z` | Refresh tokens issued before this instant with no `refresh_token` row are enrolled on first use (one-time migration of sessions issued before rotation shipped); later rowless tokens are rejected. Prod: the v0.60.0 deploy timestamp. |
| `FABT_NGINX_LIMIT_REQ_DRY_RUN` | `on` | `on` = every zone observes only and logs `lr=*_DRY_RUN`; `off` = real 429s. Dev defaults on, rehearsal off. |
| `FABT_NGINX_RATE_*` / `FABT_NGINX_BURST_*` | design D7 numbers | Per zone: `API_USER` (per bearer session), `API_ANON` (per address, unauthenticated), `API_ADDR` (per address, all traffic), `AUTH_IP` (login/refresh/forgot-password), `PUBLIC_API` (version, contact-info), `API_GLOBAL` (whole site). Dev compose raises them so Playwright bursts pass. |

The backend's matching variable is `FABT_TRUSTED_PROXY_CIDR` (Tomcat remote-ip valve `internal-proxies`); `dev-start.sh` exports it alongside the nginx one. Read the rendered files inside the container with `docker exec fabt-frontend-nginx cat /etc/nginx/conf.d/00-rate-limit.conf` and validate with `docker exec fabt-frontend-nginx nginx -t`. Rejections are 429 with a JSON body and `Retry-After`; the access log line carries `lr=<limit_req_status> bearer=<0|1> proto=<forwarded proto>`.

**CORS:** When running through nginx (`:8081`), the backend must allow `http://localhost:8081` as a CORS origin. `dev-start.sh` sets this automatically via `FABT_CORS_ALLOWED_ORIGINS=http://localhost:5173,http://localhost:8081`. If running the backend manually without `dev-start.sh`, export this variable or you'll get 403 errors on browser requests through nginx. This is the same issue that affects the Oracle demo (`feedback_nginx_cors_dev`).

**Playwright BASE_URL:** Always use `BASE_URL=http://localhost:8081` when running Playwright with `--nginx`. Without it, Playwright defaults to Vite's `:5173` and bypasses the nginx proxy entirely, missing proxy-specific bugs. The `feedback_check_ports_before_assuming` memory captures this as a critical lesson.

#### Specs that depend on optional infrastructure (`requireReachable` pattern)

Some specs verify behavior that only exists in the full dev/prod stack:
- `cache-headers.spec.ts` and `sse-cache-regression.spec.ts` assert nginx-set
  response headers and nginx-routed SSE behavior — they need `:8081`.
- `manual-hold.spec.ts` test `(b)` reads the `fabt_http_access_denied_count_total`
  counter from the management actuator — it needs `:9091` (only exposed by
  `dev-start.sh --observability`).

CI's `e2e-tests.yml` job starts only Vite + backend + Postgres (no nginx, no
observability). Rather than failing in CI with `ECONNREFUSED`, these specs
self-skip via the shared helper at
`e2e/playwright/tests/_helpers/probe-target.ts`:

```ts
import { requireReachable } from './_helpers/probe-target';

test.beforeAll(async () => {
  await requireReachable(`${BASE_URL}/`, 'nginx (dev-start.sh --nginx)');
});
```

The probe times out at 2500ms. When unreachable, every test in the suite
reports as `skipped` with a one-line hint pointing at the missing dependency.
Locally with the full stack, the probe succeeds in <50ms and tests run
normally.

**When writing a new spec that depends on optional infrastructure:** call
`requireReachable(URL, 'what to spin up')` in a `beforeAll` (whole suite) or
inline at the top of the individual test (one-off). Don't add a per-spec
`fetch` + `try/catch` — use the helper so the skip-message format stays
uniform across the test base.

**Coverage gap caveat:** specs that skip in CI MUST have an equivalent
unit/integration test that always runs. Example: `manual-hold.spec.ts (b)`
is the E2E mirror of `OfflineHoldEndpointTest.coordinator_not_assigned_to_shelter_403`
(Issue #102 RCA regression guard). When you add a `requireReachable` skip,
note in the spec comment which non-Playwright test enforces the same
invariant — Riley Cho's lens, war room 2026-04-16.

**Future:** Consider adding the nginx Playwright profile to CI as a weekly or pre-release job, which would run the `requireReachable`-gated specs end-to-end on a known schedule.

### SSE Architecture

Real-time notifications use Server-Sent Events (SSE) via Spring Boot `SseEmitter` + `@microsoft/fetch-event-source`.

**Server (`NotificationService`):**
- `SseEmitter(-1L)` — no server-side timeout. Dead connections detected by 20-second heartbeat failures.
- Named heartbeat events (not SSE comments) with `id:` — advances `Last-Event-ID` for accurate reconnect replay.
- Bounded replay buffer (100 events / 5 minutes, tenant-filtered) for `Last-Event-ID` catchup.
- Sends `refresh` event when gap is too large (client does single bulk refetch).
- `@PreDestroy` graceful shutdown closes all emitters.
- Micrometer metrics: `sse.connections.active`, `sse.reconnections.total`, `sse.event.delivery.duration`, `sse.send.failures.total`.

**Client (`useNotifications` hook):**
- `@microsoft/fetch-event-source` with `Authorization` header (not query-param token).
- Exponential backoff with jitter on reconnect (1s → 30s max).
- `openWhenHidden: false` — auto-close when tab backgrounded, reconnect on visible.
- No full-refetch on reconnect — server replays via `Last-Event-ID`. Only `refresh` event triggers bulk refetch.

**Caching:** Workbox `NetworkFirst` for all API routes (5-second timeout, falls back to cache). Changed from `StaleWhileRevalidate` to prevent stale data after writes.

**Monitoring:** Grafana FABT Operations dashboard has SSE health panels. A sawtooth pattern in `sse.connections.active` indicates a timeout/reconnect loop (the v0.22.1 bug pattern).

### Test Breakdown

| Test Class | Tests | What It Covers |
|---|---|---|
| `ApplicationTest` | 1 | Spring context loads successfully |
| `ArchitectureTest` | 21 | ArchUnit module boundary enforcement (12 modules) |
| `TenantIntegrationTest` | 8 | Tenant CRUD, config defaults, config update |
| `AuthIntegrationTest` | 7 | JWT login, refresh, wrong password/email/tenant |
| `ApiKeyAuthTest` | 6 | API key auth, rotation, deactivation, role resolution |
| `DvAccessRlsTest` | 3 | PostgreSQL RLS for DV shelter data protection |
| `RoleBasedAccessTest` | 10 | 5-role access control (post-G-4.4: PLATFORM_OPERATOR via platform_user, COC_ADMIN, COORDINATOR, OUTREACH_WORKER, plus backwards-compat checks for the deprecated PLATFORM_ADMIN role) |
| `OAuth2ProviderTest` | 6 | OAuth2 provider CRUD, public endpoint, tenant leakage prevention |
| `OAuth2FlowIntegrationTest` | 9 | OAuth2 authorization code + PKCE flow, JWKS, account linking |
| `OAuth2AccountLinkTest` | 4 | Account linking, rejection of unknown emails, JWT identity |
| `ShelterIntegrationTest` | 11 | Shelter CRUD, constraints, HSDS export, coordinator assignment, pagination |
| `ImportIntegrationTest` | 7 | HSDS import, 211 CSV import, fuzzy matching, duplicate detection |
| `ObservabilityIntegrationTest` | 6 | Health endpoints, i18n error responses, error structure |
| `ObservabilityMetricsTest` | 10 | Custom Micrometer metrics registration and counting |
| `OperationalMonitorServiceTest` | 9 | Stale shelter, DV canary, temperature/surge gap monitors |
| `MetricsIntegrationTest` | 5 | Prometheus endpoint, metric tags, actuator integration |
| `SubscriptionIntegrationTest` | 5 | Webhook subscription CRUD, error validation |
| `AvailabilityIntegrationTest` | 10 | Availability snapshots, bed search, ranking, data freshness, events |
| `BedAvailabilityHardeningTest` | 28 | QA invariants (9 rules), concurrent holds, coordinator hold protection, single source of truth |
| `ReservationIntegrationTest` | 10 | Reservation lifecycle, concurrency, expiry, creator-only access, events |
| `SurgeIntegrationTest` | 8 | Surge activation/deactivation, 409, 403, auto-expiry, overflow, search flag |
| `DvReferralIntegrationTest` | 12 | Token lifecycle, warm handoff, dvAccess enforcement, purge, RLS defense-in-depth, analytics |
| `DvAddressRedactionTest` | 13 | Policy-based address redaction: ADMIN_AND_ASSIGNED, ADMIN_ONLY, ALL_DV_ACCESS, NONE, safeguards |
| `HmisBridgeIntegrationTest` | 14 | Transformer, DV aggregation, outbox, push, preview, status, security |
| `AnalyticsIntegrationTest` | 13 | Utilization, demand, HIC/PIT export, batch jobs, security |
| `CsvSanitizerTest` | 18 | Parameterized injection prevention, edge cases |
| `SseStabilityTest` | 4 | Timeout behavior, initial event, Last-Event-ID, metrics |
| **Backend Total** | **~597** | *(count grows with each change — run `mvn test` for current)* |
| | | |
| **E2E: Playwright** | **~339** | **UI tests (Chromium, data-testid locators)** |
| `auth.spec.ts` | 4 | Login per role, failed login |
| `outreach-search.spec.ts` | 9 | Results, filters, modal, hold/cancel, language, freshness |
| `coordinator-dashboard.spec.ts` | 5 | Load, expand, update, save, hold indicator |
| `coordinator-beds.spec.ts` | 5 | Occupied/total steppers, on-hold read-only, save+reload |
| `coordinator-availability-math.spec.ts` | 5 | INV-9 math verification: page load, total change, occupied change, save+reload, badge |
| `admin-panel.spec.ts` | 5 | Tabs, create user, shelter list, API key reveal, surge tab |
| `oauth2-login.spec.ts` | 3 | SSO buttons, provider-driven login |
| `oauth2-providers.spec.ts` | 2 | Admin OAuth2 provider management |
| `observability.spec.ts` | 4 | Admin observability tab, config toggles |
| `offline-behavior.spec.ts` | 14 | Offline banner, stale cache, hold/avail queue+replay, expiry, conflict, queue badge, double-event guard, try/catch fallback, multi-action order, FAILED state, toast, hospital SW-blocked |
| `dv-referral.spec.ts` | 7 | DV referral request, screening, accept, reject, warm handoff |
| `hmis-export.spec.ts` | 5 | HMIS Export admin tab, preview, history, push |
| `analytics.spec.ts` | 7 | Analytics dashboard, utilization, demand, batch jobs, HIC/PIT |
| `accessibility.spec.ts` | 8 | axe-core scans on 8 pages (zero violations gate) |
| `screen-reader.spec.ts` | 6 | Virtual screen reader: navigation, ARIA, skip link, lang |
| `capture-screenshots.spec.ts` | 18 | Demo walkthrough screenshot capture |
| `capture-dv-screenshots.spec.ts` | 7 | DV referral flow screenshot capture |
| `capture-hmis-screenshots.spec.ts` | 4 | HMIS bridge screenshot capture |
| `capture-analytics-screenshots.spec.ts` | 6 | Analytics dashboard screenshot capture |
| | | |
| **E2E: Karate** | **~82** | **API contract tests (feature files)** |
| `auth/login.feature` | 5 | JWT login, refresh, invalid, no-auth 401, API key |
| `shelters/shelter-crud.feature` | 6 | Create, update, list, filter, HSDS, outreach 403 |
| `availability/availability.feature` | 6 | PATCH snapshot, bed search, filters, outreach 403, detail |
| `dv-access/dv-access-control.feature` | 5 | DV canary: bed search, list, 404, HSDS 404, COC_ADMIN |
| `reservations/*.feature` | 4 | Lifecycle, cancel, auth, concurrency |
| `surge/surge-lifecycle.feature` | 4 | Activate, deactivate, list, outreach 403 |
| `webhooks/subscription-crud.feature` | 2 | Create + list, delete |
| `dv-referrals/*.feature` | 7 | Token lifecycle, security/RLS, warm handoff, dvAccess enforcement, analytics |
| `dv-address/*.feature` | 6 | Policy-based address redaction, policy change safeguards |
| `hmis/*.feature` | 6 | HMIS push, preview, status, security |
| `analytics/*.feature` | 19 | Utilization, demand, export, batch jobs, security |
| `observability/*.feature` | 6 | Grafana health, Prometheus scrape, metrics polling, trace-e2e |
| | | |
| **Grand Total** | **431** | |

---

## Observability

The platform includes custom Micrometer metrics, OpenTelemetry tracing, operational monitors, and optional Grafana dashboards.

### Metrics

Custom metrics exposed via `/actuator/prometheus`:

| Metric | Type | Description |
|--------|------|-------------|
| `fabt.bed.search.count` | Counter | Bed search queries (tag: populationType) |
| `fabt.bed.search.duration` | Timer | Bed search latency |
| `fabt.availability.update.count` | Counter | Availability snapshots created |
| `fabt.reservation.count` | Counter | Reservation state transitions (tag: status) |
| `fabt.surge.active` | Gauge | 1 if surge active, 0 if not |
| `fabt.shelter.stale.count` | Gauge | Active shelters, across all communities, whose oldest count report is over 8 hours old or was never reported (holds and detail edits do not count as reports) |
| `fabt.dv.canary.pass` | Gauge | 1 if DV canary passes, 0 if fails |
| `fabt.webhook.delivery.count` | Counter | Webhook delivery attempts (tag: status) |

### Rule metrics must exist and be born at zero

Every `fabt_*` name used in a `deploy/prometheus/*.rules.yml` expression has to be a series a **freshly started** backend actually exports. promtool cannot check this — its unit tests feed synthetic series — so CI runs `scripts/ci/check-rule-metrics-exported.sh` in the `dv-canary` job right after seed data loads (#245). It scrapes `/actuator/prometheus`, diffs the sample and `# TYPE` family names against every `expr:` block, and fails on any name that is absent and not listed in `deploy/prometheus/rule-metrics.allowlist` (one name per line with a `# why` that cites the registration site). An allowlisted name that *is* exported also fails: prune it.

Two lessons the guard encodes:

- **Suffix stripping.** The Prometheus client renames counters: `fabt.dv.referrals.created` is exported as `fabt_dv_referrals_total`, not `fabt_dv_referrals_created_total` — the reserved `_created` and `_total` suffixes are stripped from the base name and `_total` is re-appended. #234 shipped a rule against the un-stripped name; the alert could never fire. Micrometer's `PrometheusMeterRegistry` emits **no** `_created` samples in either exposition format, so a rule naming `*_created` is dead by construction.
- **Born at zero.** `increase(X[..]) > 0` / `rate(X[..]) > 0` only works if `X` exists with value `0.0` on a fresh start. A counter built lazily with `Counter.builder(..).register(registry).increment()` inside the code path it measures first appears with value 1, and `increase()` over it is 0 forever (`FabtRefreshTokenReuse` before commit 0b05e77). Register rare-event counters in the constructor and pin the `X 0.0` sample in a test (`AuthThrottleCounterPrometheusNameTest`). The guard fails such rules when the metric is absent; for allowlisted lazy counters it prints a WARNING — every one of those is a known dead alert until the counter moves to a constructor. When the counter cannot be registered at 0 because its labels are dynamic (tenant, action, sqlstate), add the new-series branch instead: `increase(X[w]) > 0 or ((X > 0) unless (X offset w))` fires on the first (born-at-1) sample, and the guard treats a rule carrying it as covered (#270). Prove it with a promtool case whose input is `_x29 1x…` (absent, then 1) — see `deploy/prometheus/tests/phase-b-rls.test.yml`. For "job has not run" alerts, use a last-run epoch gauge seeded with the start time (`LastRunGauge`, #271), not `_created`.

Run it locally against `./dev-start.sh --observability` (management port, no auth) with `bash scripts/ci/check-rule-metrics-exported.sh`, or against a plain dev backend with `METRICS_URL=http://localhost:8080/actuator/prometheus METRICS_LOGIN_EMAIL=admin@dev.fabt.org METRICS_LOGIN_PASSWORD=admin123`. `scripts/ci/check-rule-metrics-exported.test.sh` exercises the parser offline against fixtures.

### Operational Monitors

Three `@Scheduled` monitors run inside the application:

1. **Stale shelter detection** (every 5min) — logs WARNING for shelters with no snapshot in 8+ hours
2. **DV canary check** (every 15min) — logs CRITICAL if a DV shelter leaks into non-DV search results
3. **Temperature/surge gap** (every 1hr) — logs WARNING if temperature <32°F with no active surge

See [docs/runbook.md](runbook.md) for investigation and response procedures.

### Accessibility — WCAG 2.1 AA

FABT is designed to meet WCAG 2.1 Level AA (the standard mandated by the ADA Title II final rule for state and local government web content). A self-assessed **[Accessibility Conformance Report](WCAG-ACR.md)** (VPAT 2.5 WCAG edition) documents conformance for all 50 Level A and AA criteria.

Key accessibility features:
- **axe-core CI gate** — 8-page automated scan blocks builds on any WCAG violation
- **Color independence** — all status indicators include text labels alongside color (WCAG 1.4.1)
- **Keyboard navigation** — admin tab bar follows W3C APG tabs pattern, skip-to-content link on every page
- **Touch targets** — minimum 44x44px on all interactive elements (outdoor one-handed use)
- **Focus management** — route changes announced via aria-live, focus moved to main content
- **i18n** — `lang` attribute switches between `en`/`es` for screen reader voice selection

See **[docs/WCAG-ACR.md](WCAG-ACR.md)** for the full conformance report, remediation plan, and testing methodology.

### DV Privacy — Opaque Referral

FABT implements a **privacy-preserving referral system** for domestic violence shelters, designed to support VAWA (34 U.S.C. 12291(b)(2)), FVPSA, and HUD HMIS requirements. Key design principles:

- **Zero client PII** for DV referrals — DV referral tokens contain only household size, population type, urgency, and the worker's callback number. *(The v0.55+ non-DV navigator-hold path on `reservation` may optionally carry encrypted `held_for_client_name_encrypted` / `held_for_client_dob_encrypted` / `hold_notes_encrypted` columns; these are unrelated to the DV referral path, are erased no later than 25 hours after the hold reaches a terminal status, and the V91 `shelter_dv_implies_dv_type` CHECK constraint enforces the structural separation between DV inventory and the navigator-hold flow.)*
- **Warm handoff** — the shelter address is shared verbally by phone
- **Human-in-the-loop** — DV shelter staff screen every referral for safety before accepting
- **Hard-delete purge** — all referral tokens are permanently deleted within 24 hours of completion
- **Aggregate analytics only** — Micrometer counters track referral volume for HUD reporting; durable analytics require the observability stack (Prometheus)

DV shelter address visibility is controlled by a configurable tenant-level policy (`dv_address_visibility`). Default: admins and assigned coordinators see the address; outreach workers do not. Policy changeable via API only (post-G-4.4: PLATFORM_OPERATOR + MFA + `X-Platform-Justification` header; pre-G-4.4: PLATFORM_ADMIN + confirmation header. Endpoint should still not be exposed outside the firewall regardless).

See **[docs/DV-OPAQUE-REFERRAL.md](DV-OPAQUE-REFERRAL.md)** for the full legal basis, architecture, address visibility policies, VAWA self-assessment checklist, and operational notes. See the **[DV Referral Demo Walkthrough](https://ccradle.github.io/findABed/demo/dvindex.html)** for annotated screenshots of the full flow.

### DV Escalation Policy and Frozen-at-Creation (v0.35.0, coc-admin-escalation)

FABT escalates pending DV referrals through a **per-tenant, versioned, append-only** policy stored in the `escalation_policy` table. Each tenant configures thresholds (e.g. 1h → COORDINATOR, 2h → COC_ADMIN CRITICAL) so operational rhythm matches local reality — faith-run shelters, 24/7 staffed facilities, and hospital-discharge workflows all have different tolerance windows. A hardcoded 1h/2h/3.5h/4h chain trained every non-Wake-County partner to ignore CRITICAL alerts inside 30 days; per-tenant policy fixes that.

**Frozen-at-creation semantics (the load-bearing invariant):** when a referral is created, the `referral_token` row records the **policy version ID** that was active at that instant (`frozen_policy_id`). The escalation batch job uses the **frozen** thresholds for each existing referral, NOT the current tenant policy. Existing referrals therefore keep the rules they were created under even if an admin edits the policy mid-flight. This is a chain-of-custody requirement, not a convenience — auditors need to answer "what rules governed this referral?" with a single row lookup, not by replaying `escalation_policy` history against a wall-clock. You can reproduce the audit query yourself during incident reviews:

```sql
SELECT ep.thresholds
FROM escalation_policy ep
WHERE ep.id = (
  SELECT rt.frozen_policy_id FROM referral_token rt WHERE rt.id = '<referral-id>'
);
```

Exhaustively tested in `ReferralEscalationFrozenPolicyTest`. The richer operator/auditor narrative lives in `docs/FOR-COC-ADMINS.md` (expanded in v0.35.0).

**Admin queue (CoC admin workflow):** CoC admins see all pending DV referrals in their tenant via `GET /api/v1/dv-referrals/escalated` and act on them through four endpoints:

| Action | Endpoint | Concurrency model |
|---|---|---|
| Claim | `POST /{id}/claim` | Single `UPDATE ... RETURNING *` — TOCTOU-safe. Soft-lock for 10 min (configurable). Second admin's claim returns 409 without an `Override-Claim: true` header. |
| Release | `POST /{id}/release` | Symmetric to claim. Manual release or auto-release when the soft-lock expires. |
| Reassign | `POST /{id}/reassign` | Three targets: `COORDINATOR_GROUP` (re-page the shelter's coordinators), `COC_ADMIN_GROUP` (re-page all CoC admins as CRITICAL), `SPECIFIC_USER` (notify one person AND **break the escalation chain** — the tasklet stops auto-escalating because a named human took ownership). Reason text is required and written to the audit trail. |
| Approve/Deny | `PATCH /{id}/accept`, `PATCH /{id}/reject` | Terminal state. Triggers hard-delete purge after the 24-hour window. |

Cross-tenant isolation is enforced at the SQL layer (the repository query predicates on `tenant_id = ?`) because `referral_token` RLS only checks `dv_access`, not tenant. **Heads-up for deployments:** admin accounts that operate the escalation queue MUST have `dv_access=true`. The seed was flipped in v0.35.0 for the dev `cocadmin` user; real-tenant CoC admin accounts are granted via the admin Users tab.

**Per-tenant policy editor:** the admin UI at `/admin#dvEscalations → Escalation Policy` renders the current policy (platform default or tenant override) and PATCHes a new version on save. The backend validates threshold IDs are unique within the policy, durations are monotonic, severities are in the whitelist, and recipients map to valid roles. Validation is enforced in `EscalationPolicyService.validateThresholds(...)` at the service layer, **not** in Bean Validation on the DTO — a direct service caller (a test, a script, a future internal job) therefore cannot bypass the validation by skipping the controller. Two `Caffeine` caches front the storage — `policyById` for frozen-policy lookups from the batch tasklet, and `currentPolicyByTenant` for new-referral creation. Cache invalidation is explicit on PATCH.

**SSE fan-out for coordinated views:** four domain events keep every admin's queue live — `referral.claimed`, `referral.released`, `referral.queue-changed`, `referral.policy-updated`. `NotificationService.notifyAdminQueueEvent` routes them to users with the `COC_ADMIN` role AND `dv_access=true` (post-G-4.4 the cross-tenant `PLATFORM_OPERATOR` role does NOT receive these tenant-scoped events; the V87 backfill ensures historical PLATFORM_ADMIN-bearing users now also have COC_ADMIN so they continue to receive them). On the frontend, `useDvEscalationQueue` listens for these events via window `CustomEvents` dispatched by the existing `useNotifications` SSE connection — one SSE connection per session, not one per feature — and debounces a REST refetch by 250ms so a burst of events collapses into one network round-trip. The hook also runs a 30-second live-countdown interval to keep `remainingMinutes` honest when no SSE events arrive; the interval is gated by `document.visibilityState === 'visible'` and re-fires a catch-up refetch on `visibilitychange`. Without that gating, 18 partner agencies × admins idle in background tabs would burn ~1080 REST calls/hour per admin for nothing — the `visibilitychange` listener is load-bearing, not cleanup-target.

**Key files:**

| File | Purpose |
|---|---|
| `backend/src/main/java/org/fabt/notification/service/EscalationPolicyService.java` | Versioning, validation, two-cache lookup |
| `backend/src/main/java/org/fabt/referral/batch/ReferralEscalationJobConfig.java` | Spring Batch tasklet that creates escalation notifications using frozen thresholds |
| `backend/src/main/java/org/fabt/referral/service/ReferralTokenService.java` | `claimToken` / `releaseToken` / `reassignToken` with atomic `UPDATE ... RETURNING` |
| `backend/src/main/resources/db/migration/V46__create_escalation_policy.sql` | Table shape + platform default seed |
| `frontend/src/pages/admin/tabs/DvEscalationsTab.tsx` | Orchestrator (desktop table + mobile cards + detail modal + policy editor) |
| `openspec/changes/coc-admin-escalation/` | Full spec, design decisions (D1–D20), and 13 requirements / 62 scenarios |

**ArchUnit boundary crossings:** the referral module imports boundary-clean primitives from `UserService` — `existsByIdInCurrentTenant`, `getRolesByUserId`, `findActiveUserIdsByRole`, `findDvCoordinatorIds`, `findDisplayNamesByIds`, `isAdminActor` — and **must never** import `User` directly. ArchUnit enforces this in `ArchitectureTest`. If you need a new cross-module call, add it as a primitive on `UserService`, not as a domain-entity import. The odd-looking method surface is load-bearing, not a candidate for a "cleaner" refactor.

See **[docs/runbook.md](runbook.md)** for operational guidance on policy-update rollout, claim-conflict alerting, and the batch job tuning knobs.

### Tracing

OpenTelemetry tracing is disabled by default (sampling probability 0.0). Enable via tenant config:

```bash
curl -X PUT http://localhost:8080/api/v1/tenants/<id>/observability \
  -H "Content-Type: application/json" \
  -d '{"tracing_enabled": true, "prometheus_enabled": true}'
```

### Optional Grafana + Prometheus Stack

```bash
# Recommended: use dev-start.sh (handles management port + health checks)
./dev-start.sh --observability

# Or manually with docker compose
docker compose --profile observability up -d
```

- **Grafana:** http://localhost:3000 (admin/admin) — FABT Operations dashboard pre-loaded
- **Prometheus:** http://localhost:9090
- **Jaeger:** http://localhost:16686
- **Management port:** http://localhost:9091/actuator/prometheus (unauthenticated, dev only)

### Management Port Security

The `/actuator/prometheus` endpoint on the main port (`:8080`) requires authentication. When `--observability` is used, actuator endpoints are also served on a **separate management port** (`:9091`) without auth, allowing Prometheus to scrape.

**Production:** Bind the management port to `127.0.0.1` and firewall it to the monitoring network only. Do not expose publicly. See [docs/runbook.md](runbook.md) for full production security guidance.

### Prometheus Scrape Target (dev vs prod)

Prod and local dev use different scrape targets because the backend runs in different places:

| Environment | Backend location | Scrape target | Config file |
|---|---|---|---|
| **Prod (Oracle VM)** | Docker container (service name `backend`) | `backend:9091` | `prometheus.yml` |
| **Local dev** | Host process (`mvn spring-boot:run`) | `host.docker.internal:9091` | `prometheus.dev.yml` |

`dev-start.sh --observability` automatically applies `docker-compose.dev-observability.yml`, which mounts `prometheus.dev.yml` in place of the prod config and adds the `host.docker.internal:host-gateway` extra_host entry (required on Linux Docker Engine; harmless on Docker Desktop). No manual override needed — just run `./dev-start.sh --observability` and Prometheus will scrape the host-side backend.

If you see Prometheus reporting the `fabt-backend` target as `DOWN` locally, verify (a) the backend is listening on `:9091` (check `dev-start.sh` output for "Management port: 9091") and (b) the override file is being applied (`docker compose config` should show `prometheus.dev.yml` under the prometheus service's volumes).

---

## Grafana Dashboards

Three pre-built Grafana dashboards are included in `grafana/dashboards/`. They are auto-provisioned when the observability stack is running (`./dev-start.sh --observability`).

| Dashboard | File | What It Shows |
|---|---|---|
| **FABT Operations** | `fabt-operations.json` | Search rate, latency (p50/p95/p99), availability updates, reservation lifecycle, stale shelter count, DV canary status, surge events, temperature/surge gap, webhook delivery, circuit breaker state |
| **DV Referrals** | `fabt-dv-referrals.json` | Referral volume, acceptance/rejection rates, token lifecycle, purge metrics (separate from operations for DV data sensitivity) |
| **HMIS Bridge** | `fabt-hmis-bridge.json` | Push success/failure rates, outbox queue depth, vendor latency by adapter (Clarity/WellSky/ClientTrack), dead letter count, circuit breaker state |
| **CoC Analytics** | `fabt-coc-analytics.json` | Utilization gauge, zero-result search rate, capacity trend, batch job execution (success/failure/duration), daily aggregation lag |
| **Virtual Threads** | `fabt-virtual-thread-performance.json` | Virtual thread pool utilization, connection pool active/idle/pending, BoundedFanOut concurrency, carrier thread pinning |

All dashboards read from the Prometheus data source scraping `:9091/actuator/prometheus`. See [docs/runbook.md](runbook.md) for Prometheus query examples and alerting guidance.

---

## OAuth2 Single Sign-On

> **Routing note.** The browser-facing endpoints `/oauth2/authorization/{id}` and `/oauth2/callback/{id}` live at the site root (Spring convention), so the container nginx proxies `/oauth2/` to the backend alongside `/api/`. The `redirect_uri` is expanded from the public origin of the request at authorize time and sent identically at token exchange (fixed in v0.61.0, #233).
The platform supports OAuth2 login via Google, Microsoft, and Keycloak (or any OIDC-compliant IdP). Providers are configured per-tenant and loaded dynamically from the database. Password login and SSO login are architecturally independent — an IdP outage does not affect password-authenticated users. See [docs/runbook.md](runbook.md) for degradation behavior.

### Setup

1. **Register a client** with your IdP (Google Cloud Console, Microsoft Entra Admin Center, or Keycloak)
2. **Add the provider** via Admin Panel or API: `POST /api/v1/tenants/{id}/oauth2-providers`
3. **SSO buttons** appear automatically on the login page for that tenant
4. **Users must be pre-provisioned** — OAuth2 links to existing accounts by email (closed registration)

### Local Development with Keycloak

```bash
./dev-start.sh --oauth2              # Start with Keycloak at :8180
./dev-start.sh --oauth2 --observability  # Keycloak + monitoring stack
```

Keycloak admin: http://localhost:8180 (admin/admin). Realm `fabt-dev` is auto-imported with test users.

### Closed Registration Model

For security, the system does **not** auto-provision users on OAuth2 login. A CoC admin must first create the user account (with email), then the user can "Login with Google/Microsoft" and the system links their identity automatically. Unknown emails are rejected with a clear message.

---

## REST API Reference

All endpoints are under `/api/v1`. Authentication is via JWT Bearer token (from `/auth/login`) or API key (via `X-API-Key` header) unless noted otherwise.

### Authentication

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/auth/login` | None | Authenticate with email/password/tenantSlug, returns JWT. Every refusal (unknown tenant, unknown email, wrong password, cooldown, disabled) is the same `401 {"message":"Invalid credentials"}` after one password-hash comparison; a deactivated account keeps its own message. From the 5th consecutive failure the account enters a cooldown of `min(5s · 2^(n−5), 15 min)`; at 100 the password path is disabled for 24 h. Any success or password reset clears the streak. |
| `POST` | `/api/v1/auth/refresh` | None | **Rotates**: the presented refresh token is consumed and a successor (new `jti`, same `fam`) is returned. Replaying a consumed token within 10 s returns the same successor; later than that revokes the whole family (`REFRESH_TOKEN_REUSE_DETECTED`). Clients must store the returned token every time. |
| `POST` | `/api/v1/auth/logout` | None | Revokes the refresh-token family of the presented token. Always `204`, even for unknown or malformed tokens. The SPA calls it with `keepalive` on sign-out. |
| `PUT` | `/api/v1/auth/password` | Bearer | Change own password (current + new, min 12 chars). Invalidates all tokens. 409 for SSO-only users |
| `POST` | `/api/v1/users/{id}/reset-password` | Admin | Admin resets user password. Same-tenant only. Invalidates user's tokens |
| `POST` | `/api/v1/auth/forgot-password` | None | Request email password reset. Body: `{email, tenantSlug}`. Always 200 (no enumeration). DV users silently blocked. Rate limited: 3/hour |
| `POST` | `/api/v1/auth/reset-password` | None | Reset password via email token. Body: `{token, newPassword}` (min 12 chars). Token is SHA-256 hashed (not BCrypt), 30-min expiry, single-use. Increments tokenVersion. |
| `GET` | `/api/v1/auth/capabilities` | None | Returns `{emailResetAvailable, totpAvailable, accessCodeAvailable}`. Frontend gates "Forgot Password?" on emailResetAvailable |

### Tenants

Cross-tenant operations require **PLATFORM_OPERATOR** (post-G-4.4
v0.53) — a separate identity backed by the `platform_user` table
with mandatory MFA via TOTP. Tenant-scoped reads/writes use
**COC_ADMIN**. The legacy `PLATFORM_ADMIN` role is deprecated; the
V87 backfill grants COC_ADMIN to existing PLATFORM_ADMIN-bearing
users so existing tenant-admin work continues to function. See
"Platform Operator Surface" below for the new auth flow.

All cross-tenant endpoints below carry `@PlatformAdminOnly` and
require an `X-Platform-Justification` header (≥10 ASCII chars). Each
call writes a `platform_admin_access_log` row + an `audit_event` row
chained together (G-4.3 D5).

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/tenants` | PLATFORM_OPERATOR + MFA + justification | Create a new tenant (CoC) |
| `GET` | `/api/v1/tenants` | PLATFORM_OPERATOR + MFA | List all tenants (read; no justification required — see F20) |
| `GET` | `/api/v1/tenants/{id}` | PLATFORM_OPERATOR + MFA | Get tenant by ID (read) |
| `PUT` | `/api/v1/tenants/{id}` | PLATFORM_OPERATOR + MFA + justification | Update tenant name |
| `GET` | `/api/v1/tenants/{id}/config` | COC_ADMIN+ | Get tenant configuration |
| `PUT` | `/api/v1/tenants/{id}/config` | COC_ADMIN+ | Replace the general tenant configuration. Keys with their own endpoint (`dv_address_visibility`, `dv_policy_enabled`, `contact.email`, `hold_duration_minutes`, `observability.temperature_threshold_f`) keep their stored value; a request that changes one gets 400 `tenant.config.keyHasDedicatedEndpoint`. Writes an audit row with key names only |
| `GET` | `/api/v1/tenants/{id}/observability` | PLATFORM_OPERATOR + MFA | Get observability settings (prometheus, tracing, thresholds) |
| `PUT` | `/api/v1/tenants/{id}/observability` | PLATFORM_OPERATOR + MFA + justification | Update observability settings at runtime |
| `PATCH` | `/api/v1/tenants/{id}/dv-address-policy` | PLATFORM_OPERATOR + MFA + justification | Change tenant DV address visibility policy (high-sensitivity tenant config) |

### Platform Operator Surface (G-4.4 / v0.53)

The platform-operator identity is **separate from tenant users** — a
different table (`platform_user`), a different JWT issuer
(`iss=fabt-platform`), mandatory TOTP MFA on every login, and a
per-action audit table (`platform_admin_access_log`) that chains to
`audit_events`. Operators activate ONE bootstrap row at id
`00000000-0000-0000-0000-000000000fab` via the documented procedure
in `oracle-update-notes-v0.53.0.md §5.10` (LOCKED row → fabt-cli
`HashPasswordCli` → SQL UPDATE).

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/auth/platform/login` | None | Step 1: email + password. Returns `{mfaToken, expiresIn}` if password valid + MFA enrolled, OR `{mfaSetupToken}` for first-time enrollment. Per-IP rate-limited (5/15min — tighter than tenant /login per design Decision 5). Per-account 5-fail / 15-min auto-lockout via V88 schema. |
| `POST` | `/api/v1/auth/platform/setup-mfa` | mfaSetupToken | Returns TOTP secret + QR URI + 10 single-use backup codes. Atomic SECURITY DEFINER write — secret + codes commit together or not at all. |
| `POST` | `/api/v1/auth/platform/confirm-mfa` | mfaSetupToken | Verifies first TOTP code, flips `mfa_enabled=true`. |
| `POST` | `/api/v1/auth/platform/verify-mfa` | mfaToken | Step 2: TOTP-or-backup-code. On success returns the platform JWT (`iss=fabt-platform`, `MFA_VERIFIED` authority). 90-second TOTP replay protection via V88 `last_totp_code` column. |

The platform JWT carries `MFA_VERIFIED` as a Spring Security
authority (in addition to `ROLE_PLATFORM_OPERATOR`). The
`@PlatformAdminOnly` AOP aspect rejects any request reaching it
without `MFA_VERIFIED`, even if the JWT somehow has the role —
defense in depth against token-shape regressions.

**Defense-in-depth gates** on every `@PlatformAdminOnly` method
(rejection emits a metric + WARN log + MDC `platform_action=true`):

1. `JustificationValidationFilter` — pre-controller filter that
   rejects 400 if `X-Platform-Justification` header is missing or
   <10 ASCII chars.
2. Aspect-side header check (warroom B1 mitigation) — increments
   `fabt.platform.action.without_justification` counter and throws
   AccessDeniedException if the filter chain is somehow bypassed.
   Drives `FabtPlatformActionWithoutJustification` CRITICAL alert.
3. Aspect-side `MFA_VERIFIED` authority check — throws
   AccessDeniedException if the binding regressed.
4. `@PreAuthorize("hasRole('PLATFORM_OPERATOR')")` — Spring Security
   role check.

Each successful invocation commits **two rows BEFORE** the controller
method runs (Decision 11): one row in `platform_admin_access_log`
(operator id, action, justification text, request fingerprint) and
one row in `audit_events` chained via `audit_event_id` so
forensics can correlate. After-state is currently always NULL
(F13 — V89 append-only trigger blocks the after-write update; deferred
follow-up).

### OAuth2 Flow

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/oauth2/authorization/{slug}-{provider}` | None | Initiate OAuth2 redirect to IdP (PKCE S256) |
| `GET` | `/oauth2/callback/{slug}-{provider}` | None | OAuth2 callback — exchanges code for tokens, links user, redirects to frontend |

### Monitoring

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/monitoring/temperature` | Any authenticated | Cached NOAA temperature, station ID, threshold, surge gap status |

### OAuth2 Providers

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/tenants/{id}/oauth2-providers` | COC_ADMIN+ | Add OAuth2 provider (Google, Microsoft, etc.) |
| `GET` | `/api/v1/tenants/{id}/oauth2-providers` | COC_ADMIN+ | List all providers for tenant |
| `PUT` | `/api/v1/tenants/{id}/oauth2-providers/{pid}` | COC_ADMIN+ | Update provider config |
| `DELETE` | `/api/v1/tenants/{id}/oauth2-providers/{pid}` | COC_ADMIN+ | Remove provider |
| `GET` | `/api/v1/tenants/{slug}/oauth2-providers/public` | None | List enabled providers (login page) |

### Users

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/users` | COC_ADMIN+ | Create user (dvAccess defaults false) |
| `GET` | `/api/v1/users` | COC_ADMIN+ | List users in tenant (includes status field) |
| `GET` | `/api/v1/users/{id}` | COC_ADMIN+ | Get user by ID |
| `PUT` | `/api/v1/users/{id}` | COC_ADMIN+ | Update user (displayName, email, roles, dvAccess). Role/dvAccess changes increment tokenVersion, invalidating existing JWTs |
| `PATCH` | `/api/v1/users/{id}/status` | COC_ADMIN+ | Deactivate or reactivate user. Body: `{"status": "DEACTIVATED"}` or `{"status": "ACTIVE"}`. Disconnects SSE on deactivation |
| `GET` | `/api/v1/users/{id}/shelters` | COC_ADMIN+ | List shelters assigned to a user. Returns `[{id, name}]`. Tenant-scoped. DV shelters visible only if caller has dvAccess |
| `GET` | `/api/v1/shelters/{id}/coordinators` | COC_ADMIN+ | List coordinator user IDs assigned to a shelter. Returns `[uuid]` |

### Audit Events

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/audit-events?targetUserId={id}` | COC_ADMIN+ | Query audit events for a user (role changes, deactivation, password resets) in reverse chronological order |

### API Keys

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/api-keys` | COC_ADMIN+ | Create API key (256-bit, plaintext returned once) |
| `GET` | `/api/v1/api-keys` | COC_ADMIN+ | List keys (suffix, status, lastUsedAt, grace period) |
| `DELETE` | `/api/v1/api-keys/{id}` | COC_ADMIN+ | Revoke key (immediate, clears grace period) |
| `POST` | `/api/v1/api-keys/{id}/rotate` | COC_ADMIN+ | Rotate key (24h grace period for old key) |

**API key rate limiting:** Per-IP rate limiting on all API key-authenticated requests via Bucket4j + Caffeine cache (10K max IPs, 10m TTL). Configurable via `fabt.api-key.rate-limit` property (default: 1000 req/min). Returns `429 Too Many Requests` with `Retry-After`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` headers. Client IP resolved from `X-Real-IP` header (set by nginx), falls back to `getRemoteAddr()`. Nginx also applies `limit_req_zone` at 1r/s with burst=20 on `/api/`.

### Shelters

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/shelters` | COC_ADMIN+ | Create shelter with constraints + capacities |
| `GET` | `/api/v1/shelters` | Any authenticated | List shelters with availability summary (optional pagination: `?page=0&size=20`) |
| `GET` | `/api/v1/shelters/{id}` | Any authenticated | Shelter detail with constraints, capacities, and live availability |
| `GET` | `/api/v1/shelters/{id}?format=hsds` | Any authenticated | HSDS 3.0 export with fabt: extensions |
| `PUT` | `/api/v1/shelters/{id}` | COORDINATOR+ | Update shelter (coordinators must be assigned) |
| `PATCH` | `/api/v1/shelters/{id}/availability` | COORDINATOR+ | Submit availability snapshot (append-only, cache invalidation, event publish) |
| `POST` | `/api/v1/shelters/{id}/coordinators` | COC_ADMIN+ | Assign coordinator to shelter |
| `DELETE` | `/api/v1/shelters/{id}/coordinators/{uid}` | COC_ADMIN+ | Unassign coordinator |

### Bed Search

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/queries/beds` | Any authenticated | Search beds with filters (populationType, constraints, location, limit). Ranked results with availability, data freshness, and held bed counts. With `location` (latitude and longitude, optional `radiusMiles` up to 500) each located shelter carries `distanceMiles` and the located shelters are put nearest first among those with an open bed; a shelter without a distance keeps its place; a DV shelter never has a distance, is never included or left out by the radius, and its place does not depend on where it is; the location is not logged or stored. Each result's `constraints` is absent when the shelter has no stored rules (do not read that as "no ID needed"); when present it carries `curfewTime` (HH:mm), `maxStayDays`, `intakeHours` and `documentationRequired` if stored. Those four are never sent for a DV shelter, with nothing to mark the omission |

### Surge Events

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/surge-events` | COC_ADMIN+ | Activate a White Flag / emergency surge event |
| `GET` | `/api/v1/surge-events` | Any authenticated | List surge events (active + historical) |
| `GET` | `/api/v1/surge-events/{id}` | Any authenticated | Surge event detail |
| `PATCH` | `/api/v1/surge-events/{id}/deactivate` | COC_ADMIN+ | End an active surge |

### Reservations

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/reservations` | OUTREACH_WORKER+ | Create soft-hold reservation (configurable hold duration, default 90 min) |
| `GET` | `/api/v1/reservations` | OUTREACH_WORKER+ | List active (HELD) reservations for current user |
| `PATCH` | `/api/v1/reservations/{id}/confirm` | OUTREACH_WORKER+ | Confirm arrival — converts hold to occupancy |
| `PATCH` | `/api/v1/reservations/{id}/cancel` | OUTREACH_WORKER+ | Cancel hold — releases bed |

### Data Import

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/import/hsds` | COC_ADMIN+ | Import HSDS 3.0 JSON (multipart file) |
| `POST` | `/api/v1/import/211` | COC_ADMIN+ | Import 211 CSV with fuzzy column matching |
| `GET` | `/api/v1/import/211/preview` | COC_ADMIN+ | Preview column mapping for 211 CSV |
| `GET` | `/api/v1/import/history` | COC_ADMIN+ | Import audit log |

### Webhook Subscriptions

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/subscriptions` | COC_ADMIN | Subscribe to events (HMAC-SHA256 webhook delivery) |
| `GET` | `/api/v1/subscriptions` | COC_ADMIN | List subscriptions (status, consecutiveFailures, lastError) |
| `DELETE` | `/api/v1/subscriptions/{id}` | COC_ADMIN | Cancel subscription (sets CANCELLED, not deleted) |
| `PATCH` | `/api/v1/subscriptions/{id}/status` | COC_ADMIN+ | Pause/resume (ACTIVE↔PAUSED only, resets failures on re-enable) |
| `POST` | `/api/v1/subscriptions/{id}/test` | COC_ADMIN+ | Send test event, returns delivery result (status, time, body) |
| `GET` | `/api/v1/subscriptions/{id}/deliveries` | COC_ADMIN+ | Last 20 delivery attempts (redacted, 1KB truncated) |

**Webhook delivery timeouts (configurable since v0.32.2):**

| Property | Env var | Default | Purpose |
|---|---|---|---|
| `fabt.webhook.connect-timeout-seconds` | `FABT_WEBHOOK_CONNECT_TIMEOUT_SECONDS` | `10` | TCP connect timeout to subscriber endpoint |
| `fabt.webhook.read-timeout-seconds` | `FABT_WEBHOOK_READ_TIMEOUT_SECONDS` | `30` | Read timeout for the response — protects virtual threads from hanging endpoints |

The read timeout is enforced via `JdkClientHttpRequestFactory.setReadTimeout()` on the shared `RestClient`. JDK `HttpClient` has no per-client read timeout, so without this fix a slow subscriber would block a virtual thread until the JVM died (Marcus Webb finding, fixed 2026-04-09 in PR #96 and tested by `WebhookTestEventDeliveryTest` + `WebhookTimeoutTest`). Both timeouts can be raised per deployment for partners with legitimately slow endpoints, but prefer fixing the partner's endpoint when possible.

**Webhook resilience (since v0.30.0):** 3-attempt retry with exponential backoff (1s × 3) via resilience4j; 50% failure threshold over a sliding window of 20 calls trips the circuit breaker (open for 30s). Auto-disable triggers after 5 consecutive failures (`subscription.status = DEACTIVATED`). Re-enable via `PATCH /api/v1/subscriptions/{id}/status` resets the failure counter.

### Notifications

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/notifications` | Any authenticated | List notifications for authenticated user. Supports `?unread=true` filter. Ordered by `created_at DESC` |
| `GET` | `/api/v1/notifications/count` | Any authenticated | Counts over all of the user's unread notifications, not a page: `{"unread": N, "critical": N, "criticalEscalations": N, "oldestEscalationReferralId": "…"}` (the last is left out when there is none). `unread` is the bell badge; the rest drive the critical banner and its escalation link |
| `GET` | `/api/v1/notifications/stream` | Any authenticated | Server-Sent Events stream. Bearer token in the Authorization header (fetchEventSource); the `?token=` query form was removed in edge-identity-and-rate-limits (EventSource API does not support Authorization header). Events: `dv-referral.responded`, `dv-referral.requested`, `availability.updated`, `surge.activated`. 5-minute timeout, client auto-reconnects |
| `PATCH` | `/api/v1/notifications/{id}/read` | Any authenticated | Mark notification as read (204, idempotent) |
| `PATCH` | `/api/v1/notifications/{id}/acted` | Any authenticated | Mark notification as acted (204). Required for CRITICAL severity notifications |
| `POST` | `/api/v1/notifications/mark` | Any authenticated | Marks the caller's own notifications about one referral, hold or shelter: body `{"field": "referralId"\|"reservationId"\|"shelterId", "value": "<id>", "outcome": "acted"\|"stale"}`; returns `{"ids": [...]}`. Covers all of the caller's notifications, not a page |
| `POST` | `/api/v1/notifications/read-all` | Any authenticated | Mark all notifications as read (204). Excludes CRITICAL severity — those require explicit acknowledgement |

**Severity tiers:** `INFO` (auto-dismissed), `ACTION_REQUIRED` (persists until read), `CRITICAL` (persists until explicitly acted — e.g., surge acknowledgement). Notifications are DB-backed and survive logout/restart. RLS ensures users can only read/update their own notifications.

**Security note:** The `SseTokenFilter` extracts the JWT from the `?token=` query parameter and sets the SecurityContext. This filter only applies to the `/api/v1/notifications/stream` path. Token-in-URL is the standard approach for SSE (used by GitHub, Slack). Mitigated by short-lived access tokens and read-only endpoint.

### DV Referral Counts

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/dv-referrals/pending/count` | COORDINATOR+ (dvAccess) | Returns pending DV referral count for coordinator's assigned shelters. Used by the coordinator dashboard badge |

---

## Domain Glossary

**CoC (Continuum of Care)** — HUD-defined regional body coordinating homeless services. Each CoC has a unique ID (e.g., NC-507 for Wake County). Maps to a tenant in the platform.

**Tenant** — A CoC or administrative boundary served by a single platform deployment. Multi-tenant design allows one deployment to serve multiple CoCs.

**DV Shelter (Domestic Violence)** — Shelter serving DV survivors. Location and existence protected by PostgreSQL Row Level Security. Never exposed through public queries.

**HSDS (Human Services Data Specification)** — Open Referral standard (v3.0) for describing social services. FABT extends HSDS with bed availability objects.

**Surge Event / White Flag** — Emergency activation when weather or crisis requires expanded shelter capacity. CoC-admin triggered, broadcast to all outreach workers.

**PIT Count (Point-in-Time)** — Annual HUD-mandated count of sheltered and unsheltered individuals experiencing homelessness.

**Bed Availability** — Real-time count of open beds by population type at a shelter. Append-only snapshots, never updated in place. `beds_available` is derived: `beds_total - beds_occupied - beds_on_hold`.

**Reservation (Soft-Hold)** — Temporary claim on a bed during transport. Lifecycle: HELD → CONFIRMED (client arrived) | CANCELLED (released) | EXPIRED (timed out). Default hold duration: 90 minutes, configurable per tenant via Admin UI.

**Population Type** — Category of individuals a shelter serves: `SINGLE_ADULT`, `FAMILY_WITH_CHILDREN`, `WOMEN_ONLY`, `VETERAN`, `YOUTH_18_24`, `YOUTH_UNDER_18`, `DV_SURVIVOR`.

**Outreach Worker** — Frontline staff who connects individuals experiencing homelessness to services. Primary user of the bed search and reservation interfaces.

**Coordinator** — Shelter staff responsible for updating bed counts and managing shelter profile.

**Opaque Referral** — Privacy-preserving DV shelter referral that does not reveal the shelter's location or existence to unauthorized users. Uses time-limited tokens with zero client PII.

**Warm Handoff** — Standard DV referral practice where the referring worker calls the shelter directly (phone number provided after acceptance) to arrange arrival and discuss sensitive details verbally. Required by VAWA/FVPSA.

**VAWA (Violence Against Women Act)** — Federal law (34 U.S.C. 12291(b)(2)) prohibiting disclosure of DV survivor PII. FABT is designed to support VAWA requirements through zero-PII referral tokens and address redaction.

**FVPSA (Family Violence Prevention and Services Act)** — Federal law (45 CFR Part 1370) requiring DV shelter address confidentiality. FABT enforces configurable address visibility policies per tenant.

**DV Address Policy** — Tenant-level configuration controlling who sees DV shelter addresses: `ADMIN_AND_ASSIGNED` (default), `ADMIN_ONLY`, `ALL_DV_ACCESS`, `NONE`.

**Row Level Security (RLS)** — PostgreSQL security feature that filters query results based on user context. FABT uses RLS to prevent any unauthorized access to DV shelter data, regardless of application code.

**Data Freshness** — Indicator of availability data age: `FRESH` (<2 hours), `AGING` (2–8 hours), `STALE` (>8 hours), `UNKNOWN` (no timestamp). Displayed in UI and monitored by operational alerts.

**HIC (Housing Inventory Count)** — Annual HUD report of all beds and units dedicated to homeless populations in a CoC. FABT generates HIC CSV exports from bed availability snapshots.

**HMIS Bridge** — System module that pushes bed inventory (HMIS Element 2.07) to external HMIS vendors (Clarity, ClientTrack; WellSky delivery is not implemented) via async outbox pattern with hourly scheduling.

**Small-Cell Suppression** — Privacy technique applied to DV analytics: suppress aggregations with fewer than 3 distinct shelters or fewer than 5 beds to prevent identification of individual DV shelters.

**WCAG 2.1 Level AA** — Web Content Accessibility Guidelines version 2.1 at Level AA conformance — the standard mandated by ADA Title II for state and local government web content (effective April 2026).

**ACR (Accessibility Conformance Report)** — Self-assessed document (VPAT 2.5 WCAG edition) detailing how FABT meets each of the 50 WCAG 2.1 Level A and AA success criteria. See [docs/WCAG-ACR.md](WCAG-ACR.md).

**SPM (System Performance Measures)** — Seven HUD-mandated metrics for CoC performance evaluation. FABT provides complementary utilization and demand data but does not replicate client-level SPMs (which require HMIS enrollment data).

**MCP (Model Context Protocol)** — Open standard by Anthropic for AI agent integration. Platform is MCP-ready for Phase 2 natural language interface.

---

## Project Structure

```
finding-a-bed-tonight/
├── README.md
├── CONTRIBUTING.md
├── LICENSE                                            # Apache 2.0
├── dev-start.sh                                       # One-command dev stack (--observability for monitoring stack)
├── docker-compose.yml                                 # PostgreSQL, Redis, Kafka + observability profile
├── docker-compose.dev-nginx.yml                       # Dev-only: frontend via nginx proxy on :8081
├── docker-compose.dev-observability.yml               # Dev-only: swaps prometheus.yml → prometheus.dev.yml (host-side backend)
├── prometheus.yml                                     # Prod Prometheus config (target: backend:9091, container service name)
├── prometheus.dev.yml                                 # Dev Prometheus config (target: host.docker.internal:9091, host process)
├── otel-collector-config.yaml                         # OTel Collector pipeline: OTLP → Jaeger
│
├── backend/                                           # Spring Boot 4.0 modular monolith
│   ├── pom.xml                                        # Maven build + OWASP dependency-check plugin
│   ├── owasp-suppressions.xml                         # CVE suppression file with review dates
│   └── src/
│       ├── main/java/org/fabt/
│       │   ├── Application.java                       # Entry point (@EnableScheduling)
│       │   ├── tenant/                                # Tenant module — CRUD, config, multi-tenancy
│       │   │   ├── api/TenantController.java
│       │   │   ├── domain/Tenant.java
│       │   │   ├── repository/TenantRepository.java
│       │   │   └── service/TenantService.java
│       │   ├── auth/                                  # Auth module — JWT, API keys, OAuth2, users
│       │   │   ├── api/AuthController.java            # Login, refresh
│       │   │   ├── api/UserController.java            # User CRUD
│       │   │   ├── api/ApiKeyController.java          # API key CRUD + rotate
│       │   │   ├── domain/User.java
│       │   │   ├── domain/ApiKey.java
│       │   │   ├── api/OAuth2RedirectController.java    # OAuth2 authorize + callback (PKCE S256)
│       │   │   ├── api/OAuth2TestConnectionController.java  # OIDC discovery validation
│       │   │   ├── service/JwtService.java
│       │   │   ├── service/ApiKeyService.java         # SHA-256 hash, validate, rotate
│       │   │   ├── service/DynamicClientRegistrationSource.java  # Per-tenant OAuth2 provider loading
│       │   │   ├── service/OAuth2AccountLinkService.java  # Link-or-reject (closed registration)
│       │   │   └── service/PasswordService.java
│       │   ├── shelter/                               # Shelter module — CRUD, constraints, HSDS
│       │   │   ├── api/ShelterController.java         # CRUD + availability enrichment + pagination
│       │   │   ├── api/ShelterDetailResponse.java     # Shelter + constraints + capacities + availability
│       │   │   ├── api/ShelterListResponse.java       # Shelter + availabilitySummary
│       │   │   ├── domain/Shelter.java
│       │   │   ├── domain/ShelterConstraints.java     # Persistable<UUID> for FK-as-PK
│       │   │   ├── domain/PopulationType.java         # 7 population type enum values
│       │   │   ├── repository/ShelterRepository.java
│       │   │   ├── repository/CoordinatorAssignmentRepository.java
│       │   │   └── service/ShelterService.java        # Capacity writes routed to AvailabilityService (D10)
│       │   ├── availability/                          # Availability module — snapshots, bed search
│       │   │   ├── api/AvailabilityController.java    # PATCH /shelters/{id}/availability
│       │   │   ├── api/BedSearchController.java       # POST /queries/beds
│       │   │   ├── domain/BedAvailability.java        # Append-only snapshot entity
│       │   │   ├── domain/BedSearchRequest.java       # Filter body (populationType, constraints, location)
│       │   │   ├── domain/BedSearchResult.java        # Ranked result with availability + freshness
│       │   │   ├── repository/BedAvailabilityRepository.java  # Lateral join skip-scan, ON CONFLICT DO NOTHING
│       │   │   ├── service/AvailabilityService.java   # createSnapshot, invariant validation, cache evict, event publish
│       │   │   ├── service/AvailabilityInvariantViolation.java  # 422 for invariant violations (INV-1 through INV-5)
│       │   │   └── service/BedSearchService.java      # Cache-aside, ranking, constraint filtering
│       │   ├── reservation/                           # Reservation module — soft-hold lifecycle
│       │   ├── referral/                              # DV opaque referral module — zero-PII tokens
│       │   │   ├── api/ReferralTokenController.java   # Create, accept, reject, list (designed to support VAWA requirements)
│       │   │   ├── domain/ReferralToken.java          # PENDING → ACCEPTED/REJECTED/EXPIRED → purged
│       │   │   ├── repository/ReferralTokenRepository.java
│       │   │   ├── service/ReferralTokenService.java  # Lifecycle, dvAccess defense-in-depth (D14)
│       │   │   └── service/ReferralTokenPurgeService.java  # @Scheduled hard-delete within 24h
│       │   ├── hmis/                                   # HMIS bridge module — async push to HMIS vendors
│       │   │   ├── api/HmisExportController.java      # Admin endpoints: status, preview, history, push, vendors
│       │   │   ├── adapter/HmisVendorAdapter.java     # Strategy interface per vendor
│       │   │   ├── adapter/ClarityAdapter.java        # Bitfocus REST API push
│       │   │   ├── adapter/WellSkyAdapter.java        # Not implemented: fails, never reports success
│       │   │   ├── service/HmisPushService.java       # Outbox orchestrator with retry + audit
│       │   │   ├── service/HmisTransformer.java       # bed_availability → HMIS Element 2.07 (DV aggregation)
│       │   │   └── schedule/HmisPushScheduler.java    # @Scheduled hourly push
│       │   ├── surge/                                 # Surge module — White Flag activation, overflow
│       │   │   ├── api/ReservationController.java     # Create, confirm, cancel, list
│       │   │   ├── api/ReservationResponse.java       # Includes remainingSeconds for countdown
│       │   │   ├── domain/Reservation.java            # HELD → CONFIRMED/CANCELLED/EXPIRED
│       │   │   ├── domain/ReservationStatus.java
│       │   │   ├── repository/ReservationRepository.java  # Optimistic locking (WHERE status='HELD')
│       │   │   ├── service/ReservationService.java    # Lifecycle + availability snapshot integration
│       │   │   ├── service/ReservationExpiryService.java  # @Scheduled 30s polling (Lite tier)
│       │   │   └── service/RedisReservationExpiryService.java  # @Profile("standard","full") placeholder
│       │   ├── dataimport/                            # Import module — HSDS, 211 CSV
│       │   │   ├── api/ImportController.java
│       │   │   └── service/HsdsImportAdapter.java
│       │   ├── subscription/                          # Webhook subscription module
│       │   │   ├── api/SubscriptionController.java
│       │   │   └── service/SubscriptionService.java   # HMAC-SHA256 delivery, retry
│       │   ├── observability/                         # Metrics, monitors, tracing, health, i18n
│       │   │   ├── api/MonitoringController.java      # GET /monitoring/temperature (cached NOAA status)
│       │   │   ├── ObservabilityMetrics.java           # Micrometer gauges + counter/timer factories
│       │   │   ├── ObservabilityConfigService.java     # Runtime config from tenant JSONB (cached)
│       │   │   ├── OperationalMonitorService.java      # 3 @Scheduled monitors (stale, DV canary, temp)
│       │   │   ├── NoaaClient.java                    # NOAA Weather API + Resilience4J circuit breaker
│       │   │   ├── ManagementSecurityConfig.java       # permitAll on management port (dev only)
│       │   │   ├── TracingSamplerConfig.java           # Runtime tracing toggle
│       │   │   ├── DataAgeResponseAdvice.java         # Enriches responses with data_age_seconds
│       │   │   ├── DataFreshness.java                 # FRESH/AGING/STALE/UNKNOWN enum
│       │   │   └── TenantMdcFilter.java               # Tenant context in structured logs
│       │   └── shared/                                # Shared kernel — cross-cutting infrastructure
│       │       ├── cache/CacheService.java            # Interface: get, put, evict
│       │       ├── cache/CacheNames.java              # SHELTER_PROFILE, SHELTER_AVAILABILITY, etc.
│       │       ├── cache/CaffeineCacheService.java    # @Profile("lite") — L1 only
│       │       ├── cache/TieredCacheService.java      # @Profile("standard","full") — L1+L2
│       │       ├── event/EventBus.java                # Interface: publish(DomainEvent)
│       │       ├── event/DomainEvent.java             # Self-describing event record (REQ-MCP-5)
│       │       ├── event/SpringEventBus.java          # @Profile("lite","standard")
│       │       ├── event/KafkaEventBus.java           # @Profile("full")
│       │       ├── security/SecurityConfig.java       # URL-level + method-level security
│       │       ├── security/RlsDataSourceConfig.java  # SET ROLE fabt_app + dvAccess on every connection (D14)
│       │       ├── security/JwtDecoderConfig.java     # JWKS circuit breaker + warmup (OAuth2)
│       │       ├── security/JwtAuthenticationFilter.java
│       │       ├── security/ApiKeyAuthenticationFilter.java
│       │       ├── api/TestResetController.java       # @Profile("dev|test") — E2E test data cleanup
│       │       └── web/TenantContext.java             # ThreadLocal tenant + dvAccess
│       ├── main/resources/
│       │   ├── application.yml                        # Base config (port 8080, OTel, Resilience4J)
│       │   ├── application-observability.yml          # Management port 9091 (for dev Prometheus scrape)
│       │   ├── db/migration/                          # 49 Flyway migrations (V1–V52, with V8.1 and gaps at V40–V43)
│       │   ├── logback-spring.xml                     # Structured JSON logging (Logstash encoder)
│       │   └── messages/                              # i18n error messages (EN, ES)
│       └── test/java/org/fabt/                        # 378 tests (unit + integration)
│           ├── BaseIntegrationTest.java               # Singleton Testcontainers PostgreSQL
│           ├── TestAuthHelper.java                    # Per-role JWT helper for tests
│           ├── ArchitectureTest.java                  # 22 ArchUnit module boundary rules
│           ├── availability/AvailabilityIntegrationTest.java  # 10 tests
│           ├── surge/SurgeIntegrationTest.java         # 8 tests
│           ├── availability/TestEventListener.java    # Captures DomainEvents for assertions
│           ├── reservation/ReservationIntegrationTest.java    # 10 tests
│           ├── shelter/ShelterIntegrationTest.java     # 11 tests
│           ├── observability/ObservabilityMetricsTest.java   # 10 unit tests (SimpleMeterRegistry)
│           ├── observability/OperationalMonitorServiceTest.java  # 9 unit tests (mocked monitors)
│           ├── observability/MetricsIntegrationTest.java  # 5 tests (@AutoConfigureObservability)
│           └── ...                                    # auth (37), dataimport (7), observability (6), etc.
│
├── frontend/                                          # React 19 + Vite + TypeScript PWA
│   ├── package.json
│   ├── vite.config.ts                                 # PWA manifest, workbox, API proxy to :8080
│   └── src/
│       ├── App.tsx                                    # Router, IntlProvider, AuthProvider
│       ├── auth/                                      # AuthContext, AuthGuard, useAuth
│       ├── pages/
│       │   ├── LoginPage.tsx                          # Tenant slug + email/password login
│       │   ├── OutreachSearch.tsx                     # Bed search, hold buttons, reservations panel
│       │   ├── CoordinatorDashboard.tsx               # Availability update, hold indicators
│       │   ├── admin/                                 # Admin panel (extracted from 2,136-line monolith)
│       │   │   ├── AdminPanel.tsx                     # 128-line orchestrator: React.lazy + Suspense + TabErrorBoundary
│       │   │   ├── types.ts                           # Shared interfaces (User, ShelterListItem, ApiKeyRow, TabKey, etc.)
│       │   │   ├── styles.ts                          # Shared style objects (tableStyle, thStyle, tdStyle, etc.)
│       │   │   ├── components/                        # StatusBadge, RoleBadge, ErrorBox, NoData, Spinner, ReservationSettings, TabErrorBoundary
│       │   │   └── tabs/                              # 10 lazy-loaded tabs (UsersTab, SheltersTab, ApiKeysTab, ...)
│       │   ├── ShelterForm.tsx                        # Create shelter with constraints + capacity
│       │   ├── HsdsImportPage.tsx                     # HSDS JSON file upload
│       │   └── TwoOneOneImportPage.tsx                # 211 CSV import with column mapping
│       ├── components/
│       │   ├── Layout.tsx                             # Nav, locale selector, offline banner
│       │   └── DataAge.tsx                            # Freshness indicator (green/yellow/red dot)
│       ├── services/
│       │   ├── api.ts                                 # HTTP client with JWT refresh + 401 retry
│       │   └── offlineQueue.ts                        # IndexedDB queue, replay on reconnect
│       ├── hooks/useOnlineStatus.ts                   # navigator.onLine listener
│       └── i18n/
│           ├── en.json                                # English (100+ keys)
│           └── es.json                                # Spanish (100+ keys)
│
├── e2e/                                               # End-to-end test suites
│   ├── playwright/                                    # UI tests (286+ tests, Chromium + nginx profile)
│   │   ├── package.json                               # @playwright/test + TypeScript
│   │   ├── playwright.config.ts                       # baseURL, workers, retries, HTML reporter
│   │   ├── fixtures/auth.fixture.ts                   # Per-role storageState (admin, cocadmin, outreach)
│   │   ├── helpers/test-cleanup.ts                    # Shared afterAll cleanup — calls test reset endpoint
│   │   ├── pages/                                     # Page Object Model
│   │   │   ├── LoginPage.ts                           # Tenant slug, email, password, submit
│   │   │   ├── OutreachSearchPage.ts                  # Filters, results, detail modal
│   │   │   ├── CoordinatorDashboardPage.ts            # Shelter cards, steppers, save
│   │   │   └── AdminPanelPage.ts                      # Tabs, forms, tables
│   │   ├── deploy/                                    # Deployment verification (isolated — NOT in regression suite)
│   │   │   ├── playwright.config.ts                   # Standalone config targeting live site
│   │   │   ├── deploy-verify-v0.29.*.spec.ts          # Version-specific deployment checks
│   │   │   ├── post-deploy-smoke.spec.ts              # Post-deploy health check
│   │   │   └── demo-guard-verify.spec.ts              # Demo guard validation
│   │   └── tests/
│   │       ├── auth.spec.ts                           # 4 tests — login per role + failed login
│   │       ├── outreach-search.spec.ts                # 9 tests — filters, modal, hold/cancel, freshness
│   │       ├── coordinator-dashboard.spec.ts          # 5 tests — expand, update, save
│   │       ├── coordinator-beds.spec.ts               # 5 tests — steppers, on-hold, save+reload
│   │       ├── coordinator-availability-math.spec.ts  # 5 tests — INV-9 math verification
│   │       ├── admin-panel.spec.ts                    # 5 tests — tabs, create user, API key reveal
│   │       ├── observability.spec.ts                  # 4 tests — config toggle, threshold, temp display
│   │       ├── analytics.spec.ts                      # 7 tests — dashboard, utilization, demand, batch
│   │       ├── accessibility.spec.ts                  # 8 tests — axe-core zero violations gate
│   │       ├── screen-reader.spec.ts                  # 6 tests — virtual SR, ARIA, skip link
│   │       ├── dv-referral.spec.ts                    # 7 tests — referral request, screening, handoff
│   │       ├── hmis-export.spec.ts                    # 5 tests — HMIS export tab, preview, push
│   │       ├── oauth2-login.spec.ts                   # 3 tests — SSO buttons, no-provider
│   │       └── oauth2-providers.spec.ts               # 2 tests — provider tab, add provider form
│   ├── karate/                                        # API tests (77 scenarios, JUnit 5 runner)
│       ├── pom.xml                                    # Standalone Maven project, Karate 2.0.0
│       └── src/test/java/
│           ├── KarateRunnerTest.java                  # JUnit 5 entry point
│           ├── ObservabilityRunnerTest.java            # @observability tag runner (sequential)
│           ├── karate-config.js                       # baseUrl, jaegerBaseUrl, grafanaBaseUrl, tokens
│           ├── common/auth.feature                    # Reusable login helper (@ignore)
│           ├── observability/                         # @observability-tagged features (optional)
│           │   ├── get-prometheus.feature             # Helper: fetch + parse Prometheus metrics (@ignore)
│           │   ├── get-traces.feature                 # Helper: fetch Jaeger traces (@ignore)
│           │   ├── metrics-polling.feature            # Counter increment verification
│           │   ├── trace-e2e.feature                  # OTel trace verification via Jaeger API
│           │   └── grafana-health.feature             # Grafana health + dashboard presence
│           └── features/
│               ├── auth/login.feature                 # 5 scenarios — JWT, refresh, 401, API key
│               ├── shelters/shelter-crud.feature       # 6 scenarios — CRUD, HSDS, filters, 403
│               ├── availability/availability.feature   # 6 scenarios — PATCH, search, detail, 403
│               ├── dv-access/dv-access-control.feature # 5 scenarios — DV canary blocking gate
│               ├── reservations/*.feature              # 4 scenarios — lifecycle, cancel, auth, concurrency
│               ├── surge/surge-lifecycle.feature        # 4 scenarios — activate, deactivate, list, 403
│               └── webhooks/subscription-crud.feature  # 2 scenarios — create, delete
│   └── gatling/                                       # Performance tests (Gatling 3.x, Java)
│       ├── pom.xml                                    # Standalone Maven project, `perf` profile
│       └── src/gatling/java/fabt/
│           ├── FabtSimulation.java                    # Base class — HTTP protocol, JWT acquisition
│           ├── BedSearchSimulation.java               # 50 VU ramp, 4 payload variants, SLO assertions
│           ├── AvailabilityUpdateSimulation.java       # Multi-shelter + same-shelter stress
│           ├── SurgeLoadSimulation.java               # Stub (requires surge-mode — implemented)
│           └── AnalyticsMixedLoadSimulation.java      # OLTP + analytics concurrent load, p99 assertions
│
├── docs/
│   ├── schema.dbml                                    # Database schema (V1–V55, DBML format)
│   ├── erd.svg                                        # Entity relationship diagram (generated from schema.dbml)
│   ├── asyncapi.yaml                                  # EventBus contract (AsyncAPI 3.0, x-security)
│   ├── architecture.drawio                            # Architecture diagram (draw.io) — includes observability stack
│   └── runbook.md                                     # Operational runbook (monitors, thresholds, Grafana, security)
│
├── grafana/                                           # Optional Grafana provisioning (observability profile)
│   ├── dashboards/fabt-operations.json                # FABT Operations dashboard (13 panels)
│   └── provisioning/
│       ├── dashboards/dashboard-provider.yaml          # Auto-load dashboards from /var/lib/grafana/dashboards
│       └── datasources/fabt-datasources.yaml          # Prometheus datasource (http://prometheus:9090)
│
├── infra/
│   ├── docker/                                        # Dockerfiles (backend, frontend, nginx)
│   ├── scripts/
│   │   ├── seed-data.sql                              # 3 CoC tenants × 17 demo accounts + ~13 shelters distributed across them; requires PGOPTIONS='-c fabt.seed_force=1' for the 'fabt' DB name
│   │   ├── seed-reset.sql                             # Clears seed data for fresh reload (--fresh flag)
│   │   └── demo-activity-seed.sql                     # 28 days of deterministic demo activity
│   └── keycloak/
│       └── fabt-dev-realm.json                        # Keycloak realm import (PKCE client + service client + test users)
│   └── terraform/
│       ├── bootstrap/main.tf                          # S3 state + DynamoDB lock (deletion protected)
│       └── modules/
│           ├── network/main.tf                        # VPC, subnets (no public IP auto-assign)
│           ├── postgres/main.tf                       # RDS PostgreSQL 16 (private, encrypted)
│           └── app/main.tf                            # ECS Fargate, ALB (TLS 1.2+), Secrets Manager
│
└── .github/workflows/
    ├── ci.yml                                         # Backend test, library advisory check, frontend build, Docker push
    └── e2e-tests.yml                                  # Playwright + Karate against dev stack, HTML reports
```

---

## Project Status

### Completed: Platform Foundation (archived)

- [x] Modular monolith backend (Java 25, Spring Boot 4.0, 6 modules, ArchUnit boundaries, virtual threads)
- [x] 34 Flyway migrations (V1–V34 + V8.1), PostgreSQL 16, Row Level Security for DV shelters
- [x] 3 deployment profiles (Lite / Standard / Full) with CacheService + EventBus abstractions
- [x] Multi-tenant auth: JWT + API keys + OAuth2 provider management, 4 roles, dual-layer security
- [x] Shelter module: CRUD, constraints, capacities, HSDS 3.0 export, coordinator assignments
- [x] Data import: HSDS JSON, 211 CSV (fuzzy column matching), audit log
- [x] Observability: structured JSON logging, Micrometer metrics, health probes, data freshness, i18n (EN/ES)
- [x] Webhook subscriptions: CRUD, HMAC-SHA256 delivery, event matching
- [x] React PWA: outreach search, coordinator dashboard, admin panel, offline queue, service worker
- [x] MCP-ready: @Operation on all endpoints, structured errors, self-describing events
- [x] CI/CD (GitHub Actions), Docker, Terraform (3 tiers), seed data, dev-start.sh

### Completed: Bed Availability (archived)

- [x] Append-only bed availability snapshots (V12-V13 migrations)
- [x] Bed search endpoint (POST /api/v1/queries/beds) with ranked results, constraint filters
- [x] Coordinator availability update (PATCH /api/v1/shelters/{id}/availability)
- [x] Data freshness (data_age_seconds from snapshot_ts, FRESH/AGING/STALE/UNKNOWN)
- [x] Shelter detail + list enriched with live availability data
- [x] Cache-aside pattern with synchronous invalidation on update
- [x] availability.updated events published to EventBus
- [x] Frontend: bed search with availability badges, freshness indicators, coordinator availability form

### Completed: Reservation System (pending archive)

- [x] Soft-hold bed reservations (V14-V15 migrations, HELD → CONFIRMED/CANCELLED/EXPIRED)
- [x] Reservation API: create hold, confirm arrival, cancel, list active
- [x] Availability integration: holds adjust beds_on_hold/beds_occupied via snapshots
- [x] Configurable hold duration per tenant (default 90 min, editable via Admin UI, read from tenant config JSONB)
- [x] Dual-tier auto-expiry: @Scheduled polling (Lite) + Redis TTL placeholder (Standard/Full)
- [x] 4 domain events: reservation.created, confirmed, cancelled, expired
- [x] Frontend: "Hold This Bed" buttons, countdown timer, confirm/cancel flow, coordinator hold indicator

### Completed: E2E Test Automation + Hardening

- [x] Playwright UI tests: 62 tests with `data-testid` locators (login, search, dashboard, beds, availability math, admin, offline, OAuth2, observability, screenshots)
- [x] Karate API tests: 36 scenarios (auth, shelters, availability, search, subscriptions, DV canary, reservations, surge, observability/tracing)
- [x] Gatling performance suite: BedSearch (50 VU), AvailabilityUpdate (multi/same-shelter), SurgeLoad (stub)
- [x] RLS enforcement: JDBC connection interceptor (`set_config`), restricted `fabt_app` DB role, DV canary gate
- [x] CI pipeline: dv-canary blocking gate, e2e-tests job, performance-tests main-only job

### Completed: Surge Mode

- [x] Surge event lifecycle (ACTIVE → DEACTIVATED/EXPIRED) with auto-expiry
- [x] Surge API: activate, deactivate, list, detail (4 endpoints)
- [x] Overflow capacity: coordinators report temporary beds during surges
- [x] Bed search: surgeActive flag + overflowBeds per population type
- [x] Event publishing: surge.activated + surge.deactivated with affected_shelter_count
- [x] Frontend: surge banner, admin Surge tab (activate/deactivate/history), overflow field

### Completed: Operational Monitoring

- [x] Custom Micrometer metrics: 10 domain metrics (bed search, availability, reservation, surge, webhook, DV canary, stale shelter, temperature gap)
- [x] OpenTelemetry tracing: micrometer-tracing-bridge-otel, OTLP exporter, runtime toggle via tenant config JSONB
- [x] 3 @Scheduled monitors: stale shelter (5min), DV canary (15min), temperature/surge gap (1hr, KRDU default)
- [x] Resilience4J circuit breakers: NOAA API + webhook delivery, metrics bridged to Micrometer
- [x] Runtime config: ObservabilityConfigService reads tenant JSONB, 60s cache refresh, admin API endpoints
- [x] Admin UI: Observability tab — Prometheus/tracing toggles, monitor intervals, temperature threshold, live temp display + warning banner
- [x] Temperature status API: GET /api/v1/monitoring/temperature (cached NOAA reading, configurable threshold)
- [x] Management port security: /actuator/prometheus behind auth on :8080, permitAll on :9091 only when management port active
- [x] Grafana dashboard: 13 panels (search rate, latency p50/p95/p99, availability updates + latency, reservations, stale count, DV canary, surge, temp gap, webhooks, circuit breakers, HikariCP acquire time)
- [x] Docker Compose observability profile: Prometheus, Grafana, Jaeger, OTel Collector (optional, `--profile observability`)
- [x] dev-start.sh --observability: management port 9091, Grafana health wait, observability URLs in output
- [x] 24 new backend tests: ObservabilityMetricsTest (10), OperationalMonitorServiceTest (9), MetricsIntegrationTest (5)
- [x] 4 Playwright tests: observability tab config, threshold persistence, temperature display
- [x] 5 Karate @observability features: metrics polling, trace e2e, Grafana health
- [x] Auth fixture fix: JWT expiry check prevents stale token reuse across test runs
- [x] Docs: operational runbook, architecture diagram updated, DBML tenant config schema

### Completed: OAuth2 Redirect Flow

- [x] Dynamic client registration: loads OAuth2 providers per-tenant from database with Caffeine cache
- [x] OAuth2 authorization code flow with PKCE (S256): redirect to IdP, code exchange, FABT JWT issuance
- [x] Closed registration: link to pre-provisioned accounts by email, reject unknown users with clear error message
- [x] Branded SSO buttons: "Sign in with Google/Microsoft/Keycloak" loaded dynamically per tenant on login page
- [x] Frontend callback handling: parse tokens/errors from URL params, i18n error messages (EN/ES)
- [x] Admin UI OAuth2 Providers tab: CRUD with provider type presets, write-once client secret, OIDC test connection, delete confirmation
- [x] Keycloak dev profile: docker-compose `--oauth2`, realm-aware healthcheck, pre-imported realm with PKCE client + service client
- [x] JWKS circuit breaker + warmup: Resilience4J with auto-recovery, warmup via actual NimbusJwtDecoder (portfolio Lessons 37/52/54)
- [x] dev-start.sh `--oauth2` flag: Keycloak startup, health wait, provider auto-enable, URL output
- [x] 9 new integration tests (OAuth2FlowIntegrationTest), 5 new Playwright tests (SSO buttons, providers admin tab)
- [x] Docs: README OAuth2 section, runbook OAuth2 troubleshooting, architecture diagram with Identity Providers

### Completed: Security Dependency Upgrade

- [x] Spring Boot 3.4.4 → 3.4.13, springdoc 2.8.6 → 2.8.16
- [x] Java 21 → 25 LTS, Spring Boot 3.4.13 → 4.0.5, virtual threads, ScopedValue tenant context, Karate 2.0
- [x] 16 CVEs resolved (CVE-2024-38819, CVE-2024-38820, CVE-2025-22228, and 13 others)
- [x] Full regression: 179 backend tests, 62 Playwright, 36 Karate, 3 Gatling simulations

### Completed: Bed Availability Calculation Hardening

- [x] Server-side invariant enforcement: 9 invariants validated in `AvailabilityService.createSnapshot()`, 422 on violation
- [x] Single source of truth: eliminated `shelter_capacity` table (V20), `bed_availability` is sole owner of `beds_total`
- [x] Coordinator hold protection: PATCH availability cannot reduce `beds_on_hold` below active HELD reservation count
- [x] Concurrent hold safety: PostgreSQL advisory locks + `clock_timestamp()` prevent double-hold on last bed
- [x] UI unified bed editing: total/occupied/on-hold in single section with `data-testid` locators, on-hold read-only (system-managed)
- [x] 27 integration tests (Groups 1-7), `AvailabilityInvariantChecker` utility, 10 Playwright math verification tests
- [x] dev-start.sh: `--observability` now enables OTel tracing (`TRACING_SAMPLING_PROBABILITY=1.0`)
- [x] Runbook: bed availability invariants section with investigation guide

### Completed: DV Opaque Referral

- [x] Token-based opaque referral: zero client PII, designed to support VAWA/FVPSA, human-in-the-loop safety screening
- [x] Warm handoff: shelter phone shared on acceptance, shelter address shared verbally, not through the referral (a stored address is redacted by role)
- [x] Token purge: hard-delete within 24 hours
- [x] Defense-in-depth RLS: `SET ROLE fabt_app` on every connection + service-layer `dvAccess` check (D14)
- [x] DV Referral Grafana dashboard: separate from operations (sensitive aggregate patterns)
- [x] Test data reset endpoint: `DELETE /api/v1/test/reset` (dev/test profile only, PLATFORM_ADMIN + confirmation header)
- [x] Addendum document: `docs/DV-OPAQUE-REFERRAL.md` with legal basis, architecture, VAWA checklist
- [x] Demo walkthrough: 7 dedicated DV referral screenshots at `demo/dvindex.html`
- [x] 12 integration tests, 7 Playwright tests, 6 Karate scenarios

### Completed: DV Address Redaction

- [x] Configurable tenant-level policy (`dv_address_visibility`): ADMIN_AND_ASSIGNED (default), ADMIN_ONLY, ALL_DV_ACCESS, NONE
- [x] API-level redaction on shelter detail, list, and HSDS export endpoints
- [x] Policy change endpoint: PLATFORM_ADMIN + confirmation header (internal/admin-only, not exposed outside firewall)
- [x] 13 integration tests, 6 Karate scenarios
- [x] Fixed flaky coordinator dashboard test (count() → toBeVisible() auto-retry)

### Completed: HMIS Bridge

- [x] Async push adapter: bed inventory (Element 2.07) to HMIS vendors — no client PII required
- [x] Strategy pattern: ClarityAdapter (REST), ClientTrackAdapter (REST), WellSkyAdapter (delivery not implemented; pushes are recorded as failed)
- [x] Outbox pattern: survives restart, 3 retries, dead letter with manual retry
- [x] DV shelter aggregation: individual DV shelter occupancy never pushed — summed across all DV shelters
- [x] Admin UI: HMIS Export tab with status, data preview (DV filter), export history, Push Now
- [x] Grafana HMIS Bridge dashboard: push rate, failures, latency, circuit breaker, dead letter count (observability-dependent)
- [x] 10 integration tests, 5 Playwright tests, 6 Karate scenarios

### Completed: CoC Analytics

- [x] Aggregate analytics dashboard (utilization trends, demand signals, shelter performance, geographic view)
- [x] Spring Batch for complex jobs (daily aggregation, HMIS push, HIC/PIT export) — all tiers, zero additional infrastructure
- [x] Admin UI job management: schedule editing, run history with step-level detail, manual trigger, restart failed jobs
- [x] HIC/PIT one-click CSV export in HUD format
- [x] Separate HikariCP connection pools (OLTP 10 connections vs analytics 3 connections, read-only, 30s timeout)
- [x] Pre-aggregation summary table (`daily_utilization_summary`) with BRIN index on `bed_availability.snapshot_ts`
- [x] Unmet demand tracking via bed search zero-result logging (`bed_search_log` table + Micrometer counter)
- [x] DV small-cell suppression (D18): dual threshold — minimum 3 distinct DV shelters AND 5 beds for aggregation
- [x] Recharts lazy-loaded via `React.lazy()` — ~200KB bundle only downloads when admin opens Analytics tab
- [x] Grafana CoC Analytics dashboard: utilization gauge, zero-result rate, capacity trend, batch job metrics
- [x] Gatling mixed-load performance test: bed search p99 136ms under concurrent analytics load (threshold: 200ms)
- [x] 13 integration tests, 7 Playwright tests, 19 Karate scenarios, 1 Gatling simulation

### Completed: Security Hardening (pre-pilot)

- [x] JWT startup validation: `@PostConstruct` assertion rejects empty, short, or default-dev secrets (fails fast with actionable error)
- [x] Universal exception handler: catch-all `@ExceptionHandler(Exception.class)` with Micrometer counter — no stack traces in responses
- [x] Security headers: X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy (Spring Security DSL + nginx defense-in-depth)
- [x] Auth rate limiting: bucket4j brute force protection on login/refresh (10 req / 15 min per IP, disabled in dev/lite profile)
- [x] Cross-tenant isolation test: 100 concurrent virtual thread requests with CountDownLatch barrier, database-level SQL verification, connection pool recycling stress test
- [x] DV shelter concurrent isolation test: 100 simultaneous dvAccess=true/false requests with barrier + 100 sequential connection pool iterations — DV shelter name and ID never leak
- [x] OWASP ZAP API scan baseline: 116 PASS, 0 HIGH/CRITICAL, 2 WARN (local dev environment — TLS/infra scanning deferred to deployment)
- [x] SecurityConfig `permitAll()` audit: all 8 paths reviewed, Swagger disabled in prod, health endpoint details gated
- [x] JWKS circuit breaker graceful degradation: password users unaffected by IdP outage, documented in runbook
- [x] Merge to main, full regression, tag v0.15.0

### Completed: Story-Aligned Seed Data + Observability

- [x] 13-shelter Wake County CoC network with day-in-the-life timestamps (3 family, 3 DV, 7 general)
- [x] 3 DV shelters meeting dual-threshold suppression (DV_MIN_SHELTER_COUNT=3, DV_MIN_CELL_SIZE=5)
- [x] 28-day demo activity: deterministic 47 zero-result searches on target Tuesday, upward utilization trend, conversion rate trending upward
- [x] `seed-reset.sql` + `--fresh` flag for clean seed data reload
- [x] Test cleanup infrastructure: shared `cleanupTestData()` helper, `afterAll` in 6 test files, TestResetController deletes test-created users
- [x] Walkthrough restructured: bed search at position 1, 4-part story structure, trust section, audience CTAs (19→15 screenshots)
- [x] Person-first language: 7 instances fixed, "Language and Values" section in README
- [x] Cost savings: NAEH Housing First $31,545/person source linked in FOR-FUNDERS.md
- [x] `publishPercentileHistogram()` on bed search + availability update timers
- [x] 3 new Grafana operations panels (10→13): p50/p95/p99 breakdown, availability latency, HikariCP acquire time
- [x] WCAG color-contrast fix: Call button #059669→#047857 (3.76:1→5.48:1)
- [x] DV referral caption: "notified instantly" corrected (restored with SSE notifications in v0.18.0)

### Completed: Self-Service Password Management

- [x] Self-service password change: `PUT /api/v1/auth/password` (current + new password, min 12 chars per NIST 800-63B)
- [x] Admin-initiated password reset: `POST /api/v1/users/{id}/reset-password` (COC_ADMIN/PLATFORM_ADMIN, same-tenant)
- [x] JWT invalidation via `password_changed_at` timestamp — tokens issued before password change are rejected
- [x] SSO-only users: 409 Conflict with clear message (no local password to change)
- [x] Rate limiting: 5/15min on password change, 10/15min on admin reset (bucket4j + Caffeine JCache)
- [x] Micrometer metrics: `fabt.auth.password_change.count`, `fabt.auth.password_reset.count`, `fabt.auth.token_invalidated.count`
- [x] Frontend: Change Password modal (header button, all roles), Admin Reset Password button per user row
- [x] Full i18n (EN/ES): 24 translation keys for both password flows
- [x] Flyway V27: `password_changed_at` column on `app_user`
- [x] `@Operation` annotations for MCP agent discoverability
- [x] 11 backend integration tests, 4 Playwright e2e tests

### Completed: Typography System + Lint Cleanup

- [x] Global CSS with system font stack (`system-ui`), CSS custom properties for all typography tokens
- [x] Shared TypeScript constants (`typography.ts`) backed by CSS custom properties — single source of truth
- [x] All 13 component files migrated from hardcoded font values to `var()` tokens
- [x] Monospace fallback chain: `ui-monospace, Cascadia Code, Source Code Pro, Menlo, Consolas, Courier New`
- [x] 16 pre-existing ESLint errors resolved (0 remaining): AuthContext, AuthGuard, Layout, SessionTimeoutWarning, AdminPanel, AnalyticsTab, OutreachSearch
- [x] WCAG audit: 1.4.4 (Resize Text), 1.4.12 (Text Spacing) — no fixed-height text containers, no pixel-based line-heights, 200% zoom verified
- [x] 4 new Playwright tests: font consistency, no-serif, form inheritance, WCAG 1.4.12 text spacing override
- [x] 2 fragile Playwright selectors replaced with `data-testid` (admin-panel, outreach-search)

### Completed: SSE Notifications

- [x] SSE endpoint: `GET /api/v1/notifications/stream` (Authorization header) (SseEmitter, 5-min timeout, auto-reconnect)
- [x] `NotificationService`: ConcurrentHashMap per-user emitters, domain event listener, tenant-scoped filtering
- [x] `SseTokenFilter`: JWT extraction from query parameter (EventSource API limitation)
- [x] Event types: `dv-referral.responded` (outreach workers), `dv-referral.requested` (DV coordinators), `availability.updated` (all users in tenant)
- [x] Bed Maintenance (#101, v0.63.0): `bed_hold.released_by_admin` (ACTION_REQUIRED to the hold's creator, carries the admin's reason, deep-links to My Requests, formerly My Past Holds) and `bed_hold.released_by_admin.summary` (one INFO per release call to tenant coordinators, creators excluded)
- [x] DV safety: referral response SSE payloads contain status only, never shelter name or address
- [x] 30-second keepalive heartbeat (SSE comment), prevents proxy/LB idle timeout
- [x] Metrics: `fabt.sse.connections.active` gauge, `fabt.sse.events.sent.count` counter (tagged by eventType)
- [x] Frontend: `useNotifications` hook (EventSource), `NotificationBell` (WAI-ARIA disclosure pattern), `ConnectionStatusBanner` (Slack model)
- [x] Auto-refresh: OutreachSearch listens for SSE events, refreshes referral list and bed search results
- [x] Grafana: SSE Active Connections gauge + Events Sent rate panels on operations dashboard
- [x] i18n: 15 notification keys (EN/ES), person-centered language
- [x] 5 backend integration tests (auth, wire-level DV safety, tenant isolation, event delivery)
- [x] 13 Playwright e2e tests (bell visibility, WCAG disclosure, Escape-to-close, connection status)
- [x] 3 dedicated screenshot captures, Gatling SSE concurrent load simulation
- [x] Full regression: 272 backend, 143 Playwright, 26 Karate — all green

### Completed: Admin User Management

- [x] User edit drawer: slide-out panel from admin Users table (display name, email, roles, dvAccess)
- [x] User deactivation: soft-delete with status field, confirmation dialog, reactivation
- [x] JWT token versioning: `ver` claim, `token_version` column, immediate invalidation on role/status change
- [x] Audit trail: `audit_events` table (V29), query endpoint, Spring event listener persistence
- [x] UserService extracted from controller (tech debt fix — business logic was in controller)
- [x] SSE disconnect on deactivation via `NotificationService.completeEmitter()`
- [x] ArchUnit: notification module boundary rule (22 architecture tests total), audit package restructured
- [x] DBML, AsyncAPI (UserLifecyclePayload), @Operation on all endpoints
- [x] 5 backend integration tests, 7 Playwright e2e tests, 11 i18n keys (EN/ES)
- [x] Full regression: 278 backend, 150 Playwright — all green

---

## Test Data Reset (dev/test only)

> **WARNING: This endpoint MUST NOT exist in production.** It is profile-gated with `@Profile("dev | test")` — the bean is not created unless the `dev` or `test` Spring profile is active. Production deployments use the `lite` profile only.

A `DELETE /api/v1/test/reset` endpoint is available in dev/test environments to clean up transient data (referral tokens, held reservations, test-created shelters) between E2E test runs.

**Safeguards:**
- `@Profile("dev | test")` — bean does not exist in production
- Requires `PLATFORM_ADMIN` role
- Requires `X-Confirm-Reset: DESTROY` header — prevents accidental calls

```bash
curl -X DELETE http://localhost:8080/api/v1/test/reset \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Confirm-Reset: DESTROY"
```

---

## Pre-tag Rehearsal

Before tagging any release, the operator runs the deploy rehearsal harness on their laptop to catch the class of failures that only appear in a prod-mirror environment (wrong env var values, UID/perm mismatches, compose merge errors, alertmanager routing failures).

```bash
# One-time setup: copy stub env file and customize if needed
cp deploy/rehearsal.env.example .env.rehearsal

# Run the full rehearsal (≈10 minutes)
make rehearse-deploy
```

### Operator-laptop prerequisites

Most of these are already present from regular dev work:

| Tool | Why needed |
|---|---|
| Docker Desktop (Engine 24+) | Runs rehearsal containers; `docker compose alpha dry-run` requires Engine 24+ |
| Maven (`mvn`) | Backend build (`mvn clean package -DskipTests`) |
| Node 22+ + Playwright (`npx playwright`) | Playwright smoke spec |
| `jq` | JSON parsing in health-check assertions |
| `envsubst` | Renders `deploy/alertmanager.yml.tmpl` → `~/.fabt-rehearsal/alertmanager.yml` |
| Python 3 | ntfy stub HTTP server (built-in `http.server`; no pip install) |

### Harness flow (10 gates)

1. **Prereq check** — fail loud if `docker`, `envsubst`, `mvn`, `jq`, or `npx playwright` is missing
2. **Trailing-space env-var lint** — catches `KEY= value` typos that silently blank the var inside Docker (v0.49 incident #1)
3. **envsubst render** — renders alertmanager config from template; sets file to `644` so container UID 65534 can read it (v0.49 incident #2)
4. **Container UID / host file perm check** — verifies alertmanager and prometheus images' UIDs can actually read the bind-mounted files
5. **Compose merge dry-render** — validates the full overlay merge without starting containers
6. **Build** — `mvn clean package -DskipTests` + `docker build --no-cache` for backend and frontend; skippable with `REHEARSAL_SKIP_BUILD=1` if JAR is fresh
7. **Force-recreate start** — starts backend, frontend, alertmanager, prometheus, mailpit via `--force-recreate` (exercises the full recreate matrix, not just `docker compose up`)
8. **Health checks** — polls VM-internal endpoints: `localhost:19091/actuator/health`, `localhost:19093/-/healthy`, `localhost:19090/-/ready`
9. **Synthetic alert routing** — fires a `FabtRehearsalTest` CRITICAL alert via `amtool` (bundled in the alertmanager image); asserts Mailpit HTTP API shows receipt and ntfy stub log shows POST
10. **Playwright smoke** — runs `./deploy/post-deploy-smoke.spec.ts` against `http://localhost:18081` (rehearsal nginx); trace saved to `logs/`

**What the harness catches:** env-var typos, perm mismatches on bind-mounts, compose overlay merge errors, misconfigured alertmanager routing, backend startup failures, nginx proxy misconfiguration.

**What it does not catch:** CDN edge-cache behavior, Oracle-specific networking, TLS cert issues, production data migrations (no prod data in rehearsal).

### Ports used

Rehearsal services run on +10000 offsets so they can coexist with the dev stack:

| Service | Dev port | Rehearsal port |
|---|---|---|
| Backend HTTP | 8080 | 18080 |
| Backend actuator | 9091 | 19091 |
| nginx (frontend) | 8081 | 18081 |
| Alertmanager | 9093 | 19093 |
| Prometheus | 9090 | 19090 |
| Mailpit SMTP | — | 11025 |
| Mailpit HTTP UI | — | 18025 |

### Pass / fail output

```
REHEARSAL PASS — safe to tag 20260422-143012
```

or

```
REHEARSAL FAIL — DO NOT TAG (gate: health-checks)
Artifacts preserved at /tmp/deploy-rehearsal-20260422-143012/
```

Rehearsal containers are torn down on both pass and fail. Artifacts (compose config, UID check log, smoke trace) are preserved under `/tmp/deploy-rehearsal-<timestamp>/`.

---

## Troubleshooting

### Testcontainers "Could not find valid Docker environment"

**Symptom:** Tests fail at startup with `Could not find a valid Docker environment`.

**Root cause:** Docker Engine 29+ raised the minimum Docker API version. Testcontainers requires explicit API version configuration.

**Fix:** Ensure `src/test/resources/docker-java.properties` contains:

```properties
api.version=1.44
```

This file is already included in the repository. If you still see the error, verify Docker is running:

```bash
docker info
```

### Spring Data JDBC "UpdateRoot" on new entity save

**Symptom:** Saving a new entity throws an exception about `UpdateRoot` or attempts an UPDATE instead of INSERT.

**Root cause:** Spring Data JDBC uses `isNew()` based on whether the entity ID is `null`. If you set the ID before saving, Spring Data JDBC assumes it is an existing entity and issues an UPDATE.

**Fix:** Leave the entity ID `null` and let the database generate it via `gen_random_uuid()`. The Flyway migrations define `id UUID DEFAULT gen_random_uuid()` on all tables.

### PostgreSQL JSONB "column is of type jsonb but expression is of type character varying"

**Symptom:** Saving an entity with a JSONB column fails with a PostgreSQL type mismatch error.

**Root cause:** Spring Data JDBC sends JSON strings as `varchar` by default. PostgreSQL requires explicit JSONB type casting.

**Fix:** The codebase uses a `JsonString` wrapper type with custom `WritingConverter` and `ReadingConverter` registered in `JdbcConfig.java`. If you add a new JSONB column, wrap it with `JsonString` in the domain entity.

### Spring Data JDBC "UpdateRoot" on FK-as-PK entity

**Symptom:** Saving a new entity whose `@Id` is a foreign key (e.g., `ShelterConstraints.shelterId`) throws `IncorrectUpdateSemanticsDataAccessException: Id not found in database`.

**Root cause:** The `@Id` field is always non-null before `save()` (it's a FK reference, not auto-generated), so `isNew()` returns `false` and Spring Data JDBC issues UPDATE instead of INSERT.

**Fix:** Implement `Persistable<UUID>` with a `@Transient boolean isNew = true` flag. Call `markNotNew()` when loading an existing entity for update. See `ShelterConstraints.java` for the canonical pattern.

### Application fails to start with "relation does not exist"

**Symptom:** `mvn spring-boot:run` fails with `relation "tenant" does not exist` or similar.

**Root cause:** No PostgreSQL instance is running or the Flyway migrations have not been applied.

**Fix:** Use `./dev-start.sh` which handles PostgreSQL startup and seed data automatically. For manual setup:

```bash
docker compose up -d postgres
cd backend && mvn spring-boot:run
```

Flyway will apply all migrations automatically on application startup.

### @Scheduled + @Transactional + TenantContext.runWithContext = silent RLS failure

**Symptom:** A `@Scheduled` method that queries DV-protected tables (referral_token, shelter) silently returns zero rows. No errors in logs. DV data appears invisible.

**Root cause:** `@Transactional` eagerly acquires a JDBC connection via `DataSourceTransactionManager.doBegin()` BEFORE the method body runs. `RlsAwareDataSource.applyRlsContext()` reads `TenantContext.getDvAccess()` at connection time — which is `false` because `runWithContext()` hasn't been called yet. The connection gets `app.dv_access='false'`, making DV shelters invisible via RLS.

**Pattern rule:** Never use `@Transactional` on a method that calls `TenantContext.runWithContext()` internally. The context must be set BEFORE the transaction starts.

**Correct patterns:**
1. **Single-statement SQL:** Remove `@Transactional` (atomic by default). JdbcTemplate acquires the connection lazily inside `runWithContext`. Add a fail-fast assertion: `if (!TenantContext.getDvAccess()) throw`.
2. **Multi-statement SQL:** Use `BatchJobScheduler.registerJob()` with `dvAccess=true`, which wraps the entire job in `TenantContext` before Spring Batch starts transactions.
3. **Never:** `@Transactional` + `runWithContext()` inside the method body.

**History:** This bug caused DV referral tokens to remain PENDING indefinitely (v0.31.1, April 2026). Fixed by removing `@Transactional` from `expireTokens()` and `purgeTerminalTokens()`.

### SSE notifications reconnect every ~60 seconds behind Cloudflare

**Symptom:** Browser shows brief "Reconnecting..." message periodically. Nginx logs show a new `GET /api/v1/notifications/stream` request every ~60 seconds.

**Root cause:** Cloudflare's free-tier proxy terminates idle HTTP connections after 100 seconds. The SSE keepalive heartbeat (every 20 seconds) prevents Cloudflare from treating the connection as idle in most cases, but under certain conditions (HTTP/2 multiplexing, connection coalescing), Cloudflare may still reset the stream.

**Impact:** Low. The frontend `useNotifications` hook automatically reconnects, re-fetches the unread count from REST, and deduplicates catch-up events by notification ID. The user sees a brief reconnect flash but no data loss.

**Known behavior, not a bug.** The SSE catch-up mechanism was designed for exactly this scenario. No action required unless users report it as disruptive.

---

