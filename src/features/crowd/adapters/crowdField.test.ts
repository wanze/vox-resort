import { describe, expect, it } from 'vitest';
import {
  BufferAttribute,
  BufferGeometry,
  Matrix4,
  Vector3,
  type InstancedMesh,
} from 'three/webgpu';
import {
  ADULT_VOXELS,
  CHEST_HALF_WIDTH,
  CHILD_VOXELS,
  handHeight,
  hipHeight,
  shoulderHeight,
} from '../../../../voxel-gen/people/figure.ts';
import { PEOPLE_SOURCES, STAFF_SOURCES } from '../../../../voxel-gen/people/index.ts';
import { buildModel, type VoxelModelSource } from '../../../../voxel-gen/voxelgen.ts';
import { createCast, SHOWN, WORK, type DrawnAs } from '../../choreography/domain/casting';
import { meshVoxelModel } from '../../model-compare/domain/voxelMesh';
import { ARM_WEIGHT, figureGeometry } from '../../rendering/adapters/figureField';
import type { ModelGeometry } from '../../rendering/adapters/voxelMeshBuilder';
import { orthographicLens } from '../../rendering/domain/levelOfDetail';
import { DRAWN_POSE, poseWith, STANDING, WALK } from '../../rendering/domain/poses';
import { facesParty, MINGLE_SPELL, TALK } from '../domain/conversation';
import {
  createCrowd,
  holdAt,
  putOnPlot,
  RESTING,
  restingOn,
  takeOffPlot,
  type Crowd,
} from '../domain/crowd';
import {
  claimSpectacle,
  SEATED_TURN_LIMIT,
  spectaclesFor,
  type Spectacle,
  type SpectacleKind,
  type Spectacles,
} from '../domain/spectacle';
import { canopyAt, rainwearOf, umbrellaColourOf } from '../domain/rainwear';
import { walkNetworkFor, type PavedTile } from '../domain/walkNetwork';
import {
  bagColourOf,
  bagOf,
  pushedAt,
  tippedTurn,
  trailedAt,
  type Carrying,
} from '../../luggage/domain/luggage';
import { toolAt, toolOf, type Held, type Tool } from '../../choreography/domain/tools';
import { buildCrowdField, type LuggageModels, type ToolModels } from './crowdField';

const paved = (count: number): PavedTile[] =>
  Array.from({ length: count }, (_, tileZ) => ({ tileX: 0, tileZ, y: 0 }));

const networkOf = (tiles: readonly PavedTile[]): ReturnType<typeof walkNetworkFor> =>
  walkNetworkFor({ paved: tiles, levelOf: () => 0, shore: null, tilesX: 1 });

function personGeometry(id: string, height: number): ModelGeometry {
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

const MODELS: readonly ModelGeometry[] = [
  personGeometry('guest-a', ADULT_VOXELS),
  personGeometry('child', CHILD_VOXELS),
];

// The comparison mesher gives every quad its own vertices, as the game's does.
function meshedPerson(source: VoxelModelSource): ModelGeometry {
  const model = buildModel(source);
  const lit = meshVoxelModel(model).surfaces.lit!;
  const scale = model.scale ?? 1;
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    'position',
    new BufferAttribute(
      lit.positions.map((value) => value * scale),
      3,
    ),
  );
  geometry.setAttribute('normal', new BufferAttribute(lit.normals, 3));
  geometry.setAttribute('color', new BufferAttribute(lit.colors, 3));
  geometry.setIndex(new BufferAttribute(lit.indices, 1));
  return {
    id: source.id,
    lit: geometry,
    emissive: null,
    water: null,
    window: null,
    canopy: null,
    triangleCount: lit.indices.length / 3,
    unmergedTriangleCount: lit.indices.length / 3,
  };
}

interface Corner {
  readonly x: number;
  readonly y: number;
  readonly weight: number;
  readonly part: 'leg' | 'arm' | 'body' | 'head' | 'seam';
}

// Every corner of every triangle of a posed figure, with the part its triangle's centroid is on;
// a seam is where an arm meets the body, and belongs to either.
function cornersOf(source: VoxelModelSource): { corners: Corner[][] } {
  const geometry = figureGeometry(meshedPerson(source), 1);
  const positions = geometry.getAttribute('position');
  const weights = geometry.getAttribute('figure');
  const index = geometry.getIndex()!;
  geometry.computeBoundingBox();
  const height = geometry.boundingBox!.max.y;
  const hip = hipHeight(height);
  const shoulder = shoulderHeight(height);
  const hand = handHeight(height);
  const corners: Corner[][] = [];
  for (let first = 0; first < index.count; first += 3) {
    const vertices = [0, 1, 2].map((corner) => index.getX(first + corner));
    const x = vertices.reduce((sum, vertex) => sum + positions.getX(vertex), 0) / 3;
    const y = vertices.reduce((sum, vertex) => sum + positions.getY(vertex), 0) / 3;
    let part: Corner['part'] = y < hip ? 'leg' : y > shoulder ? 'head' : 'body';
    if (Math.abs(Math.abs(x) - CHEST_HALF_WIDTH) < 1e-4) part = 'seam';
    else if (Math.abs(x) > CHEST_HALF_WIDTH && y >= hand && y <= shoulder) part = 'arm';
    corners.push(
      vertices.map((vertex) => ({
        x: positions.getX(vertex),
        y: positions.getY(vertex),
        weight: weights.getX(vertex),
        part,
      })),
    );
  }
  return { corners };
}

const EVERY_PERSON = [...PEOPLE_SOURCES, ...STAFF_SOURCES];

// WebGPU's default `maxVertexBuffers`, which Three.js does not raise.
const MAX_VERTEX_BUFFERS = 8;

// Past this many instances Three.js moves the matrices from a uniform buffer into a vertex buffer.
const UNIFORM_MATRICES = 65_536 / 64;

// Normal and colour are counted because the real person models carry them, even where this stand-in does not.
function vertexBuffersOf(mesh: InstancedMesh): number {
  const buffers = new Set<unknown>();
  for (const attribute of Object.values(mesh.geometry.attributes)) {
    buffers.add('data' in attribute ? attribute.data : attribute);
  }
  for (const name of ['normal', 'color']) {
    if (!mesh.geometry.getAttribute(name)) buffers.add(name);
  }
  const matrices = mesh.instanceMatrix.count > UNIFORM_MATRICES ? 1 : 0;
  return buffers.size + matrices;
}

const crowdOf = (count: number, tiles = 6): Crowd =>
  createCrowd({ network: networkOf(paved(tiles)), count, variants: MODELS.length, seed: 1 });

const meshes = (group: { children: unknown[] }): InstancedMesh[] =>
  group.children as InstancedMesh[];

const poseOf = (mesh: InstancedMesh): BufferAttribute =>
  mesh.geometry.getAttribute('pose') as BufferAttribute;

const versionsOf = (field: { group: { children: unknown[] } }): number[][] =>
  meshes(field.group).map((mesh) => [mesh.instanceMatrix.version, poseOf(mesh).version]);

function positionOf(mesh: InstancedMesh, slot: number): Vector3 {
  const matrix = new Matrix4();
  mesh.getMatrixAt(slot, matrix);
  return new Vector3().setFromMatrixPosition(matrix);
}

// A party whose first spells face each other, so a test is not at the mercy of the dice.
function facingParty(): number {
  for (let party = 1; ; party++) {
    if ([0, 1, 2].every((spell) => facesParty(spell * MINGLE_SPELL, party))) return party;
  }
}

