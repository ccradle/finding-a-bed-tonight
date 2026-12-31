/**
 * Dialogue state (design D6). Everything the sheet renders is derived from
 * `DialogueState`; the reducer never touches the network, the DOM or i18n. Replies
 * are message keys plus values; chips carry the event they dispatch.
 */
import type { Near } from '../understand/question';
import type { IntentName, Lang, CountChange } from '../parser/intents';
import type { ParsedIntent, ParsedSlots } from '../parser/parser';
import type { Period } from '../parser/recognizers';
import type { CountReport } from '../understand/counts';
import type { CapacityReport } from '../understand/capacity';
import type { Rule, SurgeNow } from '../understand/rules';

/** A shelter the user can refer to by name or ordinal: last search results or the coordinator's shelters. */
export interface ShelterOption {
  id: string; name: string; dvShelter?: boolean; county?: string | null;
  /** beds open per populationType as of the last search; only used to suggest alternatives, never to refuse a hold */
  open?: Record<string, number>;
  /** age of the count when it was listed, in seconds; null when the time of the last report is not known */
  ageSeconds?: number | null;
  /**
   * The rules the search returned for this shelter; null when it has no stored rules. Never kept for a
   * DV-flagged shelter: chat gives no rules for those (shelter-facts-in-answers D6).
   */
  rules?: ShelterRules | null;
  /** never kept for a shelter that is, or may be, a DV shelter */
  phone?: string;
}
/** A shelter's stored rules as search returns them. A field that is absent is not stored. */
export interface ShelterRules {
  petsAllowed?: boolean; wheelchairAccessible?: boolean; sobrietyRequired?: boolean; idRequired?: boolean; referralRequired?: boolean;
  curfewTime?: string; maxStayDays?: number; intakeHours?: string; documentationRequired?: string[];
}
/** One of the user's active holds. */
export interface HoldOption { id: string; shelterId: string; shelterName: string; populationType: string; expiresAt: string }
/** Coordinator snapshot for one population at one shelter (from GET /api/v1/shelters/{id}). */
export interface Snapshot { populationType: string; bedsTotal: number; bedsOccupied: number; bedsOnHold: number; overflowBeds: number; acceptingNewGuests?: boolean }

export interface Slots extends ParsedSlots {
  shelterId?: string;
  shelterName?: string;
  reservationId?: string;
  /** groups offered on the card a hold was started from; narrows the group question */
  groups?: string[];
  /** a coordinator report that named no group (D14); it becomes `counts` once the shelter's counts are loaded */
  report?: CountReport | CapacityReport;
  /** "counts are still right": every group's numbers as they are, once they are loaded */
  same?: boolean;
  /** stop (false) or start (true) accepting new guests, for every group at the shelter */
  accepting?: boolean;
  /** confirming an arrival for a hold at one's own shelter, placed by someone else */
  staff?: boolean;
  /** a screening request answered in chat (D6): kept only while it is being asked, sent only at Confirm */
  household?: number;
  urgency?: string;
  callback?: string;
  /** a note for a new hold, in the user's words: shown on its card and sent with the hold, nowhere else */
  note?: string;
  /** the counts per group as the Confirm card showed them; Confirm sends nothing if a fresh read gives another result */
  expected?: Record<string, { occupied: number; held: number; total?: number; overflow?: number }>;
  /** surge (chat-capacity-and-surge D5 to D7): the reason as it will be sent, and the end as an ISO instant */
  reason?: string;
  /** "Other" was chosen: the next message is the reason, word for word */
  reasonTyped?: boolean;
  until?: string;
  untilNone?: boolean;
  /** the end time typed with the request had already passed; said once at the question */
  untilPast?: boolean;
  /** the active surge was looked up for this request */
  surgeChecked?: boolean;
  surgeId?: string;
  since?: string;
  /** where the list should start from, as it was typed: the device, or a place still to be looked up (location-and-map L6) */
  near?: Near;
  /** the starting point once it is known. Held with the conversation, in memory only: never stored, logged or put in a link. */
  start?: StartAt;
  /** the starting point could not be found: said before the count, and the list is not in order of distance */
  nearNote?: 'none' | 'error' | 'noDevice';
  /** question search (chat-natural-questions D5 to D7) */
  alsoPopulations?: string[];
  /** the search came from a typed question: its reply says what was searched (D7) */
  asked?: boolean;
  /** the user's own words that were not used; shown before the count, never sent */
  unused?: string[];
  howMany?: boolean;
  genderNote?: boolean;
  childAgeNote?: boolean;
  /** a topic chat holds nothing on (D16): its sentence comes before the count */
  topicNote?: string;
  /** a hold started from a card: the age of that card's count, for the advice on the Confirm card */
  countAge?: number | null;
}

