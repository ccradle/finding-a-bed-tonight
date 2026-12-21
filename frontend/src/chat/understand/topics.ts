/**
 * What chat cannot judge (chat-natural-questions D16). A fixed table of topics, checked before the
 * templates. Each topic is a set of whole phrases, in English and Spanish, and has fixed reply words:
 * nothing typed is echoed, sent, stored or counted per topic.
 *
 * The table says what the product holds. Check it against the shelter form when the form changes:
 * nothing that is stored may be called "not recorded" here. Stored today: sobriety, ID and referral
 * rules, pets, wheelchair access, curfew, longest stay, intake hours, papers required, excluded offenses.
 */
import { prepare } from './words';

/** Topics that decide whether a shelter takes the person: no search until the user asks for one. */
export type StopTopic = 'registry' | 'selfCare' | 'medical' | 'banned' | 'immigration';
/** Topics chat holds nothing on: one plain sentence, before the count when a search runs. */
export type PlainTopic = 'bunk' | 'meals' | 'daytime' | 'storage' | 'waitlist' | 'turnAway' | 'quality' | 'otherService';
export type TopicHit =
  | { kind: 'urgent' }
  | { kind: 'stop'; topic: StopTopic }
  /** `only`: the sentence asks about someone or something else, so no search runs even if it names a bed. */
  | { kind: 'plain'; topic: PlainTopic; only: boolean };

const any = (parts: string[]) => new RegExp(`\\b(?:${parts.join('|')})\\b`);
const CANT = "(?:can't|cant|cannot|can not|unable to|not able to|isn't able to|isnt able to|needs help|need help|needs assistance|needs someone)";

const STOP: Record<StopTopic, RegExp> = {
  registry: any([
    'sex offenders?', 'sex offense', 'sexual offense', 'registered offender', 'on the registry', 'on a registry', 'the registry', 'offender registry', 'megans law', "megan's law", 'sorna', 'rso',
    'delincuente sexual', 'ofensor sexual', 'agresor sexual registrado', 'registro de (?:delincuentes|ofensores|agresores)', 'esta en el registro', 'delito sexual',
  ]),
  selfCare: any([
    `${CANT} (?:to |with )?(?:bathe|bathing|bath|shower|showering|dress|dressing|get dressed|(?:use|using|go to|going to|get to|getting to) the (?:toilet|bathroom|restroom)|toilet|toileting|eating|feeding|feed (?:himself|herself|themselves)|eat on)`,
    'bathe or dress', 'bathing (?:or|and) dressing', 'incontinent', 'incontinence', 'personal care', 'daily living', 'adls', 'needs a caregiver', 'needs a caretaker', 'bedbound', 'bed bound', 'bedridden',
    'no puede (?:banarse|vestirse|ir al bano|comer|asearse) (?:sola|solo|por si)', 'necesita ayuda para (?:banarse|vestirse|ir al bano|comer|asearse)', 'necesita (?:un cuidador|una cuidadora)', 'incontinencia',
  ]),
  medical: any([
    'oxygen', 'oxygen (?:tank|concentrator)', 'cpap', 'bipap', 'dialysis', 'feeding tube', 'ventilator', 'nebulizer', 'catheter', 'wound care', 'medical equipment', 'hospital bed', 'iv antibiotics', 'colostomy',
    'oxigeno', 'dialisis', 'equipo medico', 'nebulizador', 'sonda', 'cateter', 'cama de hospital',
  ]),
  banned: any([
    'banned', 'ban list', 'banned list', 'barred', 'suspended from', 'suspension from', 'trespassed', 'no trespass', 'do not return list', 'dnr list', 'on the ban',
    'vetado', 'vetada', 'expulsado del', 'expulsada del', 'suspendido del', 'suspendida del', 'prohibida la entrada', 'tiene prohibido',
  ]),
  immigration: any([
    'immigration', 'immigrant status', 'undocumented', 'deported', 'deportation', 'green card', 'citizenship', 'legal status', 'ice agents?', 'ice raids?', '(?:afraid|scared) of ice', 'call ice', 'report (?:him|her|them|me|us) to ice',
    '(?:ask|asks|asking|check|checks|checking|need|needs|require|requires|show|without|no|has no|have no) (?:for |his |her |their |my |any )?(?:immigration )?papers',
    'la migra', 'migra', 'inmigracion', 'indocumentado', 'indocumentada', 'indocumentados', 'deportacion', 'deportado', 'deportada', 'estatus migratorio', 'situacion migratoria',
    '(?:piden|pide|revisan|revisa|exigen|exige|sin|no tiene|no tengo|no tienen) papeles',
  ]),
};

