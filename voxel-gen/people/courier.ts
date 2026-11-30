import { PALETTE } from '../palette.ts';
import { defineModel, type VoxelBuilder } from '../voxelgen.ts';
import { ADULT_VOXELS, figure, FIGURE_SCALE } from './figure.ts';

export const COURIER_ID = 'courier';

// Not in STAFF_SOURCES: a courier is an extra, drawn only, as the beach attendant is.
export default defineModel({
  id: COURIER_ID,
  label: 'Courier',
  category: 'people',
  tiles: { x: 1, z: 1 },
  scale: FIGURE_SCALE,
  build: (b: VoxelBuilder) => {
    figure(b, {
      skin: PALETTE.skin.deep,
      hair: PALETTE.metal.deep,
      // A supplier's terracotta, nothing the resort's own staff or its guests wear.
      shirt: PALETTE.terracotta.base,
      sleeves: PALETTE.terracotta.shade,
      legs: PALETTE.metal.base,
      cap: PALETTE.terracotta.deep,
      height: ADULT_VOXELS,
    });
  },
});
