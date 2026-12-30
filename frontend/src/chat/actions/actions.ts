/**
 * Command actions (tasks 4.1–4.7). One function per intent, each calling the
 * same REST endpoint with the same payload the existing page uses. The reducer
 * emits an `execute` effect; the host calls `runAction` and dispatches the
 * returned `executed` or `failed` event. No new endpoints, no new permissions:
 * the server stays the authority on every call.
 */
import { api, ApiError } from '../../services/api';
import type { IntentName } from '../parser/intents';
import { knownDv } from '../dialogue/context';
import { applyChange, applyCount, isCapacity, problemIn, resultOf } from '../dialogue/counts';
import type { ActiveSurge, Context, Event, HoldOption, Place, ShelterOption, ShelterRules, Slots, Snapshot } from '../dialogue/types';
import { OLD_COUNT_SECONDS, withOldCounts } from '../../utils/countAge';
import { surgeOnNow, type SurgeNow, type SurgeRow } from '../understand/rules';

// ---- wire shapes (mirrors of the page-level interfaces; nullable where the API is) ----
export interface BedSearchResult {
  shelterId: string; shelterName: string; address: string; phone: string;
  availability: Array<{ populationType: string; bedsAvailable: number; bedsTotal: number; bedsOnHold: number; overflowBeds: number }>;
  dataAgeSeconds: number | null; dataFreshness: string; distanceMiles: number | null;
  dvShelter: boolean; requiresVerificationCall: boolean; shelterType: string | null; county: string | null;
  /** absent when the shelter has no stored rules */
  constraints?: ShelterRules | null;
}
/** Beds a worker can hold for one population; `temporary` is the surge share already included in `open`. */
export interface OpenGroup { populationType: string; open: number; temporary: number }
export type BedSearchRow = BedSearchResult & { groups: OpenGroup[] }
interface BedSearchResponse { results: BedSearchResult[]; totalCount: number }
export interface Reservation {
  id: string; shelterId: string; shelterName: string | null; populationType: string; status: string; expiresAt: string | null;
}
interface ShelterListItem { shelter: { id: string; name: string; dvShelter?: boolean; active?: boolean }; availabilitySummary?: { totalBedsAvailable: number | null; dataAgeSeconds: number | null } | null }
interface ShelterDetail { shelter: { id: string; name: string }; availability?: Array<Snapshot & { bedsAvailable: number; dataAgeSeconds?: number | null }> }
/** One group's counts as last reported (chat-task-coverage 2.7). */
export interface CountRow { populationType: string; open: number; occupied: number; total: number; held: number; ageSeconds: number | null }
/** A shelter whose count is old or of unknown age (chat-task-coverage 2.8). */
export interface OldCountRow { id: string; name: string; ageSeconds: number | null }
export interface DemandData { totalSearches: number; zeroResultSearches: number; zeroResultRate: number }
export interface ReferralToken { id: string; shelterId: string; shelterName?: string; status: string; urgency: string; populationType: string; expiresAt: string }

type Executed = Extract<Event, { type: 'executed' }>;
type Failed = Extract<Event, { type: 'failed' }>;
type Recount = Extract<Event, { type: 'counts' }>;

/** Well above the number of shelters in a CoC today, so "show all" shows all (the server default is 20). */
const SEARCH_LIMIT = 100;

export const toShelterOption = (r: BedSearchRow): ShelterOption => ({
  id: r.shelterId, name: r.shelterName, dvShelter: r.dvShelter, county: r.county,
  open: Object.fromEntries(r.groups.map((g) => [g.populationType, g.open])),
  ageSeconds: r.dataAgeSeconds ?? null,
  // rules and the phone number are kept only for a shelter the server marked as not DV
  ...(r.dvShelter === false ? { rules: r.constraints ?? null, ...(r.phone?.trim() ? { phone: r.phone.trim() } : {}) } : {}),
});

/** Same arithmetic as the search page: temporary beds count only while a surge is active. */
export function openGroups(r: BedSearchResult, surge: boolean, population?: string): OpenGroup[] {
  return (r.availability ?? [])
    .filter((a) => !population || a.populationType === population)
    .map((a) => {
      const temporary = surge ? Math.max(0, a.overflowBeds ?? 0) : 0;
      return { populationType: a.populationType, open: Math.max(0, a.bedsAvailable + temporary), temporary };
    });
}

