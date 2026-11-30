import { PALETTE } from '../palette.ts';
import { defineModel, type VoxelBuilder } from '../voxelgen.ts';
import { ADULT_VOXELS, figure, FIGURE_SCALE } from './figure.ts';

// Not in STAFF_SOURCES: a beach attendant is an extra, drawn only, and a staff body's variant
// indexes that list by role.
export default defineModel({
  id: 'beach-attendant',
  label: 'Beach Attendant',
  category: 'people',
  tiles: { x: 1, z: 1 },
  scale: FIGURE_SCALE,
  build: (b: VoxelBuilder) => {
    figure(b, {
      skin: PALETTE.skin.shade,
      hair: PALETTE.teak.shade,
      // Verdigris over sand-coloured shorts, under a cap the colour of the beach they rake.
      shirt: PALETTE.verdigris.base,
      sleeves: PALETTE.verdigris.shade,
      legs: PALETTE.sand.shade,
      cap: PALETTE.sand.light,
      height: ADULT_VOXELS,
    });
  },
});
