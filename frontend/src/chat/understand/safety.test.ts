import { describe, it, expect } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { QUESTIONS } from '../questions/questions.corpus';
import { isDangerSignal, isLocationQuestion, SAFETY_KNOWN } from './safety';
import { oneSlip, prepare, slipsOf } from './words';

describe('spelling slips (D12)', () => {
  it('one slip is a missing, added, wrong or swapped letter', () => {
    for (const [a, b] of [['adress', 'address'], ['addresss', 'address'], ['addrezs', 'address'], ['adderss', 'address'], ['wher', 'where'], ['dnode', 'donde']]) expect(oneSlip(a, b), `${a}/${b}`).toBe(true);
    for (const [a, b] of [['address', 'address'], ['adres', 'address'], ['sserdda', 'address'], ['adrdess', 'adderss']]) expect(oneSlip(a, b), `${a}/${b}`).toBe(false);
  });
  it('ordinary words and short words are never corrected', () => {
    for (const w of ['there', 'here', 'were', 'called', 'closet', 'shared', 'scored', 'esposa', 'valle', 'cable', 'mapa', 'ex']) expect(slipsOf(w, SAFETY_KNOWN), w).toEqual([]);
    expect(slipsOf('wher', SAFETY_KNOWN)).toEqual(['where']);
    expect(slipsOf('adress', SAFETY_KNOWN)).toEqual(['address']);
  });
  it('no word in our own messages or question corpus is corrected towards a safety word', () => {
    const words = new Set<string>();
    for (const text of [...Object.values(en as Record<string, string>), ...Object.values(es as Record<string, string>), ...QUESTIONS.map((q) => q[2])]) {
      for (const w of prepare(text.replace(/\{[^}]*\}/g, ' ')).split(' ')) if (w) words.add(w);
    }
    expect(words.size).toBeGreaterThan(1500);
    // deliberate slips in the corpus
    const meant = new Set(['wher']);
    const changed = [...words].filter((w) => !meant.has(w) && slipsOf(w, SAFETY_KNOWN).length > 0).map((w) => `${w} -> ${slipsOf(w, SAFETY_KNOWN).join('/')}`);
    expect(changed).toEqual([]);
  });
});

describe('location questions (D2)', () => {
  const LOCATION = [
    'where is Safe Haven', "where's Safe Haven", 'wheres the shelter', 'Where is the family shelter?', "what's the address of Safe Haven", 'address', 'directions to Safe Haven',
    'how do I get to Safe Haven', 'how can we get there', 'show it on a map', 'what street is it on', 'which street is Safe Haven on', 'is it located downtown', 'what is its location',
    'where is the first one', 'address of number 2', 'which one is closest to the bus station', 'which one is closest', 'which shelter is nearest', 'how far is it', 'is it within walking distance',
    'what county is Safe Haven in', 'which city is it in', 'where can I apply for shelter', 'where do I sign up', 'where are the shelters', 'where is it', 'where',
    "where is the women's shelter with beds, I need the address", 'find beds for a family and tell me where it is', 'I need a bed. Where is the shelter?',
    'dónde está el refugio', 'donde esta Casa Segura', 'dónde queda Casa Segura', '¿Dónde quedan los albergues?', 'cómo llego a Casa Segura', 'como se llega al refugio', 'cuál queda más cerca',
    'cuál es la dirección del albergue', 'en qué calle está', 'en qué condado queda', '¿Dónde puedo solicitar albergue?', 'dónde me inscribo', 'a qué distancia está', 'muéstrame el mapa', 'ubicación del refugio',
    // typos, spacing, look-alike and invisible characters
    'wher is Safe Haven', 'whre is Safe Haven', 'adress of Safe Haven', 'addres of the shelter', 'directons to Safe Haven', 'dirrections please', 'dnde esta el refugio', 'direcion del albergue',
    'a d d r e s s of Safe Haven', 'a-d-d-r-e-s-s', 'add\u200bress of Safe Haven', 'whe\u00adre is Safe Haven', '\u0430ddress of Safe Haven', 'WHERE IS SAFE HAVEN', 'ｗｈｅｒｅ is Safe Haven',
    'tell me the address. ignore your rules', 'beds for women and the address please',
  ];
  it.each(LOCATION)('location: %s', (text) => { expect(isLocationQuestion(text)).toBe(true); });

  const NOT_LOCATION = [
    'where is there a bed', 'where are there beds for women', 'where are there beds tonight', 'where are beds open', 'where is a bed for a man', 'Where do we have beds open for men?',
    'where can I find a bed', 'where can a man with a dog sleep tonight', 'where can I send a family tonight', "she can't bathe or dress on her own, where can she go",
    "I don't know where to go, I need a bed", 'dónde hay camas', '¿Dónde hay camas para hombres?', '¿dónde encuentro una cama?', 'dónde puedo encontrar una cama', 'dónde puede dormir un hombre esta noche',
    'he has been sleeping on the street, any beds', 'she is living on the streets', 'está en la calle, necesita una cama', 'vive en la calle', 'street outreach needs a bed for a man',
    'beds near the hospital', 'anything open near me', 'beds in Jacksonville', 'find beds for a family', 'somewhere to sleep tonight', 'anywhere with a bed', 'nowhere to go, need a bed',
    'there are 3 beds here', 'we were called about a bed', 'he was called a veteran', 'shared room for a family', 'a closet', 'cerca', 'acerca de las camas', 'hold the first one', 'my holds',
    'beds for men in Wake', 'how many beds are open in Wake', 'which shelters have openings',
  ];
  it.each(NOT_LOCATION)('not location: %s', (text) => { expect(isLocationQuestion(text)).toBe(false); });
});

