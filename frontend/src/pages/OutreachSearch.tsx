import { useState, useEffect, useCallback, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FormattedMessage, useIntl, type IntlShape } from 'react-intl';
import { api, ApiError } from '../services/api';
import { enqueueAction, type ReplayResult } from '../services/offlineQueue';
import { markNotificationsActedByPayload } from '../services/notificationMarkActed';
import { DataAge } from '../components/DataAge';
import { RuleTags } from '../components/RuleTags';
import { clockTime } from '../utils/clock';
import { OldCountAdvice } from '../components/OldCountAdvice';
import { NearPlaceFilter, type StartPoint } from '../components/NearPlaceFilter';
import { isOldCount } from '../utils/countAge';
import { text, weight, leading } from '../theme/typography';
import { color } from '../theme/colors';
import { getPopulationTypeLabel } from '../utils/populationTypeLabels';
import { directionsUrl } from '../utils/directionsUrl';
import { SSE_REFERRAL_UPDATE, SSE_AVAILABILITY_UPDATE } from '../hooks/useNotifications';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useAuth } from '../auth/useAuth';
import { useActiveCounties } from '../hooks/useActiveCounties';
import { groupedRefresh } from '../utils/groupedRefresh';
import { EligibilityCriteriaDisplay } from '../components/EligibilityCriteriaDisplay';
import { parseEligibilityCriteria } from '../types/eligibilityCriteria';
import { HoldDialog, type HoldAttribution } from '../components/HoldDialog';
import { parseSearchDeepLink } from './searchDeepLink';

const POPULATION_TYPES = [
  { value: '', labelId: 'search.allTypes' },
  { value: 'SINGLE_ADULT', labelId: 'search.singleAdult' },
  { value: 'FAMILY_WITH_CHILDREN', labelId: 'search.family' },
  { value: 'WOMEN_ONLY', labelId: 'search.womenOnly' },
  { value: 'VETERAN', labelId: 'search.veteran' },
  { value: 'YOUTH_18_24', labelId: 'search.youth1824' },
  { value: 'YOUTH_UNDER_18', labelId: 'search.youthUnder18' },
  { value: 'DV_SURVIVOR', labelId: 'search.dvSurvivor' },
];

// transitional-reentry-support slice 4 §8 — shelter taxonomy values.
// Order intentional: high-frequency types first (EMERGENCY, TRANSITIONAL),
// reentry-specific later, DV last (gated on dvAccess at render time
// per warroom H1 — non-dvAccess users never see the DV chip).
const SHELTER_TYPES = [
  'EMERGENCY',
  'TRANSITIONAL',
  'REENTRY_TRANSITIONAL',
  'PERMANENT_SUPPORTIVE',
  'RAPID_REHOUSING',
  'SUBSTANCE_USE_TREATMENT',
  'MENTAL_HEALTH_TREATMENT',
  'DV',
] as const;

interface PopulationAvailability {
  populationType: string;
  bedsTotal: number;
  bedsOccupied: number;
  bedsOnHold: number;
  bedsAvailable: number;
  acceptingNewGuests: boolean;
  overflowBeds: number;
}

interface ConstraintsSummary {
  petsAllowed: boolean;
  wheelchairAccessible: boolean;
  sobrietyRequired: boolean;
  idRequired: boolean;
  referralRequired: boolean;
  // Present only when stored, and never for a DV shelter (shelter-facts D6).
  curfewTime?: string;
  maxStayDays?: number;
  intakeHours?: string;
  documentationRequired?: string[];
}

interface BedSearchResult {
  shelterId: string;
  shelterName: string;
  address: string;
  phone: string;
  latitude: number;
  longitude: number;
  availability: PopulationAvailability[];
  dataAgeSeconds: number | null;
  dataFreshness: string;
  distanceMiles: number | null;
  /** Absent when the shelter has no stored rules: not the same as "nothing required". */
  constraints?: ConstraintsSummary | null;
  surgeActive: boolean;
  dvShelter: boolean;
  // transitional-reentry-support slice 4 §8.1, §9.2 (prereq §5.2 backend).
  // Nullable on the wire — not every shelter has these set yet.
  shelterType: string | null;
  county: string | null;
  requiresVerificationCall: boolean;
}

interface ReferralToken {
  id: string;
  shelterId: string;
  /** Snapshotted at token creation — survives shelter rename/offline refresh (Darius persona). */
  shelterName?: string;
  status: string;
  urgency: string;
  householdSize: number;
  populationType: string;
  createdAt: string;
  expiresAt: string;
  remainingSeconds: number | null;
  rejectionReason: string | null;
  shelterPhone: string | null;
}

function formatReferralListTime(iso: string, intl: IntlShape): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return intl.formatTime(d, { hour: 'numeric', minute: '2-digit' });
}

function referralStatusLabel(status: string, intl: IntlShape): string {
  switch (status) {
    case 'ACCEPTED':
      return intl.formatMessage({ id: 'referral.statusAccepted' });
    case 'REJECTED':
      return intl.formatMessage({ id: 'referral.statusRejected' });
    case 'PENDING':
      return intl.formatMessage({ id: 'referral.statusPending' });
    case 'EXPIRED':
      return intl.formatMessage({ id: 'referral.expired' });
    case 'SHELTER_CLOSED':
      return intl.formatMessage({ id: 'referral.statusShelterClosed' });
    default:
      return status;
  }
}

interface BedSearchResponse {
  results: BedSearchResult[];
  totalCount: number;
}

interface ShelterConstraints {
  sobrietyRequired: boolean;
  idRequired: boolean;
  referralRequired: boolean;
  petsAllowed: boolean;
  wheelchairAccessible: boolean;
  curfewTime: string | null;
  maxStayDays: number | null;
  populationTypesServed: string[];
  // Slice 4 §10.7 — eligibility_criteria as raw JSON string from
  // ShelterConstraintsDto. Parsed via parseEligibilityCriteria into
  // structured form when rendered by EligibilityCriteriaDisplay.
  eligibilityCriteria?: string | null;
}

interface ShelterCapacity {
  populationType: string;
  bedsTotal: number;
}

interface AvailabilityDto {
  populationType: string;
  bedsTotal: number;
  bedsOccupied: number;
  bedsOnHold: number;
  bedsAvailable: number;
  acceptingNewGuests: boolean;
  snapshotTs: string;
  dataAgeSeconds: number;
  dataFreshness: string;
}

interface ShelterDetail {
  shelter: {
    id: string;
    name: string;
    addressStreet: string;
    addressCity: string;
    addressState: string;
    addressZip: string;
    phone: string;
    latitude: number;
    longitude: number;
    dvShelter: boolean;
    updatedAt: string;
  };
  constraints: ShelterConstraints | null;
  capacities: ShelterCapacity[];
  availability: AvailabilityDto[];
  data_age_seconds?: number;
  data_freshness?: string;
}

interface SurgeEventResponse {
  id: string;
  status: string;
  reason: string;
  activatedAt: string;
}

interface ReservationResponse {
  id: string;
  shelterId: string;
  shelterName: string | null;
  populationType: string;
  status: string;
  expiresAt: string;
  remainingSeconds: number;
  createdAt: string;
  notes: string | null;
}

