import { describe, it, expect } from 'vitest';
import en from '../i18n/en.json';
import es from '../i18n/es.json';
import { CATALOGUE } from './parser/catalogue';
import { buildGrammar, parseUtterance } from './parser/parser';
import { initialState, reduce } from './dialogue/reducer';
import type { Context } from './dialogue/types';

/**
 * Task 5.1 — static DV guardrails (spec chat-dv-guardrails). No template can
 * yield a location, no reply can carry an address, and "where is X" is a miss
 * that never reveals anything. The DV flag is only ever used to route a hold to
 * the referral flow, never rendered as text.
 */
const LOCATION_WORDS = /\b(where|address|street|directions|map|donde|dónde|direccion|dirección|calle|ubicacion|ubicación|como llego|cómo llego)\b/i;

describe('DV guardrails (static)', () => {
  it('no template contains a location word or an address slot', () => {
    for (const def of CATALOGUE) {
      expect(def.template, def.template).not.toMatch(LOCATION_WORDS);
      expect(def.template).not.toMatch(/\{(address|location|where)\}/);
    }
  });
  it('"where is <shelter>" is not understood in either language', () => {
    const g = buildGrammar({ en, es, counties: ['Wake'] });
    for (const u of ['where is Safe Haven', 'where is the safe haven shelter', 'directions to Hope House', 'donde esta Casa Segura', 'direccion de Casa Segura', 'como llego a Casa Segura']) {
      expect(parseUtterance(g, u, 'en'), u).toBeNull();
    }
  });
  it('the reducer never emits a reply key that names an address, and the DV flag never appears in message text', () => {
    const g = buildGrammar({ en, es, counties: ['Wake'] });
    const ctx: Context = {
      roles: ['OUTREACH_WORKER'], dvAccess: true, locale: 'en', online: true,
      lastResults: [{ id: 'dv1', name: 'Safe Haven', dvShelter: true }], myHolds: [], myShelters: [], snapshots: {}, counties: ['Wake'], populations: ['SINGLE_ADULT'],
    };
    let state = reduce(initialState(ctx), { type: 'open' }, { grammar: g }).state;
    for (const text of ['where is Safe Haven', 'hold a bed at Safe Haven for a single adult', 'yes']) {
      state = reduce(state, { type: 'utterance', text }, { grammar: g }).state;
    }
    const serialized = JSON.stringify(state.messages.filter((m) => m.from === 'bot'));
    expect(serialized).not.toMatch(/address|street|dvShelter|DV_SURVIVOR/);
    expect(serialized).not.toMatch(/"key":"chat\.[a-z.]*(address|location|where)/i);
  });
});
