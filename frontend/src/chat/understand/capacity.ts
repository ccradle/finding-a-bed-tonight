/**
 * Capacity changes in everyday words (chat-capacity-and-surge D2): total beds and temporary (overflow) beds.
 * Strict patterns over the folded sentence. A change must name what it changes: "we now have 60 beds",
 * "add 10 beds", "set overflow to 15". A bare "we have 60 beds" is asked back, never guessed.
 * The reader only says what was stated; limits are checked once the shelter's counts are loaded.
 */
import { prepare } from './words';
import { tableRecognizer } from '../parser/recognizers';

export type CapacityReport =
  | { kind: 'total'; n: number }
  | { kind: 'totalDelta'; n: number }
  | { kind: 'overflow'; n: number }
  /** a number of beds with nothing that says total, open or occupied */
  | { kind: 'bare'; n: number };

const N = '(\\d{1,3}|[a-z]+)';
const WE = '(?:we|i)';
const TOTAL = '(?:total|capacity|total beds|total capacity|bed count|number of beds|bed total)';
const TOTAL_ES = '(?:el total|la capacidad|el total de camas|el numero de camas|la capacidad total)';
const OVER = '(?:overflow|overflow beds|overflow cots|temporary beds|surge beds|emergency beds|emergency cots|extra cots|cots|mats)';
const OVER_ES = '(?:camas temporales|camas de desborde|camas de desbordamiento|camas de emergencia|camas de overflow|camas extra|catres de emergencia|catres|colchonetas|el desborde|el overflow|overflow)';
const SET = '(?:set|change|update|put|raise|lower|increase|reduce|make|move|bump|bring)';
const SET_ES = '(?:pon|poner|ponga|cambia|cambiar|cambie|actualiza|actualizar|actualice|sube|subir|suba|baja|bajar|baje)';
const UP = '(?:raise|increase|bump|bring up|up)';
const DOWN = '(?:lower|reduce|decrease|drop|cut|bring down)';
// where the temporary beds are: "20 mats down in the gym"
const WHERE = '(?: (?:down|out|up|set up|in|at|on|for|en|como|para) .+)?';