export function OutreachSearch() {
  const intl = useIntl();
  const { isOnline } = useOnlineStatus();
  const { isAuthenticated, user } = useAuth();
  const { counties, loading: countiesLoading } = useActiveCounties();
  // chat-command-interface design D9 — "Open in form" deep links carry the parsed
  // slots (?pop=&county=&petsAllowed=&wheelchairAccessible=&acceptsFelonies=&types=)
  // so the chat never dead-ends. Initial state reads them once; a later navigation to
  // the same route with new params (sheet open on this page) is applied by the effect.
  const location = useLocation();
  const deepLink = parseSearchDeepLink(location.search);
  const [results, setResults] = useState<BedSearchResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [populationType, setPopulationType] = useState(deepLink.pop ?? '');
  const [petsAllowed, setPetsAllowed] = useState(deepLink.petsAllowed);
  const [wheelchairAccessible, setWheelchairAccessible] = useState(deepLink.wheelchairAccessible);
  // Slice 4 §8.3 + §9.3 + §17.M1 — advanced filters (collapsed in
  // <details> per warroom M1; chip group for shelter types per H2;
  // DV chip gated on dvAccess at render time per H1).
  const [shelterTypes, setShelterTypes] = useState<string[]>(deepLink.types);
  const [county, setCounty] = useState(deepLink.county ?? '');
  // Where the search starts from. In memory only (location-and-map L5): not in storage or the URL.
  const [startPoint, setStartPoint] = useState<StartPoint | null>(null);
  const [radiusMiles, setRadiusMiles] = useState<number | null>(null);
  // True when the list on screen came from a search with a starting point. Distances are shown
  // from this, not from the field, so a failed or superseded search never mislabels the list.
  const [resultsLocated, setResultsLocated] = useState(false);
  const searchSeq = useRef(0);
  const [acceptsFelonies, setAcceptsFelonies] = useState(deepLink.acceptsFelonies);
  const [searchText, setSearchText] = useState('');
  // A later navigation to this route with new params (the chat sheet open on this
  // page) re-applies them; the first render already read them via the initializers.
  const appliedDeepLinkRef = useRef(location.search);
  useEffect(() => {
    if (appliedDeepLinkRef.current === location.search) return;
    appliedDeepLinkRef.current = location.search;
    const d = parseSearchDeepLink(location.search);
    if (!d.any) return;
    setPopulationType(d.pop ?? '');
    setPetsAllowed(d.petsAllowed);
    setWheelchairAccessible(d.wheelchairAccessible);
    setShelterTypes(d.types);
    setCounty(d.county ?? '');
    setAcceptsFelonies(d.acceptsFelonies);
    setSearchText('');
    // a link from chat states the whole search; chat sends no starting point
    setStartPoint(null);
    setRadiusMiles(null);
  }, [location.search]);
  const [selectedShelter, setSelectedShelter] = useState<ShelterDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [activeSurge, setActiveSurge] = useState<SurgeEventResponse | null>(null);
  const [reservations, setReservations] = useState<ReservationResponse[]>([]);
  const [holdingShelterId, setHoldingShelterId] = useState<string | null>(null);
  const [holdPopType, setHoldPopType] = useState<string | null>(null);
  const [showReservations, setShowReservations] = useState(false);
  // Slice 4 §11 — hold-creation dialog state. Replaces the prior
  // instant-POST flow on chip-button click. Click → open dialog →
  // Confirm submits with optional attribution. Operators placing
  // routine no-attribution holds can hit Enter to confirm
  // immediately (warroom H2 — Confirm is auto-focused).
  const [holdDialog, setHoldDialog] = useState<{
    shelterId: string; shelterName: string; populationType: string;
    /** undefined when the hold was not opened from a search result. */
    countAgeSeconds?: number | null;
  } | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const detailModalRef = useRef<HTMLDivElement>(null);
  const referralModalRef = useRef<HTMLDivElement>(null);

  // Queued holds state (offline)
  interface QueuedHold {
    shelterId: string;
    shelterName: string;
    populationType: string;
    idempotencyKey: string;
    timestamp: number;
    status: 'QUEUED' | 'SENDING' | 'CONFIRMED' | 'CONFLICTED' | 'EXPIRED' | 'FAILED';
  }
  const [queuedHolds, setQueuedHolds] = useState<QueuedHold[]>([]);

  // DV referral state
  const [referralModal, setReferralModal] = useState<{ shelterId: string; shelterName: string; popType: string } | null>(null);
  const [referralForm, setReferralForm] = useState({ householdSize: 1, urgency: 'STANDARD', specialNeeds: '', callbackNumber: '' });
  const [referralSubmitting, setReferralSubmitting] = useState(false);
  const [myReferrals, setMyReferrals] = useState<ReferralToken[]>([]);
  const [referralListError, setReferralListError] = useState<string | null>(null);
  const [showReferrals, setShowReferrals] = useState(false);
  const [referralSentTo, setReferralSentTo] = useState<string | null>(null);
  const referralsPanelRef = useRef<HTMLDivElement>(null);
  const [offlineReferralShelterId, setOfflineReferralShelterId] = useState<string | null>(null);
  const [referralError, setReferralError] = useState<string | null>(null);

  // "Request screening" in chat: open the request form for that shelter. The shelter travels in the router
  // state, which is cleared at once, so a reload or Back does not open the form again.
  const navigate = useNavigate();
  const asked = (location.state as { requestScreening?: { shelterId: string; shelterName: string; populationType: string } } | null)?.requestScreening;
  useEffect(() => {
    if (!asked) return;
    navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, { replace: true, state: null });
    if (!isOnline) { setOfflineReferralShelterId(asked.shelterId); return; }
    setReferralError(null);
    setReferralModal({ shelterId: asked.shelterId, shelterName: asked.shelterName, popType: asked.populationType });
  }, [asked, isOnline, navigate, location.pathname, location.search, location.hash]);

  /** `keepList`: leave the results on screen until the new ones arrive. */
  const fetchBeds = useCallback(async (keepList = false) => {
    const seq = ++searchSeq.current;
    if (!keepList) setLoading(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {};
      if (populationType) body.populationType = populationType;
      const constraints: Record<string, boolean> = {};
      if (petsAllowed) constraints.petsAllowed = true;
      if (wheelchairAccessible) constraints.wheelchairAccessible = true;
      if (Object.keys(constraints).length > 0) body.constraints = constraints;
      // Slice 4 §8.3 + §9.3 + §17.M1 — only send advanced filter fields
      // when the operator has opted in. The backend accepts null/missing
      // identically; sending nothing keeps tcpdump-clean traffic.
      if (shelterTypes.length > 0) body.shelterTypes = shelterTypes;
      if (county) body.county = county;
      if (acceptsFelonies) body.acceptsFelonies = true;
      if (startPoint) {
        body.location = {
          latitude: startPoint.latitude,
          longitude: startPoint.longitude,
          ...(radiusMiles ? { radiusMiles } : {}),
        };
      }

      const data = await api.post<BedSearchResponse>('/api/v1/queries/beds', body);
      // a later search has started: its answer is the one to show
      if (seq !== searchSeq.current) return;
      setResults(data?.results || []);
      setResultsLocated(startPoint != null);
    } catch {
      if (seq !== searchSeq.current) return;
      setError(intl.formatMessage({ id: 'search.error' }));
    } finally {
      if (seq === searchSeq.current) setLoading(false);
    }
  }, [populationType, petsAllowed, wheelchairAccessible, shelterTypes, county, acceptsFelonies, startPoint, radiusMiles, intl]);

  // Guard against StrictMode's dev-only mount/unmount/remount, which otherwise fires the
  // beds query twice on every outreach page load (#224). Prod mounts once.
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => { if (!cancelled) void fetchBeds(); }, 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [fetchBeds]);

  const fetchReservations = useCallback(async () => {
    try {
      const data = await api.get<ReservationResponse[]>('/api/v1/reservations');
      setReservations(data || []);
    } catch { /* silent — reservations panel is optional */ }
  }, []);

  useEffect(() => { fetchReservations(); }, [fetchReservations]);

  // Listen for replay lifecycle events from Layout
  useEffect(() => {
    const handleReplaying = () => {
      setQueuedHolds((prev) => prev.map((h) =>
        h.status === 'QUEUED' ? { ...h, status: 'SENDING' as const } : h
      ));
    };
    window.addEventListener('fabt-queue-replaying', handleReplaying);
    return () => window.removeEventListener('fabt-queue-replaying', handleReplaying);
  }, []);

  useEffect(() => {
    const handleReplay = (e: Event) => {
      const result = (e as CustomEvent<ReplayResult>).detail;

      setQueuedHolds((prev) => {
        let updated = [...prev];

        for (const action of result.succeededActions) {
          if (action.type === 'HOLD_BED') {
            updated = updated.map((h) =>
              h.idempotencyKey === action.idempotencyKey ? { ...h, status: 'CONFIRMED' as const } : h
            );
          }
        }
        for (const action of result.expired) {
          if (action.type === 'HOLD_BED') {
            updated = updated.map((h) =>
              h.idempotencyKey === action.idempotencyKey ? { ...h, status: 'EXPIRED' as const } : h
            );
          }
        }
        for (const action of result.conflicts) {
          if (action.type === 'HOLD_BED') {
            updated = updated.map((h) =>
              h.idempotencyKey === action.idempotencyKey ? { ...h, status: 'CONFLICTED' as const } : h
            );
          }
        }
        for (const action of result.failedActions) {
          if (action.type === 'HOLD_BED') {
            updated = updated.map((h) =>
              h.idempotencyKey === action.idempotencyKey ? { ...h, status: 'FAILED' as const } : h
            );
          }
        }

        return updated.filter((h) => h.status !== 'CONFIRMED');
      });

      fetchReservations();
      fetchBeds();
    };

    window.addEventListener('fabt-queue-replayed', handleReplay);
    return () => window.removeEventListener('fabt-queue-replayed', handleReplay);
  }, [fetchReservations, fetchBeds]);

  // Fetch DV referrals
  const fetchReferrals = useCallback(async () => {
    try {
      const data = await api.get<ReferralToken[]>('/api/v1/dv-referrals/mine');
      setMyReferrals(data || []);
      setReferralListError(null);
    } catch (err) {
      // Expected for users without DV access — keep panel hidden without alarming copy.
      if (err instanceof ApiError && err.status === 403) {
        setMyReferrals([]);
        setReferralListError(null);
        return;
      }
      setReferralListError(intl.formatMessage({ id: 'referral.myReferralsLoadError' }));
    }
  }, [intl]);

  useEffect(() => { fetchReferrals(); }, [fetchReferrals]);

  // Elena Vasquez / design: clear in-session referral list on logout (no IndexedDB cache for /mine).
  useEffect(() => {
    if (!isAuthenticated) {
      setMyReferrals([]);
      setReferralListError(null);
      setShowReferrals(false);
      setReferralSentTo(null);
    }
  }, [isAuthenticated]);

  const submitReferral = async () => {
    if (!referralModal) return;
    setReferralSubmitting(true);
    setReferralError(null);
    try {
      await api.post('/api/v1/dv-referrals', {
        shelterId: referralModal.shelterId,
        householdSize: referralForm.householdSize,
        populationType: referralModal.popType,
        urgency: referralForm.urgency,
        specialNeeds: referralForm.specialNeeds,
        callbackNumber: referralForm.callbackNumber,
      });
      const sentTo = referralModal.shelterName;
      setReferralModal(null);
      setReferralForm({ householdSize: 1, urgency: 'STANDARD', specialNeeds: '', callbackNumber: '' });
      await fetchReferrals();
      // #419: say it was sent, and show the request where its answer will appear.
      setReferralSentTo(sentTo);
      setShowReferrals(true);
      requestAnimationFrame(() => referralsPanelRef.current?.scrollIntoView({ block: 'nearest' }));
    } catch (err) {
      if (err instanceof TypeError) {
        // Network error (offline, captive portal, DNS failure) — show inside modal
        setReferralError(intl.formatMessage({ id: 'referral.networkError' }));
      } else {
        // API error (server-side) — show server message if available (e.g., duplicate referral)
        const apiErr = err as { message?: string };
        setReferralError(apiErr.message || intl.formatMessage({ id: 'search.error' }));
      }
    } finally {
      setReferralSubmitting(false);
    }
  };

  // Clear offline referral message when connectivity returns
  useEffect(() => {
    if (isOnline) {
      setOfflineReferralShelterId(null);
    }
  }, [isOnline]);

  // Fetch active surge
  useEffect(() => {
    (async () => {
      try {
        const surges = await api.get<SurgeEventResponse[]>('/api/v1/surge-events');
        const active = (surges || []).find(s => s.status === 'ACTIVE');
        setActiveSurge(active || null);
      } catch { /* silent */ }
    })();
  }, []);

  // Auto-refresh on SSE notifications
  useEffect(() => {
    // An answer has arrived: open the list so it is seen (#419).
    const handleReferralUpdate = () => { void fetchReferrals().then(() => setShowReferrals(true)); };
    window.addEventListener(SSE_REFERRAL_UPDATE, handleReferralUpdate);
    return () => window.removeEventListener(SSE_REFERRAL_UPDATE, handleReferralUpdate);
  }, [fetchReferrals]);

  // Every bed update in the CoC arrives here, so a busy evening brings many at once (#380).
  useEffect(() => {
    // The list stays up meanwhile: the person may be about to tap a shelter.
    const beds = groupedRefresh(() => fetchBeds(true));
    window.addEventListener(SSE_AVAILABILITY_UPDATE, beds.signal);
    return () => {
      window.removeEventListener(SSE_AVAILABILITY_UPDATE, beds.signal);
      beds.cancel();
    };
  }, [fetchBeds]);

  // Countdown timer for active reservations
  useEffect(() => {
    if (reservations.some(r => r.status === 'HELD')) {
      countdownRef.current = setInterval(() => {
        setReservations(prev => prev.map(r => ({
          ...r,
          remainingSeconds: Math.max(0, r.remainingSeconds - 1),
        })));
      }, 1000);
    }
    return () => { if (countdownRef.current) clearInterval(countdownRef.current); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Intentionally depends on .length, not the full array (avoids infinite re-renders from the interval update)
  }, [reservations.length]);

  // Auto-focus modal content on open — required for onKeyDown (Escape) to work.
  // WAI-ARIA APG: dialog content receives focus, tabIndex={-1} makes it programmatically focusable.
  useEffect(() => {
    if (selectedShelter) detailModalRef.current?.focus();
  }, [selectedShelter]);

  useEffect(() => {
    if (referralModal) referralModalRef.current?.focus();
  }, [referralModal]);

  // Slice 4 §11 refactor — was: instant POST on chip-button click.
  // Now: chip-button opens HoldDialog; Confirm calls submitHold with
  // the optional attribution. The offline path replays the same body
  // shape verbatim (warroom M1) — adding the optional fields is
  // transparent to enqueueAction.
  const openHoldDialog = (shelterId: string, popType: string, shelterName: string) => {
    const result = results.find((r) => r.shelterId === shelterId);
    setHoldDialog({
      shelterId, shelterName, populationType: popType,
      countAgeSeconds: result ? result.dataAgeSeconds ?? null : undefined,
    });
  };

  const submitHold = async (attribution: HoldAttribution): Promise<void> => {
    if (!holdDialog) return;
    const { shelterId, shelterName, populationType: popType } = holdDialog;
    setHoldingShelterId(shelterId);
    setHoldPopType(popType);
    // Body assembled with attribution mixed in — null/undefined fields
    // elided so the wire shape stays identical to pre-§11 calls when
    // no attribution is entered.
    const body: Record<string, unknown> = { shelterId, populationType: popType };
    if (attribution.heldForClientName) body.heldForClientName = attribution.heldForClientName;
    if (attribution.heldForClientDob) body.heldForClientDob = attribution.heldForClientDob;
    if (attribution.holdNotes) body.holdNotes = attribution.holdNotes;
    try {
      if (!navigator.onLine) {
        const key = await enqueueAction('HOLD_BED', '/api/v1/reservations', 'POST', body);
        setQueuedHolds(prev => [...prev, {
          shelterId,
          shelterName,
          populationType: popType,
          idempotencyKey: key,
          timestamp: Date.now(),
          status: 'QUEUED',
        }]);
        setShowReservations(true);
        setHoldDialog(null);
        return;
      }
      await api.post('/api/v1/reservations', body);
      await fetchReservations();
      await fetchBeds();
      setShowReservations(true);
      setHoldDialog(null);
    } catch (err) {
      // Online but request failed. If it's a 4xx (validation) re-throw
      // so the dialog can surface the server detail (warroom H3 —
      // server-side 1900 floor lands here). For network-flaky 5xx /
      // ApiError without status, fall back to offline-queue replay.
      const apiErr = err as { status?: number; context?: { detail?: string }; message?: string };
      if (apiErr.status && apiErr.status >= 400 && apiErr.status < 500) {
        // Bean Validation / service-layer rejection — let the dialog
        // render the detail. Don't enqueue a request that will fail
        // identically on replay.
        throw err;
      }
      try {
        const key = await enqueueAction('HOLD_BED', '/api/v1/reservations', 'POST', body);
        setQueuedHolds(prev => [...prev, {
          shelterId,
          shelterName,
          populationType: popType,
          idempotencyKey: key,
          timestamp: Date.now(),
          status: 'QUEUED',
        }]);
        setShowReservations(true);
        setHoldDialog(null);
      } catch {
        // IndexedDB also failed — show error as last resort
        setError(intl.formatMessage({ id: 'search.holdFailed' }));
        setHoldDialog(null);
      }
    } finally {
      setHoldingShelterId(null);
      setHoldPopType(null);
    }
  };

  const confirmReservation = async (id: string) => {
    try {
      await api.patch(`/api/v1/reservations/${id}/confirm`);
      await fetchReservations();
      await fetchBeds();
      // Phase 3 task 7.3 — terminal action; fan-out markActed to every
      // notification carrying this reservationId (same contract as
      // MyPastHoldsPage). Best-effort — the confirm IS recorded.
      markNotificationsActedByPayload('reservationId', id, 'acted').catch(() => { /* best-effort */ });
    } catch {
      setError(intl.formatMessage({ id: 'search.error' }));
    }
  };

  const cancelReservation = async (id: string) => {
    try {
      await api.patch(`/api/v1/reservations/${id}/cancel`);
      await fetchReservations();
      await fetchBeds();
      // Phase 3 task 7.3 — cancel is terminal too.
      markNotificationsActedByPayload('reservationId', id, 'acted').catch(() => { /* best-effort */ });
    } catch {
      setError(intl.formatMessage({ id: 'search.error' }));
    }
  };

  const openDetail = async (shelterId: string) => {
    setDetailLoading(true);
    try {
      const detail = await api.get<ShelterDetail>(`/api/v1/shelters/${shelterId}`);
      setSelectedShelter(detail);
    } catch {
      setError(intl.formatMessage({ id: 'search.error' }));
    } finally {
      setDetailLoading(false);
    }
  };

  const filtered = results.filter((r) => {
    if (!searchText) return true;
    const q = searchText.toLowerCase();
    return r.shelterName.toLowerCase().includes(q) ||
      (r.address && r.address.toLowerCase().includes(q));
  });
  // Old-count advice is said once above the list when every result is old,
  // so that people do not learn to skip it on each card (shelter-facts D5).
  const withoutDistance = filtered.filter((r) => r.distanceMiles == null).length;
  const allCountsOld = filtered.length > 0 && filtered.every((r) => isOldCount(r.dataAgeSeconds));
  // Held beds are shown to those who manage beds; an outreach worker cannot offer one (D9).
  const seesHeldBeds = (user?.roles ?? []).some((role) => ['COORDINATOR', 'COC_ADMIN', 'PLATFORM_ADMIN'].includes(role));

  const totalBedsAvailable = (r: BedSearchResult) =>
    r.availability.reduce((sum, a) => sum + a.bedsAvailable, 0);

  const freshnessLabel = (freshness: string) => {
    const colors: Record<string, { bg: string; color: string }> = {
      FRESH: { bg: color.successBg, color: color.success },
      AGING: { bg: color.warningBg, color: color.warning },
      STALE: { bg: color.errorBg, color: color.error },
      UNKNOWN: { bg: color.borderLight, color: color.textTertiary },
    };
    const style = colors[freshness] || colors.UNKNOWN;
    return (
      <span style={{
        padding: '2px 8px', borderRadius: 6, fontSize: text['2xs'], fontWeight: weight.bold,
        backgroundColor: style.bg, color: style.color, textTransform: 'uppercase',
        letterSpacing: '0.04em',
      }}>{freshness}</span>
    );
  };

  return (
    <div style={{ maxWidth: 720, margin: '0 auto' }}>
      {/* Header */}
      <div style={{
        background: `linear-gradient(135deg, ${color.headerGradientStart} 0%, ${color.headerGradientMid} 50%, ${color.headerGradientEnd} 100%)`,
        borderRadius: 16, padding: '28px 24px', marginBottom: 20, color: color.textInverse,
        boxShadow: `0 4px 24px ${color.shadowMd}`,
      }}>
        <h1 style={{ margin: 0, fontSize: text['2xl'], fontWeight: weight.extrabold, letterSpacing: '-0.03em' }}>
          <FormattedMessage id="search.title" />
        </h1>
        <p style={{ margin: '6px 0 0', fontSize: text.base, color: color.headerText }}>
          <FormattedMessage id="search.subtitle" />
        </p>
      </div>

      {/* Surge banner */}
      {activeSurge && (
        <div style={{
          padding: '14px 20px', borderRadius: 12, marginBottom: 14,
          background: `linear-gradient(135deg, transparent 0%, ${color.shade} 100%), ${color.errorMid}`,
          color: color.textInverse, display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          boxShadow: `0 2px 12px ${color.glowError}`,
        }}>
          <div>
            <div style={{ fontSize: text.sm, fontWeight: weight.extrabold, letterSpacing: '0.06em', marginBottom: 2 }}>
              <FormattedMessage id="surge.banner" />
            </div>
            <div style={{ fontSize: text.base, fontWeight: weight.medium }}>{activeSurge.reason}</div>
          </div>
          <div style={{ fontSize: text.xs, color: color.textInverse }}>
            <FormattedMessage id="surge.since" />: {new Date(activeSurge.activatedAt).toLocaleString()}
          </div>
        </div>
      )}

      {/* Search input */}
      <input
        type="search"
        value={searchText}
        onChange={(e) => setSearchText(e.target.value)}
        placeholder={intl.formatMessage({ id: 'search.placeholder' })}
        aria-label={intl.formatMessage({ id: 'search.placeholder' })}
        style={{
          width: '100%', padding: '15px 18px', borderRadius: 14,
          border: `2px solid ${color.border}`, fontSize: text.md, minHeight: 50,
          boxSizing: 'border-box', marginBottom: 14,
          fontWeight: weight.medium, color: color.text, backgroundColor: color.bg,
        }}
      />

      {/* Filters */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}>
        <select
          data-testid="population-type-filter"
          value={populationType}
          onChange={(e) => setPopulationType(e.target.value)}
          aria-label="Filter by population type"
          style={{
            padding: '11px 14px', borderRadius: 10, border: `2px solid ${color.border}`,
            fontSize: text.base, minHeight: 44, backgroundColor: populationType ? color.bgHighlight : color.bg,
            color: populationType ? color.primaryText : color.textTertiary, fontWeight: weight.medium, cursor: 'pointer',
          }}
        >
          {POPULATION_TYPES.map((pt) => (
            <option key={pt.value} value={pt.value}>{intl.formatMessage({ id: pt.labelId })}</option>
          ))}
        </select>
        <ToggleChip active={petsAllowed} onClick={() => setPetsAllowed(!petsAllowed)} label={`🐕 ${intl.formatMessage({ id: 'search.pets' })}`} />
        <ToggleChip active={wheelchairAccessible} onClick={() => setWheelchairAccessible(!wheelchairAccessible)} label={`♿ ${intl.formatMessage({ id: 'search.wheelchair' })}`} />
      </div>

      <NearPlaceFilter
        value={startPoint}
        radiusMiles={radiusMiles}
        onChange={setStartPoint}
        onRadiusChange={setRadiusMiles}
      />

      {/* Advanced filters — slice 4 §8.3 + §9.3 + §17.M1 + warroom H1/H2/H3/H4.
          <details> per warroom M1 (keyboard + screen-reader native).
          Open by default per warroom M4 — desktop sees filters; mobile users
          can collapse with one tap.
          DV chip in shelterType is gated on user.dvAccess per warroom H1 — a
          non-dvAccess user filtering by DV would get an empty result via RLS,
          which is confusing UX. Hide the option entirely.
          acceptsFelonies + empty-state banner per warroom H3+H4 fold the
          spec-gap filter and §17.M1 carryover into one commit.
          Round 5 §16.C.2 — entire advanced-filters surface is gated on
          features.reentryMode. The county / shelterType / accepts-felonies
          filters are reentry-specific affordances; tenants without the
          flag see the legacy population-type / pets-allowed / wheelchair
          filters above this block, but not these.
       */}
      {user?.reentryMode && (
      <section data-testid="reentry-advanced-filters">
      <details
        data-testid="advanced-filters"
        open
        style={{ marginBottom: 16, border: `1px solid ${color.border}`, borderRadius: 10 }}
      >
        <summary
          data-testid="advanced-filters-toggle"
          style={{
            padding: '10px 14px', cursor: 'pointer', fontSize: text.base,
            fontWeight: weight.semibold, color: color.text,
            // Native triangle marker is replaced by a visible caret below
            // — no marker styling needed; <details> handles open/closed
            // arrow on most browsers.
          }}
        >
          <FormattedMessage id="search.advancedFilters" />
          {(() => {
            const activeCount =
              (shelterTypes.length > 0 ? 1 : 0) +
              (county ? 1 : 0) +
              (acceptsFelonies ? 1 : 0);
            return activeCount > 0 ? (
              <span
                data-testid="advanced-filters-active-count"
                style={{
                  marginLeft: 8, padding: '2px 8px', borderRadius: 6,
                  backgroundColor: color.primaryLight, color: color.primaryText,
                  fontSize: text.xs, fontWeight: weight.bold,
                }}
              >
                <FormattedMessage
                  id="search.advancedFiltersActiveCount"
                  values={{ count: activeCount }}
                />
              </span>
            ) : null;
          })()}
        </summary>
        <div data-testid="advanced-filters-content" style={{ padding: '8px 14px 14px' }}>
          {/* Shelter-type chip group — §8.3 + warroom H2 (chip group not native multi-select). */}
          <div
            data-testid="shelter-type-filter"
            role="group"
            aria-label={intl.formatMessage({ id: 'search.filterByShelterType' })}
            style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}
          >
            {SHELTER_TYPES
              .filter((st) => st !== 'DV' || user?.dvAccess === true)
              .map((st) => {
                const active = shelterTypes.includes(st);
                return (
                  <button
                    key={st}
                    type="button"
                    data-testid={`shelter-type-filter-${st}`}
                    aria-pressed={active}
                    onClick={() => {
                      setShelterTypes((prev) =>
                        prev.includes(st)
                          ? prev.filter((x) => x !== st)
                          : [...prev, st]);
                    }}
                    style={{
                      padding: '6px 12px', borderRadius: 16,
                      border: `1.5px solid ${active ? color.primary : color.border}`,
                      backgroundColor: active ? color.primary : color.bg,
                      color: active ? color.textInverse : color.text,
                      fontSize: text.sm, fontWeight: weight.medium, cursor: 'pointer',
                      minHeight: 32,
                    }}
                  >
                    {intl.formatMessage({ id: `shelter.type.${st}` })}
                  </button>
                );
              })}
          </div>

          {/* County dropdown — §9.3 + warroom S2 (loading state). */}
          <div style={{ marginBottom: 12 }}>
            <label
              htmlFor="county-filter"
              style={{
                display: 'block', fontSize: text.sm, fontWeight: weight.semibold,
                color: color.textTertiary, marginBottom: 4,
              }}
            >
              <FormattedMessage id="search.filterByCounty" />
            </label>
            <select
              id="county-filter"
              data-testid="county-filter"
              value={county}
              onChange={(e) => setCounty(e.target.value)}
              disabled={countiesLoading || counties.length === 0}
              style={{
                padding: '8px 12px', borderRadius: 8, border: `1.5px solid ${color.border}`,
                fontSize: text.base, minHeight: 40, minWidth: 200,
                backgroundColor: county ? color.bgHighlight : color.bg,
                color: county ? color.primaryText : color.text,
              }}
            >
              <option value="">
                {countiesLoading
                  ? intl.formatMessage({ id: 'search.countiesLoading' })
                  : intl.formatMessage({ id: 'search.anyCounty' })}
              </option>
              {counties.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          {/* Accepts-felonies toggle — slice 4 spec-gap close per warroom H3. */}
          <div>
            <ToggleChip
              data-testid="accepts-felonies-filter"
              active={acceptsFelonies}
              onClick={() => setAcceptsFelonies(!acceptsFelonies)}
              label={intl.formatMessage({ id: 'search.acceptsFelonies' })}
            />
          </div>
        </div>
      </details>
      </section>
      )}

      {/* Count */}
      <div style={{ fontSize: text.sm, color: color.textTertiary, marginBottom: 10, fontWeight: weight.semibold, letterSpacing: '0.02em' }}>
        {loading
          ? <FormattedMessage id="search.loading" />
          : <FormattedMessage id="search.resultCount" values={{ count: filtered.length }} />}
      </div>

      {/* Empty-state hint when acceptsFelonies filter yields zero — slice
          2 warroom §17.M1 + slice 4 §8/§9 warroom H4. The filter excludes
          shelters with null eligibility data unless they have the
          requires_verification_call sentinel set; without this banner an
          operator misreads "no shelters accept" instead of "we have no
          data on most shelters." Casey re-review pending on the string
          (i18n-legal-review-strings.md). */}
      {!loading && user?.reentryMode && acceptsFelonies && filtered.length === 0 && (
        <div
          data-testid="accepts-felonies-empty-banner"
          role="note"
          style={{
            backgroundColor: color.warningBg, color: color.warning,
            border: `1px solid ${color.warning}`, borderRadius: 6,
            padding: '12px 16px', fontSize: text.sm, marginBottom: 12,
          }}
        >
          <FormattedMessage id="search.acceptsFeloniesEmptyHint" />
        </div>
      )}

      {error && (
        <div style={{
          backgroundColor: color.errorBg, color: color.error, padding: '14px 18px',
          borderRadius: 12, marginBottom: 16, fontSize: text.base, fontWeight: weight.medium,
        }}>{error}</div>
      )}

      {loading && <Spinner />}

      {/* Active Reservations Panel */}
      {(reservations.filter(r => r.status === 'HELD').length > 0 || queuedHolds.length > 0) && (
        <div style={{ marginBottom: 16 }}>
          <button
            type="button"
            aria-expanded={showReservations}
            onClick={() => setShowReservations(!showReservations)}
            style={{
              width: '100%', padding: '14px 18px', borderRadius: 12,
              border: `2px solid ${color.primary}`, backgroundColor: color.bgHighlight,
              color: color.primaryText, fontSize: text.base, fontWeight: weight.bold, cursor: 'pointer',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            }}
          >
            <span><FormattedMessage id="reservations.title" /> ({reservations.filter(r => r.status === 'HELD').length + queuedHolds.length})</span>
            <span>{showReservations ? '▲' : '▼'}</span>
          </button>
          {showReservations && (
            <div style={{ border: `2px solid ${color.border}`, borderTop: 'none', borderRadius: '0 0 12px 12px', padding: '12px 16px' }}>
              {/* Queued holds (offline) */}
              {queuedHolds.map((qh) => {
                const minutesAgo = Math.floor((Date.now() - qh.timestamp) / 60000);
                return (
                  <div key={qh.idempotencyKey} data-testid={`queued-hold-${qh.shelterId}`} style={{
                    padding: '12px 0', borderBottom: `1px solid ${color.borderLight}`,
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8,
                  }}>
                    <div>
                      <div style={{ fontWeight: weight.bold, fontSize: text.base, color: color.text }}>
                        {qh.shelterName}
                      </div>
                      <div style={{ fontSize: text.xs, color: color.textTertiary }}>
                        {getPopulationTypeLabel(qh.populationType, intl)}
                      </div>
                      <div aria-live="polite" style={{ fontSize: text.sm, fontWeight: weight.bold, marginTop: 4 }}>
                        {qh.status === 'QUEUED' && (
                          <span style={{ color: color.warning }}>
                            &#128336; <FormattedMessage id="search.holdQueued" />
                          </span>
                        )}
                        {qh.status === 'SENDING' && (
                          <span style={{ color: color.primaryText }}>
                            &#8635; Syncing...
                          </span>
                        )}
                        {qh.status === 'CONFLICTED' && (
                          <span style={{ color: color.error }}>
                            <FormattedMessage id="search.holdConflict" />
                          </span>
                        )}
                        {qh.status === 'EXPIRED' && (
                          <span style={{ color: color.textMuted }}>
                            <FormattedMessage id="search.holdExpired" values={{ minutes: minutesAgo }} />
                          </span>
                        )}
                        {qh.status === 'FAILED' && (
                          <span style={{ color: color.warning }}>
                            &#8635; <FormattedMessage id="search.holdFailed.retry" defaultMessage="Could not reach server. Will retry automatically." />
                          </span>
                        )}
                      </div>
                    </div>
                    {(qh.status === 'CONFLICTED' || qh.status === 'EXPIRED') && (
                      <button
                        onClick={() => {
                          setQueuedHolds(prev => prev.filter(h => h.idempotencyKey !== qh.idempotencyKey));
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        style={{
                          padding: '8px 14px', borderRadius: 8, border: `2px solid ${color.border}`,
                          backgroundColor: color.bg, color: color.primaryText, fontSize: text.sm, fontWeight: weight.bold, cursor: 'pointer',
                        }}
                      >
                        <FormattedMessage id="search.title" />
                      </button>
                    )}
                  </div>
                );
              })}
              {reservations.filter(r => r.status === 'HELD').map((res) => {
                const mins = Math.floor(res.remainingSeconds / 60);
                const secs = res.remainingSeconds % 60;
                const isExpiring = res.remainingSeconds < 300;
                const shelterName = res.shelterName ?? intl.formatMessage({ id: 'myHolds.shelterNameMissing' });
                return (
                  <div key={res.id} style={{
                    padding: '12px 0', borderBottom: `1px solid ${color.borderLight}`,
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8,
                  }}>
                    <div>
                      <button
                        data-testid={`reservation-shelter-link-${res.shelterId}`}
                        onClick={(e) => { e.stopPropagation(); openDetail(res.shelterId); }}
                        style={{
                          fontWeight: weight.bold, fontSize: text.base, color: color.primaryText,
                          background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                          textAlign: 'left', textDecoration: 'underline', textUnderlineOffset: '2px',
                        }}
                        aria-label={intl.formatMessage(
                          { id: 'reservations.viewShelter', defaultMessage: 'View details for {shelter}' },
                          { shelter: shelterName }
                        )}
                      >
                        {shelterName}
                      </button>
                      <div style={{ fontSize: text.xs, color: color.textTertiary }}>
                        {getPopulationTypeLabel(res.populationType, intl)}
                      </div>
                      <div style={{
                        fontSize: text.sm, fontWeight: weight.bold, marginTop: 4,
                        color: isExpiring ? color.error : color.primary,
                      }}>
                        {res.remainingSeconds > 0
                          ? intl.formatMessage({ id: 'reservations.expiresIn' }, { minutes: mins, seconds: secs })
                          : intl.formatMessage({ id: 'reservations.expired' })}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        onClick={() => confirmReservation(res.id)}
                        style={{
                          padding: '8px 14px', borderRadius: 8, border: 'none',
                          backgroundColor: color.successMid, color: color.textInverse, fontSize: text.sm, fontWeight: weight.bold, cursor: 'pointer',
                        }}
                      ><FormattedMessage id="reservations.confirm" /></button>
                      <button
                        onClick={() => cancelReservation(res.id)}
                        style={{
                          padding: '8px 14px', borderRadius: 8, border: `2px solid ${color.border}`,
                          backgroundColor: color.bg, color: color.textTertiary, fontSize: text.sm, fontWeight: weight.semibold, cursor: 'pointer',
                        }}
                      ><FormattedMessage id="reservations.cancel" /></button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {referralListError && (
        <div
          role="alert"
          data-testid="referral-list-error"
          style={{
            marginTop: 12,
            marginBottom: 8,
            padding: '12px 14px',
            borderRadius: 10,
            backgroundColor: color.errorBg,
            color: color.error,
            fontSize: text.sm,
            fontWeight: weight.medium,
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <span style={{ flex: '1 1 200px' }}>{referralListError}</span>
          <button
            type="button"
            data-testid="referral-list-retry"
            onClick={() => { void fetchReferrals(); }}
            style={{
              padding: '8px 14px',
              borderRadius: 8,
              border: `1px solid ${color.error}`,
              backgroundColor: color.bg,
              color: color.error,
              fontSize: text.xs,
              fontWeight: weight.bold,
              cursor: 'pointer',
            }}
          >
            <FormattedMessage id="referral.myReferralsRetry" />
          </button>
        </div>
      )}

      {/* Sent just now (#419): said once, where the list is, and read out by a screen reader. Always mounted. */}
      <p role="status" data-testid="referral-sent" style={referralSentTo ? {
        margin: '0 0 8px', padding: '12px 14px', borderRadius: 10, border: `2px solid ${color.dv}`,
        backgroundColor: color.dvBg, color: color.dvText, fontSize: text.sm, fontWeight: weight.semibold,
      } : { margin: 0 }}>
        {referralSentTo && <FormattedMessage id="referral.sentConfirm" values={{ shelter: referralSentTo }} />}
      </p>

      {/* My DV Referrals: above the results, beside the holds, so the answer is seen without scrolling (#419) */}
      {myReferrals.length > 0 && (
        <div ref={referralsPanelRef} style={{ marginBottom: 16 }}>
          <button type="button" data-testid="my-referrals-toggle" aria-expanded={showReferrals}
            onClick={() => setShowReferrals(!showReferrals)}
            style={{
              width: '100%', padding: '14px 18px', borderRadius: 12,
              border: `2px solid ${color.dv}`, backgroundColor: color.dvBg,
              color: color.dvText, fontSize: text.base, fontWeight: weight.bold, cursor: 'pointer',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            }}>
            <span><FormattedMessage id="referral.myReferrals" /> ({myReferrals.filter(r => r.status === 'PENDING').length} <FormattedMessage id="referral.pending" />)</span>
            <span>{showReferrals ? '▲' : '▼'}</span>
          </button>
          {showReferrals && (
            <div data-testid="my-referrals" role="list" aria-label={intl.formatMessage({ id: 'referral.myReferrals' })} style={{ border: `2px solid ${color.border}`, borderTop: 'none', borderRadius: '0 0 12px 12px', padding: '12px 16px' }}>
              {myReferrals.map((ref) => {
                const populationLabel = getPopulationTypeLabel(ref.populationType, intl);
                const timeStr = formatReferralListTime(ref.createdAt, intl)
                  || intl.formatMessage({ id: 'referral.timeUnknown' });
                const statusHuman = referralStatusLabel(ref.status, intl);
                const shelterDisp = (ref.shelterName && ref.shelterName.trim())
                  ? ref.shelterName.trim()
                  : intl.formatMessage({ id: 'referral.shelterUnknown' });
                const headline = intl.formatMessage(
                  { id: 'referral.myReferralHeadline' },
                  { status: statusHuman, shelter: shelterDisp, population: populationLabel, time: timeStr }
                );
                const aria = intl.formatMessage(
                  { id: 'referral.listItemAriaLabel' },
                  { status: statusHuman, shelter: shelterDisp, population: populationLabel, time: timeStr }
                );
                const badgeBg = ref.status === 'ACCEPTED' ? color.successBg
                  : ref.status === 'REJECTED' || ref.status === 'EXPIRED' ? color.errorBg
                  : ref.status === 'SHELTER_CLOSED' ? color.errorBg
                  : color.warningBg;
                const badgeFg = ref.status === 'ACCEPTED' ? color.success
                  : ref.status === 'REJECTED' || ref.status === 'EXPIRED' || ref.status === 'SHELTER_CLOSED' ? color.error
                  : color.warning;
                // Tooltip: expiry time + remaining (Devon Kessler: "created for identity,
                // expiry on hover"). Follows the DataAge.tsx native title= pattern.
                const expiryTooltip = ref.expiresAt
                  ? intl.formatMessage(
                      { id: 'referral.expiryTooltip' },
                      {
                        expiresAt: new Date(ref.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
                        remaining: ref.remainingSeconds != null && ref.remainingSeconds > 0
                          ? Math.ceil(ref.remainingSeconds / 60).toString()
                          : '0',
                      }
                    )
                  : undefined;

                return (
                <div key={ref.id} data-testid={`referral-${ref.id}`} role="listitem" aria-label={aria} style={{
                  padding: '10px 0', borderBottom: `1px solid ${color.borderLight}`,
                  display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8,
                }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <span
                      data-testid={`referral-primary-line-${ref.id}`}
                      title={expiryTooltip}
                      style={{ fontSize: text.sm, fontWeight: weight.semibold, color: color.text, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: expiryTooltip ? 'help' : undefined }}
                    >
                      {headline}
                    </span>
                    <span style={{ fontSize: text['2xs'], color: color.textTertiary, marginTop: 2, display: 'block' }}>
                      {populationLabel} — <FormattedMessage id="referral.householdCount" values={{ count: ref.householdSize }} />
                    </span>
                    <div style={{ fontSize: text['2xs'], color: color.textTertiary, marginTop: 4 }}>
                      {ref.status === 'SHELTER_CLOSED' && (
                        <span data-testid={`referral-shelter-closed-${ref.id}`} style={{ color: color.error, display: 'block' }}>
                          <FormattedMessage id="referral.shelterClosedGuidance" />
                        </span>
                      )}
                      {ref.status === 'ACCEPTED' && ref.shelterPhone && (
                        <span data-testid={`referral-phone-${ref.id}`} style={{ color: color.success, fontWeight: weight.bold }}>
                          <FormattedMessage id="referral.callShelter" /> {ref.shelterPhone}
                        </span>
                      )}
                      {ref.status === 'REJECTED' && ref.rejectionReason && (
                        <span style={{ color: color.error }}>
                          <FormattedMessage id="referral.declined" />: {ref.rejectionReason}
                        </span>
                      )}
                      {ref.status === 'PENDING' && ref.remainingSeconds != null && (
                        <span style={{ color: color.warning }}>
                          <FormattedMessage id="referral.waiting" /> — {Math.floor(ref.remainingSeconds / 60)}m remaining
                        </span>
                      )}
                      {ref.status === 'EXPIRED' && (
                        <span style={{ color: color.error }}><FormattedMessage id="referral.expired" /></span>
                      )}
                    </div>
                  </div>
                  <span style={{
                    padding: '3px 8px', borderRadius: 6, fontSize: text['2xs'], fontWeight: weight.bold, flexShrink: 0,
                    backgroundColor: badgeBg,
                    color: badgeFg,
                  }}>{statusHuman}</span>
                </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Results region — wraps result cards + empty-state. v0.55.1-T1: gives screen-reader probes a stable landmark to scope to (the freshness badges live on the cards within this region). */}
      <div
        role="region"
        aria-label={intl.formatMessage({ id: 'search.resultsRegion' })}
        data-testid="search-results-region"
      >
      {/* asked for from chat while offline, for a shelter this list does not show */}
      {offlineReferralShelterId && !isOnline && !filtered.some((r) => r.shelterId === offlineReferralShelterId) && (
        <div data-testid="offline-referral-msg-page" role="alert" style={{ marginBottom: 10, padding: '10px 14px', borderRadius: 8, backgroundColor: color.warningBg, color: color.warning, fontSize: text.xs, fontWeight: weight.medium }}>
          <FormattedMessage id="search.referralOfflineNoPhone" />
        </div>
      )}
      {/* always mounted, so the count is announced when it changes and not on every refresh */}
      <p role="status" data-testid="near-no-distance-count" style={{ margin: resultsLocated && withoutDistance > 0 ? '0 0 10px' : 0, fontSize: text.sm, color: color.textSecondary }}>
        {resultsLocated && withoutDistance > 0 && (
          <FormattedMessage id="search.near.noDistanceCount" values={{ count: withoutDistance }} />
        )}
      </p>
      {!loading && allCountsOld && (
        <OldCountAdvice forWholeList data-testid="old-count-advice-all" />
      )}
      {!loading && filtered.map((r) => {
        const avail = totalBedsAvailable(r);
        const isFull = avail === 0;
        // every group switched off by the shelter: say that, not "full" (chat-task-coverage D7a)
        const notAccepting = r.availability.length > 0 && r.availability.every((a) => a.acceptingNewGuests === false);

        return (
          <div
            key={r.shelterId}
            data-testid={`shelter-card-${r.shelterName.toLowerCase().replace(/\s+/g, '-')}`}
            onClick={() => openDetail(r.shelterId)}
            style={{
              display: 'block', width: '100%', boxSizing: 'border-box', textAlign: 'left', padding: '18px 20px',
              marginBottom: 10, borderRadius: 14, border: `2px solid ${isFull ? color.errorBorder : color.border}`,
              backgroundColor: isFull ? color.bg : color.bg, cursor: 'pointer',
              transition: 'border-color 0.12s, box-shadow 0.12s',
              // No opacity reduction — WCAG 1.4.3 contrast requirement
            }}
            onMouseEnter={(e) => { e.currentTarget.style.borderColor = color.borderFocus; e.currentTarget.style.boxShadow = `0 2px 12px ${color.glowPrimary}`; }}
            onMouseLeave={(e) => { e.currentTarget.style.borderColor = isFull ? color.errorBorder : color.border; e.currentTarget.style.boxShadow = 'none'; }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 3 }}>
              <div style={{ fontSize: text.lg, fontWeight: weight.bold, color: color.text }}>{r.shelterName}</div>
              {/* Beds available badge */}
              {isFull ? (
                <span style={{
                  padding: '4px 10px', borderRadius: 8, fontSize: text.xs, fontWeight: weight.bold,
                  backgroundColor: color.errorBg, color: color.error,
                }} data-testid={notAccepting ? `not-accepting-${r.shelterId}` : undefined}><FormattedMessage id={notAccepting ? 'search.notAccepting' : 'search.currentlyFull'} /></span>
              ) : (
                <span style={{
                  padding: '4px 10px', borderRadius: 8, fontSize: text.base, fontWeight: weight.extrabold,
                  backgroundColor: color.successBg, color: color.success,
                }}>{avail}</span>
              )}
            </div>
            <div style={{ fontSize: text.base, color: r.dvShelter ? color.dvText : color.textTertiary, fontStyle: r.dvShelter ? 'italic' : 'normal', marginBottom: 6 }}>
              {r.dvShelter === false ? r.address : intl.formatMessage({ id: 'search.dvAddressHidden' })}
            </div>
            {/* Slice 4 §8.1 + §9.2 — shelter-type badge + county on the
                summary card. shelterType is always rendered when present
                (taxonomy classification, no DV-leak risk). county is
                shown alongside the type. */}
            {(r.shelterType || r.county) && (
              <div
                style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}
              >
                {r.shelterType ? (
                  <span
                    data-testid={`shelter-type-display-${r.shelterId}`}
                    style={{
                      padding: '2px 8px', borderRadius: 6,
                      backgroundColor: color.bgSecondary, color: color.text,
                      fontSize: text.xs, fontWeight: weight.semibold,
                      border: `1px solid ${color.border}`,
                    }}
                  >
                    {intl.formatMessage({ id: `shelter.type.${r.shelterType}` })}
                  </span>
                ) : null}
                {r.county ? (
                  <span
                    data-testid={`county-display-${r.shelterId}`}
                    style={{
                      padding: '2px 8px', borderRadius: 6,
                      backgroundColor: color.bgSecondary, color: color.textTertiary,
                      fontSize: text.xs, fontWeight: weight.medium,
                    }}
                  >
                    📍 {r.county}
                  </span>
                ) : null}
                {/* Slice 4 §10.6 — "Requires verification call" badge.
                    Renders only when sentinel is true. The H1 three-way
                    evaluator branch (c) uses this same flag to decide
                    whether a null-eligibility shelter shows up under an
                    acceptsFelonies=true filter; the badge on the card
                    tells the navigator "this is an unknown-policy
                    shelter — call before referring." */}
                {r.requiresVerificationCall ? (
                  <span
                    data-testid={`requires-verification-call-badge-${r.shelterId}`}
                    style={{
                      padding: '2px 8px', borderRadius: 6,
                      backgroundColor: color.warningBg, color: color.warning,
                      fontSize: text.xs, fontWeight: weight.semibold,
                      border: `1px solid ${color.warning}`,
                    }}
                  >
                    📞 {intl.formatMessage({ id: 'shelter.requiresVerificationCall' })}
                  </span>
                ) : null}
              </div>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 8px', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {r.phone && <span style={{ fontSize: text.base, color: color.primaryText, fontWeight: weight.semibold }}>📞 {r.phone}</span>}
                {resultsLocated && (
                  <span data-testid={`distance-${r.shelterId}`} style={{ fontSize: text.sm, color: color.textSecondary, fontWeight: weight.medium }}>
                    {r.distanceMiles != null
                      ? intl.formatMessage({ id: 'search.near.miles' }, { miles: intl.formatNumber(r.distanceMiles, { maximumFractionDigits: 1 }) })
                      : intl.formatMessage({ id: 'search.near.noDistance' })}
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {freshnessLabel(r.dataFreshness)}
                <DataAge dataAgeSeconds={r.dataAgeSeconds} />
              </div>
            </div>
            {r.dvShelter === false && (
              <RuleTags rules={r.constraints} filters={[...(petsAllowed ? ['petsAllowed'] : []), ...(wheelchairAccessible ? ['wheelchairAccessible'] : [])]} data-testid={`result-tags-${r.shelterId}`} />
            )}
            {r.dvShelter === false && Boolean(r.constraints?.curfewTime || r.constraints?.maxStayDays) && (
              <div data-testid={`result-facts-${r.shelterId}`} style={{ marginTop: 6, fontSize: text.sm, color: color.textSecondary }}>
                {r.constraints?.curfewTime && (<><FormattedMessage id="search.curfew" />: {clockTime(r.constraints.curfewTime, intl.locale)}</>)}
                {r.constraints?.curfewTime && r.constraints.maxStayDays ? ' · ' : null}
                {Boolean(r.constraints?.maxStayDays) && (<><FormattedMessage id="search.maxStay" />: {r.constraints?.maxStayDays} <FormattedMessage id="search.days" /></>)}
              </div>
            )}
            {(!allCountsOld || r.dvShelter !== false) && isOldCount(r.dataAgeSeconds) && (
              <OldCountAdvice ageSeconds={r.dataAgeSeconds} screening={r.dvShelter !== false} data-testid={`old-count-advice-${r.shelterId}`} />
            )}
            {/* Per-population availability pills with hold buttons */}
            {r.availability.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
                {r.availability.map((a) => {
                  // the server sends 0 for a group that is not accepting; this holds even if it did not
                  const accepting = a.acceptingNewGuests !== false;
                  const effectiveAvail = !accepting ? 0 : activeSurge ? a.bedsAvailable + a.overflowBeds : a.bedsAvailable;
                  return (
                  <div key={a.populationType} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <span style={{
                      padding: '3px 8px', borderRadius: 6, fontSize: text['2xs'], fontWeight: weight.semibold,
                      backgroundColor: effectiveAvail > 0 ? color.successBg : color.errorBg,
                      color: effectiveAvail > 0 ? color.success : color.error,
                    }}>
                      {accepting
                        ? <>{getPopulationTypeLabel(a.populationType, intl)}: {effectiveAvail}</>
                        : <span data-testid={`group-not-accepting-${r.shelterId}-${a.populationType}`}><FormattedMessage id="search.groupNotAccepting" values={{ population: getPopulationTypeLabel(a.populationType, intl) }} /></span>}
                      {seesHeldBeds && r.dvShelter === false && a.bedsOnHold > 0 && (
                        <span data-testid={`held-count-${r.shelterId}-${a.populationType}`} style={{ color: color.textSecondary }}>
                          <FormattedMessage id="search.heldCount" values={{ count: a.bedsOnHold }} />
                        </span>
                      )}
                      {activeSurge && a.overflowBeds > 0 && (
                        <span style={{ color: color.textTertiary, fontWeight: weight.normal }}>
                          {' '}<FormattedMessage id="search.includesTemporary" values={{ count: a.overflowBeds }} />
                        </span>
                      )}
                    </span>
                    {effectiveAvail > 0 && r.dvShelter === false && (
                      <button
                        data-testid={`hold-bed-${r.shelterId}-${a.populationType}`}
                        onClick={(e) => { e.stopPropagation(); openHoldDialog(r.shelterId, a.populationType, r.shelterName); }}
                        disabled={holdingShelterId === r.shelterId && holdPopType === a.populationType}
                        style={{
                          padding: '6px 12px', borderRadius: 6, border: 'none',
                          backgroundColor: color.primary, color: color.textInverse, fontSize: text.xs, fontWeight: weight.bold,
                          cursor: 'pointer', minHeight: 44, minWidth: 44,
                        }}
                      >
                        {holdingShelterId === r.shelterId && holdPopType === a.populationType
                          ? intl.formatMessage({ id: 'search.holding' })
                          : intl.formatMessage({ id: 'search.holdBed' })}
                      </button>
                    )}
                    {effectiveAvail > 0 && r.dvShelter && (
                      <button
                        data-testid={`request-referral-${r.shelterId}-${a.populationType}`}
                        aria-disabled={!isOnline}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!isOnline) {
                            setOfflineReferralShelterId(r.shelterId);
                            return;
                          }
                          setOfflineReferralShelterId(null);
                          setReferralError(null);
                          setReferralModal({ shelterId: r.shelterId, shelterName: r.shelterName, popType: a.populationType });
                        }}
                        style={{
                          padding: '6px 12px', borderRadius: 6, border: 'none',
                          backgroundColor: color.dv, color: color.textInverse, fontSize: text.xs, fontWeight: weight.bold,
                          cursor: isOnline ? 'pointer' : 'default', minHeight: 44, minWidth: 44,
                          ...(isOnline ? {} : { backgroundColor: color.borderLight, color: color.textMuted }),
                        }}
                      >
                        <FormattedMessage id="search.requestReferral" />
                      </button>
                    )}
                  </div>
                  );
                })}
              </div>
            )}
            {offlineReferralShelterId === r.shelterId && !isOnline && (
              <div
                data-testid={`offline-referral-msg-${r.shelterId}`}
                role="alert"
                aria-live="polite"
                style={{
                  marginTop: 8, padding: '10px 14px', borderRadius: 8,
                  backgroundColor: color.warningBg, color: color.warning,
                  fontSize: text.xs, fontWeight: weight.medium,
                }}
              >
                {r.phone ? (
                  <FormattedMessage
                    id="search.referralOffline"
                    values={{
                      phone: <a href={`tel:${r.phone}`} style={{ color: color.warning, fontWeight: weight.bold }}>{r.phone}</a>,
                    }}
                  />
                ) : (
                  <FormattedMessage id="search.referralOfflineNoPhone" />
                )}
              </div>
            )}
          </div>
        );
      })}

      {!loading && filtered.length === 0 && (
        <div style={{ textAlign: 'center', padding: 48, color: color.textMuted }}>
          <div style={{ fontSize: text['4xl'], marginBottom: 12 }}>🏠</div>
          <div style={{ fontSize: text.md, fontWeight: weight.medium }}><FormattedMessage id="search.noResults" /></div>
          <div style={{ fontSize: text.base, marginTop: 6 }}><FormattedMessage id="search.tryDifferent" /></div>
        </div>
      )}
      </div>

      {/* Detail modal */}
      {selectedShelter && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: color.scrim, zIndex: 1000, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
          onClick={() => setSelectedShelter(null)}>
          <div
            ref={detailModalRef}
            role="dialog"
            aria-modal="true"
            aria-label={selectedShelter.shelter.name}
            tabIndex={-1}
            onKeyDown={(e) => { if (e.key === 'Escape') setSelectedShelter(null); }}
            style={{
              backgroundColor: color.bg, borderRadius: '24px 24px 0 0', width: '100%', maxWidth: 600,
              maxHeight: '88vh', overflowY: 'auto', padding: '28px 24px 36px', outline: 'none',
            }} onClick={(e) => e.stopPropagation()}>
            <div style={{ width: 40, height: 4, backgroundColor: color.borderMedium, borderRadius: 2, margin: '0 auto 22px' }} />

            <h2 style={{ margin: '0 0 4px', fontSize: text['2xl'], fontWeight: weight.extrabold, color: color.text }}>{selectedShelter.shelter.name}</h2>
            {selectedShelter.shelter.dvShelter ? (
              <p style={{ margin: '0 0 16px', fontSize: text.base, color: color.dvText, fontStyle: 'italic' }}>
                <FormattedMessage id="search.dvAddressHidden" />
              </p>
            ) : (
              <p style={{ margin: '0 0 16px', fontSize: text.base, color: color.textTertiary }}>
                {[selectedShelter.shelter.addressStreet, selectedShelter.shelter.addressCity,
                  selectedShelter.shelter.addressState, selectedShelter.shelter.addressZip].filter(Boolean).join(', ')}
              </p>
            )}

            {selectedShelter.data_age_seconds !== undefined && (
              <div style={{ marginBottom: 18 }}><DataAge dataAgeSeconds={selectedShelter.data_age_seconds} /></div>
            )}

            {/* Action row */}
            <div style={{ display: 'flex', gap: 10, marginBottom: 24 }}>
              {selectedShelter.shelter.phone && (
                <a href={`tel:${selectedShelter.shelter.phone}`} style={{
                  flex: 1, padding: 14, backgroundColor: color.successMid, color: color.textInverse, borderRadius: 12,
                  textAlign: 'center', textDecoration: 'none', fontSize: text.md, fontWeight: weight.bold, minHeight: 50,
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                }}>📞 <FormattedMessage id="search.call" /></a>
              )}
              {/* #63: street address first, coordinates only as fallback; null for
                  DV shelters (address shared verbally only, FVPSA) or when no location. */}
              {(() => {
                const url = directionsUrl(selectedShelter.shelter);
                return url && (
                  <a href={url} data-testid="shelter-directions-link" target="_blank" rel="noopener noreferrer" style={{
                    flex: 1, padding: 14, backgroundColor: color.primary, color: color.textInverse, borderRadius: 12,
                    textAlign: 'center', textDecoration: 'none', fontSize: text.md, fontWeight: weight.bold, minHeight: 50,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                  }}>🗺️ <FormattedMessage id="search.directions" /></a>
                );
              })()}
            </div>

            {/* Availability */}
            {selectedShelter.availability?.length > 0 && (
              <Section title={intl.formatMessage({ id: 'search.availability' })}>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {selectedShelter.availability.map((a) => ({ ...a, bedsAvailable: a.acceptingNewGuests === false ? 0 : a.bedsAvailable })).map((a) => (
                    <div key={a.populationType} style={{
                      padding: '12px 18px', backgroundColor: a.bedsAvailable > 0 ? color.successBg : color.errorBg,
                      border: `1px solid ${a.bedsAvailable > 0 ? color.successBorder : color.errorBorder}`,
                      borderRadius: 12, textAlign: 'center', minWidth: 100,
                    }}>
                      <div style={{
                        fontWeight: weight.extrabold, color: a.bedsAvailable > 0 ? color.success : color.error,
                        fontSize: text['2xl'], lineHeight: leading.tight,
                      }}>{a.bedsAvailable}</div>
                      <div style={{
                        color: a.bedsAvailable > 0 ? color.success : color.error,
                        fontSize: text['2xs'], fontWeight: weight.semibold, marginTop: 4,
                        textTransform: 'uppercase', letterSpacing: '0.04em',
                      }}>
                        {getPopulationTypeLabel(a.populationType, intl)}
                      </div>
                      <div style={{ fontSize: text['2xs'], color: color.textTertiary, marginTop: 4 }}>
                        {a.bedsTotal} total / {a.bedsOccupied} occ
                      </div>
                      {a.acceptingNewGuests === false && (
                        <div data-testid={`detail-not-accepting-${a.populationType}`} style={{ fontSize: text['2xs'], color: color.error, fontWeight: weight.semibold, marginTop: 4 }}>
                          <FormattedMessage id="search.notAccepting" />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </Section>
            )}

            {/* Capacity (static) */}
            {selectedShelter.capacities?.length > 0 && (
              <Section title={intl.formatMessage({ id: 'search.capacity' })}>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {selectedShelter.capacities.map((cap) => (
                    <div key={cap.populationType} style={{
                      padding: '12px 18px', backgroundColor: color.successBg, border: `1px solid ${color.successBorder}`,
                      borderRadius: 12, textAlign: 'center', minWidth: 90,
                    }}>
                      <div style={{ fontWeight: weight.extrabold, color: color.success, fontSize: text['2xl'], lineHeight: leading.tight }}>{cap.bedsTotal}</div>
                      <div style={{ color: color.success, fontSize: text['2xs'], fontWeight: weight.semibold, marginTop: 4, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        {getPopulationTypeLabel(cap.populationType, intl)}
                      </div>
                    </div>
                  ))}
                </div>
              </Section>
            )}

            {/* Constraints */}
            {selectedShelter.constraints && (
              <Section title={intl.formatMessage({ id: 'search.requirements' })}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <Badge ok={selectedShelter.constraints.petsAllowed} yes={intl.formatMessage({ id: 'search.rule.pets.yes' })} no={intl.formatMessage({ id: 'search.rule.pets.no' })} neutralWhenNo />
                  <Badge ok={selectedShelter.constraints.wheelchairAccessible} yes={intl.formatMessage({ id: 'search.rule.wheelchair.yes' })} no={intl.formatMessage({ id: 'search.rule.wheelchair.no' })} neutralWhenNo />
                  <Badge ok={!selectedShelter.constraints.sobrietyRequired} yes={intl.formatMessage({ id: 'search.rule.sobriety.no' })} no={intl.formatMessage({ id: 'search.rule.sobriety.yes' })} neutralWhenYes />
                  <Badge ok={!selectedShelter.constraints.idRequired} yes={intl.formatMessage({ id: 'search.rule.id.no' })} no={intl.formatMessage({ id: 'search.rule.id.yes' })} neutralWhenYes />
                  <Badge ok={!selectedShelter.constraints.referralRequired} yes={intl.formatMessage({ id: 'search.rule.referral.no' })} no={intl.formatMessage({ id: 'search.rule.referral.yes' })} neutralWhenYes />
                </div>
                {selectedShelter.constraints.curfewTime && (
                  <div style={{ marginTop: 12, fontSize: text.base, color: color.textTertiary, fontWeight: weight.medium }}>
                    ⏰ <FormattedMessage id="search.curfew" />: {clockTime(selectedShelter.constraints.curfewTime, intl.locale)}
                  </div>
                )}
                {selectedShelter.constraints.maxStayDays && (
                  <div style={{ marginTop: 4, fontSize: text.base, color: color.textTertiary, fontWeight: weight.medium }}>
                    📅 <FormattedMessage id="search.maxStay" />: {selectedShelter.constraints.maxStayDays} <FormattedMessage id="search.days" />
                  </div>
                )}
                {selectedShelter.constraints.populationTypesServed?.length > 0 && (
                  <div style={{ marginTop: 12 }}>
                    <div style={{ fontSize: text.xs, fontWeight: weight.semibold, color: color.textTertiary, marginBottom: 6, textTransform: 'uppercase' }}>
                      <FormattedMessage id="search.serves" />
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {selectedShelter.constraints.populationTypesServed.map((pt) => (
                        <span key={pt} style={{
                          padding: '4px 10px', borderRadius: 6, fontSize: text.xs, fontWeight: weight.semibold,
                          backgroundColor: color.bgHighlight, color: color.primaryText,
                        }}>{pt.replace(/_/g, ' ')}</span>
                      ))}
                    </div>
                  </div>
                )}
              </Section>
            )}

            {/* Slice 4 §10.7 — eligibility criteria display in expanded
                shelter modal. The component renders <CriminalRecordPolicyDisclaimer>
                first per the §7 CI guard's co-rendering rule
                (criminal_record_policy is referenced inside the
                EligibilityCriteriaDisplay component, which renders the
                disclaimer in its own DOM — guard sees the disclaimer
                inside this file because the JSX <EligibilityCriteriaDisplay
                /> is here. See §10.5 + the CI fixture analysis. */}
            {selectedShelter.constraints && (
              <Section title={intl.formatMessage({ id: 'shelter.eligibility.section' })}>
                <EligibilityCriteriaDisplay
                  value={parseEligibilityCriteria(selectedShelter.constraints.eligibilityCriteria)}
                />
              </Section>
            )}

            <button onClick={() => setSelectedShelter(null)} style={{
              width: '100%', padding: 16, backgroundColor: color.borderLight, color: color.textTertiary,
              border: 'none', borderRadius: 12, fontSize: text.base, fontWeight: weight.semibold, cursor: 'pointer', minHeight: 50,
            }}><FormattedMessage id="search.close" /></button>
          </div>
        </div>
      )}

      {/* Slice 4 §11 — Hold creation dialog. Opened via openHoldDialog;
          submitHold runs on Confirm. The dialog itself handles its
          own validation; submitHold throws on backend 400 so the
          dialog can render server-side detail (warroom H3). */}
      {holdDialog && (
        <HoldDialog
          isOpen
          shelterName={holdDialog.shelterName}
          populationType={holdDialog.populationType}
          populationTypeLabel={getPopulationTypeLabel(holdDialog.populationType, intl)}
          onSubmit={submitHold}
          onCancel={() => setHoldDialog(null)}
          countAgeSeconds={holdDialog.countAgeSeconds}
        />
      )}

      {/* DV Referral Request Modal */}
      {referralModal && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: color.scrim, zIndex: 1002, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          onClick={() => setReferralModal(null)}>
          <div
            ref={referralModalRef}
            role="dialog"
            aria-modal="true"
            aria-label={intl.formatMessage({ id: 'referral.title' })}
            tabIndex={-1}
            onKeyDown={(e) => { if (e.key === 'Escape') setReferralModal(null); }}
            data-testid="referral-modal"
            style={{
              backgroundColor: color.bg, borderRadius: 16, width: '90%', maxWidth: 440, padding: '28px 24px',
              boxShadow: `0 8px 32px ${color.shadowLg}`, outline: 'none',
            }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 4px', fontSize: text.lg, fontWeight: weight.extrabold, color: color.dvText }}>
              <FormattedMessage id="referral.title" />
            </h3>
            <p data-testid="referral-shelter" style={{ margin: '0 0 4px', fontSize: text.base, fontWeight: weight.semibold, color: color.text }}>
              {referralModal.shelterName} · {getPopulationTypeLabel(referralModal.popType, intl)}
            </p>
            <p style={{ margin: '0 0 16px', fontSize: text.sm, color: color.textTertiary }}>
              <FormattedMessage id="referral.subtitle" />
            </p>

            <label style={{ fontSize: text.xs, fontWeight: weight.semibold, color: color.textTertiary, display: 'block', marginBottom: 4 }}>
              <FormattedMessage id="referral.householdSize" />
            </label>
            <input data-testid="referral-household-size" type="number" min={1} max={20} value={referralForm.householdSize}
              onChange={(e) => setReferralForm(f => ({ ...f, householdSize: parseInt(e.target.value) || 1 }))}
              style={{ width: '100%', padding: 10, borderRadius: 8, border: `2px solid ${color.border}`, fontSize: text.base, marginBottom: 12 }} />

            <label style={{ fontSize: text.xs, fontWeight: weight.semibold, color: color.textTertiary, display: 'block', marginBottom: 4 }}>
              <FormattedMessage id="referral.urgency" />
            </label>
            <div data-testid="referral-urgency" style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              {['STANDARD', 'URGENT', 'EMERGENCY'].map(u => (
                <button key={u} onClick={() => setReferralForm(f => ({ ...f, urgency: u }))}
                  style={{
                    flex: 1, padding: 8, borderRadius: 8, border: `2px solid ${referralForm.urgency === u ? color.dv : color.border}`,
                    backgroundColor: referralForm.urgency === u ? color.dvBg : color.bg,
                    color: referralForm.urgency === u ? color.dvText : color.textTertiary,
                    fontSize: text.xs, fontWeight: weight.bold, cursor: 'pointer',
                  }}>{u}</button>
              ))}
            </div>

            <label style={{ fontSize: text.xs, fontWeight: weight.semibold, color: color.textTertiary, display: 'block', marginBottom: 4 }}>
              <FormattedMessage id="referral.specialNeeds" />
            </label>
            <textarea data-testid="referral-special-needs" value={referralForm.specialNeeds}
              onChange={(e) => setReferralForm(f => ({ ...f, specialNeeds: e.target.value }))}
              placeholder={intl.formatMessage({ id: 'referral.specialNeedsPlaceholder' })}
              style={{ width: '100%', padding: 10, borderRadius: 8, border: `2px solid ${color.border}`, fontSize: text.sm, minHeight: 60, resize: 'vertical', marginBottom: 12 }} />

            <label style={{ fontSize: text.xs, fontWeight: weight.semibold, color: color.textTertiary, display: 'block', marginBottom: 4 }}>
              <FormattedMessage id="referral.callbackNumber" />
            </label>
            <input data-testid="referral-callback" type="tel" value={referralForm.callbackNumber}
              onChange={(e) => setReferralForm(f => ({ ...f, callbackNumber: e.target.value }))}
              placeholder="919-555-0000"
              style={{ width: '100%', padding: 10, borderRadius: 8, border: `2px solid ${color.border}`, fontSize: text.base, marginBottom: 16 }} />

            {referralError && (
              <div data-testid="referral-error" role="alert" style={{
                padding: '10px 14px', borderRadius: 8, marginBottom: 12,
                backgroundColor: color.errorBg, color: color.error,
                fontSize: text.xs, fontWeight: weight.medium,
              }}>
                {referralError}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => { setReferralModal(null); setReferralError(null); }}
                style={{ flex: 1, padding: 12, borderRadius: 10, border: `2px solid ${color.border}`, backgroundColor: color.bg, color: color.textTertiary, fontSize: text.base, fontWeight: weight.semibold, cursor: 'pointer' }}>
                <FormattedMessage id="referral.cancel" />
              </button>
              <button data-testid="referral-submit" onClick={submitReferral} disabled={referralSubmitting || !referralForm.callbackNumber}
                style={{
                  flex: 1, padding: 12, borderRadius: 10, border: 'none',
                  backgroundColor: referralSubmitting ? color.dv : color.dv, color: color.textInverse,
                  fontSize: text.base, fontWeight: weight.bold, cursor: referralSubmitting ? 'default' : 'pointer',
                }}>
                {referralSubmitting ? '...' : intl.formatMessage({ id: 'referral.submit' })}
              </button>
            </div>
          </div>
        </div>
      )}

      {detailLoading && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: color.scrimLight, zIndex: 1001, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ backgroundColor: color.bg, borderRadius: 16, padding: 32 }}><Spinner /></div>
        </div>
      )}
    </div>
  );
}

function ToggleChip({
  active, onClick, label, 'data-testid': dataTestid,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  'data-testid'?: string;
}) {
  return (
    <button
      onClick={onClick}
      data-testid={dataTestid}
      aria-pressed={active}
      style={{
        padding: '10px 14px', borderRadius: 10, border: `2px solid ${active ? color.primary : color.border}`,
        backgroundColor: active ? color.bgHighlight : color.bg, color: active ? color.primary : color.textTertiary,
        cursor: 'pointer', fontSize: text.base, fontWeight: active ? weight.semibold : weight.medium, minHeight: 44,
        display: 'flex', alignItems: 'center', gap: 4, transition: 'all 0.12s',
      }}
    >{label}</button>
  );
}

/**
 * A rule badge. A stored "no" means the rule is not listed, not that it does not
 * apply (shelter-facts D4), so that side is drawn plain and not as a green or red verdict:
 * `neutralWhenNo` for amenities (pets, wheelchair), `neutralWhenYes` for requirements,
 * where `ok` is "not required".
 */
function Badge({ ok, yes, no, neutralWhenNo, neutralWhenYes }: {
  ok: boolean; yes: string; no: string; neutralWhenNo?: boolean; neutralWhenYes?: boolean;
}) {
  const neutral = (neutralWhenNo && !ok) || (neutralWhenYes && ok);
  return (
    <span style={{
      padding: '6px 12px', borderRadius: 8, fontSize: text.sm, fontWeight: weight.semibold,
      backgroundColor: neutral ? color.bgSecondary : ok ? color.successBg : color.errorBg,
      color: neutral ? color.textSecondary : ok ? color.success : color.error,
      border: `1px solid ${neutral ? color.borderMedium : ok ? color.successBorder : color.errorBorder}`,
    }}>{ok ? yes : no}</span>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 22 }}>
      <h3 style={{ fontSize: text.xs, fontWeight: weight.bold, color: color.textTertiary, marginBottom: 10, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{title}</h3>
      {children}
    </div>
  );
}

function Spinner() {
  return (
    <div style={{ textAlign: 'center', padding: 32, color: color.textMuted }}>
      <div style={{
        width: 32, height: 32, border: `3px solid ${color.border}`, borderTopColor: color.primary,
        borderRadius: '50%', animation: 'fabt-spin 0.7s linear infinite', margin: '0 auto 10px',
      }} />
      <style>{`@keyframes fabt-spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
