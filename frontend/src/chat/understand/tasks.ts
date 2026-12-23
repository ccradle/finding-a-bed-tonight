/**
 * Everyday questions that are answered by one read (chat-task-coverage 2.6 to 2.8): the state of one's own
 * referral, past holds, a shelter's current counts, which shelters have not reported, and how full it is.
 * Strict patterns over the folded sentence, in English and Spanish. A sentence that names a group of people
 * or a need is left to the bed search. Nothing here reads shelter data.
 */
import { plain } from './rules';

/** Admin pages chat links to and never acts on (3.3). The value is the tab named in the page address. */
export type AdminTab = 'users' | 'shelters' | 'dvEscalations' | 'analytics' | 'hmisExport';

export type EverydayTask =
  | { kind: 'confirmHold'; arrived: boolean } | { kind: 'holdNote' } | { kind: 'stillRight' } | { kind: 'requestReferral' } | { kind: 'holdArrived' }
  /** the whole shelter stops or starts taking new guests */
  | { kind: 'intake'; accepting: boolean }
  | { kind: 'unmet' } | { kind: 'waitingReferrals' } | { kind: 'stuckHolds' } | { kind: 'adminTab'; tab: AdminTab }
  | { kind: 'referralStatus' } | { kind: 'pastHolds' } | { kind: 'notUpdated' }
  /** `shelter`: what was typed after "at"; compared with the user's own shelters only */
  | { kind: 'counts'; shelter?: string }
  /** "how many beds do we have open", "how full are we": one shelter for a coordinator, the CoC for its admin */
  | { kind: 'howFull' };

const NOW = '(?: (?:right now|now|tonight|today|currently|at the moment|esta noche|hoy|ahora|ahorita|en este momento))*';
const REFERRAL = '(?:(?:dv )?referrals?|screening requests?|referencias?|solicitud(?:es)?(?: de (?:evaluacion|referencia))?)';
const MINE = '(?:my|our|mis?|nuestras?|la|las|el)';

const REFERRAL_STATUS = [
  new RegExp(`\\b(?:status|update|news|word|estado|estatus|noticias?|respuesta)\\b.*\\b(?:my|our|mis?|nuestras?) ${REFERRAL}\\b`),
  new RegExp(`\\b(?:did|have|has|do)\\b.*\\b(?:accept|accepted|approve|approved|reject|rejected|deny|denied|see|seen|get|got|review|reviewed|respond|responded|answer|answered)\\b.*\\b(?:my|our) ${REFERRAL}\\b`),
  new RegExp(`\\b(?:is|are|was|were|has|have|whats|what is|what|where|hows|how is|how are)\\b.*\\b(?:my|our) ${REFERRAL}\\b(?: (?:been |still |yet )?(?:accepted|approved|rejected|denied|pending|going|at|doing|coming along|waiting|expired|reviewed|seen|yet))*$`),
  new RegExp(`\\b(?:como (?:va|van|esta|estan)|que (?:paso|pasa) con|en que (?:va|quedo)|donde esta) ${MINE} ${REFERRAL}\\b`),
  new RegExp(`\\b(?:aceptaron|acepto|aprobaron|rechazaron|respondieron|contestaron|revisaron|vieron|fue (?:aceptada|aprobada|rechazada))\\b.*\\b(?:mis?|nuestras?) ${REFERRAL}\\b`),
];

/** Asking to make a screening request. "My referral" (its status) and "is a referral required" are other questions. */
const REFERRAL_REQUEST = [
  new RegExp(`^(?:please |i need to |i want to |i would like to |i d like to |can i |how do i |we need to |quiero |necesito |puedo |como |como puedo |quisiera )*(?:request|send|make|start|submit|create|file|open|solicitar|enviar|pedir|hacer|iniciar|mandar|crear) (?:a |an |una |another |otra |new |nueva )*(?:dv |domestic violence )?(?:${REFERRAL}|screening|evaluacion)(?: (?:de|por|for) (?:violencia domestica|dv|domestic violence))?$`),
  /^(?:i |we )?need (?:a |an )(?:dv |domestic violence )(?:referral|screening request)$|^necesit(?:o|amos) una (?:referencia|solicitud de evaluacion) de violencia domestica$/,
];

const PAST_HOLDS = [
  /\b(?:past|old|previous|earlier|expired|cancelled|canceled|recent) (?:holds?|reservations?)\b|\b(?:hold|reservation) history\b|\bhistory of (?:my )?(?:holds|reservations)\b/,
  /\breserv(?:as?|aciones|acion) (?:anteriores|pasadas?|viejas?|previas?|antiguas?|vencidas?|canceladas?|expiradas?)\b|\bhistorial de (?:mis )?reservas\b/,
];

