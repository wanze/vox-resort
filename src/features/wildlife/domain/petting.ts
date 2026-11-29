import { RESTING, type Pause } from '../../crowd/domain/crowd';
import type { Guests } from '../../guests/domain/guests';
import { walksDog } from '../../pets/domain/owners';
import { PET_SECONDS } from '../../pets/domain/stops';
import { unitOfStop as draw } from '../../random/domain/hash';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import type { Sighting } from './colony';

// Asked of the drawn cats, which live in real seconds the sim knows nothing of.
export interface CatLookup {
  sittingNear(x: number, z: number, reach: number): Sighting | null;
  claim(cat: number, x: number, z: number, tame: boolean): void;
}

// Voxels from the node to the cat: near enough that it comes over, far enough to come at all.
export const CAT_REACH = 8;
const CAT_NEAREST = 2;
// Children can never walk past a cat either.
const STOP_CHANCE = { adult: 0.3, child: 0.8 } as const;
// The shyest cat still lets one in four stroke it; a child's rush puts off a third more.
const TAME_LEAST = 0.25;
const CHILD_TAMING = 0.66;
// Crowd seconds, about two real ones at normal speed: watching the cat walk off.
export const WATCH_SECONDS = 20;

const STOP_SALT = 0x0ca7_5709;
const TAME_SALT = 0x7a3e_0ca7;

export interface CatAsk {
  readonly guests: Guests;
  readonly person: number;
  readonly node: number;
  readonly tick: number;
}

const tamingOf = (guests: Guests, person: number, bold: number): number =>
  (TAME_LEAST + (1 - TAME_LEAST) * bold) * (guests.child[person] === 1 ? CHILD_TAMING : 1);

// A dog walker's dog would see the cat off; a wheelchair user cannot reach down to one.
export function catStop(ask: CatAsk, x: number, z: number, cats: CatLookup): Pause | null {
  const { guests, person, node, tick } = ask;
  if (guests.present[person] !== 1 || walksDog(guests, person)) return null;
  if (guests.parties[guests.party[person]!]?.wheelchair === person) return null;
  const chance = guests.child[person] === 1 ? STOP_CHANCE.child : STOP_CHANCE.adult;
  if (draw(STOP_SALT, person, node, tick) >= chance) return null;
  const seen = cats.sittingNear(x, z, CAT_REACH);
  if (!seen || Math.hypot(seen.x - x, seen.z - z) < CAT_NEAREST) return null;
  const tame = draw(TAME_SALT, person, node, tick) < tamingOf(guests, person, seen.bold);
  const heading = Math.atan2(seen.x - x, seen.z - z);
  cats.claim(seen.cat, x, z, tame);
  if (tame) return { seconds: PET_SECONDS, heading, pose: DRAWN_POSE.pet };
  return { seconds: WATCH_SECONDS, heading, pose: RESTING.standing };
}
