import { DOG_FRAME } from '../../../../voxel-gen/props/dog.ts';
import { RESTING, WALK_SPEED } from '../../crowd/domain/crowd';
import { DRAWN_POSE } from '../../rendering/domain/poses';

// What the dog makes of what its owner is drawn doing.
// Inside is in a venue or its line, which the drawing cannot tell from gone home.
export const OWNER = { away: 0, walking: 1, standing: 2, seated: 3, lying: 4, inside: 5 } as const;

export const DOG = { hidden: 0, heel: 1, sit: 2, lie: 3, wait: 4, greet: 5, outside: 6 } as const;

// Out of the water, off a slide and off a court: anything else leaves the dog waiting.
export function ownerPostureOf(code: number): number {
  if (code === RESTING.none || code === DRAWN_POSE.jog) return OWNER.walking;
  if (code === RESTING.sitting || code === DRAWN_POSE.sitFlat) return OWNER.seated;
  if (code === RESTING.lying) return OWNER.lying;
  const stood =
    code === RESTING.standing ||
    code === DRAWN_POSE.photo ||
    code === DRAWN_POSE.selfie ||
    code === DRAWN_POSE.cheer ||
    code === DRAWN_POSE.clap;
  return stood ? OWNER.standing : OWNER.away;
}

// Voxels, on the owner's -x side, which holds the lead: the umbrella is in the other hand.
const HEEL_BEHIND = 1;
const HEEL_SIDE = 2.5;
const SEATED_AHEAD = 1.5;
const LYING_SIDE = 4;
// In front of whoever pets it, with room for the reaching hand.
const GREET_FRONT = 2.5;

// Lagging this far it keeps its owner's pace; further back it runs to catch up.
const SLACK = 1.5;
const MAX_SPEED = 3 * WALK_SPEED;
// The lead's length: however it got there, the dog is never further from the hand.
export const LEAD_REACH = 26;
// Crowd seconds, about half a real minute at normal speed, waited outside before going home.
const WAIT_SECONDS = 400;
// Sat facing the door at first; a long drink later, lying down by it.
const SIT_OUTSIDE_SECONDS = 300;
// A stop of 30 crowd seconds is spent nose down, then sat, then nose down again.
const SNIFF_CYCLE = 30;
const SNIFF_SHARE = 0.6;
// Voxels of its own walk between one stepping frame and the next.
const STRIDE = 1.2;
const MOVING = 0.05;
const TURN_RATE = 3;
// Further from the owner's height than this, the path found is another one: a boardwalk beside
// the sand, or a terrace above. A flight's whole rise is more, so a greeting across one keeps level.
const PATH_DROP = 4;

export interface Dogs {
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly heading: Float32Array;
  readonly walked: Float32Array;
  readonly still: Float32Array;
  readonly away: Float32Array;
  // Where the owner was last drawn: the door they went in by, once they are inside.
  readonly seenX: Float32Array;
  readonly seenZ: Float32Array;
  readonly state: Uint8Array;
  readonly moving: Uint8Array;
}

export const dogsFor = (capacity: number): Dogs => ({
  x: new Float32Array(capacity),
  y: new Float32Array(capacity),
  z: new Float32Array(capacity),
  heading: new Float32Array(capacity),
  walked: new Float32Array(capacity),
  still: new Float32Array(capacity),
  away: new Float32Array(capacity),
  seenX: new Float32Array(capacity),
  seenZ: new Float32Array(capacity),
  state: new Uint8Array(capacity),
  moving: new Uint8Array(capacity),
});

export interface Owner {
  x: number;
  y: number;
  z: number;
  heading: number;
  posture: number;
}

export interface Petter {
  x: number;
  z: number;
  heading: number;
}

interface Spot {
  x: number;
  z: number;
}

const spot: Spot = { x: 0, z: 0 };

// The figure faces (sin, cos) of its heading and its own +x lies at (cos, -sin).
function offset(owner: Owner, ahead: number, side: number, out: Spot): Spot {
  const sin = Math.sin(owner.heading);
  const cos = Math.cos(owner.heading);
  out.x = owner.x + ahead * sin + side * cos;
  out.z = owner.z + ahead * cos - side * sin;
  return out;
}

export function restSpotOf(owner: Owner, out: Spot): Spot {
  if (owner.posture === OWNER.seated) return offset(owner, SEATED_AHEAD, -HEEL_SIDE, out);
  if (owner.posture === OWNER.lying) return offset(owner, 0, -LYING_SIDE, out);
  return offset(owner, -HEEL_BEHIND, -HEEL_SIDE, out);
}

function greetSpotOf(petter: Petter, out: Spot): Spot {
  out.x = petter.x + GREET_FRONT * Math.sin(petter.heading);
  out.z = petter.z + GREET_FRONT * Math.cos(petter.heading);
  return out;
}

// The ground under (x, z), NaN where it is not known.
export type Ground = (x: number, z: number) => number;

const NO_GROUND: Ground = () => Number.NaN;

// Lagging behind on a slope, the dog stands where the slope is, not at its owner's height.
function heightAt(ground: Ground, owner: Owner, x: number, z: number): number {
  const there = ground(x, z);
  return Math.abs(there - owner.y) <= PATH_DROP ? there : owner.y;
}

const wrap = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle));

function turnTo(dogs: Dogs, dog: number, wanted: number, dt: number): void {
  const now = dogs.heading[dog]!;
  dogs.heading[dog] = wrap(now + wrap(wanted - now) * Math.min(1, dt * TURN_RATE));
}

