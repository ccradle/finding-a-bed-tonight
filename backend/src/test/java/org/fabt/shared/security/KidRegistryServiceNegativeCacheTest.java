package org.fabt.shared.security;

import java.util.NoSuchElementException;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import com.github.benmanes.caffeine.cache.Ticker;
import io.micrometer.core.instrument.FunctionCounter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.testsupport.WithTenantContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * #232: unknown kids are remembered for {@link KidRegistryService#UNKNOWN_KID_TTL}
 * so repeats of the same forged bearer token do not cost a kid_to_tenant_key
 * SELECT each.
 *
 * <p>Oracle for "served from the negative cache": register the kid AFTER the
 * first miss. A second lookup that still throws can only have come from the
 * cache; a lookup that succeeds proves the entry was evicted or expired.
 * Where the Spring bean is used, the Micrometer hit counter is asserted as a
 * delta too, which also pins {@code .recordStats()} against regression.
 *
 * <p>Every test owns a fresh tenant (random slug) so hand-inserted key rows
 * never collide with each other or with the shared test-tenant.
 */
class KidRegistryServiceNegativeCacheTest extends BaseIntegrationTest {

    private static final UUID SENTINEL = UUID.fromString("00000000-0000-0000-0000-000000000000");

    @Autowired private TestAuthHelper authHelper;
    @Autowired private KidRegistryService kidRegistry;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private MeterRegistry meterRegistry;

    private UUID tenantId;

    @BeforeEach
    void setUp() {
        tenantId = freshTenant();
        // Generation 1 exists so the hand-inserted generation 2 rows have a parent.
        kidRegistry.findOrCreateActiveKid(tenantId);
    }

    @Test
    @DisplayName("a repeated unknown kid is answered from the negative cache (DB skipped, hit counter +1)")
    void unknownKid_isNegativelyCached() {
        UUID kid = UUID.randomUUID();
        double hitsBefore = unknownHits();
        assertThrows(NoSuchElementException.class, () -> kidRegistry.resolveKid(kid));

        registerKidAtGeneration2(tenantId, kid);

        assertThrows(NoSuchElementException.class, () -> kidRegistry.resolveKid(kid),
                "second lookup inside the TTL must come from the negative cache, not the DB");
        assertEquals(1.0, unknownHits() - hitsBefore, 0.0,
                "cache.gets{cache=fabt.security.kid.unknown,result=hit} must count the served repeat");
    }

    @Test
    @DisplayName("a negative entry is per kid: a different kid registered meanwhile resolves normally")
    void negativeEntryIsPerKid() {
        UUID probed = UUID.randomUUID();
        UUID other = UUID.randomUUID();
        assertThrows(NoSuchElementException.class, () -> kidRegistry.resolveKid(probed));

        registerKidAtGeneration2(tenantId, other);

        KidRegistryService.KidResolution resolved = kidRegistry.resolveKid(other);
        assertEquals(tenantId, resolved.tenantId());
        assertEquals(2, resolved.generation());
    }

    @Test
    @DisplayName("invalidateKidResolution clears a negative entry so the kid resolves")
    void invalidateKidResolution_clearsNegativeEntry() {
        UUID kid = UUID.randomUUID();
        assertThrows(NoSuchElementException.class, () -> kidRegistry.resolveKid(kid));

        registerKidAtGeneration2(tenantId, kid);
        kidRegistry.invalidateKidResolution(kid);

        KidRegistryService.KidResolution resolved = kidRegistry.resolveKid(kid);
        assertEquals(tenantId, resolved.tenantId());
        assertEquals(2, resolved.generation());
    }

    @Test
    @DisplayName("findOrCreateActiveKidWithGeneration evicts the negative entry for the kid it returns (after commit)")
    void findOrCreateActiveKidWithGeneration_evictsNegativeEntry() {
        // A tenant whose active kid is NOT yet in tenantToActiveKidCache, so the
        // registering method really runs instead of returning the cached ActiveKid.
        UUID freshTenantId = freshTenant();
        UUID kid = UUID.randomUUID();

        // Someone probes the kid before its row exists -> negative entry.
        assertThrows(NoSuchElementException.class, () -> kidRegistry.resolveKid(kid));

        // The row appears by hand (recovery / another writer), generation 1 active.
        WithTenantContext.doAs(freshTenantId, () -> {
            jdbc.update("INSERT INTO tenant_key_material (tenant_id, generation, active, created_at) "
                      + "VALUES (?, 1, TRUE, NOW()) ON CONFLICT DO NOTHING", freshTenantId);
            jdbc.update("INSERT INTO kid_to_tenant_key (kid, tenant_id, generation) VALUES (?, ?, 1)",
                    kid, freshTenantId);
        });
        // Still negative: nothing has evicted it yet.
        assertThrows(NoSuchElementException.class, () -> kidRegistry.resolveKid(kid));

        // The registering path finds the existing kid and must clear the marker once committed.
        KidRegistryService.ActiveKid active = kidRegistry.findOrCreateActiveKidWithGeneration(freshTenantId);
        assertEquals(kid, active.kid(), "findOrCreateKid must converge on the hand-inserted kid");

        KidRegistryService.KidResolution resolved = kidRegistry.resolveKid(kid);
        assertEquals(freshTenantId, resolved.tenantId());
        assertEquals(1, resolved.generation());
    }

