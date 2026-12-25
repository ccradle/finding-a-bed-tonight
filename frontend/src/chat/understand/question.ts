/**
 * Question matcher (chat-natural-questions D4, D5, D12). Reads a typed sentence that no template
 * matched and decides one of: a bed search, a question back to the user, or nothing.
 *
 * It can only ever lead to `search_beds`. There is no scoring: every word is either used, common
 * filler, or listed as unused, so a result can always be explained.
 *
 * The safety checks (danger, location, topics) run before this and are not repeated here.
 */
import { ORDINARY } from './ordinary';
import { MIN_CORRECTED, oneSlip, prepare, SERVICE_ANIMALS } from './words';

export type Ask = 'who' | 'youth' | 'pregnant' | 'couple' | 'group' | 'negation' | 'parent' | 'childAge' | 'adultChild';

export interface QuestionSearch {
  kind: 'search';
  population?: string;
  /** further groups for the same search (D5: a woman is women-only and single adult beds) */
  also: string[];
  county?: string;
  features: string[];
  /** kinds of shelter named in the sentence (chat-task-coverage 2.10) */
  types: string[];
  /** the user's own words that were not used, in order */
  unused: string[];
  howMany: boolean;
  /** a gender word is not fully reflected in the groups searched */
  genderNote: boolean;
  /** the speaker's own child under 18: shelters differ on the ages they take */
  childAgeNote: boolean;
  /** where the list should start from (location-and-map L6): the device, or a place still to be looked up */
  near?: Near;
}
/** `place` is a ZIP code or the folded words after "near": it is looked up, and it is all that is sent. */
export type Near = { me: true } | { place: string };
export type Question =
  | QuestionSearch
  /** `keep`: what was understood besides the group, carried into the search once the user answers */
  | { kind: 'ask'; about: Ask; keep: Pick<QuestionSearch, 'county' | 'features' | 'types' | 'near'>; options?: string[] }
  /** a report that looks like a count change or a bed set aside: nothing is changed, and chat says so */
  | { kind: 'setAside' }
  /** an action, a state, a report or a reference to the screen: never a search */
  | { kind: 'blocked' }
  | null;

export interface QuestionOptions {
  counties: readonly string[];
  /** a Confirm card is open: details alone do not start a search */
  confirmOpen: boolean;
}

// ---------------------------------------------------------------------------
// Word tables. Folded: lower case, no accents, no apostrophes ("what's" is "whats").
// ---------------------------------------------------------------------------

const NUM = '(?:\\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)';

const REFERENCE = ['the (?:first|second|third|fourth|fifth|last|next|top|bottom) one', '(?:first|second|third|last|that|this|same) one', 'number \\d+', 'no \\d+', 'does it', 'do they have it',
  'el (?:primero|segundo|tercero|ultimo)', 'la (?:primera|segunda|tercera|ultima)', 'ese', 'esa', 'numero \\d+',
  '(?:this|that) (?:shelter|place|one|bed)', 'at this', 'at that',
  // one's own holds: "which beds are mine" is about holds, not a search
  'do i have', 'have i got', 'are mine', 'am i holding', 'i am holding', 'im holding', 'my (?:bed|beds|hold|holds|reservation|reservations)', 'mis (?:camas|reservas)', 'son mias', 'he reservado',
  'bed maintenance', 'mantenimiento de camas',
  // asking for the form or a page, not for beds
  'take me to', 'switch to', 'llevame a', 'cambia a', '(?:regular|full) (?:search|form|page)', 'search (?:form|page|screen)', 'busqueda (?:completa|normal)', 'pagina de busqueda',
  'camas? (?:separadas?|apartadas?|reservadas?)', '(?:camas|reservas) tengo', '(?:este|ese|esta|esa) (?:refugio|albergue|lugar|cama)'];
/** Questions about a fact or about the past, not about a bed tonight. */
const NOT_TONIGHT = ['how long', 'how much', 'how old', 'what time', 'when is', 'when does', 'when do', 'when can', 'when will', 'last night', 'last week', 'yesterday', 'did you', 'did he', 'did she', 'did they',
  'cuanto tiempo', 'cuanto cuesta', 'a que hora', 'cuando es', 'cuando abre', 'cuando cierra', 'cuando puedo', 'anoche', 'ayer'];