describe('buildCrowdField', () => {
  it('draws one mesh per person model, and never culls it', () => {
    const field = buildCrowdField({ crowd: crowdOf(40), models: MODELS });
    expect(meshes(field.group)).toHaveLength(MODELS.length);
    for (const mesh of meshes(field.group)) {
      expect(mesh.frustumCulled, mesh.name).toBe(false);
      expect(mesh.count).toBeGreaterThan(0);
    }
    const drawn = meshes(field.group).reduce((total, mesh) => total + mesh.count, 0);
    expect(drawn).toBe(field.count);
    expect(field.drawCalls).toBe(MODELS.length);
    expect(field.triangleCount).toBe(field.count * 8);
    field.dispose();
  });

  it('leaves out of the draw, not the walk, everybody too small to see', () => {
    const field = buildCrowdField({ crowd: crowdOf(40), models: MODELS });
    field.setView({ x: 0, y: 0, z: 0, lens: orthographicLens(1, 100) });
    field.advance(1 / 60, 1);
    expect(field.drawnCount).toBe(0);
    for (const mesh of meshes(field.group)) expect(mesh.count, mesh.name).toBe(0);

    field.setView({ x: 0, y: 0, z: 0, lens: orthographicLens(400, 100) });
    field.advance(1 / 60, 1);
    expect(field.drawnCount).toBe(field.count);
    field.setView(null);
    field.advance(1 / 60, 1);
    const drawn = meshes(field.group).reduce((total, mesh) => total + mesh.count, 0);
    expect(drawn).toBe(field.count);
    field.dispose();
  });

  it('draws nobody who is off the plot, and keeps drawing everybody after them', () => {
    const crowd = crowdOf(6);
    const field = buildCrowdField({ crowd, models: MODELS });
    field.advance(1 / 60, 1);
    expect(field.drawnCount).toBe(6);

    takeOffPlot(crowd, 1, crowd.x[1]!, crowd.y[1]!, crowd.z[1]!);
    takeOffPlot(crowd, 4, crowd.x[4]!, crowd.y[4]!, crowd.z[4]!);
    field.advance(1 / 60, 1);
    expect(field.drawnCount).toBe(4);
    const drawn = meshes(field.group).reduce((total, mesh) => total + mesh.count, 0);
    expect(drawn).toBe(4);

    putOnPlot(crowd, 1, 0);
    field.advance(1 / 60, 1);
    expect(field.drawnCount).toBe(5);
    field.dispose();
  });

  it('leaves out the one person hidden, keeps everybody else, and brings them back', () => {
    const crowd = crowdOf(6);
    const field = buildCrowdField({ crowd, models: MODELS });
    const standing = (): Vector3[] =>
      meshes(field.group).flatMap((mesh) =>
        Array.from({ length: mesh.count }, (_, slot) => positionOf(mesh, slot)),
      );
    const at = (person: number) => (spot: Vector3) =>
      Math.abs(spot.x - crowd.x[person]!) < 1e-3 && Math.abs(spot.z - crowd.z[person]!) < 1e-3;

    field.hide(2);
    expect(field.drawnCount).toBe(5);
    for (let person = 0; person < crowd.count; person++) {
      expect(standing().some(at(person)), `person ${person}`).toBe(person !== 2);
    }
    field.hide(null);
    expect(field.drawnCount).toBe(6);
    expect(standing().some(at(2))).toBe(true);
    field.dispose();
  });

  it('keeps a person’s walk phase with them when others drop out of the draw', () => {
    const crowd = crowdOf(40);
    const field = buildCrowdField({ crowd, models: MODELS });
    field.setView({ x: 0, y: 0, z: 0, lens: orthographicLens(400, 100) });
    field.advance(1 / 60, 1);
    for (const mesh of meshes(field.group)) {
      const pose = mesh.geometry.getAttribute('pose');
      const phases = new Set(Array.from({ length: mesh.count }, (_, slot) => pose.getW(slot)));
      const expected = new Set<number>();
      for (let person = 0; person < crowd.count; person++) {
        if (MODELS[crowd.variant[person]!]!.id === mesh.name.replace('crowd-', '')) {
          expected.add(Math.fround(crowd.phase[person]!));
        }
      }
      expect(phases).toEqual(expected);
    }
    field.dispose();
  });

  it('gives a mesh only to a model somebody actually walks in', () => {
    const field = buildCrowdField({ crowd: crowdOf(1), models: MODELS });
    expect(meshes(field.group)).toHaveLength(1);
    field.dispose();
  });

  it('stands each person where the crowd says they are', () => {
    const crowd = crowdOf(30);
    const field = buildCrowdField({ crowd, models: MODELS });
    const standing = meshes(field.group).flatMap((mesh) =>
      Array.from({ length: mesh.count }, (_, slot) => positionOf(mesh, slot)),
    );
    for (let i = 0; i < crowd.count; i++) {
      const here = standing.find(
        (at) => Math.abs(at.x - crowd.x[i]!) < 1e-3 && Math.abs(at.z - crowd.z[i]!) < 1e-3,
      );
      expect(here, `nobody was drawn where person ${i} is`).toBeDefined();
      expect(here!.y).toBeCloseTo(crowd.y[i]!, 3);
    }
    field.dispose();
  });

  it('turns a person to the way they are walking', () => {
    const crowd = crowdOf(20);
    const field = buildCrowdField({ crowd, models: MODELS });
    const [mesh] = meshes(field.group);
    const person = [...crowd.variant].indexOf(0);
    const matrix = new Matrix4();
    mesh!.getMatrixAt(0, matrix);
    const facing = new Vector3(0, 0, 1).transformDirection(matrix);
    const heading = crowd.heading[person]!;
    expect(facing.x).toBeCloseTo(Math.sin(heading), 5);
    expect(facing.z).toBeCloseTo(Math.cos(heading), 5);
    field.dispose();
  });

  it('hands the shader the direction each person is walking', () => {
    const crowd = crowdOf(20);
    const field = buildCrowdField({ crowd, models: MODELS });
    for (const mesh of meshes(field.group)) {
      const facing = mesh.geometry.getAttribute('pose');
      expect((facing as { isInstancedBufferAttribute?: boolean }).isInstancedBufferAttribute).toBe(
        true,
      );
      const matrix = new Matrix4();
      for (let slot = 0; slot < mesh.count; slot++) {
        mesh.getMatrixAt(slot, matrix);
        const turned = new Vector3(0, 0, 1).transformDirection(matrix);
        expect(facing.getX(slot)).toBeCloseTo(turned.x, 5);
        expect(facing.getY(slot)).toBeCloseTo(turned.z, 5);
      }
    }
    field.dispose();
  });

  it('centres a figure on itself, so a turn is about the person', () => {
    const crowd = crowdOf(20);
    const field = buildCrowdField({ crowd, models: MODELS });
    const [mesh] = meshes(field.group);
    mesh!.geometry.computeBoundingBox();
    const bounds = mesh!.geometry.boundingBox!;
    expect(bounds.min.x).toBeCloseTo(-bounds.max.x, 5);
    expect(bounds.min.z).toBeCloseTo(-bounds.max.z, 5);
    expect(bounds.min.y).toBeCloseTo(0, 5);
    field.dispose();
  });

  it('weights the walk from the feet up to the hip, and one leg against the other', () => {
    const field = buildCrowdField({ crowd: crowdOf(40), models: MODELS });
    for (const mesh of meshes(field.group)) {
      const positions = mesh.geometry.getAttribute('position');
      const swing = mesh.geometry.getAttribute('figure');
      expect(swing.count).toBe(positions.count);
      mesh.geometry.computeBoundingBox();
      const height = mesh.geometry.boundingBox!.max.y;
      const hip = hipHeight(height);
      for (let vertex = 0; vertex < swing.count; vertex++) {
        const y = positions.getY(vertex);
        if (y >= hip) continue;
        const expected = Math.sign(positions.getX(vertex)) * Math.max(0, (hip - y) / hip);
        expect(swing.getX(vertex)).toBeCloseTo(expected, 5);
      }
    }
    field.dispose();
  });

  it('weights each arm whole by its side, one against the other', () => {
    for (const source of EVERY_PERSON) {
      const arms = cornersOf(source)
        .corners.flat()
        .filter((corner) => corner.part === 'arm');
      expect(arms.length, source.id).toBeGreaterThan(0);
      for (const corner of arms) {
        expect(corner.weight, `${source.id} at ${corner.x}, ${corner.y}`).toBe(
          Math.sign(corner.x) * ARM_WEIGHT,
        );
      }
      expect(new Set(arms.map((corner) => corner.weight)), source.id).toEqual(
        new Set([-ARM_WEIGHT, ARM_WEIGHT]),
      );
    }
  });

  it('gives the chest no weight', () => {
    for (const source of EVERY_PERSON) {
      const body = cornersOf(source)
        .corners.flat()
        .filter((corner) => corner.part === 'body');
      expect(body.length, source.id).toBeGreaterThan(0);
      for (const corner of body) expect(corner.weight, source.id).toBeCloseTo(0, 5);
    }
  });

  it('weights the head by its x, which the shader tells from the chest by never being 0', () => {
    for (const source of EVERY_PERSON) {
      const head = cornersOf(source)
        .corners.flat()
        .filter((corner) => corner.part === 'head');
      expect(head.length, source.id).toBeGreaterThan(0);
      for (const corner of head) {
        expect(corner.weight, source.id).toBeCloseTo(corner.x, 5);
        expect(Math.abs(corner.weight), source.id).toBeGreaterThan(0.25);
        expect(Math.abs(corner.weight), source.id).toBeLessThan((1 + ARM_WEIGHT) / 2);
      }
    }
  });

  it('shares no vertex between an arm and the chest, so each can be told apart', () => {
    for (const source of EVERY_PERSON) {
      const geometry = figureGeometry(meshedPerson(source), 1);
      const index = geometry.getIndex()!;
      const { corners } = cornersOf(source);
      const partOf = new Map<number, Corner['part']>();
      for (let corner = 0; corner < index.count; corner++) {
        const vertex = index.getX(corner);
        const part = corners[Math.floor(corner / 3)]![corner % 3]!.part;
        expect(partOf.get(vertex) ?? part, `${source.id} vertex ${vertex}`).toBe(part);
        partOf.set(vertex, part);
      }
    }
  });

  it('gives every person a walk cycle of their own, in an instanced attribute', () => {
    const crowd = crowdOf(40);
    const field = buildCrowdField({ crowd, models: MODELS });
    const phases: number[] = [];
    for (const mesh of meshes(field.group)) {
      const pose = mesh.geometry.getAttribute('pose');
      expect((pose as { isInstancedBufferAttribute?: boolean }).isInstancedBufferAttribute).toBe(
        true,
      );
      expect(pose.count).toBe(mesh.count);
      for (let slot = 0; slot < pose.count; slot++) phases.push(pose.getW(slot));
    }
    expect(phases.toSorted()).toEqual([...crowd.phase].toSorted());
    field.dispose();
  });

  it('walks the crowd on, and follows it', () => {
    const crowd = crowdOf(30);
    const field = buildCrowdField({ crowd, models: MODELS });
    const [mesh] = meshes(field.group);
    const before = positionOf(mesh!, 0);
    const uploaded = mesh!.instanceMatrix.version;
    field.advance(1 / 60, 1);
    expect(positionOf(mesh!, 0).distanceTo(before)).toBeGreaterThan(0);
    expect(mesh!.instanceMatrix.version).toBeGreaterThan(uploaded);
    for (let slot = 0; slot < mesh!.count; slot++) {
      const at = positionOf(mesh!, slot);
      const person = [...crowd.x.keys()].find(
        (i) => Math.abs(crowd.x[i]! - at.x) < 1e-3 && Math.abs(crowd.z[i]! - at.z) < 1e-3,
      );
      expect(person, `slot ${slot} was left behind`).toBeDefined();
    }
    field.dispose();
  });

  it('uploads only the slots it draws, and does not pile up ranges frame after frame', () => {
    const field = buildCrowdField({ crowd: crowdOf(40), models: MODELS });
    for (let frame = 0; frame < 5; frame++) field.advance(1 / 60, 1);
    for (const mesh of meshes(field.group)) {
      expect(mesh.instanceMatrix.updateRanges, mesh.name).toEqual([
        { start: 0, count: mesh.count * 16 },
      ]);
      expect(poseOf(mesh).updateRanges, mesh.name).toEqual([{ start: 0, count: mesh.count * 4 }]);
    }

    field.setView({ x: 0, y: 0, z: 0, lens: orthographicLens(1, 100) });
    field.advance(1 / 60, 1);
    for (const mesh of meshes(field.group)) {
      expect(mesh.instanceMatrix.updateRanges, mesh.name).toEqual([{ start: 0, count: 0 }]);
      expect(poseOf(mesh).updateRanges, mesh.name).toEqual([{ start: 0, count: 0 }]);
    }
    field.dispose();
  });

  it('holds the crowd still for a frame that reports no time at all', () => {
    const crowd = crowdOf(30);
    const field = buildCrowdField({ crowd, models: MODELS });
    const before = [...crowd.x];
    field.advance(0, 1);
    expect([...crowd.x]).toEqual(before);
    field.dispose();
  });

  it('still follows the camera on a frame that steps nobody, as a paused resort sends', () => {
    const crowd = crowdOf(40);
    const field = buildCrowdField({ crowd, models: MODELS });
    const before = [...crowd.x];
    field.setView({ x: 0, y: 0, z: 0, lens: orthographicLens(1, 100) });
    field.advance(0, 1);
    expect(field.drawnCount).toBe(0);
    expect([...crowd.x]).toEqual(before);
    field.dispose();
  });

  it('keeps last frame’s buffers on a frame that steps nobody and changes nothing', () => {
    const field = buildCrowdField({ crowd: crowdOf(40), models: MODELS });
    field.advance(1 / 60, 1);
    const before = versionsOf(field);
    const drawn = field.drawnCount;
    field.advance(0, 1);
    expect(versionsOf(field)).toEqual(before);
    expect(field.drawnCount).toBe(drawn);
    field.dispose();
  });

  it('rewrites on a frame that steps nobody once the view moved, and not for an equal view', () => {
    const field = buildCrowdField({ crowd: crowdOf(40), models: MODELS });
    field.advance(1 / 60, 1);
    const before = versionsOf(field);
    field.setView({ x: 1, y: 0, z: 0, lens: orthographicLens(400, 100) });
    field.advance(0, 1);
    const moved = versionsOf(field);
    expect(moved).not.toEqual(before);
    field.setView({ x: 1, y: 0, z: 0, lens: orthographicLens(400, 100) });
    field.advance(0, 1);
    expect(versionsOf(field)).toEqual(moved);
    field.dispose();
  });

  it('rewrites a frame that steps nobody only once touched, as the sim must after a tick', () => {
    const crowd = crowdOf(6);
    const field = buildCrowdField({ crowd, models: MODELS });
    field.advance(1 / 60, 1);
    takeOffPlot(crowd, 1, crowd.x[1]!, crowd.y[1]!, crowd.z[1]!);
    field.advance(0, 1);
    expect(field.drawnCount).toBe(6);
    const before = versionsOf(field);
    field.touch();
    field.advance(0, 1);
    expect(field.drawnCount).toBe(5);
    expect(versionsOf(field)).not.toEqual(before);
    field.dispose();
  });

  it('writes at once when the hidden person changes, and not again on the frame after', () => {
    const field = buildCrowdField({ crowd: crowdOf(6), models: MODELS });
    field.advance(1 / 60, 1);
    const before = versionsOf(field);
    field.hide(3);
    const hidden = versionsOf(field);
    expect(hidden).not.toEqual(before);
    field.advance(0, 1);
    expect(versionsOf(field)).toEqual(hidden);
    field.dispose();
  });

  it('rewrites a frame that steps nobody once the rain changes, and not while it holds', () => {
    const field = buildCrowdField({ crowd: crowdOf(6), models: MODELS });
    field.advance(1 / 60, 1);
    field.rain(false);
    field.advance(0, 1);
    const before = versionsOf(field);
    field.rain(true, true);
    field.advance(0, 1);
    const wet = versionsOf(field);
    expect(wet).not.toEqual(before);
    field.rain(true, true);
    field.advance(0, 1);
    expect(versionsOf(field)).toEqual(wet);
    field.dispose();
  });

  it('rewrites every frame that steps nobody while something is watched, and once after', () => {
    const field = buildCrowdField({ crowd: crowdOf(6), models: MODELS });
    const spectacles = watching('sky', { x: 60, y: 200, z: 40 });
    field.watch(spectacles);
    field.advance(1 / 60, 1);
    let before = versionsOf(field);
    field.advance(0, 1);
    expect(versionsOf(field)).not.toEqual(before);
    spectacles.count = 0;
    before = versionsOf(field);
    field.advance(0, 1);
    expect(versionsOf(field)).not.toEqual(before);
    before = versionsOf(field);
    field.advance(0, 1);
    expect(versionsOf(field)).toEqual(before);
    field.dispose();
  });

  it('walks the crowd a scaled frame, as that many frames of real time would', () => {
    const crowd = crowdOf(30);
    const field = buildCrowdField({ crowd, models: MODELS });
    const twin = crowdOf(30);
    const twinField = buildCrowdField({ crowd: twin, models: MODELS });
    field.advance(0.05, 4);
    for (let frame = 0; frame < 2; frame++) twinField.advance(0.1, 1);
    for (let i = 0; i < crowd.count; i++) expect(crowd.x[i]).toBeCloseTo(twin.x[i]!, 2);
    const away = crowdOf(30);
    const awayField = buildCrowdField({ crowd: away, models: MODELS });
    const slow = crowdOf(30);
    const slowField = buildCrowdField({ crowd: slow, models: MODELS });
    awayField.advance(60, 4);
    slowField.advance(0.1, 4);
    expect([...away.x]).toEqual([...slow.x]);
    for (const each of [field, twinField, awayField, slowField]) each.dispose();
  });

  it('will not teleport a crowd across the plot after a backgrounded tab', () => {
    const crowd = crowdOf(30);
    const field = buildCrowdField({ crowd, models: MODELS });
    const long = crowdOf(30);
    const longField = buildCrowdField({ crowd: long, models: MODELS });
    field.advance(0.1, 1);
    longField.advance(3600, 1);
    expect([...long.x]).toEqual([...crowd.x]);
    field.dispose();
    longField.dispose();
  });

  it('fits WebGPU’s vertex buffers however many people walk in one model', () => {
    // Three.js moves instance matrices into their own vertex buffer here
    // (`nodes/accessors/Instance.js`), which once pushed a crowd past WebGPU's limit.
    const field = buildCrowdField({ crowd: crowdOf(3 * UNIFORM_MATRICES, 40), models: MODELS });
    for (const mesh of meshes(field.group)) {
      expect(mesh.instanceMatrix.count, mesh.name).toBeGreaterThan(UNIFORM_MATRICES);
      expect(vertexBuffersOf(mesh), mesh.name).toBeLessThanOrEqual(MAX_VERTEX_BUFFERS);
    }
    field.dispose();
  });

  it('draws nothing on a plot with no paving to walk on', () => {
    const field = buildCrowdField({ crowd: crowdOf(600, 0), models: MODELS });
    expect(field.count).toBe(0);
    expect(field.drawnCount).toBe(0);
    const sized = meshes(field.group).reduce((total, mesh) => total + mesh.instanceMatrix.count, 0);
    expect(sized).toBe(600);
    expect(field.drawCalls).toBe(0);
    expect(field.triangleCount).toBe(0);
    field.advance(1 / 60, 1);
    field.dispose();
  });

  it('draws somebody from an empty plot once there is paving and they are put on it', () => {
    const field = buildCrowdField({ crowd: crowdOf(40, 0), models: MODELS });
    field.relocate(networkOf(paved(4)));
    expect(field.drawnCount).toBe(0);
    putOnPlot(field.crowd, 5, 0);
    field.advance(1 / 60, 1);
    expect(field.drawnCount).toBe(1);
    expect(field.drawCalls).toBeGreaterThan(0);
    field.dispose();
  });

  it('keeps its meshes and draw calls when the crowd is put on a new graph', () => {
    const field = buildCrowdField({ crowd: crowdOf(40), models: MODELS });
    const before = meshes(field.group);
    const drawCalls = field.drawCalls;
    field.relocate(networkOf(paved(12)));
    expect(meshes(field.group)).toEqual(before);
    expect(field.drawCalls).toBe(drawCalls);
    field.dispose();
  });

  it('adopts a restored crowd where it stands, drawing somebody taken off the plot as gone', () => {
    const field = buildCrowdField({ crowd: crowdOf(40), models: MODELS });
    const restored = { ...field.crowd };
    takeOffPlot(restored, 3, 0, 0, 0);
    restored.x[4] = 7.5;
    field.adopt(restored);
    expect(field.crowd).toBe(restored);
    expect(field.crowd.x[4]).toBe(7.5);
    expect(field.drawnCount).toBe(39);
    field.dispose();
  });

  it('draws everybody the view admits after a relocate', () => {
    const field = buildCrowdField({ crowd: crowdOf(40), models: MODELS });
    field.relocate(networkOf(paved(3)));
    expect(field.count).toBe(40);
    expect(field.drawnCount).toBe(field.count);
    field.setView({ x: 0, y: 0, z: 0, lens: orthographicLens(1, 100) });
    field.advance(1 / 60, 1);
    expect(field.drawnCount).toBe(0);
    field.dispose();
  });

  it('draws nobody once every path is taken up, and walks them back after', () => {
    const field = buildCrowdField({ crowd: crowdOf(40), models: MODELS });
    field.relocate(networkOf([]));
    expect(field.count).toBe(0);
    expect(field.drawnCount).toBe(0);
    for (const mesh of meshes(field.group)) expect(mesh.count, mesh.name).toBe(0);
    expect(() => field.advance(1 / 60, 1)).not.toThrow();

    field.relocate(networkOf(paved(4)));
    expect(field.count).toBe(40);
    expect(field.drawnCount).toBe(40);
    field.dispose();
  });

  it('still fits WebGPU’s vertex buffers after a relocate', () => {
    const field = buildCrowdField({ crowd: crowdOf(3 * UNIFORM_MATRICES, 40), models: MODELS });
    field.relocate(networkOf(paved(20)));
    field.advance(1 / 60, 1);
    for (const mesh of meshes(field.group)) {
      expect(mesh.instanceMatrix.count, mesh.name).toBeGreaterThan(UNIFORM_MATRICES);
      expect(vertexBuffersOf(mesh), mesh.name).toBeLessThanOrEqual(MAX_VERTEX_BUFFERS);
    }
    field.dispose();
  });

  it('empties the group on dispose', () => {
    const field = buildCrowdField({ crowd: crowdOf(20), models: MODELS });
    field.dispose();
    expect(field.group.children).toHaveLength(0);
  });

  it('draws a placed person at the place, in its pose, and nowhere the crowd has them', () => {
    const crowd = crowdOf(1);
    const drawnAs: DrawnAs = createCast(1, []);
    drawnAs.shown[0] = SHOWN.placed;
    drawnAs.x.set([40.5]);
    drawnAs.y.set([7]);
    drawnAs.z.set([3.5]);
    drawnAs.heading.set([Math.PI / 2]);
    drawnAs.pose.set([RESTING.sitting]);
    const field = buildCrowdField({ crowd, models: MODELS, drawnAs });
    const [mesh] = meshes(field.group);
    const at = positionOf(mesh!, 0);
    expect([at.x, at.y, at.z]).toEqual([40.5, 7, 3.5]);
    const pose = mesh!.geometry.getAttribute('pose');
    expect(pose.getX(0)).toBeCloseTo(1, 5);
    expect(pose.getZ(0)).toBe(RESTING.sitting);
    expect(pose.getW(0)).toBeCloseTo(crowd.phase[0]!, 5);
    field.dispose();
  });

  it('tells two people sat side by side which way to talk, in the sitting pose', () => {
    const crowd = crowdOf(3);
    const drawnAs: DrawnAs = createCast(3, []);
    for (const [person, x] of [40.5, 44.5, 80.5].entries()) {
      drawnAs.shown[person] = SHOWN.placed;
      drawnAs.x[person] = x;
      drawnAs.y[person] = 7;
      drawnAs.z[person] = 3.5;
      drawnAs.pose[person] = RESTING.sitting;
    }
    const field = buildCrowdField({ crowd, models: MODELS, drawnAs });
    const drawn = meshes(field.group).flatMap((mesh) =>
      Array.from({ length: mesh.count }, (_, slot) => ({
        x: positionOf(mesh, slot).x,
        pose: mesh.geometry.getAttribute('pose').getZ(slot),
      })),
    );
    const poseAt = (x: number): number => drawn.find((each) => each.x === x)!.pose;
    expect(poseAt(40.5)).toBeCloseTo(poseWith(RESTING.sitting, TALK.plusX / 4), 5);
    expect(poseAt(44.5)).toBeCloseTo(poseWith(RESTING.sitting, TALK.minusX / 4), 5);
    expect(poseAt(80.5)).toBe(RESTING.sitting);
    field.dispose();
  });

  it('turns two of a party stood about towards each other bit by bit, and lets them talk', () => {
    const party = facingParty();
    const crowd = crowdOf(3);
    const drawnAs: DrawnAs = createCast(3, []);
    for (const [person, x] of [40.5, 44.5, 48.5].entries()) {
      drawnAs.shown[person] = SHOWN.placed;
      drawnAs.x[person] = x;
      drawnAs.y[person] = 7;
      drawnAs.z[person] = 3.5;
      drawnAs.pose[person] = RESTING.standing;
      drawnAs.mingles[person] = 1;
    }
    drawnAs.party.set([party - 1, party - 1, party]);
    const field = buildCrowdField({ crowd, models: MODELS, drawnAs });
    const drawn = () =>
      meshes(field.group).flatMap((mesh) =>
        Array.from({ length: mesh.count }, (_, slot) => ({
          x: positionOf(mesh, slot).x,
          sin: mesh.geometry.getAttribute('pose').getX(slot),
          pose: mesh.geometry.getAttribute('pose').getZ(slot),
        })),
      );
    const at = (x: number) => drawn().find((each) => each.x === x)!;
    expect(at(40.5).sin).toBe(0);
    expect(at(40.5).pose).toBeCloseTo(poseWith(RESTING.standing, STANDING.talking / 4), 5);
    expect(at(48.5).pose).toBeCloseTo(poseWith(RESTING.standing, STANDING.idle / 4), 5);
    field.advance(1 / 60, 1);
    const firstFrame = at(40.5).sin;
    expect(firstFrame).toBeGreaterThan(0);
    expect(at(44.5).sin).toBeLessThan(0);
    expect(at(48.5).sin).toBe(0);
    field.advance(1 / 60, 10);
    expect(at(40.5).sin).toBeCloseTo(2 * firstFrame, 3);
    for (let frame = 0; frame < 300; frame++) field.advance(1 / 60, 1);
    const turned = at(40.5).sin;
    field.advance(1 / 60, 1);
    expect(at(40.5).sin).toBe(turned);
    drawnAs.pose[1] = DRAWN_POSE.cheer;
    field.advance(1 / 60, 1);
    expect(at(44.5).sin).toBeLessThan(0);
    expect(at(40.5).sin).toBeLessThan(turned);
    for (let frame = 0; frame < 30; frame++) field.advance(1 / 60, 1);
    expect(at(44.5).sin).toBeCloseTo(0, 5);
    field.dispose();
  });

  it('turns a wheelchair user stood about to the party, chair and all, talking ahead', () => {
    const party = facingParty();
    const crowd = crowdOf(2);
    const drawnAs: DrawnAs = createCast(2, []);
    for (const [person, x] of [40.5, 44.5].entries()) {
      drawnAs.shown[person] = SHOWN.placed;
      drawnAs.x[person] = x;
      drawnAs.pose[person] = RESTING.standing;
      drawnAs.mingles[person] = 1;
      drawnAs.party[person] = party - 1;
    }
    drawnAs.chair[0] = 1;
    const field = buildCrowdField({ crowd, models: MODELS, drawnAs, chair: MODELS[0]! });
    field.advance(1 / 60, 10);
    const user = meshes(field.group)
      .filter((mesh) => mesh.name.startsWith('crowd-'))
      .flatMap((mesh) =>
        Array.from({ length: mesh.count }, (_, slot) => ({
          x: positionOf(mesh, slot).x,
          sin: mesh.geometry.getAttribute('pose').getX(slot),
          pose: mesh.geometry.getAttribute('pose').getZ(slot),
        })),
      )
      .find((each) => each.x === 40.5)!;
    expect(user.sin).toBeGreaterThan(0);
    expect(user.pose).toBeCloseTo(poseWith(RESTING.sitting, TALK.ahead / 4), 5);
    field.dispose();
  });

  it('tells the shader who has time to kill in line, but not who sits or watches a game', () => {
    const crowd = crowdOf(3);
    const drawnAs: DrawnAs = createCast(3, []);
    drawnAs.lastWaiting.set([1, 1, 0]);
    drawnAs.shown[2] = SHOWN.placed;
    drawnAs.x[2] = 120.5;
    drawnAs.pose[2] = RESTING.standing;
    drawnAs.party[2] = 3;
    holdAt(crowd, 0, 40.5, 0, 3.5, 0);
    drawnAs.shown[1] = SHOWN.placed;
    drawnAs.x[1] = 80.5;
    drawnAs.pose[1] = RESTING.sitting;
    const field = buildCrowdField({ crowd, models: MODELS, drawnAs });
    const drawn = meshes(field.group).flatMap((mesh) =>
      Array.from({ length: mesh.count }, (_, slot) => ({
        x: positionOf(mesh, slot).x,
        pose: mesh.geometry.getAttribute('pose').getZ(slot),
      })),
    );
    const poseAt = (x: number) => drawn.find((each) => each.x === x)!.pose;
    expect(poseAt(40.5)).toBeCloseTo(poseWith(RESTING.standing, STANDING.idle / 4), 5);
    expect(poseAt(80.5)).toBe(RESTING.sitting);
    expect(poseAt(120.5)).toBe(RESTING.standing);
    field.dispose();
  });

  it('draws a wheelchair user rolling along as riding, and at rest as sitting', () => {
    const crowd = crowdOf(2);
    const drawnAs: DrawnAs = createCast(2, []);
    drawnAs.chair.set([1, 1]);
    drawnAs.shown[1] = SHOWN.placed;
    drawnAs.x[1] = 80.5;
    drawnAs.pose[1] = RESTING.standing;
    const field = buildCrowdField({ crowd, models: MODELS, drawnAs });
    const poses = meshes(field.group).flatMap((mesh) =>
      Array.from({ length: mesh.count }, (_, slot) =>
        mesh.geometry.getAttribute('pose').getZ(slot),
      ),
    );
    expect(poses.toSorted((a, b) => a - b)).toEqual([RESTING.sitting, DRAWN_POSE.ride]);
    field.dispose();
  });

  it('hands the shader every drawn pose, and how far into it a person is', () => {
    const codes = Object.values(DRAWN_POSE);
    const crowd = crowdOf(codes.length);
    const drawnAs = createCast(codes.length, []);
    for (const [person, code] of codes.entries()) {
      drawnAs.shown[person] = SHOWN.placed;
      drawnAs.x[person] = person;
      drawnAs.pose[person] = poseWith(code, person / codes.length);
    }
    const field = buildCrowdField({ crowd, models: MODELS, drawnAs });
    const drawn = meshes(field.group).flatMap((mesh) =>
      Array.from({ length: mesh.count }, (_, slot) => ({
        x: positionOf(mesh, slot).x,
        pose: mesh.geometry.getAttribute('pose').getZ(slot),
      })),
    );
    for (const [person, code] of codes.entries()) {
      const pose = drawn.find((each) => each.x === person)!.pose;
      expect(Math.floor(pose), `person ${person}`).toBe(code);
      expect(pose - code).toBeCloseTo(person / codes.length, 5);
    }
    field.dispose();
  });

  it('draws nobody hidden inside, and keeps drawing everybody after them', () => {
    const crowd = crowdOf(6);
    const drawnAs = createCast(6, []);
    drawnAs.shown[1] = SHOWN.hidden;
    drawnAs.shown[4] = SHOWN.hidden;
    const field = buildCrowdField({ crowd, models: MODELS, drawnAs });
    expect(field.drawnCount).toBe(4);
    const standing = meshes(field.group).flatMap((mesh) =>
      Array.from({ length: mesh.count }, (_, slot) => positionOf(mesh, slot)),
    );
    for (const person of [0, 2, 3, 5]) {
      const here = standing.some(
        (at) =>
          Math.abs(at.x - crowd.x[person]!) < 1e-3 && Math.abs(at.z - crowd.z[person]!) < 1e-3,
      );
      expect(here, `person ${person} was not drawn`).toBe(true);
    }
    field.dispose();
  });

  it('draws everybody as the crowd has them when nobody is cast', () => {
    const crowd = crowdOf(30);
    const plain = buildCrowdField({ crowd, models: MODELS });
    const cast = buildCrowdField({ crowd, models: MODELS, drawnAs: createCast(30, []) });
    for (const [index, mesh] of meshes(plain.group).entries()) {
      const other = meshes(cast.group)[index]!;
      expect(other.count).toBe(mesh.count);
      expect(Array.from(other.instanceMatrix.array)).toEqual(Array.from(mesh.instanceMatrix.array));
    }
    plain.dispose();
    cast.dispose();
  });
});