    @Test
    @DisplayName("negative entries expire after UNKNOWN_KID_TTL with no invalidation (Ticker-driven, no sleep)")
    void negativeEntry_expiresAfterTtl() {
        FakeTicker ticker = new FakeTicker();
        KidRegistryService clocked = new KidRegistryService(jdbc, new SimpleMeterRegistry(), ticker);
        UUID kid = UUID.randomUUID();

        assertThrows(NoSuchElementException.class, () -> clocked.resolveKid(kid));
        registerKidAtGeneration2(tenantId, kid);

        ticker.advanceNanos(KidRegistryService.UNKNOWN_KID_TTL.toNanos() - 1);
        assertThrows(NoSuchElementException.class, () -> clocked.resolveKid(kid),
                "one nanosecond before the TTL the entry must still be served");

        ticker.advanceNanos(2);
        KidRegistryService.KidResolution resolved = clocked.resolveKid(kid);
        assertEquals(tenantId, resolved.tenantId());
        assertEquals(2, resolved.generation());
    }

    @Test
    @DisplayName("two concurrent probes of the same unknown kid both fail closed; the kid resolves after register + invalidate")
    void concurrentProbes_sameUnknownKid() throws Exception {
        UUID kid = UUID.randomUUID();
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            CountDownLatch start = new CountDownLatch(1);
            Future<Class<? extends Throwable>> a = pool.submit(() -> probe(start, kid));
            Future<Class<? extends Throwable>> b = pool.submit(() -> probe(start, kid));
            start.countDown();
            assertEquals(NoSuchElementException.class, a.get(30, TimeUnit.SECONDS));
            assertEquals(NoSuchElementException.class, b.get(30, TimeUnit.SECONDS));
        } finally {
            pool.shutdownNow();
        }

        registerKidAtGeneration2(tenantId, kid);
        kidRegistry.invalidateKidResolution(kid);
        assertEquals(tenantId, kidRegistry.resolveKid(kid).tenantId());
    }

    @Test
    @DisplayName("the negative-hit message is byte-identical to the DB-miss message (no cached-vs-uncached oracle)")
    void negativeHitMessageMatchesDbMiss() {
        UUID kid = UUID.randomUUID();
        NoSuchElementException first = assertThrows(NoSuchElementException.class, () -> kidRegistry.resolveKid(kid));
        NoSuchElementException second = assertThrows(NoSuchElementException.class, () -> kidRegistry.resolveKid(kid));
        assertEquals(first.getMessage(), second.getMessage());
        assertTrue(first.getMessage().contains(kid.toString()));
        assertNotNull(SENTINEL); // documents the C-A3-1 sentinel the JWT layer maps this to
    }

    // ------------------------------------------------------------------ helpers

    private Class<? extends Throwable> probe(CountDownLatch start, UUID kid) throws InterruptedException {
        start.await(10, TimeUnit.SECONDS);
        try {
            kidRegistry.resolveKid(kid);
            return null;
        } catch (RuntimeException e) {
            return e.getClass();
        }
    }

    private UUID freshTenant() {
        String slug = "kid-neg-cache-" + UUID.randomUUID().toString().substring(0, 8);
        return authHelper.setupTestTenant(slug).getId();
    }

    private double unknownHits() {
        FunctionCounter c = meterRegistry.find("cache.gets")
                .tags("cache", "fabt.security.kid.unknown", "result", "hit")
                .functionCounter();
        assertNotNull(c, "unknownKidCache must be bound to Micrometer as fabt.security.kid.unknown");
        return c.count();
    }

    private void registerKidAtGeneration2(UUID tenant, UUID kid) {
        // Generation 2 is inserted inactive so it doesn't collide with the
        // one-active-generation-per-tenant index. V61's checks need an
        // inactive row to have rotated_at >= created_at; created_at defaults
        // to clock_timestamp(), so both are set to NOW() explicitly.
        // kid_to_tenant_key is FORCE-RLS'd, so the writes need the tenant bound.
        WithTenantContext.doAs(tenant, () -> {
            jdbc.update("INSERT INTO tenant_key_material (tenant_id, generation, active, created_at, rotated_at) "
                      + "VALUES (?, 2, FALSE, NOW(), NOW()) ON CONFLICT DO NOTHING", tenant);
            jdbc.update("INSERT INTO kid_to_tenant_key (kid, tenant_id, generation) "
                      + "VALUES (?, ?, 2)", kid, tenant);
        });
    }

    /** Manual clock for Caffeine's expireAfterWrite. */
    static final class FakeTicker implements Ticker {
        private final AtomicLong nanos = new AtomicLong(1_000_000_000L);
        @Override public long read() { return nanos.get(); }
        void advanceNanos(long n) { nanos.addAndGet(n); }
    }
}
