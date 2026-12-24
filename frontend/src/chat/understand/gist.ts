/**
 * What an everyday sentence is about, when no strict pattern knows its wording. The strict readers match
 * whole sentences; people say the same thing in many others ("the lady we were holding a bed for is here").
 * This looks for the ideas in the sentence, such as a hold and somebody being here, in English and Spanish,
 * and for the ideas that would make it something else.
 *
 * It runs after the danger, location and topic checks and after the strict readers, and never while a
 * question or a card is open. Whatever it finds that changes anything still goes through a card and Confirm.
 */
import type { HoldQuestion } from './holds';
import { plain, positionIn, type Rule, type RulesQuestion } from './rules';
import type { AdminTab, EverydayTask } from './tasks';
import { corrected } from './words';

export interface GistRoles { outreach: boolean; coordinator: boolean; admin: boolean }
export type Gist = EverydayTask | { kind: 'hold'; question: HoldQuestion } | { kind: 'myHolds' } | { kind: 'surgeNow' };

const words = (list: string) => new RegExp(`\\b(?:${list})\\b`);

const HOLD = words('holds?|holding|held|reservations?|reserved|reservas?|reservacion(?:es)?|reservad[oa]s?|apartad[oa]s?|(?:que|camas?|la) aparte|apartamos|apartaron|guardad[oa]s?');
const A_BED = words('beds?|spot|bunk|camas?|camita');
const HERE = words('arrived|(?:is|are|s|hes|shes|theyre|just) (?:here|inside|in the building|at the (?:front )?(?:door|desk))|here now|got (?:here|there|in)|walked in|came in|showed up|shown up|made it|check(?:ed|ing) in|dropped (?:him|her|them) off|just dropped|' +
  'llego|llegaron|ha llegado|(?:ya )?esta (?:aqui|ahi|alli|adentro|dentro)|aqui (?:esta|tengo)|(?:lo|la|los) deje|ya entro|se registro|en la (?:puerta|entrada|recepcion)');
/** Not here yet, or not at all: the opposite of an arrival. */
const NOT_HERE = words('not|hasnt|havent|didnt|never|no show|wont|will|gonna|going to|coming|on (?:the|his|her|their) way|late|if|when|no ha|no han|no llego|no llegaron|nunca|va a|van a|viene|vienen|en camino|tarde|cuando');
const LOOKING = words('find|search|look(?:ing)? for|need (?:a|an|one|two|\\d+)|busco|buscar|buscando|encontrar|necesit(?:o|a|amos) (?:una?|dos|\\d+)');
const PERSON = words('he|she|they|hes|shes|theyre|him|her|them|client|clients|guest|guy|lady|man|woman|person|family|mom|cliente|clienta|clientes|senora?|persona|muchach[oa]|familia|lo|la');
const CONFIRM = words('confirm|confirms|confirmed|confirmar|confirma|confirmo|confirmen|mark|marca|marcar');
const NOTE = words('notes?|notas?|comments?|comentarios?|let them know|tell them|told them|heads up|mention|add (?:that|this|to)|leave (?:a |them a )?mess[a-z]*|messages?|put down|mensajes?|avis\\w*|diles|decirles|agrega\\w*|anad\\w*|anot[ae]\\w*|apunt[ae]\\w*|ponle|ponerle|pon que');
const MORE_TIME = words('more time|longer|extra time|(?:another|extra|\\d+ more|few more|couple more) (?:\\d+ |few |half |couple )*(?:minutes?|mins?|hours?|hrs?)|extend\\w*|push (?:it |that )?back|mas tiempo|(?:otr[oa]s?|unos|unas) (?:\\d+ |media )?(?:minutos?|horas?|rat[oi]t?o?)|\\d+ (?:minutos|horas) mas|un rat(?:o|ito) mas|extender|extiend\\w*|alarg\\w*');
const PAST = words('last (?:week|month|night|year|time)|yesterday|(?:did|have) i (?:have|had|made?|placed?)|i (?:made|placed|had|used to)|before|earlier|previous(?:ly)?|past|history|older|ayer|anoche|antes|pasad[oa]s?|anterior(?:es)?|historial|hice|hecho|tuve|tenia');
const MINE = words('i|im|ive|my|mine|me|mi|mis|tengo|yo|mias?');
const OURS = words('we|us|our|ours|weve|were|nos|nuestr[oa]s?|tenemos|estamos|nosotros|here|aqui|(?:my|this|the) (?:shelter|place|house|site)|mi (?:refugio|albergue|casa)|el (?:refugio|albergue)');
const ASKING = words('what|whats|which|who|whos|how|when|do|does|did|is|are|any|show|see|list|check|tell|give|pull up|have|que|cual(?:es)?|quien(?:es)?|cuant[oa]s?|cuando|hay|ver|muestra\\w*|ensena\\w*|dime|dame|tengo|tenemos|quiero (?:ver|saber)|revisar');
const PLACE_ONE = words('(?:can|could|please|to|you|and|want|need) (?:hold|reserve|save|book)|reservar|apartar|guardar|reservame|apartame|guardame|hold (?:a|an|one|me|the|that|this|it)|release|cancel\\w*|let go|soltar|liberar|cancelar');

