import {
  ARM_VOXELS,
  CHEST_HALF_WIDTH,
  FIGURE_SCALE,
  shoulderHeight,
} from '../../../../voxel-gen/people/figure.ts';
import { UMBRELLA_GRIP_VOXELS } from '../../../../voxel-gen/props/umbrella.ts';
import { unitAt } from '../../random/domain/hash';
import { UMBRELLA_ARM } from '../../rendering/domain/poses';
import type { Weather } from '../../sim/domain/weather';

export const UMBRELLA_SHARE = 0.7;

export const UMBRELLA_COLOURS = 3;

export type Rainwear = 'umbrella' | 'shielding' | 'none';

const UMBRELLA_SEED = 0x51a7_c0e3;
const COLOUR_SEED = 0x2d9e_4b17;
const GUST_SEED = 0x7f13_a65d;

export const isRainy = (weather: Weather): boolean => weather === 'rain' || weather === 'storm';

// By person alone, so a guest's choice is the same every rainy day. Seated or lying, or with
// both hands on the wheels, nobody holds anything up.
export function rainwearOf(person: number, seated: boolean, chair: boolean): Rainwear {
  if (seated || chair) return 'none';
  return unitAt(UMBRELLA_SEED, person) < UMBRELLA_SHARE ? 'umbrella' : 'shielding';
}

export const umbrellaColourOf = (person: number): number =>
  Math.min(UMBRELLA_COLOURS - 1, Math.floor(unitAt(COLOUR_SEED, person) * UMBRELLA_COLOURS));

// The +x arm's middle, a fine voxel out past the chest, and the grip half a voxel up from the
// fingertips: the hand's own fine voxel, as figure.ts paints it.
const ARM_ACROSS = CHEST_HALF_WIDTH + FIGURE_SCALE / 2;
const GRIP_REACH = ARM_VOXELS - FIGURE_SCALE;
const GRIP_ALONG = GRIP_REACH * Math.sin(UMBRELLA_ARM);
const GRIP_ABOVE_SHOULDER = -GRIP_REACH * Math.cos(UMBRELLA_ARM) - UMBRELLA_GRIP_VOXELS;

export interface Point {
  x: number;
  y: number;
  z: number;
}

// Where the umbrella's foot goes for a figure `height` tall standing at `at`: in the hand of
// the arm held at UMBRELLA_ARM. The walk's bob is left out; at a tenth of a voxel nobody sees it.
export function canopyAt(
  at: Readonly<Point>,
  height: number,
  yawCos: number,
  yawSin: number,
  out: Point,
): Point {
  // The figure's own +x lies at (cos, -sin) of its heading, as the shader has it.
  out.x = at.x + GRIP_ALONG * yawSin + ARM_ACROSS * yawCos;
  out.y = at.y + shoulderHeight(height) + GRIP_ABOVE_SHOULDER;
  out.z = at.z + GRIP_ALONG * yawCos - ARM_ACROSS * yawSin;
  return out;
}

export interface Gust {
  roll: number;
  pitch: number;
}

// In the crowd's clock, as the walk cycle is: two rates that never line up, so it reads as gusts.
const GUST_RATES = [1.9, 3.3] as const;
const GUST_ROLL = 0.14;
const GUST_PITCH = 0.09;

export function gustOf(clock: number, person: number, out: Gust): Gust {
  const phase = unitAt(GUST_SEED, person) * 2 * Math.PI;
  const [slow, fast] = GUST_RATES;
  const blow = Math.sin(clock * slow + phase);
  const flutter = Math.sin(clock * fast + 2 * phase);
  out.roll = GUST_ROLL * (0.7 * blow + 0.3 * flutter);
  out.pitch = GUST_PITCH * (0.6 * flutter + 0.4 * Math.sin(clock * slow + 3 * phase));
  return out;
}

// Column-major, as three's Matrix3.elements: the heading's turn, after a pitch about the
// umbrella's own x and a roll about its own z.
export function gustTurn(
  yawCos: number,
  yawSin: number,
  gust: Readonly<Gust>,
  out: Float32Array | number[],
): void {
  const cp = Math.cos(gust.pitch);
  const sp = Math.sin(gust.pitch);
  const cr = Math.cos(gust.roll);
  const sr = Math.sin(gust.roll);
  out[0] = yawCos * cr + yawSin * sp * sr;
  out[1] = cp * sr;
  out[2] = -yawSin * cr + yawCos * sp * sr;
  out[3] = -yawCos * sr + yawSin * sp * cr;
  out[4] = cp * cr;
  out[5] = yawSin * sr + yawCos * sp * cr;
  out[6] = yawSin * cp;
  out[7] = -sp;
  out[8] = yawCos * cp;
}