/** A word for people in general, said to the listener: "you guys" is not a man. */
const ADDRESS = ['you guys', 'hey guys', 'hi guys', 'thanks guys', 'ustedes'];
const BEDS = '(?:beds?|cots?|openings?|spots?|spaces?|camas?|catres?|lugares?|espacios?|cupos?)';
const REPORT = [`(?:we have|weve got|we got|we now have|i have|ive got|theres|there are|tenemos|tengo|nos quedan|me quedan|quedan) ${NUM}(?: (?:more|open|free|empty|available|extra|other))? ${BEDS}`, 'we are full', 'were full', 'we re full', 'im full', 'estamos llenos', 'estamos llenas', 'estamos completos', 'estoy lleno'];
const COUNT = '(?:\\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)';
/** A count of people or beds reported or changed: "we got three more families", "free 2 beds". Not a search unless a bed is asked for. */
const COUNT_REPORT = [`(?:we have|weve got|we got|got|tenemos|llegaron) (?:one |una? )?${COUNT}`, `(?:we have|weve got|we got|got|tenemos|llegaron) (?:one|a|an|un|una)`, 'took beds', 'tomaron camas', `(?:free|open|discharge|release|remove|libera|quita|saca) (?:one|una?|${COUNT})`];
const SET_ASIDE = [`${NUM} (?:beds?|cots?|camas?) (?:look|looks|are|is|seem|seems|estan|esta|se ven|parecen) (?:empty|open|free|vacant|vacias?|libres?|disponibles?)`];
const STATE = ['occupied', 'filled', 'taken', 'used', 'in use', 'ocupadas', 'ocupados', 'ocupada', 'ocupado', 'usadas', 'usados', 'en uso', 'full', 'closed', 'broken', 'out of service', 'out of order', 'not updated', 'lleno', 'llenos', 'llena', 'llenas', 'cerrado', 'cerrados', 'cerrada', 'roto', 'rotos', 'rota', 'rotas', 'fuera de servicio'];
const ACTION = ['hold', 'holds', 'holding', 'held', 'reserve', 'reserved', 'reserving', 'release', 'releasing', 'released (?:my|the|a|that|this|his|her) (?:hold|bed)', 'cancel', 'cancelled', 'canceled',
  'arrived', 'arrive', 'checked in', 'check in', 'checking in', 'update', 'updated', 'updating', 'turned away', 'turn away', 'unmet', 'add', 'added', 'create', 'edit', 'delete', 'remove',
  'call', 'report', 'export', 'set', 'mark', 'extend',
  // the verbs of the hold, release and count templates, so a near miss of one of them is never read as a search
  'grab', 'book', 'booked', 'claim', 'drop', 'free (?:my|the|this|that) (?:hold|reservation|bed)', 'undo', 'give up', 'let go', 'free up', 'freed up', 'open up', 'opened up', '(?:take|taking|took) (?:a |an |the |one |that |this )?(?:beds?|spot|space|place|cot)',
  'admit', 'admitted', 'intake', 'intakes', 'came in', 'showed up', 'checked out', 'check out', 'moved out', 'departed', 'exited', 'went home', 'are gone', 'plus', 'minus', 'subtract', 'enter',
  'couldnt place', 'could not place', 'not place', 'no pudimos', 'sin lugar', 'dejamos sin',
  'not coming', 'isnt coming', 'changed (?:his|her|their) mind', 'no show', 'didnt show', 'did not show',
  'separa', 'separar', 'guarda', 'toma', 'quita', 'quitar', 'suelta', 'deshaz', 'suma', 'sumar', 'ingresa', 'ingresar', 'ingreso', 'registra', 'registrar', 'ingresaron', 'entraron', 'entro', 'salieron', 'dejaron',
  'egresaron', 'egreso', 'liberaron', 'resta', 'restar', 'da de alta', 'dar de alta', 'saca', 'sacar', 'desocupa', 'pon', 'poner', 'marca', 'marcar', 'cambia', 'cambiar', 'no viene', 'no va a venir', 'cancelo',
  'rechazamos', 'se registraron', 'se desocuparon', 'quedaron libres', 'acaban de llegar', 'no llego', 'no se presento',
  'aparta', 'apartar', 'apartame', 'aparten', 'reserva', 'reservar', 'reserven', 'libera', 'liberar', 'cancela', 'cancelar', 'llego', 'llegaron', 'se fue', 'se fueron', 'actualiza', 'actualizar',
  'agrega', 'agregar', 'crea', 'crear', 'edita', 'editar', 'borra', 'borrar', 'elimina', 'eliminar', 'llama', 'llamar', 'reporta', 'reportar', 'exporta', 'exportar'];
/** "left" blocks only when nothing asks for a bed: "someone just left" is a report, "any beds left tonight" is a question. */
const LEFT = ['left', 'leaving', 'se fue', 'salio'];

const REQUEST = ['who has', 'who have', 'whos got', 'who will', 'which', 'is there', 'are there', 'any', 'anything', 'anyone', 'how many', 'need', 'needs', 'find', 'looking for', 'look for', 'search', 'show', 'list',
  'do you have', 'do we have', 'have any', 'got any', 'what is', 'whats', 'what are', 'what', 'where', 'checking on', 'check on', 'give us', 'give me', 'can i get', 'can we get', 'will they', 'will anyone', 'would anyone',
  'hay', 'busco', 'busca', 'buscamos', 'buscando', 'necesito', 'necesita', 'necesitan', 'necesitamos', 'donde', 'cuantas', 'cuantos', 'que', 'quien', 'tienen', 'tiene', 'quiero', 'dame', 'muestra', 'ver'];
const NEED_VERB = ['need', 'needs', 'needing', 'want', 'wants', 'looking for', 'necesita', 'necesito', 'necesitan', 'necesitamos', 'busca', 'busco', 'buscamos', 'quiere', 'quiero'];
const BED_CUE = ['bed', 'beds', 'cot', 'cots', 'shelter', 'shelters', 'space', 'spaces', 'room', 'rooms', 'place', 'places', 'opening', 'openings', 'vacancy', 'vacancies', 'available', 'availability',
  'anything open', 'whats open', 'what is open', 'something for', 'anything for', 'somewhere', 'sleep', 'stay', 'who will take', 'will take', 'take him', 'take her', 'take them', 'take us', 'take me', 'take my', 'where',
  'cama', 'camas', 'catre', 'catres', 'refugio', 'refugios', 'albergue', 'albergues', 'espacio', 'espacios', 'lugar', 'lugares', 'cupo', 'cupos', 'disponible', 'disponibles', 'disponibilidad',
  'dormir', 'quedar', 'quedarse', 'quedarnos', 'algo para', 'quien lo recibe', 'quien la recibe', 'quien los recibe', 'recibe', 'reciben', 'algo abierto', 'donde'];
const HOW_MANY = ['how many', 'cuantas', 'cuantos', 'number of', 'count of'];
const PLACE_WORD = ['in', 'near', 'around', 'by', 'at', 'close to', 'en', 'cerca de', 'por'];
/**
 * A starting point (location-and-map L6). Only the words that say "from here" or "from this place": "closest" and
 * "how far" stay location questions, which the safety checks answer before this file is reached.
 */
const NEAR = '(?:near to|near|around|close to|not (?:too )?far from|within (?:a few|\\d+|a couple(?: of)?) miles of|cerca del|cerca de|alrededor del|alrededor de|proxim[oa]s? a|cercan[oa]s? a|(?:en|a) los alrededores de|en la zona de|en el area de|por la zona de)';
const NEAR_ME = [`${NEAR} (?:me|us|here|my location|my area|where i am|where we are|where im at|mi|nosotros|aqui|aca|mi ubicacion|donde estoy|donde estamos)`,
  'use my location', 'usa mi ubicacion', 'usar mi ubicacion', 'en esta zona', 'por esta zona', 'en esta area', 'a mi alrededor', 'cercanos', 'cercanas', 'nearby', 'near by', 'close by', 'around here', 'in my area', 'in this area', 'aqui cerca', 'por aqui', 'por aca'];
