import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { groupedRefresh } from './groupedRefresh';

describe('groupedRefresh', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it('answers a burst with one refresh, after the wait', async () => {
    const refresh = vi.fn(async () => undefined);
    const group = groupedRefresh(refresh, { waitMs: 1000, spreadMs: 0 });
    for (let i = 0; i < 20; i++) group.signal();
    await vi.advanceTimersByTimeAsync(999);
    expect(refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps refreshing during a steady flow of signals', async () => {
    const refresh = vi.fn(async () => undefined);
    const group = groupedRefresh(refresh, { waitMs: 1000, spreadMs: 0 });
    for (let i = 0; i < 50; i++) {
      group.signal();
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(refresh.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(refresh.mock.calls.length).toBeLessThanOrEqual(5);
  });

  it('never overlaps, and refreshes once more for signals that came meanwhile', async () => {
    let finish = () => {};
    const refresh = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const group = groupedRefresh(refresh, { waitMs: 1000, spreadMs: 0 });
    group.signal();
    await vi.advanceTimersByTimeAsync(1000);
    group.signal();
    group.signal();
    await vi.advanceTimersByTimeAsync(5000);
    expect(refresh).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('spreads pages over time', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const refresh = vi.fn(async () => undefined);
    groupedRefresh(refresh, { waitMs: 1000, spreadMs: 2000 }).signal();
    await vi.advanceTimersByTimeAsync(1999);
    expect(refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('works again after a failed refresh', async () => {
    const refresh = vi.fn(async () => { throw new Error('offline'); });
    const group = groupedRefresh(refresh, { waitMs: 1000, spreadMs: 0 });
    group.signal();
    await vi.advanceTimersByTimeAsync(1000);
    group.signal();
    await vi.advanceTimersByTimeAsync(1000);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('does nothing once cancelled', async () => {
    const refresh = vi.fn(async () => undefined);
    const group = groupedRefresh(refresh, { waitMs: 1000, spreadMs: 0 });
    group.signal();
    group.cancel();
    group.signal();
    await vi.advanceTimersByTimeAsync(5000);
    expect(refresh).not.toHaveBeenCalled();
  });
});