const COUNT_WORD = '(?:bed )?(?:counts?|numbers|bed numbers)';
const CONTEOS = '(?:conteos?|numeros|cuentas?)';
const AT = '(?: (?:at|for|en|de|para) (?!(?:tonight|today|now)\\b)(.+?))?';
const COUNTS = [
  new RegExp(`^(?:please )?(?:what are|whats|what is|show(?: me)?|see|check|tell me|give me) (?:my |our |the )?(?:current |latest |last |reported )*${COUNT_WORD}${AT}${NOW}$`),
  new RegExp(`^(?:my|our) (?:current |latest )*${COUNT_WORD}${NOW}$|^current ${COUNT_WORD}${AT}${NOW}$`),
  new RegExp(`^(?:cuales son|muestra(?:me)?|ver|dime|dame|como estan) (?:mis |nuestros |los |las )?(?:ultimos )?${CONTEOS}(?: actuales| de camas)*${AT}${NOW}$|^(?:mis|nuestros) ${CONTEOS}(?: actuales)?${NOW}$`),
  new RegExp(`^(?:when (?:did|was|were)|whats the last time|how long (?:ago|since)) .*\\b(?:updated?|report(?:ed)?|change[d]?|submit(?:ted)?|sent?)\\b.*\\b${COUNT_WORD}\\b(?: last)?$|^when was (?:my|our|the) last (?:update|count|report)$|^when did (?:i|we) last (?:update|report)$`),
  new RegExp(`^cuando (?:fue|actualice|actualizamos|reporte|reportamos|cambie)\\b.*\\b(?:${CONTEOS}|actualizacion|reporte|ultima vez)\\b.*$`),
];

const HOW_FULL = [
  new RegExp(`^(?:so )?how (?:full|busy) (?:are we|is it|are the shelters|are shelters|is everyone|is the coc)${NOW}$`),
  new RegExp(`^how many (?:open |free |empty )?beds (?:do we have|have we got|are we showing)(?: (?:open|free|available|left|empty))?${NOW}$`),
  new RegExp(`^(?:que tan (?:llenos|ocupados)|como de llenos) (?:estamos|estan los refugios|estan)${NOW}$`),
  new RegExp(`^cuantas camas (?:(?:libres|abiertas|disponibles) )?tenemos(?: (?:libres|abiertas|disponibles))?${NOW}$`),
];

const WHO = '(?:which|what|who|whos|any|show(?: me)?|list)';
const NOT_DONE = '(?:hasnt|havent|has not|have not|didnt|did not|not|isnt|arent)';
const NOT_UPDATED = [
  new RegExp(`^${WHO}\\b(?: (?:of|the|our|shelters?|ones?|places?))* ${NOT_DONE}(?: been| yet)? (?:updated?|updating|report(?:ed|ing)?|checked in|submitted|sent)(?: (?:their|its|any|a|in))*(?: (?:counts?|numbers|beds))?(?: yet)?${NOW}$`),
  new RegExp(`^${WHO}\\b(?: (?:shelters?|ones?|counts?|are|is|have|has|with|the|our))* (?:old|stale|outdated|out of date|overdue|late)(?: (?:counts?|numbers|reporting|updating))?${NOW}$`),
  new RegExp(`^(?:que|cuales|quien|quienes|muestra(?:me)?|ver)\\b(?: (?:refugios?|albergues?|los|las|de|que))* no (?:ha|han|hayan) (?:actualizado|reportado|informado|enviado)(?: (?:sus?|los|el))?(?: (?:conteos?|numeros|camas|reporte))?${NOW}$`),
  new RegExp(`^(?:que|cuales|muestra(?:me)?|ver)\\b(?: (?:refugios?|albergues?|los|tienen|con))* conteos (?:viejos|antiguos|atrasados|desactualizados)${NOW}$`),
];

// "I could not find a bed": said about a search that is over. "I can't find a bed" may be a request, so it is not here.
const UNMET = [
  /^(?:sorry )?(?:there (?:are|is|were|was) )?(?:no|not any) (?:open |free )?beds? (?:anywhere|at all)\b/,
  /^(?:i|we) (?:could not|couldnt|did not|didnt) (?:find|get|place) (?:him |her |them |us )?(?:a |any |an )?(?:open )?(?:beds?|shelter|anything)\b/,
  /^(?:log|record|report) (?:that )?(?:there (?:are|were) )?no beds?\b/,
  /^no (?:hay|habia|hubo) camas? (?:libres? |disponibles? )?en (?:ningun(?:a)? (?:lado|lugar|parte|sitio|refugio)|ninguna)\b/,
  /^no (?:pude|pudimos|logre|logramos) (?:encontrar|conseguir|hallar) (?:una |ninguna )?(?:camas?|refugio|lugar)\b|^no (?:encontre|encontramos|consegui|conseguimos) (?:una |ninguna )?camas?\b/,
];

