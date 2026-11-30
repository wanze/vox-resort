import { GUEST_NEEDS } from '../../../../voxel-gen/voxelgen.ts';
import type { Guests } from '../../guests/domain/guests';
import { EXPECTED_CONTENT_RISE } from './expectations';
import type { Needs } from './needs';
import type { HappinessSnapshot } from './resortSnapshot';

const TICKS_PER_HOUR = 60;

// Slow on purpose, so the rating reflects how the resort is built rather than the
// last ten minutes.
export const DRIFT_PER_HOUR = 0.15;

// Twice the drift: queueing is the one hardship no need column records.
export const QUEUE_COST_PER_HOUR = 0.3;

// Not named START_LEVEL: two same-named exports in one folder collide through a barrel.
// Not 1, or a resort could only ever make people less happy than they arrived.
export const ARRIVAL_MOOD = 0.7;

// Small against the needs, or a player could make up for no restaurant with flowerbeds.
export const SURROUNDINGS_SHARE = 0.1;

// A hurt guest is at best half as content as their wants say: a plaster does not make up for the
// fall, but a full stomach still counts for something.
export const HURT_FLOOR = 0.5;

// As the event glow fades: a fright on the way home at midnight still weighs on the next morning's
// rating, and wears off over the day after.
export const UNEASE_FADE_PER_HOUR = 0.005;

// About a day: a review should weigh the whole stay, not the hungry morning of check-out.
export const STAY_MEMORY_HOURS = 24;

export interface Happiness {
  readonly count: number;
  readonly level: Float32Array;
  // How the stay has gone so far, which a review is written from.
  readonly stay: Float32Array;
  // 0 to 1, fixed at check-in. 0 is the guest from before expectations, content at half full
  // and minding a queue as much as anybody, so a resort that sets none plays as it always did.
  readonly expects: Float32Array;
  // 0 to 1, taken off the mood a guest settles towards: how unsafe the resort has felt lately.
  readonly unease: Float32Array;
}

const clamp = (level: number): number => (level < 0 ? 0 : level > 1 ? 1 : level);

export function createHappiness(count: number): Happiness {
  const people = Math.max(0, Math.floor(count));
  return {
    count: people,
    level: new Float32Array(people).fill(ARRIVAL_MOOD),
    stay: new Float32Array(people).fill(ARRIVAL_MOOD),
    expects: new Float32Array(people),
    unease: new Float32Array(people),
  };
}

// The body was somebody else's, and so was their mood.
export function welcome(happiness: Happiness, person: number, expects = 0): void {
  if (person < 0 || person >= happiness.count) return;
  happiness.level[person] = ARRIVAL_MOOD;
  happiness.stay[person] = ARRIVAL_MOOD;
  happiness.expects[person] = expects;
  happiness.unease[person] = 0;
}

// The worst of it, not the sum: a second dark stretch on the same walk is the same fright.
export function frighten(happiness: Happiness, person: number, amount: number): void {
  if (person < 0 || person >= happiness.count) return;
  if (amount > happiness.unease[person]!) happiness.unease[person] = amount;
}

// Straight onto the stay a review is written from; it fades with the rest of it, over about a day.
export function remember(happiness: Happiness, person: number, amount: number): void {
  if (person < 0 || person >= happiness.count) return;
  happiness.stay[person] = clamp(happiness.stay[person]! + amount);
}

// A small kindness lifts the mood and is not remembered: the stay is built on the needs met.
export function please(happiness: Happiness, person: number, amount: number): void {
  if (person < 0 || person >= happiness.count) return;
  happiness.level[person] = clamp(happiness.level[person]! + amount);
}

// A fifth of a setback outlasts the mood it dents, which drifts back up within the hour.
const UPSET_REMEMBERED = 0.2;

export function upset(happiness: Happiness, person: number, amount: number): void {
  if (person < 0 || person >= happiness.count) return;
  happiness.level[person] = clamp(happiness.level[person]! - amount);
  happiness.stay[person] = clamp(happiness.stay[person]! - amount * UPSET_REMEMBERED);
}

