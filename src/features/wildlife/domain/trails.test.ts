import { describe, expect, it } from 'vitest';
import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { nodeIndexFor } from '../../crowd/domain/nearestNode';
import { walkNetworkFor } from '../../crowd/domain/walkNetwork';
import { awayFromGate, nodeOf, towardGate, trailNear, trailsTo, type Trails } from './trails';

const T = TILE_VOXELS;

// A path along z 0 from x 0 to 7, then up x 7 to z 4: an L with its gate at the start.
const L_PATH = [
  ...Array.from({ length: 8 }, (_, tileX) => ({ tileX, tileZ: 0, y: 2 })),
  ...Array.from({ length: 4 }, (_, at) => ({ tileX: 7, tileZ: at + 1, y: 2 })),
];

function lTrails(): Trails {
  const network = walkNetworkFor({ paved: L_PATH, levelOf: () => 0, shore: null, tilesX: 10 });
  return trailsTo(network, nodeIndexFor(network), [{ x: 0.5 * T, z: 0.5 * T }])!;
}

const tileOf = (trails: Trails, node: number) => {
  const { tileX, tileZ } = nodeOf(trails, node);
  return { tileX, tileZ };
};

describe('trailsTo', () => {
  it('is null with no gate', () => {
    const network = walkNetworkFor({ paved: L_PATH, levelOf: () => 0, shore: null, tilesX: 10 });
    expect(trailsTo(network, nodeIndexFor(network), [])).toBeNull();
  });

  it('leads from the far end of a path, step by step, to the gate', () => {
    const trails = lTrails();
    let node = trailNear(trails, 7.5 * T, 4.5 * T);
    expect(tileOf(trails, node)).toEqual({ tileX: 7, tileZ: 4 });
    let steps = 0;
    for (let next = towardGate(trails, node, 0); next >= 0; next = towardGate(trails, node, 0)) {
      node = next;
      steps++;
    }
    expect(tileOf(trails, node)).toEqual({ tileX: 0, tileZ: 0 });
    expect(trails.gates).toContain(node);
    expect(steps).toBeGreaterThanOrEqual(11);
  });

  it('leads in from the gate to the end of the path, and no further', () => {
    const trails = lTrails();
    let node = trails.gates[0]!;
    for (
      let next = awayFromGate(trails, node, 0.5);
      next >= 0;
      next = awayFromGate(trails, node, 0.5)
    )
      node = next;
    expect(tileOf(trails, node)).toEqual({ tileX: 7, tileZ: 4 });
  });
});
