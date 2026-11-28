import { PALETTE } from '../palette.ts';
import type { VoxelBuilder, VoxelModelSource } from '../voxelgen.ts';
import { birdFrame } from './bird.ts';

const { amber, metal, slate, stucco } = PALETTE;

// The body's columns in the flying frames: x 6 to 8 of a fifteen-voxel span.
const MID = 7;

function flyingBody(b: VoxelBuilder): void {
  b.box(MID - 1, MID + 1, 0, 1, 1, 6, stucco.light);
  b.box(MID - 1, MID + 1, 2, 2, 2, 5, slate.base);
  b.box(MID - 1, MID + 1, 1, 2, 6, 7, stucco.light);
  b.box(MID, MID, 1, 1, 8, 9, amber.base);
  b.box(MID - 1, MID + 1, 1, 1, 0, 0, metal.base);
}

function wing(b: VoxelBuilder, columns: readonly [number, number][], y: number): void {
  for (const [inner, outer] of columns) {
    const low = Math.min(inner, outer);
    const high = Math.max(inner, outer);
    b.box(low, high, y, y, 3, 4, slate.base);
    b.box(low, high, y, y, 5, 5, slate.light);
  }
}

function stand(b: VoxelBuilder): void {
  b.box(0, 0, 0, 1, 3, 3, amber.shade);
  b.box(2, 2, 0, 1, 3, 3, amber.shade);
  b.box(0, 2, 2, 3, 1, 6, stucco.light);
  b.box(0, 2, 4, 4, 1, 5, slate.base);
  b.box(0, 2, 3, 4, 0, 0, metal.base);
  b.box(0, 2, 4, 5, 6, 7, stucco.light);
  b.set(0, 5, 7, metal.deep);
  b.set(2, 5, 7, metal.deep);
  b.box(1, 1, 4, 4, 8, 9, amber.base);
}

function glide(b: VoxelBuilder): void {
  flyingBody(b);
  wing(
    b,
    [
      [MID - 2, MID - 4],
      [MID + 2, MID + 4],
    ],
    1,
  );
  wing(
    b,
    [
      [MID - 5, MID - 5],
      [MID + 5, MID + 5],
    ],
    2,
  );
  b.box(0, 1, 2, 2, 3, 5, metal.base);
  b.box(13, 14, 2, 2, 3, 5, metal.base);
}

function flap(b: VoxelBuilder): void {
  flyingBody(b);
  for (const [x, y] of [
    [MID - 2, 2],
    [MID - 3, 4],
  ] as const) {
    b.box(x, x, y, y + 1, 3, 5, slate.base);
    b.box(2 * MID - x, 2 * MID - x, y, y + 1, 3, 5, slate.base);
  }
  b.box(MID - 4, MID - 4, 6, 7, 3, 5, metal.base);
  b.box(MID + 4, MID + 4, 6, 7, 3, 5, metal.base);
}

// In FRAME's order: a bird's frame indexes its species' three.
export const GULL_SOURCES: readonly VoxelModelSource[] = [
  birdFrame('gull-glide', 'Gull, Gliding', glide),
  birdFrame('gull-flap', 'Gull, Flapping', flap),
  birdFrame('gull-stand', 'Gull, Standing', stand),
];

export const GULL_IDS: readonly string[] = GULL_SOURCES.map((source) => source.id);
