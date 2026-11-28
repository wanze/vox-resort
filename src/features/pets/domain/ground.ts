import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { nearestNodeTo, type NodeIndex } from '../../crowd/domain/nearestNode';
import type { WalkNetwork } from '../../crowd/domain/walkNetwork';

// Past this from every path, the paving says nothing about the ground: the dog is on the sand.
const PATH_REACH = TILE_VOXELS * 0.75;

// The height of the line people walk, under (x, z): along the nearest node's edges, so up a
// flight or a ramp it climbs as they do. NaN off the paths.
export function pathHeightAt(network: WalkNetwork, index: NodeIndex, x: number, z: number) {
  const nearest = nearestNodeTo(network, index, x, z, TILE_VOXELS);
  const from = network.nodes[nearest];
  if (!from) return Number.NaN;
  let best = Math.hypot(from.x - x, from.z - z);
  let height = from.y;
  for (const exit of from.exits) {
    const to = network.nodes[network.edges[exit]!.to]!;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const span = dx * dx + dz * dz;
    if (span === 0) continue;
    const along = Math.min(1, Math.max(0, ((x - from.x) * dx + (z - from.z) * dz) / span));
    const off = Math.hypot(from.x + dx * along - x, from.z + dz * along - z);
    if (off >= best) continue;
    best = off;
    height = from.y + (to.y - from.y) * along;
  }
  return best <= PATH_REACH ? height : Number.NaN;
}
