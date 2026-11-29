// Faces +z like the figure, painted at its scale, and stood on its wheels at the back edge: the
// crowd field tips it forwards about them until the grip meets the hand that pulls it.
import { PALETTE, type Ramp } from '../palette.ts';
import { FIGURE_SCALE } from '../people/figure.ts';
import { defineModel, type VoxelBuilder, type VoxelModelSource } from '../voxelgen.ts';

const CASE_TOP = 5;
const GRIP = CASE_TOP + 2;

// World voxels from the wheels to the middle of the grip.
export const SUITCASE_GRIP_VOXELS = (GRIP + 0.5) * FIGURE_SCALE;

// World voxels across, so a case set down beside its owner clears their arm.
export const SUITCASE_WIDTH_VOXELS = 4 * FIGURE_SCALE;

const suitcase = (id: string, label: string, shell: Ramp): VoxelModelSource =>
  defineModel({
    id,
    label,
    category: 'props',
    tiles: { x: 1, z: 1 },
    scale: FIGURE_SCALE,
    build: (b: VoxelBuilder) => {
      const { metal, slate } = PALETTE;
      b.box(0, 3, 1, CASE_TOP, 0, 1, shell.base);
      b.box(0, 3, 3, 3, 0, 1, shell.deep);
      b.box(1, 2, CASE_TOP, CASE_TOP, 1, 1, shell.light);
      for (const x of [0, 3]) b.set(x, 0, 0, metal.deep);
      for (const x of [1, 2]) b.box(x, x, CASE_TOP + 1, GRIP - 1, 1, 1, slate.base);
      b.box(1, 2, GRIP, GRIP, 1, 1, metal.base);
    },
  });

// A person's colour indexes this.
export const SUITCASE_SOURCES: readonly VoxelModelSource[] = [
  suitcase('suitcase-slate', 'Slate Suitcase', PALETTE.slate),
  suitcase('suitcase-teak', 'Teak Suitcase', PALETTE.teak),
  suitcase('suitcase-sea', 'Sea Suitcase', PALETTE.water),
];

export const SUITCASE_IDS: readonly string[] = SUITCASE_SOURCES.map((source) => source.id);
