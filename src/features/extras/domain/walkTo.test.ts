import { describe, expect, it } from 'vitest';
import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { RESTING } from '../../crowd/domain/crowd';
import { walkNetworkFor, type PavedTile } from '../../crowd/domain/walkNetwork';
import type { LevelProvider } from '../../layout/domain/elevation';
import { shoreFor, waterStartZ } from '../../layout/domain/shoreline';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import { flowFieldFor } from '../../sim/domain/flowField';
import { EXTRA_PROP, standing } from './extras';
import {
  arrivingBy,
  EXTRA_VOXELS_PER_HOUR,
  hoursAlong,
  nearestGate,
  pavedWay,
  placeOnRoute,
  routeEnd,
  routeFrom,
  sandWay,
  pavingBackFrom,
} from './walkTo';

const FLAT: LevelProvider = () => 0;

const shore = shoreFor({
  tilesX: 20,
  tilesZ: 20,
  shore: { inset: 1, beach: 6, wave: 0, seed: 1 },
})!;

const water = waterStartZ(shore, 10);
const back = water - 6;

const pathDown = (tileX: number): PavedTile[] =>
  Array.from({ length: back - 2 }, (_, index) => ({ tileX, tileZ: 2 + index, y: 0 }));

const network = walkNetworkFor({ paved: pathDown(10), levelOf: FLAT, shore, tilesX: 20 });

describe('routeFrom', () => {
  it('walks at the extras pace and stands still between walks', () => {
    const route = routeFrom(6);
    route.walkTo({ x: 0, y: 0, z: 0 });
    const there = route.walkTo({ x: EXTRA_VOXELS_PER_HOUR / 2, y: 0, z: 0 });
    expect(there).toBeCloseTo(6.5);
    route.stay(0.25, DRAWN_POSE.reach, EXTRA_VOXELS_PER_HOUR / 2, 10);
    const built = route.build();
    expect(routeEnd(built)).toBeCloseTo(6.75);

    const at = standing();
    expect(placeOnRoute(built, 5.9, at)).toBe(false);
    expect(placeOnRoute(built, 6.25, at)).toBe(true);
    expect(at.x).toBeCloseTo(EXTRA_VOXELS_PER_HOUR / 4);
    expect(at.pose).toBe(RESTING.none);
    expect(at.heading).toBeCloseTo(Math.PI / 2);
    expect(placeOnRoute(built, 6.6, at)).toBe(true);
    expect(at.pose).toBe(DRAWN_POSE.reach);
    expect(at.heading).toBeCloseTo(0);
    expect(placeOnRoute(built, 6.75, at)).toBe(false);
  });

  it('carries what each walk was given', () => {
    const route = routeFrom(0, EXTRA_PROP.rake);
    route.walkTo({ x: 0, y: 0, z: 0 });
    route.walkTo({ x: 10, y: 0, z: 0 });
    route.walkTo({ x: 20, y: 0, z: 0 }, EXTRA_PROP.none);
    const built = route.build();
    const at = standing();
    placeOnRoute(built, 5 / EXTRA_VOXELS_PER_HOUR, at);
    expect(at.prop).toBe(EXTRA_PROP.rake);
    placeOnRoute(built, 15 / EXTRA_VOXELS_PER_HOUR, at);
    expect(at.prop).toBe(EXTRA_PROP.none);
  });
});

describe('pavedWay', () => {
  const gate = network.gates[0]!;
  const toGate = flowFieldFor(network, [gate]);

  it('walks node by node down the path to the gate, both ends included', () => {
    const top = network.nodes.findIndex((node) => node.tileZ === 2);
    const way = pavedWay(network, toGate, top);
    expect(way).toHaveLength(back - 2);
    expect(way[0]!.z).toBe(network.nodes[top]!.z);
    expect(way.at(-1)!.z).toBe(network.nodes[gate]!.z);
  });

  it('finds no way from a node that is not on the graph', () => {
    expect(pavedWay(network, toGate, 9999)).toEqual([]);
  });

  it('comes into view a few nodes up the path, or at the gate with no path to come down', () => {
    expect(network.nodes[pavingBackFrom(toGate, gate, 3)]!.tileZ).toBe(
      network.nodes[gate]!.tileZ - 3,
    );
    expect(pavingBackFrom(toGate, gate, 0)).toBe(gate);
  });
});

describe('sandWay', () => {
  it('goes straight over open sand', () => {
    const from = { x: 2.5 * TILE_VOXELS, z: (back + 1.5) * TILE_VOXELS };
    const to = { x: 15.5 * TILE_VOXELS, z: (back + 2.5) * TILE_VOXELS };
    expect(sandWay(network, from, to)).toEqual([{ x: to.x, y: expect.any(Number), z: to.z }]);
  });

  it('goes round an obstacle in the way, ending where it was asked to', () => {
    const z = (back + 2.5) * TILE_VOXELS;
    const blocked = walkNetworkFor({
      paved: pathDown(10),
      levelOf: FLAT,
      shore,
      tilesX: 20,
      obstacles: [{ x: 8 * TILE_VOXELS, z: z - 8, width: TILE_VOXELS, depth: 16 }],
    });
    const way = sandWay(blocked, { x: 4.5 * TILE_VOXELS, z }, { x: 13.5 * TILE_VOXELS, z });
    expect(way.length).toBeGreaterThan(1);
    expect(way.at(-1)).toMatchObject({ x: 13.5 * TILE_VOXELS, z });
  });
});

describe('nearestGate', () => {
  it('finds the one gate, and none on a beach with no paving', () => {
    expect(nearestGate(network, 0, 0)).toBe(network.gates[0]);
    const bare = walkNetworkFor({ paved: [], levelOf: FLAT, shore, tilesX: 20 });
    expect(nearestGate(bare, 0, 0)).toBe(-1);
  });
});

describe('arrivingBy', () => {
  it('sets out early enough to reach the end of the way by the hour', () => {
    const way = [
      { x: 0, y: 0, z: 0 },
      { x: EXTRA_VOXELS_PER_HOUR / 4, y: 0, z: 0 },
      { x: EXTRA_VOXELS_PER_HOUR / 4, y: 0, z: EXTRA_VOXELS_PER_HOUR / 4 },
    ];
    expect(hoursAlong(way)).toBeCloseTo(0.5);
    const route = arrivingBy(way, 7, EXTRA_PROP.rake);
    expect(route.hour).toBeCloseTo(7);
    const built = route.build();
    expect(built.hour[0]).toBeCloseTo(6.5);
    expect(built.prop[0]).toBe(EXTRA_PROP.rake);
  });
});
