import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AuthContext } from '../auth/AuthContext';
import { api } from '../services/api';

/**
 * One tenant-config fetch per admin page (#224).
 *
 * <p>ReservationSettings, DvPolicySettings and ContactSettings each read the same
 * {@code GET /api/v1/tenants/{id}/config} document. Fetching it three times on every
 * admin page load counted three times against the edge rate limiter and the backend,
 * and the three copies drifted after a save (ContactSettings reads
 * {@code dv_policy_enabled}, which DvPolicySettings changes). This provider fetches once,
 * shares the document, and lets a component publish its saved value to the others via
 * {@link TenantConfigState.applyLocalUpdate}.
 *
 * <p>Mounted by AdminPanel only: the endpoint is COC_ADMIN-scoped, so it must not run
 * for every authenticated route.
 */
export type TenantConfig = Record<string, unknown>;

export interface TenantConfigState {
    /** The config document, or null before the first successful load. */
    config: TenantConfig | null;
    /** True once the first fetch has settled (success or failure). */
    loaded: boolean;
    /** True when the last fetch failed; consumers disable their Save controls. */
    loadFailed: boolean;
    /** Re-run the fetch (retry button). */
    reload: () => Promise<void>;
    /** Merge a saved value into the shared document without a round-trip. */
    applyLocalUpdate: (patch: TenantConfig) => void;
}

const INITIAL: TenantConfigState = {
    config: null,
    loaded: false,
    loadFailed: false,
    reload: async () => {},
    applyLocalUpdate: () => {},
};

// eslint-disable-next-line react-refresh/only-export-components -- standard pattern: context + provider in one file
export const TenantConfigContext = createContext<TenantConfigState>(INITIAL);

// eslint-disable-next-line react-refresh/only-export-components -- hook exported alongside its provider
export function useTenantConfig(): TenantConfigState {
    return useContext(TenantConfigContext);
}

export function TenantConfigProvider({ children }: { children: ReactNode }) {
    const { user } = useContext(AuthContext);
    const tenantId = user?.tenantId ?? null;

    const [config, setConfig] = useState<TenantConfig | null>(null);
    const [loaded, setLoaded] = useState(false);
    const [loadFailed, setLoadFailed] = useState(false);
    // Guards against a late response from a superseded fetch (tenant switch, StrictMode remount).
    const fetchSeq = useRef(0);

    const reload = useCallback(async () => {
        if (!tenantId) return;
        const seq = ++fetchSeq.current;
        try {
            const body = await api.get<TenantConfig>(`/api/v1/tenants/${tenantId}/config`);
            if (seq !== fetchSeq.current) return;
            setConfig(body && typeof body === 'object' ? body : {});
            setLoadFailed(false);
        } catch {
            if (seq !== fetchSeq.current) return;
            setLoadFailed(true);
        } finally {
            if (seq === fetchSeq.current) setLoaded(true);
        }
    }, [tenantId]);

    useEffect(() => {
        void reload();
    }, [reload]);

    const applyLocalUpdate = useCallback((patch: TenantConfig) => {
        setConfig((prev) => ({ ...(prev ?? {}), ...patch }));
    }, []);

    const value = useMemo<TenantConfigState>(
        () => ({ config, loaded, loadFailed, reload, applyLocalUpdate }),
        [config, loaded, loadFailed, reload, applyLocalUpdate],
    );

    return <TenantConfigContext.Provider value={value}>{children}</TenantConfigContext.Provider>;
}