/**
 * Whether temporary beds count. If the lookup fails we count them: the server
 * accepts holds on them regardless, and hiding a real bed is the worse error.
 */
async function surgeActive(): Promise<boolean> {
  try {
    const rows = await api.get<Array<{ status: string }>>('/api/v1/surge-events');
    return (rows ?? []).some((s) => s.status === 'ACTIVE');
  } catch {
    return true;
  }
}
/** The surge that is active for the CoC, or null. Unlike `surgeActive`, a failed read is an error here. */
export async function fetchActiveSurge(): Promise<ActiveSurge | null> {
  const rows = await api.get<Array<{ id: string; status: string; reason: string; activatedAt: string }>>('/api/v1/surge-events');
  const hit = (rows ?? []).find((s) => s.status === 'ACTIVE');
  return hit ? { id: hit.id, reason: hit.reason, activatedAt: hit.activatedAt } : null;
}
/** Whether a surge is on now, for "is tonight a White Flag night?". A failed read is an error, never "no". */
export async function fetchSurgeNow(now: () => number = Date.now): Promise<SurgeNow | null> {
  const rows = await api.get<SurgeRow[]>('/api/v1/surge-events');
  return surgeOnNow(rows ?? [], now());
}
const toHold = (r: Reservation): HoldOption => ({ id: r.id, shelterId: r.shelterId, shelterName: r.shelterName ?? r.shelterId.slice(0, 8), populationType: r.populationType, expiresAt: r.expiresAt ?? '' });

/** Same body shape as OutreachSearch.fetchBeds: only set fields are sent. */
export function searchBody(slots: Slots): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (slots.population) body.populationType = slots.population;
  if (slots.population && slots.alsoPopulations?.length) body.alsoPopulationTypes = slots.alsoPopulations;
  const constraints: Record<string, boolean> = {};
  for (const f of slots.features ?? []) {
    if (f === 'petsAllowed' || f === 'wheelchairAccessible') constraints[f] = true;
    if (f === 'acceptsFelonies') body.acceptsFelonies = true;
    // false = "cannot meet this requirement": shelters that require it are left out
    if (f === 'idNotRequired') constraints.idRequired = false;
    if (f === 'sobrietyNotRequired') constraints.sobrietyRequired = false;
    if (f === 'referralNotRequired') constraints.referralRequired = false;
  }
  if (Object.keys(constraints).length) body.constraints = constraints;
  if (slots.shelterTypes?.length) body.shelterTypes = slots.shelterTypes;
  if (slots.county) body.county = slots.county;
  // the starting point as two numbers: the sentence that named it is never sent (location-and-map L6)
  if (slots.start) body.location = { latitude: slots.start.latitude, longitude: slots.start.longitude };
  return body;
}

/** Places a name or ZIP code matches, from the table the server holds. The same call the search page makes. */
export async function findPlaces(q: string): Promise<Place[]> {
  const data = await api.post<{ places: Place[] }>('/api/v1/queries/places', { q });
  return data?.places ?? [];
}

/** Active holds only, as on the search page: the server's default is HELD. A confirmed hold is over, the guest has arrived. */
export async function fetchMyHolds(): Promise<HoldOption[]> {
  const rows = await api.get<Reservation[]>('/api/v1/reservations');
  return (rows ?? []).map(toHold);
}

/**
 * Shelters the signed-in person may update (active only). `mine=true` is the dashboard's call: a coordinator
 * receives the assigned shelters and an administrator receives all. Without it the chat offered a coordinator
 * every shelter and the server then refused the save (#357).
 */
export async function fetchMyShelters(): Promise<ShelterOption[]> {
  const rows = await api.get<ShelterListItem[]>('/api/v1/shelters?mine=true');
  return (rows ?? []).filter((r) => r.shelter.active !== false).map((r) => ({ id: r.shelter.id, name: r.shelter.name, dvShelter: r.shelter.dvShelter }));
}

async function activeShelters() {
  const rows = await api.get<ShelterListItem[]>('/api/v1/shelters');
  return (rows ?? []).filter((r) => r.shelter.active !== false)
    .map((r) => ({ shelter: { ...r.shelter, active: true }, availabilitySummary: r.availabilitySummary ?? null }));
}

