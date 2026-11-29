import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { DRAWN_POSE, poseWith } from '../../rendering/domain/poses';
import type { StaffRole } from '../../sim/domain/staff';
import { SHOWN, WORK, type Cast, type StaffAt } from './casting';
import { swimmingOut, turnBack } from './seaSwim';

// Past this far out from where the sand stops, a swimmer is near the buoys, five tiles out.
export const WHISTLE_REACH_OUT = 3.5 * TILE_VOXELS;
// Act seconds, as the rest of the work is timed: long enough that a lifeguard never nags.
export const WHISTLE_COOLDOWN = 25;
export const WHISTLE_FOR = 1.5;
// Along the beach either way, the stretch of water one tower sees to.
const TOWER_WATCH = 12 * TILE_VOXELS;
// Short of straight up, where the reach would also lift the body.
const WHISTLE_REACH = 0.95;

// What `venue` holds for a lifeguard on a tower: the sea is no venue.
export const ON_THE_BEACH = -1;

export interface Lifeguards {
  count: number;
  readonly worker: Int32Array;
  readonly x: Float32Array;
  readonly z: Float32Array;
  readonly venue: Int32Array;
}

export interface Whistles {
  // Per staff member, the act clock they last blew at.
  readonly blownAt: Float64Array;
  // Whom they blew at, to face while they do.
  readonly towardX: Float32Array;
  readonly towardZ: Float32Array;
  // 1 while stood up off a tower's seat to blow, so the crowd is given them back after.
  readonly stood: Uint8Array;
}

export interface WhistleCall {
  readonly worker: number;
  readonly person: number;
  // Where the lifeguard blows from, which is where it is heard.
  readonly x: number;
  readonly z: number;
  readonly atSea: boolean;
}

export const lifeguardsFor = (staff: number): Lifeguards => ({
  count: 0,
  worker: new Int32Array(staff),
  x: new Float32Array(staff),
  z: new Float32Array(staff),
  venue: new Int32Array(staff),
});

export const whistlesFor = (staff: number): Whistles => ({
  blownAt: new Float64Array(staff).fill(-Infinity),
  towardX: new Float32Array(staff),
  towardZ: new Float32Array(staff),
  stood: new Uint8Array(staff),
});

// Pool lifeguards at their place, and tower ones where the crowd holds them on the seat.
export function gatherLifeguards(
  staff: Cast,
  roleOf: (worker: number) => StaffRole,
  onTower: (worker: number) => boolean,
  at: StaffAt,
  into: Lifeguards,
): Lifeguards {
  into.count = 0;
  const count = Math.min(staff.work.length, into.worker.length);
  for (let worker = 0; worker < count; worker++) {
    if (roleOf(worker) !== 'lifeguard') continue;
    const atPool = staff.work[worker] === WORK.watch;
    if (!atPool && !onTower(worker)) continue;
    const from = atPool ? staff : at;
    const slot = into.count++;
    into.worker[slot] = worker;
    into.x[slot] = from.x[worker]!;
    into.z[slot] = from.z[worker]!;
    into.venue[slot] = atPool ? staff.lastVenue[worker]! : ON_THE_BEACH;
  }
  return into;
}

export const isBlowing = (whistles: Whistles, worker: number, clock: number): boolean =>
  clock - whistles.blownAt[worker]! < WHISTLE_FOR;

// The nearest lifeguard watching that water who has not blown lately, or -1.
function nearestFree(
  lifeguards: Lifeguards,
  whistles: Whistles,
  spot: { readonly venue: number; readonly x: number; readonly z: number },
  clock: number,
): number {
  let best = -1;
  let bestDistance = spot.venue === ON_THE_BEACH ? TOWER_WATCH : Infinity;
  for (let slot = 0; slot < lifeguards.count; slot++) {
    if (lifeguards.venue[slot] !== spot.venue) continue;
    if (clock - whistles.blownAt[lifeguards.worker[slot]!]! < WHISTLE_COOLDOWN) continue;
    const distance = Math.hypot(lifeguards.x[slot]! - spot.x, lifeguards.z[slot]! - spot.z);
    if (distance > bestDistance) continue;
    best = slot;
    bestDistance = distance;
  }
  return best;
}

// Written into, so a frame allocates nothing.
const spot = { venue: 0, x: 0, z: 0 };

