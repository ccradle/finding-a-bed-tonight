import { describe, expect, it, vi } from 'vitest';
import { createTenantConfigLoader, type TenantConfig } from './tenantConfig';

function deferred() {
  let resolve!: (value: TenantConfig) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<TenantConfig>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('createTenantConfigLoader', () => {
  it('shares one request between concurrent callers for the same tenant', async () => {
    const pending = deferred();
    const fetcher = vi.fn(() => pending.promise);
    const load = createTenantConfigLoader(fetcher);

    const a = load('tenant-1');
    const b = load('tenant-1');
    const c = load('tenant-1');

    expect(fetcher).toHaveBeenCalledTimes(1);

    pending.resolve({ hold_duration_minutes: 90 });
    await expect(Promise.all([a, b, c])).resolves.toEqual([
      { hold_duration_minutes: 90 },
      { hold_duration_minutes: 90 },
      { hold_duration_minutes: 90 },
    ]);
  });

  it('fetches again once the earlier request has finished', async () => {
    const fetcher = vi.fn(async () => ({ dv_policy_enabled: false }));
    const load = createTenantConfigLoader(fetcher);

    await load('tenant-1');
    await load('tenant-1');

    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('keeps requests for different tenants separate', async () => {
    const fetcher = vi.fn(async (tenantId: string) => ({ tenantId }));
    const load = createTenantConfigLoader(fetcher);

    const [a, b] = await Promise.all([load('tenant-1'), load('tenant-2')]);

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(a).toEqual({ tenantId: 'tenant-1' });
    expect(b).toEqual({ tenantId: 'tenant-2' });
  });

  it('passes a failure to every waiting caller and lets the next call retry', async () => {
    const first = deferred();
    const fetcher = vi
      .fn<(tenantId: string) => Promise<TenantConfig>>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ contact: { email: '' } });
    const load = createTenantConfigLoader(fetcher);

    const a = load('tenant-1');
    const b = load('tenant-1');
    first.reject(new Error('429'));

    await expect(a).rejects.toThrow('429');
    await expect(b).rejects.toThrow('429');

    await expect(load('tenant-1')).resolves.toEqual({ contact: { email: '' } });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