const ZIP_WORD = '(?:zip code|zipcode|zip|codigo postal|cp)';
/** A ZIP code after a place word or a ZIP word. A bare five-digit number is not read as one. */
const NEAR_ZIP = new RegExp(` ((?:(?:${NEAR}|cerca|search from|start from|in|at|en)(?: the| el)?(?: ${ZIP_WORD})?|${ZIP_WORD}) \\d{5})(?= )`);
/** Up to three words after "near": a city or county name. Cut at the first word that is filler. */
/**
 * A name with one of these is a building or a street, not a city: it is reported as unused and never looked up,
 * so a shelter's name typed after "near" is not sent to the server. A slip of one counts as one.
 */
const LANDMARK = ['house', 'houses', 'home', 'homes', 'haven', 'shelter', 'center', 'centre', 'inn', 'mission', 'ministry', 'ministries', 'refuge', 'sanctuary', 'residence', 'hospital', 'clinic', 'church', 'school', 'college',
  'university', 'library', 'station', 'airport', 'mall', 'hotel', 'motel', 'apartments', 'building', 'tower', 'commons', 'street', 'avenue', 'road', 'drive', 'lane', 'boulevard', 'highway', 'blvd', 'ave', 'rd', 'hwy',
  'casa', 'hogar', 'refugio', 'albergue', 'centro', 'iglesia', 'escuela', 'calle', 'avenida', 'clinica', 'estacion'];
const isLandmark = (w: string) => LANDMARK.some((k) => k === w || (k.length >= MIN_CORRECTED && !ORDINARY.has(w) && oneSlip(w, k)));
const AFTER_NEAR = new RegExp(`(?:^| )${NEAR}$`);
/** Towns that open with a number word: Four Oaks, Seven Springs. */
/** "the Fayetteville area" */
const AREA_NAME = / ((?:in|around|near) the ([a-z]+(?: [a-z]+)?) area)(?= )/;
/** "near capacity" is a state, and "nc" is not part of the name. */
const NOT_A_NAME = new Set(['capacity', 'capacidad', 'nc', 'here', 'now', 'pls', 'plz', 'porfa', 'porfavor']);
const NUMBER_NAME = new Set(['three', 'four', 'five', 'six', 'seven', 'nine', 'ten']);
const NEAR_PLACE = new RegExp(` ${NEAR} ([a-z]+(?: [a-z]+){0,2})(?= )`);

/** Needs, matched as whole phrases before the negation check (D4 step 2). Value: the search filter. */
const NEEDS: Record<string, string[]> = {
  idNotRequired: ['no id required', 'no id requirement', 'id not required', 'id is not required', 'doesnt require id', 'dont require id', 'does not require id', 'doesnt require an id', 'dont require an id', 'no id', 'no i d', 'no ids', 'without id', 'without an id', 'without any id', 'no identification', 'without identification', 'doesnt have id', 'doesnt have an id', 'does not have id', 'does not have an id',
    'dont have id', 'dont have an id', 'has no id', 'have no id', 'lost his id', 'lost her id', 'lost my id', 'lost their id', 'id was stolen',
    'sin identificacion', 'sin id', 'no tiene identificacion', 'no tengo identificacion', 'no trae identificacion', 'no traigo identificacion', 'no tienen identificacion', 'perdio su identificacion'],
  sobrietyNotRequired: ['no sobriety requirement', 'no sobriety', 'without sobriety', 'sobriety not required', 'sobriety is not required', 'doesnt require sobriety', 'dont require sobriety', 'does not require sobriety', 'not sober', 'isnt sober', 'is not sober', 'has been drinking', 'have been drinking', 'been drinking', 'is drinking', 'was drinking', 'drunk', 'intoxicated', 'under the influence', 'still using', 'actively using',
    'no esta sobrio', 'no esta sobria', 'ha estado tomando', 'ha estado bebiendo', 'estuvo tomando', 'estuvo bebiendo', 'borracho', 'borracha', 'tomado', 'tomada'],
  referralNotRequired: ['no referral required', 'referral not required', 'referral is not required', 'doesnt require a referral', 'dont require a referral', 'does not require a referral', 'no referral', 'no referrals', 'without a referral', 'without referral', 'no referral needed', 'walk in', 'walk ins', 'walkin', 'walkins', 'walk up',
    'sin referido', 'sin referencia', 'sin remision', 'sin cita'],
  acceptsFelonies: ['people with a record', 'someone with a record', 'with a record', 'has a record', 'criminal record', 'felony friendly', 'accept felonies', 'accepts felonies', 'take felonies', 'takes felonies', 'takes felons',
    'felony conviction', 'felony convictions', 'felony', 'felonies', 'felon', 'felons', 'con antecedentes', 'antecedentes penales', 'antecedentes', 'delitos graves', 'delito grave'],
  petsAllowed: ['pet friendly', 'pets ok', 'emotional support animal', 'pets', 'pet', 'dogs', 'dog', 'cats', 'cat', 'puppy', 'kitten', 'mascotas', 'mascota', 'perros', 'perro', 'perrito', 'gatos', 'gato'],
  wheelchairAccessible: ['wheelchair accessible', 'in a wheelchair', 'uses a wheelchair', 'wheelchair', 'accessible', 'ada accessible', 'ada', 'walker', 'silla de ruedas', 'en silla de ruedas', 'accesible', 'accesibles', 'andador'],
};
/**
 * A need word that is not a need: reported as unused, never searched on. A service animal is not a pet:
 * searching on "pets allowed" would hide every shelter that takes no pets.
 */
const NOT_A_NEED = [...SERVICE_ANIMALS,
  '(?:afraid|scared|terrified|frightened) of (?:dogs|cats|pets|animals)', 'allergic to (?:dogs|cats|pets|animals)', 'miedo a los (?:perros|gatos|animales)', 'alergic[oa] a los (?:perros|gatos|animales)'];

/**
 * Kinds of shelter, as whole phrases (chat-task-coverage 2.10). Never one word that also describes a person
 * or a night: "it is an emergency" and "he has mental health issues" name no kind of shelter. The DV kind is
 * not here: those searches keep the rules they have. Checked in this order, the longer kinds first.
 */
