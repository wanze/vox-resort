import {
  BoxGeometry,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  MeshBasicNodeMaterial,
} from 'three/webgpu';
import { writeMatrices } from '../../fireworks/adapters/fireworksField';
import { createPuffBuffer, PUFFS, writePlumes, type Flue, type PuffBuffer } from '../domain/plume';

// A backgrounded tab reports its whole absence as one frame.
const MAX_STEP = 0.1;

export interface SmokeField {
  readonly group: Group;
  readonly drawCalls: number;
  readonly triangleCount: number;
  // A plume standing on after an edit keeps its strength; a new flue starts cold.
  place(flues: readonly Flue[]): void;
  // Per flue in the order placed, 0..1; the drawn plume settles towards it.
  feed(wanted: ArrayLike<number>, wind: number, night: number): void;
  advance(dt: number): void;
  dispose(): void;
}

// Unlit and opaque, as the flames are: a puff dies by shrinking, so there is no transparent pass
// to sort against the water.
function puffMesh(
  geometry: BoxGeometry,
  material: MeshBasicNodeMaterial,
  capacity: number,
): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, capacity);
  mesh.name = 'smoke';
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  // Made up front: the shader is built on the first draw, and one built without them never reads them.
  mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  mesh.instanceColor.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.count = 0;
  return mesh;
}

const placeOf = (flue: Flue): string => `${flue.x},${flue.y},${flue.z}`;

export function buildSmokeField(): SmokeField {
  const group = new Group();
  group.name = 'smoke';
  const geometry = new BoxGeometry(1, 1, 1);
  const material = new MeshBasicNodeMaterial();
  const triangles = (geometry.getIndex()?.count ?? geometry.attributes.position!.count) / 3;
  let flues: readonly Flue[] = [];
  let mesh: InstancedMesh | null = null;
  let puffs: PuffBuffer = createPuffBuffer(0);
  let drawn = new Float32Array(0);
  let wanted = new Float32Array(0);
  let wind = 0;
  let night = 0;
  let seconds = 0;

  // Grown, never shrunk, so an edit that adds a house does not rebuild the shader each time.
  const fit = (count: number): void => {
    if (mesh && mesh.instanceMatrix.count >= count * PUFFS) return;
    if (mesh) {
      group.remove(mesh);
      mesh.dispose();
    }
    const capacity = Math.max(1, count) * PUFFS;
    mesh = puffMesh(geometry, material, capacity);
    puffs = createPuffBuffer(Math.max(1, count));
    group.add(mesh);
  };

  return {
    group,
    get drawCalls() {
      return mesh?.visible ? 1 : 0;
    },
    get triangleCount() {
      return mesh?.visible ? triangles * mesh.count : 0;
    },
    place(next) {
      const before = new Map(flues.map((flue, index) => [placeOf(flue), drawn[index]!]));
      fit(next.length);
      flues = next;
      drawn = Float32Array.from(next, (flue) => before.get(placeOf(flue)) ?? 0);
      wanted = new Float32Array(next.length);
    },
    feed(next, nextWind, nextNight) {
      for (let index = 0; index < wanted.length; index++) wanted[index] = next[index] ?? 0;
      wind = nextWind;
      night = nextNight;
    },
    // Burns on while the resort is paused, like the flames and the lanterns.
    advance(dt) {
      if (!mesh) return;
      const step = Math.min(Math.max(dt, 0), MAX_STEP);
      seconds += step;
      const count = writePlumes(flues, drawn, wanted, step, { wind, night, seconds }, puffs);
      writeMatrices(mesh, puffs, count);
      mesh.count = count;
      mesh.visible = count > 0;
    },
    dispose() {
      mesh?.dispose();
      group.clear();
      geometry.dispose();
      material.dispose();
    },
  };
}
