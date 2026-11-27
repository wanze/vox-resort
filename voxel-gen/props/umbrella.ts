// Painted at the figure's scale and centred on the pole, which the field centres on the
// instance: the crowd field puts the pole in the raised hand, and the canopy follows.
import { PALETTE, type Ramp } from '../palette.ts';
import { FIGURE_SCALE } from '../people/figure.ts';
import { parasol } from '../parts/props.ts';
import { defineModel, type VoxelBuilder, type VoxelModelSource } from '../voxelgen.ts';

const REACH = 4;
const POLE = 6;

// World voxels above the model's foot: the middle of the second fine voxel of pole.
export const UMBRELLA_GRIP_VOXELS = 1.5 * FIGURE_SCALE;

const umbrella = (id: string, label: string, canvas: Ramp): VoxelModelSource =>
  defineModel({
    id,
    label,
    category: 'props',
    tiles: { x: 1, z: 1 },
    scale: FIGURE_SCALE,
    build: (b: VoxelBuilder) => {
      parasol(b, {
        x: REACH,
        z: REACH,
        y: 0,
        height: POLE,
        reach: REACH,
        pole: PALETTE.metal,
        canvas,
      });
    },
  });

// A person's colour indexes this.
export const UMBRELLA_SOURCES: readonly VoxelModelSource[] = [
  umbrella('umbrella-coral', 'Coral Umbrella', PALETTE.bloom),
  umbrella('umbrella-sea', 'Sea Umbrella', PALETTE.water),
  umbrella('umbrella-sand', 'Sand Umbrella', PALETTE.sand),
];

export const UMBRELLA_IDS: readonly string[] = UMBRELLA_SOURCES.map((source) => source.id);
