import { describe, expect, it } from 'vitest';
import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { whistleSound } from './staffSound';

const LISTENER = { x: 100, y: 0, z: 100 };
const CLOSE_TILE_PX = 40;

describe('whistleSound', () => {
  it('is silent zoomed out, however near', () => {
    expect(whistleSound({ x: 100, z: 100 }, LISTENER, 2)).toBeNull();
  });

  it('is silent beyond venue hearing, zoomed in', () => {
    expect(whistleSound({ x: 100 + 40 * TILE_VOXELS, z: 100 }, LISTENER, CLOSE_TILE_PX)).toBeNull();
  });

  it('is quieter and later further away', () => {
    const near = whistleSound({ x: 100 + TILE_VOXELS, z: 100 }, LISTENER, CLOSE_TILE_PX)!;
    const far = whistleSound({ x: 100 + 5 * TILE_VOXELS, z: 100 }, LISTENER, CLOSE_TILE_PX)!;
    expect(near.gain).toBeGreaterThan(far.gain);
    expect(far.gain).toBeGreaterThan(0);
    expect(far.delay).toBeGreaterThan(near.delay);
    expect(whistleSound({ x: 100, z: 100 }, LISTENER, CLOSE_TILE_PX)!.delay).toBe(0);
  });
});
