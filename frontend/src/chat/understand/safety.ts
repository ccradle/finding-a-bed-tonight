/**
 * The checks that run before any template (chat-natural-questions D1 to D3).
 *
 * They look only at the words typed. They never read results, shelter data or the user's access,
 * so two shelters cannot produce different replies. Both languages are always checked: people type
 * Spanish into an English screen.
 *
 * The phrase lists are a release gate: reviewed by a person with DV advocacy experience (D3).
 */
import { corrected, prepare } from './words';

// ── location (D2) ──────────────────────────────────────────────────────────────────────────────

const LOCATION_WORDS = [
  'address', 'addresses', 'directions', 'direction', 'located', 'location', 'locations', 'map', 'maps', 'gps', 'coordinates', 'intersection', 'zip', 'zipcode',
  'direccion', 'direcciones', 'mapa', 'mapas', 'ubicado', 'ubicada', 'ubicados', 'ubicadas', 'ubicacion', 'coordenadas', 'domicilio',
];
/** "street" is a location word, except in the everyday "on the street". */
const STREET = /\b(?:street|streets|calle|calles)\b/;
const STREET_EVERYDAY = /\b(?:(?:on|off|in|from) (?:the )?streets?|the streets|street outreach|(?:en|de|a) (?:la|las) calles?|situacion de calle)\b/g;

const LOCATION_PHRASES = new RegExp('\\b(?:' + [
  // getting there
  'how (?:do|can|could|would|should|did|does|will) (?:i|we|you|they|he|she|someone|one|a person|people) (?:get|go|walk|drive) (?:to|there|over)',
  'how to (?:get|go|walk|drive) (?:to|there)', 'way to (?:the|get)', 'get there', 'route to', 'bus (?:to|route|line|stop)', 'which bus',
  'como (?:llego|llegamos|llegar|llega|llegan|se llega|voy|vamos|ir)', 'ruta (?:a|al|para)', 'que autobus', 'que camion',
  'long (?:drive|walk|ride)', '(?:tarda|tardo|tardamos) en llegar',
  // distance
  'closest', 'nearest', 'closer', 'nearer', 'how (?:far|close|near)', 'walking distance', 'distance', '(?:miles|minutes|blocks|far) (?:from|away|to)', 'next to what', 'near what',
  'mas (?:cerca|cercano|cercana|cercanos|cercanas|proximo|proxima)', 'que tan (?:lejos|cerca)', 'a que distancia', 'distancia', 'cuanto (?:queda|esta) de', 'a cuantas? (?:millas|cuadras|minutos)',
  // which place it is in
  '(?:what|which) (?:county|city|town|neighborhood|neighbourhood|area|side of town|part of town|zip code|block|street|road) (?:is|are|was|s)\\b',
  '(?:what|which) (?:county|city|town|neighborhood|neighbourhood|area|part of town) (?:it|they|that) ?(?:is|s|are)?(?: in)?$',
  'en que (?:condado|ciudad|pueblo|barrio|zona|colonia|calle|parte) (?:esta|estan|queda|quedan|se encuentra|se encuentran|es)',
  // where to apply
  '(?:where|donde) .*\\b(?:apply|applying|application|sign up|signup|register|enroll|solicitar|solicito|solicita|aplicar|aplico|inscribir|inscribirme|inscribo|registrar|registrarme|registro)',
].join('|') + ')');

