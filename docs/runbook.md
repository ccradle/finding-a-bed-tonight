# Operational Runbook — Finding A Bed Tonight

## Service Overview

| Field | Value |
|-------|-------|
| **Service** | finding-a-bed-tonight |
| **Owner** | Platform team |
| **Repo** | github.com/ccradle/finding-a-bed-tonight |
| **Tech stack** | Java 25, Spring Boot 4.0, PostgreSQL 16, React PWA, Virtual Threads |
| **Deployment** | Lite (JAR + PG). Standard (+Redis) and Full (+Kafka) are placeholders: do not deploy (#41) |
| **Default port** | 8080 (application), 9091 (management, when observability profile active) |
| **Dashboard** | Grafana → FABT Operations (`:3000` dev, production varies) |
| **Logs** | Structured JSON (Logstash encoder), fields: timestamp, level, tenantId, userId, traceId, spanId |

---

## Health Checks

### Endpoints

| Endpoint | Auth | Purpose |
|----------|------|---------|
| `GET /actuator/health/liveness` | None | Is the JVM running? Used by load balancer / k8s liveness probe |
| `GET /actuator/health/readiness` | None | Is PostgreSQL reachable and migrations complete? Used by k8s readiness probe |
| `GET /actuator/health` | Authenticated | Full health with component details (db, diskSpace) |

### Investigation: Health check failing

1. **Liveness failing** — JVM is down or unresponsive. Check container/process status. Check for OOM kills (`dmesg | grep -i oom`). Review logs for fatal errors.
2. **Readiness failing** — PostgreSQL unreachable. Check `pg_isready`, connection pool (`HikariCP` logs), network path, firewall rules. Check if Flyway migration is stuck.
3. **Both passing but app unresponsive** — Thread exhaustion or deadlock. Check `/actuator/metrics/jvm.threads.live`. Review thread dump.

---

## Startup & Shutdown

### Starting the stack (dev)

```bash
./dev-start.sh                     # PostgreSQL + backend + frontend
./dev-start.sh --observability     # + Prometheus, Grafana, Jaeger, OTel Collector
./dev-start.sh --fresh             # Reset seed data before loading (use when shelter structure changes)
./dev-start.sh backend             # No frontend
./dev-start.sh stop                # Stops everything including observability containers
```

### Resetting seed data

When shelter structure changes (new shelters, renamed shelters, changed IDs), run with `--fresh` to clear old seed data before reloading. This runs `infra/scripts/seed-reset.sql` which deletes all seed-loaded data (shelters, availability, activity, batch history) while preserving users, tenant config, and OAuth2 providers. Without `--fresh`, seed-data.sql uses `ON CONFLICT DO NOTHING` and old shelters persist alongside new ones.

```bash
./dev-start.sh --fresh --frontend            # Full fresh reload
./dev-start.sh --fresh --observability       # Fresh reload + observability stack
# Or manually:
docker compose exec -T postgres psql -U fabt -d fabt < infra/scripts/seed-reset.sql
docker compose exec -T -e PGOPTIONS='-c fabt.seed_force=1' postgres psql -U fabt -d fabt < infra/scripts/seed-data.sql
docker compose exec -T postgres psql -U fabt -d fabt < infra/scripts/demo-activity-seed.sql
```

When `--observability` is used, the backend starts with `management.server.port=9091` so Prometheus can scrape without JWT auth.

### Startup sequence

1. PostgreSQL starts, waits for `pg_isready`
2. Observability containers start (if `--observability`)
3. Backend compiles and starts (`mvn spring-boot:run`)
4. Flyway runs migrations
5. Health check waits for liveness on management port (9091) or app port (8080)
6. `fabt_app` role granted permissions, seed data loaded
7. Frontend starts (if not `backend` mode)
8. Grafana health wait (if `--observability`)

### Investigation: Backend won't start

1. **Port conflict** — Check `netstat -tlnp | grep 8080` (or 9091). Kill conflicting process.
2. **Flyway migration failure** — Check logs for `FlywayException`. May need manual DB fix. Never delete migration files.
3. **Bean creation failure** — Check for missing dependencies in logs. Usually a config issue.
4. **HikariCP connection timeout** — PostgreSQL not reachable or pool exhausted. Check `spring.datasource.url` and `hikari.maximum-pool-size`.

---

## Admin UI Configuration

### Observability Tab (Admin Panel → Observability)

The Observability tab allows PLATFORM_OPERATOR users (post-G-4.4 platform admin split, v0.53+) to configure monitoring at runtime without restart. Requires a platform-operator JWT (`iss=fabt-platform`) with `MFA_VERIFIED` authority and an `X-Platform-Justification` header (≥10 ASCII chars) on the PUT call.

| Setting | Default | Effect |
|---------|---------|--------|
| **Prometheus Metrics** | ON | Enables/disables custom metric collection |
| **OpenTelemetry Tracing** | OFF | When ON, API requests produce OTel spans exported to OTLP endpoint |
| **OTLP Endpoint** | `http://localhost:4318/v1/traces` | Where spans are sent. Change to OTel Collector address in production |
| **Stale shelter check interval** | 5 min | How often the stale shelter monitor runs |
| **DV canary check interval** | 15 min | How often the DV canary monitor runs |
| **Temperature check interval** | 60 min | How often NOAA temperature is polled |
| **Surge activation threshold** | 32°F | Temperature below which a missing surge triggers a warning |

**Impact of toggling tracing ON:**
- Spans are generated for every API request and exported to the configured OTLP endpoint
- If no OTLP collector is listening, spans are silently dropped (no error, no performance impact beyond span creation)
- Traces appear in Jaeger (`:16686`) within seconds
- Sampling is 100% (appropriate for pilot scale; adjust for production volume)

**Impact of toggling tracing OFF:**
- Sampling probability drops to 0.0 — zero overhead, no spans created
- Existing traces in Jaeger remain visible but no new ones are added

**Config refresh:** Changes take effect within 60 seconds (ObservabilityConfigService cache refresh interval).

---

## Operational Monitors

### Monitor 1: Stale Shelter Detection

**Metric:** `fabt.shelter.stale.count` (gauge)
**Schedule:** Every 5 minutes (configurable)
**Log level:** WARNING
**Severity:** Medium

**What it means:** One or more active shelters have a bed count that no person has reported in 8+ hours (or ever), counted across all communities. Holds, reconciliation and shelter-detail edits do not refresh a count; only a coordinator update, an import with an occupied number, or "Counts are still right" does. Outreach workers may be seeing stale data.

**Investigation:**
1. Check the WARNING log for the specific shelter IDs and oldest report times (`oldestReport=null` means a group was never reported)
2. Verify the shelter coordinator is still active (check app_user table)
3. Check if the shelter's availability API endpoint is reachable
4. Review recent bed_availability table entries: `SELECT * FROM bed_availability WHERE shelter_id = '<id>' ORDER BY snapshot_ts DESC LIMIT 5;`

**Resolution:**
- Contact the shelter coordinator to confirm operations
- If the shelter is temporarily closed, update its status
- If the coordinator is unresponsive, escalate to the CoC admin
- For systematic issues (many shelters stale), check if backend is processing availability updates correctly

### Monitor 2: DV Canary Check

**Metric:** `fabt.dv.canary.pass` (gauge: 1=pass, 0=fail)
**Schedule:** Every 15 minutes (configurable)
**Log level:** CRITICAL on failure
**Severity:** Critical — privacy/safety violation

**What it means:** A non-DV user query returned a DV (domestic violence) shelter in search results. This is a **privacy/safety violation** — DV shelters must never appear in non-DV search results.

**Investigation:**
1. Check the CRITICAL log for the specific DV shelter ID and tenant
2. Verify RLS policies are active: `SELECT * FROM pg_policies WHERE tablename = 'shelter';`
3. Check the shelter's `dv_shelter` flag: `SELECT id, name, dv_shelter FROM shelter WHERE id = '<id>';`
4. Test the bed search API manually as a non-DV user
5. Review recent deployments or migrations that may have affected RLS

**Resolution:**
- **IMMEDIATE:** If RLS is broken, take the search API offline until fixed
- Verify `fabt_app` role has correct RLS context setting
- Check that `TenantMdcFilter` is setting DV access correctly
- Run the full e2e DV access control test suite
- Post-incident: document root cause and add regression test

**Rollback:** If caused by a recent deployment, revert to the previous version immediately. DV data exposure is a safety incident.

### Monitor 3: Temperature/Surge Gap Detection

**Metric:** `fabt.temperature.surge.gap` (gauge: 1=gap detected, 0=no gap)
**Schedule:** Every hour (configurable via Admin UI)
**Log level:** WARNING
**Default station:** KRDU (Raleigh-Durham, NC)
**Severity:** Medium — potential safety concern in freezing weather

**What it means:** The NOAA API reports ambient temperature below the configured threshold (default 32°F) at the configured city location, but no surge event is active. During freezing weather, unsheltered individuals face hypothermia risk and surge mode should typically be activated.

**Configuration:**
- Temperature threshold: Admin UI → Observability → "Surge activation threshold"
- Polling frequency: Admin UI → Observability → "Temperature polling interval"
- Current status: Admin UI → Observability → Temperature Status section (live display)
- API: `GET /api/v1/monitoring/temperature` returns cached status

**Investigation:**
1. Check the WARNING log for the reported temperature, threshold, and tenant
2. Check the Admin UI Observability tab for current temperature and gap status
3. Verify the NOAA station ID is correct for the configured city
4. Check if a surge was recently deactivated (intentional)
5. Confirm the temperature reading is accurate (cross-reference with weather.gov)

**Resolution:**
- Contact the CoC admin to determine if surge mode should be activated
- If weather is expected to improve shortly, the warning may be informational
- If the threshold needs adjustment for the local climate, update via Admin UI → Observability → Surge activation threshold
- If the NOAA API is returning bad data, check circuit breaker status via `resilience4j_circuitbreaker_state{name="noaa-api"}`

---

## Circuit Breakers

Two Resilience4J circuit breakers protect external API calls.

| Breaker | Target | Window | Failure Threshold | Wait (open) |
|---------|--------|--------|-------------------|-------------|
| `noaa-api` | NOAA Weather API | 10 calls | 50% | 60s |
| `webhook-delivery` | Webhook callback URLs | 10 calls | 50% | 30s |
| `fabt-jwks-endpoint` | Keycloak JWKS | 5 calls | 50% | 10s |

**States:** CLOSED (normal) → OPEN (failures exceeded threshold) → HALF_OPEN (testing recovery)

**Investigation: Circuit breaker OPEN**
1. Check `resilience4j_circuitbreaker_state` in Prometheus/Grafana
2. For `noaa-api`: Check if api.weather.gov is reachable. Check NOAA status page. The monitor gracefully degrades — returns null, skips temperature check.
3. For `webhook-delivery`: Check the callback URL is responding. Check subscription status. Failed deliveries are logged with the error.

**Resolution:** Circuit breakers auto-recover after the wait duration. If the external service is permanently down, the breaker will cycle between OPEN and HALF_OPEN. No manual intervention needed — the application continues to function.

---

## Grafana Dashboard

When running with `--profile observability`, the FABT Operations dashboard is available at http://localhost:3000 (admin/admin).

**Panels:**
- Bed Search Rate — queries per minute by population type
- Bed Search Latency (p99) — 99th percentile response time
- Availability Updates — snapshot creation rate by shelter
- Reservation Lifecycle — create/confirm/cancel/expire rates
- Stale Shelter Count — current gauge value (green/yellow/red thresholds)
- DV Canary Status — PASS/FAIL indicator
- Surge Active — ACTIVE/INACTIVE indicator
- Temperature/Surge Gap — OK/GAP DETECTED indicator
- Webhook Delivery Rate — success/failure rates
- Circuit Breaker State — CLOSED/OPEN/HALF_OPEN for each breaker

**No data showing?** Check time range selector (top right) — set to "Last 15 minutes". Verify Prometheus target is UP at http://localhost:9090/targets.

### DV Referral Dashboard

A separate **FABT DV Referrals** dashboard is provisioned alongside the operations dashboard. It is intentionally separate — DV referral volume patterns are sensitive even in aggregate and may require different Grafana access controls.

For the full DV referral architecture, legal basis (VAWA/FVPSA), and VAWA self-assessment checklist, see [docs/DV-OPAQUE-REFERRAL.md](DV-OPAQUE-REFERRAL.md). For a visual walkthrough, see the [DV Referral Demo](https://ccradle.github.io/findABed/demo/dvindex.html).

**Panels:**
- Referral Request Rate — incoming referral volume
- Acceptance Rate (%) — are shelters accepting? Below 50% warrants investigation
- Avg Response Time — minutes from request to shelter response. Above 2 hours suggests shelters aren't monitoring
- Rejection Rate — rejection volume (normal if shelters are at capacity)
- Expired Rate — high rate means shelters aren't responding before token expiry. **Operational alert threshold: >20% expiry rate**
- Referral Totals — cumulative counts by status

**Investigation: high expiry rate**
1. Check if DV shelter coordinators are assigned and active
2. Verify coordinators have `dvAccess=true` on their user profile
3. Check if the shelter's notification mechanism is working (event bus logs)
4. Consider adjusting `dv_referral_expiry_minutes` in tenant config if 4 hours is too short

---

## Prometheus Queries

| Metric | PromQL |
|--------|--------|
| Bed search rate | `rate(fabt_bed_search_count_total[1m])` |
| Bed search p99 latency | `histogram_quantile(0.99, rate(fabt_bed_search_duration_seconds_bucket[5m]))` |
| Availability update rate | `rate(fabt_availability_update_count_total[1m])` |
| Reservation rate by status | `rate(fabt_reservation_count_total[1m])` |
| Stale shelters | `fabt_shelter_stale_count` |
| DV canary | `fabt_dv_canary_pass` |
| Surge active | `fabt_surge_active` |
| Temperature/surge gap | `fabt_temperature_surge_gap` |
| Webhook success rate | `rate(fabt_webhook_delivery_count_total{status="success"}[1m])` |
| Webhook failure rate | `rate(fabt_webhook_delivery_count_total{status="failure"}[1m])` |
| Circuit breaker state | `resilience4j_circuitbreaker_state` |
| JVM heap used | `jvm_memory_used_bytes{area="heap"}` |
| HikariCP active connections | `hikaricp_connections_active` |
| HTTP request rate | `rate(http_server_requests_seconds_count[1m])` |

---

## Tracing (Jaeger)

**URL:** http://localhost:16686 (dev), production varies

### Viewing traces

1. Service dropdown → `finding-a-bed-tonight`
2. Click **Find Traces**
3. Click any trace to see the span waterfall

### What to look for

- **Service name** should be `finding-a-bed-tonight` (in the `processes` section)
- **Error spans** show in red — typically 401/403 auth failures or 500 server errors
- **Expected errors:** Prometheus scrape attempts on `:8080` without auth produce `AccessDeniedException` traces — these are harmless (Prometheus scrapes `:9091` instead)
- **Slow spans** — look for database queries or external API calls that dominate request latency

### Tracing not working?

1. Is tracing enabled? Check Admin UI → Observability → "OpenTelemetry Tracing" toggle
2. Is the OTLP endpoint correct? Default: `http://localhost:4318/v1/traces`
3. Is the OTel Collector running? Check `docker ps | grep otel`
4. Is Jaeger receiving data? Check `http://localhost:16686/api/services` — should list `finding-a-bed-tonight`

---

## Database

### Connection details

| Environment | Host | Port | Database | App user | Owner user |
|-------------|------|------|----------|----------|------------|
| Dev | localhost | 5432 | fabt | fabt_app | fabt |
| Test | Testcontainers | dynamic | fabt_test | fabt_test | fabt_test |

### Key tables

| Table | Purpose | RLS |
|-------|---------|-----|
| `tenant` | CoC organizations, config JSONB | No |
| `shelter` | Shelter profiles, `dv_shelter` flag | Yes |
| `bed_availability` | Append-only snapshots | Yes |
| `reservation` | Soft-hold lifecycle | Yes |
| `surge_event` | White Flag activations | Yes |
| `subscription` | Webhook subscriptions | No |

### RLS enforcement

Row Level Security prevents DV shelter data from leaking. The `fabt_app` DB role has restricted permissions (no SUPERUSER, DML only). The JDBC connection interceptor sets `fabt.tenant_id` and `fabt.dv_access` on each request.

**Verifying RLS is active:**
```sql
SELECT * FROM pg_policies WHERE tablename IN ('shelter', 'bed_availability', 'reservation', 'surge_event');
```

### Useful queries

```sql
-- Stale shelters (no snapshot in 8+ hours)
SELECT s.id, s.name, MAX(ba.snapshot_ts) as last_snapshot
FROM shelter s LEFT JOIN bed_availability ba ON s.id = ba.shelter_id
GROUP BY s.id, s.name
HAVING MAX(ba.snapshot_ts) < NOW() - INTERVAL '8 hours' OR MAX(ba.snapshot_ts) IS NULL;

-- Active reservations about to expire
SELECT id, shelter_id, expires_at, EXTRACT(EPOCH FROM (expires_at - NOW())) as seconds_remaining
FROM reservation WHERE status = 'HELD' ORDER BY expires_at;

-- Tenant observability config
SELECT id, name, config->'observability' as obs_config FROM tenant;
```

---

## DV Opaque Referral Operations

### Token Expiry

`ReferralTokenService.expireTokens()` runs every 60 seconds. PENDING tokens past their `expires_at` are marked EXPIRED. Default expiry: 240 minutes (4 hours), configurable per tenant via `dv_referral_expiry_minutes` in tenant config JSONB.

To change expiry for a tenant:
```bash
curl -X PUT http://localhost:8080/api/v1/tenants/<id>/observability \
  -H "Authorization: Bearer $TOKEN" \
  -d '{"dv_referral_expiry_minutes": 120}'
```

### Token Purge

`ReferralTokenPurgeService.purgeTerminalTokens()` runs every hour. Hard-deletes tokens in terminal state (ACCEPTED/REJECTED/EXPIRED) older than 24 hours. Monitor via log:
```
Purged N DV referral tokens (terminal state older than 24h)
```

**If purge stops running:** Tokens accumulate but have no security impact (they contain zero PII). Restart the backend to resume. Check for scheduler thread exhaustion in logs.

### RLS Defense-in-Depth (D14)

Every JDBC connection executes `SET ROLE fabt_app` to enforce RLS. Additionally, `ReferralTokenService.createToken()` checks `TenantContext.getDvAccess()` independently. If either layer fails, the other blocks unauthorized DV access.

**Verify RLS is enforcing:** Check backend startup logs for `SET ROLE fabt_app` execution. If RLS is misconfigured, DV shelter data may leak — this is a CRITICAL incident.

### Address Visibility Policy

DV shelter addresses are redacted in API responses based on `dv_address_visibility` in tenant config. Default: `ADMIN_AND_ASSIGNED`. Change via:

```bash
PUT /api/v1/tenants/{id}/dv-address-policy
Header: X-Confirm-Policy-Change: CONFIRM
Body: {"policy": "ADMIN_AND_ASSIGNED"}
```

**This endpoint should NOT be exposed outside the corporate firewall.** Requires PLATFORM_OPERATOR role (post-G-4.4) + `X-Platform-Justification` header (≥10 ASCII chars). Policy changes are logged at WARN level + emit a `PLATFORM_DV_ADDRESS_POLICY_CHANGED` audit_event row + a `platform_admin_access_log` chain entry.

Valid policies: `ADMIN_AND_ASSIGNED` (default), `ADMIN_ONLY`, `ALL_DV_ACCESS`, `NONE`.

---

## HMIS Bridge Operations

### Push Schedule

`HmisPushScheduler` runs every hour. For each tenant with enabled HMIS vendors, it creates outbox entries and processes them. Push frequency per vendor is controlled by `push_interval_hours` in the vendor config.

### Outbox Lifecycle

`PENDING` → `SENT` (success) or `FAILED` (retry) → `DEAD_LETTER` (after 3 failures)

Dead letter entries are visible in the Admin UI (HMIS Export tab) and can be retried manually.

### DV Shelter Data

DV shelter bed counts are **aggregated** before push — individual DV shelter occupancy is never sent to HMIS vendors. This prevents small-n inference that could identify survivors.

The aggregate itself is held back when it is too small to protect anyone: it is sent only when at least 3 DV shelters have beds in it, the combined total is at least 5 beds, and the occupied count is 0 or at least 5. The same rule (`DvAggregatePolicy`) decides the DV row of the HIC and PIT exports and the analytics DV summary. If the preview shows no DV row for a CoC that has DV shelters, this rule is the reason; it is not a fault.

Analytics follows the same rule (#425): the utilization answer never lists a DV shelter, and the capacity totals contain DV beds only for an admin with DV access on a day when the combined figure is publishable. That admin's capacity rows carry `dv_included` to say which.

### Monitoring

- **Grafana HMIS Bridge dashboard** (observability-dependent): push rate, failure rate, latency, circuit breaker state, dead letter count
- **Log search**: `HmisPushService` logs at INFO on success, ERROR on failure

### Investigation: High failure rate

1. Check circuit breaker state in Grafana — is the vendor endpoint down?
2. Check dead letter entries in Admin UI — what error messages?
3. Verify vendor API credentials in tenant config
4. Check vendor's status page for maintenance windows

### Investigation: Dead letters accumulating

1. View dead letter entries in Admin UI (HMIS Export tab)
2. Check error messages — common: authentication failure, rate limit, endpoint not found
3. Fix the root cause (credentials, URL, vendor downtime)
4. Retry via Admin UI or API: `POST /api/v1/hmis/retry/{outboxId}`

---

## Nightly Database Backup (v0.62, #244)

`fabt-db-backup.timer` runs `/opt/fabt/db-backup.sh` at 03:17 UTC: encrypted `pg_dump` + manifest to the OCI bucket `fabt-db-backups` (`prod/YYYY/MM/fabt-<ts>.dump.age` + `.manifest.json`, 14-day lifecycle). Full procedure and the restore paths: `operations/runbooks/restore-from-offsite-backup.md`. Deploy: `oracle-update-notes-v0.62.0.md`.

- **Is it healthy?** `systemctl list-timers fabt-db-backup.timer`; `cat /var/lib/fabt/metrics/backup.prom`; in Prometheus `time() - fabt_backup_last_success_timestamp_seconds` (< 86400 after a normal night).
- **Run one now:** `sudo systemctl start fabt-db-backup.service && journalctl -u fabt-db-backup -n 20`. Last line `[db-backup] … OK fabt-<ts> flyway=<hwm> kek_gen=<n> …`.
- **Alerts:** `FabtBackupStale` (critical, > 36 h), `FabtBackupFailed`, `FabtBackupKekMismatch` (manifest generation ≠ backend generation for a full nightly cycle: run a manual backup after every KEK rotation), `FabtBackupExporterDown` (node-exporter not scraped). `OnFailure=` also posts to ntfy the same night.
- **What is in the bucket:** `sudo rclone --config /etc/fabt/rclone.conf lsf fabt:fabt-db-backups/prod/ --recursive --files-only`. The service user cannot delete; expiry is the lifecycle rule's job.
- **Secrets involved:** none in the unit or the script output. `/etc/fabt/backup.env` holds the PUBLIC age recipient and the ntfy endpoint; `/etc/fabt/rclone.conf` + `/etc/fabt/oci-backup.config` point at the service user's key in `~/fabt-secrets/oci/`. The age identity and the master KEK live in the operator's password manager only.
- **Drill:** quarterly and after every KEK rotation, from the laptop: `scripts/ops/restore-drill.sh --from latest --with-kek --operator <initials>`; ledger `operations/backup-restore-ledger.md`.

---

## Bed Availability Invariants

The `bed_availability` table is the **single source of truth** for bed counts. There is no separate capacity table — `beds_total`, `beds_occupied`, and `beds_on_hold` all live in append-only snapshots.

### The 9 invariants

| ID | Rule | Description |
|----|------|-------------|
| INV-1 | `beds_available >= 0` | Available beds can never be negative |
| INV-2 | `beds_occupied <= beds_total` | Occupied cannot exceed total |
| INV-3 | `beds_on_hold <= (beds_total - beds_occupied)` | Holds cannot exceed remaining capacity |
| INV-4 | `beds_total >= 0` | Total beds cannot be negative |
| INV-5 | `beds_occupied + beds_on_hold <= beds_total` | Combined occupied + held cannot exceed total |
| INV-6 | Confirm does not change available | Confirming a hold converts hold→occupied |
| INV-7 | Cancel increases available by 1 | Cancelling a hold releases the bed |
| INV-8 | Hold decreases available by 1 | Placing a hold reserves a bed |
| INV-9 | `beds_available == beds_total - beds_occupied - beds_on_hold` | The formula always holds |

### Enforcement

- **Server-side**: `AvailabilityService.createSnapshot()` validates INV-1 through INV-5 before writing. Returns 422 on violation.
- **Coordinator hold protection**: PATCH availability cannot reduce `beds_on_hold` below active HELD reservation count.
- **Concurrent holds**: PostgreSQL advisory locks (`pg_advisory_xact_lock`) prevent double-holds on the last bed.
- **UI bounds**: Coordinator dashboard enforces stepper bounds; on-hold is read-only (system-managed).

### Investigation: Wrong available count

1. Check the latest snapshot: `SELECT * FROM bed_availability WHERE shelter_id = '<id>' ORDER BY snapshot_ts DESC LIMIT 5;`
2. Verify `beds_available = beds_total - beds_occupied - beds_on_hold` in the snapshot
3. Check for active held reservations: `SELECT COUNT(*) FROM reservation WHERE shelter_id = '<id>' AND status = 'HELD';`
4. If values don't match, the invariant checker in tests (`AvailabilityInvariantChecker`) can help diagnose

### Drift query (v0.34.0 — bed-hold-integrity)

The canonical smoking-gun query for phantom `beds_on_hold` drift (Issue #102). Run against prod or dev; expect zero rows in a healthy system:

```sql
WITH latest AS (
  SELECT DISTINCT ON (shelter_id, population_type)
    shelter_id, population_type, beds_on_hold, updated_by
  FROM bed_availability
  ORDER BY shelter_id, population_type, snapshot_ts DESC
),
held_counts AS (
  SELECT shelter_id, population_type, COUNT(*)::int AS held_count
  FROM reservation WHERE status = 'HELD'
  GROUP BY shelter_id, population_type
)
SELECT l.shelter_id, l.population_type, l.beds_on_hold, COALESCE(h.held_count, 0), l.updated_by
FROM latest l
LEFT JOIN held_counts h ON h.shelter_id = l.shelter_id AND h.population_type = l.population_type
WHERE l.beds_on_hold <> COALESCE(h.held_count, 0);
```

If this query ever returns rows in production, the reconciliation tasklet (`BedHoldsReconciliationJobConfig`, 5-min cadence) will correct them on the next cycle and write `BED_HOLDS_RECONCILED` audit rows. If the query returns rows AFTER two full reconciliation cycles (> 10 min), investigate the tasklet logs and filter for `bedHoldsReconciliation` lines.

### v0.34.0 post-deploy smoke: coordinator `/manual-hold` curl

The new `POST /api/v1/shelters/{id}/manual-hold` endpoint is gated on shelter assignment for the `COORDINATOR` role. An earlier implementation draft had a `SecurityConfig.java:172` filter rule that excluded `COORDINATOR` from `POST /shelters/**`, which silently 403'd every coordinator call before the controller ran. That bug was caught in the pre-ship smoke and fixed in v0.34.0. The runbook curl below is the regression guard for any future SecurityConfig refactor that narrows the rule again. **Run after every release that touches the bed-hold-integrity paths**; add to the standard `post-deploy-smoke-v0.XX.X.log` sequence.

```bash
# Step 1: Log in as a real coordinator with dv_access=true (dv-coordinator@dev.fabt.org
# on the demo site is the canonical test account).
TOKEN=$(curl -s -X POST -H "Content-Type: application/json" \
  -d '{"email":"dv-coordinator@dev.fabt.org","password":"admin123","tenantSlug":"dev-coc"}' \
  https://findabed.org/api/v1/auth/login | grep -oE '"accessToken":"[^"]*"' | sed 's/"accessToken":"//;s/"$//')

# Step 2: POST to an ASSIGNED DV shelter — expect HTTP 201.
curl -s -w "\nHTTP=%{http_code}\n" -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"populationType":"DV_SURVIVOR","reason":"post-deploy smoke"}' \
  https://findabed.org/api/v1/shelters/d0000000-0000-0000-0000-000000000011/manual-hold

# Expected:
#   {"id":"...","shelterId":"d0000000-...-000011","populationType":"DV_SURVIVOR","status":"HELD",...}
#   HTTP=201

# Step 3 (optional): POST to an UNASSIGNED shelter — expect HTTP 403.
# The 403 must come from the controller's isAssigned branch (proof: the
# fabt_http_access_denied_count_total counter in /actuator/prometheus
# increments by 1 with tag role=ROLE_COORDINATOR). If the counter does NOT
# increment, the rejection came from the filter chain — rollback immediately.
```

If Step 2 returns 403 instead of 201, the SecurityConfig fix has regressed. **Rollback to the previous release immediately and file an incident.** The live demo cannot ship with a broken coordinator path.

---

## Required Environment Variables

Variables marked **prod-required** cause `IllegalStateException` at startup if
unset in a `prod`-profile deployment. Non-prod profiles (dev, test, lite) tolerate
them via documented fallbacks. Set every prod-required var before starting any
v0.41.0+ backend, and persist them in the systemd unit's environment file
(`/etc/systemd/system/fabt-backend.service.d/*.conf`) so they survive reboots.

| Variable | Required | Since | Purpose | Generate / source |
|---|---|---|---|---|
| `FABT_DB_URL` | always | v0.1.0 | JDBC URL for application DB | `jdbc:postgresql://host:5432/fabt` |
| `FABT_DB_OWNER_USER` / `FABT_DB_OWNER_PASSWORD` | always | v0.1.0 | Postgres owner role for Flyway | provisioned at DB setup |
| `FABT_DB_USER` / `FABT_DB_PASSWORD` | always | v0.1.0 | Postgres `fabt_app` role for runtime queries | provisioned at DB setup |
| `FABT_JWT_SECRET` | **prod-required** | v0.1.0 | HMAC-SHA256 key for JWT signing | `openssl rand -base64 64` |
| `FABT_ENCRYPTION_KEY` | **prod-required** | **v0.41.0** | AES-256-GCM key for OAuth2 / HMIS / TOTP / webhook secret encryption at rest | `openssl rand -base64 32` (must be exactly 32 bytes) |

**`FABT_ENCRYPTION_KEY` operator notes (new in v0.41.0):**

- Pre-v0.41.0, `SecretEncryptionService` only WARN-logged when this var was
  missing and degraded silently. Phase 0 of multi-tenant-production-readiness
  hardened the contract: prod profile now throws at startup, refusing to boot.
- The dev-start.sh value `s4FgjCrVQONb65lQmfYHyuvC7AL2VnkVufwB9ZihvlA=` is
  committed to the public repo and is **explicitly rejected** in the prod profile.
- The key is **irrecoverable**. Lose the key, lose access to every encrypted
  secret persisted by the application (OAuth2 client secrets, HMIS API keys,
  TOTP secrets, webhook callback secrets). Back up the value to a separate
  secrets store at the same time you set it on the VM.
- Phase A (next PR after Phase 0) introduces per-tenant DEK derivation via
  HKDF rooted in this key. Rotating the key after Phase A ships requires the
  rotation runbook (link forthcoming as Phase A docs).

### Verify env vars staged for next start

```bash
sudo systemctl show fabt-backend --property=Environment | tr ' ' '\n' | grep ^FABT_
# Must list every prod-required var above; missing var = next start fails.
```

### Where to set new vars

`/etc/systemd/system/fabt-backend.service.d/encryption-key.conf` is the
canonical drop-in for v0.41.0+ secrets. Add new vars here as additional
`Environment=` lines, then `sudo systemctl daemon-reload`. Do NOT edit the
main `fabt-backend.service` file — drop-ins survive package upgrades.

---

## Management Port Security (Production)

The `/actuator/prometheus` endpoint on the main application port (`:8080`) requires JWT authentication — it is **not** `permitAll()`. This is intentional: FABT handles DV shelter data and must not expose business metrics publicly.

### Dev mode (`--observability`)

When started with `./dev-start.sh --observability`, the backend runs actuator endpoints on a **separate management port** (`:9091`). A conditional security config (`ManagementSecurityConfig`) allows unauthenticated access on this port only, so Prometheus can scrape without JWT tokens. The main API on `:8080` remains fully secured.

### Production deployment

In production, the management port **must be secured at the network level**:

1. **Bind to localhost only:**
   ```yaml
   management:
     server:
       port: 9091
       address: 127.0.0.1
   ```
2. **Firewall rules:** Only allow the monitoring stack (Prometheus, internal health checks) to reach port 9091. Block all external access.
3. **Do NOT expose port 9091** in load balancer, reverse proxy, or public DNS.
4. **If using Kubernetes:** Use a `NetworkPolicy` to restrict access to the management port to the monitoring namespace only.

The management port exposes: `/actuator/health`, `/actuator/prometheus`, `/actuator/info`, `/actuator/metrics`. None of these should be reachable from the public internet.

---

## Edge Identity and Origin Lockdown (host)

Introduced by OpenSpec change `edge-identity-and-rate-limits` (2026-11). Ground truth
recorded before the change: host nginx forwarded a Cloudflare edge address as `X-Real-IP`
(no realip configuration); ufw allowed 80/443 from anywhere (the Cloudflare-only iptables
rules in `/etc/iptables/rules.v4` were loaded but shadowed by ufw's chains, zero packets);
the container nginx keyed its rate limiter on the Docker bridge address, one bucket for the
whole site. **ufw is the enforcing firewall layer on this host.**

Tracked sources: `infra/host-nginx/fabt.conf.template` (site file), `scripts/ops/refresh-cloudflare-ranges.sh`
(+ `deploy/systemd/fabt-cloudflare-ranges.*`), `docs/security/cloudflare-settings.md`,
`docs/security/ingress-tenant-binding.md` (client address provenance). Every command below
runs from a **second** SSH session with the first kept open; copy the live files aside first.

### Step 1 (ships with the release): realip + header overwrite, container trust, backend valve

```bash
# A. host nginx: realip include (first run also creates it) and the site file
sudo install -m 755 scripts/ops/refresh-cloudflare-ranges.sh /opt/fabt/refresh-cloudflare-ranges.sh
sudo /opt/fabt/refresh-cloudflare-ranges.sh --no-firewall --dry-run   # fetch + validate only
sudo /opt/fabt/refresh-cloudflare-ranges.sh --no-firewall             # writes /etc/nginx/conf.d/cloudflare-realip.conf, reloads
sudo cp /etc/nginx/sites-available/fabt /root/fabt.site.pre-edge.$(date -u +%Y%m%dT%H%MZ)
# Edit the site file to the template: realip is in conf.d; in BOTH proxy blocks replace
#   X-Forwarded-For $proxy_add_x_forwarded_for  ->  X-Forwarded-For $remote_addr
# add  proxy_set_header CF-Connecting-IP $http_cf_connecting_ip;  and the fabt_host log_format.
# Leave ssl_client_certificate / ssl_verify_client OUT until Step 2.
sudo nginx -t && sudo systemctl reload nginx

# B. prod env (names only; values in ~/fabt-secrets/.env.prod) + compose mapping
#   FABT_NGINX_TRUSTED_PROXY_CIDR=<compose subnet from `docker network inspect`>   (frontend service)
#   FABT_NGINX_LIMIT_REQ_DRY_RUN=on                                                 (frontend service)
#   FABT_TRUSTED_PROXY_CIDR=<same subnet>                                           (backend service)
# Map them in ~/fabt-secrets/docker-compose.prod.yml with ${VAR:?} for the two CIDRs.
# Then the normal release: build both images, compose up --force-recreate frontend backend.
```

Gates (all four, before Step 2):

```bash
docker logs fabt-frontend --since 10m | grep ' lr=' | tail -3        # client addr != 172.x bridge; lr=PASSED
docker logs fabt-backend --since 10m | grep 'Proxy trust:'             # RemoteIpValve installed=true, internal-proxies=<subnet>
# audit rows for platform-operator actions carry the client address (fabt owner, see feedback_rls_hides_dv_data):
docker exec -i finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -c "select ip_address, created_at from audit_events where ip_address is not null order by created_at desc limit 3;"
# platform-operator SSH-tunnel login still works (DemoGuard tunnel path). Forwarded protocol: a request
# that opens a session (e.g. GET /oauth2/authorization/<slug>-google on a tenant with an enabled provider)
# returns Set-Cookie: JSESSIONID=...; Secure. The authorize redirect_uri is NOT a usable signal (the
# controller emits the '{baseUrl}' template unexpanded; pre-existing). Rehearsal Step 8.12 proves both.
```

Start the dry-run evidence file the same day and append daily (the container log is lost on recreate):

```bash
mkdir -p ~/fabt-ops/dry-run
{ date -u; docker logs fabt-frontend --since 24h 2>/dev/null | grep -c 'REJECTED_DRY_RUN';
  docker logs fabt-frontend --since 24h 2>&1 | grep -oE 'by zone "[a-z_]+"' | sort | uniq -c; } >> ~/fabt-ops/dry-run/$(date -u +%F).txt
```

### Step 2 (after Step 1 gates): lock the origin to Cloudflare — executed 2026-12-08

Authenticated Origin Pulls uses **Cloudflare's shared origin-pull certificate** (operator decision Q3,
2026-12-07); nothing is uploaded. Dashboard vocabulary trap: Cloudflare calls the custom-certificate
mode "zone-level" and the shared-certificate mode "global". Enabling "zone-level" without an uploaded
certificate makes Cloudflare present nothing and the origin logs `aop=NONE` forever (observed 2026-12-08).

1. Dashboard: confirm **SSL/TLS mode Full (strict)** and **Always Use HTTPS** (`curl -sI http://findabed.org/`
   returns 301 from the edge). Record in `docs/security/cloudflare-settings.md`.
2. Origin, from SSH session 1 with session 2 idle:
   ```bash
   sudo mkdir -p /etc/nginx/certs
   curl -fsS https://developers.cloudflare.com/ssl/static/authenticated_origin_pull_ca.pem -o /tmp/cf.pem
   openssl x509 -in /tmp/cf.pem -noout -subject -enddate      # CN=origin-pull.cloudflare.net, 2029-11-01
   sudo install -m 644 /tmp/cf.pem /etc/nginx/certs/cloudflare-origin-pull-ca.pem && rm /tmp/cf.pem
   # site file: add after the certbot ssl_dhparam line (see infra/host-nginx/fabt.conf.template):
   #   ssl_client_certificate /etc/nginx/certs/cloudflare-origin-pull-ca.pem;
   #   ssl_verify_client optional;
   # Do NOT insert with a multi-line sed over ssh: the escapes collapse into one commented line
   # and nginx -t still passes. Copy the whole file in (scp) and diff against the backup.
   sudo nginx -t && sudo systemctl reload nginx
   echo | openssl s_client -connect 127.0.0.1:443 -servername findabed.org 2>/dev/null | grep -A1 "Acceptable client certificate CA names"   # origin-pull.cloudflare.net
   ```
3. Dashboard: SSL/TLS → Origin Server → **Authenticated Origin Pulls → On** (global / Cloudflare's certificate).
   Watch `sudo tail -f /var/log/nginx/access.log | grep -o 'aop=[A-Z]*'` flip from `NONE` to `SUCCESS`
   (took about a minute). Then `ssl_verify_client on;`, `nginx -t`, reload. Gate: proxied requests still 200
   with `aop=SUCCESS`; `curl -sk --resolve findabed.org:443:<origin-ip> https://findabed.org/` → 400
   "No required SSL certificate was sent". Two `aop=NONE` lines within a second of the reload are the old
   workers draining pre-reload connections.
4. Firewall, 22/tcp untouched:
   ```bash
   sudo /opt/fabt/refresh-cloudflare-ranges.sh --dry-run        # "ufw: 22 to add"
   sudo /opt/fabt/refresh-cloudflare-ranges.sh                  # adds `allow proto tcp from <range> to any port 80,443 comment cloudflare-ranges`
   sudo ufw --force delete allow 80/tcp && sudo ufw --force delete allow 443/tcp   # removes v4 AND v6 generic rules
   sudo ufw status | grep -vc cloudflare-ranges                  # only 22/tcp (v4+v6) and headers remain
   sudo cp /etc/iptables/rules.v4 /root/rules.v4.pre-step2 && sudo sed -i '/Cloudflare/d' /etc/iptables/rules.v4 && sudo iptables-restore --test /etc/iptables/rules.v4
   # keep the PREROUTING drops for 8080/8081; the live shadowed rules disappear at the next reboot
   ```
5. Timer: `cp deploy/systemd/fabt-cloudflare-ranges.* /etc/systemd/system/`, install
   `deploy/systemd/fabt-cloudflare-ranges.env.example` as `/etc/fabt/cloudflare-ranges.env` (mode 640) and
   fill `FABT_ALERT_NTFY_URL`/`FABT_ALERT_NTFY_TOPIC` from `.env.prod` **by name** (grep the two lines into the
   file; never print them), `systemctl daemon-reload && systemctl enable --now fabt-cloudflare-ranges.timer`,
   `systemctl start fabt-cloudflare-ranges.service` once, `journalctl -u fabt-cloudflare-ranges -n 3`.

Gates: from the laptop, `curl -sS --connect-timeout 6 https://<origin-ip>/` **times out** (exit 28) while
`curl -sS https://findabed.org/api/v1/version` is 200; `sudo certbot renew --dry-run` → "all simulated renewals
succeeded" (slow, ~3 min; run it in the background); `systemctl list-timers certbot.timer fabt-cloudflare-ranges.timer`;
0 alerts, 0 backend ERROR lines; smoke 18/18 from the laptop.

Rollback: `ssl_verify_client off` + reload; disable AOP in the dashboard; `sudo ufw allow 80/tcp && sudo ufw allow 443/tcp`;
restore `/root/fabt.site.pre-aop`.

Daily dry-run evidence is automated: cron `50 23 * * * ~/fabt-ops/dry-run-snapshot.sh`
(`scripts/ops/dry-run-snapshot.sh`) appends to `~/fabt-ops/dry-run/<date>.txt`.

### Step 3 (after the dry-run exit criterion): enforce the zones

Exit criterion: three business days plus two prod smoke runs with zero `REJECTED_DRY_RUN` lines
carrying `bearer=1`; anonymous rejections of scanner paths (401/404) are expected; everything
else is reviewed and either explained or the rate variable adjusted. Then, in `.env.prod`:
`FABT_NGINX_LIMIT_REQ_DRY_RUN=off` (and any tuned `FABT_NGINX_RATE_*`/`BURST_*`), followed by
`docker compose ... up -d --force-recreate frontend` (no image rebuild). Rehearsal Step 8.12 must
be green within 72 h before; two prod smoke runs with the 429 guard green after. Record the date and
the dry-run file reviewed in the release notes.

Limiter signals until #220 ships an nginx exporter: access log `lr=` field and
`docker logs fabt-frontend 2>&1 | grep -E 'limiting requests|delaying request'` (zone attribution).

## Rate Limiting and Login Throttling (Authentication Endpoints)

Three layers sit in front of a tenant password login (v0.60.0, `auth-brute-force-and-refresh-rotation`;
full description in `docs/security/authentication-controls.md`):

1. **Container nginx `auth_ip` zone** (edge change, v0.59): per-address request rate on `/api/v1/auth/*`,
   answered before the backend. Signals: access-log `lr=` field, `by zone "auth_ip"` in the error log.
2. **bucket4j volumetric backstop** on `/api/v1/auth/(login|refresh)`: **20 failures per minute and 100 per
   hour per true client address** (`getRemoteAddr()` after the RemoteIpValve; the minute window uses
   interval refill since v0.63.0, so a slow attacker at one failure every 3 s is still cut off at 20), consumed only on 4xx/5xx
   responses so successful logins never count. Rejection is `429` with the JSON `rate_limited` body,
   `Retry-After: 60` and `X-Rate-Limit-Retry-After-Seconds`. Forgot-password (3/h), verify-totp (20/15 min)
   and platform login (5/15 min) keep their own all-attempts filters.
3. **Per-account throttle** (`app_user.failed_login_count`): from the 5th consecutive wrong password the
   account enters a cooldown of `min(5 s × 2^(n−5), 15 min)`; at 100 the password path is disabled for 24 h.
   Every refusal is the same `401 {"message":"Invalid credentials"}`; nothing per-account ever returns 429.

### Enablement (bucket4j)

| Setting | Effect |
|---|---|
| `FABT_BUCKET4J_ENABLED=true` in `.env.prod` + mapped in the prod compose `environment:` block | backstop active (prod) |
| unset / `false` (dev, CI, `lite` default) | backstop off; the per-account throttle and the nginx zone stay active |

The backend logs one line at startup: `Rate-limit backstop: bucket4j ACTIVE (...)` or `... INACTIVE`. The kill
switch is unsetting the variable and `--force-recreate backend`. Rehearsal Step 8.2 asserts the variable reaches
the container; Step 8.15 drives 21 failures from one forged address and expects the 21st to be a 429.

### Verify after deployment

- 25 correct logins from one address are all `200` (successes consume nothing).
- 21 wrong-password attempts for a **non-existent** email from one address: 20 × `401`, then `429` with
  `Retry-After: 60`. A different address is still `401`.
- For the per-account throttle use a disposable demo user, never a seed account: 5 wrong passwords, then the
  correct one inside 5 s is still `401`; an admin reset restores access. Audit rows `LOGIN_COOLDOWN_STARTED`
  carry the client address (query as the database owner with the tenant GUC bound).

### Adjusting thresholds

Per-account values are the `fabt.auth.throttle.*` properties (`start-after`, `base`, `cap`, `ceiling`,
`disable-window`) in `application.yml`; the backstop bandwidths are the two `rate-limits[0].bandwidths` entries
of the `rate-limit-login` filter. `post-execute-condition` must stay on the rate-limit entry (at filter level the
starter ignores it and successes would consume tokens). For a shared NAT address the 20/min budget already
excludes successes; raise it only with evidence from `bucket4j_summary_rejected` and the access log.

### Monitoring

- Counters: `fabt_auth_login_attempts_count_total{tenant,outcome}`, `fabt_auth_login_cooldown_count_total{tenant}`,
  `fabt_auth_password_auth_disabled_count_total`, `fabt_auth_refresh_reuse_count_total`, `bucket4j_summary_rejected`.
- Alerts: `FabtLoginCooldownSpike` (many accounts entering cooldown on one tenant, with an attempts floor) and
  `FabtRefreshTokenReuse` (a consumed refresh token replayed after the 10 s leeway; fires by design during the
  deploy gate probe). Triage in `docs/security/alertmanager-triage-runbook.md`.

### Cache behavior

bucket4j state lives in an in-memory JCache cache (`rate-limit-login`) and is lost on restart, which is acceptable
for a backstop. The per-account throttle state is in the database and survives restarts.

### Refresh-token rotation (v0.60.0)

`POST /api/v1/auth/refresh` consumes the presented token and returns a successor; a replay within 10 s returns the
same successor, a later replay revokes the whole family (`REFRESH_TOKEN_REUSE_DETECTED`). `POST /api/v1/auth/logout`
revokes the family (always `204`). Tokens issued before `FABT_AUTH_REFRESH_ENROL_BEFORE` (set to the deploy time on
prod) are enrolled on first use, so the deploy itself signs nobody out. Expired rows are pruned daily.

## OAuth2 / Keycloak Troubleshooting

### IdP outage — graceful degradation behavior

If an OAuth2 identity provider (Keycloak, Google, Microsoft) goes down:

- **Password-authenticated users continue working.** Local JWT validation uses HMAC-SHA256 with `FABT_JWT_SECRET`. No dependency on any external IdP or JWKS endpoint.
- **SSO users are locked out** until the IdP recovers. The JWKS circuit breaker (`fabt-jwks-endpoint`) opens after repeated failures, and SSO token validation fails.
- **Existing SSO sessions continue** until their JWT expires (default 15 min in production). The token is self-contained — validation only needs the cached JWKS key, not a live IdP connection.

The two authentication paths are architecturally independent:

| Path | Mechanism | External dependency |
|------|-----------|-------------------|
| Password login | `JwtAuthenticationFilter` → `JwtService.validateToken()` (HMAC-SHA256) | None |
| SSO login | `JwtDecoderConfig` → `NimbusJwtDecoder` (RSA via JWKS) | IdP JWKS endpoint |

**During a White Flag surge event with an IdP outage:** All accounts provisioned with password login continue working. Recommendation: ensure at least one COC_ADMIN account per tenant has password login as a fallback for emergencies.

### All authenticated endpoints return 401 after restart
**Symptom:** Every API call returns 401, but Keycloak is running and tokens look valid.
**Cause:** JWKS circuit breaker opened during startup because Keycloak realm wasn't ready when the backend started (Portfolio Lesson 37).
**Investigation:**
1. Check `resilience4j_circuitbreaker_state{name="fabt-jwks-endpoint"}` — if OPEN, this is the issue
2. Check startup logs for "JWKS warmup" messages
3. Verify Keycloak realm is ready: `curl http://localhost:8180/realms/fabt-dev/.well-known/openid-configuration`

**Resolution:** The circuit breaker has `automatic-transition-from-open-to-half-open-enabled: true`, so it will self-recover after 10 seconds. If it doesn't, restart the backend after Keycloak is fully ready.

### "No account found" error on OAuth2 login
**Symptom:** User authenticates with Google/Microsoft successfully but gets rejected.
**Cause:** Closed registration — user's email doesn't match any pre-provisioned account in the tenant.
**Resolution:** CoC admin must create the user account first (Admin Panel → Users → Create User with matching email). Then the OAuth2 login will auto-link.

### SSO buttons don't appear on login page
**Symptom:** Login page shows only email/password, no "Sign in with Google" buttons.
**Investigation:**
1. Check if providers are configured: `GET /api/v1/tenants/{slug}/oauth2-providers/public`
2. Check if the tenant slug is entered correctly on the login page
3. Check if the provider is enabled (may have been disabled by admin)

### Token issuer mismatch
**Symptom:** JWT validation fails with "Invalid issuer" after Docker Compose restart.
**Cause:** `KC_HOSTNAME_URL` not set — Keycloak issues tokens with different `iss` depending on how it's accessed (localhost vs container name). Portfolio Lesson 61.
**Resolution:** Ensure `KC_HOSTNAME_URL: http://keycloak:8080` is set in docker-compose.yml.

---

## Test Data Reset Endpoint

> **PRODUCTION SAFETY: This endpoint does not exist in production.** It is gated by `@Profile("dev | test")` — the Spring bean is not created unless the profile is active. The `dev` profile is only activated by `dev-start.sh`. Production uses `lite` only.

`DELETE /api/v1/test/reset` cleans up transient E2E test data:
- Deletes all `referral_token` rows
- Cancels all `HELD` reservations
- Deletes test-created shelters (names matching `E2E Test*`, `Invariant Test*`, etc.)

**Three safeguards:**
1. `@Profile("dev | test")` — bean doesn't exist in production
2. `PLATFORM_OPERATOR` role required (post-G-4.4 — was PLATFORM_ADMIN pre-v0.53)
3. `X-Confirm-Reset: DESTROY` header required

**If this endpoint responds in an environment where it shouldn't:** The Spring profile configuration is wrong. Check `SPRING_PROFILES_ACTIVE` — it should NOT include `dev` or `test` in production.

---

## CoC Analytics Operations

### Pre-Aggregation Schedule
The `dailyAggregation` Spring Batch job runs at 3 AM by default. It reads `bed_availability` snapshots for the previous day, computes utilization metrics, and upserts to `daily_utilization_summary`. Analytics dashboard queries hit the summary table (365 rows/shelter/year) instead of raw snapshots (1,460+/shelter/year).

**Cron default:** `0 0 3 * * *` — configurable via Admin UI or tenant config JSONB `batch_schedules.dailyAggregation.cron`.

### Batch Job Monitoring
Spring Batch execution metadata is stored in `BATCH_JOB_EXECUTION`, `BATCH_STEP_EXECUTION`, etc. (V24 migration). View from Admin UI → Analytics → Batch Jobs, or query directly:
```sql
SELECT job_name, status, start_time, end_time FROM batch_job_execution ORDER BY start_time DESC LIMIT 10;
```

**Grafana panels:** `FABT — CoC Analytics` dashboard includes batch job success/failure rate and duration trends.

### Connection Pool Tuning
Analytics queries run on a separate HikariCP pool (`analytics-pool`, max 3 connections, read-only, 30s statement_timeout, 256MB work_mem). OLTP pool (10 connections) is unaffected.

**Verify pool separation:**
```
SELECT pool_name, active_connections, idle_connections FROM pg_stat_activity WHERE application_name LIKE 'analytics%';
```

**If analytics queries are slow:** Check `pg_stat_activity` for long-running analytics queries. The 30s statement_timeout kills runaway queries automatically.

### HIC/PIT Generation
One-click CSV export from Admin UI → Analytics → HIC/PIT Export. Also available via API:
```
GET /api/v1/analytics/hic?date=2026-01-29  (returns CSV)
GET /api/v1/analytics/pit?date=2026-01-29  (returns CSV)
```

### DV Suppression Rules (Design D18)
DV aggregate data is suppressed when:
1. Fewer than 3 distinct DV shelters exist in the CoC (prevents "aggregate = individual")
2. Total DV beds < 5 (minimum cell size)

Applied to: analytics DV summary endpoint, HMIS push (HmisTransformer), HIC export, PIT export. When suppressed, DV data is omitted entirely — no partial data.

### HMIS Push (Spring Batch)
The `hmisPush` batch job replaced the old `@Scheduled` hourly push. Default cron: `0 0 */6 * * *` (every 6 hours). Business logic unchanged (outbox pattern, 3 retries, dead letter). Execution history visible in Admin UI → Batch Jobs.

### Batch job history
Finished runs are stored in the `batch_*` tables and survive a restart. A nightly task at 03:40 server time deletes runs older than 30 days (`FABT_BATCH_HISTORY_RETENTION_DAYS`) and always keeps each job's latest run. From the Spring Boot 4 migration until #299 was fixed, runs were kept in memory only, so there is no history for that period.

### Bed Search Demand Logging
Every bed search is logged to `bed_search_log`. Zero-result searches increment the `fabt_search_zero_results_total` Micrometer counter. This data feeds the demand analytics and Grafana zero-result rate panel.

---

## Password Management

### Self-Service Password Change
Users change their own password via `PUT /api/v1/auth/password`. Requires current password. Minimum 12 characters (NIST 800-63B). On success, all existing JWT tokens for that user are invalidated (`password_changed_at` timestamp checked against token `iat`). The user is redirected to login.

SSO-only users (no local `password_hash`) receive 409 Conflict. The "Change Password" button appears in the header for all users; the error is shown if they attempt it.

Rate limited: 5 attempts per 15 minutes per IP (`rate-limit-password-change` bucket).

### Admin-Initiated Password Reset
Admins reset passwords via `POST /api/v1/users/{id}/reset-password`. Requires COC_ADMIN or PLATFORM_ADMIN role. Same-tenant enforcement — admin cannot reset passwords for users in other tenants (returns 404). Same password strength validation and JWT invalidation.

Rate limited: 10 attempts per 15 minutes per IP (`rate-limit-admin-reset` bucket).

### Monitoring Suspicious Activity
- `fabt.auth.password_change.count{outcome=wrong_password}` — high rate may indicate brute force attempt against a known user
- `fabt.auth.password_reset.count` — high count in a short window from a single admin suggests compromised admin credentials
- `fabt.auth.token_invalidated.count{reason=admin_reset}` — unexpected spikes warrant investigation

### Investigation: All users suddenly logged out
**Symptom:** Multiple users reporting forced re-login simultaneously
**Cause:** If an admin mass-reset passwords, `password_changed_at` timestamps invalidate all prior tokens
**Resolution:** Check `fabt.auth.password_reset.count` and `fabt.auth.token_invalidated.count` metrics. Review `password_changed_at` timestamps: `SELECT email, password_changed_at FROM app_user WHERE password_changed_at > NOW() - INTERVAL '1 hour' ORDER BY password_changed_at DESC;`

## Common Issues

### Webhook delivery failures
**Symptom:** `fabt.webhook.delivery.count{status="failure"}` increasing
**Cause:** Callback URL unreachable, SSL certificate issues, slow endpoint exceeding the read timeout, or 410 Gone (permanent deactivation).
**Resolution:** Check subscription callback URLs. 410 responses auto-deactivate the subscription. Other failures are retried automatically by resilience4j (3 attempts, exponential backoff 1s × 3 — see `webhook-delivery` retry config in `application.yml`); after 5 consecutive failures the subscription is auto-disabled and `subscription.status` becomes `DEACTIVATED`. The admin can re-enable via `PATCH /api/v1/subscriptions/{id}/status` (resets the failure counter).

**If a partner reports timeouts on a slow callback endpoint:**
The default read timeout is 30 seconds (10s connect + 30s read). For partners with legitimately slow endpoints, override per-deployment via env vars:

```bash
FABT_WEBHOOK_CONNECT_TIMEOUT_SECONDS=10   # default 10
FABT_WEBHOOK_READ_TIMEOUT_SECONDS=60      # default 30 — bump for slow partners
```

These map to `fabt.webhook.connect-timeout-seconds` and `fabt.webhook.read-timeout-seconds`. Setting the read timeout too high can starve the virtual-thread pool under load, so prefer fixing the partner's endpoint when possible.

**Webhook delivery test:** use `POST /api/v1/subscriptions/{id}/test` to send a synthetic event to a subscription's callback URL. The response includes the actual status code, response time, and (truncated, redacted) body. This is the right way to verify a subscription is wired correctly without waiting for a real domain event.

### Reservation expiry not firing
**Symptom:** Reservations stuck in HELD status past their `expires_at` time
**Cause:** `ReservationExpiryService` @Scheduled task may have stopped (thread pool exhaustion) or backend restarted
**Resolution:** Check if the backend is running. Expired reservations will be cleaned up on next scheduled run (every 30s). Verify with: `SELECT * FROM reservation WHERE status = 'HELD' AND expires_at < NOW();`

### High bed search latency
**Symptom:** `fabt_bed_search_duration_seconds` p99 > 500ms
**Cause:** Cache miss (first request after eviction), large tenant with many shelters, PostgreSQL under load
**Resolution:** Check cache hit rate. Check `hikaricp_connections_active` for pool saturation. Check PostgreSQL `pg_stat_activity` for long-running queries.

### JWT token expiry in tests
**Symptom:** Playwright/Karate tests fail with 401 after running for 15+ minutes
**Cause:** Access tokens have 15-minute lifespan. Cached auth state file contains expired token.
**Resolution:** The auth fixture (`auth.fixture.ts`) checks JWT expiry and re-authenticates automatically. If stale state persists, delete `e2e/playwright/auth/` directory. See Portfolio Lesson 42.

---

## User Deactivation

### Procedure
1. Admin navigates to Administration → Users tab
2. Clicks "Edit" on the user row → drawer opens
3. Clicks "Deactivate" → confirmation dialog appears
4. Confirms → user status set to DEACTIVATED

### What happens on deactivation
- `token_version` incremented → all existing JWTs immediately rejected
- SSE notification stream disconnected (if connected)
- Login attempts return "Account deactivated. Contact your administrator."
- Audit event recorded: action=USER_DEACTIVATED, actor, timestamp, IP

### Reactivation
- Same flow: Edit → "Reactivate" button (green, replaces Deactivate)
- `token_version` incremented again → user must log in fresh
- Audit event recorded: action=USER_REACTIVATED

### JWT invalidation troubleshooting
**Symptom:** User reports "still logged in" after role change or deactivation
**Cause:** JWT claims cache (Caffeine, 30s TTL) may hold stale claims
**Resolution:** Token version check runs on every request. Maximum delay is the cache TTL (30s). If the user's client doesn't refresh within 30s, force-expire by incrementing `token_version` again.

---

## SSE Notifications

### Architecture
- Endpoint: `GET /api/v1/notifications/stream` with `Authorization: Bearer <jwt>` (Server-Sent Events; the `?token=` form was removed)
- One `SseEmitter` per authenticated user, stored in `ConcurrentHashMap<UUID, SseEmitter>`
- Virtual threads handle long-lived connections — no thread pool sizing concern
- Keepalive: SSE comment sent every 30 seconds to prevent proxy/LB idle timeout
- Emitter timeout: 5 minutes. Client `EventSource` auto-reconnects with `retry: 5000ms`

### Metrics
| Metric | Type | Description |
|--------|------|-------------|
| `fabt_sse_connections_active` | Gauge | Current number of connected SSE clients |
| `fabt_sse_events_sent_count_total` | Counter (tag: eventType) | Total SSE events pushed to clients |

### Expected connection count
- One SSE connection per authenticated browser tab
- In a typical CoC deployment (10-50 concurrent users), expect 10-50 active connections
- Connections are cleaned up on timeout (5 min), disconnect, or error

### Troubleshooting

#### SSE connections accumulating
**Symptom:** `fabt_sse_connections_active` climbing without plateau
**Cause:** Emitter cleanup callbacks not firing (Spring #33421/#33340), client reconnecting without closing old connection
**Resolution:** Check for `SseEmitter` error logs. The `NotificationService` registers `onCompletion`/`onTimeout`/`onError` callbacks. If connections accumulate, restart the service — emitters are in-memory and will be re-established by clients.

#### Proxy blocking SSE
**Symptom:** SSE connection opens but no events received, or connection drops immediately
**Cause:** Reverse proxy (nginx, CloudFlare) buffering responses or closing idle connections
**Resolution:** Ensure proxy config disables buffering for the SSE path:
- nginx: `proxy_buffering off;` and `proxy_read_timeout 3600;` for `/api/v1/notifications/stream`
- CloudFlare: disable "Rocket Loader" and response buffering for the SSE path

#### Keepalive not preventing disconnects
**Symptom:** SSE connections drop every 60-90 seconds despite 30s keepalive
**Cause:** Proxy idle timeout is shorter than keepalive interval, or keepalive failing silently
**Resolution:** Check for keepalive errors in logs (`"Keepalive failed for user"`). Verify proxy idle timeout is > 30 seconds.

---

## Disclosures

### v0.32.3 notification-bell accept/reject render bug (fixed 2026-04-11)

**What the bug did.** Between the v0.31.0 deploy (around 2026-04-08) and the v0.32.3 hotfix deploy (2026-04-11), every user who logged into findabed.org and opened the notification bell saw **"A shelter rejected your referral"** as the text for every persisted `dv-referral.responded` notification — regardless of whether the shelter had actually accepted or rejected. The backend correctly recorded the status; the frontend rendered the wrong text because it was reading a field on the wrong shape of the notification row. Live SSE push notifications received during an active session were unaffected — the bug only manifested for notifications loaded from the database after a fresh login.

The secondary effect: on the same version range, persistent `availability.updated` notifications displayed without a shelter name (just "A shelter updated availability" with no attribution), because of the same payload-shape bug in a sibling render path.

**Who is at risk of a broken mental model.** This is the demo site with synthetic data — no real survivors are involved. But:

- **Trainers** (Devon Kessler persona, real external trainers) who walked cohorts through the DV referral flow during this window may have shown the wrong text to learners.
- **Funders and board members** who did a self-guided tour of the demo to understand the program may have believed the system was rejecting referrals that were actually accepted.
- **Onboarding CoC admins** and **partner organization leads** who were evaluating FABT during this window may have formed the wrong impression of how the workflow reports outcomes.

**Disclosure template for trainers.** If you trained anyone between 2026-04-08 and the v0.32.3 deploy, a short email is recommended. Suggested copy:

> Subject: Quick correction on the DV referral notifications you saw in training
>
> Hi [name],
>
> A small visual bug in the demo site made every "shelter responded" notification display as "rejected" even when the referral was actually accepted. I wanted to flag this directly because you saw the notification bell during our session on [date] and the text did not match what the system actually did.
>
> The backend was always recording the correct outcome. The notification bell in the demo UI was rendering the wrong text for any notification loaded after a fresh login. This has been fixed today (v0.32.3). If you log in again, you will see the correct "A shelter accepted your referral" text for accepted referrals.
>
> Sorry for the confusion. Happy to do a quick re-run of the flow if that would help.
>
> [your name]

**What NOT to do.** Do not publish a broad public notice — this is a demo, no real survivors were affected, and a broad notice would overclaim the incident's scope. A targeted email to the specific people who were trained during the window is the right blast radius.

**Tracking.** This disclosure note is the operational record of the incident. The CHANGELOG entry for v0.32.3 has the technical details (affected versions, bug introduction commit, fix mechanism). The commit `8ebb666` is the code-level bisection point. No postmortem document is required beyond these two artifacts for a demo-site visual bug.

---

### v0.34.0 coordinator `/manual-hold` endpoint unavailable on bugfix branch (fixed 2026-04-11)

**What the bug was.** During development of the bed-hold-integrity change (Issue #102 RCA), the new `POST /api/v1/shelters/{id}/manual-hold` endpoint was unreachable for `COORDINATOR`-role users due to a `SecurityConfig.java:172` filter rule that excluded `COORDINATOR` from `POST /shelters/**`. Every coordinator call was silently 403'd at the Spring Security filter chain, before the controller's `@PreAuthorize` or `CoordinatorAssignmentRepository.isAssigned` check could run. The integration test gave a false pass because the test-level `coordinator_not_assigned_to_shelter_403` expectation matched the filter-level 403 response (both returned the same JSON shape). The IMPLEMENTATION-NOTES documented this initially as a "test infrastructure wrinkle" — that framing was wrong; it was a production bug that would have silently 403'd every real coordinator in every real-tenant deployment.

**What we did wrong during development.** The `OfflineHoldEndpointTest.coordinator_creates_offline_hold_succeeds` test was originally written to use `cocAdminHeaders()` as a workaround for the "test infra wrinkle" — which meant the production-path coverage for the COORDINATOR role didn't exist in the gating test suite. That's how the bug slipped through 517/517 green tests.

**Who is at risk of a broken mental model.** Nobody on the live findabed.org demo: this bug was caught during pre-ship smoke testing on the `bugfix/issue-102-phantom-beds-on-hold` branch and never deployed. The coordinator path has been production-validated at 2026-04-11 22:21 UTC against the new v0.34.0 code. **But** — if any coordinator was trained or onboarded on `/manual-hold` between the `bugfix/issue-102-phantom-beds-on-hold` branch being merged and v0.34.0 deploying — the window during which the feature existed in source control but hadn't been fixed — that's the population to flag. Probably zero people, but the discipline is the disclosure.

**Disclosure template for trainers / operators.** If you demonstrated the new coordinator `/manual-hold` flow between [date the feature was merged to main] and the v0.34.0 deploy, and any coordinator saw a 403 error, suggested email copy:

> Subject: Quick note on the manual offline hold feature you saw in our last session
>
> Hi [name],
>
> During the demo, you may have seen a "Insufficient permissions" error when I tried to show the coordinator path for creating a manual offline hold. That was a real bug in the draft code of our v0.34.0 release — the filter chain for that endpoint was rejecting coordinator accounts even when they had a valid shelter assignment.
>
> The bug was caught in our pre-ship smoke test and is now fixed. As of the v0.34.0 deploy, a coordinator assigned to a shelter can create an offline hold for that shelter via the POST /api/v1/shelters/{id}/manual-hold endpoint. The demo flow I walked you through is now the real production flow.
>
> Happy to do a quick re-run of the manual hold creation if it would help solidify what the feature actually does.
>
> [your name]

**Regression guard.** The post-deploy smoke test in the "Bed Availability Invariants → v0.34.0 post-deploy smoke" section of this runbook exists to catch any future SecurityConfig narrowing that reintroduces this bug. It is non-optional and should be added to the standard post-deploy smoke sequence. The `OfflineHoldEndpointTest.coordinator_creates_offline_hold_succeeds_when_assigned` test exists in the v0.34.0 backend test suite with an assertion on the `fabt.http.access_denied.count` counter to distinguish a filter-level 403 from a controller-level 403 — this is the test-suite-level regression guard for the same bug class.

**Tracking.** CHANGELOG v0.34.0 entry has the technical details. `SecurityConfig.java:172` is the code-level fix location. `openspec/changes/bed-hold-integrity/IMPLEMENTATION-NOTES.md` § A has the full RCA narrative. No postmortem document is required — the fix shipped in the same change as the feature.

---

## v0.39 Deploy — Issue #106 Phases 1–4 combined release

**Scope.** v0.39 is the first deployment to findabed.org to carry any of Issue #106 (notification deep-linking). Because Phases 1, 2, and 3 were merged to main between v0.38.0 and v0.39.0 without intermediate deploys, ALL four phases ship together. This is the largest user-visible delta since v0.21 (shelter-edit).

**Schema changes.** One migration lands: `V55__referral_token_pending_created_at_idx.sql` — a partial index `(created_at ASC) WHERE status='PENDING'` on `referral_token`. Uses `CREATE INDEX IF NOT EXISTS` so it is idempotent; on clean environments Flyway applies and records it, on environments where a DBA manually pre-created the index during the 16.1.5 perf probe the `IF NOT EXISTS` is a no-op. Non-concurrent CREATE INDEX (Flyway wraps in a transaction); build time is seconds even at NYC pilot scale.

**User-visible changes operators should expect reports about.**

| Behavior | Before v0.39 | After v0.39 |
|---|---|---|
| Clicking a notification in the bell | URL stayed at `/coordinator`; referral was NOT auto-expanded | Deep-links to the specific referral row (coordinator) / escalation modal (admin) / `/outreach/my-holds` row (outreach) |
| `CoordinatorReferralBanner` click | Opened the alphabetically-first DV shelter regardless of where the pending referral lived (the **Harbor House genesis gap** that motivated this entire change) | Navigates to `/coordinator?referralId=<firstPending>` via the count endpoint's routing hint — specific shelter, specific row |
| Notification bell visuals | Two states (unread, read) | Three states (unread, read-but-not-acted, acted) with ✓ icon on acted rows |
| "Hide acted" filter | Did not exist | New toggle in bell header; preference persisted to `localStorage` |
| Outreach worker nav | No dedicated "past holds" view | NEW top-nav entry "My Past Holds" at `/outreach/my-holds` — HELD + terminal holds with status-specific actions |
| `SHELTER_DEACTIVATED` / `HOLD_CANCELLED_SHELTER_DEACTIVATED` / `referral.reassigned` notifications | Rendered as `"notifications.unknown"` | Render human-readable copy |
| `CriticalNotificationBanner` | Red banner with count, no actionable CTA for coordinators | New "Review N pending escalations" CTA for admins; coordinators get a one-click path to their oldest CRITICAL referral |
| `CriticalNotificationBanner` transition from 0 to ≥1 CRITICAL | Threw `Minified React error #310` and blanked the page (rules-of-hooks violation — useMemo after early return) | Fixed |
| Cross-tenant access on `/api/v1/dv-referrals/{id}` and `accept`/`reject` | dv-access coordinator in Tenant A could read/accept/reject Tenant B referrals by UUID | Returns 404 (not 403 — no existence leak) — tasks 8.5/8.6 hardening |

**Build prerequisites (per `feedback_deploy_old_jars.md` + `feedback_deploy_checklist_v031.md`).** Always use `mvn clean package` — never incremental — to prevent stale JARs on the VM. Always build the Docker image with `--no-cache` so layer cache does not serve an old JAR. Unlike v0.34 (backend-only), **the frontend MUST also be rebuilt** for v0.39 — ~50+ frontend files changed across bell, banner, deep-link hooks, My Past Holds, and Carbon-token contrast fixes. See `docs/oracle-update-notes-v0.39.0.md` for the full deploy sequence.

**v0.39 post-deploy smoke sequence.** Run after every deployment of v0.39.x or later. Tee to `logs/post-deploy-smoke-v0.XX.X.log` per established pattern.

```bash
# 1. Version endpoint returns v0.39
curl -s https://findabed.org/api/v1/version
# expected: {"version":"0.39..."}

# 2. Flyway recorded V55 (run from VM via docker exec)
docker exec -i finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -c \
  "SELECT version, description, success FROM flyway_schema_history WHERE version = '55';"
# expected: one row, description='referral token pending created at idx', success=t

# 3. The partial index exists with the correct shape
docker exec -i finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -c \
  "\d idx_referral_token_pending_created_at"
# expected: btree on (created_at) WHERE status='PENDING'

# 4. Planner actually uses the new index (Sam's gate)
docker exec -i finding-a-bed-tonight-postgres-1 psql -U fabt -d fabt -c "
EXPLAIN ANALYZE
  SELECT * FROM referral_token
  WHERE shelter_id = ANY(ARRAY[
    (SELECT id FROM shelter WHERE dv_shelter = TRUE LIMIT 1)
  ])
    AND status = 'PENDING'
  ORDER BY created_at ASC LIMIT 1;
"
# expected: plan includes 'Index Scan using idx_referral_token_pending_created_at'
# failure mode: 'Seq Scan on referral_token' — stats are cold. Remediate with:
#   docker exec ... psql ... -c "ANALYZE referral_token;"

# 5. Count-endpoint response shape (firstPending field MUST be present — null or object)
TOKEN=$(curl -s -X POST https://findabed.org/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"tenantSlug":"dev-coc","email":"dv-coordinator@dev.fabt.org","password":"admin123"}' \
  | jq -r .accessToken)
curl -s -H "Authorization: Bearer $TOKEN" https://findabed.org/api/v1/dv-referrals/pending/count | jq .
# expected: {"count": N, "firstPending": {"referralId":"...","shelterId":"..."} | null}
# Critical: the firstPending key MUST be present (null or object) — not omitted.

# 6. Cross-tenant 404 live probe (Casey's security gate for findByIdOrThrow hardening)
curl -s -H "Authorization: Bearer $TOKEN" \
  -o /dev/null -w "%{http_code}\n" \
  https://findabed.org/api/v1/dv-referrals/00000000-0000-0000-0000-000000000000
# expected: 404 (not 403, not 200). Confirms findByIdAndTenantId is active.
# failure mode: any other status → rollback immediately and reopen tasks 8.5/8.6.

# 7. Metrics registered in Prometheus scrape
# on the server: the metrics address is not public
curl -s http://localhost:9091/actuator/prometheus | grep -E "fabt_notification_(deeplink_click|time_to_action|stale_referral)" | head
# expected: at least one matching metric line per metric name.
# NOTE (Micrometer lazy registration): if this returns empty, the metrics have
# not yet been emitted. Fire one bell-click in the manual UI section below,
# then re-run this grep. Metrics appear on first emission.
```

**Manual UI verification (the authoritative post-deploy gates).** Run in an **incognito window** per the PWA service-worker cache caveat below.

1. **Version footer** — `https://findabed.org` shows **v0.39** in the footer.
2. **Genesis-gap regression (Section 16 — the authoritative gate).** Login as `dv-coordinator@dev.fabt.org / admin123`. If count > 0 in the red banner, click it once. Verify the URL gains `?referralId=<UUID>`, the specific referral row scrolls into view, and focus lands on the row heading (NOT the Accept button — S-2 safety). Cross-check the expanded shelter matches `firstPending.shelterId` from step 5 above. The canonical automated regression lives at `e2e/playwright/tests/persistent-notifications.spec.ts:243` — Corey runs it locally against dev; it is not suitable for prod because its `afterAll` cleans up DV referral state.
3. **URL-stale regression (D-BP, 2026-04-14 fix).** Open a second incognito tab and navigate to `https://findabed.org/coordinator?referralId=00000000-0000-0000-0000-c0ffee000106` (deliberately-bogus UUID). The stale toast should appear; the banner should still render if count > 0. Click the banner. Verify the URL **rewrites** to the real `firstPending.referralId` — NOT stays at the stale UUID. Pre-fix behavior was no-op on click; post-fix server-current wins over stale URL.
4. **Admin escalation deep-link.** Login as `cocadmin@dev.fabt.org / admin123`. In the admin panel's DV Escalations tab, if any row is present click it — the detail modal should auto-open via the URL hash fragment.
5. **Outreach My Past Holds.** Login as `dv-outreach@dev.fabt.org / admin123` → verify "My Past Holds" appears in the top nav. Click it — page loads without 404.
6. **Three-state bell.** In any logged-in session, open the bell dropdown. Unread rows have highlighted background. Click one → it transitions to read-but-not-acted (normal weight, still visible). If the underlying target has been acted via deep-link, it shows with a ✓ icon.

**Rollback criteria.**
- Any post-deploy smoke step fails → rollback to v0.38.0 JAR + bundle. V55 index stays in place (harmless, old code ignores it).
- 5xx spike > 2× baseline in first 30 min after deploy → rollback.
- Any report of a banner click routing to the wrong shelter → rollback + reopen Section 16 investigation.

**Known operator-awareness items.**
- **Service worker cache.** Tell pilots / demo audiences to hard-reload (Ctrl+Shift+R) or test in incognito. The v0.39 bundle will not replace an open tab's cached one until the PWA registration cycles.
- **Three-state bell.** First pilot session after deploy will see acted notifications carrying forward from before the deploy (they'll all render as "read-but-not-acted" initially because their `actedAt` is null — a user can click through to flip any they want to acted state).
- **New top-nav "My Past Holds".** If an outreach worker asks "where's this new link", answer: their past holds were always recorded in the system, this view just surfaces them.

**Cross-tenant hardening flag.** v0.39 fixes the DV referral cross-tenant leak but an audit of the broader `findById(UUID)` pattern (Subscription, ApiKey, other services) is tracked in **GitHub issue #117** as a required gate for any multi-tenant production deployment. Demo site (single-tenant) is unaffected.

**Tracking.** `openspec/changes/notification-deep-linking/` has the full phase breakdown. v0.39 release notes should call out the five operator-awareness items above (service worker, three-state bell, new nav entry, cross-tenant hardening disclosure, genesis-gap fix).

## Cross-Tenant Access Behavior (Issue #117)

**Cross-tenant access now returns 404 by design** (cross-tenant-isolation-audit, design D3). If a tenant admin reports "I can't rotate my API key / disable TOTP / delete a subscription / generate an access code / update an OAuth2 provider — getting 404," the first triage step is **confirm they are logged in to the correct tenant** before escalating. Common causes:

- Multiple browser tabs across tenants → JWT in current tab is for a different tenant
- Stale bookmark → URL contains a UUID from a previously-active tenant
- Copy-paste from another admin's UI → UUID belongs to that admin's tenant

The 404 (not 403) response shape is intentional — distinguishing "doesn't belong to your tenant" from "doesn't exist anywhere" would leak the existence of resources in other tenants.

## Cross-Tenant Isolation Observability (Issue #117)

The `cross-tenant-isolation-audit` change ships three operational signals.

### `fabt.security.cross_tenant_404s`

Counter incremented on every `NoSuchElementException`-derived 404. Per design D9, cross-tenant probes and legitimate "not found" responses are **intentionally indistinguishable** — both look the same on this counter. Tagged by `resource_type`.

**Tag vocabulary** (extracted from exception message prefix):
- `shelter`, `user`, `api_key`, `oauth2_provider`, `subscription`, `referral_token`, `tenant`, `target_user`, `unknown`

**Alert threshold (Jordan):** spike-vs-baseline, NOT absolute rate. Steady-state baseline ~5/min during business hours (typos, race conditions during referral expiry, stale browser tabs). Alert when 1-minute rate > 3× rolling 24h average. One typo per hour is fine; 100 in a minute warrants investigation.

**Investigation playbook:**
1. Check `resource_type` tag — which surface is being probed?
2. Cross-reference with `fabt.http.access_denied.count{role=...}` — same actor pattern?
3. Check audit_events for the tenant_id of the affected resources — same actor probing multiple tenants?
4. If `cross_tenant_404s` rate > 100/min and `access_denied` rate normal → likely a bot scanning UUIDs. Add IP rate-limit rule.

### `fabt.webhook.delivery.failures{reason="ssrf_blocked"}`

Counter incremented when `SafeOutboundUrlValidator` blocks a webhook delivery (creation-time or dial-time). Per design D12.

**Alert threshold:** any non-zero rate during normal operations. SSRF blocks on legitimate webhooks indicate either (a) an admin misconfigured a URL (typed `localhost`, `192.168.x.x`, etc.) or (b) a real DNS rebinding attempt. Both warrant investigation.

**Investigation playbook:**
1. Check WARN logs for the URL that was blocked (validator logs URL + resolved IP + category).
2. If category is `loopback` or `rfc1918` — admin config error, contact tenant.
3. If category is `link-local` (cloud metadata) or the URL matches a previously-good public URL → DNS rebinding suspected. Capture the URL + DNS history; consider rate-limiting the source IP.

### Tenant-tagged metrics (D16)

9 per-request metrics now carry a `tenant_id` tag. In Grafana, use `$tenant` as a dashboard variable to filter:
- `fabt.bed.search.count`, `fabt.availability.update.count`, `fabt.reservation.count`
- `fabt.webhook.delivery.count`, `fabt.hmis.push.total`, `fabt.dv.referral.total`
- `sse.send.failures.total`, `fabt.http.not_found.count`
- `fabt.notification.deeplink.click.count`

Batch timers (`fabt.escalation.batch.duration`, `fabt.bed.hold.reconciliation.batch.duration`) are NOT tagged — they aggregate across tenants by design.

**Cardinality budget:** 9 metrics × ≤200 tenants = ≤1800 series. Within single-instance Prometheus budget. If tenants exceed 200, downsample with `tenant_id="other"` bucket for the long tail.

### `app.tenant_id` PostgreSQL session variable (D13)

Set on every connection borrow alongside `app.dv_access` and `app.current_user_id`. No RLS policy currently reads it — installed as defense-in-depth infrastructure for the companion change `multi-tenant-production-readiness` (D14 — tenant-RLS on regulated tables). Verify with:

```sql
-- From a backend-issued query (any connection):
SELECT current_setting('app.tenant_id', true);
-- Expected: tenant UUID for normal request, empty string for batch jobs
```

`TenantIdPoolBleedTest` runs 100 sequential alternating-tenant iterations to confirm no bleed across pool checkouts.

---

## Flyway Out-of-Order Posture (v0.45+)

### Why prod's history is permanently out-of-order

The Phase A/A5/B release train landed Flyway versions in non-sequential order on prod:

| Release | Deployed | Migrations added |
|---|---|---|
| v0.42.1 | 2026-04-18 | V74 (A5 re-encrypt under per-tenant DEKs) |
| v0.43.1 | 2026-04-18 | V67–V72 (Phase B FORCE RLS + indexes) |
| v0.44.1 | 2026-04-18 | V73 (pgaudit session parameters) |

Because V67–V72 were numerically below the already-applied V74 at v0.43.1 deploy time, and V73 was below V74 at v0.44.1 deploy time, Flyway refused to apply them without `spring.flyway.out-of-order=true`. Prod has run that flag (supplied via `~/fabt-secrets/docker-compose.prod-v0.43-flyway-ooo.yml`) on every backend container ever since.

The `flyway_schema_history.installed_rank` sequence therefore reads: …V66 → V74 → V67 → V68 → V69 → V70 → V71 → V72 → V73 — permanently out of installed order. This stays this way until the Flyway B-baseline reset planned for ~v0.60 (see `project_prod_baseline_strategy.md`).

### What changed at v0.45

The Phase B close-out warroom chose **renumber-forward** (option b) over permanent `out-of-order=true` (option a) or keeping the bridge indefinitely (option c):

- **Strict ordering stays on by default** — no `spring.flyway.out-of-order` in `application.yml`.
- **Every new migration going forward MUST have version > the prod HWM** committed in `deploy/prod-state.json`. A CI guard (`scripts/ci/check-flyway-migration-versions.sh`, wired into `.github/workflows/ci.yml` as `flyway-hwm-guard`) rejects PRs that add migrations below the HWM.
- **The `docker-compose.prod-v0.43-flyway-ooo.yml` bridge stays on the VM for v0.45** (belt-and-suspenders in case of startup-validation edge cases), then **can be removed after the first successful v0.45+ deploy** that adds only ≥ V75 migrations (the HWM advances monotonically; once the history contains only in-order additions past V74, strict mode works again).

### Post-deploy HWM-snapshot update

After every deploy that applies new migrations:

1. SSH to the VM and capture the new HWM:
   ```bash
   docker compose exec -T postgres psql -U postgres -d fabt -tAc \
       "SELECT max(version::int) FROM flyway_schema_history WHERE success = true AND version ~ '^[0-9]+$'"
   ```
2. Update `deploy/prod-state.json` with the new `appliedMigrationsHighWaterMark`, `snapshotTakenAt` (today's date), and `snapshotOriginRelease` (the release tag). Commit to main.
3. If the bridge compose file is no longer needed (i.e., all post-v0.44 migrations are ≥ V75), drop it from the override chain:
   ```bash
   # On the VM
   docker compose -f docker-compose.yml \
       -f ~/fabt-secrets/docker-compose.prod.yml \
       -f ~/fabt-secrets/docker-compose.prod-v0.44-pgaudit.yml \
       up -d backend
   # The v0.43-flyway-ooo.yml is intentionally dropped from this list.
   ```
4. Verify startup: `docker compose logs --tail=100 backend | grep -i "out-of-order\|SPRING_FLYWAY_OUT_OF_ORDER"` — the `out-of-order` log line should no longer appear.

### Blast radius of a missed renumber

If CI somehow misses a below-HWM migration (e.g., `flyway-hwm-guard` job disabled, or the snapshot is stale) and the migration reaches prod with strict mode on, the backend fails to start at Flyway validation. The VM runs the last-green image; restoring service is `./dev-start.sh stop + rename file to V{HWM+1}__* + redeploy`, ~15 minutes. No data risk because Flyway refused to run the migration in the first place.

---

## PostgreSQL Minor-Version Bump Checklist (v0.45+)

Phase B installed `PgVersionGate` (a `@PostConstruct` check in `org.fabt.shared.security`) that halts JVM boot when the live server reports `server_version_num < 160005` (PostgreSQL 16.5). The floor is both a correctness gate (older versions lack `pg_policies.permissive`) and a security gate (PG 16.5 is the first release containing the fix for CVE-2024-10977 — see [postgresql.org/support/security/CVE-2024-10977](https://www.postgresql.org/support/security/CVE-2024-10977/) for fixed-version list).

When bumping the PostgreSQL image on the VM or in CI, work the following checklist so the floor keeps pace:

1. **Review the release notes + CVE advisories** for every minor release crossed. PostgreSQL CVEs at https://www.postgresql.org/support/security/. If any CVE advisory names the version you were running as affected, the floor MUST move above it.
2. **Update `PgVersionGate.MIN_SERVER_VERSION_NUM`** to the new floor if CVE-driven. The test class `PgVersionGateTest` reads the same constant, so a single edit covers both layers.
3. **Rebuild `deploy/pgaudit.Dockerfile`** against the new base (`postgres:<new-minor>-bookworm`) and tag it `fabt-pgaudit:v<release>`.
4. **Run a full CI pass** (`mvn verify`) to exercise the new image against every integration test.
5. **Deploy to the VM** following the pgaudit install steps below; verify `SHOW server_version_num` returns the expected value before accepting the deploy.
6. **Note the new floor + CVE status** in the release's `docs/oracle-update-notes-v<release>.md`.

---

## pgaudit Management (v0.44+)

Phase B's detection-of-last-resort for cleared FORCE ROW LEVEL SECURITY relies on the pgaudit PostgreSQL extension emitting a log line for every DDL statement (including `ALTER TABLE … NO FORCE ROW LEVEL SECURITY`). Phase B has a 60s gauge (`ForceRlsHealthGauge`) but that's a slow tripwire; pgaudit catches the DDL within milliseconds.

### Architecture

- **Image:** `deploy/pgaudit.Dockerfile` — Debian `postgres:16.6-bookworm` + PGDG `postgresql-16-pgaudit` + `shared_preload_libraries = 'pgaudit'` via `/etc/postgresql/conf.d/pgaudit.conf`. Replaced the Alpine image at v0.44.
- **Extension install:** one-time superuser step via `infra/scripts/pgaudit-enable.sh`. NOT a Flyway migration (Flyway runs as `fabt_owner`, which is not superuser by design).
- **Session parameters:** Flyway V73 writes four `pgaudit.*` ALTER DATABASE settings (`pgaudit.log='write,ddl'`, `pgaudit.log_level='log'`, `pgaudit.log_parameter='off'`, `pgaudit.log_relation='on'`). Safe under rollback to the Alpine image — PostgreSQL accepts custom namespaced GUCs without validating the extension is loaded.
- **Alert tailer:** `infra/scripts/pgaudit-alert-tail.sh` runs as a systemd service (`deploy/systemd/fabt-pgaudit-alert.service`), tailing `docker logs` on the Postgres container and POSTing to `FABT_PANIC_ALERT_WEBHOOK` when a `NO FORCE ROW LEVEL SECURITY` DDL appears. 5-minute cooldown per-table dedupes rapid on/off flips.

### Install on a fresh VM (v0.44 deploy-time)

```bash
# 1. Image — built and loaded via docker-compose as part of v0.44 deploy.
#    Verify the pgaudit image is running:
docker compose ps postgres
docker compose exec postgres psql -U postgres -tAc \
    "SHOW shared_preload_libraries"
# Expected output: pgaudit

# 2. CREATE EXTENSION — superuser step (fabt_owner lacks privilege).
FABT_PG_SUPERUSER_URL="postgresql://postgres:$(pass fabt/pg-superuser)@localhost/fabt" \
    /opt/fabt/infra/scripts/pgaudit-enable.sh

# 3. Flyway V73 runs on next backend startup; no operator action needed.

# 4. Install the alert tailer service.
sudo install -m 755 /opt/fabt/infra/scripts/pgaudit-alert-tail.sh /opt/fabt/
sudo install -m 644 /opt/fabt/deploy/systemd/fabt-pgaudit-alert.service \
    /etc/systemd/system/
sudo mkdir -p /etc/fabt /var/lib/fabt
sudo install -m 640 -o root -g fabt \
    /opt/fabt/deploy/systemd/fabt-pgaudit-alert.env.example \
    /etc/fabt/pgaudit-alert.env
sudo $EDITOR /etc/fabt/pgaudit-alert.env       # fill in FABT_PANIC_ALERT_WEBHOOK
sudo systemctl daemon-reload
sudo systemctl enable --now fabt-pgaudit-alert

# 5. Verify the service is alive.
sudo systemctl status fabt-pgaudit-alert
sudo journalctl -u fabt-pgaudit-alert -n 20 --no-pager
```

### Verify the alert pipeline end-to-end

Run this from the VM AFTER install to confirm the tailer catches DDL and posts to the webhook:

```bash
# Trigger a synthetic NO FORCE RLS DDL on a throwaway table.
docker compose exec postgres psql -U fabt -d fabt -c \
    "CREATE TABLE ztest_pgaudit(); \
     ALTER TABLE ztest_pgaudit ENABLE ROW LEVEL SECURITY; \
     ALTER TABLE ztest_pgaudit NO FORCE ROW LEVEL SECURITY; \
     DROP TABLE ztest_pgaudit;"

# Within 5 seconds the Slack channel should show a red alert line:
#   "Phase B detection-of-last-resort: NO FORCE ROW LEVEL SECURITY on ztest_pgaudit at …"

# Confirm service-side:
sudo journalctl -u fabt-pgaudit-alert --since "1 minute ago" --no-pager
# Expect: "[<timestamp>] ALERT: …"
```

### Operator weekly health check

The tailer's `/var/lib/fabt/pgaudit-alert-tail.heartbeat` file is touched every 30s while the service is alive. Operator cron should verify the mtime is recent:

```bash
# In /etc/cron.weekly/fabt-pgaudit-heartbeat-check (run as root):
#!/usr/bin/env bash
heartbeat=/var/lib/fabt/pgaudit-alert-tail.heartbeat
if [[ ! -f "$heartbeat" ]]; then
    logger -p daemon.crit "FABT pgaudit tailer heartbeat file MISSING"
    exit 1
fi
age_seconds=$(( $(date +%s) - $(stat -c %Y "$heartbeat") ))
if (( age_seconds > 300 )); then
    logger -p daemon.crit "FABT pgaudit tailer heartbeat STALE (${age_seconds}s old)"
    # Page via webhook (same webhook as DDL alerts)
    source /etc/fabt/pgaudit-alert.env
    curl -sS -X POST -H 'Content-Type: application/json' \
        -d "{\"text\":\"FABT pgaudit tailer is DEAD on $(hostname). Heartbeat ${age_seconds}s stale.\"}" \
        "$FABT_PANIC_ALERT_WEBHOOK" || true
    exit 1
fi
echo "heartbeat fresh (${age_seconds}s old)"
```

### Emergency: disable pgaudit under load

If pgaudit is the cause of a Sev-1 latency or disk-fill incident (per warroom Risk R3 — 30-day projection reveals untenable cost), there are two degrading steps before a full rollback:

```bash
# Step 1 (warmest mitigation): drop write-class logging, keep DDL.
# Reduces pgaudit volume ~95% on write-heavy workloads. The NO FORCE
# RLS DDL alert still fires because DDL remains audited.
docker compose exec postgres psql -U postgres -d fabt -c \
    "ALTER DATABASE fabt SET pgaudit.log = 'ddl'; \
     SELECT pg_reload_conf();"

# Step 2 (coldest mitigation): silence pgaudit entirely. Detection of
# cleared FORCE RLS is now DEGRADED — only the 60s ForceRlsHealthGauge
# remains. Incident commander MUST approve.
docker compose exec postgres psql -U postgres -d fabt -c \
    "ALTER DATABASE fabt SET pgaudit.log = ''; \
     SELECT pg_reload_conf();"
```

Restore via `ALTER DATABASE … SET pgaudit.log = 'write,ddl'` followed by `pg_reload_conf()`.

### v0.44 image-swap rollback — recovery procedure

The Alpine→Debian image swap in v0.44 carries infrastructure risk beyond the application code (per Phase B warroom V6). If the new image fails to start OR shows unexpected pgdata behavior, rollback requires:

1. **Stop the failing container** immediately.
2. **Restore the pre-swap pg_dump** (taken as a precondition in the v0.44 pre-deploy checklist) to a new Alpine-based container. This is the safe option — in-place volume compatibility between UID 70 (Alpine) and UID 999 (Debian) is NOT guaranteed post-swap.
3. **Revert docker-compose.yml** to reference `postgres:16-alpine` on the next deploy cycle.

In-place volume re-use WITHOUT restoring from pg_dump (the optimistic path) requires:

```bash
# Stop current container
docker compose stop postgres

# Fix ownership — Alpine container ran as UID 70, Debian image uses UID 999.
# The pgdata files on disk are owned by 70; Debian's postgres process
# will refuse to start against them.
sudo chown -R 999:999 /path/to/pgdata-volume

# Restart with Debian image
docker compose up -d postgres

# Verify
docker compose exec postgres pg_isready
docker compose exec postgres psql -U postgres -tAc "SELECT version()"
```

If any step fails, fall back to the pg_dump restore path — do NOT attempt to repair in-place.

### Troubleshooting: alert not firing

- `docker inspect fabt-postgres | grep Names` — confirm the container name matches `FABT_POSTGRES_CONTAINER` in `/etc/fabt/pgaudit-alert.env`.
- `docker logs --tail 100 fabt-postgres | grep AUDIT` — confirm pgaudit is emitting at all. No lines → check `SHOW shared_preload_libraries` (must include `pgaudit`) and `SHOW pgaudit.log` (must be non-empty).
- `sudo journalctl -u fabt-pgaudit-alert -n 50` — confirm the tailer detected lines but failed to post. `curl`-failure messages appear here.
- Test the webhook directly: `source /etc/fabt/pgaudit-alert.env && curl -X POST -d '{"text":"manual test"}' -H 'Content-Type: application/json' $FABT_PANIC_ALERT_WEBHOOK`.


**Tracking.** `openspec/changes/cross-tenant-isolation-audit/` has the full phase breakdown.