// One spectacle long under way, so the wave has reached everybody unless a test says otherwise.
function watching(kind: SpectacleKind, at: Partial<Spectacle>): Spectacles {
  const spectacles = spectaclesFor(2);
  Object.assign(claimSpectacle(spectacles, kind)!, { y: 0, strength: 1, age: 1_000, ...at });
  return spectacles;
}

// Everybody placed as given, facing +z, at z 3.5.
function placedAt(people: readonly { x: number; pose: number }[]): DrawnAs {
  const drawnAs: DrawnAs = createCast(people.length, []);
  for (const [person, { x, pose }] of people.entries()) {
    drawnAs.shown[person] = SHOWN.placed;
    drawnAs.x[person] = x;
    drawnAs.z[person] = 3.5;
    drawnAs.pose[person] = pose;
  }
  return drawnAs;
}

interface Drawn {
  readonly x: number;
  readonly sin: number;
  readonly cos: number;
  readonly pose: number;
  readonly yaw: number;
  readonly pitch: number;
}

const drawnOf = (group: { children: unknown[] }): Drawn[] =>
  meshes(group).flatMap((mesh) =>
    Array.from({ length: mesh.count }, (_, slot) => ({
      x: positionOf(mesh, slot).x,
      sin: poseOf(mesh).getX(slot),
      cos: poseOf(mesh).getY(slot),
      pose: poseOf(mesh).getZ(slot),
      yaw: mesh.geometry.getAttribute('gaze').getX(slot),
      pitch: mesh.geometry.getAttribute('gaze').getY(slot),
    })),
  );

