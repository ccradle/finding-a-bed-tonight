import { api } from '../../services/api';

export type TenantConfig = Record<string, unknown>;

type TenantConfigFetcher = (tenantId: string) => Promise<TenantConfig>;

/**
 * Wraps a fetcher so that concurrent calls for the same tenant share one
 * request. The admin panel mounts ReservationSettings, DvPolicySettings and
 * ContactSettings together, and each one reads the tenant config on mount,
 * which used to send three identical GETs per page load (#224).
 *
 * The entry is dropped once the request settles, so nothing is cached past
 * that point. A later mount (or a retry after a failure) gets fresh data.
 */
export function createTenantConfigLoader(fetcher: TenantConfigFetcher) {
  const inFlight = new Map<string, Promise<TenantConfig>>();

  return (tenantId: string): Promise<TenantConfig> => {
    const pending = inFlight.get(tenantId);
    if (pending) return pending;

    const request = fetcher(tenantId).finally(() => {
      inFlight.delete(tenantId);
    });
    inFlight.set(tenantId, request);
    return request;
  };
}

export const loadTenantConfig = createTenantConfigLoader(
  (tenantId) => api.get<TenantConfig>(`/api/v1/tenants/${tenantId}/config`),
);
