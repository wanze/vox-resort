import { PALETTE, type Ramp } from '../palette.ts';
import { defineModel, type VoxelBuilder, type VoxelModelSource } from '../voxelgen.ts';
import { ADULT_VOXELS, figure, FIGURE_SCALE, hipHeight, shoulderHeight } from './figure.ts';

// Fine voxels, as figure() paints: the bib covers the middle of the chest's front, from the waist
// to below the collar, and leaves the arms and legs, which the shader moves, to the shirt.
const FINE = 1 / FIGURE_SCALE;
const BIB = { x0: 2, x1: 3, front: 3 } as const;

// Not in STAFF_SOURCES: the crew come with the venue and are extras, drawn only.
const crew = (id: string, label: string, shirt: Ramp, skin: Ramp['base']) =>
  defineModel({
    id,
    label,
    category: 'people',
    tiles: { x: 1, z: 1 },
    scale: FIGURE_SCALE,
    build: (b: VoxelBuilder) => {
      figure(b, {
        skin,
        hair: PALETTE.metal.deep,
        shirt: shirt.base,
        sleeves: shirt.shade,
        legs: PALETTE.metal.base,
        height: ADULT_VOXELS,
      });
      const waist = hipHeight(ADULT_VOXELS) * FINE;
      const collar = shoulderHeight(ADULT_VOXELS) * FINE - 2;
      b.box(BIB.x0, BIB.x1, waist, collar, BIB.front, BIB.front, PALETTE.stucco.light);
    },
  });

export const CREW_SOURCES: readonly VoxelModelSource[] = [
  crew('crew-a', 'Bar Crew', PALETTE.verdigris, PALETTE.skin.base),
  crew('crew-b', 'Kitchen Crew', PALETTE.slate, PALETTE.skin.shade),
];

export const CREW_IDS: readonly string[] = CREW_SOURCES.map((source) => source.id);
