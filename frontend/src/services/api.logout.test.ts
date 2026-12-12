import { describe, it, expect, vi } from 'vitest';
import { revokeRefreshTokenOnServer } from './api';

/**
 * Pins the SPA half of refresh-token rotation (auth-brute-force-and-refresh-rotation
 * task 3.5): sign-out POSTs the refresh token to /api/v1/auth/logout with keepalive,
 * never throws, and gives up after the timeout so local sign-out is never delayed.
 */
describe('revokeRefreshTokenOnServer', () => {
  it('POSTs the refresh token to /auth/logout with keepalive and JSON body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    await revokeRefreshTokenOnServer('refresh.jwt.value', fetchMock as unknown as typeof fetch);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/api\/v1\/auth\/logout$/);
    expect(init.method).toBe('POST');
    expect(init.keepalive).toBe(true);
    expect(JSON.parse(init.body as string)).toEqual({ refreshToken: 'refresh.jwt.value' });
  });

  it('does nothing without a refresh token', async () => {
    const fetchMock = vi.fn();
    await revokeRefreshTokenOnServer(null, fetchMock as unknown as typeof fetch);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('swallows network failures', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(revokeRefreshTokenOnServer('t', fetchMock as unknown as typeof fetch)).resolves.toBeUndefined();
  });

  it('aborts after the timeout instead of waiting on a slow server', async () => {
    const fetchMock = vi.fn((_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
    );
    const started = Date.now();
    await revokeRefreshTokenOnServer('t', fetchMock as unknown as typeof fetch, 50);
    expect(Date.now() - started).toBeLessThan(1000);
    expect((fetchMock.mock.calls[0][1] as RequestInit).signal?.aborted).toBe(true);
  });
});