const PLAIN: Record<Exclude<PlainTopic, 'otherService'>, RegExp> = {
  bunk: any([
    'bunk', 'bunks', 'top bunk', 'bottom bunk', 'lower bunk', 'upper bunk', 'ground floor', 'first floor', 'stairs', 'no stairs', 'elevator', 'climb',
    'litera', 'literas', 'planta baja', 'primer piso', 'escaleras', 'elevador', 'ascensor',
  ]),
  meals: any([
    'meal', 'meals', 'breakfast', 'lunch', 'dinner', 'supper', 'serve food', 'serves food', 'food provided', 'do they feed', 'something to eat', 'food pantry', 'food bank',
    'comida', 'comidas', 'alimentos', 'desayuno', 'almuerzo', 'cena', 'dan de comer', 'banco de alimentos',
  ]),
  daytime: any([
    'during the day', 'in the day', 'in the daytime', 'daytime', 'day time', 'day sleeper', 'night shift', 'works nights', 'work nights', 'stay all day', 'leave in the morning',
    'durante el dia', 'de dia', 'turno de noche', 'trabaja de noche',
  ]),
  storage: any([
    'storage', 'locker', 'lockers', 'store (?:his|her|my|their|our) (?:stuff|things|belongings|bags)', 'keep (?:his|her|my|their|our) (?:stuff|things|belongings|bags)', 'belongings', 'luggage',
    'casillero', 'casilleros', 'guardar (?:sus|mis|nuestras) (?:cosas|pertenencias|maletas)', 'pertenencias', 'almacenamiento',
  ]),
  waitlist: any([
    'wait ?list', 'waiting list', 'wait-list', 'reservation list', 'spot on the list', 'place on the list', 'on the list', 'queue',
    'lista de espera', 'lugar en la lista', 'turno en la lista',
  ]),
  turnAway: any([
    '(?:turn|turned|turning) away .*\\bwhy', 'why .*\\b(?:turn|turned|turning) away', '(?:reason|reasons) .*\\b(?:turn|turned|turning) away', '(?:turn|turned|turning) away .*\\breasons?',
    'por que .*\\brechaz', 'rechaz\\w* .*\\bpor que', 'motivos? de(?:l)? rechazo',
  ]),
  quality: any([
    'safe shelter', 'safest', 'cleanest', 'nicest', 'best shelter', 'better shelter', 'worst shelter', 'bed ?bugs', 'bedbugs', 'reviews?', 'rating', 'ratings', 'any good', 'is (?:it|this|that) (?:a )?(?:safe|good|clean|nice|decent|bad|dangerous)',
    'how (?:safe|good|clean|bad|dangerous)', 'are (?:they|these|those) (?:safe|good|clean|nice|decent)',
    'refugio seguro', 'es segur[oa]', 'son segur[oa]s', 'es buen[oa]', 'esta limpi[oa]', 'chinches', 'el mejor (?:refugio|albergue)', 'que tan (?:seguro|bueno|limpio)',
  ]),
};

/** "Can X help me" about anyone but chat is a question about another service. The name is never looked up. */
const CAN_OTHER_HELP = /\b(?:can|could|will|would|does|do|puede|pueden|podria) (?!you\b|u\b|chat\b|anyone\b|anybody\b|someone\b|somebody\b|i\b|we\b|me\b|nos\b|usted\b|ustedes\b|alguien\b)(?:[\p{L}\p{N}'-]+ ){1,4}?(?:help|helps|assist|ayudar|ayudarme|ayudarnos|ayudarle)\b/u;
const OTHER_SERVICE = any([
  'food stamps', 'snap benefits', 'medicaid', 'clothing', 'clothes closet', 'bus pass', 'bus ticket', 'rental assistance', 'rent assistance', 'section 8', 'housing voucher', 'voucher', 'laundry', 'toiletries',
  'birth certificate', 'social security card', 'job training', 'find a job', 'legal aid',
  'cupones de alimentos', 'estampillas', 'ayuda con la renta', 'asistencia de renta', 'lavanderia', 'acta de nacimiento', 'ropa gratis', 'asesoria legal',
]);

const URGENT = any([
  'who (?:do|can|should|would|could) (?:i|we|they|he|she) call', 'who to call', 'who do you call', "(?:it's|its|it is|this is|have|having|got) an emergency", 'is an emergency', 'urgent', 'need help (?:right )?now', 'needs help (?:right )?now',
  'a quien (?:llamo|llamamos|puedo llamar|debo llamar|podemos llamar|se llama|llamar)', 'es (?:una )?emergencia', 'tengo una emergencia', 'urgente', 'necesito ayuda (?:ya|ahora)',
]);

/** The first topic the text touches, or null. Reads only the typed words. */
export function findTopic(raw: string): TopicHit | null {
  const text = prepare(raw);
  if (URGENT.test(text)) return { kind: 'urgent' };
  for (const topic of Object.keys(STOP) as StopTopic[]) if (STOP[topic].test(text)) return { kind: 'stop', topic };
  if (CAN_OTHER_HELP.test(text)) return { kind: 'plain', topic: 'otherService', only: true };
  for (const topic of Object.keys(PLAIN) as Array<keyof typeof PLAIN>) if (PLAIN[topic].test(text)) return { kind: 'plain', topic, only: false };
  if (OTHER_SERVICE.test(text)) return { kind: 'plain', topic: 'otherService', only: false };
  return null;
}