const frames = (field: { advance(dt: number, scale: number): void }, count: number): void => {
  for (let frame = 0; frame < count; frame++) field.advance(1 / 60, 1);
};

describe('a crowd watching a spectacle', () => {
  it('draws everybody exactly as before while there is nothing to watch', () => {
    const plain = buildCrowdField({ crowd: crowdOf(30), models: MODELS });
    const watched = buildCrowdField({ crowd: crowdOf(30), models: MODELS });
    watched.watch(spectaclesFor(4));
    frames(plain, 30);
    frames(watched, 30);
    for (const [index, mesh] of meshes(plain.group).entries()) {
      const other = meshes(watched.group)[index]!;
      expect(Array.from(other.instanceMatrix.array)).toEqual(Array.from(mesh.instanceMatrix.array));
      expect(Array.from(poseOf(other).array)).toEqual(Array.from(poseOf(mesh).array));
      expect(Array.from(other.geometry.getAttribute('gaze').array).every((v) => v === 0)).toBe(
        true,
      );
    }
    plain.dispose();
    watched.dispose();
  });

  it('turns somebody standing to a burst in the sky, stood still, head tipped up', () => {
    const drawnAs = placedAt([{ x: 40.5, pose: RESTING.standing }]);
    const field = buildCrowdField({ crowd: crowdOf(1), models: MODELS, drawnAs });
    field.watch(watching('sky', { x: 80.5, y: 200, z: 3.5, strength: 0.5 }));
    frames(field, 90);
    const [person] = drawnOf(field.group);
    expect(person!.sin).toBeCloseTo(1, 3);
    expect(person!.pitch).toBeGreaterThan(0);
    expect(person!.pose).toBe(RESTING.standing);
    field.watch(null);
    frames(field, 90);
    const [after] = drawnOf(field.group);
    expect(after!.sin).toBeCloseTo(0, 5);
    expect(after!.pitch).toBeCloseTo(0, 5);
    field.dispose();
  });

  it('turns only a walker’s head, level, and draws them heading the way they walk', () => {
    const crowd = crowdOf(12);
    const field = buildCrowdField({ crowd, models: MODELS });
    field.watch(watching('sky', { x: 60, y: 200, z: 40 }));
    frames(field, 120);
    const walkers = drawnOf(field.group).filter((each) => each.pose === RESTING.none);
    expect(walkers.length).toBeGreaterThan(0);
    for (const walker of walkers) {
      const person = [...Array.from({ length: crowd.count }).keys()].find(
        (index) => restingOn(crowd, index) === RESTING.none && crowd.x[index] === walker.x,
      )!;
      expect(walker.sin).toBeCloseTo(Math.sin(crowd.heading[person]!), 5);
      expect(walker.cos).toBeCloseTo(Math.cos(crowd.heading[person]!), 5);
      expect(walker.yaw).not.toBe(0);
      expect(walker.pitch).toBe(0);
    }
    field.dispose();
  });

  it('turns a sitter no further than SEATED_TURN_LIMIT, and their head the rest', () => {
    const drawnAs = placedAt([{ x: 40.5, pose: RESTING.sitting }]);
    const field = buildCrowdField({ crowd: crowdOf(1), models: MODELS, drawnAs });
    field.watch(watching('sky', { x: 80.5, y: 200, z: 3.5 }));
    frames(field, 120);
    const [sitter] = drawnOf(field.group);
    expect(sitter!.sin).toBeCloseTo(Math.sin(SEATED_TURN_LIMIT), 3);
    expect(sitter!.yaw).toBeCloseTo(Math.PI / 2 - SEATED_TURN_LIMIT, 3);
    expect(sitter!.pose).toBeCloseTo(poseWith(RESTING.sitting, TALK.ahead / 4), 5);
    field.dispose();
  });

  it('reaches the near before the far, as a wave', () => {
    const drawnAs = placedAt([
      { x: 10.5, pose: RESTING.standing },
      { x: 120.5, pose: RESTING.standing },
    ]);
    const field = buildCrowdField({ crowd: crowdOf(2), models: MODELS, drawnAs });
    const spectacles = watching('sky', { x: 0.5, y: 200, z: 3.5, age: 0 });
    field.watch(spectacles);
    const at = (x: number) => drawnOf(field.group).find((each) => each.x === x)!;
    for (let frame = 0; frame < 60; frame++) {
      spectacles.items[0]!.age += 1 / 60;
      field.advance(1 / 60, 1);
    }
    expect(at(10.5).sin).toBeLessThan(0);
    expect(at(120.5).sin).toBe(0);
    for (let frame = 0; frame < 6 * 60; frame++) {
      spectacles.items[0]!.age += 1 / 60;
      field.advance(1 / 60, 1);
    }
    expect(at(120.5).sin).toBeLessThan(0);
    field.dispose();
  });

  it('leaves a show’s audience as the show draws it, and has it clap once the show is over', () => {
    const drawnAs = placedAt([{ x: 40.5, pose: DRAWN_POSE.cheer }]);
    const field = buildCrowdField({ crowd: crowdOf(1), models: MODELS, drawnAs });
    const spectacles = watching('stage', { x: 40.5, z: 13.5 });
    field.watch(spectacles);
    frames(field, 30);
    expect(drawnOf(field.group)[0]!.pose).toBe(DRAWN_POSE.cheer);
    expect(drawnOf(field.group)[0]!.sin).toBe(0);
    drawnAs.pose[0] = RESTING.standing;
    spectacles.items[0]!.clap = true;
    spectacles.items[0]!.age = Infinity;
    frames(field, 1);
    expect(drawnOf(field.group)[0]!.pose).toBe(DRAWN_POSE.clap);
    field.dispose();
  });

  it('has people at work look, but neither cheer nor clap', () => {
    const drawnAs = placedAt([{ x: 40.5, pose: RESTING.standing }]);
    const field = buildCrowdField({ crowd: crowdOf(1), models: MODELS, drawnAs, joinsIn: false });
    field.watch(watching('stage', { x: 40.5, z: 13.5, clap: true }));
    frames(field, 1);
    expect(drawnOf(field.group)[0]!.pose).toBe(RESTING.standing);
    field.dispose();
  });
});

