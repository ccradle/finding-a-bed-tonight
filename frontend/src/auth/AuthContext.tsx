import { createContext, useState, useCallback, useEffect, type ReactNode } from 'react';
import { revokeRefreshTokenOnServer } from '../services/api';
import { purgeApiCache, tokenOwner } from '../services/deviceData';

export interface DecodedUser {
  userId: string;
  tenantId: string;
  tenantName: string;
  displayName: string;
  roles: string[];
  dvAccess: boolean;
  /**
   * Round 5 §16.C — features.reentryMode flag from JWT claim. When true,
   * reentry-specific UI surfaces (advanced filters, eligibility section,
   * hold-attribution PII fields, coordinator dashboard PII) are visible.
   * Default false. Backend serialization gate (§16.B) is the primary
   * control; this flag drives UX-polish conditional renders.
   */
  reentryMode: boolean;
  exp: number;
}

export interface AuthContextType {
  token: string | null;
  user: DecodedUser | null;
  isAuthenticated: boolean;
  expiresIn: number;
  login: (accessToken: string, refreshToken: string, expiresIn?: number) => void;
  logout: () => void;
}

// eslint-disable-next-line react-refresh/only-export-components -- Standard pattern: context + provider in same file
export const AuthContext = createContext<AuthContextType>({
  token: null,
  user: null,
  isAuthenticated: false,
  expiresIn: 900,
  login: () => {},
  logout: () => {},
});

// eslint-disable-next-line react-refresh/only-export-components -- exported for vitest unit tests; used internally by AuthProvider
export function decodeJwtPayload(token: string): DecodedUser | null {
  try {
    const base64Url = token.split('.')[1];
    if (!base64Url) return null;
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    const payload = JSON.parse(jsonPayload);
    return {
      userId: payload.sub || payload.userId || '',
      tenantId: payload.tenantId || '',
      tenantName: payload.tenantName || '',
      displayName: payload.displayName || '',
      roles: payload.roles || [],
      dvAccess: payload.dvAccess === true,
      reentryMode: payload.reentryMode === true,
      exp: payload.exp || 0,
    };
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // Check expiry during initialization — not in an effect (avoids cascading setState)
  const [token, setToken] = useState<string | null>(() => {
    const stored = localStorage.getItem('fabt_access_token');
    if (stored) {
      const decoded = decodeJwtPayload(stored);
      if (decoded && decoded.exp * 1000 < Date.now()) {
        localStorage.removeItem('fabt_access_token');
        localStorage.removeItem('fabt_refresh_token');
        return null;
      }
    }
    return stored;
  });
  const [refreshToken, setRefreshToken] = useState<string | null>(() =>
    localStorage.getItem('fabt_refresh_token')
  );
  const [user, setUser] = useState<DecodedUser | null>(() => {
    const stored = localStorage.getItem('fabt_access_token');
    if (!stored) return null;
    const decoded = decodeJwtPayload(stored);
    if (decoded && decoded.exp * 1000 < Date.now()) return null;
    return decoded;
  });

  const [expiresIn, setExpiresIn] = useState(900); // default 15 min

  const login = useCallback((accessToken: string, newRefreshToken: string, tokenExpiresIn?: number) => {
    void purgeApiCache(); // the previous session may have ended without a sign-out
    localStorage.setItem('fabt_access_token', accessToken);
    localStorage.setItem('fabt_refresh_token', newRefreshToken);
    setToken(accessToken);
    setRefreshToken(newRefreshToken);
    setUser(decodeJwtPayload(accessToken));
    if (tokenExpiresIn) setExpiresIn(tokenExpiresIn);
  }, []);

  const logout = useCallback(() => {
    // Revoke the refresh family server-side first (fire-and-forget, <= 1 s), then clear locally.
    void revokeRefreshTokenOnServer(localStorage.getItem('fabt_refresh_token'));
    localStorage.removeItem('fabt_access_token');
    localStorage.removeItem('fabt_refresh_token');
    void purgeApiCache();
    setToken(null);
    setRefreshToken(null);
    setUser(null);
  }, []);

  // Another tab signed out or signed in as someone else: what this tab shows belongs to
  // the previous user, so drop it. A refreshed token for the same user is not a change.
  const owner = user?.userId ?? null;
  useEffect(() => {
    if (!owner) return undefined;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && e.key !== 'fabt_access_token') return;
      if (tokenOwner(localStorage.getItem('fabt_access_token')) !== owner) window.location.replace('/login');
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [owner]);

  const isAuthenticated = token !== null && user !== null;

  // Expose refreshToken for api.ts token refresh via window global.
  // Must be in useEffect — modifying external state during render triggers lint error.
  useEffect(() => {
    if (refreshToken) {
      (window as unknown as Record<string, string>).__fabt_refresh_token = refreshToken;
    }
  }, [refreshToken]);

  return (
    <AuthContext.Provider value={{ token, user, isAuthenticated, expiresIn, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}
