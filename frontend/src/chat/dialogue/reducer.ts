/**
 * Pure dialogue reducer (design D6). `reduce(state, event, deps)` returns the next
 * state and a list of effects for the host to run (execute an action, open the
 * form, report a metric). No network, no DOM, no i18n lookups here.
 */
import { INTENTS, intentsForUser, type IntentName } from '../parser/intents';
import { clockTime } from '../../utils/clock';
import { isDangerSignal, isLocationQuestion } from '../understand/safety';
import { findTopic } from '../understand/topics';
import { readHoldQuestion, type HoldQuestion } from '../understand/holds';
import { readChange, readPosition, type Position } from '../understand/followup';
import { listOf } from './lists';
import { ownShelter, readCountReport, type CountReport } from '../understand/counts';
import { isCapacity, openLimit, problemIn, resultOf } from './counts';
import { readCapacityReport, type CapacityReport } from '../understand/capacity';
import { readSurgeRequest, readUntilAnswer, resolveUntil, REASON_KEYS, REASON_MAX, REASON_TEXT, type SurgeRequest, type Until } from '../understand/surge';
import type { CountChange } from '../parser/intents';
import { readQuestion, type Question, type QuestionSearch } from '../understand/question';
import { isSurgeQuestion, namedWithOrdinal, plain, readRulesQuestion, sameShelter, type Rule, type RulesQuestion } from '../understand/rules';
import { readGist, readIntakeByName, readListedRule, withoutNames } from '../understand/gist';
import { readEverydayTask, type EverydayTask } from '../understand/tasks';
import { isOldCount, oldCountAdvice } from '../../utils/countAge';
import { parseCandidates, isTie, type Grammar, type ParsedIntent } from '../parser/parser';
import { POPULATION_LABEL_KEYS } from '../lexicon/lexicon';
import { fold, levenshtein } from '../parser/text';
import { resolvePeriod } from '../parser/recognizers';
import { nearestIntents } from './suggest';
import { knownDv, mergeContext, rememberDv, screeningTarget } from './context';
import type { Chip, Context, DialogueState, Effect, Event, Message, Note, Phase, Place, RecapCard, ShelterOption, SlotName, Slots, Text } from './types';

export interface Deps { grammar: Grammar; /** the clock, for end times; tests set it */ now?: () => Date }

const t = (key: string, values?: Record<string, string | number>): Text => ({ key, values });

export function initialState(ctx: Context): DialogueState {
  return { phase: { kind: 'idle' }, messages: [], missStreak: 0, nextId: 1, ctx };
}

// ---------------------------------------------------------------------------
// Chips

function intentChips(ctx: Context): Chip[] {
  return intentsForUser(ctx.roles, ctx.dvAccess).filter((intent) => INTENTS[intent].menu !== false).map((intent) => ({ kind: 'intent', intent, text: t(`chat.intent.${intent}`) }));
}
const cancelChip: Chip = { kind: 'cancel', text: t('chat.chip.cancel') };
const confirmChip: Chip = { kind: 'confirm', text: t('chat.chip.confirm') };
/** Offered on the card of a new hold: the next message is the note (chat-task-coverage 4.2). */
const noteChip = (slots: Slots, intent: IntentName): Chip => ({ kind: 'note', text: t(intent === 'request_referral' ? (slots.note ? 'chat.chip.changeNeeds' : 'chat.chip.addNeeds') : slots.note ? 'chat.chip.changeNote' : 'chat.chip.addNote') });
/** As the server accepts it (CreateReservationRequest). */
const NOTE_MAX = 500;
const openFormChip = (url: string): Chip => ({ kind: 'openForm', url, text: t('chat.chip.openForm') });

/**
 * Groups worth offering for a hold at the chosen shelter: those with a bed open in
 * the last search, else every group it listed. Empty when nothing is known about the
 * shelter. DV-flagged shelters are never narrowed, so chat says nothing about them.
 */
function groupsAt(ctx: Context, shelterId?: string): string[] {
  const shelter = ctx.lastResults.find((s) => s.id === shelterId);
  if (!shelter || shelter.dvShelter) return [];
  const listed = Object.entries(shelter.open ?? {}).filter(([p]) => ctx.populations.includes(p));
  const open = listed.filter(([, n]) => n > 0);
  return (open.length > 0 ? open : listed).map(([p]) => p);
}

/** About a shelter the user runs, picked from their own list. */
const ownShelters = (intent: IntentName) => intent === 'update_counts' || intent === 'my_counts' || intent === 'shelter_holds';
/** Holds come from search results only; a coordinator's own list may contain DV shelters and has no open-bed data. */
const shelterList = (intent: IntentName, ctx: Context) => (ownShelters(intent) ? ctx.myShelters : ctx.lastResults);