const WAITING_REFERRALS = [
  new RegExp(`^(?:(?:are there |do (?:we|i) have |is there |show(?: me)? |any |the |new |how many |a )+)(?:waiting |pending |new |open )*${REFERRAL}(?: (?:are |is )?(?:waiting|pending|to (?:review|screen|answer)|in|there|for (?:us|me|my shelter|review)))*${NOW}$`),
  new RegExp(`^(?:accept|review|reject|decline|answer|screen|open|see) (?:the |a |this |that |any |pending |waiting |new )*${REFERRAL}${NOW}$`),
  new RegExp(`^(?:pending|waiting) ${REFERRAL}$`),
  new RegExp(`^(?:hay|tenemos|tengo|ver|muestra(?:me)?|cuantas|cuantos) (?:hay |tenemos |las |los |alguna |algunas |nuevas |alguna )*${REFERRAL}(?: (?:pendientes?|nuevas?|esperando|en espera|por revisar|hay|tenemos))*${NOW}$`),
  new RegExp(`^(?:aceptar|acepta|revisar|rechazar|responder|contestar) (?:la |las |una |esta |esa )*${REFERRAL}(?: pendientes?)?${NOW}$|^${REFERRAL} pendientes?$`),
];

const HOLD_WORD = '(?:holds?|reservations?|reservas?|reservaciones|reservacion)';
/** The user's own hold is used. "3 people arrived" and "a family arrived" are count reports and never match. */
/** Said at a shelter's desk about someone else's hold: the sentence names the hold. */
const HOLD_ARRIVED = [
  new RegExp(`^(?:the |a |our |that )?(?:person|client|guest|man|woman|family|one) (?:with|who has|on|for) (?:the |a |that )?${HOLD_WORD} (?:has |have |just |is |are |finally |already )*(?:arrived|here|checked in|showed up|got here|made it)(?: now)?$`),
  new RegExp(`^(?:ya )?llego (?:la|el) (?:persona|cliente|clienta|huesped) (?:de|con) la ${HOLD_WORD}$|^(?:la|el) (?:persona|cliente|clienta|huesped) (?:de|con) la ${HOLD_WORD} (?:ya )?(?:llego|esta aqui)$`),
];
const CONFIRM_HOLD = new RegExp(`^(?:please |por favor |i want to |i need to |quiero |necesito )?(?:confirm|confirmar|confirma) (?:my |the |our |mi |la |nuestra )?(?:${HOLD_WORD}|arrival|llegada)$`);
const WHO_ARRIVED = '(?:(?:my|the|our) (?:client|guest|person)|he|she|they)';
const ARRIVED = [
  new RegExp(`^${WHO_ARRIVED} (?:has |have |just |is |are |finally |already )*(?:arrived|checked in|got there|made it|got in|is there|there now|here now|showed up)(?: (?:at the shelter|safely|ok|okay|now|already))*$`),
  /^(?:ya )?(?:llego|se registro|esta alli|esta ahi) (?:ya )?(?:el|la|mi) (?:cliente|clienta|persona|huesped)(?: (?:al refugio|bien|ya))*$|^(?:el|la|mi) (?:cliente|clienta|persona|huesped) (?:ya )?(?:llego|se registro|esta alli)(?: (?:al refugio|bien|ya))*$|^ya llego$/,
];
const HOLD_NOTE = [
  new RegExp(`^(?:please |can i |how do i |i want to |i need to )?(?:add|put|leave|write|include|edit|change) (?:a |the |my |another )?notes?(?: (?:to|on|for|with|about) (?:my |the |this |a )?${HOLD_WORD})?$`),
  new RegExp(`^(?:por favor |puedo |como |quiero |necesito )?(?:agregar|agrega|anadir|poner|pon|dejar|escribir|cambiar) (?:una |la |otra )?notas?(?: (?:a|en|para|de) (?:mi |la |esta |una )?${HOLD_WORD})?$`),
];
const STILL_RIGHT = [
  new RegExp(`^(?:yes )?(?:my |our |the |all |all the )*(?:${COUNT_WORD}|beds?|everything) (?:are|is|is all|are all|look|looks) (?:still )?(?:right|correct|accurate|the same|good|ok|okay|up to date|unchanged|current)${NOW}$`),
  new RegExp(`^(?:nothing|no(?:thing)? has|no change|no changes|same numbers|same counts)(?: has| is)?(?: changed| different| new)?(?: (?:since|from) (?:yesterday|last night|this morning|the last report|then))?${NOW}$`),
  new RegExp(`^(?:los |mis |nuestros |todos los )*${CONTEOS} (?:siguen|estan|son|continuan) (?:siendo |todavia |aun )?(?:igual(?:es)?|bien|correctos?|los mismos|al dia|sin cambios?)${NOW}$`),
  new RegExp(`^no (?:ha cambiado|cambio|hay|hubo) (?:nada|cambios?)${NOW}$|^nada (?:ha cambiado|cambio)${NOW}$|^sin cambios?${NOW}$|^todo (?:sigue )?igual${NOW}$`),
];

