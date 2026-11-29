package org.fabt.shared.security;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.fabt.shared.audit.AuditEventRecord;
import org.fabt.shared.audit.AuditEventType;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Per-tenant JWT key rotation per A4 D27 + warroom W3 + W4.
 *
 * <p>{@link #bumpJwtKeyGeneration(UUID, UUID)} atomically:
 *
 * <ol>
 *   <li>Marks the tenant's current generation row in
 *       {@code tenant_key_material} as inactive + sets {@code rotated_at}</li>
 *   <li>Inserts the next-generation row as active (W4: ON CONFLICT DO
 *       NOTHING for retry idempotency)</li>
 *   <li>Bulk-adds every kid of the prior generation to
 *       {@code jwt_revocations} with {@code expires_at = NOW() + 7 days}
 *       (W5: conservative ceiling matching refresh-token max lifetime)</li>
 *   <li>Bumps {@code tenant.jwt_key_generation}</li>
 *   <li>Publishes a {@code JWT_KEY_GENERATION_BUMPED} audit event with
 *       {@code {tenantId, oldGen, newGen, actorUserId, revokedKidCount}}
 *       (W3 — Casey's "operator demonstrates we rotated keys per
 *       schedule via audit query" requirement)</li>
 *   <li>Registers an after-commit hook to invalidate
 *       {@link KidRegistryService#invalidateTenantActiveKid} (so post-
 *       rotation encrypts use the new kid) and
 *       {@link RevokedKidCache#invalidateAll} (so revoked kids
 *       propagate across replicas immediately, not after the 1-min
 *       cache TTL)</li>
 * </ol>
 *
 * <p>All DB work + audit publish are inside one {@code @Transactional}.
 * Audit publish via {@link ApplicationEventPublisher} routes through
 * {@code AuditEventService}'s synchronous listener — the
 * {@code audit_events} INSERT joins the same transaction. If anything
 * throws, EVERYTHING rolls back (including the audit row). Cache
 * invalidation is registered as an {@link TransactionSynchronization#afterCommit}
 * hook so a rolled-back rotation never invalidates downstream caches
 * (would cause a tiny window of stale-cache-vs-stale-DB confusion).
 *
 * <p>This service is the production callsite for A3's
 * {@link KidRegistryService#invalidateTenantActiveKid} +
 * {@link RevokedKidCache#invalidateAll}; the test added in
 * {@code KidRegistryServiceCacheInvalidationTest} validates the
 * mechanism — this class wires it to the real lifecycle.
 *
 * <h2>Phase B rollback-coupling + GUC binding</h2>
 * {@link #bumpJwtKeyGeneration} takes {@code tenantId} as an explicit
 * parameter rather than reading it from {@link org.fabt.shared.web.TenantContext}
 * (the admin endpoint runs under a platform-admin JWT whose tenant claim
 * does NOT match the target tenant). Before the first audit INSERT, the
 * method calls {@code set_config('app.tenant_id', tenantId, false)} so
 * Phase B FORCE ROW LEVEL SECURITY on {@code audit_events} accepts the
 * row (the RLS predicate reads the session GUC, not TenantContext).
 *
 * <p>The {@code set_config(is_local=false)} choice — not {@code is_local=true} — is
 * deliberate. Under the surrounding {@code @Transactional}, an
 * {@code is_local=true} call only persists for the duration of the
 * current transaction; a SET LOCAL issued inside a JDBC statement with
 * autoCommit=true (the exact Bug D failure mode) reverts at statement
 * end before the audit INSERT executes, producing a 42501 FORCE RLS
 * rejection. {@code is_local=false} binds the GUC for the rest of the
 * session and matches what {@link RlsDataSourceConfig} sets at
 * connection-borrow time for normal request paths.
 *
 * <p><b>Rollback contract</b>: the audit row is INSIDE the same
 * transaction as the key-rotation DB work, so a failure anywhere in
 * steps 1–5 rolls the audit row back. Cache invalidation is registered
 * as an {@code afterCommit} hook so a rolled-back rotation never leaves
 * a cache populated with a generation that was never committed. An
 * operator reading {@code audit_events} sees only rotations that
 * actually took effect — never attempted rotations.
 */
@Service
public class TenantKeyRotationService {

    private static final Logger log = LoggerFactory.getLogger(TenantKeyRotationService.class);

    private final JdbcTemplate jdbc;
    private final KidRegistryService kidRegistryService;
    private final RevokedKidCache revokedKidCache;
    private final ApplicationEventPublisher eventPublisher;

    public TenantKeyRotationService(JdbcTemplate jdbc,
                                     KidRegistryService kidRegistryService,
                                     RevokedKidCache revokedKidCache,
                                     ApplicationEventPublisher eventPublisher) {
        this.jdbc = jdbc;
        this.kidRegistryService = kidRegistryService;
        this.revokedKidCache = revokedKidCache;
        this.eventPublisher = eventPublisher;
    }

    /**
     * Rotates the tenant's JWT signing key. Idempotency: re-running on a
     * tenant that's already been bumped to the next gen is a no-op
     * thanks to W4's {@code ON CONFLICT DO NOTHING}; the caller still
     * gets a successful return with {@code newGen == oldGen + 1} as
     * recorded by step 1's read.
     *
     * @param tenantId      the tenant whose key to rotate
     * @param actorUserId   the platform admin who triggered rotation
     *                      (recorded in the audit event); may be null for
     *                      system-initiated rotation (Phase F suspend)
     * @return summary of the rotation
     */
    @Transactional
    public RotationResult bumpJwtKeyGeneration(UUID tenantId, UUID actorUserId) {
        // 0. Phase B RLS binding. Post-V68/V69, tenant_key_material +
        //    kid_to_tenant_key writes are FORCE-RLS'd. This method takes
        //    tenantId explicitly + is already inside @Transactional, so
        //    set_config('app.tenant_id', ?, true) with is_local=true scopes
        //    the override to this tx only. Matches D46's parameterized-
        //    set_config pattern (no SET LOCAL string interpolation). B11
        //    ArchUnit rule forbids nested runWithContext inside @Transactional,
        //    so we use SET-via-set_config instead.
        jdbc.queryForObject("SELECT set_config('app.tenant_id', ?, true)",
                String.class, tenantId.toString());

        // 1a. Acquire per-tenant advisory lock (C-A4-3 — warroom Marcus).
        //     Without serialization, two simultaneous PLATFORM_ADMIN-triggered
        //     rotations would both see the same currentGen, both INSERT
        //     (tenant, currentGen+1, TRUE), the second silently absorbed by
        //     ON CONFLICT DO NOTHING, but step 7's audit publish runs for
        //     BOTH — duplicate JWT_KEY_GENERATION_BUMPED rows for one
        //     logical rotation.
        //
        //     pg_advisory_xact_lock is transaction-scoped — released on
        //     commit/rollback. Locking the active row directly with FOR
        //     UPDATE has a subtle race: when thread A flips the row to
        //     inactive, thread B's lock-released SELECT no longer matches
        //     the WHERE active = TRUE predicate and returns 0 rows.
        //     Per-tenant advisory lock sidesteps that — B waits for A,
        //     then re-runs the active-row lookup against the post-commit
        //     state and finds gen N+1.
        //
        //     Argument: hash of tenantId.mostSigBits (bigint required).
        jdbc.queryForObject("SELECT pg_advisory_xact_lock(?)",
                Object.class, tenantId.getMostSignificantBits());

        // 1b. Snapshot current active generation. queryForObject throws
        //     EmptyResultDataAccessException when there's no row — translate
        //     to a clearer IllegalStateException so callers get an actionable
        //     message instead of a Spring DAO exception.
        Integer currentGen;
        try {
            currentGen = jdbc.queryForObject(
                    "SELECT generation FROM tenant_key_material "
                    + "WHERE tenant_id = ? AND active = TRUE",
                    Integer.class, tenantId);
        } catch (org.springframework.dao.EmptyResultDataAccessException notBootstrapped) {
            throw new IllegalStateException(
                    "Tenant " + tenantId + " has no active key generation; "
                    + "cannot rotate (call findOrCreateActiveKid first to bootstrap)",
                    notBootstrapped);
        }
        if (currentGen == null) {
            // Defensive — queryForObject normally throws on no-rows, but
            // some JDBC drivers may return null for a NULL column value.
            throw new IllegalStateException(
                    "Tenant " + tenantId + " has no active key generation");
        }

        // 2. Read all kids of the current generation BEFORE updating —
        //    used for both the bulk INSERT into jwt_revocations AND the
        //    after-commit cache invalidation.
        List<UUID> kidsToRevoke = jdbc.queryForList(
                "SELECT kid FROM kid_to_tenant_key "
                + "WHERE tenant_id = ? AND generation = ?",
                UUID.class, tenantId, currentGen);

        // 3. Mark current gen inactive. clock_timestamp() (wall-clock at
        //    statement time) instead of NOW() (transaction-start timestamp)
        //    because NOW() can be earlier than a row's created_at if the
        //    inserting tx started AFTER this rotation tx — would violate
        //    the V61 CHECK constraint rotated_at >= created_at. Caught by
        //    concurrentRotationsSerialize.
        jdbc.update(
                "UPDATE tenant_key_material SET active = FALSE, rotated_at = clock_timestamp() "
                + "WHERE tenant_id = ? AND generation = ?",
                tenantId, currentGen);

        // 4. Insert next gen (W4 — ON CONFLICT DO NOTHING for retry idempotency).
        //    Without target: absorbs PK conflict on (tenant_id, gen+1) AND the
        //    partial unique on (tenant_id) WHERE active=TRUE.
        int nextGen = currentGen + 1;
        jdbc.update(
                "INSERT INTO tenant_key_material (tenant_id, generation, active) "
                + "VALUES (?, ?, TRUE) ON CONFLICT DO NOTHING",
                tenantId, nextGen);

        // 5. Bulk-add prior-gen kids to jwt_revocations
        //    (W5: 7-day ceiling = refresh-token max lifetime)
        //    W-A4-4 (warroom Elena): ON CONFLICT DO UPDATE GREATEST so
        //    that if a kid is somehow already revoked with a SHORTER
        //    expires_at, the rotation's longer ceiling wins. Plain
        //    DO NOTHING would keep the shorter expiry and the token
        //    could expire from the blocklist before its natural
        //    refresh-token lifetime.
        if (!kidsToRevoke.isEmpty()) {
            jdbc.update(
                    "INSERT INTO jwt_revocations (kid, expires_at) "
                    + "SELECT kid, NOW() + INTERVAL '7 days' "
                    + "FROM kid_to_tenant_key WHERE tenant_id = ? AND generation = ? "
                    + "ON CONFLICT (kid) DO UPDATE "
                    + "  SET expires_at = GREATEST(jwt_revocations.expires_at, EXCLUDED.expires_at)",
                    tenantId, currentGen);
        }

        // 6. Bump tenant.jwt_key_generation column
        jdbc.update("UPDATE tenant SET jwt_key_generation = ? WHERE id = ?",
                nextGen, tenantId);

        // 7. Publish JWT_KEY_GENERATION_BUMPED audit event (W3)
        //    AuditEventService listens synchronously; the audit_events
        //    INSERT joins this same transaction so a rollback rolls
        //    audit too.
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("tenantId", tenantId.toString());
        details.put("oldGen", currentGen);
        details.put("newGen", nextGen);
        details.put("actorUserId", actorUserId == null ? "null" : actorUserId.toString());
        details.put("revokedKidCount", kidsToRevoke.size());
        eventPublisher.publishEvent(new AuditEventRecord(
                actorUserId, null, AuditEventType.JWT_KEY_GENERATION_BUMPED, details, null));

        // 8. Register after-commit cache invalidation. Runs ONLY if the
        //    transaction commits — a rollback skips it, preventing the
        //    stale-cache-vs-stale-DB race that would happen if
        //    invalidation ran inside the tx.
        TransactionSynchronizationManager.registerSynchronization(
                new TransactionSynchronization() {
                    @Override
                    public void afterCommit() {
                        kidRegistryService.invalidateTenantActiveKid(tenantId);
                        kidsToRevoke.forEach(kidRegistryService::invalidateKidResolution); // active/rotated_at changed (#210)
                        revokedKidCache.invalidateAll(kidsToRevoke);
                        log.info("JWT key rotation committed for tenant {} ({} -> {}); "
                                + "evicted {} revoked-kid cache entries",
                                tenantId, currentGen, nextGen, kidsToRevoke.size());
                    }
                });

        return new RotationResult(tenantId, currentGen, nextGen, kidsToRevoke.size(), Instant.now());
    }

    /**
     * Result of a rotation. Carries the counts the admin endpoint returns
     * to the caller + the timestamps for audit-trail correlation.
     */
    public record RotationResult(UUID tenantId, int oldGeneration, int newGeneration,
                                  int revokedKidCount, Instant rotatedAt) {}

    /**
     * Rollback path for a rotation (master-kek-dual-key-accept D7; plan §4 #4 R1-R3):
     * re-activates a prior generation, deactivates the current one, un-revokes the
     * target generation's kids, and audits {@code JWT_KEY_GENERATION_REACTIVATED} so
     * BOTH directions of an {@code active} flip leave a row (downgrade-attack detection).
     * SERIALIZABLE + the per-tenant advisory lock: a concurrent rotate/reactivate pair
     * cannot commit two active rows (the partial unique index is the last line).
     * Replaces the hand-written SQL rollback in the plan.
     */
    @Transactional(isolation = org.springframework.transaction.annotation.Isolation.SERIALIZABLE)
    public ReactivationResult reactivateGeneration(UUID tenantId, int targetGeneration, UUID actorUserId) {
        jdbc.queryForObject("SELECT set_config('app.tenant_id', ?, true)",
                String.class, tenantId.toString());
        jdbc.queryForObject("SELECT pg_advisory_xact_lock(?)",
                Object.class, tenantId.getMostSignificantBits());
        Integer currentGen = jdbc.queryForObject(
                "SELECT generation FROM tenant_key_material WHERE tenant_id = ? AND active = TRUE",
                Integer.class, tenantId);
        if (currentGen == null) {
            throw new IllegalStateException("Tenant " + tenantId + " has no active key generation");
        }
        if (currentGen == targetGeneration) {
            throw new IllegalArgumentException("Generation " + targetGeneration + " is already active for tenant " + tenantId);
        }
        Integer targetRows = jdbc.queryForObject(
                "SELECT count(*) FROM tenant_key_material WHERE tenant_id = ? AND generation = ? AND active = FALSE",
                Integer.class, tenantId, targetGeneration);
        if (targetRows == null || targetRows == 0) {
            throw new IllegalArgumentException("Generation " + targetGeneration + " does not exist (or is not inactive) for tenant " + tenantId);
        }
        List<UUID> targetKids = jdbc.queryForList(
                "SELECT kid FROM kid_to_tenant_key WHERE tenant_id = ? AND generation = ?",
                UUID.class, tenantId, targetGeneration);
        List<UUID> currentKids = jdbc.queryForList(
                "SELECT kid FROM kid_to_tenant_key WHERE tenant_id = ? AND generation = ?",
                UUID.class, tenantId, currentGen);
        // Order matters for the partial unique index: deactivate first, then activate.
        jdbc.update("UPDATE tenant_key_material SET active = FALSE, rotated_at = clock_timestamp() "
                + "WHERE tenant_id = ? AND generation = ?", tenantId, currentGen);
        jdbc.update("UPDATE tenant_key_material SET active = TRUE, rotated_at = NULL "
                + "WHERE tenant_id = ? AND generation = ?", tenantId, targetGeneration);
        int unrevoked = targetKids.isEmpty() ? 0 : jdbc.update(
                "DELETE FROM jwt_revocations WHERE kid IN (SELECT kid FROM kid_to_tenant_key WHERE tenant_id = ? AND generation = ?)",
                tenantId, targetGeneration);
        jdbc.update("UPDATE tenant SET jwt_key_generation = ? WHERE id = ?", targetGeneration, tenantId);
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("tenantId", tenantId.toString());
        details.put("fromGeneration", currentGen);
        details.put("toGeneration", targetGeneration);
        details.put("actorUserId", actorUserId == null ? "null" : actorUserId.toString());
        details.put("unrevokedKidCount", unrevoked);
        eventPublisher.publishEvent(new AuditEventRecord(
                actorUserId, null, AuditEventType.JWT_KEY_GENERATION_REACTIVATED, details, null));
        final int from = currentGen;
        TransactionSynchronizationManager.registerSynchronization(
                new TransactionSynchronization() {
                    @Override
                    public void afterCommit() {
                        kidRegistryService.invalidateTenantActiveKid(tenantId);
                        targetKids.forEach(kidRegistryService::invalidateKidResolution);
                        currentKids.forEach(kidRegistryService::invalidateKidResolution);
                        revokedKidCache.invalidateAll(targetKids);
                        log.info("JWT key generation REACTIVATED for tenant {} ({} -> {}); un-revoked {} kids",
                                tenantId, from, targetGeneration, targetKids.size());
                    }
                });
        return new ReactivationResult(tenantId, currentGen, targetGeneration, unrevoked, Instant.now());
    }

    public record ReactivationResult(UUID tenantId, int fromGeneration, int toGeneration,
                                      int unrevokedKidCount, Instant reactivatedAt) {}
}
