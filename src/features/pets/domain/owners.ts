import { DOG_COATS } from '../../../../voxel-gen/props/dog.ts';
import type { Guests } from '../../guests/domain/guests';
import { unitAt } from '../../random/domain/hash';

export const DOG_SHARE = 0.12;

const DOG_SEED = 0x6d0c_a11e;
const WALKER_SEED = 0x1ea5_4e77;
const COAT_SEED = 0x0c0a_7d09;

// A child is walked, not walking, and both of a wheelchair user's hands are on the wheels.
function holdsLead(guests: Guests, wheelchair: number, person: number): boolean {
  return guests.child[person] !== 1 && person !== wheelchair;
}

// By the party's index alone, which never changes: a party keeps its dog all stay, and a save
// needs nothing new to remember it.
export function dogWalkerOf(guests: Guests, party: number): number {
  const entry = guests.parties[party];
  if (!entry || unitAt(DOG_SEED, party) >= DOG_SHARE) return -1;
  let able = 0;
  for (const person of entry.members) if (holdsLead(guests, entry.wheelchair, person)) able++;
  let pick = Math.floor(unitAt(WALKER_SEED, party) * able);
  for (const person of entry.members) {
    if (!holdsLead(guests, entry.wheelchair, person)) continue;
    if (pick === 0) return person;
    pick--;
  }
  return -1;
}

// A body is handed to whoever checks in next, so the party it belongs to now decides.
export function walksDog(guests: Guests, person: number): boolean {
  if (guests.present[person] !== 1) return false;
  return dogWalkerOf(guests, guests.party[person]!) === person;
}

export const coatOf = (guests: Guests, person: number): number =>
  Math.min(DOG_COATS - 1, Math.floor(unitAt(COAT_SEED, guests.party[person]!) * DOG_COATS));

export interface DogRoster {
  // The tick it was counted on: check-ins and check-outs only happen between ticks.
  tick: number;
  count: number;
  walkers: Int32Array;
}

export const dogRosterFor = (capacity: number): DogRoster => ({
  tick: Number.NaN,
  count: 0,
  walkers: new Int32Array(capacity),
});

export function refreshDogRoster(roster: DogRoster, guests: Guests, tick: number): DogRoster {
  if (roster.tick === tick) return roster;
  if (roster.walkers.length < guests.count) roster.walkers = new Int32Array(guests.count);
  roster.tick = tick;
  roster.count = 0;
  for (let person = 0; person < guests.count; person++) {
    if (walksDog(guests, person)) roster.walkers[roster.count++] = person;
  }
  return roster;
}
