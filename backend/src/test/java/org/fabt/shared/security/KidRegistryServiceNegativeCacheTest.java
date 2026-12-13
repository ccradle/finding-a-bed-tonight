package org.fabt.shared.security;

import java.util.NoSuchElementException;
import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.testsupport.WithTenantContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

/**
 * #232: unknown kids are remembered for a few seconds so a stream of forged
 * bearer tokens doesn't cost a kid_to_tenant_key SELECT each.
 *
 * <p>The tests prove the cache is hit (not the DB) by registering the kid
 * after the first miss: a second lookup that still throws can only have come
 * from the negative cache.
 */
class KidRegistryServiceNegativeCacheTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private KidRegistryService kidRegistry;
    @Autowired private JdbcTemplate jdbc;

    private UUID tenantId;

    @BeforeEach
    void setUp() {
        // Own tenant per test: the hand-inserted generation 2 rows would
        // otherwise collide with each other and with the shared test-tenant
        // that KidRegistryServiceCacheInvalidationTest rotates.
        String slug = "kid-neg-cache-" + UUID.randomUUID().toString().substring(0, 8);
        tenantId = authHelper.setupTestTenant(slug).getId();
        // Make sure generation 1 exists so the hand-inserted rows below have a parent.
        kidRegistry.findOrCreateActiveKid(tenantId);
    }

    @Test
    @DisplayName("a repeated unknown kid is answered from the negative cache")
    void unknownKid_isNegativelyCached() {
        UUID kid = UUID.randomUUID();
        assertThrows(NoSuchElementException.class, () -> kidRegistry.resolveKid(kid));

        registerKidAtGeneration2(kid);

        assertThrows(NoSuchElementException.class, () -> kidRegistry.resolveKid(kid),
                "second lookup inside the TTL must come from the negative cache, not the DB");
    }

    @Test
    @DisplayName("invalidateKidResolution clears a negative entry so the kid resolves")
    void invalidateKidResolution_clearsNegativeEntry() {
        UUID kid = UUID.randomUUID();
        assertThrows(NoSuchElementException.class, () -> kidRegistry.resolveKid(kid));

        registerKidAtGeneration2(kid);
        kidRegistry.invalidateKidResolution(kid);

        KidRegistryService.KidResolution resolved = kidRegistry.resolveKid(kid);
        assertEquals(tenantId, resolved.tenantId());
        assertEquals(2, resolved.generation());
    }

    @Test
    @DisplayName("registered kids still resolve normally")
    void registeredKid_stillResolves() {
        UUID kid = kidRegistry.findOrCreateActiveKid(tenantId);

        KidRegistryService.KidResolution resolved = kidRegistry.resolveKid(kid);
        assertEquals(kid, resolved.kid());
        assertEquals(tenantId, resolved.tenantId());
    }

    private void registerKidAtGeneration2(UUID kid) {
        // Generation 2 is inserted inactive so it doesn't collide with the
        // one-active-generation-per-tenant index. V61's checks need an
        // inactive row to have rotated_at >= created_at; created_at defaults
        // to clock_timestamp(), so both are set to NOW() explicitly.
        // kid_to_tenant_key is FORCE-RLS'd, so the writes need the tenant bound.
        WithTenantContext.doAs(tenantId, () -> {
            jdbc.update("INSERT INTO tenant_key_material (tenant_id, generation, active, created_at, rotated_at) "
                      + "VALUES (?, 2, FALSE, NOW(), NOW()) ON CONFLICT DO NOTHING", tenantId);
            jdbc.update("INSERT INTO kid_to_tenant_key (kid, tenant_id, generation) "
                      + "VALUES (?, ?, 2)", kid, tenantId);
        });
    }
}
