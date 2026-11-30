// Painted at the figure's scale, each centred on its handle, which the field centres on the
// instance: the crowd field puts the grip in a staff member's hand and turns the rest about it.
import { PALETTE } from '../palette.ts';
import { FIGURE_SCALE } from '../people/figure.ts';
import { defineModel, type VoxelBuilder, type VoxelModelSource } from '../voxelgen.ts';

const BROOM_HEAD = 2;
const BROOM_TOP = 11;
const BROOM_HALF_WIDTH = 3;

// World voxels from the bristles to the upper hand, a fine voxel short of the handle's end.
export const BROOM_GRIP_VOXELS = (BROOM_TOP - 0.5) * FIGURE_SCALE;

const broom = defineModel({
  id: 'broom',
  label: 'Broom',
  category: 'props',
  tiles: { x: 1, z: 1 },
  scale: FIGURE_SCALE,
  build: (b: VoxelBuilder) => {
    const { amber, teak, thatch } = PALETTE;
    const middle = BROOM_HALF_WIDTH;
    b.box(0, 2 * middle, 0, 0, 0, 2, thatch.shade);
    b.box(0, 2 * middle, 1, BROOM_HEAD - 1, 0, 2, amber.deep);
    b.box(middle, middle, BROOM_HEAD, BROOM_TOP, 1, 1, teak.base);
  },
});

const HAMMER_TOP = 5;

// World voxels from the handle's end to the fist round it.
export const HAMMER_GRIP_VOXELS = 1.5 * FIGURE_SCALE;

const hammer = defineModel({
  id: 'hammer',
  label: 'Hammer',
  category: 'props',
  tiles: { x: 1, z: 1 },
  scale: FIGURE_SCALE,
  build: (b: VoxelBuilder) => {
    const { metal, teak } = PALETTE;
    b.box(0, 0, 0, HAMMER_TOP - 1, 1, 1, teak.base);
    b.box(0, 0, HAMMER_TOP, HAMMER_TOP, 0, 2, metal.base);
  },
});

const BOX_TOP = 2;
const BOX_LONG = 5;
const BOX_GRIP = BOX_TOP + 2;

// World voxels from its foot to the middle of the handle; and across, so it clears a leg.
export const TOOLBOX_GRIP_VOXELS = (BOX_GRIP + 0.5) * FIGURE_SCALE;
export const TOOLBOX_WIDTH_VOXELS = 2 * FIGURE_SCALE;

const toolbox = defineModel({
  id: 'toolbox',
  label: 'Toolbox',
  category: 'props',
  tiles: { x: 1, z: 1 },
  scale: FIGURE_SCALE,
  build: (b: VoxelBuilder) => {
    const { bloom, metal } = PALETTE;
    const last = BOX_LONG - 1;
    b.box(0, 1, 0, BOX_TOP - 1, 0, last, bloom.base);
    b.box(0, 1, BOX_TOP, BOX_TOP, 0, last, bloom.light);
    b.box(0, 1, 1, 1, 0, last, bloom.deep);
    for (const z of [1, last - 1]) b.box(0, 1, BOX_TOP + 1, BOX_GRIP - 1, z, z, metal.base);
    b.box(0, 1, BOX_GRIP, BOX_GRIP, 1, last - 1, metal.base);
  },
});

// World voxels from their foot to their middle, which sits at the hands or on the chest.
export const BINOCULARS_GRIP_VOXELS = FIGURE_SCALE;
export const BINOCULARS_HALF_DEPTH = FIGURE_SCALE;

const binoculars = defineModel({
  id: 'binoculars',
  label: 'Binoculars',
  category: 'props',
  tiles: { x: 1, z: 1 },
  scale: FIGURE_SCALE,
  build: (b: VoxelBuilder) => {
    const { glass, metal } = PALETTE;
    b.box(0, 2, 0, 1, 0, 0, metal.deep);
    b.box(0, 2, 0, 1, 1, 1, metal.base);
    for (const x of [0, 2]) b.set(x, 1, 1, glass.light);
  },
});

// Fine voxels across, and the glasses stood on it: three, as a waiter's round is a few drinks.
const TRAY_SIZE = 5;
const GLASS_TOP = 2;
const GLASSES = [
  [1, 1],
  [3, 2],
  [1, 3],
] as const;

// Carried flat on the hands, so its underside is the grip.
export const TRAY_GRIP_VOXELS = 0;

const trayOf = (id: string, label: string, loaded: boolean) =>
  defineModel({
    id,
    label,
    category: 'props',
    tiles: { x: 1, z: 1 },
    scale: FIGURE_SCALE,
    build: (b: VoxelBuilder) => {
      const { amber, bloom, glass, metal } = PALETTE;
      const last = TRAY_SIZE - 1;
      b.box(0, last, 0, 0, 0, last, metal.light);
      if (!loaded) return;
      for (const [index, [x, z]] of GLASSES.entries()) {
        b.box(x, x, 1, GLASS_TOP - 1, z, z, index === 1 ? bloom.base : amber.light);
        b.set(x, GLASS_TOP, z, glass.light);
      }
    },
  });

const tray = trayOf('tray', 'Tray', false);
const trayLoaded = trayOf('tray-loaded', 'Tray of Drinks', true);

export const TOOL_SOURCES: readonly VoxelModelSource[] = [
  broom,
  hammer,
  toolbox,
  binoculars,
  tray,
  trayLoaded,
];

export const TOOL_IDS = {
  broom: broom.id,
  hammer: hammer.id,
  toolbox: toolbox.id,
  binoculars: binoculars.id,
  tray: tray.id,
  trayLoaded: trayLoaded.id,
} as const;
