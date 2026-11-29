import { PALETTE } from '../palette.ts';
import { defineModel, type ModelCartBay, type VoxelBuilder } from '../voxelgen.ts';

const GROUND = 0;
const RAIL = GROUND + 1;

// Each bay the size of the luggage cart a guest pushes, three to a column. The carts are drawn by
// the app, so a stand empties as they go out; each faces the open end with its bar.
const COLUMNS = [1, 6, 11] as const;
const ROWS = [10, 6, 2] as const;
const CART = { w: 3, d: 4 } as const;
const BACK = 1;
const FRONT = ROWS[0] + CART.d - 1;

const SIGN = { x: 6, x1: 9, y: 6, y1: 8, z: 0 } as const;

// Front row first, so the bays by the path empty before those by the sign.
const BAYS: readonly ModelCartBay[] = ROWS.flatMap((z) =>
  COLUMNS.map((x) => ({ x: x + CART.w / 2, z: z + CART.d / 2, facing: 2 as const })),
);

// Low guides between the columns, so an empty stand still reads as somewhere carts go.
const GUIDES = [0, 4, 5, 9, 10, 14] as const;

export default defineModel({
  id: 'cart-stand',
  label: 'Luggage Carts',
  category: 'amenities',
  tiles: { x: 1, z: 1 },
  onTerrain: true,
  cost: 150,
  carts: BAYS,
  build: (b: VoxelBuilder) => {
    const box = b.box.bind(b);
    const { amber, metal, teak } = PALETTE;
    for (const x of GUIDES) {
      box(x, x, GROUND, GROUND, BACK, FRONT, metal.deep);
      for (const z of [BACK, FRONT]) box(x, x, RAIL, RAIL, z, z, metal.base);
    }
    for (const x of [SIGN.x, SIGN.x1]) box(x, x, GROUND, SIGN.y - 1, SIGN.z, SIGN.z, teak.deep);
    box(SIGN.x, SIGN.x1, SIGN.y, SIGN.y1, SIGN.z, SIGN.z, amber.base);
    box(SIGN.x + 1, SIGN.x1 - 1, SIGN.y + 1, SIGN.y + 1, SIGN.z, SIGN.z, teak.deep);
  },
});
