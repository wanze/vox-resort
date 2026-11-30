// The luggage cart's frame and bar, so the crowd field pushes it in the cart's place; the towels
// stand a level higher for every spell left in the cleaner's cart, up to the rail.
import { PALETTE } from '../palette.ts';
import { FIGURE_SCALE } from '../people/figure.ts';
import { defineModel, type VoxelBuilder, type VoxelModelSource } from '../voxelgen.ts';
import { CART_DECK, CART_LONG, CART_WIDE, cartFrame } from './luggage-cart.ts';

// Two layers of folded towels a spell, so four spells fill the trolley to its rail.
const LEVEL = 2;

export const LINEN_LEVELS = 4;

export const LINEN_TROLLEY_IDS: readonly string[] = Array.from(
  { length: LINEN_LEVELS + 1 },
  (_, level) => `linen-trolley-${level}`,
);

function frame(b: VoxelBuilder): void {
  const { metal, stone, verdigris } = PALETTE;
  cartFrame(b, { deck: stone.shade, post: metal.base, rail: metal.shade, bar: verdigris.light });
  // The laundry bag hung off the front, which fills as the clean towels go.
  b.box(
    1,
    CART_WIDE - 2,
    CART_DECK + 1,
    CART_DECK + 4,
    CART_LONG - 1,
    CART_LONG - 1,
    verdigris.base,
  );
}

// Stacks in the resort's colours, front to back: white, sea and sand.
function towels(b: VoxelBuilder, levels: number): void {
  const { sand, stucco, water } = PALETTE;
  const stacks = [
    { z0: 1, z1: 2, colour: stucco.light },
    { z0: 3, z1: 4, colour: water.light },
    { z0: 5, z1: 5, colour: sand.light },
  ];
  for (let level = 0; level < levels; level++) {
    const y0 = CART_DECK + 1 + level * LEVEL;
    for (const stack of stacks)
      b.box(1, CART_WIDE - 2, y0, y0 + LEVEL - 1, stack.z0, stack.z1, stack.colour);
  }
}

export const LINEN_TROLLEY_SOURCES: readonly VoxelModelSource[] = LINEN_TROLLEY_IDS.map(
  (id, level) =>
    defineModel({
      id,
      label: 'Linen Trolley',
      category: 'props',
      tiles: { x: 1, z: 1 },
      scale: FIGURE_SCALE,
      build: (b: VoxelBuilder) => {
        frame(b);
        towels(b, level);
      },
    }),
);