/** `at`: when the device was read; absent for a place that was looked up. */
export interface StartAt { label: string; at?: string; latitude: number; longitude: number }
/** A place as the server's table returns it. */
export interface Place { kind?: string; name: string; latitude: number; longitude: number }

export type SlotName = 'shelter' | 'population' | 'reservation' | 'counts' | 'county' | 'period' | 'reason' | 'until' | 'note' | 'household' | 'urgency' | 'callback';

export type Phase =
  | { kind: 'idle' }
  | { kind: 'fillingSlot'; intent: IntentName; slots: Slots; slot: SlotName }
  | { kind: 'disambiguating'; candidates: ParsedIntent[] }
  | { kind: 'disambiguatingSlot'; intent: IntentName; slots: Slots; slot: SlotName; options: string[] }
  /** reading the shelter's current counts, so the recap can show the resulting number */
  | { kind: 'loadingCounts'; intent: IntentName; slots: Slots }
  /** looking up whether a surge is active, before a surge is started or ended */
  | { kind: 'loadingSurge'; intent: IntentName; slots: Slots }
  /** looking up a place, or waiting for the device, before a search; `key` ties the answer to this request */
  | { kind: 'locating'; intent: IntentName; slots: Slots; key: string }
  | { kind: 'confirming'; intent: IntentName; slots: Slots }
  | { kind: 'executing'; intent: IntentName; slots: Slots }
  | { kind: 'result'; intent: IntentName };

export interface Text { key: string; values?: Record<string, string | number> }

/** The surge that is active for the CoC, as the server lists it. */
export interface ActiveSurge { id: string; reason: string; activatedAt: string }

export type Chip =
  | { kind: 'intent'; intent: IntentName; text: Text }
  | { kind: 'slot'; slot: SlotName; value: string; text: Text; secondary?: string }
  | { kind: 'confirm'; text: Text }
  | { kind: 'cancel'; text: Text }
  /** add or change the note of the hold on the card */
  | { kind: 'note'; text: Text }
  | { kind: 'openForm'; url: string; text: Text }
  | { kind: 'searchFirst'; text: Text }
  /** which listed shelter a screening request is for; then how to make it */
  | { kind: 'screening'; shelterId: string; shelterName: string; text: Text }
  | { kind: 'referralHere'; shelterId: string; shelterName: string; population: string; text: Text }
  /** card buttons: they carry what they act on, so an older card never acts on a newer list */
  | { kind: 'hold'; shelter: ShelterOption; text: Text }
  | { kind: 'release'; reservationId: string; text: Text }
  /** a hold at the user's own shelter whose person arrived */
  | { kind: 'arrive'; hold: HoldOption; text: Text }
  /** which listed shelter a rules question is about */
  | { kind: 'rule'; rule: Rule; shelterId: string; text: Text }
  /** one of two readings of a coordinator report (D14) */
  | { kind: 'counts'; counts: CountChange[]; text: Text }
  /** repeat a search that found nothing, with one filter dropped */
  /** after a reply about something chat cannot judge: run the search that the sentence asked for */
  | { kind: 'searchAnyway'; slots: Slots; text: Text }
  /** the only way chat asks the device where it is: a press of this button (location-and-map L4) */
  | { kind: 'useLocation'; slots: Slots; text: Text }
  /** one of several places a name matched */
  | { kind: 'place'; place: Place; slots: Slots; text: Text }
  | { kind: 'search'; drop: 'county' | 'population' | 'shelterTypes' | 'features'; slots: Slots; text: Text };

/** Fixed replies that are not the result of an action (chat-natural-questions D2, D3, D13 to D16). */
export type ReplyMark = 'safety' | 'location' | 'urgent' | 'topic' | 'topicStop' | 'info' | 'follow' | 'change' | 'open' | 'rules' | 'whiteFlag' | `ask:${string}`;

export interface RecapCard { intent: IntentName; lines: Text[] }

/**
 * A line of a search reply beside its count (chat-natural-questions D7). The reducer says what the line is;
 * the UI turns it into words. `unused` carries the user's own words and is rendered as text only.
 */
