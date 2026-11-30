// Faces +z like the figure, painted at its scale, with the bar it is pushed by across the back:
// the crowd field stands it in front of the pusher, the bar at their hands.
import { PALETTE } from '../palette.ts';
import { FIGURE_SCALE } from '../people/figure.ts';
import { defineModel, type Color, type VoxelBuilder } from '../voxelgen.ts';

export const CART_WIDE = 6;
export const CART_LONG = 8;
export const CART_DECK = 1;
const CART_RAIL = 9;

// World voxels from the ground to the middle of the bar.
export const CART_BAR_VOXELS = (CART_RAIL + 0.5) * FIGURE_SCALE;

// World voxels from the cart's middle, where the field puts it, back to the middle of the bar.
export const CART_BAR_BEHIND = (CART_LONG / 2 - 0.5) * FIGURE_SCALE;

export interface CartPaint {
  readonly deck: Color;
  readonly post: Color;
  readonly rail: Color;
  readonly bar: Color;
}

const LUGGAGE_PAINT: CartPaint = {
  deck: PALETTE.teak.base,
  post: PALETTE.amber.base,
  rail: PALETTE.amber.light,
  bar: PALETTE.amber.light,
};

// Anything else pushed by this bar shares its frame, so the bar meets the hands the same.
export function cartFrame(b: VoxelBuilder, paint: CartPaint): void {
  const box = b.box.bind(b);
  const x1 = CART_WIDE - 1;
  const z1 = CART_LONG - 1;
  for (const x of [0, x1]) for (const z of [0, z1]) b.set(x, 0, z, PALETTE.metal.deep);
  box(0, x1, CART_DECK, CART_DECK, 0, z1, paint.deck);
  for (const x of [0, x1]) {
    for (const z of [0, z1]) box(x, x, CART_DECK + 1, CART_RAIL - 1, z, z, paint.post);
    box(x, x, CART_RAIL, CART_RAIL, 0, z1, paint.rail);
  }
  box(0, x1, CART_RAIL, CART_RAIL, 0, 0, paint.bar);
}

const frame = (b: VoxelBuilder): void => cartFrame(b, LUGGAGE_PAINT);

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
    box(1, 4, CART_DECK + 1, CART_DECK + 4, 1, 3, slate.base);
    box(1, 4, CART_DECK + 1, CART_DECK + 2, 4, 6, bloom.shade);
    box(2, 3, CART_DECK + 5, CART_DECK + 6, 1, 2, water.base);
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