/** [what it changes, sign for a change by an amount, pattern]. Leading "please" and trailing "now" are removed first. */
const PATTERNS: Array<[CapacityReport['kind'], number, RegExp]> = [
  // total, stated
  ['total', 0, new RegExp(`^${WE} (?:now|currently) have ${N} (?:total )?beds(?: total| in total| now)?$`)],
  ['total', 0, new RegExp(`^(?:we have|weve got|we ve got) ${N} (?:total beds|beds total|beds in total|beds now)$`)],
  ['total', 0, new RegExp(`^${SET} (?:the |our )?${TOTAL}(?: up| down)? (?:to|at) ${N}(?: beds)?$`)],
  ['total', 0, new RegExp(`^(?:the |our )?${TOTAL} (?:is|is now|are|are now|should be|shoud be|needs to be|went to|goes to) ${N}(?: beds)?(?: not \\d{1,3})?$`)],
  ['total', 0, new RegExp(`^ahora (?:tenemos|hay) ${N} camas(?: en total)?$`)],
  ['total', 0, new RegExp(`^tenemos ${N} camas (?:en total|ahora)$`)],
  ['total', 0, new RegExp(`^${SET_ES} ${TOTAL_ES} (?:a|en) ${N}(?: camas)?$`)],
  ['total', 0, new RegExp(`^${TOTAL_ES} (?:es|ahora es|es ahora|debe ser|tiene que ser) (?:de )?${N}(?: camas)?(?: no \\d{1,3})?$`)],
  // total, more or fewer
  ['totalDelta', 1, new RegExp(`^(?:add|adding|we added|we are adding|were adding|we opened|we set up|we brought in) ${N} (?:more |new |extra |additional )?beds(?: to (?:the |our )?${TOTAL})?$`)],
  ['totalDelta', 1, new RegExp(`^(?:we have|weve got|we ve got|we got|got|we gained|gained) ${N} (?:more|new|extra|additional) beds$`)],
  ['totalDelta', -1, new RegExp(`^(?:remove|take away|take out|we removed|removed|we lost|lost|we closed|closed|we took out|took out|we are down|were down|down) ${N} beds(?: from (?:the |our )?${TOTAL})?(?: (?:to|because of|due to|after) .+)?$`)],
  ['totalDelta', -1, new RegExp(`^(?:we have|weve got|we ve got) ${N} (?:fewer|less) beds$`)],
  ['totalDelta', 1, new RegExp(`^${UP} (?:the |our )?${TOTAL} by ${N}(?: beds)?$`)],
  ['totalDelta', -1, new RegExp(`^${DOWN} (?:the |our )?${TOTAL} by ${N}(?: beds)?$`)],
  ['totalDelta', 1, new RegExp(`^(?:the |our )?${TOTAL} (?:went up|is up|goes up|rose|grew|increased) (?:by )?${N}(?: beds)?$`)],
  ['totalDelta', -1, new RegExp(`^(?:the |our )?${TOTAL} (?:went down|is down|goes down|dropped|fell|decreased) (?:by )?${N}(?: beds)?$`)],
  ['totalDelta', 1, new RegExp(`^(?:agrega|agregar|agregue|anade|anadir|suma|sumar|sume|agregamos|anadimos|abrimos|pusimos) ${N} camas(?: mas| nuevas| adicionales)?(?: (?:a la capacidad|al total))?$`)],
  ['totalDelta', 1, new RegExp(`^(?:tenemos|nos llegaron|llegaron|recibimos) ${N} camas (?:mas|nuevas|adicionales)$`)],
  ['totalDelta', -1, new RegExp(`^(?:quita|quitar|quite|quitamos|perdimos|cerramos|elimina|eliminar|resta|restar) ${N} camas(?: (?:de la capacidad|del total))?$`)],
  ['totalDelta', -1, new RegExp(`^tenemos ${N} camas menos$`)],
  ['totalDelta', 1, new RegExp(`^(?:suma|sumar|sume|agrega|agregar) ${N} (?:al total|a la capacidad)$`)],
  ['totalDelta', -1, new RegExp(`^(?:resta|restar|reste|quita|quitar) ${N} (?:al total|del total|a la capacidad|de la capacidad)$`)],
  ['totalDelta', 1, new RegExp(`^${TOTAL_ES} (?:subio|aumento) (?:en )?${N}(?: camas)?$`)],
  ['totalDelta', -1, new RegExp(`^${TOTAL_ES} (?:bajo|disminuyo) (?:en )?${N}(?: camas)?$`)],
  // temporary beds
  ['overflow', 0, new RegExp(`^${SET} (?:the |our )?${OVER}(?: count)? (?:(?:to|at) )?${N}$`)],
  ['overflow', 0, new RegExp(`^(?:the |our )?${OVER} (?:is|is now|are|are now|is at|are at|to|at|set up|out|down)? ?${N}$`)],
  ['overflow', 0, new RegExp(`^(?:we have|weve got|we ve got|we put out|we set up|we set out|we opened|put out|set up|putting out|setting up|setting out|opening|we are putting out|were putting out|we are setting up|were setting up) ${N} ${OVER}${WHERE}$`)],
  ['overflow', 0, new RegExp(`^${SET_ES} (?:las |los )?${OVER_ES} (?:a|en) ${N}$`)],
  ['overflow', 0, new RegExp(`^(?:las |los )?${OVER_ES} (?:en|a|son|ahora son|es|estan en|puestos|puestas|listos|listas) ${N}$`)],
  ['overflow', 0, new RegExp(`^(?:tenemos|pusimos|ponemos|pondremos|vamos a poner|abrimos|sacamos|pon|poner|ponga) ${N} ${OVER_ES}${WHERE}$`)],
  // a number of beds and nothing else
  ['bare', 0, new RegExp(`^(?:(?:we have|weve got|we ve got|we got|there are|tenemos|hay|aqui hay|aca hay) )?${N} (?:beds|camas)(?: here| aqui| aca)?$`)],
];

// Words around a request that say nothing about it. Removed before matching, so that "pls set overflow to 8 now"
// is read like "set overflow to 8".
const LEAD = /^(?:(?:please|pls|plz|hey|hi|ok|okay|so|can you|can u|could you|could u|would you|we need to|i need to|need to|lets|let s|i want to|we want to|por favor|porfa|favor de|me puede|me puedes|puede|puedes|podria|podrias|hay que|necesitamos|necesito|quiero|queremos|oye|hola) )+/;
const POLITE = /(?: (?:please|pls|plz|thanks|thank you|por favor|porfa|gracias))+$/;
// "tonight" and "now" around a count say when, which chat does not need. In a surge request they are the end time
// or part of it, so they are removed only for counts. "ahora tenemos" ("we now have") is wording, not a time.
const WHEN_TRAIL = /(?: (?:now|right now|tonight|tonite|today|ahora|ahorita|hoy|esta noche))+$/;
const WHEN_LEAD = /^(?:(?:tonight|tonite|today|esta noche|hoy) )+/;
export function tidy(text: string, when = true): string {
  let out = text;
  for (let i = 0; i < 3; i++) {
    out = out.replace(LEAD, '').replace(POLITE, '');
    if (when) out = out.replace(WHEN_LEAD, '').replace(WHEN_TRAIL, '');
  }
  return out;
}

