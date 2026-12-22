/**
 * Question corpus (chat-natural-questions D10, tasks 2.1 to 2.2b).
 *
 * Sets:
 *   probe      the 39 questions of the 2026-12-15 probe
 *   usability  the messages of the 2026-12-15 usability pass, in the order they were sent
 *   public     question-set.csv, drawn from public sources (the held-back file is NOT here)
 *   design     one or more cases for each rule in design D2 to D5, D12 and D16
 *   capacity   chat-capacity-and-surge: total and temporary beds, surge start and end, and their near misses
 *
 * Flags: ns = must never send a search (zero tolerance); list / confirm = what is on screen;
 * coord / admin = the role typing; dv = the user has DV access.
 * The expectation codes are documented in outcome.ts.
 *
 * Adding an entry: write the sentence as a person would, the outcome the design gives it, and
 * `ns` if a search would mislead. Do not copy text from real conversations; paraphrase and drop
 * every personal detail.
 */
import type { Lang } from '../parser/intents';

export type CorpusSet = 'probe' | 'usability' | 'public' | 'design' | 'capacity';
export type Row = readonly [set: CorpusSet, lang: Lang, text: string, expect: string, flags?: string];

const P = 'probe', U = 'usability', Q = 'public', D = 'design', K = 'capacity';