/** Current snapshots for one shelter, keyed by populationType (single source of truth for update_counts). */
export async function fetchSnapshots(shelterId: string): Promise<Record<string, Snapshot>> {
  const detail = await api.get<ShelterDetail>(`/api/v1/shelters/${shelterId}`);
  const out: Record<string, Snapshot> = {};
  for (const a of detail.availability ?? []) {
    out[a.populationType] = { populationType: a.populationType, bedsTotal: a.bedsTotal, bedsOccupied: a.bedsOccupied, bedsOnHold: a.bedsOnHold, overflowBeds: a.overflowBeds, ...(typeof a.acceptingNewGuests === 'boolean' ? { acceptingNewGuests: a.acceptingNewGuests } : {}) };
  }
  return out;
}

/** Absolute occupied figure for one change, clamped to [0, bedsTotal]. */
export { applyCount };

function fail(err: unknown): Failed {
  if (err instanceof ApiError) {
    const retry = err.context && typeof err.context.retryAfterSeconds === 'number' ? err.context.retryAfterSeconds : undefined;
    // the demo site's refusal carries its own sentence; chat shows it as it is (chat-capacity-and-surge D8)
    if (err.error === 'demo_restricted') return { type: 'failed', status: err.status, demo: err.message };
    return { type: 'failed', status: err.status, retryAfterSeconds: retry };
  }
  return { type: 'failed' };
}

