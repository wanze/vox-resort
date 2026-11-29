import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import type { NodeIndex } from '../../crowd/domain/nearestNode';
import { blockedAt } from '../../crowd/domain/sandGrid';
import { BEACH_SURFACE, type WalkNetwork } from '../../crowd/domain/walkNetwork';
import { isBeach, type Shore } from '../../layout/domain/shoreline';
import { pathHeightAt } from '../../pets/domain/ground';
import type { Ground } from '../../pets/domain/heel';

// Paving at the height people walk it, up a flight or a ramp as they climb it, and open sand
// where the roamers' grid has nothing standing; everything else is a wall, a lawn or water.
export function catGroundOf(network: WalkNetwork, paving: NodeIndex, shore: Shore | null): Ground {
  const { sand } = network;
  return (x, z) => {
    const tileX = Math.floor(x / TILE_VOXELS);
    const tileZ = Math.floor(z / TILE_VOXELS);
    if (paving.at(tileX, tileZ)) {
      const height = pathHeightAt(network, paving, x, z);
      if (!Number.isNaN(height)) return height;
    }
    if (sand && isBeach(shore, tileX, tileZ) && !blockedAt(sand, x, z)) return BEACH_SURFACE;
    return Number.NaN;
  };
}