const NUMBERS = words('numbers?|counts?|count|tally|totals|stats|numeros?|conteos?|cifras|cuentas');
const UPDATED = words('updat\\w*|put in|put them in|sent in|sent|send|submit\\w*|report\\w*|enter\\w*|turn(?:ed)? in|refresh\\w*|log(?:ged)?|actualiz\\w*|mand[aeo]\\w*|envi[aeo]\\w*|report[aeo]\\w*|sub[ei]\\w*|puse|pusimos|meti\\w*');
const WHEN_LAST = words('when|last|did (?:i|we|anyone|anybody|somebody|someone)|have (?:i|we)|already|how (?:long|old|recent)|how long ago|cuando|ultim[oa]|ya|hace cuanto|cuanto (?:hace|tiempo)');
const UNCHANGED = words('same|still (?:good|right|correct|accurate|ok|okay|fine|true|current|the)|unchanged|no changes?|no updates|nothing (?:has |is )?(?:changed|new|different|moved)|nothings (?:changed|different|new)|(?:hasnt|havent|didnt|not|never) changed?|stayed|igual(?:es|ito)?|mism[oa]s?|sin (?:cambios?|novedad(?:es)?)|no (?:ha|han|hubo|hay|a) (?:cambi\\w*|movimiento)|no cambi\\w*|siguen? (?:bien|igual|asi|correct\\w*)|estan bien|como esta(?:n|ba|ban)?');
const EVERYTHING = words('nothing|nothings|everything|all|it|nada|todo|todos');

const TAKE_IN = words('tak(?:e|es|ing)|accept\\w*|admit\\w*|receiv\\w*|intakes?|let(?:ting)? (?:any\\w*|people|in)|new (?:guests?|people|clients?|arrivals?|folks|ones)|any ?(?:body|one|more)(?: (?:else|new|more|people))?|more (?:people|guests?|folks|clients?)|walk ?ins?|admissions?|guests|' +
  'recib\\w*|acept\\w*|admit\\w*|huesped\\w*|gente|mas (?:personas|gente|clientes)|a nadie|nadie mas|ingresos|entradas|nuev[oa]s');
const NO_MORE = words('cant|cannot|can not|not|no|no more|stop|stopping|pause\\w*|pausing|halt|dont|done|unable|quit|hold off|shut|clos(?:e|ed|ing)|full up|ya no|no podemos|dej(?:ar|a|en|amos|emos)|par(?:ar|en|emos)|para de|paus\\w*|suspend\\w*|cerr\\w*|cierr\\w*|detener');
const AGAIN = words('again|back (?:up|open|on|to|in)|reopen\\w*|re open\\w*|resum\\w*|restart\\w*|start taking|can take|ready (?:to|for)|open (?:us |it |the \\w+ )?(?:back |up)|now (?:open|taking|accepting)|otra vez|de nuevo|de vuelta|nuevamente|ya podemos|ya (?:estamos )?(?:recibiendo|aceptando|abiertos?)|ya abrimos|volv\\w*|reabr\\w*|reanud\\w*');
const OPENING = words('open\\w*|reopen\\w*|abr\\w*|abiert[oa]s?|reabr\\w*|intakes?');

