/**
 * Dialogue state (design D6). Everything the sheet renders is derived from
 * `DialogueState`; the reducer never touches the network, the DOM or i18n. Replies
 * are message keys plus values; chips carry the event they dispatch.
 */
import type { IntentName, Lang, CountChange } from '../parser/intents';
import type { ParsedIntent, ParsedSlots } from '../parser/parser';
import type { Period } from '../parser/recognizers';

/** A shelter the user can refer to by name or ordinal: last search results or the coordinator's shelters. */
export interface ShelterOption {
  id: string; name: string; dvShelter?: boolean; county?: string | null;
  /** beds open per populationType as of the last search; only used to suggest alternatives, never to refuse a hold */
  open?: Record<string, number>;
}
/** One of the user's active holds. */
export interface HoldOption { id: string; shelterId: string; shelterName: string; populationType: string; expiresAt: string }
/** Coordinator snapshot for one population at one shelter (from GET /api/v1/shelters/{id}). */
export interface Snapshot { populationType: string; bedsTotal: number; bedsOccupied: number; bedsOnHold: number; overflowBeds: number }

export interface Slots extends ParsedSlots {
  shelterId?: string;
  shelterName?: string;
  reservationId?: string;
}

export type SlotName = 'shelter' | 'population' | 'reservation' | 'counts' | 'county' | 'period';

export type Phase =
  | { kind: 'idle' }
  | { kind: 'fillingSlot'; intent: IntentName; slots: Slots; slot: SlotName }
  | { kind: 'disambiguating'; candidates: ParsedIntent[] }
  | { kind: 'disambiguatingSlot'; intent: IntentName; slots: Slots; slot: SlotName; options: string[] }
  | { kind: 'confirming'; intent: IntentName; slots: Slots }
  | { kind: 'executing'; intent: IntentName; slots: Slots }
  | { kind: 'result'; intent: IntentName };

export interface Text { key: string; values?: Record<string, string | number> }

export type Chip =
  | { kind: 'intent'; intent: IntentName; text: Text }
  | { kind: 'slot'; slot: SlotName; value: string; text: Text; secondary?: string }
  | { kind: 'confirm'; text: Text }
  | { kind: 'cancel'; text: Text }
  | { kind: 'openForm'; url: string; text: Text }
  | { kind: 'searchFirst'; text: Text };

export interface RecapCard { intent: IntentName; lines: Text[] }

export interface Message {
  id: number;
  from: 'user' | 'bot';
  text: Text | string; // user messages are raw strings; bot messages are keys
  chips?: Chip[];
  card?: RecapCard;
  /** every bot reply carries an Open-in-form link (design D9) */
  openInForm?: string;
  /** contextual help items: intent + example sentence key */
  help?: Array<{ intent: IntentName; example: Text }>;
  /** rendered by the UI from the last executed action */
  results?: unknown;
  role?: 'status' | 'alert';
}

export interface Context {
  roles: readonly string[];
  dvAccess: boolean;
  locale: Lang;
  online: boolean;
  lastResults: ShelterOption[];
  myHolds: HoldOption[];
  /** shelters the coordinator may update (one → auto-selected) */
  myShelters: ShelterOption[];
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
}

export type Event =
  | { type: 'open' }
  | { type: 'utterance'; text: string }
  | { type: 'chip'; chip: Chip }
  | { type: 'cancel' }
  | { type: 'context'; patch: Partial<Context> }
  | { type: 'executed'; intent: IntentName; summary: Text; results?: unknown; patch?: Partial<Context> }
  | { type: 'failed'; status?: number; retryAfterSeconds?: number };

export type Effect =
  | { type: 'execute'; intent: IntentName; slots: Slots }
  | { type: 'openForm'; url: string; rawText?: string }
  | { type: 'metric'; intent: IntentName | 'none'; outcome: 'matched' | 'miss' | 'fallback' };

export type { IntentName, Lang, CountChange, Period, ParsedIntent };