const WE = '(?:we are|we re|were|we|the shelter is|shelter is|our shelter is)';
const GUESTS = '(?:new )?(?:guests?|people|clients?|intakes?|arrivals?|admissions?|anyone|anybody)';
const HUESPEDES = '(?:a )?(?:nuevos |mas )?(?:huespedes|personas|clientes|ingresos|gente|nadie)';
const INTAKE_STOP = [
  new RegExp(`^(?:please |${WE} |i want to |i need to |we need to |lets )*(?:stop|pause|halt|quit|done) (?:accepting|taking|admitting) ${GUESTS}${NOW}$`),
  new RegExp(`^${WE} (?:not|no longer) (?:accepting|taking|admitting) ${GUESTS}${NOW}$`),
  new RegExp(`^${WE} closed(?: (?:for (?:the night|today|now|intake|new guests)|to new guests))?${NOW}$`),
  new RegExp(`^(?:please )?(?:close|pause|stop) (?:the |our )?intake${NOW}$|^no more ${GUESTS}${NOW}$`),
  new RegExp(`^(?:por favor |quiero |necesito |necesitamos |vamos a )*(?:dejar|dejemos|parar|pausar) de (?:aceptar|recibir|admitir) ${HUESPEDES}${NOW}$`),
  new RegExp(`^(?:ya )?no (?:estamos )?(?:aceptamos|recibimos|admitimos|aceptando|recibiendo|admitiendo) ${HUESPEDES}${NOW}$`),
  new RegExp(`^(?:ya )?estamos cerrad[oa]s(?: (?:por (?:esta noche|hoy|ahora)|para nuevos huespedes))?${NOW}$|^(?:cerrar|pausar) (?:la )?(?:admision|entrada|recepcion)${NOW}$`),
];
const AGAIN = '(?: (?:again|back|once more|otra vez|de nuevo|nuevamente))';
const INTAKE_START = [
  new RegExp(`^(?:please |${WE} |i want to |we can |lets )*(?:start|resume|restart|begin|back to) (?:accepting|taking|admitting) ${GUESTS}${AGAIN}?${NOW}$`),
  new RegExp(`^${WE} (?:now )?(?:accepting|taking|admitting) ${GUESTS}${AGAIN}${NOW}$`),
  new RegExp(`^${WE} (?:open${AGAIN}|reopened|back open|open for (?:intake|new guests)${AGAIN}?)${NOW}$|^(?:please )?(?:reopen|resume|open)(?: (?:the |our )?(?:intake|shelter))?${AGAIN}?${NOW}$`),
  new RegExp(`^(?:ya )?(?:estamos )?(?:aceptando|recibiendo|admitiendo|aceptamos|recibimos) ${HUESPEDES}${AGAIN}${NOW}$`),
  new RegExp(`^(?:por favor |quiero |podemos |vamos a )*(?:volver a|empezar a|reanudar) (?:aceptar|recibir|admitir) ${HUESPEDES}${AGAIN}?${NOW}$`),
  new RegExp(`^(?:ya )?estamos abiert[oa]s${AGAIN}${NOW}$|^(?:reabrir|reanudar|abrir)(?: (?:la )?(?:admision|entrada|recepcion|el refugio))?${AGAIN}?${NOW}$`),
];

const STUCK_HOLDS = [/\b(?:stuck|overdue|orphaned|hung|frozen) (?:holds?|reservations?|beds?)\b/, /\b(?:reservas?|camas?) (?:atascadas?|atoradas?|trabadas?|pegadas?|bloqueadas?)\b/];