const REFERRAL = words('refer+[ae]l+s?|(?:dv|vd) requests?|referring|refer (?:her|him|them|someone|somebody|a)|screening(?: requests?)?|referid[oa]s?|referencias?|referir\\w*|remision(?:es)?|canalizacion|solicitud(?:es)?');
const DV = words('dv|vd|domestic|abuse|violence|violencia|domestica|safe ?house|maltrato');
const WAITING = words('pending|waiting|wait|new|open|unanswered|(?:to|need to|gotta|have to) (?:look at|review|answer|screen|check|do|handle)|for (?:me|us)|in (?:the )?(?:queue|line)|queue|came in|come in|pendientes?|esper\\w*|nuev[oa]s?|por (?:revisar|contestar|responder|ver)|(?:de|para) revisar|falt\\w*|sin (?:contestar|responder|revisar)|llegaron|entraron');
const REPLY = words('hear|heard|word|news|status|happen\\w*|answer\\w*|respon\\w*|repl(?:y|ied)|get back|got back|accepted|approved|denied|declined|turned down|decid\\w*|updates?|go through|went through|where (?:is|are)|looked at|contest\\w*|respuesta|noticias?|aceptaron|acepto|aprob\\w*|rechaz\\w*|paso|supo|sabe|saben|estatus|estado|como va|en que (?:va|quedo)|dijeron');
const SEND = words('send|sending|make|start|submit|put in|put through|file|fill\\w*|do (?:a|the)|request|get (?:a|her|him|them)|set up|begin|create|refer (?:her|him|them|someone|somebody|a)|referring|mandar\\w*|enviar\\w*|hacer|llenar|pedir|solicitar|meter|iniciar|empezar|referir\\w*|quiero|necesito');
/** Whether a shelter asks for a referral is one of its rules. */
const REQUIRED = words('(?:do|does|will) (?:they|he|she|it|we|the|you|i|oak|\\w+ \\w+) (?:\\w+ )?(?:need|require|want|ask)|required?|requires|requirement|without|piden?|exig\\w*|requier\\w*|hace falta|se necesita|necesita (?:una|un|referencia|referido)|sin (?:una? )?refer\\w*');

const STUCK = words('stuck|expired|overdue|past due|past their|never|clear(?:ed|ing)?|clean(?:ed|ing)?(?: up)?|linger\\w*|hung|frozen|left ?over|old|stale|didnt (?:clear|release|drop)|still (?:showing|sitting|there)|vencid[oa]s?|expirad[oa]s?|atorad[oa]s?|atascad[oa]s?|colgad[oa]s?|trabad[oa]s?|pegad[oa]s?|sin liberar|no se (?:han )?liber\\w*|limpiar|viej[oa]s?|olvidad[oa]s?');
const NOT_DONE = words('hasnt|havent|has not|have not|didnt|did not|not|isnt|arent|never|missing|behind|late|overdue|stale|old|out of date|slacking|forgot|no|falt\\w*|atrasad[oa]s?|tarde|pendientes?|viej[oa]s?|desactualizad[oa]s?|sin');
const SHELTERS = words('who|whos|which|what (?:shelters?|places?)|anyone|anybody|any (?:shelters?|places?)|shelters?|places|sites?|quien(?:es)?|que (?:refugios?|albergues?)|cual(?:es)?|refugios?|albergues?|alguien|algun(?:o|os)?');
const FULLNESS = words('full|capacity|occup\\w*|percent\\w*|taken|filled|in use|used|packed|room left|open beds?|beds? (?:open|left|free|available)|(?:empty|free) beds?|llen[oa]s?|ocup\\w*|capacidad|porcentaje|saturad[oa]s?|camas? (?:\\w+ )?(?:libres|disponibles|vacias|quedan)|quedan');
const OVERALL = words('we|our|us|whole|across|overall|total|system ?wide|system|county ?wide|coc|continuum|every(?:where|one|body)?|all (?:the |our )?(?:shelters|beds|sites)|shelters|combined|estamos|tenemos|sistema|todos?|todas|total|en general|refugios|albergues|entre');
const GROUP = words('women|woman|men|man|famil\\w*|kids?|child\\w*|veterans?|youth|teens?|singles?|adults?|couples?|mujer\\w*|hombres?|ninos?|ninas?|veteran\\w*|jovenes|adultos?|parejas?|embarazada|pregnant');

