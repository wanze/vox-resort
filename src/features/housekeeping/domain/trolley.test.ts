import { describe, expect, it } from 'vitest';
import { LINEN_LEVELS } from '../../../../voxel-gen/props/linen-trolley.ts';
import { createStaffTask, SPELLS_PER_LOAD, type StaffTask } from '../../sim/domain/staffRouter';
import {
  clearTrolleys,
  createTrolleys,
  doorSpotOf,
  pushedBy,
  readTrolley,
  trolleyOf,
  type TrolleyDoors,
} from './trolley';

const task = (fields: Partial<StaffTask>): StaffTask => ({ ...createStaffTask(), ...fields });

const DOORS: TrolleyDoors = {
  lodgings: [null, { x: 40, y: 2, z: 70, heading: 1 }],
  depots: [{ x: 8, y: 2, z: 8, heading: 0 }],
};

describe('trolleyOf', () => {
  it('stacks one level a spell, full once the cart is restocked', () => {
    expect(LINEN_LEVELS).toBe(SPELLS_PER_LOAD);
    const stacks = [4, 3, 2, 1].map((load) => trolleyOf(task({ kind: 'room', load })));
    expect(stacks).toEqual([LINEN_LEVELS, 3, 2, 1]);
  });

  it('wheels the empty trolley back to be restocked', () => {
    expect(trolleyOf(task({ kind: 'restock', load: 0 }))).toBe(0);
  });

  it('gives a cleaner sweeping, scrubbing a venue or idle no trolley', () => {
    for (const kind of ['sweep', 'venue', 'idle', 'off', 'home'] as const) {
      expect(trolleyOf(task({ kind, load: 3 })), kind).toBe(-1);
    }
  });

  it('is not pushed while the cleaner is inside', () => {
    expect(trolleyOf(task({ kind: 'room', load: 3, lodging: 1, working: true }))).toBe(-1);
  });
});

describe('readTrolley', () => {
  it('parks the trolley at the door of the room its cleaner is making up', () => {
    const trolleys = createTrolleys(3);
    clearTrolleys(trolleys, 3);
    readTrolley(trolleys, 0, task({ kind: 'room', load: 2, lodging: 1, working: true }), DOORS);
    readTrolley(trolleys, 1, task({ kind: 'room', load: 3, lodging: 1 }), DOORS);
    readTrolley(trolleys, 2, task({ kind: 'sweep', tile: 4, working: true }), DOORS);
    expect(trolleys.parked).toEqual([{ x: 40, y: 2, z: 70, heading: 1, model: 2 }]);
    expect([0, 1, 2].map((worker) => pushedBy(trolleys, worker))).toEqual([-1, 3, -1]);
  });

  it('parks it at the staff house while the cart is restocked, and nowhere with no door', () => {
    const trolleys = createTrolleys(2);
    clearTrolleys(trolleys, 2);
    readTrolley(trolleys, 0, task({ kind: 'restock', depot: 0, working: true }), DOORS);
    readTrolley(trolleys, 1, task({ kind: 'room', load: 1, lodging: 0, working: true }), DOORS);
    expect(trolleys.parked).toEqual([{ x: 8, y: 2, z: 8, heading: 0, model: 0 }]);
  });

  it('starts every frame over, reusing what it parked', () => {
    const trolleys = createTrolleys(1);
    const inside = task({ kind: 'room', load: 2, lodging: 1, working: true });
    readTrolley(trolleys, 0, inside, DOORS);
    const first = trolleys.parked[0];
    clearTrolleys(trolleys, 1);
    expect(trolleys.parked).toEqual([]);
    readTrolley(trolleys, 0, inside, DOORS);
    expect(trolleys.parked[0]).toBe(first);
  });

  it('grows with the staff', () => {
    const trolleys = createTrolleys(1);
    clearTrolleys(trolleys, 4);
    readTrolley(trolleys, 3, task({ kind: 'room', load: 1 }), DOORS);
    expect(pushedBy(trolleys, 3)).toBe(1);
  });
});

describe('doorSpotOf', () => {
  it('turns the trolley along the front, across the way in', () => {
    const spot = doorSpotOf({ x: 10, y: 2, z: 0 }, { x: 10, z: 20 });
    expect(spot.heading).toBeCloseTo(Math.PI / 2);
    expect([spot.x, spot.y, spot.z]).toEqual([10, 2, 0]);
  });
});
