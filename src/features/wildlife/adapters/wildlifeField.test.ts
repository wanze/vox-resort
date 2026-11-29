import { describe, expect, it } from 'vitest';
import {
  BufferAttribute,
  BufferGeometry,
  Matrix4,
  Vector3,
  type InstancedMesh,
} from 'three/webgpu';
import { CAT_IDS } from '../../../../voxel-gen/props/cat.ts';
import { walkNetworkFor } from '../../crowd/domain/walkNetwork';
import type { ModelGeometry } from '../../rendering/adapters/voxelMeshBuilder';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import { CAT_STATE as CAT } from '../domain/colony';
import { FRAME, isGrounded, SPECIES, STATE } from '../domain/flock';
import { NO_SPOTS, spotsOf, type Spots } from '../domain/spots';
import { buildWildlifeField, type WildlifeSpots, type WildlifeWorld } from './wildlifeField';

const IDS = [
  'gull-glide',
  'gull-flap',
  'gull-stand',
  'pigeon-glide',
  'pigeon-flap',
  'pigeon-stand',
];

function boxGeometry(id: string): ModelGeometry {
  const corners: number[] = [];
  for (const x of [-1, 1]) {
    for (const y of [0, 1]) {
      for (const z of [-1, 1]) corners.push(x, y, z);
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

const MODELS = IDS.map(boxGeometry);

const row = (tiles: number, tileZ: number, y: number): Spots =>
  spotsOf(Array.from({ length: tiles }, (_, tileX) => ({ tileX, tileZ, y })));

const SPOTS: WildlifeSpots = {
  beach: row(12, 4, 1.5),
  sea: row(12, 8, 0.1),
  plazas: row(6, 0, 2),
  roofs: NO_SPOTS,
};

const NOON: WildlifeWorld = { time: 0.5, weather: 'clear', fireworks: false, people: () => [] };

const meshOf = (field: { group: { getObjectByName(name: string): unknown } }, id: string) =>
  field.group.getObjectByName(`${id}-lit`) as InstancedMesh;

const countOf = (field: Parameters<typeof meshOf>[0], id: string): number =>
  meshOf(field, id).count;

describe('the wildlife field', () => {
  it('puts a standing gull into the standing field and a gliding one into the gliding field', () => {
    const field = buildWildlifeField({ models: MODELS, spots: SPOTS, seed: 4 });
    field.advance(0.01, NOON);
    const { flock } = field;
    let standing = 0;
    let gliding = 0;
    for (let bird = 0; bird < flock.count; bird++) {
      if (flock.species[bird] !== SPECIES.gull) continue;
      if (isGrounded(flock.state[bird]!)) standing++;
      else if (flock.state[bird] === STATE.soar) gliding++;
    }
    expect(standing).toBeGreaterThan(0);
    expect(gliding).toBeGreaterThan(0);
    expect(countOf(field, 'gull-stand')).toBe(standing);
    expect(countOf(field, 'gull-glide') + countOf(field, 'gull-flap')).toBe(gliding);
    field.dispose();
  });

  it('draws each bird where it is', () => {
    const field = buildWildlifeField({ models: MODELS, spots: SPOTS, seed: 4 });
    field.advance(0.01, NOON);
    const { flock } = field;
    const bird = Array.from(flock.state).findIndex(
      (state, at) => isGrounded(state) && flock.species[at] === SPECIES.pigeon,
    );
    const mesh = meshOf(field, 'pigeon-stand');
    const at = new Vector3();
    const found = Array.from({ length: mesh.count }, (_, slot) => {
      const matrix = new Matrix4();
      mesh.getMatrixAt(slot, matrix);
      return at.setFromMatrixPosition(matrix).clone();
    }).some((each) => each.x === flock.x[bird] && each.z === flock.z[bird]);
    expect(found).toBe(true);
    field.dispose();
  });

  it('leaves the gull fields empty without a shore, and costs no draw call for them', () => {
    const field = buildWildlifeField({
      models: MODELS,
      spots: { ...SPOTS, beach: NO_SPOTS, sea: NO_SPOTS },
      seed: 4,
    });
    for (let step = 0; step < 20; step++) field.advance(0.1, NOON);
    for (const id of IDS.slice(0, 3)) expect(countOf(field, id)).toBe(0);
    expect(countOf(field, IDS[FRAME.stand + 3]!)).toBeGreaterThan(0);
    expect(field.drawCalls).toBeLessThanOrEqual(3);
    field.dispose();
  });

  it('draws nothing by night', () => {
    const field = buildWildlifeField({ models: MODELS, spots: SPOTS, seed: 4 });
    field.advance(0.1, { ...NOON, time: 0 });
    expect(field.drawCalls).toBe(0);
    expect(field.triangleCount).toBe(0);
    field.dispose();
  });

  it('scatters the birds people come near, reading where they are only now and then', () => {
    const field = buildWildlifeField({ models: MODELS, spots: SPOTS, seed: 4 });
    field.advance(0.01, NOON);
    const { flock } = field;
    const bird = Array.from(flock.state).findIndex(isGrounded);
    let reads = 0;
    const near: WildlifeWorld = {
      ...NOON,
      people: () => {
        reads++;
        return [{ count: 1, x: [flock.x[bird]!], z: [flock.z[bird]!] }];
      },
    };
    for (let step = 0; step < 10; step++) field.advance(0.05, near);
    expect(flock.state[bird]).toBe(STATE.flee);
    expect(reads).toBe(2);
    field.dispose();
  });

  describe('the cats', () => {
    const CAT_MODELS = CAT_IDS.map(boxGeometry);
    const network = walkNetworkFor({
      paved: Array.from({ length: 6 }, (_, tileX) => ({ tileX, tileZ: 0, y: 0 })),
      levelOf: () => 0,
      shore: null,
      tilesX: 10,
    });
    const NIGHT_WITHOUT_PATHS: WildlifeWorld = { ...NOON, time: 0 };
    const MIDNIGHT: WildlifeWorld = { ...NIGHT_WITHOUT_PATHS, network };
    const catsDrawn = (field: Parameters<typeof meshOf>[0]): number =>
      CAT_IDS.reduce((total, id) => total + countOf(field, id), 0);

    it('draws the colony by night, and none of it without paths to walk', () => {
      const field = buildWildlifeField({ models: MODELS, spots: SPOTS, seed: 4, cats: CAT_MODELS });
      field.advance(0.1, MIDNIGHT);
      expect(catsDrawn(field)).toBeGreaterThan(0);
      expect(catsDrawn(field)).toBe(
        field.colony.state.filter((state) => state !== CAT.away).length,
      );
      const pathless = buildWildlifeField({
        models: MODELS,
        spots: SPOTS,
        seed: 4,
        cats: CAT_MODELS,
      });
      pathless.advance(0.1, NIGHT_WITHOUT_PATHS);
      expect(catsDrawn(pathless)).toBe(0);
      field.dispose();
      pathless.dispose();
    });

    it('brings a claimed cat to a guest drawn bowing where the claim said', () => {
      const field = buildWildlifeField({ models: MODELS, spots: SPOTS, seed: 4, cats: CAT_MODELS });
      field.advance(0.1, MIDNIGHT);
      const { colony } = field;
      const cat = Array.from(colony.state).findIndex((state) => state !== CAT.away);
      colony.state[cat] = CAT.sit;
      colony.timer[cat] = 1000;
      const seen = field.cats.sittingNear(colony.x[cat]!, colony.z[cat]!, 1);
      expect(seen?.cat).toBe(cat);
      const x = colony.x[cat]! + (colony.x[cat]! < 48 ? 5 : -5);
      const z = colony.z[cat]!;
      field.cats.claim(cat, x, z, true);
      const bowing: WildlifeWorld = {
        ...MIDNIGHT,
        posers: { count: 1, x: [x], z: [z], code: [DRAWN_POSE.pet] },
      };
      for (let step = 0; step < 30; step++) field.advance(0.1, bowing);
      expect(colony.state[cat]).toBe(CAT.petted);
      field.dispose();
    });
  });
});