const A = '(?:a |an |the |another |new |this |that |some |my |our |someones |un |una |el |la |los |las |otro |otra |nuevo |nueva )*';
const ADD_EDIT = '(?:add|create|invite|make|set up|edit|update|change|remove|delete|deactivate|disable|reactivate|unlock|agregar|agrega|anadir|crear|crea|invitar|editar|cambiar|eliminar|borrar|quitar|desactivar|reactivar|desbloquear)';
/** One's own password is changed from the menu, not on the Users page. */
const OWN_PASSWORD = /\b(?:my|mi) (?:password|contrasena|clave)\b/;
const SURGE = /\b(?:surge|white flag|code (?:blue|purple)|cold weather|emergency|emergencia|bandera blanca|codigo|frio|clima)\b/;
const ADMIN_TABS: ReadonlyArray<readonly [AdminTab, readonly RegExp[]]> = [
  ['users', [
    new RegExp(`^(?:how do i |can i |i need to |como puedo |necesito |quiero )?${ADD_EDIT} ${A}(?:users?|accounts?|logins?|coordinators?|outreach workers?|usuari[oa]s?|cuentas?|coordinador(?:a|es)?)\\b`),
    /\b(?:reset|change|restablecer|restablece|reiniciar|cambiar) (?:a |the |an? |his |her |their |someones |users? |una |la |el |su )*(?:users? |coordinators? )?(?:password|contrasena|clave)\b/,
  ]],
  ['hmisExport', [/\bhmis\b.*\b(?:export|report|file|push)\b|\b(?:export|send|push|exportar|enviar)\b.*\bhmis\b/]],
  ['analytics', [/\b(?:hic|pit)\b.*\b(?:report|export|count|file|informe|reporte)\b|\b(?:report|export|download|informe|reporte|exportar|descargar)\b.*\b(?:hic|pit)\b/, /\b(?:utili[sz]ation|occupancy (?:rate|trend|report)s?|analytics|utilizacion|ocupacion (?:promedio|mensual|semanal)|analitica|estadisticas)\b/]],
  ['dvEscalations', [/^(?:show |see |open |view |any |the |are there |ver |mostrar |muestra |muestrame |hay |las |abrir )*(?:dv |pending |open )*(?:escalations?|escalated (?:referrals?|requests?)|escalaciones|escalamientos|(?:referencias?|solicitudes) escaladas?)(?: pendientes)?$/]],
  ['shelters', [
    new RegExp(`^(?:how do i |can i |i need to |como puedo |necesito |quiero )?${ADD_EDIT} ${A}(?:shelters?|refugios?|albergues?)\\b`),
    /^(?:please |por favor )?(?:deactivate|reactivate|desactivar|desactiva|reactivar|reactiva) \S/,
  ]],
];

const hits = (list: readonly RegExp[], text: string) => list.some((rx) => rx.test(text));

export function readEverydayTask(raw: string): EverydayTask | null {
  const text = plain(raw);
  if (!text) return null;
  if (hits(REFERRAL_STATUS, text)) return { kind: 'referralStatus' };
  if (hits(HOLD_ARRIVED, text)) return { kind: 'holdArrived' };
  if (CONFIRM_HOLD.test(text)) return { kind: 'confirmHold', arrived: false };
  if (hits(ARRIVED, text)) return { kind: 'confirmHold', arrived: true };
  if (hits(HOLD_NOTE, text)) return { kind: 'holdNote' };
  if (hits(REFERRAL_REQUEST, text)) return { kind: 'requestReferral' };
  if (hits(STILL_RIGHT, text)) return { kind: 'stillRight' };
  if (hits(INTAKE_STOP, text)) return { kind: 'intake', accepting: false };
  if (hits(INTAKE_START, text)) return { kind: 'intake', accepting: true };
  if (hits(UNMET, text)) return { kind: 'unmet' };
  if (hits(WAITING_REFERRALS, text)) return { kind: 'waitingReferrals' };
  if (hits(STUCK_HOLDS, text)) return { kind: 'stuckHolds' };
  if (hits(PAST_HOLDS, text)) return { kind: 'pastHolds' };
  if (hits(NOT_UPDATED, text)) return { kind: 'notUpdated' };
  if (hits(HOW_FULL, text)) return { kind: 'howFull' };
  for (const rx of COUNTS) {
    const m = rx.exec(text);
    if (m) { const shelter = m.slice(1).find(Boolean); return { kind: 'counts', ...(shelter ? { shelter } : {}) }; }
  }
  // starting or ending a surge is a command of its own
  if (!OWN_PASSWORD.test(text) && !SURGE.test(text)) for (const [tab, list] of ADMIN_TABS) if (hits(list, text)) return { kind: 'adminTab', tab };
  return null;
}