// Half full, not where a guest would get up for a snack: peckish is not unhappy, and crediting
// only from there read a fully built resort as three stars.
export const CONTENT_LEVEL = 0.5;

// Unweighted on purpose: archetype weights decide where a guest walks, not whether they enjoy
// their stay. The shortfall is squared, so one empty need costs more than five half-met ones and a
// resort with no food cannot score like one with a long walk to lunch.
export function contentmentOf(needs: Needs, person: number, expects = 0): number {
  const content = CONTENT_LEVEL + EXPECTED_CONTENT_RISE * expects;
  let shortfall = 0;
  for (const need of GUEST_NEEDS) {
    const met = Math.min(1, needs.level[need][person]! / content);
    shortfall += (1 - met) * (1 - met);
  }
  const wants = 1 - Math.sqrt(shortfall / GUEST_NEEDS.length);
  const health = needs.level.health[person]!;
  return health >= 1 ? wants : wants * (HURT_FLOOR + (1 - HURT_FLOOR) * health);
}

// Allocates nothing: it runs up to MAX_TICKS_PER_ADVANCE times a frame. Absent people
// are skipped, since their slot holds the previous guest's mood until check-in.
// Surroundings are signed, -1 to 1; omit them and every place is neutral.
export function ageHappiness(
  happiness: Happiness,
  needs: Needs,
  guests: Guests,
  waiting: (person: number) => boolean,
  ticks: number,
  surroundings?: (person: number) => number,
  lift?: (person: number) => number,
): void {
  if (ticks <= 0) return;
  const hours = ticks / TICKS_PER_HOUR;
  const drift = DRIFT_PER_HOUR * hours;
  const queued = QUEUE_COST_PER_HOUR * hours;
  const remembered = Math.min(1, hours / STAY_MEMORY_HOURS);
  const calmed = UNEASE_FADE_PER_HOUR * hours;
  for (let person = 0; person < happiness.count; person++) {
    if (guests.present[person] !== 1) continue;
    const level = happiness.level[person]!;
    const uneasy = happiness.unease[person]!;
    happiness.unease[person] = uneasy > calmed ? uneasy - calmed : 0;
    const around = surroundings ? SURROUNDINGS_SHARE * surroundings(person) : 0;
    // The target, not the level: a bump to the level drifts back down within the hour.
    const lifted = lift ? lift(person) : 0;
    const expects = happiness.expects[person]!;
    const towards = clamp(contentmentOf(needs, person, expects) + around + lifted - uneasy) - level;
    // Never past the target, so a long run of ticks settles instead of overshooting.
    const moved = towards < 0 ? Math.max(towards, -drift) : Math.min(towards, drift);
    const now = clamp(level + moved - (waiting(person) ? queued * (1 + expects) : 0));
    happiness.level[person] = now;
    happiness.stay[person]! += (now - happiness.stay[person]!) * remembered;
  }
}

// Null rather than 0: an empty resort has not made anybody unhappy.
export function meanHappiness(happiness: Happiness, guests: Guests): number | null {
  let total = 0;
  let people = 0;
  for (let person = 0; person < happiness.count; person++) {
    if (guests.present[person] !== 1) continue;
    total += happiness.level[person]!;
    people++;
  }
  return people === 0 ? null : total / people;
}

export function snapshotHappiness(happiness: Happiness): HappinessSnapshot {
  return {
    level: happiness.level.slice(),
    stay: happiness.stay.slice(),
    expects: happiness.expects.slice(),
    unease: happiness.unease.slice(),
  };
}

export function restoreHappiness(happiness: Happiness, snapshot: HappinessSnapshot): void {
  happiness.level.set(snapshot.level);
  happiness.stay.set(snapshot.stay);
  happiness.expects.fill(0);
  if (snapshot.expects) happiness.expects.set(snapshot.expects.subarray(0, happiness.count));
  happiness.unease.fill(0);
  if (snapshot.unease) happiness.unease.set(snapshot.unease.subarray(0, happiness.count));
}
