// Faces +z like the figure, painted at its scale, with the handle bar across the back at the
// luggage cart's depth and height: the crowd field pushes it in the cart's place.
import { PALETTE } from '../palette.ts';
import { FIGURE_SCALE } from '../people/figure.ts';
import { defineModel, type VoxelBuilder } from '../voxelgen.ts';
import { CART_BAR_VOXELS } from './luggage-cart.ts';

const WIDE = 10;
// The cart's length, so the bar is as far behind the middle as the cart's.
const LONG = 8;
const BAR = Math.round(CART_BAR_VOXELS / FIGURE_SCALE - 0.5);
const AXLE = 1;

export const BEACH_RAKE_ID = 'beach-rake';

export default defineModel({
  id: BEACH_RAKE_ID,
  label: 'Beach Rake',
  category: 'props',
  tiles: { x: 1, z: 1 },
  scale: FIGURE_SCALE,
  build: (b: VoxelBuilder) => {
    const box = b.box.bind(b);
    const { amber, metal, teak } = PALETTE;
    const x1 = WIDE - 1;
    const z1 = LONG - 1;
    // The comb across the front, its tines down in the sand.
    box(0, x1, 1, 1, z1, z1, teak.base);
    for (let x = 0; x <= x1; x += 2) b.set(x, 0, z1, metal.base);
    // Two wheels behind it on one axle, and the arms up to the bar.
    for (const x of [0, x1]) {
      box(x, x, 0, AXLE, z1 - 3, z1 - 2, metal.deep);
      for (let z = 1; z < z1; z++) {
        const y = AXLE + Math.round(((z1 - 1 - z) / (z1 - 2)) * (BAR - AXLE - 1));
        b.set(x, y, z, amber.shade);
      }
      box(x, x, 1, 1, z1 - 1, z1, teak.shade);
    }
    box(1, x1 - 1, AXLE, AXLE, z1 - 2, z1 - 2, metal.shade);
    box(0, x1, BAR, BAR, 0, 0, amber.light);
    for (const x of [0, x1]) box(x, x, BAR - 1, BAR - 1, 0, 0, amber.shade);
  },
});
