// Painted at the figure's scale with its straps on +z, the side worn against the back.
import { PALETTE, type Ramp } from '../palette.ts';
import { FIGURE_SCALE } from '../people/figure.ts';
import { defineModel, type VoxelBuilder, type VoxelModelSource } from '../voxelgen.ts';

const TOP = 4;

// World voxels from its middle to the face against the back.
export const BACKPACK_HALF_DEPTH = FIGURE_SCALE;

const backpack = (id: string, label: string, cloth: Ramp): VoxelModelSource =>
  defineModel({
    id,
    label,
    category: 'props',
    tiles: { x: 1, z: 1 },
    scale: FIGURE_SCALE,
    build: (b: VoxelBuilder) => {
      b.box(0, 2, 0, TOP, 0, 1, cloth.base);
      b.box(0, 2, TOP, TOP, 0, 1, cloth.shade);
      b.box(1, 1, 1, 2, 0, 0, cloth.deep);
      for (const x of [0, 2]) b.box(x, x, 1, TOP - 1, 1, 1, cloth.deep);
    },
  });

// A person's colour indexes this.
export const BACKPACK_SOURCES: readonly VoxelModelSource[] = [
  backpack('backpack-amber', 'Amber Backpack', PALETTE.amber),
  backpack('backpack-leaf', 'Leaf Backpack', PALETTE.foliage),
];

export const BACKPACK_IDS: readonly string[] = BACKPACK_SOURCES.map((source) => source.id);
