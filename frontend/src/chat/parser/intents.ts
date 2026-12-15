/**
 * Intent catalogue (design D7). This table IS the scope boundary of the chat:
 * anything not here is "Open in form".
 */
export type IntentName =
  | 'search_beds' | 'place_hold' | 'release_hold' | 'my_holds' | 'my_referrals'
  | 'update_counts' | 'unmet_demand' | 'help' | 'cancel' | 'open_form';

export type Lang = 'en' | 'es';

export type Role = 'OUTREACH' | 'COORDINATOR' | 'COC_ADMIN';

export interface IntentDef {
  name: IntentName;
  /** slots the dialogue must fill before executing */
  required: readonly string[];
  optional: readonly string[];
  /** state-changing intents show a recap card and need Confirm (WCAG 3.3.4) */
  confirm: boolean;
  /** roles whose chip menu shows this intent (server stays the authority) */
  roles: readonly Role[];
}

export const INTENTS: Record<IntentName, IntentDef> = {
  search_beds:   { name: 'search_beds',   required: [],            optional: ['population', 'county', 'features', 'shelterTypes'], confirm: false, roles: ['OUTREACH', 'COORDINATOR', 'COC_ADMIN'] },
  place_hold:    { name: 'place_hold',    required: ['shelter'],   optional: ['population', 'notes'], confirm: true,  roles: ['OUTREACH', 'COORDINATOR'] },
  release_hold:  { name: 'release_hold',  required: ['reservation'], optional: [],            confirm: true,  roles: ['OUTREACH', 'COORDINATOR'] },
  my_holds:      { name: 'my_holds',      required: [],            optional: [],              confirm: false, roles: ['OUTREACH', 'COORDINATOR'] },
  my_referrals:  { name: 'my_referrals',  required: [],            optional: [],              confirm: false, roles: ['OUTREACH'] },
  update_counts: { name: 'update_counts', required: ['shelter', 'counts'], optional: [],      confirm: true,  roles: ['COORDINATOR'] },
  unmet_demand:  { name: 'unmet_demand',  required: [],            optional: ['period'],      confirm: false, roles: ['COC_ADMIN'] },
  help:          { name: 'help',          required: [],            optional: [],              confirm: false, roles: ['OUTREACH', 'COORDINATOR', 'COC_ADMIN'] },
  cancel:        { name: 'cancel',        required: [],            optional: [],              confirm: false, roles: ['OUTREACH', 'COORDINATOR', 'COC_ADMIN'] },
  open_form:     { name: 'open_form',     required: [],            optional: [],              confirm: false, roles: ['OUTREACH', 'COORDINATOR', 'COC_ADMIN'] },
};

/** A count change for update_counts: a signed delta or an absolute occupied figure. */
export type CountChange = { unit: string; delta: number } | { unit: string; occupied: number };
