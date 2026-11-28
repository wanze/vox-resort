import { describe, expect, it } from 'vitest';
import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { nodeIndexFor } from '../../crowd/domain/nearestNode';
import type { WalkNetwork } from '../../crowd/domain/walkNetwork';
import { pathHeightAt } from './ground';

// Three nodes a tile apart along x, the last up a flight: 2, 2, then 10.
const node = (tileX: number, y: number, exits: number[]) => ({
  x: (tileX + 0.5) * TILE_VOXELS,
  z: TILE_VOXELS / 2,
  y,
  tileX,
  tileZ: 0,
  exits,
  gate: false,
  seats: [],
});

const network = {
  nodes: [node(0, 2, [0]), node(1, 2, [1, 2]), node(2, 10, [3])],
  edges: [
    { from: 0, to: 1, length: TILE_VOXELS, stepped: false },
    { from: 1, to: 0, length: TILE_VOXELS, stepped: false },
    { from: 1, to: 2, length: TILE_VOXELS, stepped: true },
    { from: 2, to: 1, length: TILE_VOXELS, stepped: true },
  ],
} as unknown as WalkNetwork;

const index = nodeIndexFor(network);
const middle = TILE_VOXELS / 2;

describe('the height of the paths', () => {
  it('climbs a flight as people walk it, and is level on the flat', () => {
    expect(pathHeightAt(network, index, 1.5 * TILE_VOXELS + 4, middle)).toBeCloseTo(4);
    expect(pathHeightAt(network, index, 2.5 * TILE_VOXELS - 4, middle)).toBeCloseTo(8);
    expect(pathHeightAt(network, index, TILE_VOXELS, middle + 3)).toBeCloseTo(2);
  });

  it('knows nothing away from every path', () => {
    expect(pathHeightAt(network, index, TILE_VOXELS, middle + TILE_VOXELS)).toBeNaN();
  });
});