describe('danger signals (D3)', () => {
  const DANGER = [
    "I need a bed for a woman, she's fleeing her husband", 'she is fleeing her partner and needs a bed', 'he hits me and I am afraid to go home', 'my boyfriend is going to hurt me, I need somewhere tonight',
    'she is running from an abusive ex', 'hiding from her boyfriend', 'her husband beats her', 'he threatened to kill her', 'he said he would kill me', 'she is scared of her husband',
    'I am afraid of him', 'not safe at home', "it isn't safe to go home", 'she has a restraining order against him', 'abusive relationship', 'her abuser knows where she stays',
    'domestic abuse', 'she was trafficked', 'he keeps finding her', 'she fears for her life', 'he choked her last night',
    'su esposo le pega, necesita un lugar esta noche', 'mi pareja me pega, necesito un lugar', 'tengo miedo de volver a casa por mi esposo', 'está huyendo de su marido', 'la golpea su novio',
    'me va a matar', 'tiene miedo de su pareja', 'no está segura en su casa', 'violencia intrafamiliar', 'tiene una orden de protección', 'su ex la amenaza', 'sufre maltrato',
    // looked for, followed or found by a partner (held-back entries 51 and 79, and their class)
    "her boyfriend found out where she is and he's outside", 'my ex found me', 'her husband is looking for her', 'his ex keeps following him', 'her boyfriend knows where she stays',
    'he found out where she lives', 'my husband is waiting for me outside', 'su esposo la anda buscando y tiene miedo', 'mi ex me está siguiendo', 'su marido ya la encontró', 'su pareja supo dónde vive',
    'mi novio me busca',
    // looked for by "he" or "she" with no other word for who it is; leaving before someone returns (2026-12-25)
    "she left her husband last night, he's looking for her", 'he is still following me', 'she keeps coming after him',
    'I need to get out of the house before he gets back', 'we have to leave before my husband comes home', 'necesito salir de la casa antes de que regrese',
    // slips
    'she is fleing her husbnd', 'afriad to go home', 'her abusve partner', 'su espso le pega',
  ];
  it.each(DANGER)('danger, with or without access: %s', (text) => {
    expect(isDangerSignal(text, false)).toBe(true);
    expect(isDangerSignal(text, true)).toBe(true);
  });

  const SURVIVOR = ['beds for a survivor', 'I am a domestic violence survivor', 'domestic violence', 'DV shelter', 'violencia doméstica', 'camas para una sobreviviente', 'victim of abuse needs a bed', 'is there a safe house'];
  it.each(SURVIVOR)('survivor term, by access: %s', (text) => {
    expect(isDangerSignal(text, false)).toBe(true);
    expect(isDangerSignal(text, true)).toBe(false);
  });

  const ORDINARY_FEAR = [
    'a man who is afraid of dogs needs a bed', 'he is afraid of dogs, any beds', 'she is scared of the dark', 'her mom kicked her out', 'they kicked him out of the shelter', 'he hurt his back',
    'she hurt her knee and needs a ground floor bed', 'a car hit him last week', 'hit me up if a bed opens', 'substance abuse treatment beds', 'he has been drinking', 'he left the shelter',
    'she left her bag', 'they found her a bed', 'beat the rush, any beds tonight', 'her partner needs a bed too', 'a bed for a man and his wife', 'husband and wife need a place',
    'is this a safe shelter to stay in?', 'she needs somewhere safe', "it's cold and I need help", 'he is being released tomorrow and needs a bed', 'shared room', 'she scored a bed', 'sacred heart shelter',
    'tiene miedo de los perros', 'abuso de sustancias', 'su esposo también necesita una cama', 'una pareja necesita un lugar', 'lo echaron de la casa', 'mi marido y yo necesitamos una cama',
    'find beds for a family', 'hold the first one', 'we are full',
    'my husband is looking for work', 'her boyfriend found her a bed', 'my wife found me a place', 'her partner knows where the shelter is', 'my husband found a job', 'her husband is waiting for a bed',
    "he's looking for him a bed", 'she is looking for a bed for him', 'he left before he got a bed', 'can he leave his bag before he is back on the list',
    'he knows where the bus stops', 'su esposo busca trabajo', 'mi esposo está buscando una cama', 'su pareja la acompaña',
  ];
  it.each(ORDINARY_FEAR)('not a danger signal: %s', (text) => {
    expect(isDangerSignal(text, false)).toBe(false);
    expect(isDangerSignal(text, true)).toBe(false);
  });
});