const UMBRELLAS: readonly ModelGeometry[] = ['umbrella-coral', 'umbrella-sea', 'umbrella-sand'].map(
  (id) => personGeometry(id, 3),
);

const peopleMeshes = (group: { children: unknown[] }): InstancedMesh[] =>
  meshes(group).filter((mesh) => mesh.name.startsWith('crowd-'));

// A colour nobody in the crowd could carry gets no mesh at all, and counts as none held.
const umbrellaMeshes = (field: {
  group: { getObjectByName(name: string): unknown };
}): { count: number; getMatrixAt(slot: number, matrix: Matrix4): void }[] =>
  UMBRELLAS.map(
    (model) =>
      (field.group.getObjectByName(`${model.id}-lit`) as InstancedMesh | undefined) ?? {
        count: 0,
        getMatrixAt: () => {},
      },
  );

// Walkers share a path one tile wide, so a person is found by where they stand along it too.
const poseAt = (field: { group: { children: unknown[] } }, x: number, z: number): number => {
  for (const mesh of peopleMeshes(field.group)) {
    for (let slot = 0; slot < mesh.count; slot++) {
      const at = positionOf(mesh, slot);
      if (at.x === x && at.z === z) return poseOf(mesh).getZ(slot);
    }
  }
  return Number.NaN;
};

