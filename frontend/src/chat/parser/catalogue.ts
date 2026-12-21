/**
 * Bilingual template catalogue (design D2/D5). Templates are authored here in
 * TypeScript so slot names are checked against the intent table. Spanish
 * templates are AI-drafted and flagged for native review (task 8.3).
 *
 * Slot grammar: (a|b) required, [a|b] optional, {slot}. Slots:
 *   population, feature, feature2, shelterType, county  → lexicons
 *   n                                                    → number table
 *   ord                                                  → ordinal words (first/segunda) → position
 *   period                                               → period table
 *   shelter, reservation                                 → text (resolved against context by the dialogue)
 * `effect` tells the resolver how to turn captured slots into intent slots.
 */
import type { IntentName, Lang } from './intents';

export type Effect =
  | { kind: 'none' }
  | { kind: 'counts-delta'; sign: 1 | -1 }
  | { kind: 'counts-occupied' };

export interface TemplateDef {
  lang: Lang;
  intent: IntentName;
  template: string;
  effect?: Effect;
}

const WHO_EN = '[(for|with) [a|an|the] {population}]';
const WHO_ES = '[para [un|una|unos|unas|la|el|los|las] {population}]';
// Commas are folded to spaces before matching, so the connector between two features is optional.
const FEAT_EN = '[(with|that (allow|allows|accept|accepts)|who (allow|accept)) {feature} [[and|or] {feature2}]]';
const FEAT_ES = '[(con|que (acepte|acepten|permita|permitan)) {feature} [[y|o] {feature2}]]';
const WHERE_EN = '[(in|near|around) [the] {county} [county]]';
const WHERE_ES = '[(en|cerca de) [el condado de|condado] {county}]';
// The trailing shelter-type phrase always carries its noun. With both sides
// optional, loose mode let a bare {shelterType} swallow the tail of a population
// phrase ("single | adult") and the template then failed to resolve. The
// "{shelterType} beds" prefix form is its own template below.
const TYPE_EN = '[[(at|in) [a|an]] {shelterType} (shelter|shelters|housing|program|programs)]';
// Spanish forms carry the noun first ("refugio de emergencia"), so the anchor is the preposition.
const TYPE_ES = '[en [un|una] {shelterType} [(refugio|refugios|vivienda|programa)]]';

