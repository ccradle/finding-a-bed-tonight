import { api } from './api';
import { FABT_NOTIFICATIONS_ACTED } from '../hooks/useNotifications';

/**
 * Outcome of a user's interaction with a deep-linked notification.
 *
 * - {@code 'acted'} — the user successfully completed the operational
 *   response (accepted a referral, confirmed/cancelled a hold, etc.).
 *   PATCH /api/v1/notifications/{id}/acted records the completion; the
 *   notification bell then shows it as acted (three-state visuals — task 7.4).
 *
 * - {@code 'stale'} — the user saw the notification but did not complete
 *   the workflow (the deep-link target was gone, the user dismissed without
 *   acting, etc.). PATCH /api/v1/notifications/{id}/read records that it
 *   was seen without marking it acted. Preserves the distinction between
 *   "I acted" and "I saw too late" in lifecycle state (Design D3).
 */
export type MarkActedOutcome = 'acted' | 'stale';

/**
 * Mark every notification whose payload field matches the given value
 * as acted (successful action) or read (stale fallback) by the calling user.
 *
 * <p>Phase 3 task 7.1 of notification-deep-linking. Operationalizes D3:
 * {@code markActed} only fires on SUCCESSFUL terminal actions; the
 * {@code 'stale'} outcome marks the notification read (via {@code /read})
 * without marking it acted, preserving the "I saw it but did not complete"
 * distinction.</p>
 *
 * <p>One server call does the work: the server finds the caller's own
 * notifications about that referral, hold or shelter among all of them and
 * marks them. (Before #403 the page fetched 50 notifications and searched
 * them itself, which missed the match for anyone with many critical ones.)
 * Callers (CoordinatorDashboard, DvEscalationsTab modal, MyPastHoldsPage)
 * fire this after a successful domain action:</p>
 *
 * <pre>
 *   await api.patch(`/api/v1/dv-referrals/${id}/accept`, {});
 *   await markNotificationsActedByPayload('referralId', id, 'acted');
 * </pre>
 *
 * <p>Returns the count of notifications that changed.</p>
 */
export async function markNotificationsActedByPayload(
  payloadField: 'referralId' | 'reservationId' | 'shelterId',
  payloadValue: string,
  outcome: MarkActedOutcome = 'acted',
): Promise<number> {
  if (!payloadValue) return 0;
  const response = await api.post<{ ids: string[] }>('/api/v1/notifications/mark', {
    field: payloadField,
    value: payloadValue,
    outcome,
  });
  const ids = response?.ids ?? [];
  if (ids.length === 0) return 0;
  // Phase 3 task 7.4 — tell the bell that these notifications just flipped
  // acted=true so the three-state visuals update without waiting for a page
  // reload. Dispatched only for the 'acted' outcome; 'stale' marks-as-read
  // which the existing markRead local-state path already handles when the
  // user next interacts with the row.
  if (outcome === 'acted' && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(FABT_NOTIFICATIONS_ACTED, {
      detail: { ids },
    }));
  }
  return ids.length;
}
