import { describe, expect, it } from 'vitest';
import { BufferAttribute, BufferGeometry, type InstancedMesh } from 'three/webgpu';
import { ADULT_VOXELS } from '../../../../voxel-gen/people/figure.ts';
import { EXTRA_VOXELS_PER_HOUR } from '../../extras/domain/walkTo';
import type { ModelGeometry } from '../../rendering/adapters/voxelMeshBuilder';
import { deliveryRounds, type DeliveryStop } from '../domain/deliveries';
import { buildDeliveriesField } from './deliveriesField';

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

const STOP: DeliveryStop = {
  key: 'bakery',
  way: [
    { x: 0, y: 2, z: 0 },
    { x: 0, y: 2, z: EXTRA_VOXELS_PER_HOUR / 2 },
  ],
  faceX: 16,
  faceZ: EXTRA_VOXELS_PER_HOUR / 2,
};

const OPTIONS = {
  courier: boxGeometry('courier', ADULT_VOXELS),
  loaded: boxGeometry('hand-truck-loaded', 4),
  empty: boxGeometry('hand-truck-empty', 4),
};

const lit = (field: { group: { getObjectByName(name: string): unknown } }, id: string) =>
  (field.group.getObjectByName(`${id}-lit`) as InstancedMesh).count;

describe('buildDeliveriesField', () => {
  const [round] = deliveryRounds([STOP], 9);
  const walking = (round!.leaveAt + round!.dropAt) / 2;

  it('wheels the loaded hand truck in on the way to the door', () => {
    const field = buildDeliveriesField([STOP], OPTIONS);
    field.advance(0.05, 1, { hour: walking, day: 9, closed: false });
    expect(lit(field, 'hand-truck-loaded')).toBe(1);
    expect(lit(field, 'hand-truck-empty')).toBe(0);
    field.dispose();
  });

  it('draws nobody before dawn, in the off-season, or once the shop is gone', () => {
    const field = buildDeliveriesField([STOP], OPTIONS);
    field.advance(0.05, 1, { hour: 3, day: 9, closed: false });
    expect(lit(field, 'hand-truck-loaded')).toBe(0);
    field.advance(0.05, 1, { hour: walking, day: 9, closed: true });
    expect(lit(field, 'hand-truck-loaded')).toBe(0);
    field.replan([]);
    field.advance(0.05, 1, { hour: walking, day: 9, closed: false });
    expect(lit(field, 'hand-truck-loaded')).toBe(0);
    field.dispose();
  });
});
