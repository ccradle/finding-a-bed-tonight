/**
 * Ordinary words that are one spelling slip from a word chat acts on, in English and Spanish.
 * A word on this list is never "corrected" (chat-natural-questions D12): without it "there"
 * becomes "where" and "called" becomes "calle".
 * Built 2026-12-20 from public word-frequency lists: every word among the 30,000 most frequent of each
 * language that is one slip from a word the checks know. ordinary.test.ts also checks every word in our
 * own messages and question sets. Rebuild when the vocabulary grows.
 */
export const ORDINARY: ReadonlySet<string> = new Set<string>([
  'abusado', 'abusar', 'abuse', 'abuses', 'abusivo', 'acerca', 'addressed', 'adonde', 'amenazan', 'amenazar', 'amenazas', 'amenazo', 'amused',
  'boyfriends', 'buttered', 'cable', 'cables', 'cale', 'call', 'calla', 'callas', 'called', 'callen', 'caller', 'callers', 'callese', 'callie',
  'callo', 'callos', 'calls', 'cally', 'calme', 'calmes', 'calves', 'capas', 'cared', 'cera', 'cerco', 'cerda', 'closes', 'closet', 'closets',
  'conde', 'coordinate', 'coordinated', 'dearest', 'diseccion', 'distances', 'distancias', 'distante', 'domesticas', 'domestico', 'done', 'espeso',
  'esposa', 'esposos', 'falle', 'falles', 'fleeting', 'fleming', 'freeing', 'girlfriends', 'golpe', 'golpean', 'golpear', 'golpeas', 'golpee',
  'golpeo', 'golpes', 'halle', 'here', 'husbands', 'interseccion', 'kalle', 'locacion', 'locate', 'malas', 'mamas', 'maridos', 'mariko', 'marino',
  'mario', 'masas', 'matas', 'mattered', 'mayas', 'mido', 'miedos', 'movio', 'navio', 'novia', 'novios', 'papas', 'parejas', 'partners', 'pueda',
  'qaeda', 'quedan', 'quedar', 'quedas', 'quede', 'quedo', 'queja', 'quema', 'quepa', 'rueda', 'sacred', 'scare', 'scares', 'scarred', 'scored',
  'seared', 'shared', 'sobrevivientes', 'spared', 'stacking', 'staking', 'stalked', 'stalling', 'stared', 'talker', 'talking', 'talle', 'tapas',
  'terca', 'terrifies', 'there', 'ueda', 'valle', 'valles', 'violenta', 'violento', 'violet', 'vocation', 'were', 'whee', 'whore',
]);
