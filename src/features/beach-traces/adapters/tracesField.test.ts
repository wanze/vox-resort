import { describe, expect, it } from 'vitest';
import { Matrix4, Vector3, type InstancedMesh } from 'three/webgpu';
import { createTraces, type SandRect } from '../domain/traces';
import { buildTracesField } from './tracesField';

const tiles = [
  { tileX: 2, tileZ: 3 },
  { tileX: 3, tileZ: 3 },
];
const rects: SandRect[] = [
  { x0: 32, x1: 48, z0: 48, z1: 64 },
  { x0: 48, x1: 64, z0: 48, z1: 61 },
];

const scaleOf = (mesh: InstancedMesh, slot: number): Vector3 => {
  const matrix = new Matrix4();
  mesh.getMatrixAt(slot, matrix);
  return new Vector3().setFromMatrixScale(matrix);
};

describe('buildTracesField', () => {
  it('lays a quad over the flat part of every tile once, in one draw', () => {
    const traces = createTraces(tiles);
    const field = buildTracesField(traces, rects, 1.5);
    const mesh = field.group.children[0] as InstancedMesh;
    expect(field.drawCalls).toBe(1);
    expect(field.triangleCount).toBe(4);
    expect(mesh.frustumCulled).toBe(false);
    expect(scaleOf(mesh, 1).toArray()).toEqual([16, 1, 13]);
    field.dispose();
  });

  it('draws nothing for a resort with no open sand', () => {
    const field = buildTracesField(createTraces([]), [], 1.5);
    expect(field.drawCalls).toBe(0);
    field.dispose();
  });
});
