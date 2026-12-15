import { describe, it, expect, vi, afterEach } from 'vitest';
import { apiCacheKey, purgeApiCache, tokenOwner } from './deviceData';

const b64 = (o: unknown) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const token = (c: Record<string, unknown>) => `h.${b64(c)}.s`;
const A = { sub: 'user-a', tenantId: 't1', dvAccess: true, roles: ['COORDINATOR'], displayName: 'Zoë' };
const URL_ = 'http://x/api/v1/shelters?active=true';
const key = (c: Record<string, unknown>) => apiCacheKey(URL_, `Bearer ${token(c)}`);

afterEach(() => vi.unstubAllGlobals());

describe('offline copies belong to one user', () => {
  it('the same user gets the same key after a token refresh', () => {
    expect(key({ ...A, exp: 1 })).toBe(key({ ...A, exp: 2 }));
    expect(key(A)).toContain('active=true');
  });
  it('another user, another tenant, lost DV access or a lost role never shares a key', () => {
    const keys = [A, { ...A, sub: 'user-b' }, { ...A, tenantId: 't2' }, { ...A, dvAccess: false }, { ...A, roles: [] }].map(key);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('no readable user means nothing is stored or read', () => {
    for (const h of [null, '', 'Bearer ', 'Bearer junk', 'Bearer a.b.c', `Bearer ${token({ tenantId: 't1' })}`]) expect(apiCacheKey(URL_, h), String(h)).toBeNull();
    expect(tokenOwner(undefined)).toBeNull();
  });
  it('purge removes both the current and the older cache, and never throws', async () => {
    const gone: string[] = [];
    vi.stubGlobal('caches', { delete: async (n: string) => { gone.push(n); if (n === 'api-cache') throw new Error('x'); return true; } });
    await purgeApiCache();
    expect(gone.sort()).toEqual(['api-cache', 'api-cache-v2']);
  });
});