export const CATALOGUE: readonly TemplateDef[] = [
  // ---- search_beds ------------------------------------------------------
  { lang: 'en', intent: 'search_beds', template: `[please] [can you] [find|search [for]|show [me]|look for|look up|get [me]|any|are there [any]|i need|need|we need] [a|an|some|available|open] (bed|beds|shelter|shelters|room|space|spots|openings|availability|placement) ${WHO_EN} ${FEAT_EN} ${WHERE_EN} ${TYPE_EN} [tonight|for tonight|right now|now]` },
  { lang: 'en', intent: 'search_beds', template: `[please] [find|search [for]|show [me]|look for|any|are there [any]|i need|need] [a|an|some|open|available] {shelterType} (bed|beds|shelter|shelters|housing|placement|openings) ${WHO_EN} ${FEAT_EN} ${WHERE_EN} [tonight|now]` },
  { lang: 'en', intent: 'search_beds', template: `[please] (find|search [for]|show [me]|any) [a|some] (bed|beds|shelter|shelters|placement|openings) ${WHERE_EN} ${WHO_EN} ${FEAT_EN} [tonight|now]` },
  { lang: 'en', intent: 'search_beds', template: `[a|an] {population} (needs|need|looking for) [a|an] (bed|beds|shelter|place|placement) [tonight|now] ${FEAT_EN} ${WHERE_EN}` },
  { lang: 'en', intent: 'search_beds', template: `(search|find|beds|shelters|availability|what is available|what do we have|who has (beds|space|room)) [tonight|now]` },
  { lang: 'es', intent: 'search_beds', template: `[por favor] [busca|buscar|buscame|encuentra|encontrar|muestra|muestrame|hay|necesito|necesitamos|quiero|dame] [una|un|unas|unos|algunas|algunos] (cama|camas|refugio|refugios|lugar|lugares|espacio|cupo|cupos|disponibilidad) ${WHO_ES} ${FEAT_ES} ${WHERE_ES} ${TYPE_ES} [esta noche|para esta noche|ahora|hoy]` },
  { lang: 'es', intent: 'search_beds', template: `[por favor] [busca|buscar|encuentra|muestra|hay|necesito] [una|un|algun|alguna] {shelterType} (cama|camas|refugio|refugios|vivienda|cupo|cupos) ${WHO_ES} ${FEAT_ES} ${WHERE_ES} [esta noche|ahora]` },
  { lang: 'es', intent: 'search_beds', template: `[una|un] {population} (necesita|necesitan|busca|buscan) [una|un] (cama|camas|refugio|lugar) [esta noche|ahora] ${FEAT_ES} ${WHERE_ES}` },
  { lang: 'es', intent: 'search_beds', template: `(buscar|busca|camas|refugios|disponibilidad|que hay disponible|que tenemos|quien tiene (camas|cupo|espacio)) [esta noche|ahora|hoy]` },

  // ---- place_hold --------------------------------------------------------
  { lang: 'en', intent: 'place_hold', template: `[please] (hold|reserve|place a hold on|put a hold on|hold a bed at|grab|take|book|claim) [a|the|one] [bed|beds|spot|space|place] [at|in|for] [the] {shelter} ${WHO_EN} [tonight|now]` },
  { lang: 'en', intent: 'place_hold', template: `[please] (hold|reserve|book|claim) [a|one] (bed|spot|space|place) ${WHO_EN} [tonight|now]` },
  { lang: 'en', intent: 'place_hold', template: `(hold|reserve|book|claim) (it|this one|that one|[the] {ord} [one]|[number|the] {n}) ${WHO_EN}` },
  { lang: 'es', intent: 'place_hold', template: `[por favor] (reserva|reservar|aparta|apartar|separa|separar|guarda|toma) [una|la] [cama|lugar|espacio] [en|para] [el|la] {shelter} ${WHO_ES} [esta noche|ahora]` },
  { lang: 'es', intent: 'place_hold', template: `[por favor] (reserva|reservar|aparta|apartar|separa) [una] (cama|lugar|espacio) ${WHO_ES} [esta noche|ahora]` },
  { lang: 'es', intent: 'place_hold', template: `(reserva|reservame|aparta|apartame|separa|separame|guardame|toma) (esa|esta|[la|el] {ord}|[la|el] [numero] {n}) ${WHO_ES}` },

  // ---- release_hold ------------------------------------------------------
  { lang: 'en', intent: 'release_hold', template: `[please] (release|cancel|drop|let go of|remove|undo|give up|free) [the|my|this|that] (hold|reservation|bed) [(on|at|for) {reservation}] [please]` },
  { lang: 'en', intent: 'release_hold', template: `[please] (release|cancel|drop) [the] (hold|reservation) [number] {n}` },
  { lang: 'en', intent: 'release_hold', template: `(client|they|he|she) (is not coming|isn't coming|cancelled|canceled|changed (his|her|their) mind|no show|didn't show|did not show)` },
  { lang: 'es', intent: 'release_hold', template: `[por favor] (libera|liberar|cancela|cancelar|quita|quitar|suelta|deshaz) [la|mi|esta|esa] (reserva|reservacion|cama) [(en|de) {reservation}] [por favor]` },
  { lang: 'es', intent: 'release_hold', template: `[por favor] (libera|cancela|quita) [la] (reserva|reservacion) [numero] {n}` },
  { lang: 'es', intent: 'release_hold', template: `(el cliente|ella|el|la persona) (no viene|no va a venir|cancelo|cambio de (idea|opinion)|no llego|no se presento)` },

  // ---- my_holds ----------------------------------------------------------
  { lang: 'en', intent: 'my_holds', template: `[please] [(show|list|see|check|what are|what's|do i have) [me]] [my|any|active|current|all] (holds|hold|reservations|reservation|beds i am holding|beds i'm holding|held beds) [right now|now|please]` },
  { lang: 'en', intent: 'my_holds', template: `(how many|which) (beds|holds|reservations) (do i have|am i holding|are mine|have i got)` },
  { lang: 'es', intent: 'my_holds', template: `[por favor] [(muestra|muestrame|ver|lista|cuales son|tengo)] [mis|las|alguna|algunas] (reservas|reservaciones|reserva|camas (reservadas|apartadas|separadas)) [activas|actuales|ahora]` },
  { lang: 'es', intent: 'my_holds', template: `(cuantas|cuales) (camas|reservas) (tengo|he reservado|son mias)` },

  // ---- my_referrals ------------------------------------------------------
  { lang: 'en', intent: 'my_referrals', template: `[please] [(show|list|see|check|what are) [me]] [my|any|pending|active|all] (referrals|referral|screening requests|screenings) [status|please]` },
  { lang: 'es', intent: 'my_referrals', template: `[por favor] [(muestra|muestrame|ver|lista|cuales son)] [mis|las] (referencias|referidos|solicitudes de evaluacion|evaluaciones) [pendientes|activas]` },

  // ---- update_counts (coordinator) ------------------------------------------
  { lang: 'en', intent: 'update_counts', template: `{n} [more] {population} (arrived|came in|checked in|just arrived|just came in|showed up|admitted|intake|intakes|took beds|in) [tonight|just now|now]`, effect: { kind: 'counts-delta', sign: 1 } },
  { lang: 'en', intent: 'update_counts', template: `(add|plus|admit|check in|intake|we got|we have|got) {n} [more|new] {population} [tonight|now]`, effect: { kind: 'counts-delta', sign: 1 } },
  { lang: 'en', intent: 'update_counts', template: `{n} [more] (arrived|came in|checked in|just arrived|showed up|admitted) [tonight|just now|now] {population}`, effect: { kind: 'counts-delta', sign: 1 } },
  { lang: 'en', intent: 'update_counts', template: `{n} {population} (left|departed|checked out|moved out|exited|discharged|out|are gone|went home|freed up|opened up) [tonight|today|this morning|now]`, effect: { kind: 'counts-delta', sign: -1 } },
  { lang: 'en', intent: 'update_counts', template: `(remove|minus|subtract|check out|discharge|release|free|free up|open|open up) {n} [more] {population} [beds] [tonight|now]`, effect: { kind: 'counts-delta', sign: -1 } },
  { lang: 'en', intent: 'update_counts', template: `[set|update|mark] [the] {population} [beds] [count] [to|at|is|are] {n} (occupied|full|taken|used|filled|in use)`, effect: { kind: 'counts-occupied' } },
  { lang: 'en', intent: 'update_counts', template: `[set|update|mark] [the] [beds|count] [to|at|is|are] {n} (occupied|full|taken|used|filled|in use) [for|in] [the] {population} [beds|unit|units]`, effect: { kind: 'counts-occupied' } },
  { lang: 'en', intent: 'update_counts', template: `(update|change|set|enter|report) [the|my|our|tonight's] (counts|count|beds|bed count|numbers|availability|occupancy) [tonight|now|please]` },
  { lang: 'es', intent: 'update_counts', template: `{n} {population} [mas] (ingresaron|llegaron|entraron|ingreso|llego|entro|se registraron|tomaron camas|acaban de llegar) [esta noche|ahora|hoy]`, effect: { kind: 'counts-delta', sign: 1 } },
  { lang: 'es', intent: 'update_counts', template: `(agrega|agregar|suma|sumar|ingresa|ingresar|registra|registrar|llegaron|ingresaron|entraron|tenemos) {n} [mas] {population} [mas|nuevas|nuevos] [esta noche|ahora]`, effect: { kind: 'counts-delta', sign: 1 } },
  { lang: 'es', intent: 'update_counts', template: `{n} {population} (salieron|se fueron|salio|se fue|dejaron|dejo|egresaron|egreso|liberaron|quedaron libres|se desocuparon) [esta noche|hoy|esta manana|ahora]`, effect: { kind: 'counts-delta', sign: -1 } },
  { lang: 'es', intent: 'update_counts', template: `(quita|quitar|resta|restar|libera|liberar|da de alta|dar de alta|saca|sacar|desocupa) {n} {population} [camas] [esta noche|ahora]`, effect: { kind: 'counts-delta', sign: -1 } },
  { lang: 'es', intent: 'update_counts', template: `[pon|poner|marca|marcar|actualiza|actualizar] [las] [camas] [de|para] {population} [en|a|con] {n} (ocupadas|ocupados|llenas|llenos|usadas|en uso)`, effect: { kind: 'counts-occupied' } },
  { lang: 'es', intent: 'update_counts', template: `[pon|marca|actualiza] [el conteo|las camas] [en|a] {n} (ocupadas|ocupados|llenas|en uso) [para|de] [las] {population}`, effect: { kind: 'counts-occupied' } },
  { lang: 'es', intent: 'update_counts', template: `(actualiza|actualizar|cambia|cambiar|pon|poner|registra|reporta|reportar) [el|los|las|mi|nuestro|nuestras] (conteo|conteos|camas|numeros|disponibilidad|ocupacion) [de esta noche|esta noche|ahora|por favor]` },

  // ---- unmet_demand (CoC admin) ---------------------------------------------
  { lang: 'en', intent: 'unmet_demand', template: `[please] [(show|what is|what was|what's|how much|how many|report|give me|see) [me] [the]] (unmet demand|unmet need|unmet requests|turnaways|turn aways|turned away|demand|people we couldn't place|people we could not place|people turned away|shortfall) [[for|over|in|during] [the] {period}]` },
  { lang: 'en', intent: 'unmet_demand', template: `how many (people|families|folks|requests) (did we|were|got|we) (turn away|turned away|couldn't place|could not place|miss|not place) [[for|over|in|during] [the] {period}]` },
  { lang: 'es', intent: 'unmet_demand', template: `[por favor] [(muestra|muestrame|cual es|cual fue|cuanta|cuantas|reporta|dame|ver) [la|el]] (demanda insatisfecha|demanda no cubierta|necesidad no cubierta|rechazos|personas rechazadas|personas sin lugar|personas que no pudimos ubicar|deficit|faltante) [[de|en|durante|para] [la|el|las|los] {period}]` },
  { lang: 'es', intent: 'unmet_demand', template: `(a cuantas|cuantas) (personas|familias|solicitudes) (rechazamos|no pudimos (ubicar|colocar|atender)|dejamos sin lugar|quedaron sin lugar) [[en|durante|de] [la|el|las|los] {period}]` },

  // ---- bed_maintenance (CoC admin) -------------------------------------------
  // "show all holds" also matches my_holds; the reducer picks by role.
  { lang: 'en', intent: 'bed_maintenance', template: `[please] [(open|show|see|go to|take me to) [me]] [the] bed maintenance [page] [please]` },
  { lang: 'en', intent: 'bed_maintenance', template: `[please] [(show|list|see|check) [me]] (all|everyone's) [the] [active|current] (holds|reservations) [please]` },
  { lang: 'es', intent: 'bed_maintenance', template: `[por favor] [abre|abrir|muestra|ver|ir a|llevame a] [el|la pagina de] mantenimiento de camas [por favor]` },
  { lang: 'es', intent: 'bed_maintenance', template: `[por favor] [(muestra|muestrame|ver|lista)] todas las (reservas|reservaciones) [activas|actuales]` },

  // ---- help / cancel / open_form -------------------------------------------
  { lang: 'en', intent: 'help', template: `(help|help me|what can you do|what can i (say|do|ask)|how does this work|how do i use this|commands|options|menu|i'm lost|i am lost)` },
  { lang: 'es', intent: 'help', template: `(ayuda|ayudame|que puedes hacer|que puedo (decir|hacer|preguntar)|como funciona [esto]|como (uso|se usa) esto|comandos|opciones|menu|estoy perdido|estoy perdida)` },
  { lang: 'en', intent: 'cancel', template: `(cancel|never mind|nevermind|forget it|stop|quit|exit|close|no|go back|back|start over|reset|abort)` },
  { lang: 'es', intent: 'cancel', template: `(cancela|cancelar|olvidalo|olvidar|dejalo|detente|para|salir|cerrar|no|volver|atras|regresar|empezar de nuevo|reiniciar)` },
  { lang: 'en', intent: 'open_form', template: `[just] (open|show|take me to|go to|use|switch to|i'll use|let me use) [the] (form|page|screen|full (form|page|search)|regular (form|page|search)|search page|normal (form|view)) [instead|please]` },
  { lang: 'es', intent: 'open_form', template: `[solo] (abre|abrir|muestra|llevame a|ir a|usa|usar|cambia a|prefiero) [el|la] (formulario|pagina|pantalla|busqueda completa|busqueda normal|pagina de busqueda|vista normal) [mejor|por favor]` },
];