const KIND = '(?:housing|shelters?|programs?|beds?|living|homes?|houses?|placements?|units?)';
const LUGAR = '(?:viviendas?|refugios?|albergues?|programas?|camas?(?: en (?:refugios?|albergues?))?|alojamientos?|casas?)';
const TYPES: Array<[string, string[]]> = [
  ['REENTRY_TRANSITIONAL', [`re ?entry (?:transitional )?${KIND}`, `${LUGAR} (?:transitoria |transicional )?de (?:reingreso|reinsercion)`]],
  ['TRANSITIONAL', [`transitional ${KIND}`, `${LUGAR} (?:transitori[oa]s?|transicional(?:es)?|de transicion)`]],
  ['PERMANENT_SUPPORTIVE', [`permanent supportive(?: ${KIND})?`, 'permanent housing', 'psh', `${LUGAR} (?:de apoyo )?permanentes?`]],
  ['RAPID_REHOUSING', ['rapid re ?housing', 'rrh', 'realojamiento rapido']],
  ['SUBSTANCE_USE_TREATMENT', [`substance (?:use|abuse) (?:treatment|${KIND})(?: ${KIND})?`, `(?:recovery|rehab|detox|sober living) ${KIND}`, 'sober living', '(?:tratamiento|programas?) (?:por|de|para) (?:el )?uso de sustancias', `${LUGAR} de (?:recuperacion|rehabilitacion)`]],
  ['MENTAL_HEALTH_TREATMENT', [`mental health (?:treatment|${KIND})(?: ${KIND})?`, 'tratamiento de salud mental', `${LUGAR} de salud mental`]],
  ['EMERGENCY', ['emergency (?:shelters?|housing)', '(?:refugios?|albergues?) de emergencia']],
];

const NEGATION = ['not', 'no', 'except', 'without', 'excluding', 'but no', 'sin', 'excepto', 'menos', 'salvo', 'ni'];

const PREGNANT = ['pregnant', 'expecting', 'embarazada', 'embarazadas'];
const COUPLE = ['couple', 'couples', 'pareja', 'parejas', 'somos pareja', 'my (?:wife|husband|partner|girlfriend|boyfriend) and (?:i|me)', 'me and my (?:wife|husband|partner|girlfriend|boyfriend)', 'mi (?:esposa|esposo|pareja) y yo'];
const AGE = [`(\\d{1,3}) (?:year|years|yr|yrs) olds?`, `(\\d{1,3}) (?:yo|y o)`, `aged? (\\d{1,3})`, `(?:de )?(\\d{1,3}) anos`, `(?:he is|she is|hes|shes|client is|who is|is) (\\d{1,3})(?! (?:beds?|cots?|kids?|children|people|men|women|hours?|days?|nights?|weeks?|months?))`];
const OWN_CHILD = ['son', 'daughter', 'kid', 'child', 'boy', 'girl', 'baby', 'teenager', 'teen', 'hijo', 'hija', 'nino', 'nina', 'bebe'];
const OWN = '(?:my|our|mi|nuestro|nuestra)';
const PARENT = ['single mom', 'single mother', 'single dad', 'single father', 'single parent', 'mom', 'mother', 'mum', 'mommy', 'momma', 'mama', 'dad', 'father', 'daddy', 'papa', 'madre', 'padre', 'parent', 'parents', 'guardian', 'grandmother', 'grandma', 'grandfather', 'abuela', 'abuelo'];
const THEIR = '(?:his|her|their|su|sus|the kids|the childs)';
const CHILD = ['kids', 'kid', 'children', 'child', 'son', 'sons', 'daughter', 'daughters', 'baby', 'babies', 'toddler', 'toddlers', 'infant', 'infants', 'newborn', 'little one', 'little ones', 'grandkids', 'grandchildren',
  'ninos', 'nino', 'ninas', 'nina', 'hijos', 'hijo', 'hijas', 'hija', 'bebe', 'bebes', 'nietos'];
const MINOR = ['unaccompanied minor', 'unaccompanied youth', 'minor', 'minors', 'underage', 'under 18', 'under eighteen', 'menor de edad', 'menores de edad', 'menor', 'menores'];
const TEEN = ['teenager', 'teenagers', 'teen', 'teens', 'young person', 'young people', 'young adult', 'young adults', 'youth', 'youths', 'adolescent', 'adolescente', 'adolescentes', 'joven', 'jovenes', 'muchacho', 'muchacha', 'chavo', 'chava'];
const VETERAN = ['veteran', 'veterans', 'vet', 'vets', 'veterano', 'veteranos', 'veterana', 'veteranas'];
const WOMEN_ONLY = ['women only', 'womens only', 'woman only', 'only women', 'only for women', 'female only', 'females only', 'all women', 'all female', 'solo mujeres', 'solo para mujeres', 'solamente mujeres', 'unicamente mujeres', 'nada mas mujeres'];
const MAN = ['man', 'men', 'mans', 'mens', 'guy', 'guys', 'male', 'males', 'gentleman', 'gentlemen', 'dude', 'fella', 'hombre', 'hombres', 'varon', 'varones', 'senor', 'caballero', 'masculino'];
const WOMAN = ['woman', 'women', 'womans', 'womens', 'female', 'females', 'lady', 'ladies', 'gal', 'mujer', 'mujeres', 'senora', 'dama', 'damas', 'femenino'];
const FAMILY = ['family with children', 'family with kids', 'family', 'families', 'familia con ninos', 'familia con hijos', 'familia', 'familias'];
const SINGLE_ADULT = ['single adult', 'single adults', 'single', 'singles', 'one adult', 'adult', 'adults', 'individual', 'individuals', 'adulto solo', 'adulta sola', 'persona sola', 'soltero', 'soltera', 'solteros', 'adulto', 'adulta', 'adultos'];

/** Counties whose name is also an ordinary word or a common name: they count only after a place word or beside "county" (D4 step 5). */
const COUNTY_NEEDS_CONTEXT = new Set(['alexander', 'ashe', 'avery', 'burke', 'camden', 'cherokee', 'clay', 'cleveland', 'columbus', 'craven', 'cumberland', 'dare', 'davidson', 'davie', 'franklin', 'gates', 'graham', 'greene',
  'halifax', 'henderson', 'hyde', 'jackson', 'jones', 'lee', 'lincoln', 'macon', 'madison', 'martin', 'mitchell', 'montgomery', 'moore', 'nash', 'orange', 'person', 'polk', 'richmond', 'scotland', 'stokes', 'union', 'vance',
  'wake', 'warren', 'washington', 'wayne', 'wilson']);

