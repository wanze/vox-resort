import type { BakedLightVolume } from '../../lighting/adapters/bakedLightVolume';
import { buildPutField, type PutField } from '../../rendering/adapters/putField';
import type { ModelGeometry } from '../../rendering/adapters/voxelMeshBuilder';

export type ChairField = Omit<PutField, 'putTurned'>;

export interface ChairFieldOptions {
  readonly model: ModelGeometry;
  readonly capacity: number;
  readonly lightVolume?: BakedLightVolume | null;
}

export function buildChairField(options: ChairFieldOptions): ChairField {
  return buildPutField({ name: 'wheelchair', ...options });
}