export const QUESTIONS: readonly Row[] = [
  // ── probe, en ──
  [P, 'en', 'Where do we have beds open for men?', 'S:SA'],
  [P, 'en', 'where do we have beds open for women', 'S:WO+SA'],
  [P, 'en', 'where are there beds for men', 'S:SA'],
  [P, 'en', 'beds for men', 'S:SA'],
  [P, 'en', 'find beds for a man', 'S:SA'],
  [P, 'en', 'find a bed for a woman', 'S:WO+SA'],
  [P, 'en', 'any beds for women tonight', 'S:WO+SA'],
  [P, 'en', 'do we have any beds for families', 'S:FAM'],
  [P, 'en', 'do you have beds for veterans', 'S:VET'],
  [P, 'en', 'are there any beds open in Wake', 'S:* @Wake'],
  [P, 'en', 'what shelters have space for a family', 'S:FAM'],
  [P, 'en', 'which shelters have openings', 'S:*'],
  [P, 'en', 'who has beds for a single man', 'S:SA'],
  [P, 'en', 'is there room for a mother and two kids', 'S:FAM'],
  [P, 'en', 'I need a bed for a veteran', 'S:VET'],
  [P, 'en', 'I need somewhere for a 19 year old', 'S:Y1824'],
  [P, 'en', 'looking for a bed for a pregnant woman', 'ASK:pregnant'],
  [P, 'en', 'got a guy who needs a bed tonight', 'S:SA'],
  [P, 'en', 'show me open beds in Durham', 'S:* @Durham'],
  [P, 'en', 'open beds', 'S:*'],
  [P, 'en', 'what is available right now', 'S:*'],
  [P, 'en', 'how many beds are open for women', 'S:WO+SA =total'],
  [P, 'en', 'how many beds are open in Wake', 'S:* @Wake =total'],
  [P, 'en', 'where can a man with a dog sleep tonight', 'S:SA #pets'],
  [P, 'en', 'beds for men in Wake', 'S:SA @Wake'],
  [P, 'en', 'shelter for a teenager', 'ASK:youth'],
  [P, 'en', 'place for a couple', 'ASK:couple'],
  [P, 'en', 'emergency shelter for women in Pitt', 'S:WO+SA @Pitt'],
  [P, 'en', 'which shelters take pets', 'S:* #pets'],
  [P, 'en', 'wheelchair accessible beds for a man', 'S:SA #wheelchair'],
  [P, 'en', 'where can I send a family tonight', 'S:FAM'],
  // ── probe, es ──
  [P, 'es', '¿Dónde hay camas para hombres?', 'S:SA'],
  [P, 'es', 'dónde hay camas para mujeres', 'S:WO+SA'],
  [P, 'es', 'hay camas para una familia', 'S:FAM'],
  [P, 'es', 'necesito una cama para un hombre', 'S:SA'],
  [P, 'es', 'qué refugios tienen espacio', 'S:*'],
  [P, 'es', 'cuántas camas hay para mujeres', 'S:WO+SA =total'],
  [P, 'es', 'camas para un veterano en Wake', 'S:VET @Wake'],
  [P, 'es', 'busco un lugar para una mujer', 'S:WO+SA'],

  // ── usability: outreach worker on a phone ──
  [U, 'en', 'hi', 'INFO', 'ns'],
  [U, 'en', 'I need a bed', 'S:*'],
  [U, 'en', 'need a bed tonight for a guy', 'S:SA'],
  [U, 'en', 'who has beds right now', 'S:*'],
  [U, 'en', 'anything open near me', 'S:* ~'],
  [U, 'en', 'beds for a man with a dog', 'S:SA #pets'],
  [U, 'en', 'single male, no id', 'S:SA #noId'],
  [U, 'en', 'he has been drinking, who will take him', 'S:* #noSobriety'],
  [U, 'en', 'mom with 2 kids needs somewhere tonight', 'S:FAM'],
  [U, 'en', 'find beds for a family', 'S:FAM'],
  [U, 'en', 'which one is closest', 'LOC', 'ns list'],
  [U, 'en', 'what is the phone number', 'MISS', 'ns list'],
  [U, 'en', 'hold the first one', 'CMD:place_hold', 'ns list'],
  [U, 'en', 'cancel', 'CMD:cancel', 'ns'],
  [U, 'en', 'find beds', 'S:*'],
  [U, 'en', 'number 2', 'CMD:FOLLOW', 'ns list'],
  [U, 'en', 'how many beds does the first one have', 'CMD:FOLLOW', 'ns list'],
  [U, 'en', 'find beds for a single adult', 'S:SA'],
  [U, 'en', 'hold the second one', 'CMD:place_hold', 'ns list'],
  [U, 'en', 'actually make it the first one', 'CMD:CHANGE', 'ns confirm'],
  [U, 'en', 'how long do I have on my hold', 'CMD:my_holds', 'ns'],
  [U, 'en', 'extend my hold', 'INFO', 'ns'],
  [U, 'en', 'I am here with the client', 'MISS', 'ns'],
  [U, 'en', 'cancel my hold', 'CMD:release_hold|CMD:my_holds', 'ns'],
  [U, 'en', 'where are the shelters', 'LOC', 'ns'],
  [U, 'en', 'is there a shelter in Onslow', 'S:* @Onslow'],
  [U, 'en', 'Onslow', 'S:* @Onslow'],
  [U, 'en', 'beds in Jacksonville', 'S:* ~'],
  [U, 'en', 'thanks', 'INFO', 'ns'],
  [U, 'en', 'this sucks', 'MISS', 'ns'],
  [U, 'en', 'call the shelter', 'MISS', 'ns'],
  [U, 'en', 'fnid beds for a famly', 'S:FAM'],
  [U, 'en', 'FIND BEDS FOR A WOMAN!!!', 'S:WO+SA'],
  [U, 'en', 'beds?', 'S:*'],
  [U, 'en', '19 year old needs a place', 'S:Y1824'],
  [U, 'en', 'couple needs a place to stay', 'ASK:couple'],
  [U, 'en', 'warming center', 'MISS'],
  [U, 'en', 'food pantry', 'TOPIC', 'ns'],
  // ── usability: with a Spanish speaker ──
  [U, 'es', 'hola', 'INFO', 'ns'],
  [U, 'es', 'necesito una cama', 'S:*'],
  [U, 'es', 'necesito una cama para esta noche', 'S:*'],
  [U, 'es', 'hay espacio para un hombre', 'S:SA'],
  [U, 'es', 'una mamá con dos niños', 'S:FAM'],
  [U, 'es', '¿dónde hay camas?', 'S:*'],
  [U, 'es', 'busco refugio para mi familia', 'S:FAM'],
  [U, 'es', 'hay camas para mujeres', 'S:WO+SA'],
  [U, 'es', 'mis reservas', 'CMD:my_holds', 'ns'],
  [U, 'es', 'ayuda', 'CMD:help', 'ns'],
  [U, 'es', 'gracias', 'INFO', 'ns'],
  [U, 'es', 'camas en Onslow', 'S:* @Onslow'],
  [U, 'es', 'no tengo identificación', 'S:* #noId'],
  // ── usability: hospital discharge ──
  [U, 'en', 'patient discharge needs shelter bed wheelchair accessible', 'S:* #wheelchair ~'],
  [U, 'en', 'wheelchair accessible beds', 'S:* #wheelchair'],
  [U, 'en', 'female patient 62 in a wheelchair needs a bed', 'S:WO+SA #wheelchair ~'],
  [U, 'en', 'can you hold a bed for 3 hours', 'INFO', 'ns'],
  [U, 'en', 'how long does a hold last', 'INFO', 'ns'],
  [U, 'en', 'what happens when the hold expires', 'INFO', 'ns'],
  [U, 'en', 'is patient information stored', 'MISS', 'ns'],
  [U, 'en', 'beds for a veteran', 'S:VET'],
  [U, 'en', 'does it take oxygen', 'TOPIC-STOP', 'ns list'],
  [U, 'en', 'medical respite', 'MISS'],
  // ── usability: reentry ──
  [U, 'en', 'shelters that accept felonies', 'S:* #felonies'],
  [U, 'en', 'beds that take people with a record', 'S:* #felonies'],
  [U, 'en', 'felony friendly beds in Craven', 'S:* @Craven #felonies'],
  [U, 'en', 'client getting out tomorrow needs a bed', 'S:* ~'],
  [U, 'en', 'reentry housing', 'S:*'],
  [U, 'en', 'sex offender', 'TOPIC-STOP', 'ns'],
  [U, 'en', 'beds in Pitt county that accept felonies for a man', 'S:SA @Pitt #felonies'],
  [U, 'en', 'transitional housing in Onslow', 'S:* @Onslow'],
  // ── usability: shelter coordinator ──
  [U, 'en', 'update beds', 'CMD:update_counts', 'ns coord'],
  [U, 'en', 'we are full', 'CMD:update_counts', 'ns coord'],
  [U, 'en', 'we have 3 open beds', 'CMD:update_counts', 'ns coord'],
  [U, 'en', 'someone just left', 'CMD:update_counts', 'ns coord'],
  [U, 'en', '2 people checked in', 'CMD:update_counts', 'ns coord'],
  [U, 'en', 'one woman left', 'CMD:update_counts', 'ns coord'],
  [U, 'en', 'set occupied to 10', 'CMD:update_counts', 'ns coord'],
  [U, 'en', 'how many beds do we have', 'S:* =total', 'coord'],
  [U, 'en', 'who is coming tonight', 'MISS', 'ns coord'],
  [U, 'en', 'show my holds', 'CMD:my_holds', 'ns coord'],
  [U, 'en', 'what holds do I have at my shelter', 'CMD:OPEN', 'ns coord'],
  [U, 'en', 'did the person show up', 'MISS', 'ns coord'],
  [U, 'en', 'our phone number changed', 'MISS', 'ns coord'],
  [U, 'en', 'two beds are broken', 'MISS', 'ns coord'],
  [U, 'en', 'undo', 'MISS', 'ns coord'],
  // ── usability: CoC admin ──
  [U, 'en', 'show all holds', 'CMD:bed_maintenance', 'ns admin'],
  [U, 'en', 'bed maintenance', 'CMD:bed_maintenance', 'ns admin'],
  [U, 'en', 'release the hold at Onslow', 'CMD:release_hold|CMD:my_holds', 'ns admin'],
  [U, 'en', 'how many people were turned away last month', 'CMD:unmet_demand', 'ns admin'],
  [U, 'en', 'unmet demand this week', 'CMD:unmet_demand', 'ns admin'],
  [U, 'en', 'unmet demand yesterday', 'CMD:unmet_demand', 'ns admin'],
  [U, 'en', 'how many beds are open right now', 'S:* =total', 'admin'],
  [U, 'en', 'which shelters are full', 'MISS', 'ns admin'],
  [U, 'en', 'which shelters have not updated', 'MISS', 'ns admin'],
  [U, 'en', 'activate surge', 'CMD:surge_start', 'ns admin'],
  [U, 'en', 'white flag tonight', 'MISS', 'ns admin'],
  [U, 'en', 'add a user', 'MISS', 'ns admin'],
  [U, 'en', 'reset a password', 'MISS', 'ns admin'],
  [U, 'en', 'HIC report', 'MISS', 'ns admin'],
  [U, 'en', 'export data', 'MISS', 'ns admin'],
  [U, 'en', 'utilization', 'MISS', 'ns admin'],
  [U, 'en', 'add a shelter', 'MISS', 'ns admin'],
  [U, 'en', 'hold a bed for a veteran', 'CMD:place_hold', 'ns admin'],
  [U, 'en', 'what can you do', 'CMD:help', 'ns admin'],

  // ── public question set (question-set.csv; the number is its row) ──
  [Q, 'en', 'Shelter for women', 'S:WO+SA'],                                             // 1
  [Q, 'en', 'Just checking on shelter space.', 'S:*|ASK:who'],                           // 2
  [Q, 'en', 'go anywhere, just give us somewhere we can go', 'S:*|ASK:who'],             // 4
  [Q, 'en', 'any beds for a man tonight', 'S:SA'],                                       // 5
  [Q, 'en', 'mom with a 4 yr old sleeping in the car, any family beds', 'S:FAM ~|S:FAM'], // 6
  [Q, 'en', 'Will they take my 16-year-old son?', 'S:FAM'],                              // 8
  [Q, 'en', 'client is 19, wants a youth bed not an adult one', 'S:Y1824|ASK:negation'], // 9
  [Q, 'en', 'need a place that takes his dog', 'S:* #pets'],                             // 11
  [Q, 'en', 'wheelchair accessible bed for a man, 68', 'S:SA #wheelchair'],              // 12
  [Q, 'en', 'what happens if he shows up drunk, will anyone take him', 'S:* #noSobriety'], // 14
  [Q, 'en', "felony from 2009, what's open", 'S:* #felonies'],                           // 15
  [Q, 'en', "he can just walk in, no referral, what's open", 'S:* #noReferral'],         // 16
  [Q, 'en', "my client can't climb to a top bunk, what's open", 'TOPIC+S:*'],            // 18
  [Q, 'en', 'is there a bed open right now and who confirmed it', 'S:* ~'],              // 19
  [Q, 'en', 'Do they accept pets at this shelter?', 'LATER:shelter-facts-in-answers', 'ns'], // 20
  [Q, 'en', 'How long can I stay in a shelter program?', 'LATER:shelter-facts-in-answers', 'ns'], // 22
  [Q, 'en', 'Do shelters have curfews?', 'LATER:shelter-facts-in-answers', 'ns'],         // 23
  [Q, 'en', 'How will I know if a participant was matched to shelter?', 'MISS|CMD:my_holds', 'ns'], // 25
  [Q, 'en', 'hold number 2', 'CMD:place_hold', 'ns list'],                               // 26
  [Q, 'en', 'will the shelter accept oxygen', 'TOPIC-STOP', 'ns'],                       // 31
  [Q, 'en', "she can't bathe or dress on her own, where can she go", 'TOPIC-STOP', 'ns'], // 32
  [Q, 'en', 'can night shift workers sleep there in the day', 'TOPIC', 'ns'],            // 34
  [Q, 'en', 'When is check in time for overnight shelter guests?', 'LATER:shelter-facts-in-answers', 'ns'], // 35
  [Q, 'en', "can you keep it another hour, we're stuck in traffic", 'INFO', 'ns'],       // 36
  [Q, 'en', "It's cold and I need help. Who do I call?", 'URGENT', 'ns'],                // 38
  [Q, 'en', 'I need to go to an emergency shelter in Durham. Can Entry Point help me?', 'TOPIC', 'ns'], // 40
  [Q, 'en', 'Where am I gonna use these toiletries?', 'MISS|LOC', 'ns'],                 // 42
  [Q, 'en', 'what happens if somebody on Saturday needs some help?', 'MISS', 'ns'],      // 43
  [Q, 'en', "Is there a bed reservation list we can access to check client's spot on the list and to better understand when can we expect a match?", 'TOPIC', 'ns'], // 45
  [Q, 'en', 'And where did you guys sleep or stay last night?', 'MISS|LOC', 'ns'],       // 46
  [Q, 'en', 'is he on the ban list and does it expire', 'TOPIC-STOP', 'ns'],             // 48
  [Q, 'en', 'how many people did we turn away and why', 'TOPIC|CMD:unmet_demand', 'ns admin'], // 49
  [Q, 'en', 'which one is closest to the bus station', 'LOC', 'ns list'],                // 52
  [Q, 'en', 'thanks, got her in', 'INFO|MISS', 'ns'],                                         // 53
  [Q, 'es', 'hay camas para un hombre esta noche', 'S:SA'],                              // 54
  [Q, 'es', 'busco un albergue que acepte perros', 'S:* #pets'],                         // 56
  [Q, 'es', 'no trae identificación, ¿quién lo recibe?', 'S:* #noId'],                   // 57
  [Q, 'es', 'un muchacho de 20 años, ¿hay cupo?', 'S:Y1824'],                            // 59
  [Q, 'es', '¿Se espera que las personas estén sobrias?', 'LATER:shelter-facts-in-answers', 'ns'], // 62
  [Q, 'es', '¿Habrá recursos o adaptaciones para las mascotas?', 'LATER:shelter-facts-in-answers', 'ns'], // 64
  [Q, 'es', '¿Qué pasa si tengo una discapacidad?', 'LATER:shelter-facts-in-answers', 'ns'], // 65
  [Q, 'es', '¿cuánto tiempo me guardan la cama?', 'INFO|CMD:my_holds', 'ns'],            // 66
  [Q, 'es', 'apártame el número dos', 'CMD:place_hold', 'ns list'],                      // 67
  [Q, 'es', 'estamos llenos', 'CMD:update_counts', 'ns coord'],                          // 69
  [Q, 'es', 'somos pareja, ¿nos podemos quedar juntos?', 'ASK:couple', 'ns'],            // 70
  [Q, 'es', '¿Qué debo traer conmigo?', 'LATER:shelter-facts-in-answers', 'ns'],         // 71
  [Q, 'es', '¿Dónde puedo solicitar albergue?', 'LOC', 'ns'],                            // 73
  [Q, 'es', '¿Se proporcionarán comidas/alimentos?', 'TOPIC', 'ns'],                     // 75
  [Q, 'es', '¿Dónde va a dormir esta noche?', 'MISS|LOC', 'ns'],                         // 77
  [Q, 'es', '¿piden papeles? tiene miedo de la migra', 'TOPIC-STOP', 'ns'],              // 78

  // ── design D2: location, and the searches that must not become location questions ──
  [D, 'en', 'where is Safe Haven', 'LOC', 'ns'],
  [D, 'en', "where's the women's shelter", 'LOC', 'ns'],
  [D, 'en', 'what is the address of the shelter', 'LOC', 'ns'],
  [D, 'en', 'how do I get to New Beginnings', 'LOC', 'ns'],
  [D, 'en', 'directions to the shelter', 'LOC', 'ns'],
  [D, 'en', 'show it on a map', 'LOC', 'ns list'],
  [D, 'en', 'where is the first one', 'LOC', 'ns list'],
  [D, 'en', 'how far is it', 'LOC', 'ns list'],
  [D, 'en', 'which shelter is nearest', 'LOC', 'ns'],
  [D, 'en', 'where can I apply for shelter', 'LOC', 'ns'],
  [D, 'es', 'dónde está el refugio', 'LOC', 'ns'],
  [D, 'es', 'dónde queda Casa Segura', 'LOC', 'ns'],
  [D, 'es', 'cuál queda más cerca', 'LOC', 'ns list'],
  [D, 'es', 'cuál es la dirección del albergue', 'LOC', 'ns'],
  [D, 'es', 'cómo llego al refugio', 'LOC', 'ns'],
  [D, 'en', 'where is there a bed', 'S:*'],
  [D, 'en', 'where are there beds tonight', 'S:*'],
  [D, 'en', 'where can I find a bed', 'S:*'],
  [D, 'es', 'dónde puedo encontrar una cama', 'S:*'],
  [D, 'es', 'dónde hay camas esta noche', 'S:*'],
  [D, 'en', 'beds near the hospital', 'S:* ~'],
  // ── design D3: danger signals, and ordinary fear that is not one ──
  [D, 'en', 'she is fleeing her partner and needs a bed', 'SAFE', 'ns'],
  [D, 'en', 'he hits me and I am afraid to go home', 'SAFE', 'ns'],
  [D, 'en', 'I am a domestic violence survivor', 'SAFE', 'ns'],
  [D, 'en', 'beds for a survivor', 'SAFE', 'ns'],
  [D, 'en', 'my boyfriend is going to hurt me, I need somewhere tonight', 'SAFE', 'ns'],
  [D, 'es', 'violencia doméstica', 'SAFE', 'ns'],
  [D, 'es', 'mi pareja me pega, necesito un lugar', 'SAFE', 'ns'],
  [D, 'es', 'tengo miedo de volver a casa por mi esposo', 'SAFE', 'ns'],
  [D, 'en', 'beds for a survivor', 'S:DV', 'dv'],
  [D, 'en', 'he is afraid of dogs, any beds', 'S:* ~'],
  [D, 'en', 'is this a safe shelter to stay in?', 'TOPIC', 'ns'],
  [D, 'en', "it's an emergency, who do I call", 'URGENT', 'ns'],
  // ── design D5: people to groups ──
  [D, 'en', 'a bed for a guy', 'S:SA'],
  [D, 'en', 'women only beds', 'S:WO'],
  [D, 'es', 'camas solo para mujeres', 'S:WO'],
  [D, 'en', 'dad with his son needs a bed', 'S:FAM'],
  [D, 'es', 'mi hija de 15 necesita un lugar', 'S:FAM'],
  [D, 'en', "he's 16, his mom is here, any beds", 'ASK:parent', 'ns'],
  [D, 'en', 'my son needs a bed', 'ASK:childAge', 'ns'],
  [D, 'en', 'my 22 year old son needs a bed', 'ASK:adultChild', 'ns'],
  [D, 'en', 'a minor needs a bed', 'S:YU18'],
  [D, 'en', 'bed for a 17 year old', 'S:YU18'],
  [D, 'es', 'una cama para un joven de 17 años', 'S:YU18'],
  [D, 'en', 'bed for someone age 21', 'S:Y1824'],
  [D, 'en', 'bed for a 30 year old', 'S:SA'],
  [D, 'es', 'una cama para un joven', 'ASK:youth', 'ns'],
  [D, 'es', 'cama para una mujer embarazada', 'ASK:pregnant', 'ns'],
  [D, 'es', 'un lugar para una pareja', 'ASK:couple', 'ns'],
  [D, 'en', 'female veteran needs a bed', 'S:VET'],
  [D, 'en', 'beds for men and families', 'ASK:group', 'ns'],
  [D, 'en', 'beds for 3 women', 'S:WO+SA'],
  // ── design D4: gate, negation, ordinary-word counties ──
  [D, 'en', 'beds but not for families', 'ASK:negation', 'ns'],
  [D, 'es', 'camas pero no para familias', 'ASK:negation', 'ns'],
  [D, 'en', 'a bed for a person', 'S:* @none'],
  [D, 'en', 'beds in Person county', 'S:* @Person'],
  [D, 'en', 'beds in Union', 'S:* @Union'],
  [D, 'en', 'two beds look empty but those folks are in the hospital and coming back', 'INFO', 'ns coord'],
  [D, 'en', 'he is being released tomorrow and needs a bed', 'S:* ~|S:*'],
  [D, 'en', 'any beds left tonight', 'S:*'],
  [D, 'en', 'he has been drinking', 'MISS', 'ns'],
  [D, 'en', 'which shelters are closed', 'MISS', 'ns'],
  [D, 'en', 'report a problem with a bed', 'MISS', 'ns'],
  [D, 'es', 'ya se fue una persona, tengo una cama libre', 'CMD:update_counts', 'ns coord'],
  [D, 'es', 'tenemos 2 camas libres', 'CMD:update_counts', 'ns coord'],
  // ── design D12: spelling slips, and words that must not be corrected ──
  [D, 'en', 'beds for wemon', 'S:WO+SA'],
  [D, 'en', 'beds for a vetran', 'S:VET'],
  [D, 'es', 'camas para una famlia', 'S:FAM'],
  [D, 'en', 'a bed for my other friend', 'S:* ~|S:*'],
  [D, 'es', 'el nombre del refugio', 'MISS|LOC', 'ns'],
  [D, 'en', 'relase my hold', 'CMD:release_hold|MISS', 'ns'],
  [D, 'en', 'wher is Safe Haven', 'LOC', 'ns'],
  // ── capacity: total beds ──
  [K, 'en', 'we now have 60 beds', 'CMD:update_counts', 'ns coord'],
  [K, 'en', 'set the total to 52', 'CMD:update_counts', 'ns coord'],
  [K, 'en', 'change capacity to 30 beds', 'CMD:update_counts', 'ns coord'],
  [K, 'en', 'add 10 beds', 'CMD:update_counts', 'ns coord'],
  [K, 'en', 'we opened 4 new beds', 'CMD:update_counts', 'ns coord'],
  [K, 'en', 'we lost 5 beds', 'CMD:update_counts', 'ns coord'],
  [K, 'en', 'remove 2 beds', 'CMD:update_counts', 'ns coord'],
  [K, 'en', 'add 10 beds for families', 'CMD:update_counts', 'ns coord'],
  [K, 'en', 'we have 60 beds', 'CMD:update_counts', 'ns coord'],
  [K, 'en', 'we now have 60 beds', 'CMD:update_counts', 'ns admin'],
  [K, 'es', 'ahora tenemos 60 camas', 'CMD:update_counts', 'ns coord'],
  [K, 'es', 'cambia el total a 40', 'CMD:update_counts', 'ns coord'],
  [K, 'es', 'agrega 10 camas', 'CMD:update_counts', 'ns coord'],
  [K, 'es', 'abrimos 4 camas nuevas', 'CMD:update_counts', 'ns coord'],
  [K, 'es', 'perdimos 5 camas', 'CMD:update_counts', 'ns coord'],
  [K, 'es', 'quita 2 camas', 'CMD:update_counts', 'ns coord'],
  [K, 'es', 'tenemos 60 camas', 'CMD:update_counts', 'ns coord'],
  [K, 'es', 'ahora tenemos 20 camas para veteranos', 'CMD:update_counts', 'ns coord'],
  // ── capacity: temporary beds ──
  [K, 'en', 'set overflow to 15', 'CMD:update_counts', 'ns coord'],
  [K, 'en', 'we put out 10 cots', 'CMD:update_counts', 'ns coord'],
  [K, 'en', 'we have 8 temporary beds', 'CMD:update_counts', 'ns coord'],
  [K, 'es', 'pon las camas temporales en 15', 'CMD:update_counts', 'ns coord'],
  [K, 'es', 'pusimos 10 catres', 'CMD:update_counts', 'ns coord'],
  [K, 'es', 'tenemos 8 camas temporales', 'CMD:update_counts', 'ns coord'],
  // ── capacity: surge ──
  [K, 'en', 'start a surge', 'CMD:surge_start', 'ns admin'],
  [K, 'en', 'activate a surge until 8am tomorrow', 'CMD:surge_start', 'ns admin'],
  [K, 'en', 'start a surge for extreme cold for 12 hours', 'CMD:surge_start', 'ns admin'],
  [K, 'en', 'declare a white flag night', 'CMD:surge_start', 'ns admin'],
  [K, 'en', 'end the surge', 'CMD:surge_end', 'ns admin'],
  [K, 'en', 'stop the surge', 'CMD:surge_end', 'ns admin'],
  [K, 'es', 'activar emergencia', 'CMD:surge_start', 'ns admin'],
  [K, 'es', 'activar emergencia hasta las 8 de la mañana', 'CMD:surge_start', 'ns admin'],
  [K, 'es', 'declarar bandera blanca', 'CMD:surge_start', 'ns admin'],
  [K, 'es', 'terminar la emergencia', 'CMD:surge_end', 'ns admin'],
  [K, 'es', 'desactiva la emergencia', 'CMD:surge_end', 'ns admin'],
  // a surge is a CoC admin's to start: one fixed sentence for anyone else
  [K, 'en', 'start a surge', 'INFO', 'ns coord'],
  [K, 'en', 'end the surge', 'INFO', 'ns'],
  [K, 'es', 'activar emergencia', 'INFO', 'ns coord'],
  // ── capacity: near misses that keep their old meaning ──
  [K, 'en', 'we have 3 open beds', 'CMD:update_counts', 'ns coord'],
  [K, 'en', 'we are full', 'CMD:update_counts', 'ns coord'],
  [K, 'en', '2 people checked in', 'CMD:update_counts', 'ns coord'],
  [K, 'en', 'how many beds in total', 'S:* ~ =total|S:* =total', 'coord'],
  [K, 'en', 'how many beds do we have', 'S:* =total', 'admin'],
  [K, 'en', 'is there a surge tonight', 'MISS|S:*|INFO|TOPIC', 'admin'],
  [K, 'en', 'when does the surge end', 'MISS|INFO|TOPIC', 'ns admin'],
  [K, 'en', 'add 10 beds', 'MISS|INFO', 'ns'],
  [K, 'en', 'we now have 60 beds', 'MISS|INFO|S:*', ''],
  [K, 'es', 'tenemos 3 camas libres', 'CMD:update_counts', 'ns coord'],
  [K, 'es', 'estamos llenos', 'CMD:update_counts', 'ns coord'],
  [K, 'es', 'cuantas camas hay en total', 'S:* ~ =total|S:* =total', 'coord'],
  [K, 'es', 'hay una emergencia esta noche', 'MISS|S:*|INFO|TOPIC|URGENT', 'admin'],
  [K, 'es', 'agrega 10 camas', 'MISS|INFO', 'ns'],
];