/** Words that carry no detail. Anything not here and not used is reported back as unused. */
const FILLER = new Set(`a an the this that these those some any anyone anybody someone somebody anything something everything all every each both other another more most
i me my mine we us our ours you your yours he him his she her hers they them their theirs it its who whom whose what which when why how where there here
is are am was were be been being do does did done doing has have had having can could will would shall should may might must
many much left whats wheres thats theres im hes shes theyre youre dont doesnt didnt cant wont isnt arent lets ill ive weve id
to for of in on at by with from about into onto over under up out off as than then so if or and but nor yet also too very really just only even still again already always
please thanks thank hi hello hey ok okay yes yeah yep
need needs needing want wants wanted looking look find finding search searching show list get getting got give gives send sending take takes taking taken accept accepts accepting accepted bring put go going goes come coming
know tell say said ask asking help helps check checking see seeing try trying
bed beds cot cots shelter shelters space spaces room rooms place places opening openings vacancy vacancies available availability open free empty somewhere anywhere sleep sleeping stay staying
tonight today now right currently tonite night nights evening asap immediately soon quickly
person people persons folks client clients patient patients guest guests friend friends someone individual
one two three four five six seven eight nine ten
emergency happens shows happen
el la los las un una unos unas lo le les al del este esta estos estas ese esa esos esas eso esto algo alguien alguna alguno algun todo todos toda todas cada otro otra mas
yo mi mis me nosotros nos nuestro nuestra tu tus su sus el ella ellos ellas usted ustedes se quien quienes que cual cuales cuando como donde aqui ahi alli
es son soy somos esta estan estoy estamos ser estar hay habia tiene tienen tengo tenemos puede pueden puedo podemos podria
a de en con por para sin sobre entre hasta desde hacia y o pero ni si tambien muy ya solo
favor gracias hola si cuantas cuantos cuanta cuanto tan aun todavia ahi nada nadie alguna vez
necesito necesita necesitan necesitamos busco busca buscamos buscando quiero quiere encontrar encuentro dame muestra ver recibe reciben recibir acepta acepte aceptan aceptar
cama camas catre refugio refugios albergue albergues espacio espacios lugar lugares cupo cupos disponible disponibles disponibilidad abierto abiertos libre libres dormir quedar quedarse quedarnos
esta noche hoy ahora ahorita pronto
persona personas cliente clientes paciente amigo amiga gente
uno dos tres cuatro cinco seis siete ocho nueve diez emergencia`.split(/\s+/));

/** Known words that are no slip of anything: "released" about a person is not "release" (D4). Reported as unused. */
const NOT_A_SLIP = new Set(['released', 'releases', 'discharged', 'discharge', 'discharges', 'holding', 'called', 'calls', 'reports', 'reported', 'adds', 'holder']);

/** Common slips the one-slip rule cannot reach (D12). */
const ALIAS: Record<string, string> = { fnid: 'find', tonite: 'tonight', '2nite': 'tonight', wemon: 'women', wimmin: 'women', womn: 'woman', womyn: 'women', mens: 'men', yr: 'year', yrs: 'years', bedz: 'beds', fam: 'family' };

// ---------------------------------------------------------------------------