const ACCOUNT = words('users?|accounts?|log ?ins?|logon|log in|sign in|access|staff(?: member)?|employees?|workers?|coordinators?|usuari[oa]s?|cuentas?|acceso|emplead[oa]s?|trabajador(?:a|es)?|coordinador(?:a|es)?');
const CHANGE_IT = words('make|creat\\w*|add\\w*|new|set(?:ting)? up|remov\\w*|delet\\w*|disabl\\w*|deactivat\\w*|turn off|chang\\w*|edit\\w*|updat\\w*|give|switch|fix|locked|unlock|role|starts|started|quit|left|dar(?:le)? de (?:alta|baja)|dar(?:le)? acceso|crea\\w*|agreg\\w*|anad\\w*|nuev[oa]s?|quit[ae]\\w*|borr\\w*|cambi\\w*|elimin\\w*|desactiv\\w*|activ[ae]\\w*|edit[ae]\\w*|actualiz\\w*|modific\\w*|correg\\w*');
const PASSWORD = words('passwords?|pass ?code|locked out|cant (?:log|sign|get) in(?:to)?|contrasenas?|clave|no puede (?:entrar|iniciar|acceder)');
const OWN_PASSWORD = words('my (?:password|account|login)|mi (?:contrasena|clave|cuenta)|i (?:forgot|cant)|olvide mi|no puedo');
const REPORT = words('reports?|numbers|stats|statistics|export\\w*|download\\w*|spreadsheet|data|charts?|trends?|reportes?|informes?|estadisticas?|datos|exportar|descargar|bajar|sacar|saco');
const UTILIZATION = words('utili[sz]ation|usage|occupancy|hic|pit|point in time|housing inventory|monthly|quarterly|yearly|annual|hud|utilizacion|uso|ocupacion|mensual|trimestral|anual');
const SHELTER_RECORD = words('shelters?|site|refugios?|albergues?');
const CLOSED_FOR_GOOD = words('clos(?:ed|ing)|shut down|cerro|cerraron|cierra');

const NOTHING_FOUND = words('(?:couldnt|could not|cant|cannot|didnt|did not|unable to|wasnt able to) (?:find|get|place|locate)|nothing (?:open|available|anywhere|for|out there|tonight)|no (?:beds?|room|rooms|space|luck|openings?|vacanc\\w*|place|shelters?)|turned (?:us|him|her|them|me) away|(?:every(?:where|thing|one|body)|all)(?:s| is| was| are| were)? full|struck out|' +
  '(?:nobody|no one|noone|none of them) (?:has|had|have)|no (?:(?:le|les|lo|la|los) )?(?:hubo|hay|habia|encontr\\w*|consegui\\w*|pud\\w*|halle|hallamos)|nada (?:disponible|abierto|para)|todo (?:esta |estaba )?lleno|sin (?:cama|lugar)|se quedo (?:afuera|en la calle|sin)');
const WRITE_IT_DOWN = words('write (?:it|that|this)|log (?:it|that|this)|record(?:ed)?|note (?:it|that|this|down)|count(?:ed|s)?|report(?:ed)?|track\\w*|document\\w*|(?:some(?:one|body)|they|people|you) (?:should|need to|needs to|ought to|gotta) know|let (?:some(?:one|body)|them|you|people) know|for the record|on record|unmet|' +
  'apunt\\w*|anot\\w*|registr\\w*|report\\w*|que (?:conste|quede|sepan|lo sepan|cuente)|cuenten|avis\\w*|deberian saber|para que (?:sepan|cuente|conste)');

const SURGE = words('surge|white ?flag|code (?:blue|purple)|cold weather (?:shelter|night|alert|emergency|plan|protocol)|weather emergency|bandera blanca|codigo (?:azul|morado)|emergencia (?:\\w+ )?(?:\\w+ )?(?:frio|clima|calor|invierno|nieve)');
const SURGE_ASKED = words('is|are|did|has|have|do|does|any|yet|tonight|today|called|declared|on|active|activated|hay|esta|estamos|ya|hoy|esta noche|activaron|activa|activaran|declararon|sigue|habra');
const SURGE_WANTED = words('need to|want to|lets|please|going to|should we|how do i|start|begin|activate|declare|end|stop|cancel|turn|quiero|necesito|hay que|vamos a|activar|iniciar|terminar|declarar|desactivar|como (?:activo|declaro|inicio)');

/** A surge question names no shelter: any word outside these may be a name ("is Oak House in the surge"). */
const SURGE_PLAIN = words('we|they|you|it|its|the|a|an|there|if|know|for|been|in effect|right|now|still|going|happening|status|night|today|tonight|tonite|yet|call|es|o no|will|be|que|la|el|una?|si|saben?|para|de|por|se|en|noche|ahora|todavia|algun|alguna|and|or|what|whats|que tal|anyone|somebody|county|condado|city|ciudad');

/**
 * Without the word "hold", an arrival is read only when nothing else is said: "she is here and needs a bed"
 * is a search, and "her husband is here" is nobody's arrival. Every word must be one of these.
 */