function call(
  lifeguards: Lifeguards,
  whistles: Whistles,
  person: number,
  clock: number,
  into: WhistleCall[],
): void {
  const slot = nearestFree(lifeguards, whistles, spot, clock);
  if (slot < 0) return;
  const worker = lifeguards.worker[slot]!;
  whistles.blownAt[worker] = clock;
  whistles.towardX[worker] = spot.x;
  whistles.towardZ[worker] = spot.z;
  const atSea = spot.venue === ON_THE_BEACH;
  into.push({ worker, person, x: lifeguards.x[slot]!, z: lifeguards.z[slot]!, atSea });
}

// Swimmers drawn out by the buoys and still heading further.
function callSwimmers(
  lifeguards: Lifeguards,
  guests: Cast,
  whistles: Whistles,
  clock: number,
  into: WhistleCall[],
): void {
  const { bathers } = guests;
  for (let at = 0; at < bathers.count; at++) {
    const person = bathers.people[at]!;
    const trip = bathers.trips[person];
    if (!trip || guests.shown[person] !== SHOWN.placed) continue;
    if (guests.z[person]! - trip.edgeZ <= WHISTLE_REACH_OUT) continue;
    if (!swimmingOut(trip, clock)) continue;
    spot.venue = ON_THE_BEACH;
    spot.x = guests.x[person]!;
    spot.z = guests.z[person]!;
    call(lifeguards, whistles, person, clock, into);
  }
}

// A child drawn running among a pool's visitors, the deck being where the art puts them.
function callRunners(
  lifeguards: Lifeguards,
  guests: Cast,
  whistles: Whistles,
  clock: number,
  into: WhistleCall[],
): void {
  for (let slot = 0; slot < lifeguards.count; slot++) {
    const venue = lifeguards.venue[slot]!;
    const visitors = venue >= 0 ? guests.venues[venue]?.visitors : undefined;
    if (!visitors) continue;
    for (let index = visitors.start; index < visitors.start + visitors.count; index++) {
      const person = guests.heldBy[index]!;
      if (person < 0 || guests.child[person] !== 1) continue;
      if (Math.floor(guests.pose[person]!) !== DRAWN_POSE.jog) continue;
      spot.venue = venue;
      spot.x = guests.x[person]!;
      spot.z = guests.z[person]!;
      call(lifeguards, whistles, person, clock, into);
      break;
    }
  }
}

// Every frame: who blows at whom. Each lifeguard calls once a cooldown, at most.
export function whistleCalls(
  lifeguards: Lifeguards,
  guests: Cast,
  clock: number,
  whistles: Whistles,
  into: WhistleCall[],
): WhistleCall[] {
  into.length = 0;
  if (lifeguards.count === 0) return into;
  callSwimmers(lifeguards, guests, whistles, clock, into);
  callRunners(lifeguards, guests, whistles, clock, into);
  return into;
}

// A swimmer called back turns for the shore; a child called off running is only told.
export function heedWhistles(guests: Cast, calls: readonly WhistleCall[], clock: number): void {
  const { trips } = guests.bathers;
  for (const { atSea, person } of calls) {
    const trip = trips[person];
    if (atSea && trip) trips[person] = turnBack(trip, clock);
  }
}

export const whistlePose = (): number => poseWith(DRAWN_POSE.reach, WHISTLE_REACH);

export const facingCalled = (staff: Cast, whistles: Whistles, worker: number): number =>
  Math.atan2(
    whistles.towardX[worker]! - staff.x[worker]!,
    whistles.towardZ[worker]! - staff.z[worker]!,
  );

// After performWork: a lifeguard on a tower is the crowd's, sat on the seat, so blowing stands
// them up there for the moment, and gives them back once done.
export function standToBlow(staff: Cast, whistles: Whistles, at: StaffAt, clock: number): void {
  const count = Math.min(staff.work.length, whistles.stood.length);
  for (let worker = 0; worker < count; worker++) {
    const free = staff.work[worker] === WORK.none;
    const blowing = free && isBlowing(whistles, worker, clock);
    if (blowing && (whistles.stood[worker] === 1 || staff.shown[worker] === SHOWN.asCrowd)) {
      whistles.stood[worker] = 1;
      staff.shown[worker] = SHOWN.placed;
      staff.x[worker] = at.x[worker]!;
      staff.y[worker] = at.y[worker]!;
      staff.z[worker] = at.z[worker]!;
      staff.heading[worker] = facingCalled(staff, whistles, worker);
      staff.pose[worker] = whistlePose();
    } else if (whistles.stood[worker] === 1) {
      whistles.stood[worker] = 0;
      if (free) staff.shown[worker] = SHOWN.asCrowd;
    }
  }
}
