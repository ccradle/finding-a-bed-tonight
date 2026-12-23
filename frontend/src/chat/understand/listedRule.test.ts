import { describe, expect, it } from 'vitest';
import { readListedRule } from './gist';

const NAMES = ['Oak Commons', 'Cedar Lodge'];

describe('a rule of a shelter on the list, in loose words', () => {
  it.each([
    ['do they card people at the first one', 'id'], ['any steps to get into Cedar Lodge? my client uses a chair', 'wheelchair'],
    ['Oak Commons max stay', 'maxStay'], ['how many nights can he be at cedar lodge before they make him leave', 'maxStay'],
    ['is oak commons a dry shelter', 'sobriety'], ['a que hora hay que estar adentro en el segundo', 'curfew'],
    ['hasta que hora reciben gente nueva en cedar lodge', 'intake'], ['can she just walk up to oak commons', 'referral'],
    ['numero del segundo porfa', 'phone'],
    ['how do i get somebody on the line at that first place', 'phone'],
    ['the first one max stay', 'maxStay'], ['curfew at the second one', 'curfew'], ['the second one id requirement', 'id'],
  ])('"%s" asks about %s', (text, rule) => expect(readListedRule(text, NAMES)?.rule).toBe(rule));

  // names a shelter, and asks for something other than a rule
  it.each([
    'hold a bed at oak commons for a guy with a dog', 'cancel my hold at cedar lodge, he is drunk', 'does oak commons have beds for a family', 'is oak commons full',
    'he left oak commons yesterday because of the dogs and is on the street now', 'her husband is at oak commons, can he see her', 'he is bleeding at oak commons, who do i call',
    'my first client is drunk and needs a bed', 'reservar una cama en cedar lodge', 'su esposo esta en oak commons, puede entrar', 'is oak commons better than cedar lodge for pets',
    'he was high at oak commons and got into a fight', 'does Harbor House take dogs', 'is a guide dog ok at oak commons', 'puede entrar con su perro de servicio en oak commons', 'her emotional support cat at cedar lodge, ok?', 'can he bring his dog', 'number 2', 'numero dos', 'what about number 2',
  ])('leaves alone: %s', (text) => expect(readListedRule(text, NAMES)).toBeNull());

  // a position and a rule word in a longer statement is not a question
  it.each([
    'the first one was too far so he slept outside with his dog', 'the second one said no because he had been drinking all day',
  ])('leaves alone: %s', (text) => expect(readListedRule(text, NAMES)).toBeNull());
});
