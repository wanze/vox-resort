import { PALETTE } from '../palette.ts';
import { defineModel, type VoxelBuilder } from '../voxelgen.ts';
import { ADULT_VOXELS, figure, FIGURE_SCALE } from './figure.ts';

export default defineModel({
  id: 'waiter',
  label: 'Waiter',
  category: 'people',
  tiles: { x: 1, z: 1 },
  scale: FIGURE_SCALE,
  build: (b: VoxelBuilder) => {
    figure(b, {
      skin: PALETTE.skin.light,
      hair: PALETTE.teak.deep,
      // A black waistcoat over white sleeves: no guest wears a waistcoat to the beach.
      shirt: PALETTE.metal.deep,
      sleeves: PALETTE.stone.light,
      legs: PALETTE.metal.base,
      cap: PALETTE.terracotta.deep,
      height: ADULT_VOXELS,
    });
  },
});
