import { RESTING } from '../../crowd/domain/crowd';
import { mix, unitOf } from '../../random/domain/hash';
import { DRAWN_POSE, poseWith } from '../../rendering/domain/poses';
import { SERVE_TICKS } from '../../sim/domain/service';
import type { StaffTask } from '../../sim/domain/staffRouter';
import { SHOWN, WORK, type Cast } from './casting';

// Ticks a drink brought to the lounger lasts, sipped now and then through it.
export const DRINK_TICKS = 40;

// Act seconds: a sip in every few, and a waiter's turn at each guest on the tray.
const SIP_EVERY = 7;
const SIP_FOR = 2;
const TURN_SECONDS = 3;
const HAND_OVER_REACH = 0.4;
// Voxels from the guest the waiter stands: beside the lounger, not on it.
const BESIDE = 1.5;

// Per guest, why the cast is drawing them drinking: placed off the crowd, or posed on a place.
export const DRINKING = { no: 0, placed: 1, posed: 2 } as const;

interface Held {
  readonly x: ArrayLike<number>;
  readonly y: ArrayLike<number>;
  readonly z: ArrayLike<number>;
  readonly heading: ArrayLike<number>;
  // The crowd's resting pose: lying on the towel, or none for anybody walking.
  readonly restingOn: (person: number) => number;
}

const reclines = (pose: number): boolean =>
  pose === RESTING.lying || pose === DRAWN_POSE.sitFlat || pose === RESTING.sitting;

// Sat up with the glass, lifted to the mouth over a sip; between sips it rests in the lap.
export function sipPose(person: number, clock: number): number {
  const turns = clock / SIP_EVERY + unitOf(mix(person + 7));
  const into = (turns - Math.floor(turns)) * SIP_EVERY;
  return poseWith(DRAWN_POSE.sip, into < SIP_FOR ? into / SIP_FOR : 0);
}

function stopDrinking(cast: Cast, person: number, drinking: Uint8Array): void {
  const was = drinking[person];
  drinking[person] = DRINKING.no;
  if (was === DRINKING.placed && cast.placeOf[person]! < 0) cast.shown[person] = SHOWN.asCrowd;
  const place = cast.placeOf[person]! >= 0 ? cast.places[cast.placeOf[person]!] : undefined;
  if (was === DRINKING.posed && place) cast.pose[person] = place.pose;
}

// Every frame, after the guests are performed: a guest a waiter served lately, lying or sat at
// rest, is drawn sitting up and sipping. A guest off swimming or walking is left as they are.
export function drinkServed(
  cast: Cast,
  servedAt: ArrayLike<number>,
  ticks: number,
  clock: number,
  crowd: Held,
  drinking: Uint8Array,
): void {
  const count = Math.min(cast.shown.length, servedAt.length, drinking.length);
  for (let person = 0; person < count; person++) {
    const served = servedAt[person]!;
    if (served >= 0 && ticks - served < DRINK_TICKS) drink(cast, person, clock, crowd, drinking);
    else if (drinking[person] !== DRINKING.no) stopDrinking(cast, person, drinking);
  }
}

function drink(cast: Cast, person: number, clock: number, crowd: Held, drinking: Uint8Array) {
  const place = cast.placeOf[person]! >= 0 ? cast.places[cast.placeOf[person]!] : undefined;
  if (cast.shown[person] === SHOWN.placed && place && reclines(place.pose)) {
    drinking[person] = DRINKING.posed;
  } else if (cast.shown[person] === SHOWN.asCrowd && reclines(crowd.restingOn(person))) {
    cast.shown[person] = SHOWN.placed;
    cast.x[person] = crowd.x[person]!;
    cast.y[person] = crowd.y[person]!;
    cast.z[person] = crowd.z[person]!;
    cast.heading[person] = crowd.heading[person]!;
    drinking[person] = DRINKING.placed;
  } else if (drinking[person] !== DRINKING.placed || place) {
    return;
  }
  cast.pose[person] = sipPose(person, clock);
}

// Handed a glass by the round a waiter is serving now.
export const servedLately = (servedAt: ArrayLike<number>, person: number, ticks: number): boolean =>
  servedAt[person]! >= 0 && ticks - servedAt[person]! <= SERVE_TICKS;

export const servingNow = (task: Pick<StaffTask, 'kind' | 'working'>): boolean =>
  task.kind === 'serve' && task.working;

export interface Served {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

// Beside each guest on the tray in turn, on the side the waiter came from, handing a glass over.
// Nobody to serve, the waiter is let go to be drawn where the sim holds them.
export function serveInTurn(
  staff: Cast,
  worker: number,
  guests: readonly Served[],
  from: { readonly x: number; readonly y: number; readonly z: number },
  clock: number,
): void {
  if (guests.length === 0) {
    stopServing(staff, worker);
    return;
  }
  const turns = clock / TURN_SECONDS;
  const guest = guests[Math.floor(turns) % guests.length]!;
  const awayX = from.x - guest.x;
  const awayZ = from.z - guest.z;
  const away = Math.hypot(awayX, awayZ) || 1;
  staff.shown[worker] = SHOWN.placed;
  staff.work[worker] = WORK.serve;
  staff.x[worker] = guest.x + (awayX / away) * BESIDE;
  // The lower of the two: a lounger's hips are above the deck, and the sand below the paving.
  staff.y[worker] = Math.min(guest.y, from.y);
  staff.z[worker] = guest.z + (awayZ / away) * BESIDE;
  staff.heading[worker] = Math.atan2(-awayX, -awayZ);
  const share = turns - Math.floor(turns);
  staff.pose[worker] = poseWith(DRAWN_POSE.reach, Math.sin(share * Math.PI) * HAND_OVER_REACH);
}

export function stopServing(staff: Cast, worker: number): void {
  if (staff.work[worker] !== WORK.serve) return;
  staff.work[worker] = WORK.none;
  staff.shown[worker] = SHOWN.asCrowd;
}
