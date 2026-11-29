import { describe, expect, it } from 'vitest';
import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { nodeIndexFor } from '../../crowd/domain/nearestNode';
import { BEACH_SURFACE, walkNetworkFor } from '../../crowd/domain/walkNetwork';
import { shoreFor } from '../../layout/domain/shoreline';
import { catGroundOf } from './catGround';

const T = TILE_VOXELS;

describe('catGroundOf', () => {
  it('is the paving where it is paved and nothing on the lawn beside it', () => {
    const network = walkNetworkFor({
      paved: Array.from({ length: 6 }, (_, tileX) => ({ tileX, tileZ: 0, y: 3 })),
      levelOf: () => 0,
      shore: null,
      tilesX: 10,
    });
    const ground = catGroundOf(network, nodeIndexFor(network), null);
    expect(ground(2.5 * T, 0.5 * T)).toBeCloseTo(network.nodes[0]!.y);
    expect(Number.isNaN(ground(2.5 * T, 1.5 * T))).toBe(true);
    expect(Number.isNaN(ground(8.5 * T, 0.5 * T))).toBe(true);
  });

  it('is the sand on an open beach', () => {
    const shore = shoreFor({
      tilesX: 12,
      tilesZ: 12,
      shore: { seed: 1, beach: 3, inset: 2, wave: 0 },
    });
    const network = walkNetworkFor({ paved: [], levelOf: () => 0, shore, tilesX: 12 });
    const ground = catGroundOf(network, nodeIndexFor(network), shore);
    let sand = 0;
    for (let tileZ = 0; tileZ < 12; tileZ++) {
      if (ground(6.5 * T, (tileZ + 0.5) * T) === BEACH_SURFACE) sand++;
    }
    expect(sand).toBeGreaterThan(0);
    expect(sand).toBeLessThan(12);
  });
});
