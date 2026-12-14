package org.fabt.shared.security;

import java.time.Duration;
import java.util.List;
import java.util.NoSuchElementException;
import java.time.Instant;
import java.util.UUID;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.github.benmanes.caffeine.cache.Ticker;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.binder.cache.CaffeineCacheMetrics;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Owns the {@code tenant_key_material} + {@code kid_to_tenant_key} write
 * paths. Uses raw {@link JdbcTemplate} per A3 D20 + warroom E2 — the
 * INSERT-ON-CONFLICT-DO-NOTHING pattern doesn't map cleanly to Spring
 * Data JDBC repositories, and explicit SQL stays auditable.
 *
 * <p>Two responsibilities:
 *
 * <ol>
 *   <li><b>Lazy registration</b> on first encrypt for a tenant. If the
 *       tenant has no active generation in {@code tenant_key_material},
 *       create one with {@code generation = 1, active = TRUE}. If no
 *       kid exists for that generation, generate a fresh
 *       {@link UUID#randomUUID()} and register it. Concurrent
 *       first-encrypts converge on the same kid via the V61 UNIQUE
 *       constraint on {@code (tenant_id, generation)}.</li>
 *   <li><b>kid resolution</b> on decrypt. Resolves an opaque kid back
 *       to its (tenant, generation) pair. Used by
 *       {@link SecretEncryptionService#decryptForTenant} to verify the
 *       caller's expected tenantId matches the kid's actual tenant.</li>
 * </ol>
 *
 * <p>Note: this service performs INSERTs into tables that V61 does not
 * yet have RLS on (deferred to Phase B task 3.4 per the V61 header
 * comment). The interim defenses are (a) opaque random kids and (b) the
 * cross-tenant check on decrypt. Adding an RLS layer will require
 * changing the read path to handle the chicken-and-egg with TenantContext
 * binding — out of scope for A3.
 */
@Service
public class KidRegistryService {

    private final JdbcTemplate jdbc;

    /**
     * Per warroom W-A3-1: hot-path cache for {@link #findOrCreateActiveKid}.
     * Without it every encrypt does 2-3 DB queries; at production webhook-
     * delivery rates (~1000/sec) that's an unnecessary 2k DB queries/sec.
     *
     * <p>5-minute TTL bounds staleness post-rotation. Phase A doesn't yet
     * implement {@code bumpJwtKeyGeneration} (task 2.12); when it does,
     * the rotation flow must {@link Cache#invalidate} the affected
     * tenant's entry in this cache.
     */
    @TenantUnscopedCache("key IS tenantId (not a composite); cache stores per-tenant active kid lookup — structurally tenant-scoped by key shape; used by JwtService.sign to pick the signing key before a request is tenant-bound")
    private final Cache<UUID, ActiveKid> tenantToActiveKidCache = Caffeine.newBuilder()
            .maximumSize(10_000)
            .expireAfterWrite(Duration.ofMinutes(5))
            .build();

    /**
     * Per warroom W-A3-1: hot-path cache for {@link #resolveKid}.
     * JWT validate (Phase A4) hits this on every authenticated request;
     * caching is required for sub-microsecond validate.
     *
     * <p>1-hour TTL because (kid → tenant) is immutable: once a kid is
     * registered, it never re-points. Cache eviction only on tenant
     * hard-delete (Phase F crypto-shred).
     *
     * <p>{@code .recordStats()} is REQUIRED for {@link CaffeineCacheMetrics}
     * to emit non-zero hit/miss counters (see {@code EscalationPolicyService}).
     * Exported as {@code cache.gets{cache="fabt.security.kid.resolution",result=...}}.
     */
    @TenantUnscopedCache("kid is a globally-unique opaque UUID assigned once at kid_to_tenant_key insert; resolution (kid → tenant, generation) is immutable by design; JWT validate path reads this cache BEFORE TenantContext is bound — cache-site tenant-scoping is impossible at this stage")
    private final Cache<UUID, KidResolution> kidToResolutionCache = Caffeine.newBuilder()
            .maximumSize(100_000)
            .expireAfterWrite(Duration.ofHours(1))
            .recordStats()
            .build();

    /**
     * Short-lived negative cache for {@link #resolveKid} (#232). A forged
     * bearer token with a well-formed but unknown kid costs one
     * {@code kid_to_tenant_key} SELECT before the signature check fails.
     * Repeats of the <em>same</em> unknown kid inside the TTL are answered
     * from memory instead.
     *
     * <p><b>Scope, stated plainly.</b> This removes the SELECT for a repeated
     * forged kid. It does nothing for a flood of <em>distinct</em> random
     * kids — each still costs one SELECT plus one cache write — and that
     * case stays bounded only by the edge limits ({@code api_addr} /
     * {@code api_global} nginx zones, edge-identity design D7). It also does
     * not avoid the pool checkout taken by {@code @Transactional} on
     * {@link #resolveKid}; see #275 for that follow-up.
     *
     * <p>10 s {@code expireAfterWrite} (not after-access, so an attacker
     * cannot keep a stale negative entry alive by touching it). A kid can
     * only be presented after its {@code kid_to_tenant_key} row is
     * committed, so no validator can observe a kid before it exists and the
     * negative entry can only ever be stale for a hand-inserted row (tests,
     * recovery) — bounded by the TTL plus the explicit evictions in
     * {@link #findOrCreateActiveKidWithGeneration} (after commit) and
     * {@link #invalidateKidResolution}.
     *
     * <p>Exported as {@code cache.gets{cache="fabt.security.kid.unknown",result="hit|miss"}};
     * a rising {@code hit} count under a forged-token flood is the proof the
     * cache is doing its job.
     */
    @TenantUnscopedCache("key is an unregistered kid (globally-unique opaque UUID) and the value is only a marker that it was not found; nothing tenant-specific is stored; read on the JWT validate path before TenantContext is bound")
    private final Cache<UUID, Boolean> unknownKidCache;

    /** Visible for the Ticker-driven TTL test. */
    static final Duration UNKNOWN_KID_TTL = Duration.ofSeconds(10);

    @Autowired
    public KidRegistryService(JdbcTemplate jdbc, MeterRegistry meterRegistry) {
        this(jdbc, meterRegistry, Ticker.systemTicker());
    }

    /**
     * Package-private: lets {@code KidRegistryServiceNegativeCacheTest} drive
     * the negative cache's clock instead of sleeping through the TTL.
     */
    KidRegistryService(JdbcTemplate jdbc, MeterRegistry meterRegistry, Ticker ticker) {
        this.jdbc = jdbc;
        this.unknownKidCache = Caffeine.newBuilder()
                .maximumSize(10_000)
                .expireAfterWrite(UNKNOWN_KID_TTL)
                .ticker(ticker)
                .recordStats()
                .build();
        CaffeineCacheMetrics.monitor(meterRegistry, kidToResolutionCache, "fabt.security.kid.resolution");
        CaffeineCacheMetrics.monitor(meterRegistry, unknownKidCache, "fabt.security.kid.unknown");
    }

    /**
     * Returns the kid for the tenant's active generation. Lazily creates
     * both the tenant_key_material row and the kid_to_tenant_key row on
     * first call. Idempotent — second caller for the same tenant
     * receives the same kid.
     */
    @Transactional
    public UUID findOrCreateActiveKid(UUID tenantId) {
        return findOrCreateActiveKidWithGeneration(tenantId).kid();
    }

    /**
     * Active kid AND its generation for the tenant (master-kek-dual-key-accept /
     * #210): the signing key is derived per generation, so the signer needs both.
     */
    @Transactional
    public ActiveKid findOrCreateActiveKidWithGeneration(UUID tenantId) {
        ActiveKid cached = tenantToActiveKidCache.getIfPresent(tenantId);
        if (cached != null) {
            return cached;
        }
        // Phase B RLS binding (post-V68/V69): the INSERT-on-conflict dance into
        // tenant_key_material + kid_to_tenant_key is FORCE-RLS'd. This method
        // takes tenantId explicitly + is inside @Transactional, so
        // set_config('app.tenant_id', ?, true) with is_local=true scopes the
        // override to this tx only. B11 ArchUnit rule forbids nested
        // runWithContext inside @Transactional, so we use set_config instead.
        jdbc.queryForObject("SELECT set_config('app.tenant_id', ?, true)",
                String.class, tenantId.toString());
        ensureActiveGeneration(tenantId);
        int activeGeneration = getActiveGeneration(tenantId);
        UUID kid = findOrCreateKid(tenantId, activeGeneration);
        ActiveKid active = new ActiveKid(kid, activeGeneration);
        tenantToActiveKidCache.put(tenantId, active);
        // Clear a negative entry for this kid AFTER the registering transaction
        // commits (#232 review): evicting inside the tx would let a concurrent
        // miss re-poison the entry before the row is visible. Outside a tx
        // (direct call in tests) evict immediately.
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    unknownKidCache.invalidate(kid);
                }
            });
        } else {
            unknownKidCache.invalidate(kid);
        }
        return active;
    }

    /**
     * Resolves a kid back to its (tenant, generation). Throws on unknown
     * kid (caller decides whether that's a hostile probe or a legitimate
     * stale ciphertext that lost its registry entry — likely the former).
     */
    @Transactional(readOnly = true)
    public KidResolution resolveKid(UUID kid) {
        KidResolution cached = kidToResolutionCache.getIfPresent(kid);
        if (cached != null) {
            return cached;
        }
        if (unknownKidCache.getIfPresent(kid) != null) {
            throw new NoSuchElementException("kid not registered: " + kid);
        }
        KidResolution resolved;
        try {
            // tenant_key_material SELECT is PERMISSIVE (V68 kid_material_select_all), so the
            // join is readable before TenantContext is bound — same as kid_to_tenant_key.
            // active / rotated_at feed the read-path grace rule (JwtService.validateNew, #210).
            resolved = jdbc.queryForObject(
                    "SELECT k.kid, k.tenant_id, k.generation, m.active, m.rotated_at "
                    + "FROM kid_to_tenant_key k "
                    + "LEFT JOIN tenant_key_material m ON m.tenant_id = k.tenant_id AND m.generation = k.generation "
                    + "WHERE k.kid = ?",
                    (rs, rowNum) -> {
                        java.time.OffsetDateTime rotated = rs.getObject("rotated_at", java.time.OffsetDateTime.class);
                        Object activeObj = rs.getObject("active");
                        boolean active = activeObj == null || Boolean.TRUE.equals(activeObj);
                        return new KidResolution(
                                (UUID) rs.getObject("kid"),
                                (UUID) rs.getObject("tenant_id"),
                                rs.getInt("generation"),
                                active,
                                rotated == null ? null : rotated.toInstant());
                    },
                    kid);
        } catch (EmptyResultDataAccessException notFound) {
            // Caller (decryptForTenant) translates to
            // CrossTenantCiphertextException with sentinel actualTenantId
            // per C-A3-1. Remember the miss briefly so repeats of THIS kid
            // skip the SELECT (#232). The message below must stay identical
            // to the negative-hit message above: no cached-vs-uncached oracle.
            unknownKidCache.put(kid, Boolean.TRUE);
            throw new NoSuchElementException("kid not registered: " + kid);
        }
        kidToResolutionCache.put(kid, resolved);
        return resolved;
    }

    private void ensureActiveGeneration(UUID tenantId) {
        // ON CONFLICT DO NOTHING (no target) absorbs ANY unique violation:
        // - PK conflict on (tenant_id, generation) — bootstrap race winner
        // - Partial unique on (tenant_id) WHERE active=TRUE — a rotated
        //   tenant already has an active row at generation > 1; gen 1 is
        //   inactive, but inserting (tenant, 1, TRUE) would still violate
        //   the partial unique. Caught by the post-A3 warroom test
        //   KidRegistryServiceCacheInvalidationTest before it could ship.
        // The narrow ON CONFLICT (tenant_id, generation) form was wrong;
        // the tenant might already be on a higher generation when a
        // findOrCreateActiveKid call arrives after a rotation has bumped
        // the generation but before this caller's cache entry expired.
        jdbc.update(
                "INSERT INTO tenant_key_material (tenant_id, generation, active) "
                + "VALUES (?, 1, TRUE) "
                + "ON CONFLICT DO NOTHING",
                tenantId);
    }

    private int getActiveGeneration(UUID tenantId) {
        Integer generation = jdbc.queryForObject(
                "SELECT generation FROM tenant_key_material "
                + "WHERE tenant_id = ? AND active = TRUE",
                Integer.class, tenantId);
        if (generation == null) {
            throw new IllegalStateException(
                    "tenant_key_material has no active generation for tenant " + tenantId
                    + " — ensureActiveGeneration should have created one");
        }
        return generation;
    }

    private UUID findOrCreateKid(UUID tenantId, int generation) {
        // Optimistic read first — the common case post-bootstrap
        List<UUID> existing = jdbc.queryForList(
                "SELECT kid FROM kid_to_tenant_key WHERE tenant_id = ? AND generation = ?",
                UUID.class, tenantId, generation);
        if (!existing.isEmpty()) {
            return existing.get(0);
        }

        // Race-safe insert. The UNIQUE (tenant_id, generation) constraint
        // (V61 amendment) is what makes ON CONFLICT correct under
        // concurrent first-encrypts.
        UUID newKid = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO kid_to_tenant_key (kid, tenant_id, generation) "
                + "VALUES (?, ?, ?) "
                + "ON CONFLICT (tenant_id, generation) DO NOTHING",
                newKid, tenantId, generation);

        // Re-query — if our insert won, we get newKid; if a concurrent
        // thread won, we get theirs. Either way, exactly one kid is
        // registered for this (tenant, generation).
        return jdbc.queryForObject(
                "SELECT kid FROM kid_to_tenant_key WHERE tenant_id = ? AND generation = ?",
                UUID.class, tenantId, generation);
    }

    // ------------------------------------------------------------------
    // Cache invalidation hooks for rotation (task 2.12)
    // ------------------------------------------------------------------

    /**
     * Evicts the cached active kid for a tenant. Phase A4's
     * {@code bumpJwtKeyGeneration(tenantId)} MUST call this immediately
     * after writing the new active row to {@code tenant_key_material},
     * otherwise the 5-minute {@link #tenantToActiveKidCache} TTL would
     * cause up to 5 minutes of post-rotation encrypts to use the OLD
     * generation's kid.
     *
     * <p>Idempotent — safe to call when no entry is cached.
     */
    public void invalidateTenantActiveKid(UUID tenantId) {
        tenantToActiveKidCache.invalidate(tenantId);
    }

    /**
     * Evicts a specific kid from the resolution cache. Used by tenant
     * hard-delete (Phase F crypto-shred) before the
     * {@code kid_to_tenant_key} row is dropped, so any in-flight decrypt
     * attempts see the deletion immediately rather than serving stale
     * cached resolutions for up to 1 hour.
     *
     * <p>Also clears any cached "unknown kid" entry, so a kid registered by
     * hand (tests, recovery) resolves on the next call.
     *
     * <p>Idempotent.
     */
    public void invalidateKidResolution(UUID kid) {
        kidToResolutionCache.invalidate(kid);
        unknownKidCache.invalidate(kid);
    }

    /** Active kid + generation for a tenant (signer input). */
    public record ActiveKid(UUID kid, int generation) {}

    /**
     * Result of a kid lookup. {@code active}/{@code rotatedAt} come from the
     * generation's {@code tenant_key_material} row and drive the read-path grace
     * rule; a missing row reads as active (bootstrap race) and is governed by
     * revocation alone. Cached 1 h; {@link TenantKeyRotationService} evicts on flips.
     */
    public record KidResolution(UUID kid, UUID tenantId, int generation, boolean active, Instant rotatedAt) {
        /** Pre-#210 shape: active, never rotated. */
        public KidResolution(UUID kid, UUID tenantId, int generation) {
            this(kid, tenantId, generation, true, null);
        }
    }
}
