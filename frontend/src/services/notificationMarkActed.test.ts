import { describe, it, expect, vi, beforeEach } from 'vitest';

const post = vi.fn();
vi.mock('./api', () => ({ api: { post: (...args: unknown[]) => post(...args) } }));
vi.mock('../hooks/useNotifications', () => ({ FABT_NOTIFICATIONS_ACTED: 'fabt-notifications-acted' }));

import { markNotificationsActedByPayload } from './notificationMarkActed';

// Unit tests run without a browser; the helper only needs something to dispatch events on.
vi.stubGlobal('window', new EventTarget());

/** #403: one server call marks the caller's own notifications; the page no longer searches a page of 50. */
describe('markNotificationsActedByPayload', () => {
  beforeEach(() => post.mockReset());

  it('sends the field, the id and the outcome in one request and returns the count', async () => {
    post.mockResolvedValue({ ids: ['n1', 'n2'] });
    const count = await markNotificationsActedByPayload('referralId', 'ref-1', 'acted');
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/api/v1/notifications/mark', { field: 'referralId', value: 'ref-1', outcome: 'acted' });
    expect(count).toBe(2);
  });

  it('tells the bell which notifications were acted on', async () => {
    post.mockResolvedValue({ ids: ['n1'] });
    const seen: string[][] = [];
    const listener = (e: Event) => seen.push((e as CustomEvent<{ ids: string[] }>).detail.ids);
    window.addEventListener('fabt-notifications-acted', listener);
    try {
      await markNotificationsActedByPayload('reservationId', 'res-1', 'acted');
    } finally {
      window.removeEventListener('fabt-notifications-acted', listener);
    }
    expect(seen).toEqual([['n1']]);
  });

  it('does not tell the bell for a stale outcome or when nothing changed', async () => {
    const listener = vi.fn();
    window.addEventListener('fabt-notifications-acted', listener);
    try {
      post.mockResolvedValue({ ids: ['n1'] });
      await markNotificationsActedByPayload('referralId', 'ref-1', 'stale');
      post.mockResolvedValue({ ids: [] });
      expect(await markNotificationsActedByPayload('referralId', 'ref-2', 'acted')).toBe(0);
    } finally {
      window.removeEventListener('fabt-notifications-acted', listener);
    }
    expect(listener).not.toHaveBeenCalled();
  });

  it('makes no request without an id', async () => {
    expect(await markNotificationsActedByPayload('shelterId', '', 'acted')).toBe(0);
    expect(post).not.toHaveBeenCalled();
  });
});
