import { describe, expect, it } from 'vitest';
import {
  BufferAttribute,
  BufferGeometry,
  Matrix4,
  Vector3,
  type InstancedMesh,
} from 'three/webgpu';
import { ADULT_VOXELS } from '../../../../voxel-gen/people/figure.ts';
import { RESTING } from '../../crowd/domain/crowd';
import type { ModelGeometry } from '../../rendering/adapters/voxelMeshBuilder';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import { createExtras, EXTRA_PROP, hireExtra, showExtra, standing } from '../domain/extras';
import { buildExtrasField } from './extrasField';

function boxGeometry(id: string, height: number): ModelGeometry {
  const corners: number[] = [];
  for (const x of [0, 3]) {
    for (const y of [0, height]) {
      for (const z of [0, 2]) corners.push(x, y, z);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(corners), 3));
  geometry.setIndex(
    new BufferAttribute(
      Uint16Array.from({ length: 24 }, (_, i) => i % 8),
      1,
    ),
  );
  return {
    id,
    lit: geometry,
    emissive: null,
    water: null,
    window: null,
    canopy: null,
    triangleCount: 8,
    unmergedTriangleCount: 8,
  };
}

const ATTENDANT = boxGeometry('beach-attendant', ADULT_VOXELS);
const RAKE = boxGeometry('beach-rake', 3);

const meshNamed = (group: { children: unknown[] }, name: string): InstancedMesh | undefined =>
  (group.children as InstancedMesh[]).find((child) => child.name.endsWith(name));

function positionOf(mesh: InstancedMesh, slot: number): Vector3 {
  const matrix = new Matrix4();
  mesh.getMatrixAt(slot, matrix);
  return new Vector3().setFromMatrixPosition(matrix);
}

describe('buildExtrasField', () => {
  it('draws nobody until an extra is shown, then stands them where they are put', () => {
    const extras = createExtras([0, 0]);
    const field = buildExtrasField({ extras, models: [ATTENDANT] });
    field.advance(0, 1);
    expect(field.drawnCount).toBe(0);
    const extra = hireExtra(extras, 0, 1);
    showExtra(extras, extra, { ...standing(), x: 40, y: 1.5, z: 70, pose: RESTING.standing });
    field.advance(0.05, 1);
    expect(field.drawnCount).toBe(1);
    const mesh = meshNamed(field.group, 'beach-attendant')!;
    expect(positionOf(mesh, 0).toArray()).toEqual([40, 1.5, 70]);
    extras.shown[extra] = 0;
    field.advance(0.05, 1);
    expect(field.drawnCount).toBe(0);
    field.dispose();
  });

  it('pushes the rake in front of an extra walking with it', () => {
    const extras = createExtras([0]);
    const field = buildExtrasField({ extras, models: [ATTENDANT], rake: RAKE });
    showExtra(extras, 0, { ...standing(), x: 40, z: 70, prop: EXTRA_PROP.rake });
    field.advance(0.05, 1);
    const pose = meshNamed(field.group, 'beach-attendant')!.geometry.getAttribute('pose');
    expect(Math.floor(pose.getZ(0))).toBe(DRAWN_POSE.push);
    const rake = field.group.getObjectByName('beach-rake-lit') as InstancedMesh;
    expect(rake.count).toBe(1);
    expect(positionOf(rake, 0).z).toBeGreaterThan(70);
    field.dispose();
  });
});
