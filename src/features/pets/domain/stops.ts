import {
  isPausing,
  pauseLeft,
  RESTING,
  restingOn,
  type Crowd,
  type Pause,
} from '../../crowd/domain/crowd';
import type { Guests } from '../../guests/domain/guests';
import { mix, unitOf } from '../../random/domain/hash';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import { LEAD_REACH } from './heel';
import { walksDog, type DogRoster } from './owners';

// Rolled at every node an owner reaches: a stop every ten tiles or so.
export const DOG_STOP_CHANCE = 0.1;
// Crowd seconds, about five real ones at normal speed.
export const DOG_STOP_SECONDS = 50;

export const PET_SECONDS = 30;
// Children can never walk past a dog.
const PET_CHANCE = { adult: 0.3, child: 0.8 } as const;
// A node away from the owner and no further than the lead lets the dog come: on the owner's own
// node the two would stand inside each other.
const PET_NEAREST = 6;
export const PET_REACH = LEAD_REACH - 4;
// Long enough for the dog to trot over, or the hand comes down on nothing.
const PET_LEFT = PET_SECONDS / 2;

const STOP_SALT = 0x5d09_57a1;
const PET_SALT = 0x7e77_ed09;

const draw = (salt: number, person: number, node: number, tick: number): number =>
  unitOf(mix(Math.imul(person + 1, salt) ^ mix(Math.imul(node + 1, 0x9e37_79b1) ^ tick)));

export interface StopAsk {
  readonly crowd: Crowd;
  readonly guests: Guests;
  readonly roster: DogRoster;
  readonly person: number;
  readonly node: number;
  readonly tick: number;
}

// Drawn from a hash, as the crowd asks every pause to be: the owner stands, and the dog sniffs.
export function dogStop(ask: StopAsk): Pause | null {
  const { crowd, guests, person, node, tick } = ask;
  if (!walksDog(guests, person)) return null;
  if (draw(STOP_SALT, person, node, tick) >= DOG_STOP_CHANCE) return null;
  return { seconds: DOG_STOP_SECONDS, heading: crowd.heading[person]!, pose: RESTING.standing };
}

const isDogStop = (crowd: Crowd, walker: number): boolean =>
  isPausing(crowd, walker) && restingOn(crowd, walker) === RESTING.standing;

function within(crowd: Crowd, person: number, x: number, z: number, reach: number): boolean {
  return Math.hypot(crowd.x[person]! - x, crowd.z[person]! - z) <= reach;
}

// One pair of hands per dog. Only scanned once somebody has a stopped dog near them.
function isPetted(crowd: Crowd, walker: number): boolean {
  const x = crowd.x[walker]!;
  const z = crowd.z[walker]!;
  for (let person = 0; person < crowd.count; person++) {
    const petting = isPausing(crowd, person) && restingOn(crowd, person) === DRAWN_POSE.pet;
    if (petting && within(crowd, person, x, z, PET_REACH)) return true;
  }
  return false;
}

function stoppedDogNear(ask: StopAsk, x: number, z: number): number {
  const { crowd, roster } = ask;
  for (let at = 0; at < roster.count; at++) {
    const walker = roster.walkers[at]!;
    if (walker === ask.person || walker >= crowd.count || !isDogStop(crowd, walker)) continue;
    const apart = Math.hypot(crowd.x[walker]! - x, crowd.z[walker]! - z);
    if (apart < PET_NEAREST || apart > PET_REACH || pauseLeft(crowd, walker) < PET_LEFT) continue;
    if (!isPetted(crowd, walker)) return walker;
  }
  return -1;
}

// Facing the owner, so the dog comes to stand between the two.
export function petStop(ask: StopAsk, x: number, z: number): Pause | null {
  const { crowd, guests, person, node, tick } = ask;
  if (guests.present[person] !== 1 || walksDog(guests, person)) return null;
  const party = guests.parties[guests.party[person]!];
  if (party?.wheelchair === person) return null;
  const chance = guests.child[person] === 1 ? PET_CHANCE.child : PET_CHANCE.adult;
  if (draw(PET_SALT, person, node, tick) >= chance) return null;
  const walker = stoppedDogNear(ask, x, z);
  if (walker < 0) return null;
  return {
    seconds: Math.min(PET_SECONDS, pauseLeft(crowd, walker)),
    heading: Math.atan2(crowd.x[walker]! - x, crowd.z[walker]! - z),
    pose: DRAWN_POSE.pet,
  };
}
