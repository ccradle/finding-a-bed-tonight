package org.fabt.shared.cache;

import java.util.UUID;

import org.fabt.shared.web.TenantContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Keys of {@link CacheNames#SHELTER_AVAILABILITY} within one tenant.
 *
 * <p>Row-level security hides the counts of DV shelters from a caller without
 * DV access, so the two kinds of caller read different rows from the same
 * query. With one shared key, a search by a caller without DV access left
 * every DV shelter with no counts for callers who have it, for up to the
 * cache's lifetime. Each kind of caller has its own entry.</p>
 */
public final class AvailabilityCacheKeys {

    private static final Logger log = LoggerFactory.getLogger(AvailabilityCacheKeys.class);

    private static final String WITHOUT_DV_ACCESS = "latest";
    private static final String WITH_DV_ACCESS = "latest-dv-access";

    private AvailabilityCacheKeys() {
    }

    /** The entry for the current caller, by the same flag row-level security uses. */
    public static String forCaller() {
        return TenantContext.getDvAccess() ? WITH_DV_ACCESS : WITHOUT_DV_ACCESS;
    }

    /**
     * Clear both entries: a count change by one kind of caller is seen by the other.
     *
     * <p>Inside a transaction they are cleared now and again after the commit. Until the commit, a search on
     * another connection still reads the old counts and could save them for the cache's whole lifetime.</p>
     */
    public static void evictAll(TenantScopedCacheService cacheService) {
        evictBoth(cacheService);
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            UUID tenantId = TenantContext.getTenantId();
            UUID userId = TenantContext.getUserId();
            boolean dvAccess = TenantContext.getDvAccess();
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    // the commit can come after the caller's tenant scope has ended (batch steps)
                    try {
                        TenantContext.runWithContext(tenantId, userId, dvAccess, () -> evictBoth(cacheService));
                    } catch (RuntimeException e) {
                        // the count is saved: an error here would report a failure, and a retry would write it twice
                        log.warn("Saved bed counts not cleared after commit; they expire within a minute", e);
                    }
                }
            });
        }
    }

    private static void evictBoth(TenantScopedCacheService cacheService) {
        cacheService.evict(CacheNames.SHELTER_AVAILABILITY, WITHOUT_DV_ACCESS);
        cacheService.evict(CacheNames.SHELTER_AVAILABILITY, WITH_DV_ACCESS);
    }
}