function slotChips(intent: IntentName, slot: SlotName, ctx: Context, slots: Slots): Chip[] {
  switch (slot) {
    case 'population': {
      const known = slots.groups ?? groupsAt(ctx, slots.shelterId);
      return (known.length > 0 ? known : ctx.populations).map((p) => ({ kind: 'slot', slot, value: p, text: t(`chat.population.${p}`), secondary: POPULATION_LABEL_KEYS[p] }));
    }
    case 'county':
      return ctx.counties.map((c) => ({ kind: 'slot', slot, value: c, text: { key: 'chat.literal', values: { text: c } } }));
    case 'shelter': {
      const list = shelterList(intent, ctx);
      // a search offers shelters to hold at, never shelters to update: no "Search first" for a count change
      if (list.length === 0) return ownShelters(intent) ? [] : [{ kind: 'searchFirst', text: t('chat.chip.searchFirst') }];
      return list.slice(0, 8).map((s) => ({ kind: 'slot', slot, value: s.id, text: { key: 'chat.literal', values: { text: s.name } } }));
    }
    case 'reservation':
      return ctx.myHolds.map((h) => ({ kind: 'slot', slot, value: h.id, text: t('chat.chip.hold', { shelter: h.shelterName, population: '' }), secondary: POPULATION_LABEL_KEYS[h.populationType] }));
    case 'period':
      return (['tonight', 'yesterday', 'last7', 'last30', 'thisMonth', 'lastMonth'] as const).map((k) => ({ kind: 'slot', slot, value: k, text: t(`chat.period.${k}`) }));
    case 'household':
      return [1, 2, 3, 4, 5, 6].map((n): Chip => ({ kind: 'slot', slot, value: String(n), text: { key: 'chat.literal', values: { text: String(n) } } }));
    case 'urgency':
      return URGENCIES.map((u): Chip => ({ kind: 'slot', slot, value: u, text: t(`chat.urgency.${u}`) }));
    case 'counts':
      return []; // free text only: "3 families arrived"; the question explains the form
    case 'reason':
      // "Other" asks for the reason in the admin's own words
      if (slots.reasonTyped) return [];
      return [...REASON_KEYS.map((k): Chip => ({ kind: 'slot', slot, value: k, text: { key: 'chat.literal', values: { text: REASON_TEXT[ctx.locale][k] } } })), { kind: 'slot', slot, value: 'other', text: t('chat.surge.reason.other') }];
    case 'until':
      return (['none', '12h', '24h', 'tomorrow8'] as const).map((v): Chip => ({ kind: 'slot', slot, value: v, text: t(`chat.surge.until.${v}`) }));
    default: {
      void (slots satisfies Slots);
      return [];
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers

/**
 * Link to the matching form with the recognised slots. Never takes the typed text: the page
 * address goes to the server as the Referer of every request the page makes.
 */
function openFormUrl(intent: IntentName, slots: Slots): string {
  const q = new URLSearchParams();
  if (slots.population) q.set('pop', slots.population);
  if (slots.county) q.set('county', slots.county);
  if (slots.features) for (const f of slots.features) q.set(f, 'true');
  if (slots.shelterTypes) q.set('types', slots.shelterTypes.join(','));
  const qs = q.toString() ? `?${q.toString()}` : '';
  switch (intent) {
    case 'not_updated': case 'how_full': return '/admin#shelters';
    case 'waiting_referrals': return '/coordinator';
    case 'my_counts': case 'update_counts': case 'shelter_holds': return `/coordinator${slots.shelterId ? `?shelter=${slots.shelterId}` : ''}`;
    case 'my_holds': case 'release_hold': case 'confirm_hold': return '/outreach/my-holds';
    case 'unmet_demand': return '/admin#analytics';
    case 'bed_maintenance': return '/bed-maintenance';
    case 'surge_start': case 'surge_end': return '/admin#surge';
    default: return `/outreach${qs}`;
  }
}

/** Resolve free text against a list of named options: exact fold, then unique 1-edit, then unique prefix/contains. */
function resolveName<T extends { id: string; name: string }>(text: string, options: readonly T[]): T | 'ambiguous' | null {
  const v = fold(text);
  if (!v) return null;
  const exact = options.filter((o) => fold(o.name) === v);
  if (exact.length === 1) return exact[0];
  const contains = options.filter((o) => fold(o.name).includes(v) || v.includes(fold(o.name)));
  if (contains.length === 1) return contains[0];
  if (contains.length > 1) return 'ambiguous';
  const near = options.filter((o) => levenshtein(fold(o.name), v) <= 1 && v.length >= 5);
  if (near.length === 1) return near[0];
  if (near.length > 1) return 'ambiguous';
  return null;
}

function missingSlot(intent: IntentName, slots: Slots, ctx: Context): SlotName | null {
  for (const req of INTENTS[intent].required as readonly SlotName[]) {
    if (req === 'shelter' && !slots.shelterId) return 'shelter';
    if (req === 'population' && !slots.population) return 'population';
    if (req === 'reservation' && !slots.reservationId) return 'reservation';
    // a report without a group becomes counts once the shelter's counts are loaded (D14)
    if (req === 'counts' && !(slots.counts && slots.counts.length) && !slots.report && !slots.same && slots.accepting === undefined) return 'counts';
    if (req === 'household' && !slots.household) return 'household';
    if (req === 'urgency' && !slots.urgency) return 'urgency';
    if (req === 'callback' && !slots.callback) return 'callback';
    if (req === 'reason' && !slots.reason) return 'reason';
    if (req === 'until' && !slots.until && !slots.untilNone) return 'until';
  }
  void ctx;
  return null;
}

/** As the referral form offers them. */
const URGENCIES = ['STANDARD', 'URGENT', 'EMERGENCY'] as const;
/** As the server accepts it (CreateReferralRequest). */
const CALLBACK_MAX = 50;
const referralOpen = (p: Phase): boolean => (p.kind === 'fillingSlot' || p.kind === 'disambiguatingSlot' || p.kind === 'confirming' || p.kind === 'executing') && p.intent === 'request_referral';

/** One of the three urgency words, alone. Anything longer is read like any other message. */
function urgencyWord(raw: string): string | null {
  const v = fold(raw);
  return /^(?:standard|estandar|normal)$/.test(v) ? 'STANDARD' : /^(?:urgent|urgente)$/.test(v) ? 'URGENT' : /^(?:emergency|emergencia)$/.test(v) ? 'EMERGENCY' : null;
}

/** A person's own words on a card. The marks also keep them from ever being read as a message key. */
const quoted = (text: string): string => `“${text}”`;

/** A moment in the reader's own zone, for a card: "Wed, Dec 23, 8:00 AM". */
function when(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(locale === 'es' ? 'es' : 'en', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
}

function recap(intent: IntentName, slots: Slots, ctx: Context): RecapCard {
  const lines: Text[] = [];
  const shelter = slots.shelterName ?? ctx.lastResults.find((s) => s.id === slots.shelterId)?.name ?? '';
  if (intent === 'place_hold') {
    lines.push(t('chat.recap.hold', { shelter }));
    // the UI translates values that are themselves message keys (see useChatText)
    if (slots.population) lines.push(t('chat.recap.for', { population: `chat.population.${slots.population}` }));
    // an old count: its age and the advice, on the card that Confirm sits on. The hold is not blocked (D5).
    const listed = ctx.lastResults.find((s) => s.id === slots.shelterId)?.ageSeconds;
    const age = slots.countAge !== undefined ? slots.countAge : listed;
    if (slots.note) lines.push(t('chat.recap.note', { note: quoted(slots.note) }));
    if (age !== undefined && isOldCount(age)) { const advice = oldCountAdvice(age); lines.push(t(advice.id, advice.values)); }
  } else if (intent === 'release_hold') {
    const h = ctx.myHolds.find((x) => x.id === slots.reservationId);
    lines.push(t('chat.recap.release', { shelter: h?.shelterName ?? shelter }));
  } else if (intent === 'request_referral') {
    lines.push(t('chat.recap.referral', { shelter }));
    if (slots.population) lines.push(t('chat.recap.for', { population: `chat.population.${slots.population}` }));
    lines.push(t('chat.recap.household', { n: slots.household ?? 0 }));
    lines.push(t('chat.recap.urgency', { urgency: `chat.urgency.${slots.urgency}` }));
    lines.push(t('chat.recap.callback', { number: quoted(slots.callback ?? '') }));
    if (slots.note) lines.push(t('chat.recap.needs', { note: quoted(slots.note) }));
    lines.push(t('chat.recap.referralPrivacy'));
  } else if (intent === 'confirm_hold') {
    const h = ctx.myHolds.find((x) => x.id === slots.reservationId);
    const group = h?.populationType ?? slots.population;
    lines.push(t('chat.recap.confirmHold', { shelter: h?.shelterName ?? shelter }));
    if (group) lines.push(t('chat.recap.for', { population: `chat.population.${group}` }));
    lines.push(t('chat.recap.confirmHoldEffect'));
  } else if (intent === 'update_counts' && slots.accepting !== undefined) {
    // every group at the shelter, and what others will see (D7a)
    lines.push(t(slots.accepting ? 'chat.recap.acceptingOn' : 'chat.recap.acceptingOff', { shelter }));
    lines.push(t(slots.accepting ? 'chat.recap.acceptingOnEffect' : 'chat.recap.acceptingOffEffect'));
    if (!slots.accepting) lines.push(t('chat.recap.acceptingOffHolds'));
  } else if (intent === 'update_counts' && slots.counts?.length && slots.counts.every((c) => 'same' in c)) {
    lines.push(t('chat.recap.same', { shelter }));
    for (const [unit, r] of Object.entries(resultOf(slots.counts, ctx.snapshots) ?? {})) lines.push(t('chat.recap.sameCounts', { population: unit, occupied: r.occupied, held: r.held, open: r.open }));
  } else if (intent === 'update_counts') {
    lines.push(t('chat.recap.updateAt', { shelter }));
    // same arithmetic as the action (dialogue/counts.ts): changes add up, and stay between 0 and the shelter's beds
    const counts = slots.counts ?? [];
    counts.forEach((c, i) => {
      const after = resultOf(counts.slice(0, i + 1), ctx.snapshots)?.[c.unit];
      const occupied = after?.occupied ?? 0;
      if (isCapacity(c)) {
        // total and temporary beds: what it was and what it becomes
        const was = resultOf(counts.slice(0, i), ctx.snapshots)?.[c.unit];
        const snap = ctx.snapshots[c.unit];
        if ('overflow' in c) lines.push(t('chat.recap.overflow', { population: c.unit, from: was?.overflow ?? snap?.overflowBeds ?? 0, to: after?.overflow ?? 0 }));
        else lines.push(t('chat.recap.total', { population: c.unit, from: was?.total ?? snap?.bedsTotal ?? 0, to: after?.total ?? 0 }));
      } else if ('delta' in c) lines.push(t(c.delta >= 0 ? 'chat.recap.arrived' : 'chat.recap.left', { n: Math.abs(c.delta), population: c.unit, occupied }));
      else if ('open' in c) lines.push(t(c.open === 0 ? 'chat.recap.full' : 'chat.recap.openBeds', { n: c.open, population: c.unit, occupied }));
      else if ('occupied' in c) lines.push(t('chat.recap.occupied', { n: occupied, population: c.unit }));
    });
    // where each group ends: occupied, held and open, so an open-bed report can be checked on the card (D14)
    for (const [unit, r] of Object.entries(resultOf(counts, ctx.snapshots) ?? {})) {
      const capacity = counts.some((c) => c.unit === unit && isCapacity(c));
      lines.push(capacity
        ? t('chat.recap.capacityNow', { population: unit, total: r.total, occupied: r.occupied, held: r.held, open: r.open, overflow: r.overflow })
        : t('chat.recap.countsNow', { population: unit, occupied: r.occupied, held: r.held, open: r.open }));
    }
  } else if (intent === 'surge_start') {
    lines.push(t('chat.recap.surgeStart'));
    lines.push(t('chat.recap.surgeReason', { reason: quoted(slots.reason ?? '') }));
    lines.push(slots.until ? t('chat.recap.surgeUntil', { until: when(slots.until, ctx.locale) }) : t('chat.recap.surgeNoEnd'));
    lines.push(t('chat.recap.surgeStartEffect'));
  } else if (intent === 'surge_end') {
    lines.push(t('chat.recap.surgeEnd'));
    if (slots.reason) lines.push(t('chat.recap.surgeReason', { reason: quoted(slots.reason) }));
    lines.push(t('chat.recap.surgeEndEffect'));
  }
  return { intent, lines };
}

// ---------------------------------------------------------------------------
// Reducer

type Step = { state: DialogueState; effects: Effect[] };

function push(state: DialogueState, msg: Omit<Message, 'id'>): DialogueState {
  return { ...state, messages: [...state.messages, { id: state.nextId, ...msg }], nextId: state.nextId + 1 };
}
function setPhase(state: DialogueState, phase: Phase): DialogueState { return { ...state, phase }; }

function idleReply(state: DialogueState, text: Text, extra: Partial<Message> = {}): DialogueState {
  return push(setPhase(state, { kind: 'idle' }), { from: 'bot', text, chips: intentChips(state.ctx), openInForm: '/outreach', ...extra });
}

function helpItems(ctx: Context) {
  return intentsForUser(ctx.roles, ctx.dvAccess).map((intent) => ({ intent, example: t(`chat.example.${intent}`) }));
}

function askConfirm(state: DialogueState, intent: IntentName, slots: Slots, text: Text = t('chat.confirm.question')): DialogueState {
  return push(setPhase(state, { kind: 'confirming', intent, slots }), { from: 'bot', text, card: recap(intent, slots, state.ctx), chips: [confirmChip, cancelChip, ...(intent === 'place_hold' || intent === 'request_referral' ? [noteChip(slots, intent)] : [])], openInForm: openFormUrl(intent, slots) });
}

/** After a search that found nothing: the same search with one filter dropped. */
function widerSearches(slots: Slots): Chip[] {
  const drops = [['county', 'allCounties'], ['population', 'allGroups'], ['shelterTypes', 'allTypes'], ['features', 'noNeeds']] as const;
  return drops.filter(([f]) => Boolean(slots[f]?.length))
    .map(([drop, label]): Chip => ({ kind: 'search', drop, slots: { ...slots, [drop]: undefined }, text: t(`chat.chip.${label}`) }));
}

/** A message that is only a greeting or thanks, in either language. */
const HELLO = /^(hi|hello|hey|hi there|hello there|hey there|good (morning|afternoon|evening)|hola|buenas|buenos dias|buenas (tardes|noches))$/;
const THANKS = /^(thanks|thank you|thx|ty|(thanks|thank you) (so|very) much|gracias|(muchas|mil) gracias)$/;

/** Reply briefly and keep whatever was open: the question with its chips, or the recap with Confirm. */
/** Chips of the safety and location replies. Fixed: they do not depend on role, access or what was named. */
const fixedChips = (): Chip[] => [{ kind: 'intent', intent: 'search_beds', text: t('chat.intent.search_beds') }, { kind: 'openForm', url: '/outreach', text: t('chat.chip.openSearch') }];
/** Safety and location replies count as help: no counter shows how often they occur (D8). */
const helpMetric: Effect = { type: 'metric', intent: 'help', outcome: 'matched' };

/**
 * A danger signal (D3). One reply for everyone; nothing is searched, and anything waiting for
 * Confirm is dropped, so no action follows a disclosure unless the user starts one.
 */
function safetyReply(state: DialogueState): Step {
  const s = push(setPhase({ ...state, missStreak: 0 }, { kind: 'idle' }), { from: 'bot', text: t('chat.safety.reply'), chips: fixedChips(), openInForm: '/outreach', reply: 'safety' });
  return { state: s, effects: [helpMetric] };
}

/**
 * A location question (D2). The same message and chips whatever was named: the text is never
 * compared with results, shelter data or the user's access. An open question or Confirm card stays.
 */
function locationReply(state: DialogueState): Step {
  return fixedReply(state, t('chat.location.reply'), 'location', fixedChips());
}

/**
 * A fixed reply that changes nothing. While a question or a Confirm card is open it stays open:
 * its card and chips are shown again under the reply, so the user can still answer or confirm.
 */
function fixedReply(state: DialogueState, text: Text, reply: Message['reply'], chips: Chip[], extra: Partial<Message> = {}): Step {
  const open = state.phase.kind !== 'idle' && state.phase.kind !== 'result';
  const prev = open ? [...state.messages].reverse().find((m) => m.from === 'bot' && m.chips?.length) : undefined;
  const s = push({ ...state, missStreak: 0 }, { from: 'bot', text, chips: prev?.chips ?? chips, card: prev?.card, openInForm: prev?.openInForm ?? '/outreach', reply, ...extra });
  return { state: s, effects: [helpMetric] };
}

// ---------------------------------------------------------------------------
// Rules of a listed shelter, and whether a surge is on (shelter-facts-in-answers D6 to D8)

const CUT = 200;
/** Text written by a shelter or a community: one line, cut, and in quotes so it is never read as a message key. */
const written = (text: string): string => { const one = text.replace(/\s+/g, ' ').trim(); return quoted(one.length > CUT ? `${one.slice(0, CUT)}…` : one); };

/** What is stored, and nothing more: a "no" or an empty field is "not listed", never "not required" (D4). */
function ruleText(rule: Rule, shelter: ShelterOption, locale: string): Text {
  const r = shelter.rules ?? {};
  const name = { shelter: shelter.name };
  switch (rule) {
    case 'serviceAnimal': return t('chat.rules.serviceAnimal', name);
    case 'pets': return t(r.petsAllowed === true ? 'chat.rules.pets.yes' : 'chat.rules.pets.no', name);
    case 'wheelchair': return t(r.wheelchairAccessible === true ? 'chat.rules.wheelchair.yes' : 'chat.rules.wheelchair.no', name);
    case 'id': return t(r.idRequired === true ? 'chat.rules.id.yes' : 'chat.rules.id.no', name);
    case 'sobriety': return t(r.sobrietyRequired === true ? 'chat.rules.sobriety.yes' : 'chat.rules.sobriety.no', name);
    case 'referral': return t(r.referralRequired === true ? 'chat.rules.referral.yes' : 'chat.rules.referral.no', name);
    case 'curfew': return r.curfewTime ? t('chat.rules.curfew.set', { ...name, time: clockTime(r.curfewTime, locale) }) : t('chat.rules.curfew.none', name);
    case 'maxStay': return typeof r.maxStayDays === 'number' && r.maxStayDays > 0 ? t('chat.rules.maxStay.set', { ...name, days: r.maxStayDays }) : t('chat.rules.maxStay.none', name);
    case 'intake': return r.intakeHours?.trim() ? t('chat.rules.intake.set', { ...name, text: written(r.intakeHours) }) : t('chat.rules.intake.none', name);
    case 'papers': {
      const papers = (r.documentationRequired ?? []).map((d) => String(d).trim()).filter(Boolean);
      if (papers.length > 0) return t('chat.rules.papers.set', { ...name, text: written(papers.join(', ')) });
      return t(r.idRequired === true ? 'chat.rules.papers.idOnly' : 'chat.rules.papers.none', name);
    }
    case 'phone': return t(shelter.phone ? 'chat.rules.phone.set' : 'chat.rules.phone.none', name);
    default: { const never: never = rule; return never; }
  }
}

/**
 * The answer for one listed shelter. For a shelter that is not known to be outside the DV programme,
 * the reply is one sentence, the same for every rule, with the screening button (D6).
 */
function ruleAnswer(state: DialogueState, rule: Rule, shelter: ShelterOption): Step {
  const base = { ...state, askedRule: undefined };
  // the newest list and everything chat has seen before must both say it is not a DV shelter
  const dv = shelter.dvShelter === true ? true : knownDv(state.ctx, shelter.id);
  if (shelter.dvShelter !== false || dv !== false) {
    return fixedReply(base, t('chat.rules.dv'), 'rules', intentChips(state.ctx), dv === true ? { results: { referralShelterId: shelter.id } } : {}); // no request form for a shelter of unknown kind
  }
  // the number is a call link under the reply (chat-task-coverage D4)
  if (rule === 'phone') return fixedReply(base, ruleText(rule, shelter, state.ctx.locale), 'rules', intentChips(state.ctx), shelter.phone ? { results: { phone: shelter.phone } } : {});
  return fixedReply(base, ruleText(rule, shelter, state.ctx.locale), 'rules', intentChips(state.ctx), { after: [{ kind: 'text', text: t('chat.rules.check') }] });
}

/** One reply for any name that is not on the newest list: the same whether such a shelter exists or not. */
function ruleNotListed(state: DialogueState): Step {
  return fixedReply({ ...state, askedRule: undefined }, t('chat.rules.notListed'), 'rules', fixedChips());
}

/**
 * A rules question (D7). The shelter is a position on the newest list, a name on it, the shelter of the
 * hold that is open, or the only result. It is answered from the results already loaded: no request.
 */
function rulesQuestion(state: DialogueState, q: RulesQuestion, raw = ''): Step {
  const ctx = state.ctx;
  const list = ctx.lastResults;
  const noList = (): Step => fixedReply({ ...state, askedRule: undefined }, t('chat.rules.noList'), 'rules', [{ kind: 'searchFirst', text: t('chat.chip.searchFirst') }, ...intentChips(ctx)]);
  const which = (options: ShelterOption[]): Step => {
    const chips: Chip[] = [...options.slice(0, 8).map((s): Chip => ({ kind: 'rule', rule: q.rule, shelterId: s.id, text: { key: 'chat.literal', values: { text: s.name } } })), cancelChip];
    const s = push({ ...state, missStreak: 0 }, { from: 'bot', text: t('chat.rules.which'), chips, openInForm: '/outreach', reply: 'rules' });
    return { state: { ...s, askedRule: q.rule }, effects: [helpMetric] };
  };
  const ordinalName = namedWithOrdinal(raw, list);
  if (ordinalName.length === 1) return ruleAnswer(state, q.rule, ordinalName[0]);
  if (q.position) {
    if (list.length === 0) return noList();
    if (q.position > list.length) return fixedReply({ ...state, askedRule: undefined }, t('chat.follow.pastEnd.search', { n: list.length }), 'rules', intentChips(ctx));
    return ruleAnswer(state, q.rule, list[q.position - 1]);
  }
  if (q.name) {
    const hits = list.filter((o) => sameShelter(o.name, q.name!));
    if (hits.length === 1) return ruleAnswer(state, q.rule, hits[0]);
    return hits.length > 1 ? which(hits) : ruleNotListed(state);
  }
  const ph = state.phase;
  if (list.length === 0) return noList();
  // a hold that is open is what "is there a curfew" is about; never answer about another shelter above its card
  if ('slots' in ph && ph.intent === 'place_hold' && ph.slots.shelterId) {
    const held = list.find((o) => o.id === ph.slots.shelterId);
    return held ? ruleAnswer(state, q.rule, held) : ruleNotListed(state);
  }
  return list.length === 1 ? ruleAnswer(state, q.rule, list[0]) : which(list);
}

/** "Is tonight a White Flag night?" (D8): read now, and never answered "no" when it could not be read. */
function surgeQuestion(state: DialogueState): Step {
  if (!state.ctx.online) return fixedReply(state, t('chat.whiteFlag.unknown'), 'whiteFlag', intentChips(state.ctx));
  return { state: { ...state, missStreak: 0 }, effects: [helpMetric, { type: 'checkSurge' }] };
}

/**
 * Questions about holds (D15). Fixed texts count as help; an opened page as open_form. Chat never asks the
 * server for a shelter's holds: the user's own list, or the page that already shows them.
 */
function holdQuestion(state: DialogueState, kind: HoldQuestion): Step {
  const ctx = state.ctx;
  if (kind === 'extend') return fixedReply(state, t('chat.holdInfo.extend'), 'info', intentChips(ctx));
  if (kind === 'length') return fixedReply(state, t('chat.holdInfo.length'), 'info', intentChips(ctx));
  const page = kind !== 'shelter' ? null : ctx.roles.includes('COORDINATOR') ? '/coordinator' : ctx.roles.includes('COC_ADMIN') ? '/bed-maintenance' : null;
  if (page) {
    const s = idleReply({ ...state, missStreak: 0 }, t(page === '/coordinator' ? 'chat.holdInfo.openDashboard' : 'chat.openingBedMaintenance'), { openInForm: page, reply: 'open' });
    return { state: s, effects: [{ type: 'metric', intent: 'open_form', outcome: 'matched' }, { type: 'openForm', url: page }] };
  }
  const step = advance({ ...state, missStreak: 0 }, 'my_holds', {});
  return { state: step.state, effects: [{ type: 'metric', intent: 'my_holds', outcome: 'matched' }, ...step.effects] };
}

/**
 * A report that named no group, for one group (D14). A departure with an open figure is one change when
 * the departure leads to that figure; when it does not, the coordinator is asked which is right.
 */
function fromReport(report: CountReport | CapacityReport, unit: string, snap: { bedsTotal: number; bedsOccupied: number; bedsOnHold: number }):
  { counts: CountChange[] } | { ask: { text: Text; chips: Chip[] } } {
  switch (report.kind) {
    case 'total': return { counts: [{ unit, total: report.n }] };
    case 'totalDelta': return { counts: [{ unit, totalDelta: report.n }] };
    case 'overflow': return { counts: [{ unit, overflow: report.n }] };
    // "we have 60 beds": total, open or occupied? Asked, never guessed (chat-capacity-and-surge D2)
    case 'bare': return { ask: { text: t('chat.counts.bare', { n: report.n }), chips: [
      { kind: 'counts', counts: [{ unit, total: report.n }], text: t('chat.counts.pickTotal', { n: report.n }) },
      { kind: 'counts', counts: [{ unit, open: report.n }], text: t('chat.counts.pickOpen', { n: report.n }) },
      { kind: 'counts', counts: [{ unit, occupied: report.n }], text: t('chat.counts.pickOccupied', { n: report.n }) },
    ] } };
    case 'delta': return { counts: [{ unit, delta: report.n }] };
    case 'occupied': return { counts: [{ unit, occupied: report.n }] };
    case 'open': return { counts: [{ unit, open: report.n }] };
    case 'leftAndOpen': {
      const left: CountChange = { unit, delta: -report.left };
      const leaves = Math.max(0, snap.bedsTotal - snap.bedsOnHold - Math.max(0, snap.bedsOccupied - report.left));
      if (leaves === report.open) return { counts: [left] };
      return { ask: { text: t('chat.counts.conflict', { n: report.left, leaves, stated: report.open }), chips: [
        { kind: 'counts', counts: [left], text: t('chat.counts.pickLeft', { n: report.left, open: leaves }) },
        { kind: 'counts', counts: [{ unit, open: report.open }], text: t('chat.counts.pickOpen', { n: report.open }) },
      ] } };
    }
  }
}

/** The newest list in this conversation. A card that a follow-up showed again is not a list. */
function newestList(state: DialogueState): { kind: 'search' | 'holds'; rows: unknown[] } | null {
  for (let i = state.messages.length - 1; i >= 0; i -= 1) {
    const m = state.messages[i];
    if (m.from !== 'bot' || m.list) continue;
    const kind = listOf(m);
    if (kind) return { kind, rows: m.results as unknown[] };
  }
  return null;
}

/**
 * A position on the newest list (D13): that entry's card is shown again, with its own button. Nothing is
 * held or released, no request is sent, and an open question or Confirm card stays. The row is the one the
 * server already returned to this user, and the reply adds nothing to it: no name, no place.
 */
function followUp(state: DialogueState, pos: Position): Step {
  const ctx = state.ctx;
  const open = state.phase.kind !== 'idle' && state.phase.kind !== 'result';
  const prev = open ? [...state.messages].reverse().find((m) => m.from === 'bot' && m.chips?.length) : undefined;
  const keep = { chips: prev?.chips ?? intentChips(ctx), card: prev?.card, openInForm: prev?.openInForm ?? '/outreach', reply: 'follow' as const };
  const list = newestList(state);
  const next = { ...state, missStreak: 0 };
  if (!list || list.rows.length === 0) {
    const chips: Chip[] = prev?.chips ?? [{ kind: 'searchFirst', text: t('chat.chip.searchFirst') }, ...intentChips(ctx)];
    return { state: push(next, { from: 'bot', text: t('chat.follow.noList'), ...keep, chips }), effects: [helpMetric] };
  }
  if (pos.n > list.rows.length) {
    return { state: push(next, { from: 'bot', text: t(`chat.follow.pastEnd.${list.kind}`, { n: list.rows.length }), ...keep }), effects: [helpMetric] };
  }
  const s = push(next, { from: 'bot', text: t(`chat.follow.${list.kind}`, { n: pos.n }), results: [list.rows[pos.n - 1]], list: list.kind, first: pos.n, ...keep });
  return { state: s, effects: [helpMetric] };
}

/**
 * At a hold's Confirm card: another position, group or shelter name replaces the choice (D13). The new
 * choice is handed to handleParsed as a new hold would be, so the list lookup and the DV rules are the
 * same code, and the phase it leaves is the only thing Confirm can send.
 */
function changeChoice(state: DialogueState, phase: Extract<Phase, { kind: 'confirming' }>, raw: string, deps: Deps): Step | null {
  const ctx = state.ctx;
  const named = readChange(raw);
  const text = named ?? raw;
  const hold = (slots: Slots): Step => {
    const step = handleParsed(setPhase(state, { kind: 'idle' }), { intent: 'place_hold', lang: ctx.locale, slots: { ...slots, ...(phase.slots.note ? { note: phase.slots.note } : {}) }, bound: 1, textSlots: 0, mode: 'strict', template: '' });
    const messages = step.state.messages.map((m, i, all) => (i === all.length - 1 && m.from === 'bot' ? { ...m, reply: 'change' as const } : m));
    return { state: { ...step.state, messages }, effects: step.effects };
  };
  const pos = readPosition(text);
  if (pos && !pos.ask) {
    const target = ctx.lastResults[pos.n - 1];
    if (!target) return followUp(state, pos);
    // the group carries over only when the new shelter lists it; otherwise it is the only one there, or asked
    const keeps = phase.slots.population && groupsAt(ctx, target.id).includes(phase.slots.population);
    return hold({ ordinal: pos.n, ...(keeps ? { population: phase.slots.population } : {}) });
  }
  if (pos) return null;
  if (named) {
    const v = fold(named);
    for (const [canonical, forms] of deps.grammar.lexicons.population.entries) {
      // the shelter stays the one on the card, by id: its name may match another shelter in a newer list
      if (!forms.includes(v)) continue;
      // a group the shelter does not list would be refused by the server: say so and leave the card as it is
      const listed = Object.keys(ctx.lastResults.find((o) => o.id === phase.slots.shelterId)?.open ?? {});
      if (listed.length > 0 && !listed.includes(canonical)) {
        const text = t('chat.change.groupNotHere', { shelter: phase.slots.shelterName ?? '', population: canonical });
        return { state: push(state, { from: 'bot', text, reply: 'change' }), effects: [] };
      }
      return hold({ shelterId: phase.slots.shelterId, shelterName: phase.slots.shelterName, population: canonical });
    }
  }
  // A shelter name replaces the choice only when the sentence is the name, or change wording is followed
  // by the name or a part of it. A question that mentions a shelter ("is Pine Lodge full") changes nothing.
  const want = fold(text).replace(/^(?:the|el|la) /, '');
  const whole = ctx.lastResults.filter((o) => fold(o.name) === want);
  const part = named && want.length >= 4 ? ctx.lastResults.filter((o) => fold(o.name).includes(want)) : [];
  const byName = whole.length === 1 ? whole[0] : whole.length === 0 && part.length === 1 ? part[0] : null;
  if (byName) {
    const keeps = phase.slots.population && groupsAt(ctx, byName.id).includes(phase.slots.population);
    return hold({ shelter: byName.name, ...(keeps ? { population: phase.slots.population } : {}) });
  }
  return null;
}

/** What chat cannot judge (D16). Nothing about the person is sent: the counter is the same as for help. */
function topicReply(state: DialogueState, hit: NonNullable<ReturnType<typeof findTopic>>, search: Slots | null): Step {
  const ctx = state.ctx;
  if (hit.kind === 'urgent') return fixedReply(state, t('chat.urgent.reply'), 'urgent', intentChips(ctx));
  if (hit.kind === 'stop') {
    const anyway: Chip = { kind: 'searchAnyway', slots: search ?? {}, text: t('chat.chip.searchAnyway') };
    return fixedReply(state, t(`chat.topic.stop.${hit.topic}`), 'topicStop', [anyway, ...intentChips(ctx)]);
  }
  return fixedReply(state, t(`chat.topic.${hit.topic}`), 'topic', intentChips(ctx));
}

/** Search slots for a question; what a matching template understood (shelter types, a DV group) is kept. */
function searchSlots(q: QuestionSearch, template?: Slots): Slots {
  const features = [...new Set([...(template?.features ?? []), ...q.features])];
  const types = template?.shelterTypes ?? q.types;
  return {
    asked: true,
    ...(types.length ? { shelterTypes: types } : {}),
    population: q.population ?? template?.population,
    ...(q.population && q.also.length ? { alsoPopulations: q.also } : {}),
    // a county that came after "near" is where to start, not a filter
    county: q.county ?? (q.near ? undefined : template?.county),
    ...(features.length ? { features } : {}),
    ...(q.unused.length ? { unused: q.unused } : {}),
    ...(q.near ? { near: q.near } : {}),
    ...(q.howMany ? { howMany: true } : {}),
    ...(q.genderNote ? { genderNote: true } : {}),
    ...(q.childAgeNote ? { childAgeNote: true } : {}),
  };
}

/**
 * Lines of a search's reply (D7). Before the count: what was searched, the sentence about a topic
 * chat holds nothing on, the user's words that were not used, and totals for "how many". After it: notes.
 * Totals add up only the rows the server returned to this user; "at least" when it found more than it returned.
 */
function searchNotes(slots: Slots, results: unknown, found: number): Pick<Message, 'before' | 'after'> {
  const rows = Array.isArray(results) ? (results as Array<{ groups?: Array<{ populationType: string; open: number }> }>) : [];
  const before: Note[] = [];
  const populations = slots.population ? [slots.population, ...(slots.alsoPopulations ?? [])] : [];
  const features = slots.features ?? [];
  const types = slots.shelterTypes ?? [];
  // said for every search that has a filter, however it was worded: the user can check what was asked (D11)
  if (populations.length || slots.county || features.length || types.length) before.push({ kind: 'used', populations, ...(slots.county ? { county: slots.county } : {}), features, ...(types.length ? { types } : {}) });
  if (slots.start) before.push({ kind: 'near', label: slots.start.label, ...(slots.start.at ? { at: slots.start.at } : {}) });
  if (slots.nearNote) before.push({ kind: 'text', text: t(`chat.near.${slots.nearNote}`) });
  if (slots.topicNote) before.push({ kind: 'text', text: t(`chat.topic.${slots.topicNote}`) });
  if (slots.unused?.length) before.push({ kind: 'unused', words: slots.unused, ...(rows.length === 0 ? { empty: true } : {}) });
  if (slots.howMany) {
    const sums = new Map<string, number>();
    for (const r of rows) for (const g of r.groups ?? []) sums.set(g.populationType, (sums.get(g.populationType) ?? 0) + g.open);
    for (const [population, n] of sums) if (n > 0) before.push({ kind: 'total', population, n, atLeast: found > rows.length });
  }
  // the filter reads what each shelter reported about itself (D5, operator 2026-12-23)
  if (features.includes('acceptsFelonies')) before.push({ kind: 'text', text: t(rows.length ? 'chat.reply.record' : 'chat.reply.recordEmpty') });
  const after: Note[] = [];
  if (rows.length && slots.genderNote) after.push({ kind: 'text', text: t('chat.reply.genderNote') });
  if (rows.length && slots.childAgeNote) after.push({ kind: 'text', text: t('chat.reply.childAgeNote') });
  return { ...(before.length ? { before } : {}), ...(after.length ? { after } : {}) };
}

/** A question search. `partial`: it ran and some words were not used (D8); the words themselves are never sent. */
function questionSearch(state: DialogueState, q: QuestionSearch, template?: Slots, topicNote?: string): Step {
  const slots: Slots = { ...searchSlots(q, template), ...(topicNote ? { topicNote } : {}) };
  const step = advance({ ...state, missStreak: 0 }, 'search_beds', slots);
  return { state: step.state, effects: [{ type: 'metric', intent: 'search_beds', outcome: q.unused.length ? 'partial' : 'matched' }, ...step.effects] };
}

/** Chip wording for the questions chat asks back (D5); other groups use their usual label. */
const ASK_LABEL: Record<string, Record<string, string>> = {
  youth: { YOUTH_UNDER_18: 'chat.question.opt.under18', YOUTH_18_24: 'chat.question.opt.youth' },
  parent: { FAMILY_WITH_CHILDREN: 'chat.question.opt.withParent', YOUTH_UNDER_18: 'chat.question.opt.onOwn' },
  childAge: { FAMILY_WITH_CHILDREN: 'chat.question.opt.under18', SINGLE_ADULT: 'chat.question.opt.adult' },
  adultChild: { SINGLE_ADULT: 'chat.question.opt.together', YOUTH_18_24: 'chat.question.opt.youngAlone' },
};

/** The same search with no starting point, and why when it could not be found. */
function withoutStart(slots: Slots, nearNote?: Slots['nearNote']): Slots {
  const rest: Slots = { ...slots };
  delete rest.near; delete rest.start; delete rest.nearNote;
  return nearNote ? { ...rest, nearNote } : rest;
}

/**
 * A search that names a starting point (location-and-map L4, L6). A place is looked up in the server's table.
 * The device is asked only after the user presses the button offered here: never by a typed sentence alone.
 */
function findStart(state: DialogueState, slots: Slots): Step {
  const near = slots.near!;
  if ('place' in near) {
    const s = push(setPhase(state, { kind: 'locating', intent: 'search_beds', slots, key: near.place }), { from: 'bot', text: t('search.near.looking'), role: 'status' });
    return { state: s, effects: [{ type: 'findPlace', key: near.place, q: near.place }] };
  }
  const chips: Chip[] = [{ kind: 'useLocation', slots, text: t('search.near.useDevice') }, { kind: 'searchAnyway', slots: withoutStart(slots), text: t('chat.near.skip') }, cancelChip];
  return { state: idleReply(state, t('chat.near.askDevice'), { chips, openInForm: openFormUrl('search_beds', slots) }), effects: [] };
}

/** The one place whose whole name was typed: the city of Durham before Durham County, and a county when no city has the name. */
function namedExactly(places: readonly Place[], typed: string): Place | undefined {
  const bare = (p: Place) => fold(p.name).replace(/ [a-z]{2}$/, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const cities = places.filter((p) => p.kind === 'PLACE' && bare(p) === typed);
  if (cities.length) return cities.length === 1 ? cities[0] : undefined;
  const counties = places.filter((p) => p.kind === 'COUNTY' && (bare(p) === typed || bare(p) === `${typed} county`));
  return counties.length === 1 ? counties[0] : undefined;
}

/** Chat asks instead of guessing. The answer chips fill the group of the same search. */
function questionAsk(state: DialogueState, q: Extract<Question, { kind: 'ask' }>): Step {
  const ctx = state.ctx;
  const slots: Slots = { ...(q.keep.near ? { near: q.keep.near } : {}), ...(q.keep.county ? { county: q.keep.county } : {}), ...(q.keep.features.length ? { features: q.keep.features } : {}), ...(q.keep.types.length ? { shelterTypes: q.keep.types } : {}) };
  const options: Chip[] = q.options
    ? q.options.map((value): Chip => ({ kind: 'slot', slot: 'population', value, text: t(ASK_LABEL[q.about]?.[value] ?? `chat.population.${value}`) }))
    : slotChips('search_beds', 'population', ctx, slots);
  const s = push(setPhase({ ...state, missStreak: 0 }, { kind: 'fillingSlot', intent: 'search_beds', slots, slot: 'population' }), {
    from: 'bot', text: t(`chat.question.${q.about}`), chips: [...options, cancelChip], openInForm: openFormUrl('search_beds', slots), reply: `ask:${q.about}`,
  });
  return { state: s, effects: [{ type: 'metric', intent: 'search_beds', outcome: 'matched' }] };
}

function smallTalk(state: DialogueState, text: Text): Step {
  const open = state.phase.kind !== 'idle' && state.phase.kind !== 'result';
  const prev = open ? [...state.messages].reverse().find((m) => m.from === 'bot') : undefined;
  const s = push({ ...state, missStreak: 0 }, { from: 'bot', text, chips: prev?.chips ?? intentChips(state.ctx), card: prev?.card, openInForm: prev?.openInForm ?? '/outreach' });
  return { state: s, effects: [{ type: 'metric', intent: 'help', outcome: 'matched' }] };
}

/** Continue toward execution: ask the next missing slot, confirm, or execute. */
function advance(state: DialogueState, intent: IntentName, slots: Slots): Step {
  const ctx = state.ctx;
  if (intent === 'bed_maintenance') {
    return { state: idleReply(state, t('chat.openingBedMaintenance')), effects: [{ type: 'openForm', url: openFormUrl(intent, slots) }] };
  }
  // A screening request in chat: only for a user with DV access, for a group with an open bed at a shelter the
  // server marked as a DV shelter on the list now shown. Checked here, where buttons and Retry all pass.
  if (intent === 'request_referral') {
    if (!ctx.dvAccess) return { state: idleReply(state, t('chat.notPermitted'), { role: 'alert' }), effects: [] };
    const target = screeningTarget(ctx, slots.shelterId ?? '');
    if (knownDv(ctx, slots.shelterId) !== true || !target || !slots.population || !target.groups.includes(slots.population)) {
      return { state: idleReply(state, t('chat.referral.searchFirst'), { chips: [{ kind: 'searchFirst', text: t('chat.chip.searchFirst') }, ...intentChips(ctx)] }), effects: [] };
    }
  }
  if (intent === 'search_beds' && slots.near && !slots.start) return findStart(state, slots);
  // defaults live here, where typed text, chips and Retry all pass
  if (intent === 'unmet_demand' && !slots.period) slots = { ...slots, period: resolvePeriod('last7') };
  // DV guardrail: a DV shelter goes to screening before any other question; an unknown one is never held
  if (intent === 'place_hold' && slots.shelterId) {
    const dv = knownDv(ctx, slots.shelterId);
    if (dv === true) return { state: idleReply(state, t('chat.dv.referralRequired', { shelter: slots.shelterName ?? '' }), { results: { referralShelterId: slots.shelterId } }), effects: [] };
    if (dv !== false) return { state: idleReply(state, t('chat.hold.searchFirst')), effects: [] };
  }
  // a surge is started or ended only after reading whether one is active (chat-capacity-and-surge: one at a time)
  if ((intent === 'surge_start' || intent === 'surge_end') && !slots.surgeChecked) {
    if (!ctx.online) return { state: idleReply(state, t('chat.offline.noChanges'), { role: 'alert' }), effects: [] };
    const s = push(setPhase(state, { kind: 'loadingSurge', intent, slots }), { from: 'bot', text: t('chat.working.loadSurge'), role: 'status' });
    return { state: s, effects: [{ type: 'loadSurge' }] };
  }
  // nothing known to release: look the holds up, which also says so when there are none
  if ((intent === 'release_hold' || intent === 'confirm_hold') && !slots.reservationId && ctx.myHolds.length === 0 && ctx.online) return advance(state, 'my_holds', {});
  // auto-fill: a coordinator with exactly one shelter; a user with exactly one hold
  // counts asked for by a name that is not the user's own shelter: ask which, never show another one's in its place
  if (!slots.shelterId && ownShelters(intent) && ctx.myShelters.length === 1 && !(intent === 'my_counts' && slots.shelter)) {
    slots = { ...slots, shelterId: ctx.myShelters[0].id, shelterName: ctx.myShelters[0].name };
  }
  if (!slots.reservationId && (intent === 'release_hold' || intent === 'confirm_hold') && ctx.myHolds.length === 1 && !slots.reservation && slots.ordinal === undefined) {
    slots = { ...slots, reservationId: ctx.myHolds[0].id };
  }
  // one possible group at the chosen shelter: use it; the recap card still names it before Confirm
  if (intent === 'place_hold' && slots.shelterId && !slots.population) {
    const groups = slots.groups ?? groupsAt(ctx, slots.shelterId);
    if (groups.length === 1) slots = { ...slots, population: groups[0] };
  }
  const missing = missingSlot(intent, slots, ctx);
  if (missing) {
    const chips = [...slotChips(intent, missing, ctx, slots), cancelChip];
    const ask = missing === 'reason' && slots.reasonTyped ? 'chat.ask.reasonTyped' : missing === 'until' && slots.untilPast ? 'chat.surge.untilPast' : `chat.ask.${missing}`;
    const s = push(setPhase(state, { kind: 'fillingSlot', intent, slots, slot: missing }), { from: 'bot', text: t(ask), chips, openInForm: openFormUrl(intent, slots) });
    return { state: s, effects: [] };
  }
  if (INTENTS[intent].confirm) {
    if (!ctx.online) {
      return { state: idleReply(state, t('chat.offline.noChanges'), { role: 'alert' }), effects: [] };
    }
    if (intent === 'update_counts') {
      const s = push(setPhase(state, { kind: 'loadingCounts', intent, slots }), { from: 'bot', text: t('chat.working.loadCounts'), role: 'status' });
      return { state: s, effects: [{ type: 'loadCounts', shelterId: slots.shelterId! }] };
    }
    return { state: askConfirm(state, intent, slots), effects: [] };
  }
  const s = push(setPhase(state, { kind: 'executing', intent, slots }), { from: 'bot', text: t(`chat.working.${intent}`), role: 'status' });
  return { state: s, effects: [{ type: 'execute', intent, slots }] };
}

/** Bind free-text shelter/reservation and ordinals against context lists. */
function bindContext(state: DialogueState, parsed: ParsedIntent): { slots: Slots; ambiguousSlot?: { slot: SlotName; options: string[] } } {
  const ctx = state.ctx;
  const slots: Slots = { ...parsed.slots };
  if (parsed.intent === 'place_hold' || ownShelters(parsed.intent)) {
    const list = shelterList(parsed.intent, ctx);
    if (slots.ordinal !== undefined && list[slots.ordinal - 1]) {
      slots.shelterId = list[slots.ordinal - 1].id; slots.shelterName = list[slots.ordinal - 1].name;
    } else if (slots.shelter) {
      const r = resolveName(slots.shelter, list);
      if (r === 'ambiguous') return { slots, ambiguousSlot: { slot: 'shelter', options: list.filter((o) => fold(o.name).includes(fold(slots.shelter!))).map((o) => o.id) } };
      if (r) { slots.shelterId = r.id; slots.shelterName = r.name; }
    }
  }
  if (parsed.intent === 'release_hold') {
    if (slots.ordinal !== undefined && ctx.myHolds[slots.ordinal - 1]) slots.reservationId = ctx.myHolds[slots.ordinal - 1].id;
    else if (slots.reservation) {
      const r = resolveName(slots.reservation, ctx.myHolds.map((h) => ({ id: h.id, name: h.shelterName })));
      if (r === 'ambiguous') return { slots, ambiguousSlot: { slot: 'reservation', options: ctx.myHolds.map((h) => h.id) } };
      if (r) slots.reservationId = r.id;
    }
  }
  return { slots };
}

function handleParsed(state: DialogueState, parsed: ParsedIntent): Step {
  const ctx = state.ctx;
  const allowed = new Set<IntentName>([...intentsForUser(ctx.roles, ctx.dvAccess), 'cancel', 'open_form', 'help']);
  const metric: Effect = { type: 'metric', intent: parsed.intent, outcome: 'matched' };
  if (parsed.intent === 'cancel') return { state: idleReply(state, t('chat.cancelled')), effects: [metric] };
  if (parsed.intent === 'help') {
    const inSlot = state.phase.kind === 'fillingSlot' ? state.phase : null;
    const s = push(state, {
      from: 'bot', text: t(inSlot ? `chat.ask.${inSlot.slot}` : 'chat.help.intro'), help: inSlot ? undefined : helpItems(ctx),
      chips: inSlot ? [...slotChips(inSlot.intent, inSlot.slot, ctx, inSlot.slots), cancelChip] : intentChips(ctx), openInForm: '/outreach',
    });
    return { state: s, effects: [metric] };
  }
  if (parsed.intent === 'open_form') {
    const current = state.phase.kind === 'fillingSlot' || state.phase.kind === 'confirming' ? state.phase : null;
    const url = openFormUrl(current?.intent ?? 'search_beds', current?.slots ?? {});
    return { state: idleReply(state, t('chat.openingForm')), effects: [metric, { type: 'openForm', url }] };
  }
  if (!allowed.has(parsed.intent)) {
    return { state: idleReply(state, t('chat.notPermitted'), { role: 'alert' }), effects: [{ type: 'metric', intent: parsed.intent, outcome: 'miss' }] };
  }
  if (parsed.ambiguous) {
    // only population and county are asked as dialogue slots; an ambiguous ordinal
    // or shelter-type/feature typo is asked through the shelter / county question
    const slot: SlotName = parsed.ambiguous.slot === 'population' ? 'population' : parsed.ambiguous.slot === 'ordinal' ? 'shelter' : 'county';
    const chips: Chip[] = parsed.ambiguous.options.map((o) => ({ kind: 'slot', slot, value: o, text: slot === 'population' ? t(`chat.population.${o}`) : { key: 'chat.literal', values: { text: o } } }));
    const s = push(setPhase(state, { kind: 'disambiguatingSlot', intent: parsed.intent, slots: { ...parsed.slots }, slot, options: parsed.ambiguous.options }), { from: 'bot', text: t('chat.didYouMean'), chips: [...chips, cancelChip], openInForm: openFormUrl(parsed.intent, parsed.slots) });
    return { state: s, effects: [metric] };
  }
  const { slots, ambiguousSlot } = bindContext(state, parsed);
  if (ambiguousSlot) {
    const chips = slotChips(parsed.intent, ambiguousSlot.slot, ctx, slots).filter((c) => c.kind !== 'slot' || ambiguousSlot.options.includes(c.value));
    const s = push(setPhase(state, { kind: 'disambiguatingSlot', intent: parsed.intent, slots, slot: ambiguousSlot.slot, options: ambiguousSlot.options }), { from: 'bot', text: t('chat.didYouMean'), chips: [...chips, cancelChip], openInForm: openFormUrl(parsed.intent, slots) });
    return { state: s, effects: [metric] };
  }
  const step = advance({ ...state, missStreak: 0 }, parsed.intent, slots);
  return { state: step.state, effects: [metric, ...step.effects] };
}

function askNote(state: DialogueState, intent: IntentName, slots: Slots): Step {
  return { state: push(setPhase({ ...state, missStreak: 0 }, { kind: 'fillingSlot', intent, slots, slot: 'note' }), { from: 'bot', text: t(intent === 'request_referral' ? 'chat.ask.needs' : 'chat.ask.note', { max: NOTE_MAX }), chips: [cancelChip] }), effects: [] };
}

/**
 * One read, with the same role check as typed commands. Null when the sentence means something else for this
 * role: "how many beds do we have open" from an outreach worker is a bed search.
 */
function everydayTask(state: DialogueState, task: EverydayTask): Step | null {
  const mine = intentsForUser(state.ctx.roles, state.ctx.dvAccess);
  const run = (intent: IntentName, slots: Slots = {}) => handleParsed(setPhase(state, { kind: 'idle' }), { intent, lang: state.ctx.locale, slots, bound: 1, textSlots: 0, mode: 'strict', template: '' });
  switch (task.kind) {
    case 'referralStatus': return run('my_referrals');
    case 'pastHolds': {
      const page = '/outreach/my-holds';
      const s = idleReply({ ...state, missStreak: 0 }, t('chat.holdInfo.openPast'), { openInForm: page, reply: 'open' });
      return { state: s, effects: [{ type: 'metric', intent: 'open_form', outcome: 'matched' }, { type: 'openForm', url: page }] };
    }
    case 'counts': return mine.includes('my_counts') ? run('my_counts', task.shelter ? { shelter: task.shelter } : {}) : null;
    case 'howFull': return mine.includes('how_full') ? run('how_full') : mine.includes('my_counts') ? run('my_counts') : null;
    // while a card waits for Confirm, "confirm my hold" could mean either hold: nothing is guessed
    case 'holdArrived':
      if (state.phase.kind === 'confirming') return null;
      // at a shelter's desk: the holds there. For anyone else it is their own hold.
      if (mine.includes('shelter_holds') && state.ctx.myShelters.length > 0) return run('shelter_holds');
      return state.ctx.roles.includes('OUTREACH_WORKER') ? run('confirm_hold') : null;
    case 'confirmHold':
      if (state.phase.kind === 'confirming') return null;
      // at a shelter's desk "he arrived" is about its own beds, which this command does not touch
      if (task.arrived && !state.ctx.roles.some((r) => r === 'OUTREACH_WORKER' || r === 'COC_ADMIN')) return null;
      return run('confirm_hold');
    case 'holdNote': {
      if (state.phase.kind === 'confirming' && state.phase.intent === 'place_hold') return askNote(state, 'place_hold', state.phase.slots);
      const page = '/outreach/my-holds';
      return fixedReply(state, t('chat.holdInfo.note'), 'info', [openFormChip(page), ...intentChips(state.ctx)]);
    }
    case 'intake': return state.phase.kind !== 'confirming' && mine.includes('update_counts') ? run('update_counts', { accepting: task.accepting } as Slots) : null;
    case 'requestReferral': {
      // without DV access the sentence is left to what answered it before
      if (!state.ctx.dvAccess || state.phase.kind === 'confirming') return null;
      const chips = intentChips(state.ctx);
      const listed = state.ctx.lastResults.filter((s) => s.dvShelter === true);
      const open = listed.filter((s) => Object.values(s.open ?? {}).some((n) => n > 0));
      if (listed.length === 0) return { state: idleReply({ ...state, missStreak: 0 }, t('chat.referral.searchFirst'), { chips: [{ kind: 'searchFirst', text: t('chat.chip.searchFirst') }, ...chips] }), effects: [helpMetric] };
      if (open.length === 0) return { state: idleReply({ ...state, missStreak: 0 }, t('chat.referral.noBeds'), { chips }), effects: [helpMetric] };
      if (open.length === 1) return { state: idleReply({ ...state, missStreak: 0 }, t('chat.dv.referralRequired', { shelter: open[0].name }), { results: { referralShelterId: open[0].id } }), effects: [helpMetric] };
      return { state: idleReply({ ...state, missStreak: 0 }, t('chat.referral.which'), { chips: [...open.slice(0, 8).map((s): Chip => ({ kind: 'screening', shelterId: s.id, shelterName: s.name, text: { key: 'chat.literal', values: { text: s.name } } })), cancelChip] }), effects: [helpMetric] };
    }
    case 'stillRight': return state.phase.kind !== 'confirming' && mine.includes('update_counts') ? run('update_counts', { same: true } as Slots) : null;
    // said about a search that is over: what is counted, and nothing claimed beyond that (3.2)
    case 'unmet': return fixedReply(state, t('chat.unmet.counted'), 'info', intentChips(state.ctx));
    // the number only: who, where and the answer itself stay on the dashboard (3.4)
    case 'waitingReferrals': return mine.includes('waiting_referrals') ? run('waiting_referrals') : null;
    case 'stuckHolds': return mine.includes('bed_maintenance') ? run('bed_maintenance') : null;
    case 'adminTab': {
      if (!state.ctx.roles.includes('COC_ADMIN')) return null;
      const url = `/admin#${task.tab}`;
      const s = idleReply({ ...state, missStreak: 0 }, t('chat.adminTab.reply'), { chips: [{ kind: 'openForm', url, text: t(`chat.adminTab.${task.tab}`) }, ...intentChips(state.ctx)], openInForm: url, reply: 'open' });
      return { state: s, effects: [{ type: 'metric', intent: 'open_form', outcome: 'matched' }] };
    }
    case 'notUpdated': return mine.includes('not_updated') ? run('not_updated') : null;
    default: { const never: never = task; return never; }
  }
}

/** What the sentence is about by its ideas, carried out by the same code as the strict patterns. */
function gistTask(state: DialogueState, raw: string): Step | null {
  const mine = intentsForUser(state.ctx.roles, state.ctx.dvAccess);
  const listed = state.ctx.lastResults.map((o) => o.name);
  const gist = readGist(withoutNames(raw, listed), {
    outreach: state.ctx.roles.includes('OUTREACH_WORKER'),
    coordinator: mine.includes('update_counts') && state.ctx.myShelters.length > 0,
    admin: state.ctx.roles.includes('COC_ADMIN'),
  });
  if (!gist) return null;
  // "he made it to Harbor House" while the hold is at Oak Commons is not that hold's arrival
  if (gist.kind === 'confirmHold' || gist.kind === 'holdArrived') {
    const said = ` ${plain(raw)} `;
    const named = state.ctx.lastResults.filter((o) => said.includes(` ${plain(o.name)} `));
    const mineAt = [...state.ctx.myHolds.map((h) => h.shelterId), ...state.ctx.myShelters.map((m) => m.id)];
    if (named.length > 0 && !named.some((o) => mineAt.includes(o.id))) return null;
  }
  switch (gist.kind) {
    case 'hold': return holdQuestion(state, gist.question);
    case 'surgeNow': return surgeQuestion(state);
    case 'myHolds': return mine.includes('my_holds') ? handleParsed(setPhase(state, { kind: 'idle' }), { intent: 'my_holds', lang: state.ctx.locale, slots: {}, bound: 1, textSlots: 0, mode: 'strict', template: '' }) : null;
    default: return everydayTask(state, gist);
  }
}

function handleMiss(state: DialogueState, raw: string): Step {
  const ctx = state.ctx;
  const streak = state.missStreak + 1;
  const current = state.phase.kind === 'fillingSlot' ? state.phase : null;
  const url = openFormUrl(current?.intent ?? 'search_beds', current?.slots ?? {});
  if (streak >= 2) {
    // stay open: the results and the conversation above are what the user was working from
    const s = push({ ...state, missStreak: 0 }, { from: 'bot', text: t('chat.miss.again'), chips: [openFormChip(url), ...intentChips(ctx), cancelChip], openInForm: url });
    return { state: s, effects: [{ type: 'metric', intent: 'none', outcome: 'fallback' }] };
  }
  const near = nearestIntents(raw, intentsForUser(ctx.roles, ctx.dvAccess));
  const chips: Chip[] = [...near.map((intent): Chip => ({ kind: 'intent', intent, text: t(`chat.intent.${intent}`) })), openFormChip(url), cancelChip];
  const s = push({ ...state, missStreak: streak }, { from: 'bot', text: t(near.length ? 'chat.miss.suggest' : 'chat.miss.plain'), chips, openInForm: url });
  return { state: s, effects: [{ type: 'metric', intent: 'none', outcome: 'miss' }] };
}

/** "number 2" or "the second one" as the answer to a which-one question. */
function positionIn(raw: string): number | null {
  const pos = readPosition(raw);
  return pos && !pos.ask ? pos.n : null;
}

/** A slot answer typed as free text while a slot question is open. */
function fillFromText(state: DialogueState, phase: Extract<Phase, { kind: 'fillingSlot' }>, raw: string, deps: Deps): Step | null {
  const ctx = state.ctx;
  const g = deps.grammar;
  switch (phase.slot) {
    case 'population': {
      const m = g.lexicons.population.entries;
      const v = fold(raw);
      for (const [canonical, forms] of m) if (forms.includes(v)) return advance(state, phase.intent, { ...phase.slots, population: canonical });
      return null;
    }
    case 'county': {
      const hit = ctx.counties.find((c) => fold(c) === fold(raw));
      return hit ? advance(state, phase.intent, { ...phase.slots, county: hit }) : null;
    }
    case 'shelter': {
      const list = shelterList(phase.intent, ctx);
      const n = g.recognizer.number(raw) ?? positionIn(raw);
      if (n !== null && list[n - 1]) return advance(state, phase.intent, { ...phase.slots, shelterId: list[n - 1].id, shelterName: list[n - 1].name });
      const r = resolveName(raw, list);
      if (r && r !== 'ambiguous') return advance(state, phase.intent, { ...phase.slots, shelterId: r.id, shelterName: r.name });
      return null;
    }
    case 'reservation': {
      const n = g.recognizer.number(raw) ?? positionIn(raw);
      if (n !== null && ctx.myHolds[n - 1]) return advance(state, phase.intent, { ...phase.slots, reservationId: ctx.myHolds[n - 1].id });
      const r = resolveName(raw, ctx.myHolds.map((h) => ({ id: h.id, name: h.shelterName })));
      if (r && r !== 'ambiguous') return advance(state, phase.intent, { ...phase.slots, reservationId: r.id });
      return null;
    }
    case 'counts': {
      // "3 families arrived" parses as a full update_counts utterance; merge its counts with the known shelter
      const p = parseCandidates(g, raw, ctx.locale).find((c) => c.intent === 'update_counts' && c.slots.counts);
      return p ? advance(state, phase.intent, { ...phase.slots, counts: p.slots.counts }) : null;
    }
    case 'period': {
      const p = g.recognizer.period(raw);
      return p ? advance(state, phase.intent, { ...phase.slots, period: p }) : null;
    }
    case 'household': {
      const m = /^\D*(\d{1,2})\D*$/.exec(raw);
      const n = m ? Number(m[1]) : 0;
      return n >= 1 && n <= 20 ? advance(state, phase.intent, { ...phase.slots, household: n }) : null;
    }
    case 'urgency': {
      const u = urgencyWord(raw);
      return u ? advance(state, phase.intent, { ...phase.slots, urgency: u }) : null;
    }
    // a note and a callback number are read whole, before this (see the utterance step)
    case 'note': case 'callback':
    case 'reason':
      // a typed reason is taken earlier, word for word; here only the buttons answer
      return null;
    case 'until': {
      if (/^(?:no|none|no end|no end time|until i end it|open ended|sin fin|ninguno|ninguna|sin hora|hasta que la termine)$/.test(fold(raw))) {
        const { untilPast: _was, ...kept } = phase.slots;
        void _was;
        return advance(state, phase.intent, { ...kept, untilNone: true });
      }
      const read = readUntilAnswer(raw);
      if (!read) return null;
      const at = resolveUntil(read, (deps.now ?? (() => new Date()))());
      if (!at) return { state: push(state, { from: 'bot', text: t('chat.surge.untilPast'), chips: [...slotChips(phase.intent, 'until', ctx, phase.slots), cancelChip], openInForm: openFormUrl(phase.intent, phase.slots) }), effects: [] };
      const { untilPast: _past, ...rest } = phase.slots;
      void _past;
      return advance(state, phase.intent, { ...rest, until: at.toISOString() });
    }
  }
}

/**
 * A surge request in words (chat-capacity-and-surge D5). Only a CoC admin starts or ends one; anyone else gets
 * one fixed sentence. A surge for one area goes to the form. Nothing is sent here: the lookup, the reason,
 * the end time and Confirm all follow.
 */
function surgeRequest(state: DialogueState, req: SurgeRequest, deps: Deps): Step {
  const ctx = state.ctx;
  const intent: IntentName = req.kind === 'end' ? 'surge_end' : 'surge_start';
  if (!intentsForUser(ctx.roles, ctx.dvAccess).includes(intent)) return fixedReply(state, t('chat.surge.adminOnly'), 'info', intentChips(ctx));
  if (req.kind === 'start' && req.area) return fixedReply(state, t('chat.surge.areaForm'), 'info', [openFormChip('/admin#surge'), ...intentChips(ctx)]);
  const slots: Slots = {};
  if (req.kind === 'start') {
    if (req.reason) slots.reason = REASON_TEXT[ctx.locale][req.reason];
    // an end time that has passed is not kept: the question is asked instead
    const at = req.until ? resolveUntil(req.until, (deps.now ?? (() => new Date()))()) : null;
    if (at) slots.until = at.toISOString();
    else if (req.until) slots.untilPast = true;
  }
  const step = advance(setPhase({ ...state, missStreak: 0 }, { kind: 'idle' }), intent, slots);
  return { state: step.state, effects: [{ type: 'metric', intent, outcome: 'matched' }, ...step.effects] };
}

/** The end-time buttons, as end times. */
const UNTIL_CHIP: Record<string, Until> = { '12h': { kind: 'hours', n: 12 }, '24h': { kind: 'hours', n: 24 }, tomorrow8: { kind: 'clock', hour: 8, minute: 0, day: 'tomorrow' } };

/**
 * Every event passes here. What is said while a screening request is answered in chat is marked, and when
 * the request ends (sent, refused, cancelled, or left for anything else) those messages are removed, so a
 * callback number or a need is not left in the conversation (chat-task-coverage D6).
 */
export function reduce(state: DialogueState, event: Event, deps: Deps): Step {
  const was = referralOpen(state.phase);
  // a request started again while one is open: the first has ended, so its answers go before the new one begins
  const again = was && event.type === 'chip' && (event.chip.kind === 'referralHere' || event.chip.kind === 'screening');
  const from = again ? { ...state, messages: state.messages.filter((m) => !m.sensitive) } : state;
  const step = reduceEvent(from, event, deps);
  const next = step.state;
  const seen = new Set(from.messages.map((m) => m.id));
  if (referralOpen(next.phase)) {
    return { ...step, state: { ...next, messages: next.messages.map((m) => (seen.has(m.id) || m.sensitive ? m : { ...m, sensitive: true })) } };
  }
  if (!was && !next.messages.some((m) => m.sensitive)) return step;
  // what was typed in the turn that ended it was typed as an answer, so it goes with the rest
  return { ...step, state: { ...next, messages: next.messages.filter((m) => !m.sensitive && !(was && m.from === 'user' && !seen.has(m.id))) } };
}

function reduceEvent(state: DialogueState, event: Event, deps: Deps): Step {
  const ctx = state.ctx;
  if (state.closed && event.type !== 'open') {
    // Closed: nothing is on screen and nothing starts. An answer that arrives now (a search or a hold that
    // was still running when the panel closed) is not kept as a message, so it cannot appear when the panel
    // is opened again. What it taught about which shelters are DV shelters is kept; its list is not.
    const patch = event.type === 'context' || event.type === 'executed' ? event.patch : undefined;
    return { state: patch ? { ...state, ctx: { ...mergeContext(ctx, patch), lastResults: [] } } : state, effects: [] };
  }
  switch (event.type) {
    case 'close':
      // The conversation goes when the panel closes. It used to go when the panel was next opened, so the old
      // one was in the page for one render (#370).
      return { state: { ...initialState({ ...ctx, lastResults: [] }), closed: true }, effects: [] };

    case 'open':
      // Opened again: the messages go, so the list they showed goes too. A question about it would be answered
      // from nothing on screen. Which shelters are DV shelters is still remembered.
      return { state: idleReply(initialState(state.messages.length > 0 ? { ...ctx, lastResults: [] } : ctx), t('chat.welcome')), effects: [] };

    case 'context': {
      const next = { ...state, ctx: mergeContext(ctx, event.patch) };
      // another user, or DV access gone, while a screening request is being answered: it ends, and its answers go
      if (referralOpen(state.phase) && (next.ctx.dvAccess !== true || next.ctx.userId !== ctx.userId)) return { state: idleReply(next, t('chat.cancelled')), effects: [] };
      // going offline while a change is pending: drop back to idle with one explanatory line
      if (event.patch.online === false && (state.phase.kind === 'confirming' || state.phase.kind === 'fillingSlot' || state.phase.kind === 'loadingCounts' || state.phase.kind === 'loadingSurge') && INTENTS[state.phase.intent].confirm) {
        return { state: idleReply(next, t('chat.offline.noChanges'), { role: 'alert' }), effects: [] };
      }
      // The user's shelters arrive a moment after the chat opens. A count change typed before that was asked
      // "Which shelter?" with none to pick: ask again now that they are here (or use the only one).
      const ph = state.phase;
      if (event.patch.myShelters?.length && ctx.myShelters.length === 0 && ph.kind === 'fillingSlot' && ownShelters(ph.intent) && ph.slot === 'shelter' && !ph.slots.shelterId) {
        return advance(setPhase(next, { kind: 'idle' }), ph.intent, ph.slots);
      }
      return { state: next, effects: [] };
    }

    case 'cancel':
      return { state: idleReply(state, t('chat.cancelled')), effects: [] };

    case 'chip': {
      const chip = event.chip;
      // "Which shelter?" ends with any other button
      if (state.askedRule && chip.kind !== 'rule') return reduce({ ...state, askedRule: undefined }, event, deps);
      switch (chip.kind) {
        case 'cancel': return { state: idleReply(state, t('chat.cancelled')), effects: [] };
        case 'openForm': return { state: idleReply(state, t('chat.openingForm')), effects: [{ type: 'openForm', url: chip.url }] };
        case 'note': return state.phase.kind === 'confirming' && (state.phase.intent === 'place_hold' || state.phase.intent === 'request_referral') ? askNote(state, state.phase.intent, state.phase.slots) : { state, effects: [] };
        // a screening request: which shelter, then the form or the questions here. Offered only for a shelter the
        // server marked as a DV shelter on the list now shown, to a user with DV access.
        case 'screening':
          if (!ctx.dvAccess || knownDv(ctx, chip.shelterId) !== true) return { state: idleReply(state, t('chat.notPermitted'), { role: 'alert' }), effects: [] };
          return { state: idleReply({ ...state, missStreak: 0 }, t('chat.dv.referralRequired', { shelter: chip.shelterName }), { results: { referralShelterId: chip.shelterId } }), effects: [] };
        case 'referralHere':
          return advance({ ...state, missStreak: 0 }, 'request_referral', { shelterId: chip.shelterId, shelterName: chip.shelterName, population: chip.population });
        case 'searchFirst': return advance({ ...state, missStreak: 0 }, 'search_beds', {});
        case 'search': return advance({ ...state, missStreak: 0 }, 'search_beds', chip.slots);
        case 'searchAnyway': return advance({ ...state, missStreak: 0 }, 'search_beds', chip.slots);
        case 'useLocation': {
          const key = `device-${state.nextId}`;
          const s = push(setPhase({ ...state, missStreak: 0 }, { kind: 'locating', intent: 'search_beds', slots: chip.slots, key }), { from: 'bot', text: t('search.near.locating'), role: 'status' });
          return { state: s, effects: [{ type: 'locate', key }] };
        }
        case 'place':
          return advance({ ...state, missStreak: 0 }, 'search_beds', { ...chip.slots, start: { label: chip.place.name, latitude: chip.place.latitude, longitude: chip.place.longitude } });
        case 'rule': {
          const shelter = ctx.lastResults.find((o) => o.id === chip.shelterId);
          return shelter ? ruleAnswer(state, chip.rule, shelter) : ruleNotListed(state);
        }
        case 'hold': {
          const { shelter } = chip;
          // the card came from a search in this chat, so its DV flag counts too
          const next = { ...state, missStreak: 0, ctx: { ...ctx, dvFlags: rememberDv(ctx.dvFlags, [shelter]) } };
          const groups = groupsAt({ ...ctx, lastResults: [shelter] }, shelter.id);
          const step = advance(next, 'place_hold', { shelterId: shelter.id, shelterName: shelter.name, ...(groups.length > 0 ? { groups } : {}), ...(shelter.ageSeconds !== undefined ? { countAge: shelter.ageSeconds } : {}) });
          return { state: step.state, effects: [{ type: 'metric', intent: 'place_hold', outcome: 'matched' }, ...step.effects] };
        }
        case 'counts': {
          // one of the two readings of a report; it still goes through the counts read and Confirm
          const ph = state.phase;
          if (ph.kind !== 'fillingSlot' || ph.intent !== 'update_counts') return { state, effects: [] };
          const { report: _report, population: _population, ...rest } = ph.slots;
          void _report; void _population;
          return advance({ ...state, missStreak: 0 }, 'update_counts', { ...rest, counts: chip.counts });
        }
        case 'arrive':
          // offered only on the holds list of one's own shelter; checked here too, so a made-up button gets no card
          if (!ctx.roles.includes('COORDINATOR') || !ctx.myShelters.some((s) => s.id === chip.hold.shelterId)) return { state: idleReply(state, t('chat.notPermitted'), { role: 'alert' }), effects: [] };
          return advance({ ...state, missStreak: 0 }, 'confirm_hold', { reservationId: chip.hold.id, shelterId: chip.hold.shelterId, shelterName: chip.hold.shelterName, population: chip.hold.populationType, staff: true });
        case 'release': {
          const held = ctx.myHolds.some((h) => h.id === chip.reservationId);
          return held ? advance({ ...state, missStreak: 0 }, 'release_hold', { reservationId: chip.reservationId }) : advance({ ...state, missStreak: 0 }, 'my_holds', {});
        }
        case 'intent': {
          if (state.phase.kind === 'disambiguating') {
            const pick = state.phase.candidates.find((c) => c.intent === chip.intent);
            if (pick) return handleParsed(setPhase(state, { kind: 'idle' }), pick);
          }
          if (chip.intent === 'help') return handleParsed(state, { intent: 'help', lang: ctx.locale, slots: {}, bound: 0, textSlots: 0, mode: 'strict', template: '' });
          // a button is offered only to a role that may use it; checked here too, so a made-up chip event gets the same answer as typed text
          if (!intentsForUser(ctx.roles, ctx.dvAccess).includes(chip.intent)) return { state: idleReply(state, t('chat.notPermitted'), { role: 'alert' }), effects: [] };
          return advance({ ...state, missStreak: 0 }, chip.intent, {});
        }
        case 'confirm': {
          if (state.phase.kind !== 'confirming') return { state, effects: [] };
          const { intent, slots } = state.phase;
          const s = push(setPhase(state, { kind: 'executing', intent, slots }), { from: 'bot', text: t(`chat.working.${intent}`), role: 'status' });
          return { state: s, effects: [{ type: 'execute', intent, slots }] };
        }
        case 'slot': {
          const ph = state.phase;
          if (ph.kind !== 'fillingSlot' && ph.kind !== 'disambiguatingSlot') return { state, effects: [] };
          const slots: Slots = { ...ph.slots };
          switch (chip.slot) {
            case 'population': slots.population = chip.value; break;
            case 'county': slots.county = chip.value; break;
            case 'shelter': {
              const picked = shelterList(ph.intent, ctx).find((s) => s.id === chip.value);
              slots.shelterId = chip.value; slots.shelterName = picked?.name; delete slots.shelter; delete slots.groups; break;
            }
            case 'reservation': slots.reservationId = chip.value; delete slots.reservation; break;
            case 'period': slots.period = resolvePeriod(chip.value as never); break;
            case 'counts': case 'note': case 'callback': break;
            case 'household': { const n = Number(chip.value); if (Number.isInteger(n) && n >= 1 && n <= 20) slots.household = n; break; }
            case 'urgency': if ((URGENCIES as readonly string[]).includes(chip.value)) slots.urgency = chip.value; break;
            case 'reason':
              if (chip.value === 'other') slots.reasonTyped = true;
              else if ((REASON_KEYS as readonly string[]).includes(chip.value)) { slots.reason = REASON_TEXT[ctx.locale][chip.value as (typeof REASON_KEYS)[number]]; delete slots.reasonTyped; }
              break;
            case 'until': {
              delete slots.untilPast;
              if (chip.value === 'none') { slots.untilNone = true; break; }
              const at = UNTIL_CHIP[chip.value] ? resolveUntil(UNTIL_CHIP[chip.value], (deps.now ?? (() => new Date()))()) : null;
              if (at) slots.until = at.toISOString();
              break;
            }
          }
          return advance(state, ph.intent, slots);
        }
      }
      return { state, effects: [] };
    }

    case 'utterance': {
      const raw = event.text.trim();
      if (!raw) return { state, effects: [] };
      // "Which shelter?" is open for this one message only
      const askedRule = state.askedRule;
      let s = push({ ...state, askedRule: undefined }, { from: 'user', text: raw });
      // A confirmation answered in words.
      if (s.phase.kind === 'confirming') {
        const v = fold(raw);
        if (/^(yes|y|ok|okay|confirm|si|s|confirmar|dale|listo)$/.test(v)) return reduce(s, { type: 'chip', chip: confirmChip }, deps);
      }
      // "Until when?" answered "no": no end time. Read here because "no" is otherwise a cancel word, and the
      // admin still gets a card to confirm or cancel.
      if (s.phase.kind === 'fillingSlot' && s.phase.intent === 'surge_start' && s.phase.slot === 'until' && /^(?:no|none|nope|ninguno|ninguna)$/.test(fold(raw))) {
        const { untilPast: _was, ...kept } = s.phase.slots;
        void _was;
        return advance(s, 'surge_start', { ...kept, untilNone: true });
      }
      let candidates = parseCandidates(deps.grammar, raw, ctx.locale);
      // Order of checks (chat-natural-questions D1): cancel, danger, location, then everything else.
      // The safety checks read only the typed words and run before any template can answer.
      const cancelled = candidates.find((c) => c.intent === 'cancel');
      if (cancelled && candidates[0].bound === 0) return handleParsed(s, cancelled);
      if (isDangerSignal(raw, ctx.dvAccess)) return safetyReply(s);
      // "Other" was chosen for a surge: this message is the reason, word for word. It is checked for danger
      // signals like any message, and for nothing else: no template, topic or search reads it.
      if (s.phase.kind === 'fillingSlot' && s.phase.intent === 'surge_start' && s.phase.slot === 'reason' && s.phase.slots.reasonTyped) {
        const reason = raw.replace(/\s+/g, ' ').trim();
        if (reason.length < 1 || reason.length > REASON_MAX) {
          return { state: push(s, { from: 'bot', text: t('chat.surge.reasonLength', { max: REASON_MAX }), chips: [cancelChip], openInForm: openFormUrl('surge_start', s.phase.slots) }), effects: [] };
        }
        const { reasonTyped: _typed, ...rest } = s.phase.slots;
        void _typed;
        return advance(s, 'surge_start', { ...rest, reason });
      }
      // the note of a new hold, word for word: like a surge reason, only the danger check reads it
      if (s.phase.kind === 'fillingSlot' && (s.phase.intent === 'place_hold' || s.phase.intent === 'request_referral') && s.phase.slot === 'note') {
        const note = raw.replace(/\s+/g, ' ').trim();
        if (note.length > NOTE_MAX) return { state: push(s, { from: 'bot', text: t('chat.note.length', { max: NOTE_MAX }), chips: [cancelChip] }), effects: [] };
        return advance(s, s.phase.intent, { ...s.phase.slots, note });
      }
      // "urgent" or "emergency" alone, at "How urgent is it?", is the answer; in a longer sentence it is read as always
      if (s.phase.kind === 'fillingSlot' && s.phase.intent === 'request_referral' && s.phase.slot === 'urgency') {
        const u = urgencyWord(raw);
        if (u) return advance(s, 'request_referral', { ...s.phase.slots, urgency: u });
      }
      // the number the shelter calls back, as typed: checked only as a phone number, and read by nothing else
      if (s.phase.kind === 'fillingSlot' && s.phase.intent === 'request_referral' && s.phase.slot === 'callback') {
        const number = raw.replace(/\s+/g, ' ').trim();
        const digits = number.replace(/\D/g, '').length;
        if (number.length > CALLBACK_MAX || digits < 7 || digits > 15 || !/^[\d\s()+.\-x#]+$/i.test(number)) {
          return { state: push(s, { from: 'bot', text: t('chat.referral.callbackInvalid'), chips: [cancelChip] }), effects: [] };
        }
        return advance(s, 'request_referral', { ...s.phase.slots, callback: number });
      }
      if (isLocationQuestion(raw)) return locationReply(s);
      const template = candidates.find((c) => c.intent === 'search_beds')?.slots;
      const question = (): Question => readQuestion(raw, { counties: ctx.counties, confirmOpen: s.phase.kind === 'confirming' });
      // a count or capacity change that happens to use a topic word ("added 8 bunks so bump our total up 8") is
      // a change, for those who may make one
      const mayCount = intentsForUser(ctx.roles, ctx.dvAccess).includes('update_counts');
      const found = mayCount && (readCapacityReport(raw) || readCountReport(raw)) ? null : findTopic(raw);
      // "does Oak Commons want a birth certificate" asks about its papers, not where to get one
      const idle = s.phase.kind === 'idle' || s.phase.kind === 'result';
      const topic = idle && found?.kind === 'plain' && found.topic === 'otherService' && readListedRule(raw, ctx.lastResults.map((o) => o.name))?.rule === 'papers' ? null : found;
      if (topic) {
        if (topic.kind === 'plain' && !topic.only) {
          // a bed question beside the topic ("can't climb to a top bunk, what's open"): the part that is not
          // about the topic is read by itself, and the sentence about the topic comes before the count
          const rest = raw.split(/[,.;:?!¿¡]|\s(?:and|but|y|pero)\s/i).filter((part) => part.trim() && !findTopic(part)).join(', ');
          const asked = rest ? readQuestion(rest, { counties: ctx.counties, confirmOpen: s.phase.kind === 'confirming' }) : null;
          if (asked?.kind === 'search') return questionSearch(s, asked, undefined, topic.topic);
        }
        // the search the sentence asked for is kept for "Search anyway", without the words about the topic
        const asked = topic.kind === 'stop' ? question() : null;
        return topicReply(s, topic, asked?.kind === 'search' ? searchSlots({ ...asked, unused: [] }, template) : template ?? null);
      }
      // Questions about holds (D15): strict patterns, checked before the templates so that
      // "can you hold a bed for 3 hours" is answered and never starts a hold.
      const aboutHolds = readHoldQuestion(raw);
      if (aboutHolds) return holdQuestion(s, aboutHolds);
      // Everyday questions that one read answers (chat-task-coverage 2.6 to 2.8)
      const everyday = readEverydayTask(raw);
      // for an admin who does no outreach the same words are about holds that never cleared
      const did = everyday && !(everyday.kind === 'pastHolds' && ctx.roles.includes('COC_ADMIN') && !ctx.roles.includes('OUTREACH_WORKER')) && everydayTask(s, everyday);
      if (did) return did;
      // The same tasks in wordings no pattern knows. Only with nothing open, and only where no template but the
      // bed search matched: a question or a card that is open is answered first.
      const loose = (s.phase.kind === 'idle' || s.phase.kind === 'result') && (candidates.length === 0 || candidates[0].intent === 'search_beds')
        && !(mayCount && (readCapacityReport(raw) || readCountReport(raw)));
      if (loose) {
        // "close Oak Commons for the night": one of the user's own shelters by name
        const byName = mayCount ? readIntakeByName(raw, ctx.myShelters.map((m) => m.name)) : null;
        const own = byName && ctx.myShelters.find((m) => m.name === byName.name);
        if (byName && own) return handleParsed(setPhase(s, { kind: 'idle' }), { intent: 'update_counts', lang: ctx.locale, slots: { accepting: byName.accepting, shelterId: own.id, shelterName: own.name } as Slots, bound: 1, textSlots: 0, mode: 'strict', template: '' });
        const guess = gistTask(s, raw);
        if (guess) return guess;
      }
      // Rules of a listed shelter (shelter-facts-in-answers D7): after the danger, location and topic checks,
      // before the templates and the question matcher. Answered from the loaded results.
      const aboutRules = readRulesQuestion(raw);
      if (aboutRules) return rulesQuestion(s, aboutRules, raw);
      // the same in looser words, only for a shelter on the list; the answer refuses DV shelters as always
      const aboutListed = loose ? readListedRule(raw, ctx.lastResults.map((o) => o.name)) : null;
      if (aboutListed) return rulesQuestion(s, aboutListed, raw);
      if (askedRule) {
        // the answer to "Which shelter?": a position or a name on the list. Anything else is read as usual.
        const pos = readPosition(raw);
        if (pos && !pos.ask) return rulesQuestion(s, { rule: askedRule, position: pos.n });
        const want = plain(raw);
        const hits = want.length >= 3 ? ctx.lastResults.filter((o) => sameShelter(o.name, want)) : [];
        if (hits.length === 1) return ruleAnswer(s, askedRule, hits[0]);
      }
      // Whether a surge is on (D8): a question, never a command.
      if (isSurgeQuestion(raw)) return surgeQuestion(s);
      // Starting or ending a surge: strict patterns, before the templates.
      const surge = readSurgeRequest(raw);
      if (surge) return surgeRequest(s, surge, deps);
      if (HELLO.test(fold(raw))) return smallTalk(s, t('chat.small.hello'));
      if (THANKS.test(fold(raw))) return smallTalk(s, t('chat.small.thanks'));
      // "show all holds": every hold for those who manage them, their own for everyone else
      if (candidates.some((c) => c.intent === 'bed_maintenance') && candidates.some((c) => c.intent === 'my_holds')) {
        const drop = intentsForUser(ctx.roles, ctx.dvAccess).includes('bed_maintenance') ? 'my_holds' : 'bed_maintenance';
        candidates = candidates.filter((c) => c.intent !== drop);
      }
      // Cancel and help win from any state.
      const control = candidates.find((c) => c.intent === 'cancel' || c.intent === 'help' || c.intent === 'open_form');
      if (control && candidates[0].bound === 0) return handleParsed(s, control);
      // While a slot question is open, try the text as a slot answer first.
      if (s.phase.kind === 'fillingSlot' || s.phase.kind === 'disambiguatingSlot') {
        const ph = s.phase.kind === 'fillingSlot' ? s.phase : { ...s.phase, kind: 'fillingSlot' as const };
        const filled = fillFromText(s, ph, raw, deps);
        if (filled) return filled;
        // or as a fresh full utterance for the same intent carrying the known slots
        const same = candidates.find((c) => c.intent === ph.intent);
        if (same) { s = setPhase(s, { kind: 'idle' }); return handleParsed(s, { ...same, slots: { ...ph.slots, ...same.slots } }); }
      }
      // At a hold's Confirm card, another choice replaces the one on the card (D13).
      if (s.phase.kind === 'confirming' && s.phase.intent === 'place_hold') {
        const changed = changeChoice(s, s.phase, raw, deps);
        if (changed) return changed;
      }
      // Total or temporary beds in words (chat-capacity-and-surge D2): only from someone who may update counts,
      // and through the same counts read and Confirm as any count change.
      if (intentsForUser(ctx.roles, ctx.dvAccess).includes('update_counts')) {
        const cap = readCapacityReport(raw);
        // the group as the forms name it, or as a bed question would read it ("single men", "hombres solos"):
        // one group, nothing left over
        const asGroup = (words: string): string | undefined => {
          const q = readQuestion(`${ctx.locale === 'es' ? 'camas para' : 'beds for'} ${words}`, { counties: ctx.counties, confirmOpen: false });
          // words that could mean two groups ("women") name neither: the group is asked
          return q && q.kind === 'search' && q.population && q.unused.length === 0 && q.also.length === 0 ? q.population : undefined;
        };
        const named = cap?.group ? [...deps.grammar.lexicons.population.entries].find(([, forms]) => forms.includes(fold(cap.group!)))?.[0] ?? asGroup(cap.group) : undefined;
        // a group chat does not know is not this kind of sentence
        if (cap && (!cap.group || named)) {
          const known = (s.phase.kind === 'fillingSlot' || s.phase.kind === 'confirming') && s.phase.intent === 'update_counts' && s.phase.slots.shelterId
            ? { shelterId: s.phase.slots.shelterId, shelterName: s.phase.slots.shelterName } : {};
          const slots = { ...known, report: cap.report, ...(named ? { population: named } : {}) } as Slots;
          return handleParsed(setPhase(s, { kind: 'idle' }), { intent: 'update_counts', lang: ctx.locale, slots, bound: 1, textSlots: 0, mode: 'strict', template: '' });
        }
      }
      // A coordinator report that names no group (D14): the same path as a typed count change, so the role
      // check, the counts read and Confirm are the same code.
      if (candidates.length === 0) {
        // from someone who cannot update counts, only a sentence about their own shelter ("we are full") is
        // a report; "there are 2 beds available" from a searcher goes on to the question matcher
        const may = intentsForUser(ctx.roles, ctx.dvAccess).includes('update_counts');
        const report = may || ownShelter(raw) ? readCountReport(raw) : null;
        if (report) return handleParsed(s, { intent: 'update_counts', lang: ctx.locale, slots: { report } as Slots, bound: 1, textSlots: 0, mode: 'strict', template: '' });
      }
      // A position on the list that is on screen (D13). A template that matched ("hold number 2") comes first.
      if (candidates.length === 0 || candidates[0].intent === 'search_beds') {
        const pos = readPosition(raw);
        if (pos) return followUp(s, pos);
      }
      // A bed question in the user's own words (D4). It runs when no template matched; when the search
      // template matched it still decides the group, so that two phrasings never give different answers (D5).
      if (candidates.length === 0 || (candidates[0].intent === 'search_beds' && !candidates[0].ambiguous)) {
        const asked = question();
        if (asked?.kind === 'ask') return questionAsk(s, asked);
        if (asked?.kind === 'search') {
          if (candidates.length === 0) return questionSearch(s, asked);
          if (asked.population || asked.types.length || asked.near) return questionSearch(s, { ...asked, unused: [] }, candidates[0].slots);
        }
        if (asked?.kind === 'setAside' && candidates.length === 0) return fixedReply(s, t('chat.info.nothingChanged'), 'info', intentChips(ctx));
      }
      if (candidates.length === 0) return handleMiss(s, raw);
      if (isTie(candidates[0], candidates[1])) {
        const top = candidates.filter((c) => isTie(candidates[0], c) || c === candidates[0]).slice(0, 3);
        const chips: Chip[] = [...top.map((c): Chip => ({ kind: 'intent', intent: c.intent, text: t(`chat.intent.${c.intent}`) })), cancelChip];
        s = push(setPhase(s, { kind: 'disambiguating', candidates: top }), { from: 'bot', text: t('chat.didYouMean'), chips, openInForm: openFormUrl(top[0].intent, top[0].slots) });
        return { state: s, effects: [{ type: 'metric', intent: top[0].intent, outcome: 'matched' }] };
      }
      return handleParsed(s, candidates[0]);
    }

    case 'executed': {
      const ctxNext = event.patch ? mergeContext(ctx, event.patch) : ctx;
      const nothing = event.intent === 'search_beds' && Array.isArray(event.results) && event.results.length === 0;
      const wider = nothing && state.phase.kind === 'executing' ? widerSearches(state.phase.slots) : [];
      const notes = event.intent === 'search_beds' && state.phase.kind === 'executing' ? searchNotes(state.phase.slots, event.results, Number(event.summary.values?.n ?? 0)) : {};
      const s = push(setPhase({ ...state, ctx: ctxNext }, { kind: 'result', intent: event.intent }), { from: 'bot', text: event.summary, ...notes, results: event.results, chips: [...wider, ...intentChips(ctxNext)], openInForm: openFormUrl(event.intent, {}) });
      return { state: s, effects: [] };
    }

    case 'counts': {
      const ph = state.phase;
      // read before the card, or read again at Confirm with a result that differs from the card (D14)
      const moved = ph.kind === 'executing' && ph.intent === 'update_counts' && event.moved === true;
      if ((ph.kind !== 'loadingCounts' && !moved) || !('slots' in ph) || ph.slots.shelterId !== event.shelterId) return { state, effects: [] };
      const next = { ...state, ctx: { ...ctx, snapshots: event.snapshots } };
      const url = openFormUrl(ph.intent, ph.slots);
      const stop = (text: Text) => ({ state: idleReply(next, text, { role: 'alert', openInForm: url, chips: [openFormChip(url), ...intentChips(ctx)] }), effects: [] });
      const shelter = ph.slots.shelterName ?? '';
      let slots = ph.slots;
      // "still right": every group the shelter lists, as just read. After a change since the card, the same again.
      if (slots.same) {
        const units = Object.keys(event.snapshots);
        if (units.length === 0) return stop(t('chat.result.myCountsNone', { shelter }));
        slots = { ...slots, counts: units.map((unit) => ({ unit, same: true as const })) };
      }
      if (slots.accepting !== undefined) {
        const units = Object.keys(event.snapshots);
        if (units.length === 0) return stop(t('chat.result.myCountsNone', { shelter }));
        // already so for every group: nothing to confirm
        if (units.every((u) => (event.snapshots[u].acceptingNewGuests ?? true) === slots.accepting)) {
          return { state: idleReply(next, t(slots.accepting ? 'chat.intake.alreadyOn' : 'chat.intake.alreadyOff', { shelter }), { openInForm: url, chips: intentChips(ctx) }), effects: [] };
        }
        // only the groups that change are written: writing the rest would make their counts look newly reported
        slots = { ...slots, counts: units.filter((u) => (event.snapshots[u].acceptingNewGuests ?? true) !== slots.accepting).map((unit) => ({ unit, accepting: slots.accepting! })) };
      }
      if (slots.report && !slots.counts?.length) {
        // The report named no group: use the only one the shelter lists, or ask. Never pick.
        const units = Object.keys(event.snapshots);
        const unit = slots.population ?? (units.length === 1 ? units[0] : undefined);
        if (!unit) {
          if (units.length === 0) return stop(t('chat.counts.loadFailed'));
          const chips: Chip[] = units.map((u) => ({ kind: 'slot', slot: 'population', value: u, text: t(`chat.population.${u}`) }));
          const s = push(setPhase(next, { kind: 'fillingSlot', intent: ph.intent, slots, slot: 'population' }), { from: 'bot', text: t('chat.ask.countGroup'), chips: [...chips, cancelChip], openInForm: url });
          return { state: s, effects: [] };
        }
        const snap = event.snapshots[unit];
        if (!snap) return stop(t('chat.counts.notServed', { shelter, population: unit }));
        const built = fromReport(slots.report, unit, snap);
        const { report: _report, population: _population, ...rest } = slots;
        void _report; void _population;
        if ('ask' in built) {
          const s = push(setPhase(next, { kind: 'fillingSlot', intent: ph.intent, slots: rest, slot: 'counts' }), {
            from: 'bot', text: built.ask.text, chips: [...built.ask.chips, cancelChip], openInForm: url,
          });
          return { state: s, effects: [] };
        }
        slots = { ...rest, counts: built.counts };
      }
      const counts = slots.counts ?? [];
      const missing = counts.find((c) => !event.snapshots[c.unit]);
      if (missing) return stop(t('chat.counts.notServed', { shelter, population: missing.unit }));
      // an open figure the shelter cannot have: say so, and offer no Confirm
      // temporary beds are changed only during a surge, as on the dashboard (chat-capacity-and-surge D3)
      if (counts.some((c) => 'overflow' in c) && event.surge === false) return stop(t('chat.counts.noSurge'));
      // not known whether a surge is active: nothing is offered (the server does not check this itself)
      if (counts.some((c) => 'overflow' in c) && event.surge === undefined) return stop(t('chat.surge.loadFailed'));
      const bad = problemIn(counts, event.snapshots);
      if (bad?.kind === 'open') return stop(t('chat.counts.impossible', { n: bad.change.open, population: bad.change.unit, total: bad.snap.bedsTotal, held: bad.snap.bedsOnHold, max: openLimit(bad.snap) }));
      // "we lost 50 beds" at a shelter with 40
      if (bad?.kind === 'totalLow' && bad.target < 0 && 'totalDelta' in bad.change) return stop(t('chat.counts.removeTooMany', { n: -bad.change.totalDelta, population: bad.change.unit, total: bad.snap.bedsTotal }));
      if (bad?.kind === 'totalLow') return stop(t('chat.counts.totalTooLow', { n: Math.max(0, bad.target), population: bad.change.unit, occupied: bad.snap.bedsOccupied, held: bad.snap.bedsOnHold, min: bad.min }));
      if (bad?.kind === 'overflowLow') return stop(t('chat.counts.overflowTooLow', { population: bad.change.unit, min: bad.min }));
      const result = resultOf(counts, event.snapshots) ?? {};
      // a total or temporary figure that is already the current one: nothing to confirm
      if (counts.length > 0 && counts.every(isCapacity) && Object.entries(result).every(([unit, r]) => r.total === event.snapshots[unit].bedsTotal && r.overflow === event.snapshots[unit].overflowBeds)) {
        const [unit, r] = Object.entries(result)[0] ?? [];
        if (unit) return stop(t('chat.counts.sameCapacity', { population: unit, total: r.total, overflow: r.overflow }));
      }
      // an arrival or departure that cannot be applied (nobody in, or no room): no Confirm for a card that would
      // change nothing. A stated number equal to the current one still gets its card: confirming it re-reports the count.
      if (counts.length > 0 && counts.every((c) => 'delta' in c) && Object.entries(result).every(([unit, r]) => r.occupied === event.snapshots[unit].bedsOccupied)) {
        const [unit, r] = Object.entries(result)[0] ?? [];
        if (unit) return stop(t('chat.counts.same', { population: unit, occupied: r.occupied, held: r.held, open: r.open }));
      }
      slots = { ...slots, expected: Object.fromEntries(Object.entries(result).map(([unit, r]) => [unit, { occupied: r.occupied, held: r.held, total: r.total, overflow: r.overflow }])) };
      return { state: askConfirm(next, ph.intent, slots, moved ? t('chat.counts.moved') : undefined), effects: [] };
    }

    case 'surgeNow': {
      const chips = intentChips(ctx);
      if (event.failed) return fixedReply(state, t('chat.whiteFlag.unknown'), 'whiteFlag', chips);
      const on = event.surge;
      if (!on) return fixedReply(state, t('chat.whiteFlag.off'), 'whiteFlag', chips);
      const since = when(on.activatedAt, ctx.locale);
      const text = on.scheduledEnd ? t('chat.whiteFlag.onUntil', { since, until: when(on.scheduledEnd, ctx.locale) }) : t('chat.whiteFlag.on', { since });
      const reason = on.reason.trim();
      return fixedReply(state, text, 'whiteFlag', chips, reason ? { after: [{ kind: 'text', text: t('chat.whiteFlag.reason', { reason: written(reason) }) }] } : {});
    }
    case 'surge': {
      const ph = state.phase;
      if (ph.kind !== 'loadingSurge') return { state, effects: [] };
      const url = openFormUrl(ph.intent, ph.slots);
      if (event.failed) return { state: idleReply(state, t('chat.surge.loadFailed'), { role: 'alert', openInForm: url, chips: [openFormChip(url), ...intentChips(ctx)] }), effects: [] };
      const idle = setPhase(state, { kind: 'idle' });
      if (ph.intent === 'surge_start') {
        // one surge at a time: offer to end the active one
        if (event.active) {
          const end: Chip = { kind: 'intent', intent: 'surge_end', text: t('chat.intent.surge_end') };
          return { state: idleReply(idle, t('chat.surge.alreadyActive', { reason: quoted(event.active.reason), since: when(event.active.activatedAt, ctx.locale) }), { openInForm: url, chips: [end, ...intentChips(ctx).filter((c) => c.kind !== 'intent' || c.intent !== 'surge_end')] }), effects: [] };
        }
        return advance(idle, 'surge_start', { ...ph.slots, surgeChecked: true });
      }
      if (!event.active) return { state: idleReply(idle, t('chat.surge.noneActive'), { openInForm: url }), effects: [] };
      return advance(idle, 'surge_end', { surgeChecked: true, surgeId: event.active.id, reason: event.active.reason, since: event.active.activatedAt });
    }

    case 'places': {
      const ph = state.phase;
      // an answer to a lookup that was cancelled or replaced is dropped
      if (ph.kind !== 'locating' || ph.key !== event.key) return { state, effects: [] };
      const idle = setPhase(state, { kind: 'idle' });
      if (event.failed) return advance(idle, 'search_beds', withoutStart(ph.slots, 'error'));
      if (event.places.length === 0) return advance(idle, 'search_beds', withoutStart(ph.slots, 'none'));
      const p = event.places.length === 1 ? event.places[0] : namedExactly(event.places, event.key);
      if (p) {
        return advance(idle, 'search_beds', { ...ph.slots, start: { label: p.name, latitude: p.latitude, longitude: p.longitude } });
      }
      const chips: Chip[] = [...event.places.map((place): Chip => ({ kind: 'place', place, slots: ph.slots, text: t('chat.near.place', { place: place.name }) })),
        { kind: 'searchAnyway', slots: withoutStart(ph.slots), text: t('chat.near.skip') }, cancelChip];
      return { state: idleReply(idle, t('search.near.choose'), { chips, openInForm: openFormUrl('search_beds', ph.slots) }), effects: [] };
    }
    case 'located': {
      const ph = state.phase;
      if (ph.kind !== 'locating' || ph.key !== event.key) return { state, effects: [] };
      const idle = setPhase(state, { kind: 'idle' });
      if (!event.point) return advance(idle, 'search_beds', withoutStart(ph.slots, 'noDevice'));
      return advance(idle, 'search_beds', { ...ph.slots, start: { label: '', at: event.at, ...event.point } });
    }

    case 'countsFailed': {
      const ph = state.phase;
      if (ph.kind !== 'loadingCounts' || ph.slots.shelterId !== event.shelterId) return { state, effects: [] };
      const url = openFormUrl(ph.intent, ph.slots);
      return { state: idleReply(state, t('chat.counts.loadFailed'), { role: 'alert', openInForm: url, chips: [openFormChip(url), ...intentChips(ctx)] }), effects: [] };
    }

    case 'failed': {
      const intent = state.phase.kind === 'executing' ? state.phase.intent : 'search_beds';
      const slots = state.phase.kind === 'executing' ? state.phase.slots : {};
      const url = openFormUrl(intent, slots);
      // the demo site blocks some changes: the server's own sentence, and that nothing changed
      if (event.demo) return { state: idleReply(state, t('chat.error.demo', { message: event.demo }), { role: 'alert', openInForm: url }), effects: [] };
      if (event.status === 401 || event.status === 403) {
        return { state: idleReply(state, t('chat.error.notAllowed'), { role: 'alert' }), effects: [] };
      }
      // another admin started a surge in the meantime
      if (event.status === 409 && intent === 'surge_start') return { state: idleReply(state, t('chat.surge.alreadyActiveNow'), { role: 'alert', openInForm: url }), effects: [] };
      // the server refused the counts: say so and point to the form; sending the same numbers again would be refused again
      if (event.status === 422 && intent === 'update_counts' && event.partial) return { state: idleReply(state, t('chat.counts.refusedPartial'), { role: 'alert', openInForm: url, chips: [openFormChip(url), ...intentChips(ctx)] }), effects: [] };
      if (event.status === 422 && intent === 'update_counts' && event.current && Object.keys(event.current).length > 0) {
        // the counts as they are now, for the group the change named (or the first one)
        const named = 'slots' in state.phase ? state.phase.slots.counts?.[0]?.unit : undefined;
        const unit = named && event.current[named] ? named : Object.keys(event.current)[0];
        const now = event.current[unit];
        return { state: idleReply(state, t('chat.counts.refusedNow', { population: unit, total: now.bedsTotal, occupied: now.bedsOccupied, held: now.bedsOnHold, overflow: now.overflowBeds }), { role: 'alert', openInForm: url, chips: [openFormChip(url), ...intentChips(ctx)] }), effects: [] };
      }
      if (event.status === 422 && intent === 'update_counts') return { state: idleReply(state, t('chat.counts.refused'), { role: 'alert', openInForm: url, chips: [openFormChip(url), ...intentChips(ctx)] }), effects: [] };
      // refused: a request is already waiting there, or the shelter stopped taking new guests
      // the connection went while it was being sent: whether it arrived is not known, and the answers are not kept to try again
      if (intent === 'request_referral' && event.status === undefined && !ctx.online) return { state: idleReply(state, t('chat.referral.unsure'), { role: 'alert', chips: intentChips(ctx) }), effects: [] };
      if (event.status === 409 && intent === 'request_referral') return { state: idleReply(state, t('chat.referral.refused'), { role: 'alert', chips: intentChips(ctx) }), effects: [] };
      // the hold ended or was already confirmed since it was listed
      if (event.status === 409 && intent === 'confirm_hold') return { state: idleReply(state, t(slots.staff ? 'chat.confirmHold.endedStaff' : 'chat.confirmHold.ended'), { role: 'alert', openInForm: url }), effects: [] };
      // 409 on a hold: no bed for this group (full, or a group the shelter does not take), or the shelter is closed.
      // Retrying repeats the refusal, so offer shelters that had beds in the last search.
      if (event.status === 409 && intent === 'place_hold') {
        const pop = slots.population ?? '';
        const shelter = slots.shelterName ?? ctx.lastResults.find((s) => s.id === slots.shelterId)?.name ?? '';
        const lastResults = ctx.lastResults.map((s) => (s.id === slots.shelterId ? { ...s, open: { ...s.open, [pop]: 0 } } : s));
        const next = { ...state, ctx: { ...ctx, lastResults } };
        const others = lastResults.filter((s) => !s.dvShelter && (s.open?.[pop] ?? 0) > 0).slice(0, 8);
        if (others.length === 0) return { state: idleReply(next, t('chat.hold.refused', { shelter, population: `chat.population.${pop}` }), { role: 'alert', openInForm: url }), effects: [] };
        const chips: Chip[] = others.map((s) => ({ kind: 'slot', slot: 'shelter', value: s.id, text: { key: 'chat.literal', values: { text: s.name } } }));
        const s = push(setPhase(next, { kind: 'fillingSlot', intent, slots: { population: slots.population }, slot: 'shelter' }), { from: 'bot', role: 'alert', text: t('chat.hold.refusedOthers', { shelter, population: `chat.population.${pop}` }), chips: [...chips, cancelChip], openInForm: url });
        return { state: s, effects: [] };
      }
      if (event.status === 429) {
        const s = push(setPhase(state, { kind: 'confirming', intent, slots }), { from: 'bot', role: 'alert', text: t('chat.error.rateLimited', { seconds: event.retryAfterSeconds ?? 30 }), chips: [{ kind: 'confirm', text: t('chat.chip.retry') }, openFormChip(url), cancelChip], openInForm: url });
        return { state: s, effects: [] };
      }
      const s = push(setPhase(state, { kind: 'confirming', intent, slots }), { from: 'bot', role: 'alert', text: t('chat.error.generic'), chips: [{ kind: 'confirm', text: t('chat.chip.retry') }, openFormChip(url), cancelChip], openInForm: url });
      return { state: s, effects: [] };
    }
  }
}