// The first people of each kind, so a test is not at the mercy of the dice.
const firstWearing = (wear: 'umbrella' | 'shielding', from = 0): number => {
  for (let person = from; ; person++) if (rainwearOf(person, false, false) === wear) return person;
};

describe('a crowd in the rain', () => {
  it('draws everybody exactly as before while it is dry, and after it has rained', () => {
    const plain = buildCrowdField({ crowd: crowdOf(30), models: MODELS });
    const dressed = buildCrowdField({ crowd: crowdOf(30), models: MODELS, umbrellas: UMBRELLAS });
    expect(umbrellaMeshes(dressed).map((mesh) => mesh.count)).toEqual([0, 0, 0]);
    frames(plain, 10);
    dressed.rain(true);
    frames(dressed, 5);
    dressed.rain(false);
    frames(dressed, 5);
    for (const [index, mesh] of peopleMeshes(plain.group).entries()) {
      const other = peopleMeshes(dressed.group)[index]!;
      expect(Array.from(other.instanceMatrix.array)).toEqual(Array.from(mesh.instanceMatrix.array));
      expect(Array.from(poseOf(other).array)).toEqual(Array.from(poseOf(mesh).array));
    }
    for (const mesh of umbrellaMeshes(dressed)) expect(mesh.count).toBe(0);
    expect(dressed.drawCalls).toBe(plain.drawCalls);
    plain.dispose();
    dressed.dispose();
  });

  it('puts an umbrella in a walker’s hand, and a hand over the head of the rest', () => {
    const count = firstWearing('shielding', firstWearing('umbrella') + 1) + 1;
    const crowd = crowdOf(count);
    const field = buildCrowdField({ crowd, models: MODELS, umbrellas: UMBRELLAS });
    field.rain(true);
    field.advance(0, 1);
    const umbrellas = umbrellaMeshes(field);
    let carried = 0;
    for (let person = 0; person < count; person++) {
      const x = crowd.x[person]!;
      const pose = poseAt(field, x, crowd.z[person]!);
      if (rainwearOf(person, false, false) === 'shielding') {
        expect(pose, `person ${person}`).toBeCloseTo(poseWith(RESTING.none, WALK.shielding / 4), 5);
        continue;
      }
      carried++;
      expect(pose, `person ${person}`).toBeCloseTo(poseWith(RESTING.none, WALK.umbrella / 4), 5);
      const heading = crowd.heading[person]!;
      const height = crowd.variant[person] === 0 ? ADULT_VOXELS : CHILD_VOXELS;
      const at = { x, y: crowd.y[person]!, z: crowd.z[person]! };
      const expected = canopyAt(at, height, Math.cos(heading), Math.sin(heading), { ...at });
      const mesh = umbrellas[umbrellaColourOf(person)]! as InstancedMesh;
      const held = Array.from({ length: mesh.count }, (_, slot) => positionOf(mesh, slot));
      expect(
        held.some(
          (each) => each.distanceTo(new Vector3(expected.x, expected.y, expected.z)) < 1e-4,
        ),
        `person ${person}`,
      ).toBe(true);
    }
    expect(umbrellas.reduce((total, mesh) => total + mesh.count, 0)).toBe(carried);
    expect(carried).toBeGreaterThan(0);
    field.dispose();
  });

  it('gives somebody seated or in a wheelchair nothing, and somebody standing an umbrella', () => {
    const person = firstWearing('umbrella');
    const people = Array.from({ length: person + 1 }, (_, each) => ({
      x: 10 * each + 0.5,
      pose: RESTING.sitting as number,
    }));
    const drawnAs = placedAt(people);
    const field = buildCrowdField({
      crowd: crowdOf(person + 1),
      models: MODELS,
      drawnAs,
      chair: MODELS[0]!,
      umbrellas: UMBRELLAS,
    });
    field.rain(true);
    field.advance(0, 1);
    expect(umbrellaMeshes(field).every((mesh) => mesh.count === 0)).toBe(true);
    drawnAs.pose[person] = RESTING.standing;
    drawnAs.chair[person] = 1;
    field.touch();
    field.advance(0, 1);
    expect(umbrellaMeshes(field).every((mesh) => mesh.count === 0)).toBe(true);
    drawnAs.chair[person] = 0;
    field.touch();
    field.advance(0, 1);
    expect(umbrellaMeshes(field)[umbrellaColourOf(person)]!.count).toBe(1);
    const pose = drawnOf({ children: peopleMeshes(field.group) }).find(
      (each) => each.x === people[person]!.x,
    )!.pose;
    expect(pose).toBeCloseTo(poseWith(RESTING.standing, STANDING.umbrella / 4), 5);
    field.dispose();
  });

  it('draws somebody shielding when their colour has no room left', () => {
    let person = firstWearing('umbrella');
    while (umbrellaColourOf(person) === 0) person = firstWearing('umbrella', person + 1);
    const colour = umbrellaColourOf(person);
    const others = UMBRELLAS.slice(0, colour);
    const field = buildCrowdField({
      crowd: crowdOf(person + 1),
      models: MODELS,
      umbrellas: others,
    });
    field.rain(true);
    field.advance(0, 1);
    const pose = poseAt(field, field.crowd.x[person]!, field.crowd.z[person]!);
    expect(pose).toBeCloseTo(poseWith(RESTING.none, WALK.shielding / 4), 5);
    field.dispose();
  });

  it('tips the umbrellas about in a storm, but not in rain', () => {
    const person = firstWearing('umbrella');
    const field = buildCrowdField({
      crowd: crowdOf(person + 1),
      models: MODELS,
      umbrellas: UMBRELLAS,
    });
    const mesh = umbrellaMeshes(field)[umbrellaColourOf(person)]!;
    const pole = (): number => {
      const matrix = new Matrix4();
      mesh.getMatrixAt(0, matrix);
      return new Vector3(0, 1, 0).transformDirection(matrix).y;
    };
    field.rain(true);
    field.advance(1 / 60, 1);
    expect(pole()).toBeCloseTo(1, 6);
    field.rain(true, true);
    const tips = Array.from({ length: 20 }, () => {
      field.advance(1 / 10, 1);
      return pole();
    });
    expect(Math.min(...tips)).toBeLessThan(0.999);
    field.dispose();
  });
});

