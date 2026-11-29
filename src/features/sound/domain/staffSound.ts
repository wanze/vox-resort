import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { SOUND_VOXELS_PER_SECOND, type Listener } from './fireworksSound';
import { closeness, hearingRadius, zoomOf, type HeardWhistle } from './hearing';

const WHISTLE_GAIN = 0.3;

// Heard as a venue is, only zoomed in and only near: across a big beach, towers calling one
// after another would shrill.
export function whistleSound(
  whistle: HeardWhistle,
  listener: Listener,
  tilePx: number,
): { readonly delay: number; readonly gain: number } | null {
  const distance = Math.hypot(whistle.x - listener.x, whistle.z - listener.z);
  const near = closeness(distance / TILE_VOXELS, hearingRadius(tilePx));
  const gain = WHISTLE_GAIN * zoomOf(tilePx) * near;
  if (gain <= 0) return null;
  return { delay: distance / SOUND_VOXELS_PER_SECOND, gain };
}
