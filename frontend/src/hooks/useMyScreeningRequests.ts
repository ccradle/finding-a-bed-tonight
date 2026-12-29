import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../services/api';
import { useAuth } from '../auth/useAuth';
import { SSE_REFERRAL_UPDATE } from './useNotifications';
import type { ScreeningRequest } from '../components/screeningRequest';

interface Loaded { requests: ScreeningRequest[]; allowed: boolean | null; failed: boolean }

async function load(): Promise<Loaded | null> {
  try {
    const data = await api.get<ScreeningRequest[]>('/api/v1/dv-referrals/mine');
    return { requests: data ?? [], allowed: true, failed: false };
  } catch (err) {
    // 403 is the server saying this person has no DV access. Not an error to show.
    if (err instanceof ApiError && err.status === 403) return { requests: [], allowed: false, failed: false };
    return null;
  }
}

/**
 * The signed-in person's own DV screening requests.
 *
 * `allowed` comes from the DV-access claim in the person's server-issued sign-in
 * token, never from their roles. The list endpoint itself answers 200 with an
 * empty list for someone without DV access, so it cannot tell the two apart.
 * Without the claim nothing is fetched, and the caller renders nothing about
 * screening requests at all. A failed load keeps what was last known.
 */
export function useMyScreeningRequests() {
  const dvAccess = useAuth().user?.dvAccess === true;
  const [loadedState, setState] = useState<Loaded>({ requests: [], allowed: null, failed: false });
  const state: Loaded = dvAccess ? loadedState : { requests: [], allowed: false, failed: false };

  const refresh = useCallback(async () => {
    if (!dvAccess) return;
    const loaded = await load();
    setState((was) => loaded ?? { ...was, failed: true });
  }, [dvAccess]);

  useEffect(() => {
    if (!dvAccess) return;
    let live = true;
    const run = async () => {
      const loaded = await load();
      if (live) setState((was) => loaded ?? { ...was, failed: true });
    };
    void run();
    window.addEventListener(SSE_REFERRAL_UPDATE, run);
    return () => { live = false; window.removeEventListener(SSE_REFERRAL_UPDATE, run); };
  }, [dvAccess]);

  return { ...state, refresh };
}