const SUITCASES = ['suitcase-slate', 'suitcase-teak', 'suitcase-sea'].map((id) =>
  personGeometry(id, 3),
);
const BACKPACKS = ['backpack-amber', 'backpack-leaf'].map((id) => personGeometry(id, 2));

const CART = personGeometry('luggage-cart', 5);
const EMPTY_CART = personGeometry('luggage-cart-empty', 5);

const bagsFor = (carries: (person: number) => Carrying | null | boolean): LuggageModels => ({
  suitcases: SUITCASES,
  backpacks: BACKPACKS,
  cart: CART,
  carries: (person) => {
    const carrying = carries(person);
    if (carrying === true) return 'bags';
    return carrying === false ? null : carrying;
  },
});

const bagMeshes = (field: { group: { getObjectByName(name: string): unknown } }): InstancedMesh[] =>
  [...SUITCASES, ...BACKPACKS].flatMap((model) => {
    const mesh = field.group.getObjectByName(`${model.id}-lit`) as InstancedMesh | undefined;
    return mesh ? [mesh] : [];
  });

const bagsHeld = (field: { group: { getObjectByName(name: string): unknown } }): number =>
  bagMeshes(field).reduce((total, mesh) => total + mesh.count, 0);

const firstWith = (bag: 'suitcase' | 'backpack', from = 0): number => {
  for (let person = from; ; person++) if (bagOf(person) === bag) return person;
};

