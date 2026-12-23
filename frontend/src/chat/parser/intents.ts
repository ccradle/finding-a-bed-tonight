/**
 * Intent catalogue (design D7). This table IS the scope boundary of the chat:
 * anything not here is "Open in form".
 */
export type IntentName =
  | 'search_beds' | 'place_hold' | 'release_hold' | 'my_holds' | 'my_referrals'
  | 'update_counts' | 'unmet_demand' | 'bed_maintenance' | 'surge_start' | 'surge_end' | 'my_counts' | 'not_updated' | 'how_full' | 'waiting_referrals' | 'confirm_hold' | 'request_referral' | 'shelter_holds' | 'help' | 'cancel' | 'open_form';

export type Lang = 'en' | 'es';

/** JWT role names as the app's route guards use them (see App.tsx). */
export type Role = 'OUTREACH_WORKER' | 'COORDINATOR' | 'COC_ADMIN';

export interface IntentDef {
  name: IntentName;
  /** slots the dialogue must fill before executing */
  required: readonly string[];
  optional: readonly string[];
  /** state-changing intents show a recap card and need Confirm (WCAG 3.3.4) */
  confirm: boolean;
  /** roles whose chip menu shows this intent (server stays the authority) */
  roles: readonly Role[];
  /** false: understood when typed and listed in Help, with no button of its own */
  menu?: false;
}

const ALL: readonly Role[] = ['OUTREACH_WORKER', 'COORDINATOR', 'COC_ADMIN'];

export const INTENTS: Record<IntentName, IntentDef> = {
  search_beds:   { name: 'search_beds',   required: [],                        optional: ['population', 'county', 'features', 'shelterTypes'], confirm: false, roles: ALL },
  place_hold:    { name: 'place_hold',    required: ['shelter', 'population'], optional: ['notes'],  confirm: true,  roles: ALL },
  release_hold:  { name: 'release_hold',  required: ['reservation'],           optional: [],         confirm: true,  roles: ALL },
  my_holds:      { name: 'my_holds',      required: [],                        optional: [],         confirm: false, roles: ALL },
  my_referrals:  { name: 'my_referrals',  required: [],                        optional: [],         confirm: false, roles: ['OUTREACH_WORKER'] },
  update_counts: { name: 'update_counts', required: ['shelter', 'counts'],     optional: [],         confirm: true,  roles: ['COORDINATOR', 'COC_ADMIN'] },
  unmet_demand:  { name: 'unmet_demand',  required: [],                        optional: ['period'], confirm: false, roles: ['COC_ADMIN'] },
  // opens the Bed Maintenance page; chat itself never releases other people's holds
  bed_maintenance: { name: 'bed_maintenance', required: [],                    optional: [],         confirm: false, roles: ['COC_ADMIN'] },
  // tenant-wide only; a surge for one area is set up in the form (chat-capacity-and-surge D5)
  surge_start:   { name: 'surge_start',   required: ['reason', 'until'],       optional: [],         confirm: true,  roles: ['COC_ADMIN'] },
  surge_end:     { name: 'surge_end',     required: [],                        optional: [],         confirm: true,  roles: ['COC_ADMIN'] },
  // one read each (chat-task-coverage 2.7, 2.8)
  my_counts:     { name: 'my_counts',     required: ['shelter'],               optional: [],         confirm: false, roles: ['COORDINATOR', 'COC_ADMIN'], menu: false },
  not_updated:   { name: 'not_updated',   required: [],                        optional: [],         confirm: false, roles: ['COC_ADMIN'], menu: false },
  how_full:      { name: 'how_full',      required: [],                        optional: [],         confirm: false, roles: ['COC_ADMIN'], menu: false },
  waiting_referrals: { name: 'waiting_referrals', required: [],                 optional: [],         confirm: false, roles: ['COORDINATOR', 'COC_ADMIN'], menu: false },
  /** the person arrived: the hold's creator confirms it (chat-task-coverage 4.1) */
  confirm_hold:  { name: 'confirm_hold',  required: ['reservation'],           optional: [],         confirm: true,  roles: ALL, menu: false },
  /** the active holds at one's own shelter, to confirm an arrival from (chat-task-coverage D8); no client details */
  shelter_holds: { name: 'shelter_holds', required: ['shelter'], optional: [], confirm: false, roles: ['COORDINATOR'], menu: false },
  /** a DV screening request answered in chat; offered only from a DV result on screen (chat-task-coverage D6) */
  request_referral: { name: 'request_referral', required: ['shelter', 'population', 'household', 'urgency', 'callback'], optional: [], confirm: true, roles: ALL, menu: false },
  help:          { name: 'help',          required: [],                        optional: [],         confirm: false, roles: ALL },
  cancel:        { name: 'cancel',        required: [],                        optional: [],         confirm: false, roles: ALL },
  open_form:     { name: 'open_form',     required: [],                        optional: [],         confirm: false, roles: ALL },
};

/** Intents a user may start from the chip menu (cancel/open_form are composer controls, not chips). */
export function intentsForUser(roles: readonly string[], dvAccess: boolean): IntentName[] {
  const mine = new Set(roles.map((r) => r.replace(/^ROLE_/, '')));
  return (Object.values(INTENTS) as IntentDef[])
    // request_referral is reached only from the buttons of a DV result, never from a menu or a typed name
    .filter((d) => d.name !== 'cancel' && d.name !== 'open_form' && d.name !== 'request_referral')
    .filter((d) => d.roles.some((r) => mine.has(r)))
    .filter((d) => (d.name !== 'my_referrals' && d.name !== 'waiting_referrals') || dvAccess) // Q1 default: hidden without dvAccess
    .map((d) => d.name);
}

/**
 * A change for update_counts: a signed delta, an absolute occupied figure, or an open-bed figure (held beds
 * stay as they are); or a capacity change: total beds stated or moved, or temporary (overflow) beds stated.
 */
export type CountChange =
  | { unit: string; delta: number } | { unit: string; occupied: number } | { unit: string; open: number }
  | { unit: string; total: number } | { unit: string; totalDelta: number } | { unit: string; overflow: number }
  /** the same numbers reported again: nothing changes but the time of the report */
  | { unit: string; same: true }
  /** stop or start taking new guests; the counts stay as they are (chat-task-coverage D7a) */
  | { unit: string; accepting: boolean };
