/**
 * Questions about a listed shelter's rules, and about whether a surge is on
 * (shelter-facts-in-answers D7, D8). Strict patterns over the folded sentence, in English and
 * Spanish. Nothing here reads shelter data: the reader says which rule was asked about and how the
 * shelter was referred to, and the reducer looks only at the newest results of the conversation.
 */
import { prepare, SERVICE_ANIMALS } from './words';
import { ORDINALS, tableRecognizer } from '../parser/recognizers';

export type Rule = 'pets' | 'serviceAnimal' | 'wheelchair' | 'id' | 'sobriety' | 'referral' | 'curfew' | 'maxStay' | 'intake' | 'papers' | 'phone';
export const RULES: readonly Rule[] = ['pets', 'serviceAnimal', 'wheelchair', 'id', 'sobriety', 'referral', 'curfew', 'maxStay', 'intake', 'papers', 'phone'];

/** `name` is what the user typed where a shelter's name would be; it is compared with the newest results only. */
export interface RulesQuestion { rule: Rule; position?: number; name?: string }

/** The sentence as the patterns read it; shelter names are compared in the same form. */
export function plain(raw: string): string {
  return prepare(raw).replace(/\bi'd\b/g, 'i would').replace(/'/g, '').replace(/[^a-z0-9# ]/g, ' ').replace(/\s+/g, ' ').trim();
}

// A sentence that asks for beds or for shelters with a feature is a search, not a rules question.
const SEARCH = new RegExp([
  '\\b(?:which|what (?:shelters?|places?)|find|search|looking for|look for|beds?|open tonight|available|cuales?|que (?:refugios?|albergues?|lugares?)|busco|buscar|buscando|camas?|disponibles?)\\b',
  '\\b(?:any|some|algun|alguna|algunos|algunas) (?:place|places|shelter|shelters|where|one|spot|lugar|lugares|refugio|refugios|albergue|albergues)\\b',
  '\\b(?:anywhere|anyplace|someplace|somewhere)\\b',
  '\\b(?:shelters?|places?|somewhere|one|ones|refugios?|albergues?|lugar|lugares) (?:that|which|where|who|que|donde)\\b',
  '^(?:i need|we need|need|i want|necesito|necesitamos|quiero) (?:an? |un |una )?(?:shelter|place|spot|room|refugio|albergue|lugar)\\b',
].join('|'));

// A service or support animal is never answered with the pets rule. Asked whether one may come, chat says
// that no such rule is listed; in any other sentence the words are left to the rest of chat.
const SERVICE_ANIMAL = new RegExp(`\\b(?:(?:are|is|my|an?|bring|allow|accept|take) support pets?|support (?:animals?|dogs?|cats?)|(?:service|therapy|emotional support|comfort|hearing|signal|alert|guide|assistance) (?:animals?|dogs?|cats?|pets?|pupp(?:y|ies))|(?:animal|animales|perr[oa]s?|gat[oa]s?|mascotas?) de (?:servicio|asistencia|apoyo|soporte|terapia|alerta|senal)(?: emocional)?|${SERVICE_ANIMALS.join('|')})\\b`);
const MAY_COME = /\b(?:allow\w*|accept\w*|takes?|permit\w*|let|lets|bring|welcome|ok|okay|can|could|may|aceptan?|admiten?|puedo|puede|pueden|podemos|llevar|traer|entrar|entra)\b/;

const ASKS = /\b(?:do|does|did|can|could|is|are|will|would|may|should|must|what|whats|when|how|allowed?|accept\w*|takes?|permit\w*|required?|requires|needs?|permiten?|aceptan?|admiten?|puedo|puede|pueden|podemos|hay|habra|tienen?|tengo|cual|cuando|cuanto|cuantos|cuantas|que|es|son|se espera|necesito|necesita|piden|pide|requieren?|exigen?|debo|debe)\b/;
const TIME_ASKED = '(?:what time|at what time|when|what hours|what are the hours|hours|a que hora|cuando|horario|que horas?|hora)';

const PATTERNS: Array<[Rule, RegExp]> = [
  ['curfew', new RegExp(`\\b(?:curfews?|toques? de queda|hora limite)\\b|\\b${TIME_ASKED}\\b.*\\b(?:be back|get back|come back|back by|back in|in by|return|doors? (?:close|closes|lock|locks)|lock the doors?|lockout|volver|regresar|cierran|cierra)\\b|\\b(?:have to|must|need to|tengo que|hay que|debo) (?:be |get |come )?(?:back|in) by\\b`)],
  ['intake', new RegExp(`\\b(?:intake hours|check ?in (?:time|hours)|hora(?:rio)? de (?:entrada|ingreso|admision|registro)|horas de (?:entrada|ingreso|admision))\\b|\\b${TIME_ASKED}\\b.*\\b(?:check ?in|checkin|intake|arrive|arrival|get there|show up|doors? open|opens?|start taking|line up|entrada|ingreso|admision|llegar|entrar|abren|abre|registro)\\b`)],
  ['maxStay', /\b(?:how long|how many (?:days|nights|weeks|months))\b.*\b(?:stay|stays|live|remain|be there|keep (?:me|us|him|her|them))\b|\b(?:length of stay|max(?:imum)? stay|longest stay|stay limit|time limit)\b|\b(?:cuanto tiempo|cuantos dias|cuantas noches|cuantas semanas|cuantos meses)\b.*\b(?:quedar\w*|estar|permanecer|vivir|estancia)\b|\b(?:estancia maxima|limite de (?:estancia|tiempo)|tiempo maximo)\b/],
  ['papers', /\b(?:what|que|cuales?)\b.*\b(?:bring|traer|llevar)\b|\b(?:documents?|documentation|paperwork|papers|documentos?|documentacion|papeles)\b/],
  ['id', /\b(?:id|ids|i d|photo id|identification|drivers? licen[sc]e|identificacion|cedula|licencia de conducir)\b/],
  ['sobriety', /\b(?:sober|sobriety|drunk|drinking|been drinking|alcohol|breathalyzer|breathalyze|drug test|drug tests|intoxicated|under the influence|sobri[oa]s?|sobriedad|borrach[oa]s?|tomad[oa]s?|prueba de (?:drogas|alcohol)|alcoholimetro)\b/],
  ['referral', /\b(?:referral|referrals|referred|walk ?ins?|just show up|without (?:a )?(?:referral|appointment)|appointment|referencia|referencias|referid[oa]s?|remision|derivacion|sin cita|cita previa)\b/],
  ['wheelchair', /\b(?:wheel ?chairs?|accessible|accessibility|disability|disabilities|disabled|handicap\w*|ramps?|ada|sillas? de ruedas|accesibles?|accesibilidad|discapacidad|discapacidades|discapacitad[oa]s?|rampas?)\b/],
  ['pets', /\b(?:pets?|dogs?|cats?|animals?|puppy|puppies|kitten|mascotas?|perr[oa]s?|perrit[oa]s?|gat[oa]s?|animales)\b/],
];

/**
 * A shelter's phone number (chat-task-coverage D4). "Phone" by itself is not enough: "can he charge his phone"
 * asks for something else. Calling a person or an emergency line is not this question either.
 */
const NOT_A_SHELTER = '(?:me|us|him|her|them|it|my|his|your|a|an|911|988|211|police|ambulance|taxi|cab|uber|mi|su|un|una|policia|ambulancia|off|back)';
const CALL = new RegExp(`^(?:please |por favor |can i |can you |could i |how do i |how can i |i want to |i need to |quiero |necesito |puedo |como puedo |como )?(?:call|phone|ring|llamar|llama|llame) (?:to |al? )?(?!${NOT_A_SHELTER}\\b)(.+)$`);
const PHONE = new RegExp('\\b(?:phone|telephone|contact|cell) (?:number|no|#)|\\b(?:phone|telephone) (?:for|of|at)\\b|\\b(?:numero|num) (?:de telefono|de contacto|telefonico)\\b|\\btelefono (?:de|del|para)\\b|\\bcual es (?:el|su) telefono\\b' +
  '|^(?:the |whats the |what is the |give me the |get me the |i need the |do you have the |dame el |cual es el |necesito el |tienes el |el )?(?:number|numero) (?:for|to|of|del?|para)\\b(?! (?:beds?|camas?|shelters?|refugios?|people|personas|holds?|reservas?|open|guests?|huespedes|families|familias)\\b)');
const OWN_PHONE = /\b(?:my|your|his|her|their|mi|tu|callback|client|cliente|clientes|clients) (?:phone|telephone|cell|contact|number|telefono|numero)\b/;

/** A rule and a shelter with no question word: "curfew at Oak Commons", "pet policy for the first one". */
const SHORT = /^(?:the |el |la )?(?:curfew|max(?:imum)? stay|longest stay|length of stay|intake hours|check ?in (?:time|hours)|(?:id|pets?|sobriety|referral|alcohol) (?:policy|rules?|requirements?)|wheelchair access|toque de queda|hora limite|horario de (?:ingreso|entrada|admision)|estancia maxima|(?:politica|reglas?|requisitos?) de (?:mascotas|identificacion|sobriedad|referencia|referencias)) (?:at|for|of|in|en|de|del|al|para) (.+)$/;

const ORD = new Map<string, number>(Object.entries(ORDINALS).flatMap(([n, forms]) => forms.map((f): [string, number] => [f, Number(n)])));
// the shared table stops at five; a longer list is still a list of positions, never of names
for (const [n, forms] of Object.entries({ 6: 'sixth 6th sexto sexta', 7: 'seventh 7th septimo septima', 8: 'eighth 8th octavo octava', 9: 'ninth 9th noveno novena', 10: 'tenth 10th decimo decima' })) {
  for (const f of forms.split(' ')) if (!ORD.has(f)) ORD.set(f, Number(n));
}
const ORD_WORDS = [...ORD.keys()].sort((a, b) => b.length - a.length).join('|');
const NUM = '(?:\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)';
const THING = '(?: one| option| shelter| place| refugio| albergue| opcion| lugar)?';
const POSITION = new RegExp(`(?:^| )(?:(?:number|num|numero|nro|#) ?(${NUM})|(${ORD_WORDS})${THING})(?= |$)`);

// Words that refer to no shelter in particular. A shelter reference made only of these is not a name.
const GENERIC = new Set(('what when how which who why que cual cuales cuando cuanto cuanta cuantos cuantas como donde quien por para de del al y o and or to for with con sin no not just only also ' +
  'a an the of this that these those it its they them their there here you your we our us i my me he she his her him one ones any all each every some ' +
  'shelter shelters place places program programs overnight guest guests client clients person people someone anyone anybody everybody everyone family families kid kids child children woman women man men ' +
  'pet pets dog dogs cat cats animal animals night nights day days tonight today now morning evening time times door doors ' +
  'el la los las un una unos unas este esta ese esa estos estas esos esas aqui alli alla ahi ustedes usted ellos ellas nosotros yo mi mis su sus nos se lo le les ' +
  'refugio refugios albergue albergues lugar lugares programa programas persona personas gente alguien familia familias nino ninos mujer mujeres hombre hombres ' +
  'mascota mascotas perro perros gato gatos animales noche noches dia dias hoy ahora manana tarde puerta puertas please pls plz thanks por favor porfa porfavor x gracias').split(' '));

const VERB = '(?:allow|allows|accept|accepts|take|takes|have|has|require|requires|need|needs|permit|permits|let|lets|ask|asks|open|opens|close|closes|pet friendly|wheelchair|accessible)';
const VERB_ES = '(?:acepta|aceptan|permite|permiten|admite|admiten|tiene|tienen|requiere|requieren|pide|piden|exige|exigen|abre|abren|cierra|cierran|es|son)';
const SUBJECT = new RegExp(`^(?:does|do|will|can|could|is|are|did|would) (.+?) ${VERB}\\b`);
const SUBJECT_ES = new RegExp(`^(?:y |and )?(.+?) ${VERB_ES}\\b`);
const PLACE = /\b(?:at|en) (.+)$/;

// Words beside an ordinal that do not make it part of a name: "the first on the list", "does the second still allow".
const NOT_NAME = new Set('on in at of off if about still also really even usually currently actually list listed result results hit choice entry above below en sobre lista resultado resultados todavia tambien'.split(' '));
const VERBS = new RegExp(`^(?:${VERB}|${VERB_ES})$`);

/** Whether the ordinal at `index` belongs to a name ("First Step", "Casa Primera") and is not a position. */
function ordinalInName(text: string, index: number, word: string, rule: RegExp): boolean {
  const named = (w: string | undefined) => Boolean(w) && !GENERIC.has(w!) && !NOT_NAME.has(w!) && !VERBS.test(w!) && !ASKS.test(w!) && !ORD.has(w!) && !/^\d+$/.test(w!) && !new RegExp(rule.source).test(w!);
  const before = text.slice(0, index).trim().split(' ').pop();
  const after = text.slice(index).trim().slice(word.length).trim().split(' ')[0];
  return named(after) || named(before);
}

/** "The second one": the position a sentence points at, or null. An ordinal inside a name is not one. */
export function positionIn(text: string): number | null {
  const pos = text.match(POSITION);
  if (!pos) return null;
  const word = pos[1] ?? pos[2];
  if (pos[2] !== undefined && pos[0].trim() === word && ordinalInName(text, pos.index!, word, /(?!)/)) return null;
  return ORD.get(word) ?? tableRecognizer.number(word) ?? null;
}

/**
 * What stands where a shelter's name would: the subject of the question, or what follows "at" / "en".
 * The words that name the rule are taken out first ("accesible en silla de ruedas", "qué documentos piden").
 */
function nameIn(text: string, rule: RegExp): string | undefined {
  const without = (part: string) => part.replace(new RegExp(rule.source, 'g'), ' ').replace(/\s+/g, ' ').trim();
  const parts = [text.match(SUBJECT)?.[1], without(text).match(PLACE)?.[1], text.match(SUBJECT_ES)?.[1]];
  for (const part of parts) {
    if (!part) continue;
    const words = without(part).split(' ').filter((w) => w && !GENERIC.has(w) && !/^\d+$/.test(w));
    if (words.length > 0 && words.some((w) => w.length >= 3)) return words.join(' ');
  }
  return undefined;
}

/**
 * Whether two shelter names are the same, by whole words: "Hope" is not "New Hopewell". A typed part of a
 * listed name is enough. A one-word listed name inside a longer typed one is not, unless the rest says nothing.
 */
export function sameShelter(name: string, want: string): boolean {
  const core = (s: string) => { const w = plain(s).split(' '); const c = w.filter((x) => !GENERIC.has(x)); return (c.length > 0 ? c : w).join(' '); };
  const within = (part: string, whole: string) => ` ${whole} `.includes(` ${part} `);
  if (plain(name) === plain(want)) return true;
  const n = core(name);
  const w = core(want);
  return n === w || (w.length >= 4 && within(w, n)) || (n.length >= 4 && n.includes(' ') && within(n, w));
}

/** Listed names that hold an ordinal and stand whole in the sentence: "First Place" is a name before it is a position. */
export function namedWithOrdinal<T extends { name: string }>(raw: string, list: readonly T[]): T[] {
  const said = ` ${plain(raw)} `;
  const hits = list.filter((o) => { const n = plain(o.name); return n.includes(' ') && n.split(' ').some((w) => ORD.has(w)) && said.includes(` ${n} `); });
  const longest = Math.max(0, ...hits.map((o) => plain(o.name).length));
  return hits.filter((o) => plain(o.name).length === longest);
}

const OWN_REFERRAL = /\b(?:my|our|mis?|nuestras?) (?:dv )?(?:referrals?|referencias?|screening requests?)\b/;
export const aboutOwnReferral = (text: string): boolean => OWN_REFERRAL.test(text);

/** Whose number is asked for: a position on the list, a name, or nothing in particular ("call the shelter"). */
function readPhone(text: string): RulesQuestion | null {
  const call = CALL.exec(text);
  if ((!call && !PHONE.test(text)) || OWN_PHONE.test(text)) return null;
  const target = call ? call[1]
    : /\b(?:number|phone|telephone|numero|telefono|telefonico|contacto) (?:for|of|to|at|del?|en|para|al?) (?!telefono\b|contacto\b)(.+)$/.exec(text)?.[1]
      ?? /^(?:the |whats the |whats |what is the |what is |give me the |give me |cual es el )?(.+?) (?:phone|telephone|contact|cell)\b/.exec(text)?.[1]
      ?? '';
  const pos = target.match(POSITION);
  if (pos) {
    const word = pos[1] ?? pos[2];
    const n = ORD.get(word) ?? tableRecognizer.number(word);
    const partOfName = pos[2] !== undefined && pos[0].trim() === word && ordinalInName(target, pos.index!, word, /(?!)/);
    if (!partOfName && n) return { rule: 'phone', position: n };
  }
  const words = target.split(' ').filter((w) => w && !GENERIC.has(w) && !/^(?:phone|telephone|number|contact|telefono|numero|line|front|desk)$/.test(w));
  return words.some((w) => w.length >= 3) ? { rule: 'phone', name: words.join(' ') } : { rule: 'phone' };
}

/** The rule a sentence asks about and how it refers to a shelter, or null when it is not a rules question. */
export function readRulesQuestion(raw: string): RulesQuestion | null {
  const text = plain(raw);
  if (!text || text.split(' ').length < 2) return null;
  if (SEARCH.test(text)) return null;
  // "is my referral accepted" is about the user's own request, never about a shelter's rule
  if (aboutOwnReferral(text)) return null;
  const phone = readPhone(text);
  if (phone) return phone;
  if (!ASKS.test(text) && !SHORT.test(text) && !/[?¿]/.test(raw)) return null;
  let hit = PATTERNS.find(([, rx]) => rx.test(text));
  if (SERVICE_ANIMAL.test(text) && (!hit || hit[0] === 'pets')) {
    if (!MAY_COME.test(text)) return null;
    hit = ['serviceAnimal', SERVICE_ANIMAL];
  }
  if (!hit) return null;
  const pos = text.match(POSITION);
  if (pos) {
    const word = pos[1] ?? pos[2];
    const n = ORD.get(word) ?? tableRecognizer.number(word);
    const partOfName = pos[2] !== undefined && pos[0].trim() === word && ordinalInName(text, pos.index!, word, hit[1]);
    const spelled = partOfName ? nameIn(text, hit[1]) : undefined;
    if (spelled) return { rule: hit[0], name: spelled };
    if (n !== null && n !== undefined && n >= 1) return { rule: hit[0], position: n };
  }
  // "politica de mascotas de Oak Commons": what follows the rule is the shelter
  const tail = SHORT.exec(text)?.[1].split(' ').filter((w) => !GENERIC.has(w) && !/^\d+$/.test(w)) ?? [];
  const name = nameIn(text, hit[1]) ?? (tail.some((w) => w.length >= 3) ? tail.join(' ') : undefined);
  return name ? { rule: hit[0], name } : { rule: hit[0] };
}

const SURGE_WORD = '(?:white flag|code blue|code purple|cold weather (?:shelter|night|alert|emergency)|weather emergency|surge|bandera blanca|codigo azul|codigo morado|emergencia (?:de |por )?(?:frio|clima|invierno|calor)|refugio (?:de|por) (?:frio|clima frio|invierno)|emergencia de refugios?|emergencia activa|activa (?:la|una|alguna) emergencia)';
// Only filler may stand between the question words and the surge words: "is Oak House in the surge" is not this question.
const FILL = '(?:(?:it|this|that|tonight|today|now|currently|still|a|an|the|there|any|we|in|under|on|going to be|el|la|un|una|esta noche|hoy|ahora|todavia|algun|alguna|en|bajo) )*';
const SURGE_ASK = new RegExp([
  `^(?:is|are|do we have|have we got|will there be|whats|what is) ${FILL}${SURGE_WORD}(?: night| alert| status)?(?: (?:on|active|activated|in effect|open|happening|called|declared|tonight|today|now|right now|here|still on))*$`,
  `^(?:es|hay|esta|estamos|tenemos|sigue|se activo|activaron) ${FILL}(?:activa |activo |en )?${SURGE_WORD}(?: (?:activa|activo|activada|esta noche|hoy|ahora|aqui|todavia))*$`,
  `^${SURGE_WORD}(?: night)? (?:tonight|today|now|on|active|in effect|status|esta noche|hoy|ahora|activa|activo)$`,
].join('|'));
const SURGE_SEARCH = /\b(?:beds?|bed|shelters? (?:for|with|that)|for an?|camas?|para (?:un|una))\b/;
// starting or ending one is a command, read elsewhere
const SURGE_COMMAND = /^(?:start|begin|activate|declare|open|end|stop|close|deactivate|turn (?:on|off)|inicia|iniciar|activa|activar|declara|declarar|termina|terminar|desactiva|desactivar|cierra|cerrar)\b/;

/** "Is tonight a White Flag night?": a question about whether a surge is on, not a search and not a command. */
export function isSurgeQuestion(raw: string): boolean {
  const text = plain(raw);
  if (!text || SURGE_SEARCH.test(text) || SURGE_COMMAND.test(text)) return false;
  return SURGE_ASK.test(text);
}

export interface SurgeRow { status: string; reason?: string | null; activatedAt?: string | null; scheduledEnd?: string | null }
export interface SurgeNow { reason: string; activatedAt: string; scheduledEnd?: string }

/**
 * The surge that is on at `nowMs`, or null. A surge whose planned end has passed is not on, even while
 * its status still says active: the job that closes it runs once a minute (D8).
 */
export function surgeOnNow(rows: readonly SurgeRow[], nowMs: number): SurgeNow | null {
  for (const r of rows) {
    if (r.status !== 'ACTIVE') continue;
    const end = r.scheduledEnd ? new Date(r.scheduledEnd).getTime() : NaN;
    if (r.scheduledEnd && !Number.isNaN(end) && end <= nowMs) continue;
    return { reason: r.reason ?? '', activatedAt: r.activatedAt ?? '', ...(r.scheduledEnd ? { scheduledEnd: r.scheduledEnd } : {}) };
  }
  return null;
}