const ARRIVAL_PLAIN = words('he|she|they|hes|shes|theyre|my|our|the|client|clients|guest|guy|lady|family|mom|person|and|just|now|all|ok|okay|yes|so|has|have|is|are|at|to|in|a|the shelter|shelter|albergue|safe|safely|already|finally|him|her|them|i|off|there|mi|el|la|lo|los|las|cliente|clienta|clientes|senora?|familia|persona|muchach[oa]|ya|si|al|en|refugio|bien|por fin|que');
/** Asked or planned, so not something to do now. */
const NOT_NOW = words('when|should|tomorrow|next week|later|may have to|might|if|whether|why|cuando|deberiamos|manana|quizas?|tal vez|por que');
/** Somebody else's need, so a search. "I need to add a user" is a task. */
const NEEDS = words('needs|wants|(?:they|who|people) (?:need|want)|looking|necesitan?|buscan?|quieren?');
const TAKE_VERB = words('tak(?:e|es|ing)|accept\\w*|admit\\w*|receiv\\w*|intakes?|let(?:ting)?|walk ?ins?|admissions?|recib\\w*|acept\\w*|admit\\w*|ingresos|entradas|no more|any ?more|nadie mas|clos(?:e|ed|ing) (?:the |our )?doors?|cerr\\w* (?:las? )?puertas?');
/** Whom a shelter takes or turns away: people in general. Without one of these it is about a thing or one person. */
const PEOPLE = words('any ?(?:body|one)|people|guests?|folks|clients|new (?:ones|arrivals|intakes)|intakes?|admissions?|walk ?ins?|nadie|gente|huespedes|personas|ingresos|(?:no|any) ?more(?: (?:tonight|today|for now|right now))?$');
/** One person, a place inside the shelter or a time: "we cant take him back", "no more guests in the kitchen". */
const ONE_PERSON = words('him|her|he|she|hes|shes|his|named|(?:this|that) (?:guy|man|woman|lady|client|person|guest)|a (?:este|esta|ese|esa|el|ella)|al senor|senora?|in the|en (?:la|el) (?:cocina|sala|comedor|patio)|(?:one|two|three|\\d+) more|at \\d+|a las \\d+');
const BROKEN = words('heat|heater|water|power|broken|calefaccion|agua|luz|roof|wifi');

/** Words that name one of a shelter's rules or a need. A sentence with one is a rules question or a search. */
const RULE_WORD = words('ids?|identification|sober|drunk|curfew|pets?|dogs?|cats?|wheel ?chairs?|felon\\w*|smok\\w*|identificacion|sobri[oa]s?|mascotas?|perr[oa]s?|gat[oa]s?|sillas? de ruedas|antecedentes|toque de queda');

/** The words above that are long enough to be recognised with one letter wrong. */
const KNOWN: ReadonlySet<string> = new Set(('holding reservation reservations reserved reserva reservas reservacion apartada apartadas apartado apartados checked inside showed walked confirm confirmar confirma ' +
  'numbers counts updated update submitted reported numeros conteo actualice actualizar nothing changed unchanged everything taking accepting intake intakes anybody people guests huespedes recibir aceptar recibiendo reopen resume ' +
  'referral referrals screening referido referidos referencia referencias pending waiting pendientes pendiente expired overdue stuck vencidas shelters shelter refugio refugios capacity occupied percent ocupadas llenos ' +
  'wheelchair curfew sobriety documents birth identification identificacion account login password contrasena usuario usuarios coordinator utilization report reporte utilizacion export escalations escalation deactivate desactivar client cliente yesterday tonight').split(' '));

/**
 * A rule of a shelter that is on the list. A sentence that points at one ("the first one", "Oak Commons") is
 * about that shelter, so what it asks can be read from looser words than a sentence that names none.
 */
