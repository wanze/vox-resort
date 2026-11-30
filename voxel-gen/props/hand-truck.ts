// Faces +z like the figure, painted at its scale, the handles at the luggage cart's bar so the
// crowd field pushes it in the cart's place: the frame leans back from its nose to the hands.
import { PALETTE } from '../palette.ts';
import { FIGURE_SCALE } from '../people/figure.ts';
import { defineModel, type VoxelBuilder } from '../voxelgen.ts';

const WIDE = 6;
const LONG = 8;
const RAIL = 9;
const NOSE = LONG - 1;

export const HAND_TRUCK_LOADED_ID = 'hand-truck-loaded';
export const HAND_TRUCK_EMPTY_ID = 'hand-truck-empty';

function frame(b: VoxelBuilder): void {
  const box = b.box.bind(b);
  const { metal, bloom } = PALETTE;
  const x1 = WIDE - 1;
  box(0, x1, 0, 0, NOSE - 1, NOSE, metal.shade);
  for (const x of [0, x1]) {
    box(x, x, 0, 1, NOSE - 3, NOSE - 2, metal.deep);
    // One rail up from the nose to the handle, a layer higher for each step back.
    for (let z = 0; z < NOSE; z++) {
      const y = Math.round(((NOSE - z) / NOSE) * RAIL);
      b.set(x, Math.max(1, y), z, bloom.base);
    }
  }
  box(0, x1, RAIL, RAIL, 0, 0, bloom.shade);
}

const loaded = defineModel({
  id: HAND_TRUCK_LOADED_ID,
  label: 'Hand Truck',
  category: 'props',
  tiles: { x: 1, z: 1 },
  scale: FIGURE_SCALE,
  build: (b: VoxelBuilder) => {
    const box = b.box.bind(b);
    const { amber, foliage, stucco, teak } = PALETTE;
    frame(b);
    // Crates on the nose, stepped back against the frame: loaves, greens, then a milk crate.
    box(1, 4, 1, 3, NOSE - 3, NOSE, teak.base);
    box(2, 3, 3, 3, NOSE - 2, NOSE - 1, amber.light);
    box(1, 4, 4, 6, NOSE - 4, NOSE - 1, teak.shade);
    box(2, 3, 6, 6, NOSE - 3, NOSE - 2, foliage.light);
    box(1, 4, 7, 8, NOSE - 5, NOSE - 2, stucco.light);
  },
});

const empty = defineModel({
  id: HAND_TRUCK_EMPTY_ID,
  label: 'Hand Truck',
  category: 'props',
  tiles: { x: 1, z: 1 },
  scale: FIGURE_SCALE,
  build: frame,
});

export const HAND_TRUCK_SOURCES = [loaded, empty] as const;
