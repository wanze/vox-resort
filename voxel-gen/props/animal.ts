import { FIGURE_SCALE } from '../people/figure.ts';
import { defineModel, type VoxelBuilder, type VoxelModelSource } from '../voxelgen.ts';

interface Coated {
  readonly name: string;
  readonly label: string;
}

export interface Frame<Coat> {
  readonly name: string;
  readonly label: string;
  readonly build: (b: VoxelBuilder, coat: Coat) => void;
}

// Coat by coat, each coat's frames in the order given: an animal's coat and frame index these.
export function coatedFrames<Coat extends Coated>(animal: {
  readonly id: string;
  readonly label: string;
  readonly coats: readonly Coat[];
  readonly frames: readonly Frame<Coat>[];
}): VoxelModelSource[] {
  return animal.coats.flatMap((coat) =>
    animal.frames.map((frame) =>
      defineModel({
        id: `${animal.id}-${coat.name}-${frame.name}`,
        label: `${coat.label} ${animal.label}, ${frame.label}`,
        category: 'props',
        tiles: { x: 1, z: 1 },
        scale: FIGURE_SCALE,
        build: (b) => frame.build(b, coat),
      }),
    ),
  );
}