const LISTED: Array<[Rule, RegExp]> = [
  ['papers', words('birth (?:cert\\w*|record)|ss card|social security|documents?|documentation|paperwork|papers|(?:have|has|bring|take|carry) (?:with|along)|(?:need|have|has) to (?:bring|have)|what (?:\\w+ ){0,4}bring|documentos?|documentacion|papeles|acta|llevar|traer|lleve|traiga')],
  ['id', words('ids?|identification|card (?:people|them|him|her|everyone|you)|drivers? licen[sc]e|identificacion|credencial|licencia')],
  ['curfew', words('curfew|toque de queda|(?:get|let|come|be) (?:\\w+ )?back (?:in|by)|back in|back by|lock(?:s|ed)? (?:the|up|out)|doors? (?:lock|close|shut)\\w*|(?:stay|be|out) (?:out )?late|in by|estar adentro|regresar|volver|cierran (?:la|las) puertas?')],
  ['maxStay', words('max(?:imum)? (?:stay|nights?|days?)|(?:how (?:many|long)|limit) (?:\\w+ ){0,5}(?:nights?|days?|weeks?|months?|stay|keep|there)|how many (?:nights?|days?|weeks?|months?)|(?:night|day|time|stay) limit|(?:kick|make|move) (?:\\w+ )?(?:out|leave)|limite de (?:noches|dias|tiempo|estancia)|cuant[oa]s (?:dias|noches|semanas|meses)|cuanto tiempo|maximo|estancia')],
  ['sobriety', words('sober|sobriety|dry|clean|drunk|drink\\w*|high|drugs?|alcohol|using|breathaly\\w*|sobri[oa]s?|limpi[oa]s?|drogas?|tomad[oa]|borrach[oa]|tomar|bebid[oa]')],
  ['wheelchair', words('wheel ?chai?i?r?s?|chair|walker|crutches|steps|stairs|ramps?|elevator|accessible|disab\\w*|silla|andador|muletas|escalones|escaleras|rampas?|elevador|accesible|discapacit\\w*')],
  ['pets', words('pets?|dogs?|cats?|puppy|animals?|mascotas?|perr\\w+|gat[oa]s?|animales')],
  ['referral', words('refer\\w*|refier\\w*|walk (?:\\w+ )?(?:in|up)|walk ?ins?|just (?:show|come|go|turn)|appointment|(?:llegar|llega|ir) (?:direct\\w*|sin|solo)|directamente|cita|mandar|mande|enviar|envie|remision')],
  ['intake', words('intakes?|check(?:ed)? ?in|hours|(?:how late|what time|when|too late|until|til|till) (?:\\w+ ){0,5}(?:bring|take|taking|come|get|go|arrive|drop|open|people|in)|open (?:til|till|until|now)|(?:hasta|a|de) que horas?|horarios?|reciben|abren')],
  ['phone', words('phone|call|numbers?|talk to|speak (?:to|with)|contact|reach|on the line|get (?:a )?hold of|numeros?|telefono|llam\\w*|hablar|comunic\\w*|contact\\w*')],
];
/** The list is being searched or acted on, somebody is in danger, or it is about a service animal, which is never a pet: not a question about a rule. */
const NOT_ASKED = words('holds?|holding|reserv\\w*|book|release|cancel|beds? (?:for|left|open|free)|needs? a|apart\\w*|guard\\w*|camas? (?:para|libres?)|necesita una?|full|llen[oa]|occupied|updat\\w*|actualiz\\w*|danger\\w*|husband|esposo|marido|bleeding|yesterday|ayer|on the street|en la calle|service|guide|guiding|seeing eye|support|therapy|emotional|comfort|hearing|assistance|servicio|asistencia|apoyo|soporte|terapia|guia|lazarillo|emocional|police|policia');
const ASKED = words('do|does|did|can|could|is|are|will|would|may|should|must|what|whats|when|how|any|need|needed|needs|que|cual|cuales|cuando|cuant[oa]s?|hay|se puede|puede|pueden|puedo|tiene|tienen|hasta|hace|es|piden|numeros?|numbers?|dame|give|get|want|van a');

/** Words that only say which shelter on the list is meant. */
const WHICH = /\b(?:the|at|for|of|el|la|en|del?|one|place|shelter|option|refugio|opcion|first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th|primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa]|\d)\b/g;

export function readListedRule(raw: string, names: readonly string[]): RulesQuestion | null {
  const said = plain(raw);
  const named = names.filter((n) => ` ${said} `.includes(` ${plain(n)} `));
  if (named.length > 1) return null;
  const name = named[0];
  const position = name ? null : positionIn(said);
  if (!name && !position) return null;
  // "number 2" is which shelter, not a request for its number
  const text = corrected(name ? withoutNames(raw, [name]) : said.replace(/\b(?:number|num|numero|nro) (?!for\b|of\b|to\b|del?\b|para\b)\w+/, ' ').replace(/\s+/g, ' ').trim(), KNOWN);
  if (!text || NOT_ASKED.test(text)) return null;
  // a few words beside a name or a position are a question by themselves: "Oak Commons max stay", "the first one max stay"
  const beside = name ? text : text.replace(WHICH, ' ').replace(/\s+/g, ' ').trim();
  if (!/[?¿]/.test(raw) && !ASKED.test(text) && beside.split(' ').length > 4) return null;
  const rule = LISTED.find(([, rx]) => rx.test(text))?.[0];
  if (!rule) return null;
  return name ? { rule, name } : { rule, position: position! };
}

