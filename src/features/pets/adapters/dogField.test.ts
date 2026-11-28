import { describe, expect, it } from 'vitest';
import { BufferAttribute, BufferGeometry, type InstancedMesh } from 'three/webgpu';
import { DOG_IDS, LEAD_SOURCE } from '../../../../voxel-gen/props/dog.ts';
import { NOT_DRAWN, type DrawnPeople } from '../../crowd/adapters/crowdField';
import { RESTING } from '../../crowd/domain/crowd';
import { walkNetworkFor } from '../../crowd/domain/walkNetwork';
import { createGuests } from '../../guests/domain/guests';
import type { ModelGeometry } from '../../rendering/adapters/voxelMeshBuilder';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import { LEAD_SEGMENTS } from '../domain/lead';
import { walksDog } from '../domain/owners';
import { buildDogField } from './dogField';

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

const guests = createGuests({
  count: 300,
  homes: [{ key: 'hotel#0', id: 'hotel', label: 'Hotel', beds: 1000 }],
  variants: 4,
  childVariant: 3,
  seed: 4,
});

const walkers = Array.from({ length: guests.count }, (_, person) => person).filter((person) =>
  walksDog(guests, person),
);

function peopleAt(code: number): DrawnPeople & { code: Uint8Array } {
  const count = guests.count;
  return {
    count,
    x: Float32Array.from({ length: count }, (_, person) => person * 40),
    y: new Float32Array(count).fill(2),
    z: new Float32Array(count),
    heading: new Float32Array(count),
    code: new Uint8Array(count).fill(code),
  };
}

const NO_PATHS = {
  network: walkNetworkFor({ paved: [], levelOf: () => 0, shore: null, tilesX: 1 }),
  inVenue: () => false,
};

const fieldOf = () =>
  buildDogField({
    models: DOG_IDS.map(boxGeometry),
    lead: boxGeometry(LEAD_SOURCE.id),
    capacity: guests.count,
  });

const drawnIn = (field: ReturnType<typeof fieldOf>, name: string): number =>
  field.group.getObjectsByProperty('name', name).reduce((total, object) => {
    const mesh = object as unknown as InstancedMesh;
    return total + (mesh.isInstancedMesh ? mesh.count : 0);
  }, 0);

const dogsDrawn = (field: ReturnType<typeof fieldOf>): number =>
  DOG_IDS.reduce((total, id) => total + drawnIn(field, `${id}-lit`), 0);

describe('the dog field', () => {
  it('draws a dog and a lead for every owner out walking', () => {
    expect(walkers.length).toBeGreaterThan(0);
    const field = fieldOf();
    field.advance(0.1, peopleAt(RESTING.none), guests, NO_PATHS);
    expect(dogsDrawn(field)).toBe(walkers.length);
    expect(drawnIn(field, `${LEAD_SOURCE.id}-lit`)).toBe(walkers.length * LEAD_SEGMENTS);
    expect(field.walkers.count).toBe(walkers.length);
    field.dispose();
  });

  it('leaves the lead off by a seated owner, and draws no dog for nobody drawn', () => {
    const field = fieldOf();
    field.advance(0.1, peopleAt(RESTING.sitting), guests, NO_PATHS);
    expect(dogsDrawn(field)).toBe(walkers.length);
    expect(drawnIn(field, `${LEAD_SOURCE.id}-lit`)).toBe(0);
    const hidden = fieldOf();
    hidden.advance(0.1, peopleAt(NOT_DRAWN), guests, NO_PATHS);
    expect(dogsDrawn(hidden)).toBe(0);
    expect(hidden.walkers.count).toBe(0);
    field.dispose();
    hidden.dispose();
  });

  it('keeps the dog of an owner inside a venue waiting outside, off the lead, until they go home', () => {
    const field = fieldOf();
    field.advance(0.1, peopleAt(RESTING.none), guests, NO_PATHS);
    const inside = { ...NO_PATHS, inVenue: () => true };
    for (let frame = 0; frame < 100; frame++) {
      field.advance(10, peopleAt(NOT_DRAWN), guests, inside);
    }
    expect(dogsDrawn(field)).toBe(walkers.length);
    expect(drawnIn(field, `${LEAD_SOURCE.id}-lit`)).toBe(0);
    field.advance(10, peopleAt(NOT_DRAWN), guests, NO_PATHS);
    expect(dogsDrawn(field)).toBe(0);
    field.dispose();
  });

  it('sends a stopped owner’s dog over to somebody petting it', () => {
    const field = fieldOf();
    const people = peopleAt(RESTING.standing);
    const owner = walkers[0]!;
    const petter = owner === 0 ? 1 : 0;
    people.x[petter] = people.x[owner]!;
    people.z[petter] = 16;
    people.heading[petter] = Math.PI;
    people.code[petter] = DRAWN_POSE.pet;
    for (let frame = 0; frame < 200; frame++) field.advance(0.1, people, guests, NO_PATHS);
    const greets = Array.from({ length: field.walkers.count }, (_, dog) => dog).some(
      (dog) =>
        Math.abs(field.walkers.x[dog]! - people.x[owner]!) < 0.5 &&
        Math.abs(field.walkers.z[dog]! - 13.5) < 0.5,
    );
    expect(greets).toBe(true);
    field.dispose();
  });
});
