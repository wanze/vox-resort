import { describe, expect, it } from 'vitest';
import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { objectTypeById } from '../../catalog/domain/objectTypes';
import type { Placement } from '../../layout/domain/resortLayout';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import type { StaffRole } from '../../sim/domain/staff';
import { venuesOn } from '../../sim/domain/venues';
import { createCast, recast, recastStaff, SHOWN, type Cast, type StaffAt } from './casting';
import { placesFor } from './places';
import type { SwimTrip } from './seaSwim';
import {
  gatherLifeguards,
  heedWhistles,
  lifeguardsFor,
  ON_THE_BEACH,
  standToBlow,
  WHISTLE_COOLDOWN,
  WHISTLE_FOR,
  WHISTLE_REACH_OUT,
  whistleCalls,
  whistlesFor,
  type Lifeguards,
  type WhistleCall,
} from './whistle';

const EDGE = 100;
const SPEED = 4;

// Down the sand, a wade, a swim out to z 200 and a rest, then home: the shape planSwim gives.
function trip(): SwimTrip {
  const legs: number[] = [];
  let x = 0;
  let z = 0;
  const leg = (kind: number, toZ: number, seconds: number): void => {
    legs.push(kind, x, z, x, toZ, seconds, 0);
    z = toZ;
  };
  leg(0, EDGE, 10);
  leg(1, EDGE + 16, 4);
  leg(2, 200, (200 - EDGE - 16) / SPEED);
  leg(3, 200, 10);
  leg(2, EDGE + 16, (200 - EDGE - 16) / SPEED);
  leg(1, EDGE, 4);
  leg(0, 0, 10);
  x = 0;
  const seconds = legs.reduce((total, value, at) => (at % 7 === 5 ? total + value : total), 0);
  return { start: 0, seconds, edgeZ: EDGE, legs: Float64Array.from(legs) };
}

// The clock at which the swimmer heading out is this far past the edge.
const outAt = (past: number): number => 14 + (past - 16) / SPEED;

function swimmers(count: number): Cast {
  const cast = createCast(count, []);
  for (let person = 0; person < count; person++) {
    cast.bathers.people[person] = person;
    cast.bathers.trips[person] = trip();
    cast.shown[person] = SHOWN.placed;
  }
  cast.bathers.count = count;
  return cast;
}

const swimAt = (cast: Cast, person: number, x: number, past: number): void => {
  cast.x[person] = x;
  cast.z[person] = EDGE + past;
};

function towers(...xs: number[]): Lifeguards {
  const lifeguards = lifeguardsFor(xs.length);
  for (const [slot, x] of xs.entries()) {
    lifeguards.worker[slot] = slot;
    lifeguards.x[slot] = x;
    lifeguards.z[slot] = EDGE - 20;
    lifeguards.venue[slot] = ON_THE_BEACH;
  }
  lifeguards.count = xs.length;
  return lifeguards;
}

describe('whistleCalls at sea', () => {
  it('calls nobody inside the reach, and a swimmer heading out past it', () => {
    const guests = swimmers(1);
    const whistles = whistlesFor(1);
    const calls: WhistleCall[] = [];
    const inside = WHISTLE_REACH_OUT - 4;
    swimAt(guests, 0, 0, inside);
    expect(whistleCalls(towers(0), guests, outAt(inside), whistles, calls)).toHaveLength(0);
    const past = WHISTLE_REACH_OUT + 4;
    swimAt(guests, 0, 0, past);
    const called = whistleCalls(towers(0), guests, outAt(past), whistles, calls);
    expect(called).toEqual([{ worker: 0, person: 0, x: 0, z: EDGE - 20, atSea: true }]);
    expect(whistles.blownAt[0]).toBe(outAt(past));
  });

  it('holds the whistle through the cooldown, then calls again', () => {
    const guests = swimmers(1);
    const whistles = whistlesFor(1);
    const calls: WhistleCall[] = [];
    const past = WHISTLE_REACH_OUT + 4;
    swimAt(guests, 0, 0, past);
    const first = outAt(past);
    expect(whistleCalls(towers(0), guests, first, whistles, calls)).toHaveLength(1);
    guests.bathers.trips[0] = { ...trip(), start: WHISTLE_COOLDOWN - 1 };
    expect(whistleCalls(towers(0), guests, first + WHISTLE_COOLDOWN - 1, whistles, calls)).toEqual(
      [],
    );
    guests.bathers.trips[0] = { ...trip(), start: WHISTLE_COOLDOWN };
    expect(whistleCalls(towers(0), guests, first + WHISTLE_COOLDOWN, whistles, calls)).toHaveLength(
      1,
    );
  });

  it('has the nearest free lifeguard call, and none too far along the beach', () => {
    const guests = swimmers(1);
    const whistles = whistlesFor(3);
    const calls: WhistleCall[] = [];
    const past = WHISTLE_REACH_OUT + 4;
    swimAt(guests, 0, 100, past);
    const called = whistleCalls(towers(-40, 90, 300), guests, outAt(past), whistles, calls);
    expect(called.map((each) => each.worker)).toEqual([1]);
    whistles.blownAt.fill(-Infinity);
    swimAt(guests, 0, 1000, past);
    expect(whistleCalls(towers(-40, 90, 300), guests, outAt(past), whistles, calls)).toEqual([]);
  });

  it('lets a swimmer already heading in be, however far out', () => {
    const guests = swimmers(1);
    const whistles = whistlesFor(1);
    const calls: WhistleCall[] = [];
    swimAt(guests, 0, 0, WHISTLE_REACH_OUT + 4);
    const homeward = 14 + (200 - EDGE - 16) / SPEED + 10 + 1;
    expect(whistleCalls(towers(0), guests, homeward, whistles, calls)).toEqual([]);
  });

  it('turns a called swimmer back for the shore', () => {
    const guests = swimmers(1);
    const past = WHISTLE_REACH_OUT + 4;
    const before = guests.bathers.trips[0]!;
    heedWhistles(guests, [{ worker: 0, person: 0, x: 0, z: 0, atSea: true }], outAt(past));
    expect(guests.bathers.trips[0]!.seconds).toBeLessThan(before.seconds);
  });
});