function words(list: readonly string[]): string[] {
  const out: string[] = [];
  for (const p of list) if (!/[\\(?[]/.test(p)) out.push(...p.split(' '));
  return out;
}
/** Meaning of each word that a slip may be corrected towards: two candidates with one meaning need no question. */
const MEANING = new Map<string, string>();
function mean(key: string, list: readonly string[]) { for (const w of words(list)) if (!MEANING.has(w)) MEANING.set(w, key); }
for (const [need, list] of Object.entries(NEEDS)) mean(need, list);
mean('pregnant', PREGNANT); mean('couple', COUPLE.slice(0, 4)); mean('parent', PARENT); mean('child', CHILD); mean('minor', MINOR); mean('teen', TEEN); mean('veteran', VETERAN);
mean('man', MAN); mean('woman', WOMAN); mean('family', FAMILY); mean('adult', SINGLE_ADULT); mean('action', ACTION); mean('state', STATE); mean('bed', BED_CUE); mean('request', REQUEST);

/** Meanings that are details of a search: a negation beside one of these stops the search. */
const DETAIL = new Set([...Object.keys(NEEDS), 'pregnant', 'couple', 'parent', 'child', 'minor', 'teen', 'veteran', 'man', 'woman', 'family', 'adult']);

/** Every word the matcher may correct a slip towards. Exported for the ordinary-words build and its test. */
export const QUESTION_KNOWN: ReadonlySet<string> = new Set([...MEANING.keys()].filter((w) => /^[a-z]+$/.test(w)));

const alt = (list: readonly string[]) => [...list].sort((a, b) => b.length - a.length).join('|');
/** Matches a phrase between spaces. The leading space is part of the match; the phrase is group 1. */
const phrase = (list: readonly string[]) => new RegExp(` (${alt(list)})(?= )`);
const RX = {
  reference: phrase(REFERENCE), countReport: phrase(COUNT_REPORT), notTonight: phrase(NOT_TONIGHT), address: phrase(ADDRESS), report: phrase(REPORT), setAside: phrase(SET_ASIDE), state: phrase(STATE), action: phrase(ACTION), left: phrase(LEFT),
  request: phrase(REQUEST), needVerb: phrase(NEED_VERB), bedCue: phrase(BED_CUE), howMany: phrase(HOW_MANY), placeWord: phrase(PLACE_WORD),
  notANeed: phrase(NOT_A_NEED), negation: phrase(NEGATION), pregnant: phrase(PREGNANT), couple: phrase(COUPLE), age: phrase(AGE),
  ownChild: new RegExp(` (${OWN} (?:(?:\\d{1,3} (?:year|years|yr|yrs) old|little|oldest|youngest|older|younger|baby|teenage|adult|grown) )?(?:${alt(OWN_CHILD)})(?: de \\d{1,3}(?: anos)?)?)(?= )`),
  ownChildren: new RegExp(` (${OWN}|mis|nuestros) (?:${NUM} )?(?:kids|children|sons|daughters|babies|hijos|hijas|ninos|ninas)(?= )`),
  theirParent: new RegExp(` (${THEIR} (?:${alt(PARENT)}))(?= )`),
  parent: phrase(PARENT), child: phrase(CHILD), minor: phrase(MINOR), teen: phrase(TEEN), veteran: phrase(VETERAN), womenOnly: phrase(WOMEN_ONLY), man: phrase(MAN), woman: phrase(WOMAN),
  family: phrase(FAMILY), singleAdult: phrase(SINGLE_ADULT),
  year: / ((?:from|in|since|back in|de|del|desde|en) (?:19|20)\d\d)(?= )/,
  count: new RegExp(` (${NUM})(?= (?:${alt([...MAN, ...WOMAN, ...CHILD, ...VETERAN, 'people', 'adults', 'personas', 'beds', 'bed', 'camas', 'cama'])}) )`),
  /** "a man, 68": the number after a gender word is an age; only the number is taken */
  ageAfter: new RegExp(` (?:${alt([...MAN, ...WOMAN])}) (?:de )?(\\d{1,3})(?! (?:beds?|cots?|kids?|children|people|hours?|days?|nights?|weeks?|months?) )(?= )`),
  /** a count that opens the sentence reads as a report ("3 women in"), so details alone do not start a search there */
  leadingCount: / (?:\d+|two|three|four|five|six|seven|eight|nine|ten|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez) /y,
  familyOf: new RegExp(` ((?:family|families|familia|household|group|party|grupo) (?:of|de) ${NUM})(?= )`),
  pronoun: / (he|she|they|my|hes|shes|theyre|him|her|el|ella|ellos|ellas|mi|mis|su|sus) /,
};
const TYPE_RX = TYPES.map(([type, list]) => [type, phrase(list)] as const);
const NEED_RX = Object.entries(NEEDS).map(([feature, list]) => [feature, phrase(list)] as const);

interface Typed { word: string; breakBefore: boolean }

/** The sentence as words, each free, used or reported as unused. Phrases are matched over the free words only. */
class Sentence {
  readonly words: string[];
  /** the same words as the user typed them, for the echo of unused words (D7) */
  private readonly shown: string[];
  /** punctuation came before this word: a run of unused words ends there */
  private readonly breakBefore: boolean[];
  private readonly mark: Array<'' | 'used' | 'unused'>;
  constructor(text: string, typed: readonly Typed[]) {
    this.words = text.split(' ').filter(Boolean);
    const aligned = typed.length === this.words.length;
    this.shown = aligned ? typed.map((w) => w.word) : this.words;
    this.breakBefore = this.words.map((_, i) => aligned && typed[i].breakBefore);
    this.mark = this.words.map(() => '');
  }
  /** the first match of `re` over the free words, without taking it */
  peek(re: RegExp): RegExpExecArray | null { return re.exec(this.free()); }
  /** every word, whether used or not: for the gate, which reads the whole sentence */
  all(): string { return ` ${this.words.join(' ')} `; }
  private free(): string { return ` ${this.words.map((w, i) => (this.mark[i] ? '#'.repeat(w.length) : w)).join(' ')} `; }
  has(re: RegExp): boolean { return re.test(this.free()); }
  /** Takes the first match out of the free words. Returns the capture groups, or null. */
  take(re: RegExp, as: 'used' | 'unused' = 'used'): RegExpExecArray | null {
    const text = this.free();
    const m = re.exec(text);
    if (!m) return null;
    // group 1 ends the match; anything before it (a word the phrase leans on) is left free
    const from = m.index + m[0].length - m[1].length, to = from + m[1].length;
    let at = 1;
    this.words.forEach((w, i) => { if (at >= from && at < to) this.mark[i] = as; at += w.length + 1; });
    return m;
  }
  takeAll(re: RegExp, as: 'used' | 'unused' = 'used'): number { let n = 0; while (this.take(re, as)) n += 1; return n; }
  index(re: RegExp): number { const m = re.exec(this.free()); return m ? this.free().slice(0, m.index + 1).split(' ').length - 2 : -1; }
  /** Words nobody used that are not filler, as runs in the user's own order; small joining words inside a run are kept. */
  leftovers(): string[] {
    const JOIN = new Set(['the', 'a', 'an', 'of', 'to', 'el', 'la', 'de', 'del']);
    const out: string[] = [];
    let run: string[] = [], gap: string[] = [];
    const flush = () => { if (run.length) out.push(run.join(' ')); run = []; gap = []; };
    this.words.forEach((w, i) => {
      if (this.breakBefore[i]) flush();
      const loose = this.mark[i] === 'unused' || (this.mark[i] === '' && !FILLER.has(w));
      if (loose) { run.push(...gap, this.shown[i]); gap = []; }
      else if (run.length && this.mark[i] === '' && JOIN.has(w)) gap.push(this.shown[i]);
      else flush();
    });
    flush();
    return out;
  }
}

/** The known words one slip from `tok`, or none when the word is known, ordinary, short or not letters (D12). */
export function slipsOfQuestionWord(tok: string, known: ReadonlySet<string> = QUESTION_KNOWN): string[] {
  if (tok.length < MIN_CORRECTED - 1 || known.has(tok) || FILLER.has(tok) || ORDINARY.has(tok) || NOT_A_SLIP.has(tok) || !/^[a-z]+$/.test(tok)) return [];
  return [...known].filter((k) => k.length >= MIN_CORRECTED && oneSlip(tok, k));
}

/** Folded words with aliases and spelling slips resolved. `unsure`: a slip fits words with different meanings. */
function readWords(raw: string, counties: readonly string[]): { text: string; typed: Typed[]; unsure: boolean } {
  const base = prepare(raw).replace(/'/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/(\d)(?=[a-z])|([a-z])(?=\d)/g, '$1$2 ').replace(/\s+/g, ' ').trim();
  const typed: Typed[] = [];
  let pause = false;
  for (const m of raw.normalize('NFKC').replace(/['‘’]/g, '').replace(/(\p{N})(?=\p{L})|(\p{L})(?=\p{N})/gu, '$1$2 ').matchAll(/[\p{L}\p{N}]+|[,.;:?!¿¡()]+/gu)) {
    if (/[\p{L}\p{N}]/u.test(m[0])) { typed.push({ word: m[0], breakBefore: pause }); pause = false; } else pause = true;
  }
  const known = new Set(QUESTION_KNOWN);
  for (const c of counties) for (const w of prepare(c).split(' ')) known.add(w);
  let unsure = false;
  const toks = base.split(' ');
  const out = toks.map((tok, i) => {
    if (ALIAS[tok]) return ALIAS[tok];
    const near = slipsOfQuestionWord(tok, known);
    if (near.length === 0) return tok;
    const meanings = new Set(near.map((k) => MEANING.get(k) ?? `county:${k}`));
    // a name after "near" is a place, not a slip of a detail: the town of Elon is not "felon"
    if (AFTER_NEAR.test(toks.slice(0, i).join(' ')) && ![...meanings].every((m) => m.startsWith('county:'))) return tok;
    if (meanings.size > 1) {
      // two counties: left as typed and reported as unused; two different details: chat asks
      if (![...meanings].every((m) => m.startsWith('county:'))) unsure = true;
      return tok;
    }
    return near[0];
  });
  return { text: out.join(' '), typed, unsure };
}

function countyOf(s: Sentence, counties: readonly string[]): string | undefined {
  const whole = s.words.join(' ');
  for (const county of [...counties].sort((a, b) => b.length - a.length)) {
    const name = prepare(county).replace(/[^a-z0-9 ]/g, ' ').trim();
    if (!name) continue;
    const beside = new RegExp(` ((?:condado (?:de )?${name})|(?:${name} (?:county|co)))(?= )`);
    const after = new RegExp(` ((?:in|near|around|from|en|cerca de|de|por) ${name})(?= )`);
    const bare = new RegExp(` (${name})(?= )`);
    const hit = s.take(beside) ?? s.take(after) ?? (COUNTY_NEEDS_CONTEXT.has(name) && whole !== name ? null : s.take(bare));
    if (hit) return county;
  }
  return undefined;
}

/** "got a veteran here, anything near Boone": the count opens a request, not a report */
const STARTS_SOMEWHERE = new RegExp(` (?:${NEAR}|in the [a-z ]+ area) `);
const NEAR_ZIP_RX = NEAR_ZIP;
const NEAR_ME_RX = phrase(NEAR_ME);

/** The name after "near", up to the first word that is not part of one. Building and street names give nothing. */
function nameAfterNear(s: Sentence): string[] {
  const named = s.peek(NEAR_PLACE);
  if (!named || named[1].split(' ').some(isLandmark) || / st$/.test(named[1])) return [];
  const kept: string[] = [];
  const all = named[1].split(' ');
  for (const [i, w] of all.entries()) {
    const known = FILLER.has(w) || MEANING.has(w) || NOT_A_NAME.has(w);
    const numberName = i === 0 && NUMBER_NAME.has(w) && all.length > 1 && !FILLER.has(all[1]) && !MEANING.has(all[1]);
    if (known && !numberName) break;
    kept.push(w);
  }
  return kept;
}
const takeName = (s: Sentence, name: string[]): Near | undefined => (name.length && s.take(new RegExp(` (${NEAR} ${name.join(' ')})(?= )`)) ? { place: name.join(' ') } : undefined);

/** A town whose name opens with a listed county's name and goes on. */
function townOf(s: Sentence, counties: readonly string[]): Near | undefined {
  const name = nameAfterNear(s);
  const text = name.join(' ');
  const longer = counties.some((c) => { const n = prepare(c); return text.startsWith(`${n} `) && !/^(?:county|co)\b/.test(text.slice(n.length + 1)); });
  return longer ? takeName(s, name) : undefined;
}

/** Where the list should start from, taken out of the free words. A county the tenant lists was taken before this. */
function nearOf(s: Sentence): Near | undefined {
  const zip = s.take(NEAR_ZIP_RX);
  if (zip) return { place: /\d{5}/.exec(zip[1])![0] };
  const place = takeName(s, nameAfterNear(s));
  if (place) return place;
  const area = s.peek(AREA_NAME);
  if (area && !area[2].split(' ').some((w) => isLandmark(w) || FILLER.has(w) || MEANING.has(w)) && s.take(AREA_NAME)) return { place: area[2] };
  if (s.take(NEAR_ME_RX)) return { me: true };
  // "cerca" alone says "near here"; before "de <something>" it named a place that could not be read
  return s.take(/ (cerca)(?= (?!del? ))/) ? { me: true } : undefined;
}

type AgeBand = 'under18' | 'youth' | 'adult';
const bandOf = (age: number): AgeBand => (age < 18 ? 'under18' : age <= 24 ? 'youth' : 'adult');

export function readQuestion(raw: string, opts: QuestionOptions): Question {
  const { text, typed, unsure } = readWords(raw, opts.counties);
  if (!text) return null;
  const s = new Sentence(text, typed);
  const all = s.all();

  // ---- 1. Gate: sentences that are never a search (D4 step 1) ----
  const asksForBed = RX.request.test(all) || RX.needVerb.test(all);
  // "do we have 2 beds for a family" asks; "we have 2 beds" reports
  const asksAboutOwn = / (?:do|does|did|can|could|will|would|should) (?:we|i|you) (?:have|got) /.test(all);
  if (RX.reference.test(all) || (RX.report.test(all) && !asksAboutOwn)) return { kind: 'blocked' };
  if (RX.setAside.test(all) && !/ (?:any|is there|are there|how many|need|needs|find|hay|cuantas|cuantos|necesito|necesita|busco) /.test(all)) return { kind: 'setAside' };
  if (RX.state.test(all) || RX.action.test(all) || RX.notTonight.test(all)) return { kind: 'blocked' };
  if (RX.left.test(all) && !asksForBed) return { kind: 'blocked' };
  if (RX.countReport.test(all) && !RX.needVerb.test(all) && !asksAboutOwn && !(RX.request.test(all) && STARTS_SOMEWHERE.test(all))) return { kind: 'blocked' };

  // ---- 2. Needs, as whole phrases (D4 step 2) ----
  s.takeAll(RX.notANeed, 'unused');
  s.takeAll(RX.address);
  s.takeAll(RX.year);
  const features: string[] = [];
  for (const [feature, re] of NEED_RX) if (s.takeAll(re) > 0) features.push(feature);

  const types: string[] = [];
  for (const [type, re] of TYPE_RX) if (s.takeAll(re) > 0) types.push(type);

  // "near Wake Forest" is the town, not Wake County
  const town = townOf(s, opts.counties);
  const county = town ? undefined : countyOf(s, opts.counties);
  const near = town ?? nearOf(s);
  const bedCue = RX.bedCue.test(all);
  const needVerb = RX.needVerb.test(all);

  // ---- 3. People (D5) ----
  if (s.has(RX.pregnant)) return ask('pregnant', ['WOMEN_ONLY', 'FAMILY_WITH_CHILDREN']);
  if (s.has(RX.couple)) return ask('couple', ['SINGLE_ADULT']);

  const ownChild = s.take(RX.ownChild);
  let age: number | undefined;
  if (ownChild) {
    const m = /(\d{1,3})/.exec(ownChild[1]);
    if (m) age = Number(m[1]);
    else if (/ (?:baby|bebe|little) /.test(`${ownChild[1]} `)) age = 1;
  }
  for (let m = s.take(RX.age); m; m = s.take(RX.age)) { const n = Number(m.slice(2).find((g) => g !== undefined)); if (age === undefined && n > 0 && n < 120) age = n; }
  const after = s.take(RX.ageAfter);
  if (after && age === undefined) age = Number(after[1]);
  const band = age === undefined ? undefined : bandOf(age);
  const ownChildren = s.take(RX.ownChildren) !== null;
  s.takeAll(RX.count);
  const theirParent = s.takeAll(RX.theirParent) > 0;
  const parent = s.takeAll(RX.parent) > 0;
  const child = s.takeAll(RX.child) > 0;
  const minor = s.takeAll(RX.minor) > 0;
  const teen = s.takeAll(RX.teen) > 0;
  const veteran = s.takeAll(RX.veteran) > 0;
  const womenOnly = s.takeAll(RX.womenOnly) > 0;
  const man = s.takeAll(RX.man) > 0;
  const woman = s.takeAll(RX.woman) > 0;
  const family = s.takeAll(RX.familyOf) + s.takeAll(RX.family) > 0;
  const singleAdult = s.takeAll(RX.singleAdult) > 0;

  // ---- 4. Negation next to anything understood (D4 step 3) ----
  const neg = s.index(RX.negation);
  const understood = features.length > 0 || types.length > 0 || age !== undefined || ownChild !== null || ownChildren || parent || child || minor || teen || veteran || womenOnly || man || woman || family || singleAdult;
  if (neg >= 0 && understood && s.words.slice(neg + 1, neg + 5).some((w) => DETAIL.has(MEANING.get(w) ?? ''))) return ask('negation');

  let population: string | undefined;
  let also: string[] = [];
  let genderNote = false;
  let childAgeNote = false;

  if (ownChild) {
    if (band === undefined) return ask('childAge', ['FAMILY_WITH_CHILDREN', 'SINGLE_ADULT']);
    if (band !== 'under18') return ask('adultChild', ['SINGLE_ADULT', band === 'youth' ? 'YOUTH_18_24' : 'SINGLE_ADULT']);
    population = 'FAMILY_WITH_CHILDREN'; childAgeNote = true;
  } else if (band === 'under18' && theirParent) {
    return ask('parent', ['FAMILY_WITH_CHILDREN', 'YOUTH_UNDER_18']);
  } else if (ownChildren || child || (parent && band === 'under18')) {
    // an adult with a child: the family beds, whatever gender word came with it
    population = 'FAMILY_WITH_CHILDREN';
    if (veteran) return ask('group', ['FAMILY_WITH_CHILDREN', 'VETERAN']);
  } else {
    const named: string[] = [];
    if (family) named.push('FAMILY_WITH_CHILDREN');
    if (veteran) named.push('VETERAN');
    if (minor || band === 'under18') named.push('YOUTH_UNDER_18');
    else if (band === 'youth') named.push('YOUTH_18_24');
    if (womenOnly) named.push('WOMEN_ONLY');
    // a gender word or "adult" beside a family is a second group; beside a veteran or an age it is not
    if (family && (man || woman || singleAdult)) named.push(woman ? 'WOMEN_ONLY' : 'SINGLE_ADULT');
    const distinct = [...new Set(named)];
    if (distinct.length > 1) return ask('group', distinct);
    if (distinct.length === 1) {
      population = distinct[0];
      genderNote = (man || woman) && population !== 'WOMEN_ONLY' && population !== 'FAMILY_WITH_CHILDREN';
    } else if (teen && band === undefined) {
      return ask('youth', ['YOUTH_UNDER_18', 'YOUTH_18_24']);
    } else if (woman) {
      population = 'WOMEN_ONLY'; also = ['SINGLE_ADULT']; genderNote = true;
    } else if (man) {
      population = 'SINGLE_ADULT'; genderNote = true;
    } else if (singleAdult || band === 'adult') {
      population = 'SINGLE_ADULT';
    } else if (parent) {
      // "a mom needs a bed": a woman, or a family? Ask.
      return ask('who');
    }
  }
  if (unsure) return ask('who');

  // ---- 5. Is this a bed question? (D4 step 1, the five rules) ----
  const placeWord = RX.placeWord.test(all);
  const details = population !== undefined || features.length > 0 || types.length > 0 || county !== undefined || near !== undefined;
  const unused = s.leftovers();
  const pronoun = RX.pronoun.test(all);
  RX.leadingCount.lastIndex = 0;
  const leadingCount = RX.leadingCount.test(all);
  const isQuestion =
    (bedCue && (asksForBed || details || unused.length === 0 || placeWord))
    || ((population !== undefined || features.length > 0 || age !== undefined) && needVerb)
    || (details && unused.length === 0 && !opts.confirmOpen && !pronoun && !leadingCount);
  if (!isQuestion) return null;
  return { kind: 'search', population, also, county, features, types, unused, howMany: RX.howMany.test(all), genderNote, childAgeNote, ...(near ? { near } : {}) };

  /** A question back, but only when the sentence is about a bed at all: "my son plays football" is not. */
  function ask(about: Ask, options?: string[]): Question {
    if (!bedCue && !needVerb) return null;
    return { kind: 'ask', about, keep: { county, features, types, ...(near ? { near } : {}) }, options: options ? [...new Set(options)] : undefined };
  }
}
