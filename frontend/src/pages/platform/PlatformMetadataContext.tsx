/**
 * Shared `/me` metadata for the authenticated platform-operator subtree
 * (round 7 H4 fix — eliminate the duplicate fetch banner+dashboard were
 * both firing).
 *
 * Mounted inside {@link PlatformLayout} ONLY when a JWT is present so
 * the unauthenticated `/platform/login` screen doesn't hit `/me`. Both
 * the banner (email + countdown anchor) and the dashboard
 * (last-login / mfa-enrolled / backup-codes) consume this context via
 * {@link usePlatformMetadata} — one fetch, two readers.
 */

import type { ReactNode } from 'react';
import { useOperatorMetadata } from './helpers/useOperatorMetadata';
import { PlatformMetadataContext } from './usePlatformMetadata';


export function PlatformMetadataProvider({ children }: { children: ReactNode }) {
  const value = useOperatorMetadata();
  return (
    <PlatformMetadataContext.Provider value={value}>
      {children}
    </PlatformMetadataContext.Provider>
  );
}
