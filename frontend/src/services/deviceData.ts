/**
 * What this browser keeps about API data, and who it belongs to. Shelter staff share
 * devices, and some users may see DV shelters that the next user must not.
 */

/** Offline copies of API responses. The old name held copies not tied to a user. */
export const API_CACHE = 'api-cache-v2';
const API_CACHES = [API_CACHE, 'api-cache'];
/** Message to the service worker: the session changed, drop everything stored or still loading. */
export const PURGE_MESSAGE = 'fabt-purge-api-cache';

function claims(token: string | null | undefined): Record<string, unknown> | null {
  try {
    const part = token!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), (c) => c.charCodeAt(0))));
  } catch {
    return null;
  }
}

/** User id from an access token, or null. */
export function tokenOwner(token: string | null | undefined): string | null {
  const sub = claims(token)?.sub;
  return typeof sub === 'string' && sub ? sub : null;
}

/** The signed-in user's id, or null. */
export function currentOwner(): string | null {
  if (typeof localStorage === 'undefined') return null;
  return tokenOwner(localStorage.getItem('fabt_access_token'));
}

/**
 * Cache key for an API response: the URL plus the user and what they may see. A different
 * user, or the same user after losing DV access or a role, never gets the old copy.
 * Null means the response must not be stored or read.
 */
export function apiCacheKey(url: string, authorization: string | null): string | null {
  const c = claims(authorization?.replace(/^Bearer /i, ''));
  if (!c || typeof c.sub !== 'string' || !c.sub) return null;
  const scope = [c.sub, c.tenantId ?? '', c.dvAccess === true ? 'dv' : '', [...((c.roles as string[]) ?? [])].sort().join('+')].join('|');
  const keyed = new URL(url);
  keyed.searchParams.set('__owner', scope);
  return keyed.href;
}

/** Delete every offline copy of API data. Never throws: sign-in and sign-out must not depend on it. */
export async function purgeApiCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  // The worker also discards answers still on their way, which would otherwise be stored after this.
  if (typeof navigator !== 'undefined') navigator.serviceWorker?.controller?.postMessage(PURGE_MESSAGE);
  await Promise.all(API_CACHES.map((name) => caches.delete(name).catch(() => false)));
}
