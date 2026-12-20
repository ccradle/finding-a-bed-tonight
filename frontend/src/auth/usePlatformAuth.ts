import { createContext, useContext } from 'react';
import type { PlatformJwtClaims } from '../pages/platform/helpers/platformJwt';

export interface PlatformAuthContextValue {
  /** Raw JWT string from sessionStorage, or null. */
  jwt: string | null;
  /** Parsed claims of the current JWT, or null. */
  claims: PlatformJwtClaims | null;
  /** Convenience: claims.sub if present. */
  operatorId: string | null;
  /** True iff a JWT is present and `exp` is in the future. */
  isAuthenticated: boolean;
  /** True iff the JWT has `mfaVerified=true` (post-MFA access tokens). */
  isMfaVerified: boolean;
  /** Persists the token in sessionStorage and refreshes context state. */
  login: (token: string) => void;
  /** Wipes the token + context state. Does NOT call the backend. */
  logout: () => void;
}

export const PlatformAuthContext = createContext<PlatformAuthContextValue | null>(null);

export function usePlatformAuth(): PlatformAuthContextValue {
  const ctx = useContext(PlatformAuthContext);
  if (!ctx) {
    throw new Error('usePlatformAuth must be used within a PlatformAuthProvider');
  }
  return ctx;
}
