import { Group } from 'three/webgpu';
import type { BakedLightVolume } from '../../lighting/adapters/bakedLightVolume';
import {
  disposeFieldMeshes,
  fieldMaterials,
  fieldMeshesFor,
  fieldTriangles,
  type FieldMesh,
} from './movingField';
import type { ModelGeometry } from './voxelMeshBuilder';

export interface PutField {
  readonly group: Group;
  readonly drawCalls: number;
  readonly triangleCount: number;
  // Filled per frame: begin, a put per instance, end. A put answers false past capacity.
  begin(): void;
  put(x: number, y: number, z: number, yawCos: number, yawSin: number): boolean;
  // Column-major, as three's Matrix3.elements: a turn about any axis, not only a heading.
  putTurned(x: number, y: number, z: number, matrix3: ArrayLike<number>): boolean;
  end(): void;
  dispose(): void;
}

export interface PutFieldOptions {
  readonly name: string;
  readonly model: ModelGeometry;
  readonly capacity: number;
  readonly lightVolume?: BakedLightVolume | null;
}

function slotOf(part: FieldMesh, slot: number, x: number, y: number, z: number): Float32Array {
  const matrices = part.mesh.instanceMatrix.array as Float32Array;
  const base = slot * 16;
  matrices[base + 12] = x;
  matrices[base + 13] = y;
  matrices[base + 14] = z;
  return matrices;
}

export const totalOf = (
  fields: readonly PutField[],
  count: 'drawCalls' | 'triangleCount',
): number => fields.reduce((total, field) => total + field[count], 0);

// One lit mesh, so one draw call however many are put. Past capacity an instance is left
// undrawn rather than the buffer grown mid-frame.
export function buildPutField(options: PutFieldOptions): PutField {
  const { capacity } = options;
  const group = new Group();
  group.name = `${options.name}s`;
  const { lit, dispose: disposeMaterials } = fieldMaterials(options.lightVolume ?? null);
  const parts = fieldMeshesFor({
    name: options.name,
    members: Int32Array.from({ length: capacity }, (_, slot) => slot),
    surfaces: [{ kind: 'lit', source: options.model.lit, material: lit }],
  });
  const part = parts[0] ?? null;
  if (part) {
    group.add(part.mesh);
    const matrices = part.mesh.instanceMatrix.array;
    for (let slot = 0; slot < capacity; slot++) matrices[slot * 16 + 15] = 1;
  }
  let filled = 0;

  return {
    group,
    get drawCalls() {
      return part && filled > 0 ? 1 : 0;
    },
    get triangleCount() {
      return part && filled > 0 ? fieldTriangles(parts) : 0;
    },
    begin() {
      filled = 0;
    },
    // All nine entries, not only the heading's four: the slot may hold a putTurned from before.
    put(x, y, z, yawCos, yawSin) {
      if (!part || filled >= capacity) return false;
      const matrices = slotOf(part, filled, x, y, z);
      const base = filled * 16;
      matrices[base] = yawCos;
      matrices[base + 1] = 0;
      matrices[base + 2] = -yawSin;
      matrices[base + 4] = 0;
      matrices[base + 5] = 1;
      matrices[base + 6] = 0;
      matrices[base + 8] = yawSin;
      matrices[base + 9] = 0;
      matrices[base + 10] = yawCos;
      filled++;
      return true;
    },
    putTurned(x, y, z, matrix3) {
      if (!part || filled >= capacity) return false;
      const matrices = slotOf(part, filled, x, y, z);
      const base = filled * 16;
      for (let column = 0; column < 3; column++) {
        for (let row = 0; row < 3; row++) {
          matrices[base + column * 4 + row] = matrix3[column * 3 + row]!;
        }
      }
      filled++;
      return true;
    },
    end() {
      if (!part) return;
      part.mesh.count = filled;
      // Cleared first: three copies these ranges into a big mesh's own buffer without clearing them.
      part.mesh.instanceMatrix.clearUpdateRanges();
      part.mesh.instanceMatrix.addUpdateRange(0, filled * 16);
      part.mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      disposeFieldMeshes(parts);
      group.clear();
      disposeMaterials();
    },
  };
}
