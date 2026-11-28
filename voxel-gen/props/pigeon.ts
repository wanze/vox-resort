import { PALETTE } from '../palette.ts';
import type { VoxelBuilder, VoxelModelSource } from '../voxelgen.ts';
import { birdFrame } from './bird.ts';

const { bloom, slate, stucco, verdigris } = PALETTE;

// The body's two columns in the flying frames, of a ten-voxel span.
const LEFT = 4;
const RIGHT = 5;

function flyingBody(b: VoxelBuilder): void {
  b.box(LEFT, RIGHT, 0, 1, 0, 3, slate.base);
  b.box(LEFT, RIGHT, 1, 1, 0, 0, slate.deep);
  b.box(LEFT, RIGHT, 1, 1, 3, 3, verdigris.base);
  b.box(LEFT, RIGHT, 1, 2, 4, 4, slate.shade);
  b.box(LEFT, RIGHT, 1, 1, 5, 5, stucco.shade);
}

function stand(b: VoxelBuilder): void {
  b.set(0, 0, 2, bloom.shade);
  b.set(1, 0, 2, bloom.shade);
  b.box(0, 1, 1, 2, 0, 3, slate.base);
  b.box(0, 1, 2, 2, 0, 0, slate.deep);
  b.box(0, 1, 2, 2, 1, 1, slate.deep);
  b.box(0, 1, 3, 3, 3, 3, verdigris.base);
  b.box(0, 1, 3, 4, 4, 4, slate.shade);
  b.box(0, 1, 3, 3, 5, 5, stucco.shade);
}

function glide(b: VoxelBuilder): void {
  flyingBody(b);
  b.box(1, LEFT - 1, 1, 1, 1, 2, slate.base);
  b.box(RIGHT + 1, 8, 1, 1, 1, 2, slate.base);
  b.box(0, 0, 1, 1, 1, 2, slate.deep);
  b.box(9, 9, 1, 1, 1, 2, slate.deep);
}

function flap(b: VoxelBuilder): void {
  flyingBody(b);
  b.box(LEFT - 1, LEFT - 1, 2, 3, 1, 2, slate.base);
  b.box(RIGHT + 1, RIGHT + 1, 2, 3, 1, 2, slate.base);
  b.box(LEFT - 2, LEFT - 2, 4, 5, 1, 2, slate.deep);
  b.box(RIGHT + 2, RIGHT + 2, 4, 5, 1, 2, slate.deep);
}

// In FRAME's order: a bird's frame indexes its species' three.
export const PIGEON_SOURCES: readonly VoxelModelSource[] = [
  birdFrame('pigeon-glide', 'Pigeon, Gliding', glide),
  birdFrame('pigeon-flap', 'Pigeon, Flapping', flap),
  birdFrame('pigeon-stand', 'Pigeon, Standing', stand),
];

export const PIGEON_IDS: readonly string[] = PIGEON_SOURCES.map((source) => source.id);