function appear(dogs: Dogs, dog: number, owner: Owner): void {
  restSpotOf(owner, spot);
  dogs.x[dog] = spot.x;
  dogs.z[dog] = spot.z;
  dogs.y[dog] = owner.y;
  dogs.heading[dog] = owner.heading;
  dogs.walked[dog] = 0;
  dogs.still[dog] = 0;
}

// False for a dog already gone home, which stays gone until its owner is drawn again.
function stillWaiting(dogs: Dogs, dog: number, dt: number): boolean {
  dogs.moving[dog] = 0;
  if (dogs.state[dog] === DOG.hidden) return false;
  dogs.away[dog]! += dt;
  return true;
}

function wait(dogs: Dogs, dog: number, dt: number): void {
  if (!stillWaiting(dogs, dog, dt)) return;
  dogs.state[dog] = dogs.away[dog]! > WAIT_SECONDS ? DOG.hidden : DOG.wait;
}

// No lead and no time limit: whoever went in for a drink comes out by the same door.
function waitOutside(dogs: Dogs, dog: number, dt: number): void {
  if (!stillWaiting(dogs, dog, dt)) return;
  dogs.state[dog] = DOG.outside;
  const toDoor = Math.atan2(dogs.seenX[dog]! - dogs.x[dog]!, dogs.seenZ[dog]! - dogs.z[dog]!);
  turnTo(dogs, dog, toDoor, dt);
}

function restingState(owner: Owner, petter: Petter | null): number {
  if (petter) return DOG.greet;
  if (owner.posture === OWNER.walking) return DOG.heel;
  return owner.posture === OWNER.standing ? DOG.sit : DOG.lie;
}

// Never further from the owner than the lead reaches, whatever pulled them apart.
function keepOnLead(dogs: Dogs, dog: number, owner: Owner): void {
  const dx = dogs.x[dog]! - owner.x;
  const dz = dogs.z[dog]! - owner.z;
  const apart = Math.hypot(dx, dz);
  if (apart <= LEAD_REACH) return;
  dogs.x[dog] = owner.x + (dx / apart) * LEAD_REACH;
  dogs.z[dog] = owner.z + (dz / apart) * LEAD_REACH;
}

// dt in crowd seconds, as the owner walks: at rush speed the dog keeps up just the same.
export function stepDog(
  dogs: Dogs,
  dog: number,
  owner: Owner,
  petter: Petter | null,
  dt: number,
  ground: Ground = NO_GROUND,
): void {
  if (owner.posture === OWNER.away) return wait(dogs, dog, dt);
  if (owner.posture === OWNER.inside) return waitOutside(dogs, dog, dt);
  if (dogs.state[dog] === DOG.hidden) appear(dogs, dog, owner);
  dogs.away[dog] = 0;
  dogs.seenX[dog] = owner.x;
  dogs.seenZ[dog] = owner.z;
  const target = petter ? greetSpotOf(petter, spot) : restSpotOf(owner, spot);
  const dx = target.x - dogs.x[dog]!;
  const dz = target.z - dogs.z[dog]!;
  const distance = Math.hypot(dx, dz);
  const speed = Math.min(MAX_SPEED, (WALK_SPEED * distance) / SLACK);
  const moved = Math.min(distance, speed * dt);
  if (distance > 0) {
    dogs.x[dog]! += (dx / distance) * moved;
    dogs.z[dog]! += (dz / distance) * moved;
  }
  keepOnLead(dogs, dog, owner);
  dogs.y[dog] = heightAt(ground, owner, dogs.x[dog]!, dogs.z[dog]!);
  dogs.walked[dog]! += moved;
  const moving = dt > 0 && moved > MOVING && moved / dt > MOVING * WALK_SPEED;
  dogs.moving[dog] = moving ? 1 : 0;
  dogs.still[dog] = moving ? 0 : dogs.still[dog]! + dt;
  dogs.state[dog] = restingState(owner, petter);
  if (moving) turnTo(dogs, dog, Math.atan2(dx, dz), dt);
  else if (petter) turnTo(dogs, dog, Math.atan2(petter.x - target.x, petter.z - target.z), dt);
  else turnTo(dogs, dog, owner.heading, dt);
}

export function dogFrame(dogs: Dogs, dog: number): number {
  const state = dogs.state[dog]!;
  if (state === DOG.hidden) return -1;
  if (dogs.moving[dog] === 1) {
    return Math.floor(dogs.walked[dog]! / STRIDE) % 2 === 0 ? DOG_FRAME.stand : DOG_FRAME.step;
  }
  if (state === DOG.lie || state === DOG.wait) return DOG_FRAME.lie;
  if (state === DOG.outside) {
    return dogs.away[dog]! < SIT_OUTSIDE_SECONDS ? DOG_FRAME.sit : DOG_FRAME.lie;
  }
  if (state === DOG.sit) {
    const sniffing = (dogs.still[dog]! / SNIFF_CYCLE) % 1 < SNIFF_SHARE;
    return sniffing ? DOG_FRAME.sniff : DOG_FRAME.sit;
  }
  return DOG_FRAME.stand;
}

// Drawn while the owner walks or stands. Sat or lying, the dog is down beside them and the lead
// lies slack on the ground, which is not worth its segments.
export const onLead = (dogs: Dogs, dog: number): boolean => {
  const state = dogs.state[dog];
  return state === DOG.heel || state === DOG.sit || state === DOG.greet;
};
