import { describe, expect, it } from 'vitest';
import { CAT_COATS, CAT_FRAMES, CAT_SOURCES } from './props/cat.ts';
import { buildModel } from './voxelgen.ts';

const extentOf = (id: string) => {
  const model = buildModel(CAT_SOURCES.find((source) => source.id === id)!);
  const xs = model.voxels.map((voxel) => voxel.x);
  const zs = model.voxels.map((voxel) => voxel.z);
  return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
};

describe('the cats', () => {
  it('has every frame of every coat', () => {
    expect(CAT_SOURCES).toHaveLength(CAT_COATS * CAT_FRAMES);
  });

  it('spans the same box across the ground in every frame, so a swap does not jump the cat', () => {
    const [first, ...rest] = CAT_SOURCES.map((source) => extentOf(source.id));
    for (const extent of rest) expect(extent).toEqual(first);
  });
});
