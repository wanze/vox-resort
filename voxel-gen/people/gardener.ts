import { PALETTE } from '../palette.ts';
import { defineModel, type VoxelBuilder } from '../voxelgen.ts';
import { ADULT_VOXELS, figure, FIGURE_SCALE } from './figure.ts';

export default defineModel({
  id: 'gardener',
  label: 'Gardener',
  category: 'people',
  tiles: { x: 1, z: 1 },
  scale: FIGURE_SCALE,
  build: (b: VoxelBuilder) => {
    figure(b, {
      skin: PALETTE.skin.base,
      hair: PALETTE.teak.base,
      // Olive dungarees and a straw hat; grass is in no guest's wardrobe, so they read as staff.
      shirt: PALETTE.grass.shade,
      sleeves: PALETTE.stone.light,
      legs: PALETTE.grass.deep,
      cap: PALETTE.thatch.base,
      height: ADULT_VOXELS,
    });
  },
});
