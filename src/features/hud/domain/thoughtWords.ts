import type { ThoughtKind } from '../../sim/domain/thoughts';

// Not the advice's need names: those finish "serves ...", these finish "my ...".
const NEED_WORDS: { readonly [need: string]: string } = {
  hunger: 'hunger',
  thirst: 'thirst',
  energy: 'tired legs',
  fun: 'boredom',
  hygiene: 'sandy feet',
  health: 'scrapes',
};

// Only the first letter: a subject can be a venue's name, as in "Show at The Open Air".
const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

// In a guest's voice, and only what the simulation decided: never a reason it did not weigh.
const SAYS: { readonly [kind in ThoughtKind]: (subject: string | null) => string } = {
  'queue-too-long': (subject) =>
    subject ? `The line at ${subject} was too long` : 'The lines were too long',
  closed: (subject) =>
    subject ? `${subject} was shut when I got there` : 'Everything was shut when I got there',
  'nothing-for': (subject) => `Nothing here for my ${NEED_WORDS[subject ?? ''] ?? 'needs'}`,
  'no-bed': () => 'I had nowhere to sleep',
  filthy: (subject) => (subject ? `${subject} was filthy` : 'Everything was filthy'),
  enjoyed: (subject) => (subject ? `Loved ${subject}` : 'Loved it here'),
  lovely: () => 'What a lovely spot',
  littered: () => 'The paths are covered in litter',
  broken: (subject) => (subject ? `${subject} was broken` : 'Things kept breaking'),
  hurt: (subject) => (subject ? `I got hurt at ${subject}` : 'I got sunburnt'),
  'no-step-free': (subject) => `Stairs everywhere, I could not get to ${subject ?? 'anything'}`,
  'great-show': (subject) => (subject ? `${subject} was great fun` : 'What a show'),
  'called-off': (subject) => (subject ? `${subject} was called off` : 'The show was called off'),
  welcomed: () => 'What a warm welcome',
  fireworks: (subject) => (subject ? `${subject} lit up the night` : 'What a fireworks show'),
  photo: (subject) =>
    subject ? `Had to take a picture of the ${lowerFirst(subject)}` : 'Had to take a picture',
  sunset: () => 'What a sunset!',
  sunrise: () => 'Up for the sunrise, worth it!',
  'not-worth-it': (subject) =>
    subject ? `${subject} was not worth what we paid` : 'Not worth what we paid',
  'good-value': (subject) => (subject ? `${subject} was good value` : 'Good value for money'),
  shabby: (subject) =>
    subject ? `${subject} has seen better days` : 'Everything here has seen better days',
  renovating: (subject) =>
    subject
      ? `${subject} was closed for renovation, we had to go further`
      : 'Closed for renovation, we had to go further',
  dark: () => 'The path back was pitch dark',
  unwatched: (subject) =>
    subject ? `No lifeguard in sight at ${subject}` : 'No lifeguard in sight',
  smelly: (subject) => (subject ? `It smelled bad at ${subject}` : 'It smelled bad'),
  noisy: (subject) => (subject ? `Too noisy at ${subject}` : 'Too noisy'),
  crowded: () => 'The paths were packed',
  promised: (subject) =>
    subject ? `They promised us ${subject}` : 'They promised us more than this',
  wedding: () => 'What a wedding!',
  'heavy-bags': () => 'We dragged our bags all the way across the resort',
  served: () => 'Drinks brought to my lounger',
};

export const THOUGHT_LABELS: { readonly [kind in ThoughtKind]: string } = {
  'queue-too-long': 'Queues',
  closed: 'Shut',
  'nothing-for': 'Missing',
  'no-bed': 'Beds',
  filthy: 'Upkeep',
  enjoyed: 'Fun',
  lovely: 'Setting',
  littered: 'Litter',
  broken: 'Repairs',
  hurt: 'Injuries',
  'no-step-free': 'Access',
  'great-show': 'Shows',
  'called-off': 'Called off',
  welcomed: 'Welcome',
  fireworks: 'Fireworks',
  photo: 'Photos',
  sunset: 'Sunset',
  'not-worth-it': 'Value',
  'good-value': 'Value',
  sunrise: 'Sunrise',
  shabby: 'Upkeep',
  renovating: 'Upkeep',
  dark: 'Lighting',
  unwatched: 'Lifeguards',
  smelly: 'Smell',
  noisy: 'Noise',
  crowded: 'Crowds',
  promised: 'Promises',
  wedding: 'Wedding',
  'heavy-bags': 'Luggage',
  served: 'Service',
};

export function thoughtLine(kind: ThoughtKind, subject: string | null): string {
  return SAYS[kind](subject);
}
