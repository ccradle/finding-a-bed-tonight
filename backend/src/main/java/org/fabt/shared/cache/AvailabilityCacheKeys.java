package org.fabt.shared.cache;

import org.fabt.shared.web.TenantContext;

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

    private static final String WITHOUT_DV_ACCESS = "latest";
    private static final String WITH_DV_ACCESS = "latest-dv-access";

    private AvailabilityCacheKeys() {
    }

    /** The entry for the current caller, by the same flag row-level security uses. */
    public static String forCaller() {
        return TenantContext.getDvAccess() ? WITH_DV_ACCESS : WITHOUT_DV_ACCESS;
    }

    /** Clear both entries: a count change by one kind of caller is seen by the other. */
    public static void evictAll(TenantScopedCacheService cacheService) {
        cacheService.evict(CacheNames.SHELTER_AVAILABILITY, WITHOUT_DV_ACCESS);
        cacheService.evict(CacheNames.SHELTER_AVAILABILITY, WITH_DV_ACCESS);
    }
}