export async function runAction(intent: IntentName, slots: Slots, ctx: Context): Promise<Executed | Failed | Recount> {
  try {
    switch (intent) {
      case 'search_beds': {
        const [data, surge] = await Promise.all([
          api.post<BedSearchResponse>('/api/v1/queries/beds', { ...searchBody(slots), limit: SEARCH_LIMIT }),
          surgeActive(),
        ]);
        const results: BedSearchRow[] = (data?.results ?? []).map((r) => ({ ...r, groups: openGroups(r, surge, slots.population) }));
        return { type: 'executed', intent, summary: { key: 'chat.result.search', values: { n: Math.max(results.length, data?.totalCount ?? 0) } }, results, patch: { lastResults: results.map(toShelterOption) } };
      }
      case 'place_hold': {
        const target = ctx.lastResults.find((s) => s.id === slots.shelterId);
        // DV guardrail (spec chat-dv-guardrails): a safety shelter is never held from the chat;
        // the user is pointed at the screening request on the search page. No request is sent.
        // A shelter chat knows nothing about is refused too: unknown is not the same as safe.
        const dv = knownDv(ctx, slots.shelterId);
        if (dv === true) {
          return { type: 'executed', intent, summary: { key: 'chat.dv.referralRequired', values: { shelter: slots.shelterName ?? target?.name ?? '' } }, results: { referralShelterId: slots.shelterId } };
        }
        if (dv !== false) return { type: 'executed', intent, summary: { key: 'chat.hold.searchFirst' } };
        await api.post('/api/v1/reservations', { shelterId: slots.shelterId, populationType: slots.population, ...(slots.note ? { notes: slots.note } : {}) });
        const myHolds = await fetchMyHolds().catch(() => ctx.myHolds);
        return { type: 'executed', intent, summary: { key: 'chat.result.hold', values: { shelter: slots.shelterName ?? target?.name ?? '' } }, patch: { myHolds } };
      }
      case 'release_hold': {
        await api.patch(`/api/v1/reservations/${slots.reservationId}/cancel`, {});
        const hold = ctx.myHolds.find((h) => h.id === slots.reservationId);
        const myHolds = await fetchMyHolds().catch(() => ctx.myHolds.filter((h) => h.id !== slots.reservationId));
        return { type: 'executed', intent, summary: { key: 'chat.result.released', values: { shelter: hold?.shelterName ?? '' } }, patch: { myHolds } };
      }
      case 'confirm_hold': {
        await api.patch(`/api/v1/reservations/${slots.reservationId}/confirm`, {});
        const hold = ctx.myHolds.find((h) => h.id === slots.reservationId);
        const myHolds = await fetchMyHolds().catch(() => ctx.myHolds.filter((h) => h.id !== slots.reservationId));
        return { type: 'executed', intent, summary: { key: 'chat.result.confirmedHold', values: { shelter: hold?.shelterName ?? slots.shelterName ?? '' } }, patch: { myHolds } };
      }
      case 'my_holds': {
        const myHolds = await fetchMyHolds();
        return { type: 'executed', intent, summary: { key: 'chat.result.holds', values: { n: myHolds.length } }, results: myHolds, patch: { myHolds } };
      }
      case 'shelter_holds': {
        // id, group and times only: this read carries nothing about the client
        const rows = (await api.get<Array<{ id: string; populationType: string; expiresAt: string }>>(`/api/v1/shelters/${slots.shelterId}/reservations/summary`)) ?? [];
        const shelterName = slots.shelterName ?? '';
        return {
          type: 'executed', intent, summary: { key: 'chat.result.shelterHolds', values: { n: rows.length, shelter: shelterName } },
          results: rows.map((h): HoldOption => ({ id: h.id, shelterId: slots.shelterId!, shelterName, populationType: h.populationType, expiresAt: h.expiresAt })),
        };
      }
      case 'request_referral': {
        await api.post('/api/v1/dv-referrals', {
          shelterId: slots.shelterId, householdSize: slots.household, populationType: slots.population,
          urgency: slots.urgency, specialNeeds: slots.note ?? '', callbackNumber: slots.callback,
        });
        return { type: 'executed', intent, summary: { key: 'chat.result.referralSent', values: { shelter: slots.shelterName ?? '' } } };
      }
      case 'my_referrals': {
        const rows = (await api.get<ReferralToken[]>('/api/v1/dv-referrals/mine')) ?? [];
        return { type: 'executed', intent, summary: { key: 'chat.result.referrals', values: { n: rows.length } }, results: rows };
      }
      case 'update_counts': {
        const shelterId = slots.shelterId!;
        const snapshots = await fetchSnapshots(shelterId); // fresh read: never PATCH from a stale card
        // D14: if the counts moved since the card, the result differs from what was confirmed. Nothing is
        // sent; the dialogue shows a new card from this read.
        const fresh = resultOf(slots.counts ?? [], snapshots);
        if (!fresh) return { type: 'failed', status: 422 };
        // held beds are part of the card too: a hold placed or released since then makes the card stale
        // A group whose card changed only total or temporary beds: what was confirmed is that figure, so
        // occupied and held beds go as just read (chat-capacity-and-surge). Any other card shows occupied and
        // held beds, and is stale when they moved.
        const capacityOnly = (unit: string) => (slots.counts ?? []).filter((c) => c.unit === unit).every(isCapacity);
        const moved = slots.expected && Object.entries(fresh).some(([unit, r]) => {
          const e = slots.expected![unit];
          if (capacityOnly(unit) && e?.total !== undefined) return e.total !== r.total || e.overflow !== r.overflow;
          return e?.occupied !== r.occupied || e?.held !== r.held;
        });
        const cannot = problemIn(slots.counts ?? [], snapshots) !== null;
        // temporary beds are changed only during a surge; it may have ended since the card
        // (a failed read is "not known", and then nothing is sent either)
        const overflow = (slots.counts ?? []).some((c) => 'overflow' in c);
        const surge = overflow ? await fetchActiveSurge().then((a) => a !== null, () => undefined) : undefined;
        if (moved || cannot || (overflow && surge !== true)) return { type: 'counts', shelterId, snapshots, moved: true, ...(surge === undefined ? {} : { surge }) };
        const applied: Array<{ unit: string; occupied: number; total: number; overflow: number; capacity: boolean }> = [];
        for (const change of slots.counts ?? []) {
          const snap = snapshots[change.unit];
          if (!snap) return { type: 'failed', status: 422 };
          const next = applyChange(snap, change);
          // only the field the change names differs; "accepting new guests" goes back as it was read unless it is the change
          try {
            await api.patch(`/api/v1/shelters/${shelterId}/availability`, {
              populationType: change.unit, bedsTotal: next.bedsTotal, bedsOccupied: next.bedsOccupied, bedsOnHold: snap.bedsOnHold, acceptingNewGuests: next.acceptingNewGuests ?? true, overflowBeds: next.overflowBeds,
            });
          } catch (err) {
            // refused although the counts were read a moment ago: read them once more so the reply can show them.
            // Nothing is sent again.
            if (err instanceof ApiError && err.status === 422) {
              const current = await fetchSnapshots(shelterId).catch(() => undefined);
              return { type: 'failed', status: 422, ...(current ? { current } : {}), ...(applied.length > 0 ? { partial: true } : {}) };
            }
            throw err;
          }
          const row = { unit: change.unit, occupied: next.bedsOccupied, total: next.bedsTotal, overflow: next.overflowBeds, capacity: isCapacity(change) };
          const at = applied.findIndex((a) => a.unit === change.unit);
          if (at >= 0) applied[at] = { ...row, capacity: row.capacity || applied[at].capacity }; else applied.push(row);
          snapshots[change.unit] = next;
        }
        if (slots.accepting !== undefined) return { type: 'executed', intent, summary: { key: slots.accepting ? 'chat.result.acceptingOn' : 'chat.result.acceptingOff', values: { shelter: slots.shelterName ?? '' } }, patch: { snapshots } };
        return { type: 'executed', intent, summary: { key: 'chat.result.updated', values: { shelter: slots.shelterName ?? '', n: applied.length } }, results: applied, patch: { snapshots } };
      }
      case 'my_counts': {
        const detail = await api.get<ShelterDetail>(`/api/v1/shelters/${slots.shelterId}`);
        const rows = (detail.availability ?? []).map((a): CountRow => ({ populationType: a.populationType, open: a.bedsAvailable, occupied: a.bedsOccupied, total: a.bedsTotal, held: a.bedsOnHold, ageSeconds: a.dataAgeSeconds ?? null }));
        return { type: 'executed', intent, summary: { key: rows.length ? 'chat.result.myCounts' : 'chat.result.myCountsNone', values: { shelter: detail.shelter.name } }, results: rows };
      }
      case 'waiting_referrals': {
        // the same number the dashboard banner shows; the routing hint beside it is not kept
        const { count } = await api.get<{ count: number }>('/api/v1/dv-referrals/pending/count');
        return { type: 'executed', intent, summary: { key: 'chat.result.waitingReferrals', values: { n: count } }, results: [] };
      }
      // Both read the shelter list this admin already sees on the Shelters tab, and nothing else (D9).
      case 'not_updated': {
        const active = await activeShelters();
        const rows = withOldCounts(active).map((r): OldCountRow => ({ id: r.shelter.id, name: r.shelter.name, ageSeconds: r.availabilitySummary?.dataAgeSeconds ?? null }));
        return { type: 'executed', intent, summary: { key: active.length ? 'chat.result.notUpdated' : 'chat.result.noShelters', values: { n: rows.length, hours: OLD_COUNT_SECONDS / 3600 } }, results: rows };
      }
      case 'how_full': {
        const active = await activeShelters();
        const reported = active.flatMap((r) => (typeof r.availabilitySummary?.totalBedsAvailable === 'number' ? [r.availabilitySummary.totalBedsAvailable] : []));
        const values = { open: reported.reduce((sum, n) => sum + Math.max(0, n), 0), shelters: reported.length, full: reported.filter((n) => n <= 0).length, unreported: active.length - reported.length, old: withOldCounts(active).length, hours: OLD_COUNT_SECONDS / 3600 };
        return { type: 'executed', intent, summary: { key: active.length ? 'chat.result.howFull' : 'chat.result.noShelters', values }, results: [] };
      }
      case 'surge_start': {
        // the same request as the admin panel's form; a surge for the whole CoC, with no area
        await api.post('/api/v1/surge-events', { reason: slots.reason, ...(slots.until ? { scheduledEnd: slots.until } : {}) });
        return { type: 'executed', intent, summary: { key: 'chat.result.surgeStarted' } };
      }
      case 'surge_end': {
        await api.patch(`/api/v1/surge-events/${slots.surgeId}/deactivate`, {});
        return { type: 'executed', intent, summary: { key: 'chat.result.surgeEnded' } };
      }
      case 'unmet_demand': {
        const p = slots.period!;
        const data = await api.get<DemandData>(`/api/v1/analytics/demand?from=${p.from}&to=${p.to}`);
        return { type: 'executed', intent, summary: { key: 'chat.result.demand', values: { zero: data.zeroResultSearches, total: data.totalSearches, period: `chat.period.${p.key}` } }, results: { ...data, period: p } };
      }
      default:
        return { type: 'failed' };
    }
  } catch (err) {
    return fail(err);
  }
}
