import { describe, expect, it } from 'vitest';
import { Matrix3, Vector3 } from 'three/webgpu';
import {
  ADULT_VOXELS,
  ARM_VOXELS,
  CHEST_HALF_WIDTH,
  CHILD_VOXELS,
  FIGURE_SCALE,
  hipHeight,
  shoulderHeight,
} from '../../../../voxel-gen/people/figure.ts';
import { SUITCASE_GRIP_VOXELS } from '../../../../voxel-gen/props/suitcase.ts';
import { CART_BAR_BEHIND, CART_BAR_VOXELS } from '../../../../voxel-gen/props/luggage-cart.ts';
import { PUSH_ARM, SUITCASE_ARM } from '../../rendering/domain/poses';
import {
  BACKPACK_COLOURS,
  bagColourOf,
  bagOf,
  besideAt,
  carriesBags,
  carryingOf,
  pushedAt,
  SUITCASE_COLOURS,
  SUITCASE_SHARE,
  tippedTurn,
  trailedAt,
  wornAt,
  type Placed,
} from './luggage';

const PEOPLE = 10_000;

const out = (): Placed => ({ x: 0, y: 0, z: 0, tilt: 0 });

// Where the shader leaves the +x hand of a figure facing `heading`, by the figure's own axes.
function handOf(height: number, heading: number, at = { x: 0, y: 0, z: 0 }): Vector3 {
  const reach = ARM_VOXELS - FIGURE_SCALE;
  const across = CHEST_HALF_WIDTH + FIGURE_SCALE / 2;
  const along = reach * Math.sin(SUITCASE_ARM);
  const right = new Vector3(Math.cos(heading), 0, -Math.sin(heading));
  const front = new Vector3(Math.sin(heading), 0, Math.cos(heading));
  return new Vector3(at.x, at.y + shoulderHeight(height) - reach * Math.cos(SUITCASE_ARM), at.z)
    .addScaledVector(right, across)
    .addScaledVector(front, along);
}

function gripOf(placed: Placed, heading: number): Vector3 {
  const turn = new Matrix3();
  tippedTurn(Math.cos(heading), Math.sin(heading), placed.tilt, turn.elements);
  const up = new Vector3(0, SUITCASE_GRIP_VOXELS, 0).applyMatrix3(turn);
  return new Vector3(placed.x, placed.y, placed.z).add(up);
}

describe('carriesBags', () => {
  it('holds from the gate to the room and from the room to the gate, not on the way back for them', () => {
    expect(carriesBags('to-room')).toBe(true);
    expect(carriesBags('checking-out')).toBe(true);
    expect(carriesBags('to-gate')).toBe(true);
    expect(carriesBags('fetching')).toBe(false);
    expect(carriesBags(null)).toBe(false);
  });
});

describe('bagOf', () => {
  it('gives about the share a suitcase and the rest a backpack, the same every time', () => {
    let suitcases = 0;
    for (let person = 0; person < PEOPLE; person++) {
      if (bagOf(person) === 'suitcase') suitcases++;
      expect(bagOf(person)).toBe(bagOf(person));
    }
    expect(Math.abs(suitcases / PEOPLE - SUITCASE_SHARE)).toBeLessThan(0.02);
  });

  it('deals every colour of each bag, and none past its list', () => {
    const suitcases = new Set<number>();
    const backpacks = new Set<number>();
    for (let person = 0; person < 1000; person++) {
      (bagOf(person) === 'suitcase' ? suitcases : backpacks).add(bagColourOf(person));
    }
    expect([...suitcases].toSorted()).toEqual([...Array(SUITCASE_COLOURS).keys()]);
    expect([...backpacks].toSorted()).toEqual([...Array(BACKPACK_COLOURS).keys()]);
  });
});

describe('trailedAt', () => {
  it('puts the grip in the hand at any heading, with the wheels on the ground', () => {
    for (const heading of [0, 0.7, Math.PI / 2, 2.4, -1.1]) {
      for (const height of [ADULT_VOXELS, CHILD_VOXELS]) {
        const at = { x: 3, y: 2, z: -4 };
        const placed = trailedAt(at, height, Math.cos(heading), Math.sin(heading), out());
        expect(placed.y).toBeCloseTo(at.y);
        const grip = gripOf(placed, heading);
        const hand = handOf(height, heading, at);
        expect(grip.distanceTo(hand), `heading ${heading}, ${height} tall`).toBeLessThan(1e-6);
      }
    }
  });

  it('trails the case behind the walker, and further and lower for a child', () => {
    const adult = trailedAt({ x: 0, y: 0, z: 0 }, ADULT_VOXELS, 1, 0, out());
    const child = trailedAt({ x: 0, y: 0, z: 0 }, CHILD_VOXELS, 1, 0, out());
    expect(adult.z).toBeLessThan(0);
    expect(child.z).toBeLessThan(adult.z);
    expect(child.tilt).toBeGreaterThan(adult.tilt);
    expect(adult.tilt).toBeGreaterThan(0.3);
    expect(adult.tilt).toBeLessThan(1);
  });
});

describe('besideAt', () => {
  it('stands the case upright on the ground off the +x side', () => {
    const placed = besideAt({ x: 0, y: 1, z: 0 }, 1, 0, out());
    expect(placed).toMatchObject({ y: 1, z: 0, tilt: 0 });
    expect(placed.x).toBeGreaterThan(CHEST_HALF_WIDTH + 1);
  });
});

describe('wornAt', () => {
  it('hangs the backpack behind the figure, just above the hip', () => {
    const placed = wornAt({ x: 0, y: 0, z: 0 }, ADULT_VOXELS, 1, 0, out());
    expect(placed.x).toBeCloseTo(0);
    expect(placed.z).toBeLessThan(-CHEST_HALF_WIDTH);
    expect(placed.y).toBeGreaterThan(hipHeight(ADULT_VOXELS));
    expect(placed.y).toBeLessThan(shoulderHeight(ADULT_VOXELS));
  });
});

describe('carryingOf', () => {
  it('draws the cart on whoever pushes it, nothing on the rest of the party, and bags otherwise', () => {
    expect(carryingOf('to-room', 'pushing')).toBe('cart');
    expect(carryingOf('to-room', 'loaded')).toBeNull();
    expect(carryingOf('to-gate', null)).toBe('bags');
    expect(carryingOf('fetching', 'pushing')).toBeNull();
    expect(carryingOf(null, null)).toBeNull();
  });
});

describe('pushedAt', () => {
  it('stands the cart ahead with its bar at a grown-up’s outstretched hands', () => {
    const reach = ARM_VOXELS - FIGURE_SCALE;
    const hands = shoulderHeight(ADULT_VOXELS) - reach * Math.cos(PUSH_ARM);
    expect(Math.abs(hands - CART_BAR_VOXELS)).toBeLessThan(FIGURE_SCALE / 2);
    for (const heading of [0, 1.2, -2.5]) {
      const placed = pushedAt({ x: 1, y: 2, z: 3 }, Math.cos(heading), Math.sin(heading), out());
      const ahead = reach * Math.sin(PUSH_ARM) + CART_BAR_BEHIND;
      expect(placed.x).toBeCloseTo(1 + ahead * Math.sin(heading));
      expect(placed.z).toBeCloseTo(3 + ahead * Math.cos(heading));
      expect(placed).toMatchObject({ y: 2, tilt: 0 });
    }
  });
});
