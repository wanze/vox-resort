import type { Ground } from '../../pets/domain/heel';
import type { Spots } from './spots';

// A cat jumps up from no further off than this, and down no less than a step.
const FOOT_REACH = 10;
const MIN_HOP = 3;
const MAX_HOP = 16;
const DIRECTIONS = 8;

// Voxels between the samples of a walk, and the most the ground may rise or fall between two:
// a flight of steps climbs less, a terrace edge or a kerbless drop more.
const SAMPLE = 1.5;
const STEP = 2.5;

export interface Ledges {
  readonly spots: Spots;
  // Where on the ground a cat jumps up from, and lands jumping down.
  readonly footX: Float32Array;
  readonly footY: Float32Array;
  readonly footZ: Float32Array;
}

// True when every step from a to b is ground, none of them a drop or a wall.
export function clearRun(ground: Ground, ax: number, az: number, bx: number, bz: number) {
  const samples = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / SAMPLE));
  let last = ground(ax, az);
  if (Number.isNaN(last)) return false;
  for (let sample = 1; sample <= samples; sample++) {
    const f = sample / samples;
    const height = ground(ax + (bx - ax) * f, az + (bz - az) * f);
    if (Number.isNaN(height) || Math.abs(height - last) > STEP) return false;
    last = height;
  }
  return true;
}

function footOf(ledges: Ledges, spot: number, ground: Ground): boolean {
  const { spots } = ledges;
  const x = spots.x[spot]!;
  const z = spots.z[spot]!;
  for (let reach = 2; reach <= FOOT_REACH; reach++) {
    for (let way = 0; way < DIRECTIONS; way++) {
      const angle = (way / DIRECTIONS) * Math.PI * 2;
      const footX = x + Math.sin(angle) * reach;
      const footZ = z + Math.cos(angle) * reach;
      const rise = spots.y[spot]! - ground(footX, footZ);
      if (!(rise >= MIN_HOP && rise <= MAX_HOP)) continue;
      ledges.footX[spot] = footX;
      ledges.footY[spot] = spots.y[spot]! - rise;
      ledges.footZ[spot] = footZ;
      return true;
    }
  }
  return false;
}

// A ledge with nothing to jump up from is weighted out, and so is one somebody walks on: a ramp
// or a bridge is paving, not a wall top.
export function ledgesOn(spots: Spots, ground: Ground): Ledges {
  const ledges: Ledges = {
    spots,
    footX: new Float32Array(spots.count),
    footY: new Float32Array(spots.count),
    footZ: new Float32Array(spots.count),
  };
  spots.total = 0;
  for (let spot = 0; spot < spots.count; spot++) {
    const walked = !Number.isNaN(ground(spots.x[spot]!, spots.z[spot]!));
    spots.weight[spot] = !walked && footOf(ledges, spot, ground) ? 1 : 0;
    spots.total += spots.weight[spot]!;
  }
  return ledges;
}
