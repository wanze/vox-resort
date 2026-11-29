// Faces +z like the figure, painted at its scale, with the bar it is pushed by across the back:
// the crowd field stands it in front of the pusher, the bar at their hands.
import { PALETTE } from '../palette.ts';
import { FIGURE_SCALE } from '../people/figure.ts';
import { defineModel, type VoxelBuilder } from '../voxelgen.ts';

const WIDE = 6;
const LONG = 8;
const DECK = 1;
const RAIL = 9;

// World voxels from the ground to the middle of the bar.
export const CART_BAR_VOXELS = (RAIL + 0.5) * FIGURE_SCALE;

// World voxels from the cart's middle, where the field puts it, back to the middle of the bar.
export const CART_BAR_BEHIND = (LONG / 2 - 0.5) * FIGURE_SCALE;

function frame(b: VoxelBuilder): void {
  const box = b.box.bind(b);
  const { amber, metal, teak } = PALETTE;
  const x1 = WIDE - 1;
  const z1 = LONG - 1;
  for (const x of [0, x1]) for (const z of [0, z1]) b.set(x, 0, z, metal.deep);
  box(0, x1, DECK, DECK, 0, z1, teak.base);
  for (const x of [0, x1]) {
    for (const z of [0, z1]) box(x, x, DECK + 1, RAIL - 1, z, z, amber.base);
    box(x, x, RAIL, RAIL, 0, z1, amber.light);
  }
  box(0, x1, RAIL, RAIL, 0, 0, amber.light);
}

const loaded = defineModel({
  id: 'luggage-cart',
  label: 'Luggage Cart',
  category: 'props',
  tiles: { x: 1, z: 1 },
  scale: FIGURE_SCALE,
  build: (b: VoxelBuilder) => {
    const box = b.box.bind(b);
    const { bloom, slate, water } = PALETTE;
    frame(b);
    box(1, 4, DECK + 1, DECK + 4, 1, 3, slate.base);
    box(1, 4, DECK + 1, DECK + 2, 4, 6, bloom.shade);
    box(2, 3, DECK + 5, DECK + 6, 1, 2, water.base);
  },
});

// Left at a door once the bags are in, and waiting in a stand's bay.
const empty = defineModel({
  id: 'luggage-cart-empty',
  label: 'Luggage Cart',
  category: 'props',
  tiles: { x: 1, z: 1 },
  scale: FIGURE_SCALE,
  build: frame,
});

export const LUGGAGE_CART_SOURCES = [loaded, empty] as const;
