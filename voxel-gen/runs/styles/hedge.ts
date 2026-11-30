import { PALETTE } from '../../palette.ts';
import { TILE_VOXELS, type VoxelBuilder } from '../../voxelgen.ts';
import type { Footprint, RunStyle } from '../pieces.ts';

// About 1.6 m once the foot sinks into the terrain: a trimmed hedge is taller than it is deep.
const COURSES = 7;

const LAST = TILE_VOXELS - 1;

const widened = (from: number, by: number): number => Math.min(LAST, Math.max(0, from + by));

// Deliberately plain: hedges are placed about a thousand times a plot, and whole boxes keep each
// flank one rectangle for the mesher.
function paint(b: VoxelBuilder, { x0, x1, z0, z1 }: Footprint): void {
  const { foliage, teak } = PALETTE;
  const top = COURSES - 1;
  b.box(widened(x0, -1), widened(x1, 1), 0, 0, widened(z0, -1), widened(z1, 1), teak.deep);
  b.box(x0, x1, 1, top - 1, z0, z1, foliage.shade);
  b.box(x0, x1, top, top, z0, z1, foliage.base);
}

// Shoots a few voxels long out of the top, a tuft every few voxels along the middle of each
// stretch, so a length gone untrimmed reads as shaggy from above where a guest sees it.
const SHOOT_EVERY = 3;

function overgrownPaint(b: VoxelBuilder, footprint: Footprint): void {
  paint(b, footprint);
  const { foliage, grass } = PALETTE;
  const { x0, x1, z0, z1 } = footprint;
  const alongX = x1 - x0 >= z1 - z0;
  const [from, to] = alongX ? [x0, x1] : [z0, z1];
  const middle = alongX ? Math.round((z0 + z1) / 2) : Math.round((x0 + x1) / 2);
  for (let along = from + 1, turn = 0; along < to; along += SHOOT_EVERY, turn++) {
    const tall = turn % 2 === 0 ? 2 : 1;
    const [x, z] = alongX ? [along, middle] : [middle, along];
    b.box(x, x, COURSES, COURSES + tall - 1, z, z, turn % 2 === 0 ? foliage.light : grass.base);
  }
}

// Four voxels, 1 m: the narrowest that still sits centred on 16.
export const hedge: RunStyle = {
  id: 'hedge',
  label: 'Hedge',
  cost: 20,
  scenery: 0.3,
  tended: 'trim',
  span: { lo: 6, hi: 9 },
  paint,
};

const { tended: _trimmed, ...untended } = hedge;

// A hedge left untrimmed for days, which the app draws in place of the trimmed one; only the
// placed hedge is tended.
export const overgrownHedge: RunStyle = {
  ...untended,
  id: 'hedge-overgrown',
  label: 'Overgrown Hedge',
  hidden: true,
  paint: overgrownPaint,
};
