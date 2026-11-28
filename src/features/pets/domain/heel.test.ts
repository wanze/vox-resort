import { describe, expect, it } from 'vitest';
import { DOG_FRAME } from '../../../../voxel-gen/props/dog.ts';
import { RESTING, WALK_SPEED } from '../../crowd/domain/crowd';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import {
  DOG,
  dogFrame,
  dogsFor,
  LEAD_REACH,
  onLead,
  OWNER,
  ownerPostureOf,
  restSpotOf,
  stepDog,
  type Owner,
} from './heel';

const STEP = 0.1;

const ownerAt = (x: number, z: number, posture: number = OWNER.walking, heading = 0): Owner => ({
  x,
  y: 2,
  z,
  heading,
  posture,
});

const apart = (dogs: ReturnType<typeof dogsFor>, x: number, z: number): number =>
  Math.hypot(dogs.x[0]! - x, dogs.z[0]! - z);

describe('what the dog makes of its owner', () => {
  it('walks with a walker or a jogger, waits for a swimmer, sits by a sitter', () => {
    expect(ownerPostureOf(RESTING.none)).toBe(OWNER.walking);
    expect(ownerPostureOf(DRAWN_POSE.jog)).toBe(OWNER.walking);
    expect(ownerPostureOf(DRAWN_POSE.photo)).toBe(OWNER.standing);
    expect(ownerPostureOf(RESTING.sitting)).toBe(OWNER.seated);
    expect(ownerPostureOf(RESTING.lying)).toBe(OWNER.lying);
    expect(ownerPostureOf(DRAWN_POSE.swim)).toBe(OWNER.away);
    expect(ownerPostureOf(DRAWN_POSE.ride)).toBe(OWNER.away);
  });
});

describe('a dog at heel', () => {
  it('appears at its owner’s left side and keeps up with a walk, a little behind', () => {
    const dogs = dogsFor(1);
    const owner = ownerAt(0, 0);
    stepDog(dogs, 0, owner, null, STEP);
    expect(dogs.state[0]).toBe(DOG.heel);
    expect(dogs.x[0]).toBeLessThan(0);
    for (let step = 0; step < 400; step++) {
      owner.z += WALK_SPEED * STEP;
      stepDog(dogs, 0, owner, null, STEP);
    }
    expect(dogs.z[0]).toBeLessThan(owner.z);
    expect(apart(dogs, owner.x, owner.z)).toBeLessThan(6);
    expect(dogs.moving[0]).toBe(1);
    expect(dogs.heading[0]).toBeCloseTo(0, 1);
  });

  it('steps between two frames as it walks, and sniffs and sits by turns at a stop', () => {
    const dogs = dogsFor(1);
    const owner = ownerAt(0, 0);
    const frames = new Set<number>();
    for (let step = 0; step < 100; step++) {
      owner.z += WALK_SPEED * STEP;
      stepDog(dogs, 0, owner, null, STEP);
      frames.add(dogFrame(dogs, 0));
    }
    expect([...frames].toSorted()).toEqual([DOG_FRAME.stand, DOG_FRAME.step]);
    owner.posture = OWNER.standing;
    frames.clear();
    for (let step = 0; step < 800; step++) {
      stepDog(dogs, 0, owner, null, STEP);
      frames.add(dogFrame(dogs, 0));
    }
    expect(frames).toContain(DOG_FRAME.sit);
    expect(frames).toContain(DOG_FRAME.sniff);
    expect(onLead(dogs, 0)).toBe(true);
  });

  it('lies by a seated owner, off the lead', () => {
    const dogs = dogsFor(1);
    const owner = ownerAt(0, 0, OWNER.seated);
    for (let step = 0; step < 50; step++) stepDog(dogs, 0, owner, null, STEP);
    expect(dogFrame(dogs, 0)).toBe(DOG_FRAME.lie);
    expect(onLead(dogs, 0)).toBe(false);
    const spot = restSpotOf(owner, { x: 0, z: 0 });
    expect(apart(dogs, spot.x, spot.z)).toBeLessThan(0.1);
  });

  it('is never further from its owner than the lead, however far the owner jumps', () => {
    const dogs = dogsFor(1);
    stepDog(dogs, 0, ownerAt(0, 0), null, STEP);
    stepDog(dogs, 0, ownerAt(200, 0), null, STEP);
    expect(apart(dogs, 200, 0)).toBeLessThanOrEqual(LEAD_REACH + 1e-3);
  });
});

