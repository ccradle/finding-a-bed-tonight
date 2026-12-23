import { describe, expect, it } from 'vitest';
import { readGist, type GistRoles } from './gist';

const O: GistRoles = { outreach: true, coordinator: false, admin: false };
const C: GistRoles = { outreach: false, coordinator: true, admin: false };
const A: GistRoles = { outreach: false, coordinator: false, admin: true };

describe('the ideas in an everyday sentence', () => {
  it.each<[GistRoles, string, object]>([
    [O, 'the lady we were holding a bed for is here', { kind: 'confirmHold', arrived: true }],
    [O, 'ok she just walked in', { kind: 'confirmHold', arrived: true }],
    [C, 'cant take anybody else tonight', { kind: 'intake', accepting: false }],
    [C, 'ya podemos recibir gente otra vez', { kind: 'intake', accepting: true }],
    [C, 'ya se arregló la calefacción, ya podemos recibir gente otra vez', { kind: 'intake', accepting: true }],
    [C, 'we gotta close the door to new people for tonight, plumbing broke', { kind: 'intake', accepting: false }],
    [C, 'Tenemos varios enfermos aquí, no me manden a nadie nuevo por ahora', null as unknown as object],
    [C, 'no more intakes tonight', { kind: 'intake', accepting: false }],
    [C, 'we are open again', { kind: 'intake', accepting: true }],
    [C, 'Reabrir el albergue para nuevos huespedes', { kind: 'intake', accepting: true }],
    [A, 'any holds stuck from last night', { kind: 'stuckHolds' }],
  ])('%o reads "%s"', (roles, text, want) => expect(readGist(text, roles)).toEqual(want));

  // each of these has the words of a task and means something else
  it.each<[string, GistRoles, string]>([
    ['outreach', O, 'my client is here and needs a bed'], ['outreach', O, 'she is here with two kids, what is open'],
    ['outreach', O, 'a family just showed up and needs somewhere to sleep'], ['outreach', O, 'he made it out of the hospital and needs a bed'],
    ['outreach', O, 'he is inside a tent and needs a shelter'], ['outreach', O, 'she is here now and she is bleeding'],
    ['outreach', O, 'her husband is here'], ['outreach', O, 'su ex esta aqui en la puerta'], ['outreach', O, 'el esposo ya llego'], ['outreach', O, 'a man is at the door'],
    ['outreach', O, 'the police are here'], ['outreach', O, 'he checked in with his parole officer'], ['outreach', O, 'the client is not here yet'],
    ['outreach', O, 'cancel it, she is not coming'], ['outreach', O, 'do i have to have a reservation'], ['outreach', O, 'can someone hold a bed for my client'],
    ['outreach', O, 'mi cliente ya esta aqui y necesita una cama'], ['outreach', O, 'necesito mas tiempo para encontrar cama'],
    ['coordinator', C, 'we have no new people tonight'], ['coordinator', C, 'when do we reopen'], ['coordinator', C, 'cuando volvemos a abrir'],
    ['coordinator', C, 'should we stop taking people'], ['coordinator', C, 'can we take people again tomorrow'], ['coordinator', C, 'we may have to close tomorrow'],
    ['coordinator', C, 'nothing changed with the broken heater'], ['coordinator', C, 'todo sigue igual de mal con la calefaccion'], ['coordinator', C, 'what is the number for oak commons'],
    ['coordinator', C, 'update the shelter phone number'], ['coordinator', C, 'someone is here with a dv referral'], ['coordinator', C, 'we do not take pets'], ['coordinator', C, 'two people arrived'],
    ['coordinator', C, 'we cant take him back'], ['coordinator', C, 'we cant accept her, she was violent'], ['coordinator', C, 'dont take anybody named john'],
    ['coordinator', C, 'no more guests in the kitchen'], ['coordinator', C, 'we are done taking donations'], ['coordinator', C, 'not taking any more blankets'],
    ['coordinator', C, 'he is back again, open the door'], ['coordinator', C, 'can take one more'], ['coordinator', C, 'ready to open the doors again at 7'],
    ['coordinator', C, 'no podemos recibir a este senor'], ['coordinator', C, 'ya no aceptamos donaciones'], ['coordinator', C, 'nothing changed, she is still missing'],
    ['coordinator', C, 'accept the referral'], ['admin', A, 'the coordinator quit and she needs a shelter'], ['admin', A, 'i forgot my password'], ['admin', A, 'is Oak House in the surge'],
  ])('%s: leaves alone (%#) %s %s', (_role, roles, text) => expect(readGist(text, roles)).toBeNull());
});
