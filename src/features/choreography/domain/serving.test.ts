import { describe, expect, it } from 'vitest';
import { RESTING } from '../../crowd/domain/crowd';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import { createCast, recast, SHOWN, WORK, type Casting } from './casting';
import type { Place, VenuePlaces } from './places';
import {
  DRINK_TICKS,
  DRINKING,
  drinkServed,
  servedLately,
  serveInTurn,
  servingNow,
  sipPose,
  stopServing,
} from './serving';

const lounger: Place = {
  x: 10,
  y: 5,
  z: 10,
  heading: 0,
  pose: RESTING.lying,
  kind: 'visitor',
  seat: -1,
};

const pool: VenuePlaces = { visitors: [lounger], watchers: [], animators: [], lifeguards: [] };

// Person 0 on the pool's lounger, person 1 resting on the sand where the crowd holds them.
const casting: Casting = {
  count: 2,
  venueOf: (person) => (person === 0 ? 0 : 1),
  isWaiting: () => false,
  queuePlace: () => -1,
  isAsleep: () => false,
  isPresent: () => true,
};

const crowd = {
  x: Float32Array.from([0, 40]),
  y: Float32Array.from([0, 2]),
  z: Float32Array.from([0, 40]),
  heading: Float32Array.from([0, 1]),
  restingOn: (person: number) => (person === 1 ? RESTING.lying : RESTING.none),
};

const codeOf = (pose: number): number => Math.floor(pose);

describe('drinkServed', () => {
  const castWithServed = () => {
    const cast = createCast(2, [pool]);
    recast(cast, casting, new Int32Array(0));
    return { cast, drinking: new Uint8Array(2) };
  };

  it('sits a guest up to sip on the lounger and on the sand, then lies them down again', () => {
    const { cast, drinking } = castWithServed();
    const servedAt = Int32Array.from([100, 100]);
    drinkServed(cast, servedAt, 110, 3, crowd, drinking);
    expect([...drinking]).toEqual([DRINKING.posed, DRINKING.placed]);
    expect([codeOf(cast.pose[0]!), codeOf(cast.pose[1]!)]).toEqual([
      DRAWN_POSE.sip,
      DRAWN_POSE.sip,
    ]);
    expect([cast.x[1], cast.z[1], cast.shown[1]]).toEqual([40, 40, SHOWN.placed]);

    drinkServed(cast, servedAt, 100 + DRINK_TICKS, 3, crowd, drinking);
    expect([...drinking]).toEqual([DRINKING.no, DRINKING.no]);
    expect(cast.pose[0]).toBe(RESTING.lying);
    expect(cast.shown[1]).toBe(SHOWN.asCrowd);
  });

  it('leaves alone a guest nobody served, and one up and about', () => {
    const { cast, drinking } = castWithServed();
    drinkServed(cast, Int32Array.from([-1, -1]), 110, 3, crowd, drinking);
    expect(cast.pose[0]).toBe(RESTING.lying);
    const walking = { ...crowd, restingOn: () => RESTING.none };
    drinkServed(cast, Int32Array.from([-1, 100]), 110, 3, walking, drinking);
    expect(cast.shown[1]).toBe(SHOWN.asCrowd);
  });
});

describe('sipPose', () => {
  it('lifts the glass now and then, and rests it in the lap between', () => {
    const progress = Array.from({ length: 140 }, (_, at) => sipPose(0, at / 10) % 1);
    expect(progress.some((each) => each > 0.5)).toBe(true);
    expect(progress.some((each) => each === 0)).toBe(true);
  });
});

describe('serveInTurn', () => {
  const guests = [
    { x: 10, y: 5, z: 10 },
    { x: 20, y: 5, z: 10 },
  ];

  it('stands beside each guest in turn, on the side the waiter came from, at deck height', () => {
    const staff = createCast(1, []);
    const from = { x: 15, y: 4, z: 30 };
    serveInTurn(staff, 0, guests, from, 0.5);
    expect(staff.shown[0]).toBe(SHOWN.placed);
    expect(staff.work[0]).toBe(WORK.serve);
    expect(staff.z[0]).toBeGreaterThan(10);
    expect(staff.y[0]).toBe(4);
    const first = staff.x[0];
    serveInTurn(staff, 0, guests, from, 3.5);
    expect(staff.x[0]).not.toBe(first);
    expect(codeOf(staff.pose[0]!)).toBe(DRAWN_POSE.reach);
  });

  it('lets the waiter go with nobody to serve, or once the round is over', () => {
    const staff = createCast(1, []);
    serveInTurn(staff, 0, guests, { x: 0, y: 0, z: 0 }, 1);
    stopServing(staff, 0);
    expect([staff.shown[0], staff.work[0]]).toEqual([SHOWN.asCrowd, WORK.none]);
    serveInTurn(staff, 0, [], { x: 0, y: 0, z: 0 }, 1);
    expect(staff.shown[0]).toBe(SHOWN.asCrowd);
  });
});

describe('servedLately', () => {
  it('is the round being served now, not a drink from before it nor nobody served', () => {
    const servedAt = Int32Array.from([100, 80, -1]);
    expect([0, 1, 2].map((person) => servedLately(servedAt, person, 105))).toEqual([
      true,
      false,
      false,
    ]);
    expect(servingNow({ kind: 'serve', working: true })).toBe(true);
    expect(servingNow({ kind: 'serve', working: false })).toBe(false);
    expect(servingNow({ kind: 'fetch', working: true })).toBe(false);
  });
});
