import { describe, expect, it } from 'vitest';
import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { walkNetworkFor, type PavedTile } from '../../crowd/domain/walkNetwork';
import { isBeach, isWater, shoreFor } from '../../layout/domain/shoreline';
import type { Venue } from '../../sim/domain/venues';
import {
  attract,
  beachSpots,
  FOOD_REACH,
  LITTER_PULL,
  pickSpot,
  pickSpotNear,
  plazaSpots,
  roofSpots,
  SEA_REACH,
  seaSpots,
  spotAt,
  spotsOf,
} from './spots';

const shore = shoreFor({
  tilesX: 8,
  tilesZ: 20,
  shore: { inset: 8, beach: 3, wave: 0, seed: 1 },
});

const tileOf = (at: number): number => Math.floor(at / TILE_VOXELS);

const venue = (over: Partial<Venue>): Venue =>
  ({
    key: 'v',
    id: 'cafe',
    label: 'Café',
    role: 'food',
    satisfies: [{ need: 'hunger', amount: 1 }],
    capacity: 4,
    dwellSeconds: { min: 1, max: 2 },
    x: 0,
    z: 0,
    tileX: 0,
    tileZ: 0,
    tilesX: 1,
    tilesZ: 1,
    doors: [],
    ...over,
  }) as Venue;

describe('the beach a gull lands on', () => {
  it('is the free sand inside the span, at tile centres on the sand', () => {
    const spots = beachSpots(shore, { from: 2, to: 6 }, (tileX) => tileX !== 3);
    expect(spots.count).toBe(3 * 3);
    for (let spot = 0; spot < spots.count; spot++) {
      const tileX = tileOf(spots.x[spot]!);
      expect(isBeach(shore, tileX, tileOf(spots.z[spot]!))).toBe(true);
      expect(tileX >= 2 && tileX < 6 && tileX !== 3).toBe(true);
      expect(spots.x[spot]! % TILE_VOXELS).toBe(TILE_VOXELS / 2);
    }
  });

  it('is nowhere without a shore', () => {
    expect(beachSpots(null, { from: 0, to: 8 }, () => true).count).toBe(0);
    expect(seaSpots(null, { from: 0, to: 8 }).count).toBe(0);
  });
});

describe('the sea a gull circles over', () => {
  it('is the water near the waterline inside the span', () => {
    const spots = seaSpots(shore, { from: 0, to: 4 });
    expect(spots.count).toBe(4 * SEA_REACH);
    for (let spot = 0; spot < spots.count; spot++) {
      expect(isWater(shore, tileOf(spots.x[spot]!), tileOf(spots.z[spot]!))).toBe(true);
    }
  });
});

describe('the plazas pigeons work', () => {
  const paved: PavedTile[] = Array.from({ length: 12 }, (_, tileX) => ({ tileX, tileZ: 0, y: 2 }));
  const network = walkNetworkFor({ paved, levelOf: () => 2, shore: null, tilesX: 12 });

  it('are the paved tiles within reach of a food or drink venue, once each', () => {
    const spots = plazaSpots(network, [venue({ tileX: 0, tileZ: 1, tilesX: 2 })]);
    const tiles = Array.from(spots.x, tileOf).toSorted((a, b) => a - b);
    expect(tiles).toEqual(Array.from({ length: 2 + FOOD_REACH }, (_, tileX) => tileX));
    expect(spots.y[0]).toBe(network.nodes[0]!.y);
  });

  it('are nowhere without a venue that feeds', () => {
    const shop = venue({ satisfies: [{ need: 'fun', amount: 1 }] });
    expect(plazaSpots(network, [shop]).count).toBe(0);
    expect(plazaSpots(network, []).count).toBe(0);
  });
});

const perchesOf = (id: string) => (id === 'hut' ? [3.5, 20, 9.5] : undefined);

describe('the roofs birds perch on', () => {
  const placed = { id: 'hut', x: 32, y: 4, z: 64, width: 32, depth: 16, rotation: 0 as const };

  it('are the model’s perches where the placement stands, turned with it, and nowhere to scatter', () => {
    const flat = roofSpots([placed], perchesOf);
    expect([flat.x[0], flat.y[0], flat.z[0]]).toEqual([35.5, 24, 73.5]);
    expect(flat.scatter).toBe(0);
    // A quarter turn stands the 16 by 32 model's x along z.
    const turned = roofSpots([{ ...placed, width: 16, depth: 32, rotation: 1 }], perchesOf);
    expect([turned.x[0], turned.z[0]]).toEqual([32 + 9.5, 64 + 32 - 3.5]);
    expect(spotAt(turned, turned.x[0]!, turned.z[0]!)).toBe(0);
  });

  it('are none on a model birds keep off', () => {
    expect(roofSpots([{ ...placed, id: 'lamp' }], perchesOf).count).toBe(0);
  });
});

const twoSpots = (): ReturnType<typeof spotsOf> =>
  spotsOf([
    { tileX: 0, tileZ: 0, y: 0 },
    { tileX: 1, tileZ: 0, y: 0 },
  ]);

describe('litter on a spot', () => {
  it('weighs the spot by the pieces on its tile', () => {
    const weighed = twoSpots();
    attract(weighed, [
      { x: 20, z: 3 },
      { x: 30, z: 9 },
      { x: 200, z: 3 },
    ]);
    expect(Array.from(weighed.weight)).toEqual([1, 1 + 2 * LITTER_PULL]);
    expect(weighed.total).toBe(2 + 2 * LITTER_PULL);
    attract(weighed, []);
    expect(Array.from(weighed.weight)).toEqual([1, 1]);
  });

  it('is picked by its weight', () => {
    const weighed = twoSpots();
    attract(weighed, [{ x: 20, z: 3 }]);
    const share = 1 / (2 + LITTER_PULL);
    expect(pickSpot(weighed, share - 0.01)).toBe(0);
    expect(pickSpot(weighed, share + 0.01)).toBe(1);
    expect(pickSpot(spotsOf([]), 0.5)).toBe(-1);
  });

  it('is picked only within reach when anything is, and from anywhere when nothing is', () => {
    const line = spotsOf(Array.from({ length: 40 }, (_, tileX) => ({ tileX, tileZ: 0, y: 0 })));
    const near = { x: 30 * TILE_VOXELS, z: 8, reach: 2 * TILE_VOXELS };
    const picked = new Set<number>();
    for (let draw = 0; draw < 200; draw++) picked.add(pickSpotNear(line, near, draw / 200));
    expect([...picked].toSorted((a, b) => a - b)).toEqual([28, 29, 30, 31]);
    expect(pickSpotNear(line, { x: -5000, z: 0, reach: 10 }, 0.99)).toBe(39);
  });

  it('is found by where a bird stands', () => {
    expect(spotAt(twoSpots(), 17, 15)).toBe(1);
    expect(spotAt(twoSpots(), 40, 15)).toBe(-1);
  });
});
