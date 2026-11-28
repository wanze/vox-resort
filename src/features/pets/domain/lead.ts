import { CHEST_HALF_WIDTH, FIGURE_SCALE, handHeight } from '../../../../voxel-gen/people/figure.ts';

export const LEAD_SEGMENTS = 8;

// Voxels the middle hangs below the straight line per voxel of it, within these bounds: a
// retractable lead, so it never lies in a heap however close the dog comes.
const SAG = 0.12;
const MIN_SAG = 0.4;
const MAX_SAG = 2;

export interface Point {
  x: number;
  y: number;
  z: number;
}

// The -x hand, hanging, at the fingertips' fine voxel, as figure.ts paints the arm.
export function handOf(at: Readonly<Point>, height: number, heading: number, out: Point): Point {
  const across = -(CHEST_HALF_WIDTH + FIGURE_SCALE / 2);
  out.x = at.x + across * Math.cos(heading);
  out.y = at.y + handHeight(height) + FIGURE_SCALE / 2;
  out.z = at.z - across * Math.sin(heading);
  return out;
}

// LEAD_SEGMENTS + 1 points, x y z after each other, along a parabola from hand to collar.
export function leadPoints(hand: Readonly<Point>, collar: Readonly<Point>, into: Float32Array) {
  const span = Math.hypot(collar.x - hand.x, collar.y - hand.y, collar.z - hand.z);
  const sag = Math.min(MAX_SAG, Math.max(MIN_SAG, SAG * span));
  for (let at = 0; at <= LEAD_SEGMENTS; at++) {
    const along = at / LEAD_SEGMENTS;
    into[at * 3] = hand.x + (collar.x - hand.x) * along;
    into[at * 3 + 1] = hand.y + (collar.y - hand.y) * along - 4 * sag * along * (1 - along);
    into[at * 3 + 2] = hand.z + (collar.z - hand.z) * along;
  }
  return into;
}

// Column-major, as three's Matrix3: a cube `unit` across stretched along (dx, dy, dz) and
// thinned to `thick` across it. Right-handed, or the stretched cube would draw inside out.
export function stretchMatrix(
  dx: number,
  dy: number,
  dz: number,
  thick: number,
  unit: number,
  into: Float32Array,
): Float32Array {
  const length = Math.hypot(dx, dy, dz) || 1;
  const fx = dx / length;
  const fy = dy / length;
  const fz = dz / length;
  // Across: up × along, which is horizontal; a lead straight up or down has none, so x stands in.
  let rx = fz;
  let rz = -fx;
  const across = Math.hypot(rx, rz);
  if (across < 1e-6) {
    rx = 1;
    rz = 0;
  } else {
    rx /= across;
    rz /= across;
  }
  const ux = fy * rz;
  const uy = fz * rx - fx * rz;
  const uz = -fy * rx;
  const side = thick / unit;
  const stretch = length / unit;
  into[0] = rx * side;
  into[1] = 0;
  into[2] = rz * side;
  into[3] = ux * side;
  into[4] = uy * side;
  into[5] = uz * side;
  into[6] = fx * stretch;
  into[7] = fy * stretch;
  into[8] = fz * stretch;
  return into;
}
