import { useState, useEffect, useCallback, useRef } from 'react';
import { fetchEventSource } from '@microsoft/fetch-event-source';
import { useAuth } from '../auth/useAuth';
import { api } from '../services/api';

export interface Notification {
  id: string;
  eventType: string;
  data: Record<string, unknown>;
  timestamp: number;
  read: boolean;
  /**
   * Phase 3 task 7.4 of notification-deep-linking — third lifecycle state
   * beyond unread/read. A notification becomes {@code acted} when the user
   * completes the terminal domain action (accepts a referral, confirms a
   * hold, etc.). Set from the API response's {@code actedAt} timestamp.
   * Live SSE events default to false — the sse push does not currently
   * carry {@code actedAt}, which is fine because new live notifications
   * are never acted at arrival.
   */
  acted: boolean;
}

/**
 * Counts over ALL of the user's unread notifications, from GET /notifications/count.
 * The loaded list is a page (20) plus what the stream delivered (at most 50), so it cannot
 * answer "how many are critical" or "is there an escalation" for a user with more (#307).
 */
export interface CriticalSummary {
  critical: number;
  criticalEscalations: number;
  oldestEscalationReferralId: string | null;
}
const NO_CRITICALS: CriticalSummary = { critical: 0, criticalEscalations: 0, oldestEscalationReferralId: null };

function toSummary(data: Partial<CriticalSummary> | null | undefined): CriticalSummary {
  return {
    critical: typeof data?.critical === 'number' ? data.critical : 0,
    criticalEscalations: typeof data?.criticalEscalations === 'number' ? data.criticalEscalations : 0,
    oldestEscalationReferralId: typeof data?.oldestEscalationReferralId === 'string' ? data.oldestEscalationReferralId : null,
  };
}

interface UseNotificationsReturn {
  notifications: Notification[];
  unreadCount: number;
  criticalSummary: CriticalSummary;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  dismiss: (id: string) => void;
  loadMore: () => Promise<void>;
  hasMore: boolean;
  loadingMore: boolean;
  connected: boolean;
}

const MAX_NOTIFICATIONS = 50;
const PAGE_SIZE = 20;

/** Custom events dispatched on window for page-level refresh triggers */
export const SSE_REFERRAL_UPDATE = 'fabt:referral-update';
export const SSE_REFERRAL_EXPIRED = 'fabt:referral-expired';
export const SSE_AVAILABILITY_UPDATE = 'fabt:availability-update';

/** coc-admin-escalation Session 5 — admin queue + policy live updates.
 * The DvEscalationsTab subscribes to these via the useDvEscalationQueue hook.
 * Single SSE connection per session — these events are dispatched as window
 * custom events from the existing useNotifications onmessage handler, NOT via
 * a parallel EventSource (D20 conformance with archived sse-stability spec). */
export const SSE_DV_QUEUE_UPDATE = 'fabt:dv-queue-update';
export const SSE_DV_POLICY_UPDATE = 'fabt:dv-policy-update';

/**
 * Custom event dispatched by {@code markNotificationsActedByPayload} after
 * the PATCH batch succeeds, so the bell can flip the affected rows to the
 * acted visual state without waiting for a page reload. {@code detail} is
 * {@code { ids: string[] }} — the notification IDs that were PATCHed.
 *
 * Phase 3 task 7.4 of notification-deep-linking. Avoids pulling the full
 * notification list through a refetch for a single coordinator action.
 */
export const FABT_NOTIFICATIONS_ACTED = 'fabt:notifications-acted';

/**
 * SSE notification stream with persistent DB-backed badge count.
 *
 * T-37:  Badge count initialized from REST on mount (source of truth).
 * T-37a: Handles "notification" SSE event type for persistent notifications.
 * T-38:  SSE events increment/decrement count from REST baseline.
 * T-39:  Deduplicates by notification ID — catch-up + real-time no-ops.
 *
 * Reconciliation strategy (Alex/Design D4):
 * - REST count is the source of truth on mount.
 * - SSE events that arrive BEFORE the REST response are buffered.
 * - After REST baseline is set, buffered events are reconciled.
 * - SSE events that arrive AFTER REST baseline increment/decrement.
 */
/** Wait before reconnecting after the server ended the stream normally. */
export const STREAM_CLOSED_RETRY_MS = 5000;
/** Wait before reconnecting after the server replaced this stream with a newer window's. */
export const STREAM_REPLACED_RETRY_MS = 60000;