const TONIGHT = '(?: (?:for (?:the night|tonight|today|now)|tonight|today|to new guests|for intake|por (?:esta noche|hoy|ahora)|esta noche|hoy|para nuevos huespedes))?';
const CLOSE_IT = new RegExp(`^(?:please |can you |lets |por favor )*(?:close|closing|shut|pause|cerrar|cierra|cierren|cerremos|pausar)(?: down)?${TONIGHT}$|^(?:is |esta |queda )?(?:closed|cerrad[oa])${TONIGHT}$`);
const OPEN_IT = new RegExp('^(?:please |can you |lets |por favor )*(?:(?:reopen|re open|reabrir|reabre|reabran)(?: again| de nuevo| otra vez)?|(?:open|abrir|abre|abran)(?: up)?(?: again| back up| de nuevo| otra vez)?(?: for intake| for new guests| to new guests| para nuevos huespedes)?)(?: now| tonight| today| for the night| for tonight| ahora| hoy| esta noche| por esta noche)?$|^(?:is |esta )?(?:open|abiert[oa]) (?:again|de nuevo|otra vez)$');

/**
 * "Close Oak Commons for the night", "open Oak Commons for the night", "reopen Oak Commons": one of the user's own
 * shelters by name, and nothing else but closing or opening. A shelter that is already so gets a sentence, not a card. It is the switch for new guests; the card says so before anything is sent.
 */
export function readIntakeByName(raw: string, names: readonly string[]): { accepting: boolean; name: string } | null {
  const said = ` ${plain(raw)} `;
  const named = names.filter((n) => plain(n) && said.includes(` ${plain(n)} `));
  if (named.length !== 1) return null;
  const rest = withoutNames(raw, named).replace(/\s+/g, ' ').trim();
  if (CLOSE_IT.test(rest)) return { accepting: false, name: named[0] };
  if (OPEN_IT.test(rest)) return { accepting: true, name: named[0] };
  return null;
}

/** The sentence without the names on the list, so that "he made it to Oak Commons" reads as "he made it to". */
export function withoutNames(raw: string, names: readonly string[]): string {
  let text = ` ${plain(raw)} `;
  for (const n of names) text = text.replace(` ${plain(n)} `, ' ');
  return text.trim();
}

