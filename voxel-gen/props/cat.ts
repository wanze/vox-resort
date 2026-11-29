// At the figure's scale, facing +z. Every frame spans the same box, tail at z 0, nose at z 8 and
// flanks at x 0 and 2, so the field, which centres a model on its box, never jumps the cat.
import { PALETTE } from '../palette.ts';
import type { Color, VoxelBuilder, VoxelModelSource } from '../voxelgen.ts';
import { coatedFrames } from './animal.ts';

interface Coat {
  readonly name: string;
  readonly label: string;
  readonly body: Color;
  // Stripes or patches, the tail and the shut eyes of a sleeper.
  readonly mark: Color;
  readonly belly: Color;
  readonly eye: Color;
}

const { amber, bloom, foliage, metal, slate, stucco, verdigris } = PALETTE;

const COATS: readonly Coat[] = [
  {
    name: 'ginger',
    label: 'Ginger',
    body: amber.base,
    mark: amber.deep,
    belly: stucco.light,
    eye: foliage.light,
  },
  {
    name: 'black',
    label: 'Black',
    body: metal.deep,
    mark: metal.deep,
    belly: metal.shade,
    eye: amber.light,
  },
  {
    name: 'tabby',
    label: 'Grey Tabby',
    body: slate.base,
    mark: slate.deep,
    belly: stucco.base,
    eye: amber.base,
  },
  {
    name: 'calico',
    label: 'Calico',
    body: stucco.light,
    mark: amber.base,
    belly: stucco.light,
    eye: verdigris.light,
  },
];

export const CAT_COATS = COATS.length;

// In this order, which the colony indexes by.
export const CAT_FRAME = {
  walkA: 0,
  walkB: 1,
  sit: 2,
  groom: 3,
  loaf: 4,
  crouch: 5,
  pounce: 6,
} as const;
export const CAT_FRAMES = 7;

const NOSE = bloom.light;

// A face on the front of a head whose top row is at y + 1: eyes at the corners, the nose below.
function face(b: VoxelBuilder, coat: Coat, y: number, eye: Color = coat.eye): void {
  b.set(0, y + 1, 8, eye);
  b.set(2, y + 1, 8, eye);
  b.set(1, y, 8, NOSE);
  b.set(1, y + 1, 8, coat.belly);
}

function head(b: VoxelBuilder, coat: Coat, y: number): void {
  b.box(0, 2, y, y + 1, 6, 8, coat.body);
  b.set(0, y + 2, 7, coat.body);
  b.set(2, y + 2, 7, coat.body);
  face(b, coat, y);
}

function body(b: VoxelBuilder, coat: Coat): void {
  b.box(0, 2, 1, 2, 2, 5, coat.body);
  b.box(1, 1, 1, 1, 2, 5, coat.belly);
  b.box(0, 2, 2, 2, 3, 3, coat.mark);
}

function walking(b: VoxelBuilder, coat: Coat, left: number, right: number): void {
  for (const z of [left, left + 3]) b.set(0, 0, z, coat.body);
  for (const z of [right, right + 3]) b.set(2, 0, z, coat.body);
  body(b, coat);
  b.box(0, 2, 2, 2, 5, 5, coat.mark);
  head(b, coat, 2);
  b.set(1, 3, 1, coat.mark);
  b.set(1, 4, 0, coat.mark);
}

function sitting(b: VoxelBuilder, coat: Coat): void {
  b.box(0, 2, 0, 1, 1, 3, coat.body);
  b.box(0, 2, 2, 3, 3, 5, coat.body);
  b.box(1, 1, 2, 3, 5, 5, coat.belly);
  b.box(0, 0, 0, 1, 5, 5, coat.body);
  b.box(2, 2, 0, 1, 5, 5, coat.body);
  b.box(0, 2, 0, 0, 0, 0, coat.mark);
}

const FRAMES: readonly ((b: VoxelBuilder, coat: Coat) => void)[] = [
  (b, coat) => walking(b, coat, 2, 3),
  (b, coat) => walking(b, coat, 3, 2),
  (b, coat) => {
    sitting(b, coat);
    head(b, coat, 4);
  },
  (b, coat) => {
    sitting(b, coat);
    b.box(0, 2, 4, 5, 5, 7, coat.body);
    b.set(0, 6, 6, coat.body);
    b.set(2, 6, 6, coat.body);
    b.set(0, 5, 7, coat.mark);
    b.box(2, 2, 2, 4, 8, 8, coat.belly);
  },
  (b, coat) => {
    b.box(0, 2, 0, 1, 1, 6, coat.body);
    b.box(0, 2, 1, 1, 2, 2, coat.mark);
    b.box(0, 2, 1, 1, 4, 4, coat.mark);
    b.box(0, 2, 0, 0, 0, 0, coat.mark);
    b.box(0, 2, 0, 1, 7, 8, coat.body);
    b.set(0, 2, 7, coat.body);
    b.set(2, 2, 7, coat.body);
    face(b, coat, 0, coat.mark);
  },
  (b, coat) => {
    b.box(0, 2, 0, 1, 1, 5, coat.body);
    b.box(0, 2, 1, 1, 3, 3, coat.mark);
    b.box(0, 2, 1, 2, 6, 8, coat.body);
    b.set(0, 3, 6, coat.body);
    b.set(2, 3, 6, coat.body);
    face(b, coat, 1);
    b.set(1, 1, 0, coat.mark);
  },
  (b, coat) => {
    b.box(0, 0, 0, 0, 1, 2, coat.body);
    b.box(2, 2, 0, 0, 1, 2, coat.body);
    body(b, coat);
    b.box(0, 2, 2, 3, 6, 7, coat.body);
    b.set(0, 4, 6, coat.body);
    b.set(2, 4, 6, coat.body);
    b.set(0, 1, 8, coat.body);
    b.set(2, 1, 8, coat.body);
    b.set(1, 2, 8, NOSE);
    b.set(1, 3, 8, coat.eye);
    b.set(1, 3, 1, coat.mark);
    b.set(1, 3, 0, coat.mark);
  },
];

const FRAME_LABELS = [
  'Walking',
  'Walking On',
  'Sitting',
  'Grooming',
  'Curled Up',
  'Crouching',
  'Pouncing',
];
const FRAME_NAMES = ['walk-a', 'walk-b', 'sit', 'groom', 'loaf', 'crouch', 'pounce'];

// Coat by coat, each coat's frames in CAT_FRAME's order: a cat's coat and frame index this.
export const CAT_SOURCES: readonly VoxelModelSource[] = coatedFrames({
  id: 'cat',
  label: 'Cat',
  coats: COATS,
  frames: FRAMES.map((build, frame) => ({
    name: FRAME_NAMES[frame]!,
    label: FRAME_LABELS[frame]!,
    build,
  })),
});

export const CAT_IDS: readonly string[] = CAT_SOURCES.map((source) => source.id);