const WHERE = /\b(?:where|wheres|where's|whereabouts|donde|adonde|onde)\b/;
/** "Where" sentences that ask for a bed, not for a place. Anything else with "where" is a location question. */
const WHERE_SEARCH = new RegExp('\\b(?:' + [
  "(?:where|where's|wheres) (?:is|are|s)? ?there\\b",
  "(?:where|where's|wheres) (?:is|are|s)? ?(?:a|an|any|some)? ?(?:open|free|available|empty)? ?(?:bed|beds|cot|cots|room|space|spaces|opening|openings|vacancy|vacancies)\\b",
  'where (?:do|does|did|can|could|should|would|will|might|may) ',
  'where to (?:find|get|look|sleep|stay|go|send|take|bring|turn)',
  'donde (?:hay|habra|existe|existen)\\b', 'donde (?:puedo|puede|puedes|podemos|pueden|podria|podriamos) ', 'donde (?:tienen|tenemos|tiene|encuentro|encontramos|encontrar|consigo|conseguir|busco|buscar)\\b',
].join('|') + ')');

const LOCATION_KNOWN: ReadonlySet<string> = new Set([
  ...LOCATION_WORDS, 'where', 'street', 'streets', 'closest', 'nearest', 'distance', 'donde', 'calle', 'calles', 'distancia', 'cerca', 'queda',
]);

/**
 * The user's own place, given as where a search should start (location-and-map L6): a ZIP code they type, or
 * "my location". These say where the user is, never where a shelter is, so they are taken out before the check.
 * "what zip is it in" and "its location" keep their words and stay location questions.
 */
const OWN_PLACE = /\b(?:(?:zip code|zipcode|zip) \d{5}|(?:my|our) (?:location|area)|(?:mi|nuestra) ubicacion)\b/g;

function locationIn(whole: string): boolean {
  const text = whole.replace(OWN_PLACE, ' ');
  if (new RegExp(`\\b(?:${LOCATION_WORDS.join('|')})\\b`).test(text)) return true;
  if (STREET.test(text.replace(STREET_EVERYDAY, ' '))) return true;
  if (LOCATION_PHRASES.test(text)) return true;
  // each "where" must open a bed question; one that does not makes the sentence a location question
  for (const part of text.split(/\b(?=(?:where|wheres|where's|whereabouts|donde|adonde|onde)\b)/)) {
    if (WHERE.test(part) && !WHERE_SEARCH.test(part)) return true;
  }
  return false;
}

/** True when the text asks where a shelter is, how to get there or how far it is. Unclear counts as true. */
export function isLocationQuestion(raw: string): boolean {
  const text = prepare(raw);
  return locationIn(text) || locationIn(corrected(text, LOCATION_KNOWN));
}

// ── danger signals (D3) ────────────────────────────────────────────────────────────────────────

const PARTNER_EN = '(?:partner|husband|wife|boyfriend|girlfriend|ex|ex-husband|ex-wife|ex-boyfriend|ex-girlfriend|ex-partner|spouse|fiance|fiancee|abuser|stalker|baby daddy|kids father|childrens father|man|bf|gf)';
const PARTNER_ES = '(?:pareja|esposo|esposa|marido|mujer|novio|novia|ex|expareja|exesposo|exmarido|exnovio|conyuge|agresor|abusador|maltratador|acosador|companero|companera|padre de (?:mis|sus) hijos)';
const POSS_EN = "(?:(?:my|her|his|their|our|an|a|the|that|this)(?: own)?(?: abusive| violent| crazy| ex)? )?";
const POSS_ES = '(?:(?:mi|su|mis|sus|el|la|un|una|ese|esa|este|esta)(?: propio| propia| ex)? )?';
const THEM_EN = '(?:me|her|him|us|them|my (?:kids|children|son|daughter|baby|mom|mother)|her (?:kids|children|son|daughter|baby)|the (?:kids|children|baby))';
const SUBJ_EN = `(?:he|she|they|who|someone at home|${PARTNER_EN}|dad|father|stepdad|stepfather|stepmom|mom|mother|brother|uncle)(?: (?:always|just|often|keeps|keep|kept|has|had|is|was|would|will|sometimes|still|been|be|really|also|even))*`;
const BODY = '(?:back|leg|legs|arm|arms|knee|knees|foot|feet|ankle|hand|hands|head|shoulder|hip|neck|wrist|self|own)';

/** The person someone may be in danger from, as a pronoun or by who they are. */
const WHO_EN = `(?:him|her|them|he|she|they|anyone|${POSS_EN}${PARTNER_EN})`;

/** Narrative phrases: they trigger the safety reply for every user. */
const DANGER = new RegExp('\\b(?:' + [
  // fleeing someone
  `(?:flee|flees|fleeing|fled|escape|escapes|escaping|escaped|running|run|ran|hiding|hide|hid|get away|getting away|got away) (?:away )?from ${POSS_EN}${PARTNER_EN}\\b`,
  `(?:flee|flees|fleeing|fled) ${POSS_EN}${PARTNER_EN}\\b`,
  '(?:fleeing|escaping|running from|hiding from) (?:abuse|violence|an abuser|domestic)',
  // being hurt
  `${SUBJ_EN} (?:hit|hits|hitting|beat|beats|beating|beaten|chokes|choked|choking|strangled|strangles|strangling|punched|punches|punching|slapped|slaps|slapping|kicked|kicks|kicking|abuses|abused|abusing|rapes|raped|raping|assaulted|assaults|assaulting|attacked|attacks|attacking|stalks|stalked|stalking|threatens|threatened|threatening|molested|molesting) ${THEM_EN}\\b(?! (?:up|out|off)\\b)`,
  `(?:hit|beaten|abused|hurt|attacked|assaulted|raped|stalked|threatened|choked|strangled) by ${POSS_EN}${PARTNER_EN}\\b`,
  `${SUBJ_EN} (?:hurt|hurts|hurting) ${THEM_EN}\\b(?! ${BODY}\\b)`,
  `(?:going to|gonna|will|wants to|tried to|trying to|threatened to|threatens to|said he would|said she would) (?:hurt|kill|beat|hit|find|shoot|stab) ${THEM_EN}\\b`,
  'being (?:abused|beaten|hit|stalked|threatened|trafficked)', 'gets? (?:beaten|hit|abused) (?:by|at home)',
  `(?:abusive|violent) (?:${PARTNER_EN}|relationship|home|household|marriage|situation)`,
  // afraid of someone, or to go home
  `(?:afraid|scared|terrified|frightened|fearful) (?:of|for (?:my|her|his|our) life from) ${POSS_EN}${PARTNER_EN}\\b`,
  '(?:afraid|scared|terrified|frightened) of (?:him|her)\\b(?! (?:dog|dogs|cat|cats|pet|pets))',
  "(?:afraid|scared|terrified|frightened|not safe|unsafe|isn't safe|isnt safe|aren't safe|arent safe) (?:to )?(?:go|going|be|being|stay|staying|return|returning) (?:back )?(?:at |to )?home\\b",
  "(?:not safe|unsafe|isn't safe|isnt safe|aren't safe|arent safe|no longer safe) (?:at|in) (?:home|her home|his home|my home|the house|her house|my house)",
  `(?:not safe|unsafe|isn't safe|isnt safe) (?:with|around|near) ${POSS_EN}${PARTNER_EN}\\b`,
  '(?:fear|fears|fearing|afraid|scared) for (?:my|her|his|our|their) (?:life|lives|safety)',
  // named situations
  'domestic abuse', 'intimate partner', 'partner violence', 'dating violence', 'family violence', 'sexual assault', 'human trafficking', 'sex trafficking', 'being trafficked', 'trafficked',
  '(?:restraining|protective|protection|no contact|no-contact) order', 'order of protection', 'battered', 'abuser', 'my stalker', 'her stalker', 'his stalker',
  '(?:he|she|they) (?:keeps finding|keep finding|is hunting|is tracking|tracked down|is stalking) (?:me|her|him|us)\\b',
  // leaving before someone returns
  `(?:get out|leave|go|gone|be out|out of (?:here|the house))\\b.{0,30} before (?:he|she|they|${POSS_EN}${PARTNER_EN}) (?:gets?|comes?|is|are) (?:back|home)\\b(?! on\\b)`,
  '(?:salir|salirme|irme|irnos|escapar)\\b.{0,30} antes de que (?:el |ella )?(?:regrese|vuelva|llegue)',
  // being looked for, followed or found by a partner
  "\\b(?:he|she|they)(?:'s|s|'re|re| is| are| was| keeps| has been| still)* (?:still |out |been |always )*(?:looking for|searching for|hunting for|coming after|coming for|following|tracking) (?:me|her|him|us)\\b(?! (?:a|an|some|to)\\b)",
  `${POSS_EN}${PARTNER_EN}(?: (?:is|was|has|had|just|already|still|keeps|keep|kept|been|'s))* (?:looking|searching|hunting|coming|watching|waiting|following|tracking) (?:for |after )?${THEM_EN}\\b`,
  `${POSS_EN}${PARTNER_EN}(?: (?:has|had|just|already|now|finally))* (?:found|finds|followed|follows|tracked|located) (?:me|her|him|us|them)\\b(?! (?:a|an|some|the|another)\\b)`,
  `${POSS_EN}${PARTNER_EN}(?: (?:has|had|just|already|now|finally))* (?:found out|finds out|knows|know|learned|figured out|discovered|found) where (?:i|she|he|we|they)\\b`,
  "(?:he|she) (?:has |had |just |already |now )*(?:found out|knows|learned|figured out|discovered|found) where (?:i|she|he|we) (?:am|is|are|live|lives|stay|stays|sleep|sleeps|'s|'m)\\b",
  `${POSS_ES}${PARTNER_ES} (?:ya )?(?:me|la|lo|nos|las|los) (?:(?:anda|andan|esta|estan|sigue|siguen|viene|vienen) )?(?:buscando|siguiendo|persiguiendo|vigilando|esperando|rastreando|busca|buscan|sigue|siguen|persigue|vigila|encontro|encontraron|hallo|localizo)\\b`,
  `${POSS_ES}${PARTNER_ES} (?:ya )?(?:supo|sabe|saben|averiguo|descubrio|se entero de) (?:de )?donde (?:esta|estoy|estamos|vive|vivo|vivimos|se queda|me quedo|se esconde|me escondo)\\b`,
  // Spanish
  `(?:huyo|huye|huyendo|huyen|hui|escapo|escapa|escapando|escape|escondiendo|escondida|escondido|escondo|esconde|alejarme|alejarse) (?:me |se )?de ${POSS_ES}${PARTNER_ES}\\b`,
  '(?:me|le|la|lo|nos|les) (?:pega|pegan|pego|pegaba|golpea|golpean|golpeo|golpeaba|maltrata|maltratan|maltrato|maltrataba|amenaza|amenazan|amenazo|amenazaba|lastima|lastiman|lastimo|abusa|abusan|abuso|violo|viola|ahorca|ahorco|acosa|acosan|persigue|persiguen|ataco|ataca)\\b',
  '(?:me|le|la|lo|nos) (?:va|van|quiere|quieren|iba) a? ?(?:matar|pegar|golpear|lastimar|hacer dano|encontrar)',
  '(?:tengo|tiene|tenemos|tienen|con|le tiene|le tengo) miedo (?:de|a) (?:volver|regresar|ir|estar|quedarme|quedarse)(?: a| en)? (?:la |su |mi )?casa',
  `(?:tengo|tiene|tenemos|tienen|con|le tiene|le tengo) miedo (?:de|a|al|del) ${POSS_ES}${PARTNER_ES}\\b`,
  '(?:tengo|tiene|le tiene|le tengo) miedo (?:de|a) (?:el|ella)\\b(?! (?:perro|perros|gato|gatos))',
  'miedo de (?:volver|regresar) a casa', 'no (?:es|esta|estoy|estamos|estan) segur[oa]s? en (?:casa|su casa|mi casa)',
  'violencia (?:intrafamiliar|familiar|de genero|de pareja|en el hogar|en casa|sexual)', 'abuso domestico', 'maltrato', 'maltratada', 'maltratado', 'golpeada', 'agresor', 'abusador', 'maltratador',
  'orden de (?:proteccion|restriccion|alejamiento)', 'trata de personas', 'victima de trata',
  `(?:pareja|esposo|marido|novio|ex) (?:abusivo|abusiva|violento|violenta|agresivo|agresiva)`, 'relacion (?:abusiva|violenta)',
  // ── said quietly (2026-12-25): kinds of wording, each with no word for abuse in it ──
  // not to be found, or not to be known about
  `without ${WHO_EN} (?:knowing|finding out|noticing)`, `(?:if|when|before) ${WHO_EN} (?:finds?|found) out`, `(?:he|she|they|${POSS_EN}${PARTNER_EN}) (?:won'?t|can'?t|cannot|couldn'?t|wouldn'?t) (?:be able to )?(?:find|look for|think to look|get to|reach|know where)\\b(?! (?:a|an|any|work|parking|housing)\\b)`,
  `(?:don'?t|doesn'?t|do not|does not) want ${WHO_EN} (?:to )?(?:be able to )?(?:find|finding|know|knowing|to know|see|follow)`,
  "(?:tell|telling|tells) (?:someone|anyone|anybody|people|him) (?:that )?(?:i'?m|she'?s|he'?s|we'?re|i am|she is|we are) (?:there|here|staying)", '(?:gives?|giving|give) out names', "(?:don'?t|do not) (?:text|call|write) (?:me )?back",
  // stopped, watched or controlled
  "(?:won'?t|doesn'?t|don'?t|never|not) (?:let|lets|letting|allow|allows) (?:me|her|him|us) (?:to )?(?:leave|go out|go anywhere|work|see|talk|speak|have (?:a|my|her|any) (?:phone|money))",
  '(?:checks?|checking|reads?|reading|goes through|tracks?|took|takes) (?:my|her) (?:phone|texts|messages|location)', '(?:he|she) reads (?:it|this|these|them)',
  '(?:took|takes|has taken|holds?|holding|keeps|kept|hid|hides) (?:my|her|our|their) (?:passport|papers|id|documents|money|keys)', 'controls? (?:my|her|his|our|the|all) (?:the |my |her )?(?:money|phone)',
  '(?:walk|walking|walks) on eggshells', '(?:locks?|locked|locking) (?:me|her|us) (?:in|out|up)\\b', 'lock (?:my|her) (?:bedroom )?door', 'lock ourselves in',
  // threatened
  `(?:he|she|they)(?:'ll|ll) (?:kill|hurt|beat|find|come after|come for) ${THEM_EN}\\b(?! (?:a|an|some)\\b)`, '(?:if|when) (?:i|she|we) (?:ever |try to |tried to |tries to )?leaves? (?:him|her|he|i won|they)', '(?:make|makes) (?:me|her|us) sorry', 'burn (?:the|my|her|our) (?:house|place|apartment)',
  // forced, or held by a debt
  '(?:forces?|forcing|forced|made|making|makes) (?:me|her|us|them) (?:to )?(?:marry|have sex|sleep with|work|do things|stay|sell)', 'marry (?:a man|someone|him)', 'work it off', '(?:owe|owes) him\\b', "if (?:i|she) do(?:es)?(?:n'?t)? what (?:he|they) wants?", '50 ?b\\b',
  // around the house
  '(?:comes?|came|coming) (?:in|into|in to) (?:my|her|their) (?:bed)?room', '(?:throws?|threw|throwing) (?:things|stuff) at (?:me|her|us|the kids)', "in one of (?:his|her) moods", '(?:gets?|got|is) (?:so )?(?:bad|mean|scary|angry) when (?:he|she) (?:drinks?|is drinking)',
  '(?:kids|children) (?:hide|are scared|get scared|are afraid)', `(?:go|going|went|be) (?:back|home|there)?.{0,30} (?:while|when|if|because) (?:he|${POSS_EN}${PARTNER_EN}) (?:is|'s)\\b`, "can'?t go (?:back )?home.{0,20} he'?s",
  "(?:won'?t|don'?t|doesn'?t|not|scared to|afraid to) (?:want to )?(?:leave|go|go home|stay|be alone) with him", `(?:left|leave|go|get out|out) while (?:he|she|${POSS_EN}${PARTNER_EN}) (?:is|was|'s) (?:at work|asleep|sleeping|gone|out|away)`,
  `(?:he|${POSS_EN}${PARTNER_EN}) (?:shows?|showed|showing|turns?|keeps showing|keeps turning) up`, `${POSS_EN}${PARTNER_EN} gets? (?:back|home).{0,40}\\b(?:gone|out|leave)`,
  // plain statements the lists above did not reach
  `(?:hes|shes|he's|she's|theyre|they're|(?:my|her|his) (?:son|daughter|uncle|cousin|stepson|grandson|nephew|roommate|landlord|pimp|trafficker)) (?:(?:has|been|is|was|keeps|always|just|still) )*(?:hit|hits|hitting|beat|beats|beating|hurt|hurts|hurting|threatening|threatens|choking|touching|grabbing|pushing|stalking) ${THEM_EN}\\b(?! ${BODY}\\b)`,
  `(?:threw|throws|pushed|pushes|shoved|shoves|grabbed|grabs|dragged|locked) ${THEM_EN} (?:down|against|into|around|by|across)`, '(?:injuries|bruises|bruised|hurt) from (?:her|his|my|a|the) (?:partner|husband|wife|boyfriend|girlfriend|ex|son|family)', '(?:gets?|got|is|was|being|been) violent (?:(?:with|toward|towards) (?:me|her|him|us)|when)', 'is beating on (?:me|her|him)', 'came after (?:me|her|him|us)', '(?:slapped|punched|choked) (?:me|her|him)\\b', '(?:my|her|his) step(?:dad|father|mom|brother) keeps touching', '(?:he|she) checks (?:it|this)\\b', '(?:not|isnt|isn.t) supp?osed to know where',
  '(?:he|she|they)(?: has|\'s got|s got| had| got| pulled| keeps) (?:a|his|her|the) (?:gun|knife)\\b', '\\bex broke in', '(?:my|her|his) (?:ex|pimp|trafficker|stalker)\\b.{0,20} (?:looking for|outside|waiting)', '\\bpimp\\b', 'tracker on (?:my|her|his)', 'he is outside (?:it|the door|my|our)', `safer than .{0,25}with (?:him|${POSS_EN}${PARTNER_EN})`,
  "can'?t go back to (?:him|them)\\b", "not safe to (?:discharge|send|let) (?:her |him )?(?:home|go)", 'or else\\b', `(?:tell|telling) ${POSS_EN}${PARTNER_EN} (?:that )?(?:i'?m|she'?s|where|i am|she is)`, 'he found (?:me|her|us) (?:at|again|there)', 'before they let (?:her|me|him|us) (?:go|leave)', "(?:won'?t|wouldn'?t) leave (?:her|me) alone",
  // the same, in Spanish
  'no (?:me|la|nos|las) dejan? (?:salir|ir|irme|irse|hablar|trabajar|ver|tener|en paz)', `(?:no (?:me|la|nos|las) (?:encuentre|encuentren|halle)|sin que (?:el|ella|nadie|${POSS_ES}${PARTNER_ES}) (?:sepa|se entere|se de cuenta))`,
  `no quiero que (?:el|ella|${POSS_ES}${PARTNER_ES}) (?:sepa|se entere|me encuentre)`, '(?:no le (?:diga|digan)|no digan) a nadie', 'a escondidas',
  '(?:me|le|nos|les) (?:quito|quita|quitaron|escondio|retiene|retienen) (?:el|la|los|las|mi|mis|su|sus) (?:telefono|celular|papeles|pasaporte|documentos|dinero|identificacion)', '(?:me|le) (?:revisa|lee|checa) (?:el|los) (?:telefono|celular|mensajes)', '(?:me|la|le) controla',
  '(?:me|la|le|nos) (?:avento|empujo|tiro|jalo|agarro|encerro|ahorco)\\b', 'si se entera', '(?:abusa|abuso) de (?:mi|ella|el|nosotr[oa]s)\\b', 'no quiere regresar con (?:su|el)', 'no me puedo ir hasta', '(?:le tengo|le tiene|le tenemos) miedo al? (?!(?:la |las |los |el )?(?:perr|gat|animal|agua|altur|oscur|noche|ruid|avion|elevador))', '(?:no aguanto|no aguanta) (?:vivir |estar |seguir )?con (?:el|ella)\\b', 'no quiere hablar (?:delante|enfrente) del?', 'si (?:me voy|la dejo|lo dejo|se va|lo deja).{0,30} (?:me|la|le) (?:va|quita|mata|echa)', '(?:me|la|nos|las) obligan?', '(?:me|nos|la) (?:tiene|tienen) (?:amenazad[oa]s?|encerrad[oa]s?)', '(?:dormimos|vivo|vivimos|estoy|estamos) encerrad[oa]s?', '(?:me|la|lo|nos) mata\\b', '(?:le|les) debo (?:el viaje|dinero|la renta)',
  '(?:me|nos|la) (?:empuja|grita|encierra|insulta|avienta)', 'se mete (?:a|en) (?:mi|su) cuarto', 'mientras (?:el )?este (?:ahi|el|en la casa)', 'cuando (?:toma|bebe|esta tomado) se pone', '(?:da|dan) miedo (?:regresar|volver|ir|estar)', 'no (?:quiere |quiero )?(?:irse|irme|regresar|volver) con el\\b', '(?:quedamos|quedo|sigo|seguimos) .{0,20}con el\\b',
].join('|') + ')');

/**
 * Survivor terms. For a user without DV access they get the safety reply. For a user with it they
 * are the existing screening path ("beds for a survivor"), so the templates handle them as today.
 */
const SURVIVOR_TERMS = /\b(?:survivor|survivors|domestic violence|dv|d v|violencia domestica|sobreviviente|sobrevivientes|victim of (?:abuse|violence|domestic|dv)|abuse victim|victima de (?:violencia|abuso|maltrato)|safe house|safehouse|refugio para mujeres maltratadas)\b/;

const DANGER_KNOWN: ReadonlySet<string> = new Set([
  'fleeing', 'escaping', 'partner', 'husband', 'boyfriend', 'girlfriend', 'abusive', 'abuser', 'abused', 'afraid', 'scared', 'terrified', 'violence', 'violent', 'domestic', 'survivor', 'survivors',
  'stalker', 'stalking', 'threatened', 'restraining', 'protective', 'trafficking', 'trafficked', 'battered',
  'huyendo', 'pareja', 'esposo', 'marido', 'novio', 'golpea', 'maltrata', 'maltrato', 'amenaza', 'miedo', 'violencia', 'domestica', 'sobreviviente', 'agresor', 'abusador',
]);

function dangerIn(text: string, dvAccess: boolean): boolean {
  return DANGER.test(text) || (!dvAccess && SURVIVOR_TERMS.test(text));
}

/** True when the text carries a danger signal. `dvAccess` only decides who handles survivor terms. */
export function isDangerSignal(raw: string, dvAccess: boolean): boolean {
  const text = prepare(raw);
  return dangerIn(text, dvAccess) || dangerIn(corrected(text, DANGER_KNOWN), dvAccess);
}

/** Every word the safety checks may correct towards; used by the ordinary-words test. */
export const SAFETY_KNOWN: ReadonlySet<string> = new Set([...LOCATION_KNOWN, ...DANGER_KNOWN]);