export function readGist(raw: string, roles: GistRoles): Gist | null {
  const text = corrected(plain(raw), KNOWN);
  const count = text ? text.split(' ').length : 0;
  if (count < 2 || count > 40) return null;
  const has = (...all: RegExp[]) => all.every((rx) => rx.test(text));
  const not = (...none: RegExp[]) => none.every((rx) => !rx.test(text));
  const { outreach, coordinator, admin } = roles;
  const only = (...allowed: RegExp[]) => !allowed.reduce((left, rx) => left.replace(new RegExp(rx.source, 'g'), ' '), text).trim();
  // "3 people arrived", "we have 4 beds": a number of people or beds is a count report, never one of these
  const counted = /\b\d+ (?:\w+ )?(?:beds?|people|guests?|open|free|occupied|taken|more|left|camas?|personas|huespedes|libres|ocupadas)\b/.test(text);

  if (has(SURGE, SURGE_ASKED) && not(SURGE_WANTED, LOOKING, A_BED)) {
    if (only(SURGE, SURGE_ASKED, SURGE_PLAIN) && !/\b(?:in|en) (?:the |la |el )?(?:surge|emergencia)\b/.test(text)) return { kind: 'surgeNow' };
  }

  if (admin) {
    if (/\bescalat\w*|\bescalad[oa]s?\b|\bescalaci\w*|\bescalamient\w*/.test(text)) return tab('dvEscalations');
    if (has(PASSWORD) && not(OWN_PASSWORD)) return tab('users');
    if (/\bhmis\b/.test(text)) return tab('hmisExport');
    if (has(UTILIZATION) && has(REPORT)) return tab('analytics');
    if (has(ACCOUNT, CHANGE_IT) && not(HOLD, OWN_PASSWORD, NUMBERS, NEEDS)) return tab('users');
    if (has(HOLD, STUCK) && not(PLACE_ONE)) return { kind: 'stuckHolds' };
    if (has(SHELTERS, NOT_DONE) && (has(UPDATED) || has(NUMBERS)) && not(HOLD, REFERRAL)) return { kind: 'notUpdated' };
    if (has(FULLNESS, OVERALL) && (has(ASKING) || /\b(?:percent\w*|porcentaje)\b/.test(text)) && not(HOLD, GROUP, RULE_WORD, LOOKING) && !counted) return { kind: 'howFull' };
    if (has(SHELTER_RECORD) && (has(CHANGE_IT) || has(CLOSED_FOR_GOOD)) && not(HOLD, NUMBERS, A_BED, LOOKING, GROUP, RULE_WORD, TAKE_IN, NEEDS)) return tab('shelters');
  }

  if (has(REFERRAL) && not(REQUIRED, RULE_WORD)) {
    if (coordinator && (has(WAITING) || has(ASKING)) && not(SEND, HERE)) return { kind: 'waitingReferrals' };
    if (outreach) {
      if (has(REPLY) && not(LOOKING)) return { kind: 'referralStatus' };
      if (has(SEND) && (has(DV) || !has(ASKING))) return { kind: 'requestReferral' };
    }
  }

  if (coordinator) {
    if (has(HOLD, HERE) && not(NOT_HERE, LOOKING)) return { kind: 'holdArrived' };
    if (has(HOLD) && (has(OURS) || has(ASKING)) && not(PLACE_ONE, LOOKING, MORE_TIME, HERE)) return { kind: 'hold', question: 'shelter' };
    if (!has(HOLD) && !has(RULE_WORD) && !has(LOOKING) && !has(GROUP)) {
      if (has(UPDATED, WHEN_LAST) && (has(NUMBERS) || has(A_BED)) && !/\d|\bphone|telefono/.test(text) && not(UNCHANGED)) return { kind: 'counts' };
      if (has(UNCHANGED) && (has(NUMBERS) || has(A_BED) || has(EVERYTHING) || /\b(?:no changes?|same as (?:before|last)|sin cambios?)\b/.test(text)) && not(BROKEN, NOT_NOW, ONE_PERSON) && !counted) return { kind: 'stillRight' };
      if (has(AGAIN) && (has(PEOPLE) || (has(OPENING) && !/\bdoors?\b|\bpuertas?\b/.test(text))) && not(NO_MORE, NOT_NOW, ONE_PERSON) && !/^(?:can|do|are) (?:we|you)\b/.test(text) && !counted) return { kind: 'intake', accepting: true };
      if (has(NO_MORE, TAKE_IN, TAKE_VERB, PEOPLE) && not(AGAIN, NOT_NOW, ONE_PERSON) && !counted && !/^(?:why|does|do they|por que)\b/.test(text)) return { kind: 'intake', accepting: false };
      if (has(NUMBERS) && (has(OURS) || has(MINE) || has(ASKING)) && !/\d|\b(?:phone|telefono|numbers? (?:for|of|to)|numeros? (?:de|del|para) (?!mi|nuestr|camas|el (?:refugio|albergue)))\b/.test(text)) return { kind: 'counts' };
      if (has(FULLNESS, OURS) && has(ASKING) && (has(A_BED) || /\bhow\b|\bque tan\b/.test(text)) && !counted) return { kind: 'counts' };
    }
  }

  if (outreach) {
    if (has(NOTHING_FOUND, WRITE_IT_DOWN)) return { kind: 'unmet' };
    if (has(MORE_TIME) && (has(HOLD) || /\b(?:the|my|that|this|la|mi|esa) (?:bed|spot|cama)\b/.test(text))) return { kind: 'hold', question: 'extend' };
    if (has(HOLD, NOTE) && not(LOOKING)) return { kind: 'holdNote' };
    if (has(CONFIRM) && (has(HOLD) || has(A_BED)) && not(LOOKING, NOT_HERE)) return { kind: 'confirmHold', arrived: has(HERE) };
    if (has(HERE) && (has(HOLD) || (has(PERSON) && only(HERE, ARRIVAL_PLAIN))) && not(NOT_HERE, LOOKING, RULE_WORD, NEEDS) && !counted) return { kind: 'confirmHold', arrived: true };
    if (has(HOLD) && not(PLACE_ONE, LOOKING)) {
      if (has(PAST) && has(MINE)) return { kind: 'pastHolds' };
      if (has(MINE) && has(ASKING) && !/\bhave to\b/.test(text)) return { kind: 'myHolds' };
    }
  }
  return null;
}

function tab(name: AdminTab): Gist { return { kind: 'adminTab', tab: name }; }
