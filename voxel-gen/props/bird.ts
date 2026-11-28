import { FIGURE_SCALE } from '../people/figure.ts';
import { defineModel, type VoxelBuilder, type VoxelModelSource } from '../voxelgen.ts';

// At the figure's scale, facing +z and symmetric across the body, which the field centres on
// the instance. Flying frames lie on y 0, so swapping one for another does not jump.
export const birdFrame = (
  id: string,
  label: string,
  build: (b: VoxelBuilder) => void,
): VoxelModelSource =>
  defineModel({ id, label, category: 'props', tiles: { x: 1, z: 1 }, scale: FIGURE_SCALE, build });