const slope = (_x: number, z: number): number => z / 2;

describe('a dog on a slope', () => {
  it('stands on the slope where it lags, and at its owner’s height off any path', () => {
    const dogs = dogsFor(1);
    const owner = ownerAt(0, 20);
    owner.y = 10;
    stepDog(dogs, 0, owner, null, STEP, slope);
    expect(dogs.y[0]).toBeCloseTo(dogs.z[0]! / 2);
    expect(dogs.y[0]).toBeLessThan(10);
    stepDog(dogs, 0, owner, null, STEP, () => Number.NaN);
    expect(dogs.y[0]).toBe(10);
    stepDog(dogs, 0, owner, null, STEP, () => 30);
    expect(dogs.y[0]).toBe(10);
  });
});

describe('a dog whose owner is away', () => {
  it('lies waiting where it was, then goes home, and comes back at heel', () => {
    const dogs = dogsFor(1);
    stepDog(dogs, 0, ownerAt(0, 0), null, STEP);
    const where = [dogs.x[0], dogs.z[0]];
    stepDog(dogs, 0, ownerAt(0, 0, OWNER.away), null, 10);
    expect(dogs.state[0]).toBe(DOG.wait);
    expect(dogFrame(dogs, 0)).toBe(DOG_FRAME.lie);
    expect([dogs.x[0], dogs.z[0]]).toEqual(where);
    for (let step = 0; step < 50; step++) stepDog(dogs, 0, ownerAt(0, 0, OWNER.away), null, 10);
    expect(dogFrame(dogs, 0)).toBe(-1);
    stepDog(dogs, 0, ownerAt(500, 500), null, STEP);
    expect(dogs.state[0]).toBe(DOG.heel);
    expect(apart(dogs, 500, 500)).toBeLessThan(4);
  });
});

describe('a dog whose owner went into a bar', () => {
  it('sits by where they went in, facing it, lies down after a while, and never goes home', () => {
    const dogs = dogsFor(1);
    const owner = ownerAt(0, 0, OWNER.walking, Math.PI / 2);
    stepDog(dogs, 0, owner, null, STEP);
    const where = [dogs.x[0], dogs.z[0]];
    owner.posture = OWNER.inside;
    for (let step = 0; step < 100; step++) stepDog(dogs, 0, owner, null, STEP);
    expect(dogs.state[0]).toBe(DOG.outside);
    expect(dogFrame(dogs, 0)).toBe(DOG_FRAME.sit);
    expect([dogs.x[0], dogs.z[0]]).toEqual(where);
    const toDoor = Math.atan2(-dogs.x[0]!, -dogs.z[0]!);
    expect(Math.cos(dogs.heading[0]! - toDoor)).toBeCloseTo(1, 2);
    expect(onLead(dogs, 0)).toBe(false);
    for (let step = 0; step < 200; step++) stepDog(dogs, 0, owner, null, 10);
    expect(dogFrame(dogs, 0)).toBe(DOG_FRAME.lie);
    owner.posture = OWNER.walking;
    stepDog(dogs, 0, owner, null, STEP);
    expect(dogs.state[0]).toBe(DOG.heel);
  });
});

describe('a dog being petted', () => {
  it('goes to stand in front of whoever pets it, facing them', () => {
    const dogs = dogsFor(1);
    const owner = ownerAt(0, 0, OWNER.standing);
    const petter = { x: 0, z: 16, heading: Math.PI };
    for (let step = 0; step < 200; step++) stepDog(dogs, 0, owner, petter, STEP);
    expect(dogs.state[0]).toBe(DOG.greet);
    expect(dogFrame(dogs, 0)).toBe(DOG_FRAME.stand);
    expect(apart(dogs, 0, 13.5)).toBeLessThan(0.1);
    expect(Math.cos(dogs.heading[0]!)).toBeCloseTo(1, 1);
  });
});