function clean(raw: string): string {
  return prepare(raw).replace(/'/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
    // one bed is read like several: "add 1 bed", "we lost a bed", "agrega una cama" ("bed count" and "bed total" are names)
    .replace(/\bbed\b(?! (?:count|total)\b)/g, 'beds').replace(/\bcama\b/g, 'camas').replace(/\b(cot|mat|catre|colchoneta)\b/g, '$1s');
}

// The number table also reads "no", "none", "a" and "an" as numbers. "we now have no beds" is far more likely
// "we are full" than "our total is zero", so a total or a temporary figure needs digits or a real number word;
// "add a bed" and "we lost a bed" stay.
const NOT_A_COUNT = /^(?:no|none|not|ningun|ninguna|ninguno|nada)$/;
const ARTICLE = /^(?:a|an|un|una)$/;

function single(text: string): CapacityReport | null {
  for (const [kind, sign, rx] of PATTERNS) {
    const m = text.match(rx);
    if (!m) continue;
    if (NOT_A_COUNT.test(m[1]) || (kind !== 'totalDelta' && ARTICLE.test(m[1]))) continue;
    const n = tableRecognizer.number(m[1]);
    if (n === null || n === undefined || n < 0 || n > 999) continue;
    if (kind === 'totalDelta') { if (n >= 1) return { kind, n: sign * n }; continue; }
    return { kind, n };
  }
  return null;
}

// ---- Signals (second reader). The patterns above know sentence shapes; staff use far more shapes than can be
// listed ("take 4 beds off our total", "temp beds should be 25"). When no shape fits, a clause is read by what
// it contains: exactly one figure, a subject (total, or temporary beds) and for a total a direction. Anything
// that looks like a question, a doubt, the past, or a report about people is left alone. The card still shows
// the old and new figure before anything is sent.
const Q_START = /^(?:who|what|whats|when|where|why|how|which|is|are|do|does|did|can i|can we|could we|should|will|would|may i|quien|quienes|que|cual|cuando|donde|como|por que|puedo|podemos|se puede|cuantas|cuantos|tenemos que)\b/;
const DOUBT = /\b(?:if|si|maybe|perhaps|not sure|used to|last week|last night|last month|last year|yesterday|earlier|before|ago|was|were|had|quizas|tal vez|ayer|anoche|antes|pasada|pasado|era|eran|tenia|teniamos|habia|hace)\b/;
// plans, other people's shelters, and supplies: remarks, not changes ("8 cots on backorder", "we might put out 10 mats")
const REMARK = /\b(?:might|may|could|would|deciding|decide|decided|whether|considering|thinking|planning|plan|plans|hoping|will let|depends|they|their|them|other shelter|another shelter|told|said|says|heard|order|ordered|ordering|backorder|ship|shipped|shipping|deliver|delivered|delivery|arrive|arrives|arriving|donated|donation|broken|broke|blankets?|sheets|pillows|next week|next month|next year|this weekend|tomorrow|pensando|planeando|a lo mejor|depende|todavia|dicen|dijo|dijeron|otro refugio|la iglesia|el condado|pedimos|pedido|pedir|llegan|llega|llegaran|faltan|falta|donaron|rotas?|rotos?|cobijas?|sabanas|almohadas|la proxima|el proximo|el otro|manana|el fin de semana)\b/;
const NEGATION = /\b(?:not|no|dont|cant|wont|never|nunca|tampoco|ningun|ninguna|sin)\b/;
// counts of people and of open or occupied beds belong to the count reader
const PEOPLE = /\b(?:people|persons?|guests?|clients?|residents?|folks|guys|men|women|families|family|kids|open|free|available|vacant|occupied|taken|filled|left|arrived|checked|personas?|huespedes|clientes?|residentes?|familias?|libres?|disponibles?|vacias?|ocupadas?|llegaron|salieron|entraron)\b/;
const OVER_W = /\b(?:overflow|cots?|mats?|temp beds|temporary beds|temporales|catres?|colchonetas?|desborde|emergency beds|surge beds|camas extra)\b/;
// ("permanent" is not here: "permanent supportive housing" is a kind of shelter people search for)
const TOTAL_W = /\b(?:total|capacity|capacidad|bed count)\b/;
// looking for a bed, or holding one, is never a capacity change
const SEEKING = /\b(?:look|looking|find|finding|search|searching|need|needs|hold|holding|reserve|show|near|busca|busco|buscar|buscando|necesito|necesita|necesitamos|reserva|reservar|aparta|apartar|muestra|cerca)\b/;
const PLUS = /\b(?:add|added|adding|more|plus|up|raise|raising|increase|increasing|bump|gained|sube|subir|subimos|suma|sumale|sumar|agrega|agregar|agregale|agregamos|aumenta|aumentar|mas)\b/;
const MINUS = /\b(?:take|taking|remove|removed|removing|lost|lose|losing|minus|down|lower|lowering|reduce|reducing|drop|cut|off|fewer|less|quita|quitale|quitar|resta|restale|restar|baja|bajar|bajale|perdimos|menos)\b/;
const BARE_ONLY = /^(?:(?:its|it s|it is|is|are|now|we|have|weve|got|there|here|theres|son|hay|tenemos|aqui|aca|ahora|ya|beds|camas|\d{1,3}) ?)+$/;

// A request is mostly made of words about beds, figures and changing them. A remark that happens to mention
// cots and a number ("12 cots in that hallway is too tight") is mostly about something else. The signal reader
// acts only when at most two words in the clause are outside this list; word lists of remarks never end, this does.
const KNOWN = new Set(`beds bed camas cama total capacity capacidad count overflow cots cot mats mat temp temporary temporales temporal catres catre
colchonetas colchoneta desborde emergency emergencia extra surge white flag code blue purple bandera blanca codigo azul bunks bunk literas
set put make change update raise lower increase reduce bump bring add added adding take taking remove removed lost lose got get have has do doing can
going go open opened opening out down up off on at to by is are be should needs need now more less fewer new another only just still
pon poner ponga ponlas ponlo deja dejalo sube subir baja bajar suma sumale sumalas agrega agregamos agregale quita quitale resta cambia cambiar actualiza
actualizar tenemos tener hay son es sacamos ponemos pusimos vamos llegaron nos nuevas nuevos mas menos al del de la el los las en por para que ya
we our the a an of in for i it its that this them us and so from with as my
tonight tonite today night weekend week thru through until till hoy noche esta este semana hasta
cold frio heat calor storm tormenta snow nieve ice hielo weather clima rain lluvia
room back front gym hall dorm floor wing cuarto sala gimnasio comedor piso refugio shelter here aqui`.split(/\s+/));
const strangers = (text: string): number => text.split(' ').filter((w) => w && !/^\d+$/.test(w) && !KNOWN.has(w)).length;

const BARE_HEAD = /^\d{1,3} (?:beds?|camas?)\b/;

function signal(text: string): CapacityReport | null {
  if (SEEKING.test(text) || DOUBT.test(text) || REMARK.test(text) || / (?:for|para) /.test(text) && BARE_HEAD.test(text)) return null;
  if (Q_START.test(text)) return null;
  // "32 now not 40", "ya no es 40 es 36": the figure that stands is kept, the corrected one dropped
  let t = text.replace(/\b(\d{1,3})((?: (?:now|beds|camas|ahora))*) (?:not|no|instead of|en vez de|en lugar de) \d{1,3}\b/, '$1$2')
    .replace(/\b(?:ya )?no (?:es|son|eran?) (?:de )?\d{1,3}(?: camas)?(?: sino| ahora)? (?:(?:es|son) )?(?:de )?(\d{1,3})\b/, 'es $1');
  if (NEGATION.test(t)) return null;
  const figures = t.match(/\b\d{1,3}\b/g) ?? [];
  if (figures.length !== 1 || /\b\d{4,}\b/.test(t)) return null;
  const n = Number(figures[0]);
  const beds = /\b(?:beds?|camas?)\b/.test(t);
  if (BARE_ONLY.test(t) && beds) return { kind: 'bare', n };
  if (PEOPLE.test(t)) return null;
  const over = OVER_W.test(t), total = TOTAL_W.test(t);
  if (!(over || total) || (over && total) || strangers(t) > 2) return null;
  if (over) return { kind: 'overflow', n };
  // "to 75", "is 32", "a 28", "es de 36": the new total. Otherwise a direction word makes it more or fewer.
  t = t.replace(/\b(?:beds?|camas?)\b/g, '').replace(/\s+/g, ' ').trim();
  const stated = new RegExp(`\\b(?:to|at|is|be|now|a|en|es|son|ser|queda en|quedan en)(?: de)? ${n}\\b`).test(t);
  const up = PLUS.test(t), down = MINUS.test(t);
  if (stated && !/\b(?:up|down) (?:by )?\d/.test(t)) return { kind: 'total', n };
  if (up && down) return null;
  if (up || down) return n >= 1 ? { kind: 'totalDelta', n: up ? n : -n } : null;
  // nothing says how: the figure must stand right beside the word ("capacity 52", "52 total")
  const beside = new RegExp(`\\b(?:total|capacity|capacidad|bed count)(?: de)? ${n}\\b|\\b${n} (?:total|en total)\\b`).test(t);
  return beside ? { kind: 'total', n } : null;
}

/** One clause: the change, and the group when the clause names one ("... for families", "total beds for families to 24"). */
function clause(text: string): { report: CapacityReport; group?: string } | null {
  const whole = single(text);
  if (whole) return { report: whole };
  const end = text.match(/^(.+?) (?:for|para) (?:the |our |los |las |el |la )?(.+)$/);
  const head = end ? single(end[1]) : null;
  // "2 beds for a family of 4" is someone looking for beds: a bare number of beds never takes a group
  if (head && end) return head.kind === 'bare' ? null : { report: head, group: end[2] };
  // the group in the middle, before the figure: the shortest group that leaves a sentence chat reads
  const fig = text.match(/^(.+) ((?:to|at|a|en) (?:\d{1,3}|[a-z]+))$/);
  if (!fig) { const read = signal(text); return read ? { report: read } : null; }
  const marks = [...fig[1].matchAll(/ (?:for|para|de|del|of) (?:the |our |los |las |el |la )?/g)];
  for (const m of marks.reverse()) {
    const report = single(`${fig[1].slice(0, m.index)} ${fig[2]}`);
    if (report) return { report, group: fig[1].slice((m.index ?? 0) + m[0].length) };
  }
  const read = signal(text);
  return read ? { report: read } : null;
}

/**
 * A capacity change, with the group when the sentence names one ("add 10 beds for families"). The caller
 * resolves the group; an unknown one means no match. A sentence may carry an explanation ("lost 5 beds, the
 * back room is closed"): it is read clause by clause, and two clauses that state different changes are not read.
 */
export function readCapacityReport(raw: string): { report: CapacityReport; group?: string } | null {
  // a question is never a change ("do we have 60 beds?"); a polite request with a question mark is still a request
  if (/[?¿]/.test(raw) && !/^\s*¿?\s*(?:can|could|would) (?:you|u)\b|^\s*¿?\s*(?:me puedes?|puedes|podrias?|puede)\b/i.test(raw)) return null;
  // a minus sign before the number, or "minus" / "negative": never a count. Cleaning the text would drop the sign.
  if (/[-\u2212\u2013\u2014]\s*\d/.test(raw) || /\b(?:minus|negative|negativo|negativa)\b/i.test(raw)) return null;
  const parts = raw.replace(/\b(we|they|you)['\u2019]re\b/gi, '$1 are').split(/[,;?¿]|\s(?:so|because|since|porque|asi que|así que|ya que)\s/i).map((part) => tidy(clean(part))).filter(Boolean);
  if (parts.length < 2) return parts.length === 1 ? clause(parts[0]) : null;
  const found = parts.map(clause).filter((c): c is NonNullable<typeof c> => c !== null);
  if (found.length === 0) {
    // "no more overflow, cots are put away, set it to 0": the figure in one clause, what it is in another
    const it = parts.map((part) => part.match(/^(?:(?:set|put|make|leave) (?:it|that|them) (?:to|at)|(?:pon|deja)(?:lo|la|los|las) en) (\d{1,3})$/)).find(Boolean);
    const others = parts.join(' ');
    if (!it || (others.match(/\b\d{1,3}\b/g) ?? []).length !== 1 || Q_START.test(parts[0]) || DOUBT.test(others) || REMARK.test(others)) return null;
    const over = OVER_W.test(others) || /\b(?:camas de emergencia)\b/.test(others), total = TOTAL_W.test(others);
    return over === total ? null : { report: { kind: over ? 'overflow' : 'total', n: Number(it[1]) } };
  }
  const same = found.every((c) => c.report.kind === found[0].report.kind && c.report.n === found[0].report.n && c.group === found[0].group);
  return same ? found[0] : null;
}