export function useNotifications(): UseNotificationsReturn {
  const { token, isAuthenticated } = useAuth();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [connected, setConnected] = useState(false);
  // T-37: REST-sourced unread count — source of truth for badge
  const [restUnreadCount, setRestUnreadCount] = useState(0);
  // T-38: SSE-driven delta from REST baseline
  const [sseDelta, setSseDelta] = useState(0);
  const restCountLoaded = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const retryCountRef = useRef(0);
  // T-39: Set of notification IDs already seen (dedup catch-up + real-time)
  const seenIdsRef = useRef<Set<string>>(new Set());
  // Pagination state
  const [hasMoreState, setHasMoreState] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const pageRef = useRef(0);

  // #307: server-side critical counts for the banner. Refreshed, never adjusted locally.
  const [criticalSummary, setCriticalSummary] = useState<CriticalSummary>(NO_CRITICALS);
  const summaryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshCriticalSummary = useCallback(() => {
    // Coalesce bursts (stream catch-up delivers up to 50 at once) into one request.
    if (summaryTimerRef.current) clearTimeout(summaryTimerRef.current);
    summaryTimerRef.current = setTimeout(() => {
      summaryTimerRef.current = null;
      api.get<Partial<CriticalSummary>>('/api/v1/notifications/count')
        .then((data) => setCriticalSummary(toSummary(data)))
        .catch(() => { /* keep the last known counts */ });
    }, 300);
  }, []);
  useEffect(() => () => { if (summaryTimerRef.current) clearTimeout(summaryTimerRef.current); }, []);

  // Badge count = REST baseline + SSE delta
  const unreadCount = Math.max(0, restUnreadCount + sseDelta);

  // T-37: Clear dedup state on auth change (prevents cross-user state leak).
  // Uses a ref to track the previous auth state and reset on transition.
  const prevAuthRef = useRef(isAuthenticated);
  useEffect(() => {
    if (prevAuthRef.current !== isAuthenticated) {
      prevAuthRef.current = isAuthenticated;
      seenIdsRef.current.clear();
      restCountLoaded.current = false;
    }
  });

  // T-37 + T-40: Fetch unread count AND notification list from REST on mount.
  // REST is the source of truth for initial state. SSE adds real-time updates on top.
  // Alex: "Badge count and notification list must both come from REST. SSE is the bonus."
  useEffect(() => {
    if (!isAuthenticated || !token) return;

    seenIdsRef.current.clear();
    restCountLoaded.current = false;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const baseUrl = import.meta.env.VITE_API_URL || '';
    const headers = { 'Authorization': `Bearer ${token}` };

    // Fetch count + list in parallel
    Promise.all([
      fetch(`${baseUrl}/api/v1/notifications/count`, { headers, signal: controller.signal })
        .then((r) => r.ok ? r.json() : Promise.reject()),
      fetch(`${baseUrl}/api/v1/notifications?unread=true&page=0&size=${PAGE_SIZE}`, { headers, signal: controller.signal })
        .then((r) => r.ok ? r.json() : Promise.reject()),
    ])
      .then(([countData, listData]: [{ unread: number } & Partial<CriticalSummary>, { items: Array<Record<string, unknown>>; hasMore: boolean }]) => {
        setRestUnreadCount(countData.unread);
        setCriticalSummary(toSummary(countData));
        restCountLoaded.current = true;
        setSseDelta(0);
        setHasMoreState(listData.hasMore);
        pageRef.current = 0;

        // Populate notifications from REST — each item has id, type, severity, payload, createdAt
        const restNotifications: Notification[] = (listData.items || []).map((item) => {
          const id = String(item.id || '');
          seenIdsRef.current.add(id); // Mark as seen for SSE dedup
          return {
            id,
            eventType: String(item.type || 'notification'),
            data: item as Record<string, unknown>,
            timestamp: item.createdAt ? new Date(String(item.createdAt)).getTime() : Date.now(),
            read: !!item.readAt,
            acted: !!item.actedAt,
          };
        });
        setNotifications(restNotifications);
      })
      .catch(() => {
        // REST failed or timed out — unlock SSE delta so badge still works
        restCountLoaded.current = true;
      })
      .finally(() => clearTimeout(timeout));

    return () => { controller.abort(); clearTimeout(timeout); };
  }, [isAuthenticated, token]);

  // T-41: Mark as read — calls REST, updates local state, decrements count
  const markRead = useCallback(async (id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    setSseDelta((d) => d - 1);
    try {
      await api.patch<void>(`/api/v1/notifications/${id}/read`);
    } catch { /* best-effort — local state already updated */ }
    refreshCriticalSummary();
  }, [refreshCriticalSummary]);

  // Phase 3 task 7.4 — listen for markActed events dispatched by the
  // markNotificationsActedByPayload helper after its PATCH batch succeeds.
  // Flips local state to acted=true (and read=true if not already) for the
  // affected IDs so the bell shows the acted visual immediately, without
  // waiting for the next mount-time REST baseline fetch. Avoids full bell
  // refetch for a single coordinator action.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      const ids: string[] = detail?.ids ?? [];
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      setNotifications((prev) => prev.map((n) =>
        idSet.has(n.id) ? { ...n, acted: true, read: true } : n,
      ));
      refreshCriticalSummary();
    };
    window.addEventListener(FABT_NOTIFICATIONS_ACTED, handler);
    return () => window.removeEventListener(FABT_NOTIFICATIONS_ACTED, handler);
  }, [refreshCriticalSummary]);

  // T-42: Mark all as read — calls REST, updates local state (excludes CRITICAL per D3)
  const markAllRead = useCallback(async () => {
    setNotifications((prev) => prev.map((n) =>
      n.data?.severity === 'CRITICAL' ? n : { ...n, read: true }
    ));
    // Count how many non-CRITICAL were unread
    setNotifications((prev) => {
      const criticalUnread = prev.filter((n) => !n.read && n.data?.severity === 'CRITICAL').length;
      setRestUnreadCount(criticalUnread);
      setSseDelta(0);
      return prev;
    });
    try {
      await api.post<void>('/api/v1/notifications/read-all');
    } catch { /* best-effort */ }
  }, []);

  const dismiss = useCallback(async (id: string) => {
    let wasUnread = false;
    setNotifications((prev) => {
      const target = prev.find((n) => n.id === id);
      if (target && !target.read) wasUnread = true;
      return prev.filter((n) => n.id !== id);
    });
    if (wasUnread) setSseDelta((d) => d - 1);
    try {
      await api.patch<void>(`/api/v1/notifications/${id}/read`);
    } catch { /* best-effort — local state already updated */ }
    refreshCriticalSummary();
  }, [refreshCriticalSummary]);

  const loadMore = useCallback(async () => {
    if (!hasMoreState || loadingMore) return;
    setLoadingMore(true);
    const nextPage = pageRef.current + 1;
    try {
      const data = await api.get<{ items: Array<Record<string, unknown>>; hasMore: boolean }>(
        `/api/v1/notifications?unread=true&page=${nextPage}&size=${PAGE_SIZE}`
      );
      pageRef.current = nextPage;
      setHasMoreState(data.hasMore);
      const newNotifications: Notification[] = (data.items || [])
        .filter((item) => !seenIdsRef.current.has(String(item.id || '')))
        .map((item) => {
          const id = String(item.id || '');
          seenIdsRef.current.add(id);
          return {
            id,
            eventType: String(item.type || 'notification'),
            data: item as Record<string, unknown>,
            timestamp: item.createdAt ? new Date(String(item.createdAt)).getTime() : Date.now(),
            read: !!item.readAt,
            acted: !!item.actedAt,
          };
        });
      setNotifications((prev) => [...prev, ...newNotifications]);
    } catch { /* best-effort */ }
    finally { setLoadingMore(false); }
  }, [hasMoreState, loadingMore]);

  // T-39: Deduplicated add — ignores catch-up notifications already seen via SSE
  const addNotification = useCallback((eventType: string, data: Record<string, unknown>, eventId: string) => {
    const id = eventId || String(Date.now());
    if (seenIdsRef.current.has(id)) return; // T-39: dedup
    seenIdsRef.current.add(id);
    // Cap dedup set to prevent unbounded growth in long-lived sessions
    if (seenIdsRef.current.size > MAX_NOTIFICATIONS * 2) {
      const entries = Array.from(seenIdsRef.current);
      seenIdsRef.current = new Set(entries.slice(-MAX_NOTIFICATIONS));
    }

    setNotifications((prev) => {
      // Also check by ID in existing array (belt and suspenders)
      if (prev.some((n) => n.id === id)) return prev;
      const notification: Notification = {
        id,
        eventType,
        data,
        timestamp: Date.now(),
        read: false,
        // Live SSE pushes are never acted at arrival — the acted state
        // only flips after a successful terminal action via the frontend
        // markNotificationsActedByPayload helper (Phase 3 task 7.2/7.3).
        acted: false,
      };
      return [notification, ...prev].slice(0, MAX_NOTIFICATIONS);
    });

    // T-38: Increment SSE delta (only after REST baseline loaded)
    if (restCountLoaded.current) {
      setSseDelta((d) => d + 1);
    }
    // #307: a critical arrival changes the banner's counts; ask the server for them.
    if (data?.severity === 'CRITICAL') refreshCriticalSummary();
  }, [refreshCriticalSummary]);

  useEffect(() => {
    if (!isAuthenticated || !token) return;

    const abortController = new AbortController();
    abortRef.current = abortController;
    // Why the stream last ended: the server ended it ('closed'), or ended it because this
    // person opened more windows than the server keeps streams for ('replaced').
    let ended: 'closed' | 'replaced' | null = null;

    const baseUrl = import.meta.env.VITE_API_URL || '';
    const url = `${baseUrl}/api/v1/notifications/stream`;

    fetchEventSource(url, {
      headers: {
        'Authorization': `Bearer ${token}`,
      },
      signal: abortController.signal,
      openWhenHidden: false,

      async onopen(response) {
        if (response.ok) {
          setConnected(true);
          retryCountRef.current = 0;
        } else {
          throw new Error(`SSE connection failed: ${response.status}`);
        }
      },

      onmessage(ev) {
        retryCountRef.current = 0;

        switch (ev.event) {
          case 'connected':
            break;

          // The server is about to end this stream in favour of a newer window (#404).
          case 'replaced':
            ended = 'replaced';
            break;

          case 'heartbeat':
            break;

          case 'refresh':
            // Server says gap too large — refetch REST count and trigger page refreshes
            api.get<{ unread: number } & Partial<CriticalSummary>>('/api/v1/notifications/count')
              .then((data) => {
                setRestUnreadCount(data.unread);
                setSseDelta(0);
                setCriticalSummary(toSummary(data));
              })
              .catch(() => {});
            window.dispatchEvent(new Event(SSE_REFERRAL_UPDATE));
            window.dispatchEvent(new Event(SSE_AVAILABILITY_UPDATE));
            break;

          // T-37a: Persistent notification events from NotificationPersistenceService
          case 'notification':
            try {
              const notifData = JSON.parse(ev.data);
              addNotification(notifData.type || 'notification', notifData, ev.id);
            } catch { /* malformed event */ }
            break;

          // Existing domain events (SSE push from NotificationService.onDomainEvent)
          case 'dv-referral.responded':
          case 'dv-referral.requested':
            try {
              const referralData = JSON.parse(ev.data);
              addNotification(ev.event, referralData, ev.id);
              window.dispatchEvent(new Event(SSE_REFERRAL_UPDATE));
            } catch { /* malformed event */ }
            break;

          case 'dv-referral.expired':
            try {
              const expiredData = JSON.parse(ev.data);
              addNotification(ev.event, expiredData, ev.id);
              window.dispatchEvent(new CustomEvent(SSE_REFERRAL_EXPIRED, { detail: expiredData }));
            } catch { /* malformed event */ }
            break;

          case 'availability.updated':
            try {
              const availData = JSON.parse(ev.data);
              addNotification(ev.event, availData, ev.id);
              window.dispatchEvent(new Event(SSE_AVAILABILITY_UPDATE));
            } catch { /* malformed event */ }
            break;

          // coc-admin-escalation Session 5: four new event types for the
          // admin queue + policy editor. Dispatched as window custom events
          // (NOT bell notifications) so the DvEscalationsTab can refetch the
          // queue without polluting the global notification list. The badge
          // already increments via the persisted 'notification' SSE event
          // (CRITICAL escalations) — these queue-update events are extra
          // fan-out to drive the admin tab UI in real time.
          case 'referral.claimed':
          case 'referral.released':
          case 'referral.queue-changed':
            try {
              const queueData = JSON.parse(ev.data);
              window.dispatchEvent(new CustomEvent(SSE_DV_QUEUE_UPDATE, {
                detail: { eventType: ev.event, ...queueData },
              }));
            } catch { /* malformed event */ }
            break;

          case 'referral.policy-updated':
            try {
              const policyData = JSON.parse(ev.data);
              window.dispatchEvent(new CustomEvent(SSE_DV_POLICY_UPDATE, {
                detail: policyData,
              }));
            } catch { /* malformed event */ }
            break;

          default:
            break;
        }
      },

      onerror() {
        setConnected(false);
        if (ended) {
          // The server ended the stream normally (a restart, an access change, or too many
          // windows). Reconnect after the delay the server advertises; wait longer when
          // replaced, so windows beyond the limit take turns slowly, not every few seconds.
          const delay = ended === 'replaced' ? STREAM_REPLACED_RETRY_MS : STREAM_CLOSED_RETRY_MS;
          ended = null;
          return delay + delay * 0.2 * Math.random();
        }
        retryCountRef.current++;
        const baseDelay = Math.min(1000 * Math.pow(2, retryCountRef.current - 1), 30000);
        const jitter = baseDelay * 0.3 * Math.random();
        return baseDelay + jitter;
      },

      onclose() {
        setConnected(false);
        // fetchEventSource only retries after an error. Without this a stream the server ended
        // stayed closed until the page was reloaded (#404).
        ended = ended ?? 'closed';
        throw new Error('stream ended by the server');
      },
    });

    return () => {
      abortController.abort();
      abortRef.current = null;
      setConnected(false);
    };
  }, [isAuthenticated, token, addNotification]);

  return {
    notifications,
    unreadCount,
    criticalSummary,
    markRead,
    markAllRead,
    dismiss,
    loadMore,
    hasMore: hasMoreState,
    loadingMore,
    connected,
  };
}