const placed = (id: string, tileX: number): Placement => {
  const { model } = objectTypeById(id);
  return {
    key: `${id}#0`,
    id,
    tileX,
    tileZ: 0,
    tilesX: model.tiles.x,
    tilesZ: model.tiles.z,
    rotation: 0,
    x: tileX * TILE_VOXELS,
    z: 0,
    y: 0,
    width: model.tiles.x * TILE_VOXELS,
    depth: model.tiles.z * TILE_VOXELS,
  };
};

const POOL = 0;
const PLACEMENTS = [placed('swimming-pool', 0)];
const places = placesFor(
  venuesOn(PLACEMENTS),
  new Map(PLACEMENTS.map((placement) => [placement.key, placement])),
  { seats: [] },
);

function atThePool(children: boolean): Cast {
  const cast = createCast(3, places);
  recast(
    cast,
    {
      count: 3,
      venueOf: () => POOL,
      isWaiting: () => false,
      queuePlace: () => -1,
      isAsleep: () => false,
      isPresent: () => true,
      isChild: () => children,
    },
    new Int32Array(0),
  );
  return cast;
}

const HELD: StaffAt = {
  x: Float32Array.from([300, 400]),
  y: Float32Array.from([9, 9]),
  z: Float32Array.from([50, 60]),
  heading: new Float32Array(2),
};

function staffOf(roles: readonly StaffRole[], venues: readonly number[]): Cast {
  const cast = createCast(roles.length, places);
  recastStaff(
    cast,
    (worker) => venues[worker]!,
    (worker) => roles[worker]!,
    HELD,
  );
  return cast;
}

describe('whistleCalls at a pool', () => {
  it('calls a child running on the deck, and not a running adult or a child walking', () => {
    const staff = staffOf(['lifeguard'], [POOL]);
    const lifeguards = gatherLifeguards(
      staff,
      () => 'lifeguard',
      () => false,
      HELD,
      lifeguardsFor(1),
    );
    expect(lifeguards.count).toBe(1);
    expect(lifeguards.venue[0]).toBe(POOL);
    const calls: WhistleCall[] = [];
    const adults = atThePool(false);
    adults.pose.fill(DRAWN_POSE.jog);
    expect(whistleCalls(lifeguards, adults, 10, whistlesFor(1), calls)).toEqual([]);
    const children = atThePool(true);
    expect(whistleCalls(lifeguards, children, 10, whistlesFor(1), calls)).toEqual([]);
    const runner = children.heldBy.findIndex((person) => person >= 0);
    children.pose[children.heldBy[runner]!] = DRAWN_POSE.jog;
    const called = whistleCalls(lifeguards, children, 10, whistlesFor(1), calls);
    expect(called).toHaveLength(1);
    expect(called[0]!.atSea).toBe(false);
  });
});

describe('gatherLifeguards and standToBlow', () => {
  it('finds tower lifeguards where the crowd holds them, and skips the rest', () => {
    const staff = staffOf(['lifeguard', 'cleaner'], [-1, -1]);
    const lifeguards = gatherLifeguards(
      staff,
      (worker) => (worker === 0 ? 'lifeguard' : 'cleaner'),
      () => true,
      HELD,
      lifeguardsFor(2),
    );
    expect(lifeguards.count).toBe(1);
    expect([lifeguards.x[0], lifeguards.z[0], lifeguards.venue[0]]).toEqual([
      300,
      50,
      ON_THE_BEACH,
    ]);
  });

  it('stands a tower lifeguard up to blow, facing the swimmer, then gives them back', () => {
    const staff = staffOf(['lifeguard'], [-1]);
    const whistles = whistlesFor(1);
    whistles.blownAt[0] = 5;
    whistles.towardX[0] = 300;
    whistles.towardZ[0] = 150;
    standToBlow(staff, whistles, HELD, 5.5);
    expect(staff.shown[0]).toBe(SHOWN.placed);
    expect([staff.x[0], staff.y[0], staff.z[0]]).toEqual([300, 9, 50]);
    expect(staff.heading[0]).toBeCloseTo(0, 5);
    expect(Math.floor(staff.pose[0]!)).toBe(DRAWN_POSE.reach);
    standToBlow(staff, whistles, HELD, 5 + WHISTLE_FOR);
    expect(staff.shown[0]).toBe(SHOWN.asCrowd);
    expect(whistles.stood[0]).toBe(0);
  });
});
