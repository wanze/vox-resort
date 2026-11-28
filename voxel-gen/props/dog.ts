// At the figure's scale, facing +z. Every frame spans the same box, tail at z 0 and nose at z 9,
// so the field, which centres a model on its box, does not jump the dog between frames.
import { PALETTE } from '../palette.ts';
import { FIGURE_SCALE } from '../people/figure.ts';
import { defineModel, type Color, type VoxelBuilder, type VoxelModelSource } from '../voxelgen.ts';

interface Coat {
  readonly name: string;
  readonly label: string;
  readonly body: Color;
  readonly ear: Color;
  readonly muzzle: Color;
}

const { amber, bloom, metal, stucco, teak } = PALETTE;

const COATS: readonly Coat[] = [
  { name: 'golden', label: 'Golden', body: amber.light, ear: amber.base, muzzle: stucco.light },
  { name: 'brown', label: 'Brown', body: teak.base, ear: teak.deep, muzzle: teak.light },
  {
    name: 'collie',
    label: 'Black and White',
    body: metal.base,
    ear: metal.deep,
    muzzle: stucco.light,
  },
];

export const DOG_COATS = COATS.length;

// In this order, which the dog field indexes by.
export const DOG_FRAME = { stand: 0, step: 1, sit: 2, lie: 3, sniff: 4 } as const;
export const DOG_FRAMES = 5;

const NOSE = metal.deep;
const COLLAR = bloom.base;

// The head's three columns end at z 8, with the snout and nose ahead of it at z 9.
function head(b: VoxelBuilder, coat: Coat, y: number, z = 6): void {
  b.box(0, 2, y, y + 1, z, 8, coat.body);
  b.box(0, 2, y, y, z, z, COLLAR);
  b.set(1, y, 9, coat.muzzle);
  b.set(1, y + 1, 9, NOSE);
  b.set(0, y + 1, 8, NOSE);
  b.set(2, y + 1, 8, NOSE);
  b.set(0, y + 2, 7, coat.ear);
  b.set(2, y + 2, 7, coat.ear);
}

function legs(b: VoxelBuilder, coat: Coat, feet: readonly [number, number, number, number]): void {
  const [leftBack, leftFront, rightBack, rightFront] = feet;
  for (const x of [0, 2]) {
    b.set(x, 1, 1, coat.body);
    b.set(x, 1, 6, coat.body);
  }
  b.set(0, 0, leftBack, coat.body);
  b.set(0, 0, leftFront, coat.body);
  b.set(2, 0, rightBack, coat.body);
  b.set(2, 0, rightFront, coat.body);
}

function standingBody(b: VoxelBuilder, coat: Coat): void {
  b.box(0, 2, 2, 3, 1, 6, coat.body);
  b.box(1, 1, 2, 2, 5, 6, coat.muzzle);
  b.box(1, 1, 3, 4, 0, 0, coat.ear);
}

const FRAMES: readonly ((b: VoxelBuilder, coat: Coat) => void)[] = [
  (b, coat) => {
    legs(b, coat, [1, 6, 1, 6]);
    standingBody(b, coat);
    head(b, coat, 4);
  },
  (b, coat) => {
    legs(b, coat, [0, 7, 2, 5]);
    standingBody(b, coat);
    head(b, coat, 4);
  },
  (b, coat) => {
    b.box(0, 2, 0, 1, 1, 3, coat.body);
    b.box(0, 2, 2, 3, 2, 4, coat.body);
    b.box(0, 2, 3, 4, 5, 6, coat.body);
    b.box(1, 1, 3, 4, 6, 6, coat.muzzle);
    b.box(0, 0, 0, 2, 6, 6, coat.body);
    b.box(2, 2, 0, 2, 6, 6, coat.body);
    b.set(1, 0, 0, coat.ear);
    head(b, coat, 5);
  },
  (b, coat) => {
    b.box(0, 2, 0, 1, 1, 6, coat.body);
    b.box(0, 0, 0, 0, 7, 8, coat.body);
    b.box(2, 2, 0, 0, 7, 8, coat.body);
    b.set(1, 0, 0, coat.ear);
    head(b, coat, 2);
  },
  (b, coat) => {
    legs(b, coat, [1, 6, 1, 6]);
    standingBody(b, coat);
    b.box(0, 2, 3, 3, 6, 6, COLLAR);
    head(b, coat, 1, 7);
  },
];

// World voxels up from the foot, and ahead of the model's middle, to the collar in each frame.
export const DOG_COLLARS: readonly (readonly [number, number])[] = [
  [4.5 * FIGURE_SCALE, 1.5 * FIGURE_SCALE],
  [4.5 * FIGURE_SCALE, 1.5 * FIGURE_SCALE],
  [5.5 * FIGURE_SCALE, 1.5 * FIGURE_SCALE],
  [2.5 * FIGURE_SCALE, 1.5 * FIGURE_SCALE],
  [3.5 * FIGURE_SCALE, 1.5 * FIGURE_SCALE],
];

const FRAME_LABELS = ['Standing', 'Stepping', 'Sitting', 'Lying', 'Sniffing'];
const FRAME_NAMES = Object.keys(DOG_FRAME);

// Coat by coat, each coat's frames in DOG_FRAME's order: a dog's coat and frame index this.
export const DOG_SOURCES: readonly VoxelModelSource[] = COATS.flatMap((coat) =>
  FRAMES.map((build, frame) =>
    defineModel({
      id: `dog-${coat.name}-${FRAME_NAMES[frame]}`,
      label: `${coat.label} Dog, ${FRAME_LABELS[frame]}`,
      category: 'props',
      tiles: { x: 1, z: 1 },
      scale: FIGURE_SCALE,
      build: (b) => build(b, coat),
    }),
  ),
);

export const DOG_IDS: readonly string[] = DOG_SOURCES.map((source) => source.id);

// One fine voxel, stretched and turned by the field into each stretch of the lead.
export const LEAD_SOURCE: VoxelModelSource = defineModel({
  id: 'dog-lead',
  label: 'Dog Lead',
  category: 'props',
  tiles: { x: 1, z: 1 },
  scale: FIGURE_SCALE,
  build: (b) => b.set(0, 0, 0, bloom.deep),
});

export const LEAD_VOXELS = FIGURE_SCALE;
