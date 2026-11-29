import {
  ARM_VOXELS,
  CHEST_HALF_WIDTH,
  FIGURE_SCALE,
  hipHeight,
  shoulderHeight,
} from '../../../../voxel-gen/people/figure.ts';
import { BACKPACK_HALF_DEPTH } from '../../../../voxel-gen/props/backpack.ts';
import { CART_BAR_BEHIND } from '../../../../voxel-gen/props/luggage-cart.ts';
import {
  SUITCASE_GRIP_VOXELS,
  SUITCASE_WIDTH_VOXELS,
} from '../../../../voxel-gen/props/suitcase.ts';
import { unitAt } from '../../random/domain/hash';
import { PUSH_ARM, SUITCASE_ARM } from '../../rendering/domain/poses';
import type { CartRole, LuggageStage } from '../../sim/domain/router';

export type Bag = 'suitcase' | 'backpack';

export const SUITCASE_SHARE = 0.65;

export const SUITCASE_COLOURS = 3;

export const BACKPACK_COLOURS = 2;

// Once a stay at most and half a noisy night: enough to cost a borderline review its star, not to
// sink a stay that went well otherwise.
export const HEAVY_BAGS_UPSET = 0.05;
export const HEAVY_BAGS_MEMORY = 0.01;

const BAG_SEED = 0x3b8e_61d5;
const COLOUR_SEED = 0x6a1f_c2e9;

// On the way to the room, past the desk on the way out, and out of the gate: not while they
// walk back to the room for them.
export const carriesBags = (stage: LuggageStage | null): boolean =>
  stage !== null && stage !== 'fetching';

// What the crowd field draws on somebody: their own bag, the party's cart, or nothing at all,
// for a guest whose bags ride on a cart somebody else pushes.
export type Carrying = 'bags' | 'cart';

export function carryingOf(stage: LuggageStage | null, cart: CartRole | null): Carrying | null {
  if (!carriesBags(stage) || cart === 'loaded') return null;
  return cart === 'pushing' ? 'cart' : 'bags';
}

// By person alone, so the same guest brings the same bag every stay they are dealt into.
export const bagOf = (person: number): Bag =>
  unitAt(BAG_SEED, person) < SUITCASE_SHARE ? 'suitcase' : 'backpack';

export function bagColourOf(person: number): number {
  const colours = bagOf(person) === 'suitcase' ? SUITCASE_COLOURS : BACKPACK_COLOURS;
  return Math.min(colours - 1, Math.floor(unitAt(COLOUR_SEED, person) * colours));
}

export interface Point {
  x: number;
  y: number;
  z: number;
}

export interface Placed extends Point {
  // Radians the bag is tipped forwards about its foot, towards the figure's heading.
  tilt: number;
}

// The +x arm's middle, a fine voxel out past the chest, and the grip at the hand's own voxel.
const ARM_ACROSS = CHEST_HALF_WIDTH + FIGURE_SCALE / 2;
const GRIP_REACH = ARM_VOXELS - FIGURE_SCALE;
const GRIP_ALONG = GRIP_REACH * Math.sin(SUITCASE_ARM);
const GRIP_BELOW_SHOULDER = GRIP_REACH * Math.cos(SUITCASE_ARM);

// Wheels on the ground behind the hand, tipped until the grip reaches it; a hand higher than
// the handle is long lifts the case off the ground instead. The figure's +x lies at
// (cos, -sin) of its heading and its front at (sin, cos), as the shader has it.
export function trailedAt(
  at: Readonly<Point>,
  height: number,
  yawCos: number,
  yawSin: number,
  out: Placed,
): Placed {
  const hand = shoulderHeight(height) - GRIP_BELOW_SHOULDER;
  const lean = Math.min(1, hand / SUITCASE_GRIP_VOXELS);
  out.tilt = Math.acos(lean);
  const behind = SUITCASE_GRIP_VOXELS * Math.sin(out.tilt) - GRIP_ALONG;
  out.x = at.x + ARM_ACROSS * yawCos - behind * yawSin;
  out.y = at.y + hand - SUITCASE_GRIP_VOXELS * lean;
  out.z = at.z - ARM_ACROSS * yawSin - behind * yawCos;
  return out;
}

// Stood upright on the ground by the +x hand, for somebody standing, sitting or in a line.
const BESIDE = ARM_ACROSS + SUITCASE_WIDTH_VOXELS / 2 + FIGURE_SCALE;

export function besideAt(at: Readonly<Point>, yawCos: number, yawSin: number, out: Placed): Placed {
  out.x = at.x + BESIDE * yawCos;
  out.y = at.y;
  out.z = at.z - BESIDE * yawSin;
  out.tilt = 0;
  return out;
}

// Its bottom a quarter voxel above the hip, and its middle half the chest's depth and its own
// behind the figure's middle.
const ON_THE_BACK = CHEST_HALF_WIDTH + BACKPACK_HALF_DEPTH;
const ABOVE_HIP = FIGURE_SCALE / 2;

export function wornAt(
  at: Readonly<Point>,
  height: number,
  yawCos: number,
  yawSin: number,
  out: Placed,
): Placed {
  out.x = at.x - ON_THE_BACK * yawSin;
  out.y = at.y + hipHeight(height) + ABOVE_HIP;
  out.z = at.z - ON_THE_BACK * yawCos;
  out.tilt = 0;
  return out;
}

// In front of the pusher, the bar at both hands held out at PUSH_ARM.
const CART_AHEAD = GRIP_REACH * Math.sin(PUSH_ARM) + CART_BAR_BEHIND;

export function pushedAt(at: Readonly<Point>, yawCos: number, yawSin: number, out: Placed): Placed {
  out.x = at.x + CART_AHEAD * yawSin;
  out.y = at.y;
  out.z = at.z + CART_AHEAD * yawCos;
  out.tilt = 0;
  return out;
}

// Column-major, as three's Matrix3.elements: the heading's turn after tipping the bag's own +y
// towards its +z.
export function tippedTurn(
  yawCos: number,
  yawSin: number,
  tilt: number,
  out: Float32Array | number[],
): void {
  const c = Math.cos(tilt);
  const s = Math.sin(tilt);
  out[0] = yawCos;
  out[1] = 0;
  out[2] = -yawSin;
  out[3] = yawSin * s;
  out[4] = c;
  out[5] = yawCos * s;
  out[6] = yawSin * c;
  out[7] = -s;
  out[8] = yawCos * c;
}