describe('a crowd with luggage', () => {
  it('draws everybody exactly as before while nobody has their bags in hand', () => {
    const plain = buildCrowdField({ crowd: crowdOf(30), models: MODELS });
    const packed = buildCrowdField({
      crowd: crowdOf(30),
      models: MODELS,
      luggage: bagsFor(() => false),
    });
    frames(plain, 5);
    frames(packed, 5);
    for (const [index, mesh] of peopleMeshes(plain.group).entries()) {
      const other = peopleMeshes(packed.group)[index]!;
      expect(Array.from(poseOf(other).array)).toEqual(Array.from(poseOf(mesh).array));
    }
    expect(bagsHeld(packed)).toBe(0);
    expect(packed.drawCalls).toBe(plain.drawCalls);
    plain.dispose();
    packed.dispose();
  });

  it('has a walker haul a suitcase with its grip in the hand, and wear a backpack', () => {
    const count = Math.max(firstWith('suitcase'), firstWith('backpack')) + 1;
    const crowd = crowdOf(count);
    const field = buildCrowdField({ crowd, models: MODELS, luggage: bagsFor(() => true) });
    field.advance(0, 1);
    expect(bagsHeld(field)).toBe(count);
    const suitcase = firstWith('suitcase');
    const pose = poseAt(field, crowd.x[suitcase]!, crowd.z[suitcase]!);
    expect(Math.floor(pose)).toBe(DRAWN_POSE.haul);
    const backpacker = firstWith('backpack');
    expect(poseAt(field, crowd.x[backpacker]!, crowd.z[backpacker]!)).toBe(RESTING.none);

    const heading = crowd.heading[suitcase]!;
    const height = crowd.variant[suitcase] === 0 ? ADULT_VOXELS : CHILD_VOXELS;
    const at = { x: crowd.x[suitcase]!, y: crowd.y[suitcase]!, z: crowd.z[suitcase]! };
    const placed = trailedAt(at, height, Math.cos(heading), Math.sin(heading), {
      ...at,
      tilt: 0,
    });
    const mesh = field.group.getObjectByName(
      `${SUITCASES[bagColourOf(suitcase)]!.id}-lit`,
    ) as InstancedMesh;
    const turn = new Matrix4();
    const found = Array.from({ length: mesh.count }, (_, slot) => {
      mesh.getMatrixAt(slot, turn);
      return { at: new Vector3().setFromMatrixPosition(turn), up: new Vector3(0, 1, 0) };
    }).find((each) => each.at.distanceTo(new Vector3(placed.x, placed.y, placed.z)) < 1e-4);
    expect(found).toBeDefined();
    const elements: number[] = [];
    tippedTurn(Math.cos(heading), Math.sin(heading), placed.tilt, elements);
    expect(found!.up.transformDirection(turn).y).toBeCloseTo(elements[4]!, 5);
    field.dispose();
  });

  it('shields the head in the rain with a hand on the suitcase, and keeps the haul', () => {
    let person = firstWith('suitcase');
    while (rainwearOf(person, false, false) !== 'umbrella')
      person = firstWith('suitcase', person + 1);
    const field = buildCrowdField({
      crowd: crowdOf(person + 1),
      models: MODELS,
      umbrellas: UMBRELLAS,
      luggage: bagsFor((each) => each === person),
    });
    field.rain(true);
    field.advance(0, 1);
    expect(umbrellaMeshes(field)[umbrellaColourOf(person)]!.count).toBe(
      [...Array(person).keys()].filter(
        (each) =>
          rainwearOf(each, false, false) === 'umbrella' &&
          umbrellaColourOf(each) === umbrellaColourOf(person),
      ).length,
    );
    const pose = poseAt(field, field.crowd.x[person]!, field.crowd.z[person]!);
    expect(pose).toBeCloseTo(poseWith(DRAWN_POSE.haul, WALK.shielding / 4), 5);
    field.dispose();
  });

  it('sets the bags down beside somebody seated, and carries none for a wheelchair user', () => {
    const person = firstWith('suitcase');
    const people = Array.from({ length: person + 1 }, (_, each) => ({
      x: 10 * each + 0.5,
      pose: RESTING.sitting as number,
    }));
    const drawnAs = placedAt(people);
    const field = buildCrowdField({
      crowd: crowdOf(person + 1),
      models: MODELS,
      drawnAs,
      chair: MODELS[0]!,
      luggage: bagsFor((each) => each === person),
    });
    field.advance(0, 1);
    expect(bagsHeld(field)).toBe(1);
    const sat = drawnOf({ children: peopleMeshes(field.group) }).find(
      (each) => each.x === people[person]!.x,
    )!;
    expect(Math.floor(sat.pose)).toBe(RESTING.sitting);
    drawnAs.chair[person] = 1;
    field.touch();
    field.advance(0, 1);
    expect(bagsHeld(field)).toBe(0);
    field.dispose();
  });

  it('has a cart pushed in front with both hands, and draws nothing on the rest of its party', () => {
    const pusher = firstWith('suitcase');
    const loaded = firstWith('suitcase', pusher + 1);
    const crowd = crowdOf(loaded + 1);
    const field = buildCrowdField({
      crowd,
      models: MODELS,
      umbrellas: UMBRELLAS,
      luggage: bagsFor((each) => (each === pusher ? 'cart' : null)),
    });
    field.rain(true);
    field.advance(0, 1);
    const cart = field.group.getObjectByName('luggage-cart-lit') as InstancedMesh;
    expect(cart.count).toBe(1);
    expect(bagsHeld(field), 'a bag drawn besides the cart').toBe(0);
    const at = { x: crowd.x[pusher]!, y: crowd.y[pusher]!, z: crowd.z[pusher]! };
    const heading = crowd.heading[pusher]!;
    const expected = pushedAt(at, Math.cos(heading), Math.sin(heading), { ...at, tilt: 0 });
    expect(
      positionOf(cart, 0).distanceTo(new Vector3(expected.x, expected.y, expected.z)),
    ).toBeLessThan(1e-4);
    expect(poseAt(field, at.x, at.z)).toBe(DRAWN_POSE.push);
    field.dispose();
  });

  it('draws a cart left at a door where its pusher stopped, until it is let go', () => {
    let parked = [{ x: 4, y: 1, z: 6, heading: 0.5, until: 180, stand: 'stand' }];
    const field = buildCrowdField({
      crowd: crowdOf(5),
      models: MODELS,
      luggage: { ...bagsFor(() => null), parked: () => parked },
    });
    field.advance(0, 1);
    const cart = field.group.getObjectByName('luggage-cart-lit') as InstancedMesh;
    expect(cart.count).toBe(1);
    const expected = pushedAt(parked[0]!, Math.cos(0.5), Math.sin(0.5), {
      x: 0,
      y: 0,
      z: 0,
      tilt: 0,
    });
    expect(
      positionOf(cart, 0).distanceTo(new Vector3(expected.x, expected.y, expected.z)),
    ).toBeLessThan(1e-4);
    parked = [];
    field.touch();
    field.advance(0, 1);
    expect(cart.count).toBe(0);
    field.dispose();
  });

  it('draws a stand’s carts in their bays, emptying from the first as carts go out', () => {
    const bays = [0, 1, 2].map((each) => ({ x: 10 * each, y: 1, z: 3, heading: 0 }));
    const stand = { key: 'stand', x: 10, z: 3, bays };
    let free = 3;
    const field = buildCrowdField({
      crowd: crowdOf(5),
      models: MODELS,
      luggage: {
        ...bagsFor(() => null),
        emptyCart: EMPTY_CART,
        stands: () => [stand],
        freeAt: () => free,
      },
    });
    field.advance(0, 1);
    const empty = field.group.getObjectByName('luggage-cart-empty-lit') as InstancedMesh;
    expect(empty.count).toBe(3);
    free = 1;
    field.touch();
    field.advance(0, 1);
    expect(empty.count).toBe(1);
    expect(positionOf(empty, 0).distanceTo(new Vector3(20, 1, 3))).toBeLessThan(1e-4);
    expect((field.group.getObjectByName('luggage-cart-lit') as InstancedMesh).count).toBe(0);
    field.dispose();
  });
});

const TOOL_MODELS = {
  broom: personGeometry('broom', 6),
  hammer: personGeometry('hammer', 3),
  toolbox: personGeometry('toolbox', 2),
  binoculars: personGeometry('binoculars', 1),
} as const;

const toolsFor = (toolOfPerson: ToolModels['toolOf']): ToolModels => ({
  models: TOOL_MODELS,
  toolOf: toolOfPerson,
});

const toolMesh = (field: { group: { getObjectByName(name: string): unknown } }, id: string) =>
  field.group.getObjectByName(`${id}-lit`) as InstancedMesh;

const toolsHeld = (field: { group: { getObjectByName(name: string): unknown } }): number =>
  Object.values(TOOL_MODELS).reduce((total, model) => total + toolMesh(field, model.id).count, 0);

function heldAt(
  tool: Tool,
  person: { x: number; y: number; z: number },
  heading: number,
  pose: number,
) {
  const out: Held = { x: 0, y: 0, z: 0, tilt: 0 };
  const figure = { ...person, height: ADULT_VOXELS };
  toolAt(tool, figure, Math.cos(heading), Math.sin(heading), pose, out);
  return new Vector3(out.x, out.y, out.z);
}

describe('a staff crowd with tools', () => {
  it('draws everybody exactly as before while nobody has a tool', () => {
    const plain = buildCrowdField({ crowd: crowdOf(20), models: MODELS });
    const kitted = buildCrowdField({
      crowd: crowdOf(20),
      models: MODELS,
      tools: toolsFor(() => null),
    });
    frames(plain, 5);
    frames(kitted, 5);
    for (const [index, mesh] of peopleMeshes(plain.group).entries()) {
      const other = peopleMeshes(kitted.group)[index]!;
      expect(Array.from(poseOf(other).array)).toEqual(Array.from(poseOf(mesh).array));
    }
    expect(toolsHeld(kitted)).toBe(0);
    expect(kitted.drawCalls).toBe(plain.drawCalls);
    plain.dispose();
    kitted.dispose();
  });

  it('puts a broom in a sweeping cleaner’s hands, and nothing in an animator’s', () => {
    const sweep = poseWith(DRAWN_POSE.sweep, 0.3);
    const drawnAs = placedAt([
      { x: 0.5, pose: sweep },
      { x: 10.5, pose: DRAWN_POSE.cheer },
    ]);
    const crowd = crowdOf(2);
    crowd.variant.fill(0);
    const field = buildCrowdField({
      crowd,
      models: MODELS,
      drawnAs,
      tools: toolsFor((person, walking) =>
        toolOf(
          person === 0 ? WORK.sweep : WORK.show,
          walking,
          person === 0 ? 'cleaner' : 'animator',
        ),
      ),
    });
    field.advance(0, 1);
    const broom = toolMesh(field, 'broom');
    expect(broom.count).toBe(1);
    expect(toolsHeld(field)).toBe(1);
    const want = heldAt('broom', { x: 0.5, y: 0, z: 3.5 }, 0, sweep);
    expect(positionOf(broom, 0).distanceTo(want)).toBeLessThan(1e-4);
    expect(poseAt(field, 0.5, 3.5)).toBeCloseTo(sweep, 5);
    field.dispose();
  });

  it('has a walking mechanic haul the toolbox at the suitcase grip', () => {
    const crowd = crowdOf(1);
    crowd.variant.fill(0);
    const field = buildCrowdField({
      crowd,
      models: MODELS,
      tools: toolsFor((_, walking) => toolOf(WORK.none, walking, 'mechanic')),
    });
    field.advance(0, 1);
    const pose = poseAt(field, crowd.x[0]!, crowd.z[0]!);
    expect(Math.floor(pose)).toBe(DRAWN_POSE.haul);
    const toolbox = toolMesh(field, 'toolbox');
    expect(toolbox.count).toBe(1);
    const at = { x: crowd.x[0]!, y: crowd.y[0]!, z: crowd.z[0]! };
    const want = heldAt('toolbox', at, crowd.heading[0]!, pose);
    expect(positionOf(toolbox, 0).distanceTo(want)).toBeLessThan(1e-4);
    field.dispose();
  });

  it('has a mechanic at work hammer with the toolbox down beside them', () => {
    const drawnAs = placedAt([{ x: 0.5, pose: poseWith(DRAWN_POSE.strike, 0.5) }]);
    const crowd = crowdOf(1);
    const field = buildCrowdField({
      crowd,
      models: MODELS,
      drawnAs,
      tools: toolsFor((_, walking) => toolOf(WORK.mend, walking, 'mechanic')),
    });
    field.advance(0, 1);
    expect(toolMesh(field, 'hammer').count).toBe(1);
    expect(toolMesh(field, 'toolbox').count).toBe(1);
    field.dispose();
  });
});