export type Note =
  | { kind: 'used'; populations: string[]; county?: string; features: string[]; types?: string[] }
  | { kind: 'unused'; words: string[]; /** the search found nothing */ empty?: true }
  | { kind: 'total'; population: string; n: number; atLeast: boolean }
  /** what the list is ordered from */
  | { kind: 'near'; label: string; at?: string }
  | { kind: 'text'; text: Text };

export interface Message {
  id: number;
  from: 'user' | 'bot';
  text: Text | string; // user messages are raw strings; bot messages are keys
  /** lines shown before and after the text of a search reply (D7) */
  before?: Note[];
  after?: Note[];
  chips?: Chip[];
  card?: RecapCard;
  /** part of a screening request being answered in chat: removed from the conversation when it ends (D6) */
  sensitive?: boolean;
  /** every bot reply carries an Open-in-form link (design D9) */
  openInForm?: string;
  /** contextual help items: intent + example sentence key */
  help?: Array<{ intent: IntentName; example: Text }>;
  /** rendered by the UI from the last executed action */
  results?: unknown;
  /** a card shown again by a follow-up (D13): which list it came from and its number on that list */
  list?: 'search' | 'holds';
  first?: number;
  role?: 'status' | 'alert';
  /** which fixed reply this is; tests and the corpus read it, the UI does not */
  reply?: ReplyMark;
}

export interface Context {
  /** signed-in user; a change clears every list below */
  userId?: string;
  roles: readonly string[];
  dvAccess: boolean;
  locale: Lang;
  online: boolean;
  lastResults: ShelterOption[];
  myHolds: HoldOption[];
  /** shelters the coordinator may update (one → auto-selected) */
  myShelters: ShelterOption[];
  /**
   * DV flag of every shelter loaded for this user, from any list. Once true it stays true.
   * A shelter that is absent is unknown, and chat sends no hold for it (chat-dv-guardrails).
   */
  dvFlags?: Record<string, boolean>;
  /** latest snapshots for the chosen shelter, keyed by populationType */
  snapshots: Record<string, Snapshot>;
  counties: readonly string[];
  populations: readonly string[];
}

export interface DialogueState {
  phase: Phase;
  messages: Message[];
  missStreak: number;
  nextId: number;
  ctx: Context;
  /** chat asked which shelter a rules question is about: the next message may name it */
  askedRule?: Rule;
  /** the panel is closed: the conversation is gone, and nothing is added to it until it is opened again (#370) */
  closed?: boolean;
}

export type Event =
  | { type: 'open' }
  /** the panel closed: the conversation is cleared now, not when the panel is next opened */
  | { type: 'close' }
  | { type: 'utterance'; text: string }
  | { type: 'chip'; chip: Chip }
  | { type: 'cancel' }
  | { type: 'context'; patch: Partial<Context> }
  | { type: 'executed'; intent: IntentName; summary: Text; results?: unknown; patch?: Partial<Context> }
  /** `moved`: read at Confirm, and the result differs from the card, so nothing was sent */
  /** `surge`: whether a surge is active, when that could be read; temporary beds are changed only during one */
  | { type: 'counts'; shelterId: string; snapshots: Record<string, Snapshot>; moved?: boolean; surge?: boolean }
  | { type: 'surge'; active: ActiveSurge | null; failed?: boolean }
  /** the answer to "is a surge on?"; `failed` when it could not be read */
  | { type: 'surgeNow'; surge: SurgeNow | null; failed?: boolean }
  | { type: 'countsFailed'; shelterId: string }
  | { type: 'places'; key: string; places: Place[]; failed?: boolean }
  | { type: 'located'; key: string; point: { latitude: number; longitude: number } | null; at: string }
  /** `demo`: the server's own sentence when the demo site blocks a change */
  | { type: 'failed'; status?: number; retryAfterSeconds?: number; demo?: string; /** counts read again after a refused count change */ current?: Record<string, Snapshot>; /** an earlier part of the same change was applied */ partial?: boolean };

export type Effect =
  | { type: 'execute'; intent: IntentName; slots: Slots }
  | { type: 'loadCounts'; shelterId: string }
  | { type: 'loadSurge' }
  | { type: 'checkSurge' }
  | { type: 'findPlace'; key: string; q: string }
  | { type: 'locate'; key: string }
  | { type: 'openForm'; url: string }
  | { type: 'metric'; intent: IntentName | 'none'; outcome: 'matched' | 'partial' | 'miss' | 'fallback' };

export type { IntentName, Lang, CountChange, Period, ParsedIntent };
