import { describe, expect, it } from 'vitest';
import { TILE_VOXELS, type ModelTending } from '../../../../voxel-gen/voxelgen.ts';
import {
  createCrowd,
  isWaiting,
  MAX_STEP,
  restingOn,
  RESTING,
  stepCrowd,
  type Crowd,
} from '../../crowd/domain/crowd';
import { blockedAt } from '../../crowd/domain/sandGrid';
import type { SeatSpot } from '../../crowd/domain/seating';
import {
  BEACH_SURFACE,
  walkNetworkFor,
  type PavedTile,
  type WalkNetwork,
} from '../../crowd/domain/walkNetwork';
import type { LevelProvider } from '../../layout/domain/elevation';
import { shoreFor } from '../../layout/domain/shoreline';
import { createBreakdowns, isBroken, repair, type Breakdowns } from './breakdowns';
import type { Depot } from './depots';
import { createGardens, TEND_TICKS, type Planting } from './gardens';
import type { Lodging } from './lodgings';
import {
  BEDS_PER_SPELL,
  createStaffRouter,
  createStaffTask,
  meanCleanliness,
  REPAIR_TICKS,
  SPELLS_PER_LOAD,
  type StaffRouter,
} from './staffRouter';
import { createLitter, litterAt, PIECE, type Litter } from './litter';
import { FETCH_TICKS, SERVE_TICKS } from './service';
import { rosterFor, STAFF_ROLES, unwatched, type Staff, type StaffRole } from './staff';
import { cleanliness, createUpkeep, NEEDS_CLEANING, type Upkeep } from './upkeep';
import type { Venue } from './venues';
import type { Weather } from './weather';

const FLAT: LevelProvider = () => 0;

const street = (length: number): PavedTile[] =>
  Array.from({ length }, (_, tileX) => ({ tileX, tileZ: 0, y: 0 }));

const networkOf = (paved: PavedTile[]): WalkNetwork =>
  walkNetworkFor({ paved, levelOf: FLAT, shore: null, tilesX: 40 });

const nodeAt = (network: WalkNetwork, tileX: number, tileZ = 0): number =>
  network.nodes.findIndex((node) => node.tileX === tileX && node.tileZ === tileZ);

const shop = (key: string, tileX: number): Venue => ({
  key,
  id: key.split('#')[0]!,
  label: key,
  role: 'food',
  satisfies: [{ need: 'hunger', amount: 0.5 }],
  capacity: 8,
  dwellSeconds: { min: 240, max: 480 },
  x: (tileX + 0.5) * TILE_VOXELS,
  z: -0.5 * TILE_VOXELS,
  tileX,
  tileZ: -1,
  tilesX: 1,
  tilesZ: 1,
  doors: [],
});

const cleaners = (count: number): Staff => ({
  count,
  role: Array.from({ length: count }, () => 'cleaner'),
  variant: new Int32Array(count),
});

const staffOn = (
  network: WalkNetwork,
  venues: readonly Venue[],
  dirt: readonly number[],
  workers = 1,
  weather: Weather = 'clear',
  duty?: () => Uint8Array,
): { router: StaffRouter; crowd: Crowd; upkeep: Upkeep } => {
  const upkeep = createUpkeep(venues.length);
  for (let venue = 0; venue < dirt.length; venue++) upkeep.level[venue] = dirt[venue]!;
  const count = Math.max(
    workers,
    rosterFor({ venues: venues.length, bathing: 0, posts: 0, stages: 0 }).cleaner,
  );
  let crowd: Crowd | null = null;
  const router = createStaffRouter({
    staff: cleaners(count),
    venues,
    network,
    upkeep: () => upkeep,
    crowd: () => crowd!,
    weather: () => weather,
    ...(duty ? { duty } : {}),
    seed: 11,
  });
  crowd = createCrowd({
    network,
    count,
    variants: 1,
    seed: 3,
    routeOf: (worker, at) => router.step(worker, at),
  });
  return { router, crowd, upkeep };
};

describe('createStaffRouter', () => {
  it('walks a cleaner towards the dirtiest venue that wants cleaning', () => {
    const network = networkOf(street(8));
    const venues = [shop('bakery#0', 1), shop('bar#0', 7)];
    const { router } = staffOn(network, venues, [0.65, 0.1]);
    for (const tileX of [0, 2, 5]) {
      expect(router.step(0, nodeAt(network, tileX)), `tile ${tileX}`).toBe(
        nodeAt(network, tileX + 1),
      );
    }
  });

  it('does not let two cleaners take the same venue', () => {
    const network = networkOf(street(8));
    const venues = [shop('bakery#0', 1), shop('bar#0', 7)];
    const { router } = staffOn(network, venues, [0.2, 0.3], 2);
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 3));
    expect(router.step(1, nodeAt(network, 4))).toBe(nodeAt(network, 5));
  });

  it('holds a cleaner still at the venue, with nothing yet cleaner for it', () => {
    const network = networkOf(street(8));
    const venues = [shop('bakery#0', 1)];
    const { router, crowd, upkeep } = staffOn(network, venues, [0.2]);
    router.step(0, nodeAt(network, 4));
    expect(router.step(0, nodeAt(network, 1))).toBe(-1);
    expect(isWaiting(crowd, 0), 'walked straight past the venue').toBe(true);
    expect(router.atWork(0)?.key).toBe('bakery#0');
    expect(router.workingCount).toBe(1);
    expect(cleanliness(upkeep, 0)).toBeCloseTo(0.2);
    for (let tick = 1; tick <= 10; tick++) router.tick(tick);
    expect(cleanliness(upkeep, 0)).toBeCloseTo(0.2);
    expect(router.workingCount).toBe(1);
  });

  it('scrubs the venue when the spell ends, and lets the cleaner go', () => {
    const network = networkOf(street(8));
    const venues = [shop('bakery#0', 1)];
    const { router, crowd, upkeep } = staffOn(network, venues, [0.2]);
    router.step(0, nodeAt(network, 4));
    router.step(0, nodeAt(network, 1));
    // A spell is fifteen to twenty-five ticks; run long enough for any draw.
    for (let tick = 1; tick <= 30; tick++) router.tick(tick);
    expect(cleanliness(upkeep, 0)).toBeGreaterThan(0.4);
    expect(router.workingCount).toBe(0);
    expect(router.atWork(0)).toBeNull();
    expect(isWaiting(crowd, 0), 'never let go of the venue').toBe(false);
    expect(cleanliness(upkeep, 0)).toBeLessThan(NEEDS_CLEANING);
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 3));
  });

  it('leaves a cleaner wandering on a plot with nothing dirty enough', () => {
    const network = networkOf(street(8));
    const venues = [shop('bakery#0', 1), shop('bar#0', 7)];
    const { router } = staffOn(network, venues, [1, 0.9]);
    expect(router.step(0, nodeAt(network, 4))).toBe(-1);
    expect(router.atWork(0)).toBeNull();
    expect(staffOn(networkOf(street(8)), [], []).router.step(0, nodeAt(network, 4))).toBe(-1);
  });

  it('never sends anybody off duty anywhere', () => {
    const network = networkOf(street(8));
    const venues = [shop('bakery#0', 1), shop('bar#0', 7)];
    const duty = Uint8Array.from([0, 1]);
    const { router } = staffOn(network, venues, [0.2, 0.3], 2, 'clear', () => duty);
    expect(router.step(0, nodeAt(network, 4))).toBe(-1);
    expect(router.step(0, nodeAt(network, 1))).toBe(-1);
    expect(router.atWork(0)).toBeNull();
    expect(router.step(1, nodeAt(network, 4)), 'the one on duty takes the dirtiest').toBe(
      nodeAt(network, 3),
    );
  });

  it('lets a cleaner taken off duty mid-spell finish it and free the venue', () => {
    const network = networkOf(street(8));
    const venues = [shop('bakery#0', 1)];
    const duty = Uint8Array.from([1, 1]);
    const { router, upkeep } = staffOn(network, venues, [0.2], 2, 'clear', () => duty);
    router.step(0, nodeAt(network, 4));
    router.step(0, nodeAt(network, 1));
    expect(router.workingCount).toBe(1);
    duty[0] = 0;
    router.tick(1);
    expect(router.workingCount).toBe(0);
    expect(router.atWork(0)).toBeNull();
    expect(cleanliness(upkeep, 0)).toBeGreaterThan(0.2);
    expect(router.step(1, nodeAt(network, 4)), 'the venue was left claimed').toBe(
      nodeAt(network, 3),
    );
  });

  it('throws away every field and every claim when the graph is rebuilt', () => {
    const network = networkOf(street(8));
    const venues = [shop('bakery#0', 1), shop('bar#0', 7)];
    const { router } = staffOn(network, venues, [0.2, 0.3], 2);
    router.step(0, nodeAt(network, 4));
    router.step(1, nodeAt(network, 4));
    expect(router.step(0, nodeAt(network, 1))).toBe(-1);
    expect(router.workingCount).toBe(1);

    const rebuilt = networkOf(street(12));
    router.rebuild([shop('bar#0', 7)], rebuilt);
    expect(router.workingCount).toBe(0);
    expect(router.atWork(0)).toBeNull();
    expect(router.step(0, nodeAt(rebuilt, 11))).toBe(nodeAt(rebuilt, 10));
    expect(router.step(1, nodeAt(rebuilt, 11))).toBe(-1);
  });
});

describe('meanCleanliness', () => {
  it('is a mean over the venues standing, and 1 on a plot with none', () => {
    const upkeep = createUpkeep(3);
    upkeep.level.set([1, 0.5, 0]);
    expect(meanCleanliness(upkeep, 3)).toBeCloseTo(0.5);
    expect(meanCleanliness(upkeep, 0)).toBe(1);
    expect(meanCleanliness(createUpkeep(0), 0)).toBe(1);
  });
});

describe('a cleaner and the weather', () => {
  const pool = (key: string, tileX: number): Venue => ({
    ...shop(key, tileX),
    role: 'activity',
    shelter: 'open',
  });

  it('is not sent across the plot to mop a venue the rain has shut', () => {
    const network = networkOf(street(8));
    const venues = [pool('swimming-pool#0', 7), shop('bakery#0', 1)];
    const clear = staffOn(network, venues, [0.1, 0.65]);
    expect(clear.router.step(0, nodeAt(network, 0)), 'the pool is the dirtier').toBe(
      nodeAt(network, 1),
    );

    const storm = staffOn(network, venues, [0.1, 0.65], 1, 'storm');
    storm.router.step(0, nodeAt(network, 0));
    for (let tick = 1; tick <= 40; tick++) storm.router.tick(tick);
    const worked = [...Array(40).keys()].map(() => storm.router.atWork(0)?.key);
    expect(worked).not.toContain('swimming-pool#0');
  });

  it('claims the shut venue again the moment the sky clears', () => {
    const network = networkOf(street(8));
    const venues = [pool('swimming-pool#0', 7), shop('bakery#0', 1)];
    let weather: Weather = 'storm';
    const upkeep = createUpkeep(venues.length);
    upkeep.level[0] = 0.1;
    upkeep.level[1] = 1;
    const staff = cleaners(
      rosterFor({ venues: venues.length, bathing: 0, posts: 0, stages: 0 }).cleaner,
    );
    let crowd: Crowd | null = null;
    const router = createStaffRouter({
      staff,
      venues,
      network,
      upkeep: () => upkeep,
      crowd: () => crowd!,
      weather: () => weather,
      seed: 11,
    });
    crowd = createCrowd({
      network,
      count: staff.count,
      variants: 1,
      seed: 3,
      routeOf: (worker, at) => router.step(worker, at),
    });
    expect(router.step(0, nodeAt(network, 0))).toBe(-1);
    weather = 'clear';
    expect(router.step(0, nodeAt(network, 0))).toBe(nodeAt(network, 1));
  });
});

const littered = (tiles: readonly (readonly [number, number])[]): Litter => {
  const litter = createLitter(8, 1);
  for (const [tileX, level] of tiles) litter.level[tileX] = level;
  return litter;
};

describe('sweeping the paths', () => {
  const sweepersOn = (
    network: WalkNetwork,
    venues: readonly Venue[],
    dirt: readonly number[],
    litter: Litter,
    workers = 1,
  ): { router: StaffRouter; crowd: Crowd; upkeep: Upkeep } => {
    const upkeep = createUpkeep(venues.length);
    for (let venue = 0; venue < dirt.length; venue++) upkeep.level[venue] = dirt[venue]!;
    let crowd: Crowd | null = null;
    const router = createStaffRouter({
      staff: cleaners(workers),
      venues,
      network,
      upkeep: () => upkeep,
      crowd: () => crowd!,
      litter: () => litter,
      seed: 11,
    });
    crowd = createCrowd({
      network,
      count: workers,
      variants: 1,
      seed: 3,
      routeOf: (worker, at) => router.step(worker, at),
    });
    return { router, crowd, upkeep };
  };

  it('walks a cleaner with no dirty venue to a littered tile, and sweeps it', () => {
    const network = networkOf(street(8));
    const litter = littered([[6, 0.75]]);
    const { router, crowd } = sweepersOn(network, [], [], litter);
    expect(router.step(0, nodeAt(network, 2))).toBe(nodeAt(network, 3));
    expect(router.step(0, nodeAt(network, 5))).toBe(nodeAt(network, 6));
    expect(router.step(0, nodeAt(network, 6))).toBe(-1);
    expect(isWaiting(crowd, 0), 'walked straight past the litter').toBe(true);
    expect(router.atWork(0), 'a tile is not a venue').toBeNull();
    expect(router.workingCount).toBe(1);
    expect(litterAt(litter, 6, 0)).toBe(0.75);

    for (let tick = 1; tick <= 10; tick++) router.tick(tick);
    expect(litterAt(litter, 6, 0)).toBe(0);
    expect(router.workingCount).toBe(0);
    expect(isWaiting(crowd, 0), 'never let go of the tile').toBe(false);
  });

  it('takes a dirty venue before a littered tile', () => {
    const network = networkOf(street(8));
    const litter = littered([[6, 1]]);
    const { router } = sweepersOn(network, [shop('bakery#0', 1)], [0.2], litter);
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 3));
  });

  it('walks to a single piece rather than wandering', () => {
    const network = networkOf(street(8));
    const litter = littered([[6, PIECE]]);
    const { router } = sweepersOn(network, [], [], litter);
    expect(router.step(0, nodeAt(network, 2))).toBe(nodeAt(network, 3));
  });

  it('sweeps the tiles they walk over without stopping', () => {
    const network = networkOf(street(8));
    const litter = littered([
      [3, PIECE],
      [6, 1],
    ]);
    const { router } = sweepersOn(network, [], [], litter);
    expect(router.step(0, nodeAt(network, 2)), 'the worst tile first').toBe(nodeAt(network, 3));
    expect(router.step(0, nodeAt(network, 3))).toBe(nodeAt(network, 4));
    expect(litterAt(litter, 3, 0)).toBe(0);
    expect(router.workingCount).toBe(0);
    expect(router.taskOf(0).tile, 'still on the way to the worst').toBe(6);
  });

  it('leaves a tile another cleaner is on the way to', () => {
    const network = networkOf(street(8));
    const litter = littered([[6, 1]]);
    const { router } = sweepersOn(network, [], [], litter, 2);
    router.step(0, nodeAt(network, 4));
    router.step(1, nodeAt(network, 6));
    expect(litterAt(litter, 6, 0)).toBe(1);
  });

  it('never lets two cleaners claim the same tile', () => {
    const network = networkOf(street(8));
    const litter = littered([
      [1, 0.5],
      [6, 1],
    ]);
    const { router } = sweepersOn(network, [], [], litter, 2);
    expect(router.step(0, nodeAt(network, 4)), 'the worst tile first').toBe(nodeAt(network, 5));
    expect(router.step(1, nodeAt(network, 4))).toBe(nodeAt(network, 3));
  });

  it('lets the claim go when a rebuild renumbers the graph', () => {
    const network = networkOf(street(8));
    const litter = littered([[6, 1]]);
    const { router } = sweepersOn(network, [], [], litter, 2);
    router.step(0, nodeAt(network, 4));
    expect(router.step(1, nodeAt(network, 4))).toBe(-1);
    router.rebuild([], network);
    expect(router.step(1, nodeAt(network, 4))).toBe(nodeAt(network, 5));
  });
});

const crew = (roles: readonly StaffRole[]): Staff => ({
  count: roles.length,
  role: roles,
  variant: Int32Array.from(roles, (role) => STAFF_ROLES.indexOf(role)),
});

const crewOn = (
  network: WalkNetwork,
  venues: readonly Venue[],
  roles: readonly StaffRole[],
  options: {
    readonly occupants?: readonly number[];
    readonly weather?: () => Weather;
    readonly dirt?: readonly number[];
    readonly litter?: Litter;
    readonly booked?: (venue: number) => boolean;
    readonly hosting?: () => readonly { readonly venue: number; readonly until: number }[];
    readonly shut?: (venue: number) => boolean;
  } = {},
): { router: StaffRouter; crowd: Crowd; upkeep: Upkeep } => {
  const upkeep = createUpkeep(venues.length);
  for (const [venue, level] of (options.dirt ?? []).entries()) upkeep.level[venue] = level;
  const staff = crew(roles);
  let crowd: Crowd | null = null;
  const router = createStaffRouter({
    staff,
    venues,
    network,
    upkeep: () => upkeep,
    crowd: () => crowd!,
    ...(options.weather ? { weather: options.weather } : {}),
    ...(options.occupants ? { occupants: (venue: number) => options.occupants![venue] ?? 0 } : {}),
    ...(options.litter ? { litter: () => options.litter! } : {}),
    ...(options.booked ? { booked: options.booked } : {}),
    ...(options.hosting ? { hosting: options.hosting } : {}),
    ...(options.shut ? { shut: options.shut } : {}),
    seed: 11,
  });
  crowd = createCrowd({
    network,
    count: staff.count,
    variants: STAFF_ROLES.length,
    variantOf: (worker) => staff.variant[worker] ?? 0,
    seed: 3,
    routeOf: (worker, at) => router.step(worker, at),
    roamsBeach: false,
  });
  return { router, crowd, upkeep };
};

const stage = (key: string, tileX: number): Venue => ({
  ...shop(key, tileX),
  role: 'activity',
  satisfies: [{ need: 'fun', amount: 0.9 }],
  stage: true,
});

const pool = (key: string, tileX: number): Venue => ({
  ...shop(key, tileX),
  role: 'activity',
  satisfies: [{ need: 'fun', amount: 0.8 }],
  shelter: 'open',
  bathing: true,
});

describe('an animator', () => {
  it('walks to the busiest open stage', () => {
    const network = networkOf(street(8));
    const venues = [stage('kids-club#0', 1), stage('game-hall#0', 7)];
    const { router } = crewOn(network, venues, ['animator'], { occupants: [2, 9] });
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 5));
    expect(router.step(0, nodeAt(network, 7))).toBe(-1);
    expect(router.performingAt(1)).toBe(true);
    expect(router.performingAt(0)).toBe(false);
    expect(router.atWork(0)?.key).toBe('game-hall#0');
  });

  it('never puts two shows on one stage', () => {
    const network = networkOf(street(8));
    const venues = [stage('kids-club#0', 1), stage('game-hall#0', 7)];
    const { router } = crewOn(network, venues, ['animator', 'animator'], { occupants: [2, 9] });
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 5));
    expect(router.step(1, nodeAt(network, 4)), 'took the stage already taken').toBe(
      nodeAt(network, 3),
    );
  });

  it('ends the show after its spell and moves on to another stage', () => {
    const network = networkOf(street(8));
    const venues = [stage('kids-club#0', 1), stage('game-hall#0', 7)];
    const { router, crowd } = crewOn(network, venues, ['animator'], { occupants: [2, 9] });
    router.step(0, nodeAt(network, 4));
    router.step(0, nodeAt(network, 7));
    for (let tick = 1; tick < 60; tick++) router.tick(tick);
    expect(router.performingAt(1), 'a show is at least an hour').toBe(true);
    // A show is an hour or two; run long enough for any draw.
    for (let tick = 60; tick <= 130; tick++) router.tick(tick);
    expect(router.performingAt(1)).toBe(false);
    expect(router.workingCount).toBe(0);
    expect(isWaiting(crowd, 0), 'never let go of the stage').toBe(false);
    expect(router.step(0, nodeAt(network, 7)), 'went back to the stage it left').toBe(
      nodeAt(network, 6),
    );
  });

  it('plays to no empty room, and ends a show once its audience has gone', () => {
    const network = networkOf(street(8));
    const venues = [stage('kids-club#0', 1), stage('game-hall#0', 7)];
    const occupants = [0, 0];
    const { router } = crewOn(network, venues, ['animator'], { occupants });
    expect(router.step(0, nodeAt(network, 4))).toBe(-1);
    occupants[1] = 3;
    router.step(0, nodeAt(network, 4));
    router.step(0, nodeAt(network, 7));
    router.tick(1);
    expect(router.performingAt(1)).toBe(true);
    occupants[1] = 0;
    router.tick(2);
    expect(router.performingAt(1)).toBe(false);
  });

  it('leaves the stage to a cleaner who wants to scrub it, and is not a cleaner itself', () => {
    const network = networkOf(street(8));
    const venues = [stage('kids-club#0', 7)];
    const { router, upkeep } = crewOn(network, venues, ['animator', 'cleaner'], { dirt: [0.2] });
    router.step(0, nodeAt(network, 4));
    router.step(0, nodeAt(network, 7));
    expect(router.step(1, nodeAt(network, 4)), 'the show kept the cleaner out').toBe(
      nodeAt(network, 5),
    );
    for (let tick = 1; tick <= 130; tick++) router.tick(tick);
    expect(cleanliness(upkeep, 0), 'the animator scrubbed').toBeCloseTo(0.2);
  });
});

describe('an animator and the programme', () => {
  const venues = [stage('kids-club#0', 1), stage('game-hall#0', 7)];

  it('puts no show on a stage under renovation', () => {
    const network = networkOf(street(8));
    const { router } = crewOn(network, venues, ['animator'], {
      occupants: [2, 9],
      shut: (venue) => venue === 1,
    });
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 3));
  });

  it('puts no show of their own on a booked stage', () => {
    const network = networkOf(street(8));
    const { router } = crewOn(network, venues, ['animator'], {
      occupants: [2, 9],
      booked: (venue) => venue === 1,
    });
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 3));
  });

  it('walks to a hosted stage, however quiet, and works it until the event ends', () => {
    const network = networkOf(street(8));
    const { router } = crewOn(network, venues, ['animator'], {
      occupants: [2, 9],
      booked: (venue) => venue === 0,
      hosting: () => [{ venue: 0, until: 300 }],
    });
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 3));
    expect(router.step(0, nodeAt(network, 1))).toBe(-1);
    for (let tick = 1; tick < 300; tick++) router.tick(tick);
    expect(router.performingAt(0)).toBe(true);
    router.tick(300);
    expect(router.performingAt(0)).toBe(false);
  });

  it('stretches a show already on into the event booked after it', () => {
    const network = networkOf(street(8));
    let hosting: { venue: number; until: number }[] = [];
    const { router } = crewOn(network, venues, ['animator'], {
      occupants: [2, 9],
      hosting: () => hosting,
    });
    router.step(0, nodeAt(network, 4));
    router.step(0, nodeAt(network, 7));
    expect(router.performingAt(1)).toBe(true);
    hosting = [{ venue: 1, until: 400 }];
    for (let tick = 1; tick < 400; tick++) router.tick(tick);
    expect(router.performingAt(1)).toBe(true);
    router.tick(400);
    expect(router.performingAt(1)).toBe(false);
  });

  it('runs exactly as before with nothing booked', () => {
    const network = networkOf(street(8));
    const run = (options: Parameters<typeof crewOn>[3]) => {
      const { router } = crewOn(network, venues, ['animator', 'animator', 'cleaner'], options);
      for (let tick = 1; tick <= 400; tick++) {
        for (let worker = 0; worker < 3; worker++)
          router.step(worker, nodeAt(network, (tick + worker) % 8));
        router.tick(tick);
      }
      return router.snapshot();
    };
    const bare = run({ occupants: [2, 9], dirt: [0.3, 0.5] });
    const inert = run({
      occupants: [2, 9],
      dirt: [0.3, 0.5],
      booked: () => false,
      hosting: () => [],
    });
    expect(inert).toEqual(bare);
  });
});

describe('a lifeguard at the pool', () => {
  it('takes an unwatched pool and stays on post past any spell', () => {
    const network = networkOf(street(8));
    const venues = [shop('bakery#0', 1), pool('swimming-pool#0', 7)];
    const { router, crowd } = crewOn(network, venues, ['lifeguard']);
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 5));
    expect(router.step(0, nodeAt(network, 7))).toBe(-1);
    for (let tick = 1; tick <= 1000; tick++) router.tick(tick);
    expect(router.watching(1)).toBe(true);
    expect(router.watching(0)).toBe(false);
    expect(router.atWork(0)?.key).toBe('swimming-pool#0');
    expect(isWaiting(crowd, 0)).toBe(true);
  });

  it('leaves the second of two pools unwatched when there is one lifeguard', () => {
    const network = networkOf(street(8));
    const venues = [pool('swimming-pool#0', 1), pool('swimming-pool#1', 7)];
    const { router } = crewOn(network, venues, ['lifeguard'], { occupants: [0, 5] });
    router.step(0, nodeAt(network, 4));
    router.step(0, nodeAt(network, 7));
    expect(
      unwatched(
        venues,
        (venue) => router.watching(venue),
        0,
        () => true,
      ),
    ).toEqual(new Set(['swimming-pool#0']));
  });

  it('waits out a storm at the door and goes back in when it clears', () => {
    const network = networkOf(street(8));
    const venues = [pool('swimming-pool#0', 7)];
    let weather: Weather = 'clear';
    const { router, crowd } = crewOn(network, venues, ['lifeguard'], { weather: () => weather });
    router.step(0, nodeAt(network, 4));
    router.step(0, nodeAt(network, 7));
    const inside = crowd.z[0]!;
    weather = 'storm';
    router.tick(1);
    const door = network.nodes[nodeAt(network, 7)]!;
    expect(crowd.z[0]).toBeCloseTo(door.z);
    expect(isWaiting(crowd, 0)).toBe(true);
    expect(router.watching(0), 'gave up the post in the rain').toBe(true);
    weather = 'clear';
    router.tick(2);
    expect(crowd.z[0]).toBeCloseTo(inside);
  });

  it('waits at the door of a pool under renovation, and watches no pool shut before they came', () => {
    const network = networkOf(street(8));
    const venues = [pool('swimming-pool#0', 7)];
    let shut = false;
    const { router, crowd } = crewOn(network, venues, ['lifeguard'], { shut: () => shut });
    router.step(0, nodeAt(network, 4));
    router.step(0, nodeAt(network, 7));
    const inside = crowd.z[0]!;
    shut = true;
    router.tick(1);
    expect(crowd.z[0]).toBeCloseTo(network.nodes[nodeAt(network, 7)]!.z);
    shut = false;
    router.tick(2);
    expect(crowd.z[0]).toBeCloseTo(inside);

    const closed = crewOn(network, venues, ['lifeguard'], { shut: () => true });
    expect(closed.router.step(0, nodeAt(network, 4))).toBe(-1);
    expect(closed.router.guarded(0)).toBe(false);
  });

  it('counts a pool as guarded while its lifeguard is still on the way', () => {
    const network = networkOf(street(8));
    const venues = [pool('swimming-pool#0', 7)];
    const { router } = crewOn(network, venues, ['lifeguard']);
    expect(router.guarded(0)).toBe(false);
    router.step(0, nodeAt(network, 4));
    expect(router.guarded(0)).toBe(true);
    expect(router.watching(0), 'safer before anybody arrived').toBe(false);
  });

  it('goes back to the same pool after an edit, however busy the other one is', () => {
    const network = networkOf(street(8));
    const venues = [pool('swimming-pool#0', 1), pool('swimming-pool#1', 7)];
    const occupants = [0, 5];
    const { router } = crewOn(network, venues, ['lifeguard'], { occupants });
    router.step(0, nodeAt(network, 4));
    router.step(0, nodeAt(network, 7));
    expect(router.watching(1)).toBe(true);
    occupants[0] = 20;
    router.rebuild(venues, network);
    expect(router.watching(1)).toBe(false);
    expect(router.guarded(1), 'reported unwatched the moment the plot was edited').toBe(true);
    expect(router.step(0, nodeAt(network, 7))).toBe(-1);
    expect(router.watching(1)).toBe(true);
  });

  it('forgets the pool kept across an edit for a lifeguard let go', () => {
    const network = networkOf(street(8));
    const venues = [pool('swimming-pool#0', 7)];
    const { router } = crewOn(network, venues, ['lifeguard']);
    router.step(0, nodeAt(network, 4));
    router.step(0, nodeAt(network, 7));
    router.rebuild(venues, network);
    router.clockOff(0);
    expect(router.guarded(0)).toBe(false);
  });
});

const untilSeated = (router: StaffRouter, crowd: Crowd): boolean => {
  for (let step = 0; step < 6000; step++) {
    stepCrowd(crowd, MAX_STEP);
    if (router.watchingBeach) return true;
  }
  return false;
};

describe('a lifeguard on a tower', () => {
  const shore = shoreFor({
    tilesX: 20,
    tilesZ: 20,
    shore: { inset: 1, beach: 6, wave: 0, seed: 1 },
  });
  const paved: PavedTile[] = Array.from({ length: 8 }, (_, index) => ({
    tileX: 10,
    tileZ: 10 + index,
    y: 0,
  }));
  const TOWER = { tileX: 13, tileZ: 13 } as const;
  const seat: SeatSpot = {
    x: (TOWER.tileX + 0.4) * TILE_VOXELS,
    z: (TOWER.tileZ + 0.6) * TILE_VOXELS,
    y: BEACH_SURFACE + 20,
    heading: 0,
    pose: 'sit',
    tileX: TOWER.tileX,
    tileZ: TOWER.tileZ,
    post: 'lifeguard',
  };
  // The tower stands on its own seat, as a placed one does, so the leg must end beside it.
  const beach = walkNetworkFor({
    paved,
    levelOf: FLAT,
    shore,
    tilesX: 20,
    seats: [seat],
    obstacles: [
      { x: TOWER.tileX * TILE_VOXELS, z: TOWER.tileZ * TILE_VOXELS, width: 16, depth: 16 },
    ],
  });

  it('walks over the sand to the tower and sits on its seat', () => {
    expect(beach.posts).toHaveLength(1);
    expect(blockedAt(beach.sand!, seat.x, seat.z), 'the seat is on open sand').toBe(true);
    const post = beach.posts[0]!;
    const { router, crowd } = crewOn(beach, [], ['lifeguard']);
    expect(untilSeated(router, crowd), 'never reached the tower').toBe(true);
    expect(crowd.seat[0]).toBe(post);
    expect(restingOn(crowd, 0)).toBe(RESTING.sitting);
    expect(crowd.x[0]).toBeCloseTo(seat.x);
    expect(crowd.z[0]).toBeCloseTo(seat.z);
    for (let tick = 1; tick <= 1000; tick++) router.tick(tick);
    expect(crowd.seat[0], 'climbed down again').toBe(post);
  });

  it('watches the beach once sat, and stays up through a storm', () => {
    const post = beach.posts[0]!;
    let weather: Weather = 'clear';
    const { router, crowd } = crewOn(beach, [], ['lifeguard'], { weather: () => weather });
    expect(router.watchingBeach, 'watching before anybody is up there').toBe(false);
    expect(untilSeated(router, crowd)).toBe(true);
    const water = [{ ...pool('beach', 0), key: 'beach' }, pool('swimming-pool#0', 7)];
    const watching = (venue: number): boolean => venue === 0 && router.watchingBeach;
    expect(unwatched(water, watching, 1, () => true)).toEqual(new Set(['swimming-pool#0']));
    weather = 'storm';
    for (let tick = 1; tick <= 10; tick++) router.tick(tick);
    expect(router.watchingBeach).toBe(true);
    expect(crowd.seat[0]).toBe(post);
  });

  it('prefers a pool inside the resort to the tower', () => {
    const venues = [{ ...pool('swimming-pool#0', 11), tileZ: 11, z: 11.5 * TILE_VOXELS }];
    const { router, crowd } = crewOn(beach, venues, ['lifeguard']);
    for (let step = 0; step < 6000 && !router.watching(0); step++) stepCrowd(crowd, MAX_STEP);
    expect(router.watching(0), 'never reached the pool').toBe(true);
    expect(router.watchingBeach).toBe(false);
  });
});

const brokenAt = (venues: number, since: readonly (number | null)[]): Breakdowns => {
  const breakdowns = createBreakdowns(venues);
  for (const [venue, tick] of since.entries()) {
    if (tick === null) continue;
    breakdowns.broken[venue] = 1;
    breakdowns.since[venue] = tick;
  }
  return breakdowns;
};

describe('breakdowns', () => {
  const repairCrewOn = (
    venues: readonly Venue[],
    roles: readonly StaffRole[],
    breakdowns: Breakdowns,
    dirt: readonly number[] = [],
  ): { router: StaffRouter; network: WalkNetwork; upkeep: Upkeep } => {
    const network = networkOf(street(8));
    const upkeep = createUpkeep(venues.length);
    for (const [venue, level] of dirt.entries()) upkeep.level[venue] = level;
    const staff = crew(roles);
    let crowd: Crowd | null = null;
    const router = createStaffRouter({
      staff,
      venues,
      network,
      upkeep: () => upkeep,
      breakdowns: () => breakdowns,
      crowd: () => crowd!,
      seed: 11,
    });
    crowd = createCrowd({
      network,
      count: staff.count,
      variants: STAFF_ROLES.length,
      variantOf: (worker) => staff.variant[worker] ?? 0,
      seed: 3,
      routeOf: (worker, at) => router.step(worker, at),
    });
    return { router, network, upkeep };
  };

  it('does not send a cleaner to scrub a venue that is broken, however dirty', () => {
    const venues = [shop('bakery#0', 1), shop('bar#0', 7)];
    const { router, network } = repairCrewOn(venues, ['cleaner'], brokenAt(2, [5]), [0.1, 0.5]);
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 5));
  });

  it('walks a mechanic to the broken venue and mends it once the spell is done', () => {
    const breakdowns = brokenAt(2, [null, 5]);
    const venues = [shop('bakery#0', 1), shop('bar#0', 7)];
    const { router, network } = repairCrewOn(venues, ['mechanic'], breakdowns);
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 5));
    expect(router.step(0, nodeAt(network, 7))).toBe(-1);
    expect(router.atWork(0)?.key).toBe('bar#0');
    for (let tick = 1; tick < REPAIR_TICKS.min; tick++) router.tick(tick);
    expect(isBroken(breakdowns, 1), 'mended before the spell was up').toBe(true);
    for (let tick = REPAIR_TICKS.min; tick <= REPAIR_TICKS.max; tick++) router.tick(tick);
    expect(isBroken(breakdowns, 1)).toBe(false);
    expect(router.workingCount).toBe(0);
    expect(router.step(0, nodeAt(network, 7)), 'nothing left to mend, so they stay put').toBe(-1);
  });

  it('mends what has been down longest first', () => {
    const venues = [shop('bakery#0', 1), shop('bar#0', 7)];
    const { router, network } = repairCrewOn(venues, ['mechanic'], brokenAt(2, [50, 10]));
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 5));
  });

  it('never sends two mechanics to the same venue', () => {
    const venues = [shop('bakery#0', 1), shop('bar#0', 7)];
    const both = repairCrewOn(venues, ['mechanic', 'mechanic'], brokenAt(2, [10, 20]));
    expect(both.router.step(0, nodeAt(both.network, 4))).toBe(nodeAt(both.network, 3));
    expect(both.router.step(1, nodeAt(both.network, 4))).toBe(nodeAt(both.network, 5));
    const one = repairCrewOn(venues, ['mechanic', 'mechanic'], brokenAt(2, [10, null]));
    expect(one.router.step(0, nodeAt(one.network, 4))).toBe(nodeAt(one.network, 3));
    expect(one.router.step(1, nodeAt(one.network, 4))).toBe(-1);
  });
});

const walkUntil = (
  router: StaffRouter,
  crowd: Crowd,
  done: () => boolean,
  onStep: () => void = () => {},
): void => {
  let tick = 0;
  for (let step = 0; step < 8000 && !done(); step++) {
    stepCrowd(crowd, MAX_STEP);
    onStep();
    if (step % 4 === 0) router.tick(++tick);
  }
};

describe('a mechanic on the beach', () => {
  const shore = shoreFor({
    tilesX: 20,
    tilesZ: 20,
    shore: { inset: 1, beach: 6, wave: 0, seed: 1 },
  });
  const paved: PavedTile[] = Array.from({ length: 8 }, (_, index) => ({
    tileX: 10,
    tileZ: 4 + index,
    y: 0,
  }));
  const beach = walkNetworkFor({
    paved,
    levelOf: FLAT,
    shore,
    tilesX: 20,
    obstacles: [{ x: 4 * TILE_VOXELS, z: 14 * TILE_VOXELS, width: 16, depth: 16 }],
  });
  const pedalos: Venue = {
    ...shop('pedalo-rental#0', 4),
    role: 'activity',
    tileZ: 14,
    z: 14.5 * TILE_VOXELS,
    reliability: 40,
  };

  it('walks over the sand to a broken building with no door on the paving, and mends it', () => {
    const breakdowns = createBreakdowns(1);
    breakdowns.broken[0] = 1;
    const staff = crew(['mechanic']);
    let crowd: Crowd | null = null;
    const router = createStaffRouter({
      staff,
      venues: [pedalos],
      network: beach,
      upkeep: () => createUpkeep(1),
      breakdowns: () => breakdowns,
      crowd: () => crowd!,
      seed: 11,
    });
    crowd = createCrowd({
      network: beach,
      count: 1,
      variants: STAFF_ROLES.length,
      variantOf: () => STAFF_ROLES.indexOf('mechanic'),
      seed: 3,
      routeOf: (worker, at) => router.step(worker, at),
      roamsBeach: false,
    });
    let tick = 0;
    let wentOnSand = false;
    for (let step = 0; step < 8000 && isBroken(breakdowns, 0); step++) {
      stepCrowd(crowd, MAX_STEP);
      if (crowd.z[0]! > 12 * TILE_VOXELS) wentOnSand = true;
      if (step % 4 === 0) router.tick(++tick);
    }
    expect(isBroken(breakdowns, 0), 'never mended').toBe(false);
    expect(wentOnSand, 'mended it from the paving').toBe(true);
    for (let step = 0; step < 4000; step++) stepCrowd(crowd, MAX_STEP);
    expect(crowd.z[0]!, 'left standing on the sand').toBeLessThan(12 * TILE_VOXELS);
  });
  const { reliability: _reliable, ...shower } = { ...pedalos, key: 'beach-shower#0' };
  const kiosk: Venue = { ...shop('kiosk#0', 11), tileZ: 5, z: 5.5 * TILE_VOXELS };

  it('walks a lifeguard over the sand to water sports, and keeps the post through a storm', () => {
    const { reliability: _motors, ...base } = { ...pedalos, key: 'water-sports#0' };
    const waterSports: Venue = { ...base, shelter: 'open', bathing: true };
    let weather: Weather = 'clear';
    const { router, crowd } = crewOn(beach, [waterSports], ['lifeguard'], {
      weather: () => weather,
    });
    let wentOnSand = false;
    walkUntil(
      router,
      crowd,
      () => router.watching(0),
      () => {
        if (crowd.z[0]! > 12 * TILE_VOXELS) wentOnSand = true;
      },
    );
    expect(router.watching(0), 'nobody came').toBe(true);
    expect(wentOnSand, 'watched it from the paving').toBe(true);
    expect(router.atWork(0)?.key).toBe('water-sports#0');
    const post = { x: crowd.x[0]!, z: crowd.z[0]! };
    weather = 'storm';
    for (let tick = 10_000; tick < 10_010; tick++) router.tick(tick);
    expect(router.watching(0)).toBe(true);
    expect(crowd.x[0]).toBeCloseTo(post.x);
    expect(crowd.z[0]).toBeCloseTo(post.z);
  });

  it('walks a cleaner sent there over the sand too, and scrubs it', () => {
    const upkeep = createUpkeep(1);
    upkeep.level[0] = 0.4;
    let crowd: Crowd | null = null;
    const router = createStaffRouter({
      staff: cleaners(1),
      venues: [shower],
      network: beach,
      upkeep: () => upkeep,
      crowd: () => crowd!,
      seed: 11,
    });
    crowd = createCrowd({
      network: beach,
      count: 1,
      variants: 1,
      seed: 3,
      routeOf: (worker, at) => router.step(worker, at),
      roamsBeach: false,
    });
    expect(router.order('cleaner', { venue: 0 })).toBe(true);
    let tick = 0;
    let wentOnSand = false;
    for (let step = 0; step < 8000 && router.ordersOf().length > 0; step++) {
      stepCrowd(crowd, MAX_STEP);
      if (crowd.z[0]! > 12 * TILE_VOXELS) wentOnSand = true;
      if (step % 4 === 0) router.tick(++tick);
    }
    expect(router.ordersOf(), 'nobody came').toEqual([]);
    expect(wentOnSand, 'scrubbed it from the paving').toBe(true);
    expect(cleanliness(upkeep, 0)).toBeGreaterThan(0.4);
  });

  const beachCleanersOn = (
    venues: readonly Venue[],
    dirt: readonly number[],
    options: {
      readonly litter?: Litter;
      readonly count?: number;
    } = {},
  ): { router: StaffRouter; crowd: Crowd; upkeep: Upkeep } => {
    const upkeep = createUpkeep(venues.length);
    for (const [venue, level] of dirt.entries()) upkeep.level[venue] = level;
    let crowd: Crowd | null = null;
    const router = createStaffRouter({
      staff: cleaners(options.count ?? 1),
      venues,
      network: beach,
      upkeep: () => upkeep,
      crowd: () => crowd!,
      ...(options.litter ? { litter: () => options.litter! } : {}),
      seed: 11,
    });
    crowd = createCrowd({
      network: beach,
      count: options.count ?? 1,
      variants: 1,
      seed: 3,
      routeOf: (worker, at) => router.step(worker, at),
      roamsBeach: false,
    });
    return { router, crowd, upkeep };
  };

  it('walks a cleaner over the sand to a dirty building there of their own choice', () => {
    const { router, crowd, upkeep } = beachCleanersOn([shower], [0.4]);
    let wentOnSand = false;
    walkUntil(
      router,
      crowd,
      () => cleanliness(upkeep, 0) > 0.5,
      () => {
        if (crowd.z[0]! > 12 * TILE_VOXELS) wentOnSand = true;
      },
    );
    expect(cleanliness(upkeep, 0), 'never scrubbed').toBeGreaterThan(0.5);
    expect(wentOnSand, 'scrubbed it from the paving').toBe(true);
    for (let step = 0; step < 4000; step++) stepCrowd(crowd, MAX_STEP);
    expect(crowd.z[0]!, 'left standing on the sand').toBeLessThan(12 * TILE_VOXELS);
  });

  it('still takes a dirtier venue on the paving before one on the sand', () => {
    const { router } = beachCleanersOn([shower, kiosk], [0.4, 0.1]);
    expect(router.step(0, nodeAt(beach, 10, 8))).toBe(nodeAt(beach, 10, 7));
  });

  const SAND = { tileX: 13, tileZ: 14 } as const;
  const sandTile = SAND.tileZ * 20 + SAND.tileX;
  const beachLitter = (onPaving: number = 0): Litter => {
    const litter = createLitter(20, 20);
    litter.level[sandTile] = PIECE;
    litter.level[5 * 20 + 10] = onPaving;
    return litter;
  };

  it('walks a cleaner over the sand to littered beach, sweeps it there and walks back', () => {
    const litter = beachLitter();
    const { router, crowd } = beachCleanersOn([], [], { litter });
    let wentOnSand = false;
    walkUntil(
      router,
      crowd,
      () => router.taskOf(0).working,
      () => {
        if (crowd.z[0]! > 12 * TILE_VOXELS) wentOnSand = true;
      },
    );
    expect(router.taskOf(0)).toMatchObject({ kind: 'sweep', tile: sandTile, working: true });
    expect(wentOnSand, 'swept it from the paving').toBe(true);
    expect(crowd.z[0]!).toBeGreaterThan(12 * TILE_VOXELS);
    walkUntil(router, crowd, () => litterAt(litter, SAND.tileX, SAND.tileZ) === 0);
    expect(litterAt(litter, SAND.tileX, SAND.tileZ), 'never swept').toBe(0);
    for (let step = 0; step < 4000; step++) stepCrowd(crowd, MAX_STEP);
    expect(crowd.z[0]!, 'left standing on the sand').toBeLessThan(12 * TILE_VOXELS);
  });

  const TIDELINE = [12, 14, 16].map((tileX) => ({ tileX, tileZ: 16 }));
  const tidelineLitter = (): Litter => {
    const litter = createLitter(20, 20);
    for (const { tileX, tileZ } of TIDELINE) litter.level[tileZ * 20 + tileX] = PIECE;
    return litter;
  };
  const tidelineLeft = (litter: Litter): number =>
    TIDELINE.filter(({ tileX, tileZ }) => litterAt(litter, tileX, tileZ) > 0).length;

  it('sweeps a tideline in one round, walking along the sand between the tiles', () => {
    const litter = tidelineLitter();
    const { router, crowd } = beachCleanersOn([], [], { litter });
    let backOnPaving = false;
    walkUntil(
      router,
      crowd,
      () => tidelineLeft(litter) === 0,
      () => {
        const left = tidelineLeft(litter);
        if (left > 0 && left < TIDELINE.length && crowd.z[0]! < 12 * TILE_VOXELS) {
          backOnPaving = true;
        }
      },
    );
    expect(tidelineLeft(litter), 'left some of it').toBe(0);
    expect(backOnPaving, 'walked back to the paving between tiles').toBe(false);
    for (let step = 0; step < 4000; step++) stepCrowd(crowd, MAX_STEP);
    expect(crowd.z[0]!, 'left standing on the sand').toBeLessThan(12 * TILE_VOXELS);
  });

  it('leaves a patch of sand to the cleaner already sweeping it', () => {
    const litter = tidelineLitter();
    const { router } = beachCleanersOn([], [], { litter, count: 2 });
    router.step(0, nodeAt(beach, 10, 8));
    expect(router.taskOf(0).kind).toBe('sweep');
    router.step(1, nodeAt(beach, 10, 8));
    expect(router.taskOf(1).kind).not.toBe('sweep');
  });

  it('takes an order to sweep littered beach, and ends it once swept', () => {
    const litter = beachLitter();
    const { router, crowd } = beachCleanersOn([], [], { litter });
    expect(router.order('cleaner', { tile: sandTile })).toBe(true);
    let wentOnSand = false;
    walkUntil(
      router,
      crowd,
      () => router.ordersOf().length === 0,
      () => {
        if (router.taskOf(0).ordered && crowd.z[0]! > 12 * TILE_VOXELS) wentOnSand = true;
      },
    );
    expect(router.ordersOf(), 'nobody came').toEqual([]);
    expect(wentOnSand, 'never walked there on the order').toBe(true);
    expect(litterAt(litter, SAND.tileX, SAND.tileZ)).toBe(0);
  });
});

const cottage = (key: string, tileX: number): Lodging => ({
  key,
  id: key.split('#')[0]!,
  label: key,
  beds: 4,
  dwellSeconds: { min: 25_200, max: 32_400 },
  x: (tileX + 0.5) * TILE_VOXELS,
  z: -0.5 * TILE_VOXELS,
  tileX,
  tileZ: -1,
  tilesX: 1,
  tilesZ: 1,
  doors: [],
});

describe('making up rooms', () => {
  const housekeepersOn = (
    network: WalkNetwork,
    parts: {
      readonly venues?: readonly Venue[];
      readonly dirt?: readonly number[];
      readonly lodgings?: readonly Lodging[];
      readonly unmade: number[];
      readonly workers?: number;
    },
  ): { router: StaffRouter; crowd: Crowd; made: [number, number][] } => {
    const venues = parts.venues ?? [];
    const upkeep = createUpkeep(venues.length);
    for (const [venue, level] of (parts.dirt ?? []).entries()) upkeep.level[venue] = level;
    const workers = parts.workers ?? 1;
    const made: [number, number][] = [];
    const beds = {
      unmadeAt: (lodging: number) => parts.unmade[lodging] ?? 0,
      make: (lodging: number, most: number) => {
        made.push([lodging, most]);
        parts.unmade[lodging] = Math.max(0, parts.unmade[lodging]! - most);
      },
    };
    let crowd: Crowd | null = null;
    const router = createStaffRouter({
      staff: cleaners(workers),
      venues,
      network,
      upkeep: () => upkeep,
      crowd: () => crowd!,
      beds: () => beds,
      ...(parts.lodgings ? { lodgings: parts.lodgings } : {}),
      seed: 11,
    });
    crowd = createCrowd({
      network,
      count: workers,
      variants: 1,
      seed: 3,
      routeOf: (worker, at) => router.step(worker, at),
    });
    return { router, crowd, made };
  };

  it('sends an idle cleaner to unmade beds before a dirty venue', () => {
    const network = networkOf(street(8));
    const { router } = housekeepersOn(network, {
      venues: [shop('bakery#0', 1)],
      dirt: [0.1],
      lodgings: [cottage('cottage#0', 7)],
      unmade: [2],
    });
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 5));
  });

  it('makes up BEDS_PER_SPELL beds in a spell, and lets the cleaner go', () => {
    const network = networkOf(street(8));
    const unmade = [10];
    const { router, crowd, made } = housekeepersOn(network, {
      lodgings: [cottage('hotel#0', 7)],
      unmade,
    });
    router.step(0, nodeAt(network, 4));
    expect(router.step(0, nodeAt(network, 7))).toBe(-1);
    expect(isWaiting(crowd, 0), 'walked straight past the room').toBe(true);
    expect(router.workingCount).toBe(1);
    expect(router.atWork(0), 'a lodging is not a venue').toBeNull();
    for (let tick = 1; tick <= 30; tick++) router.tick(tick);
    expect(made).toEqual([[0, BEDS_PER_SPELL]]);
    expect(unmade).toEqual([10 - BEDS_PER_SPELL]);
    expect(router.workingCount).toBe(0);
    expect(isWaiting(crowd, 0), 'never let go of the room').toBe(false);
  });

  it('never lets two cleaners make up the same lodging', () => {
    const network = networkOf(street(8));
    const { router } = housekeepersOn(network, {
      lodgings: [cottage('cottage#0', 1), cottage('cottage#1', 7)],
      unmade: [2, 6],
      workers: 2,
    });
    expect(router.step(0, nodeAt(network, 4)), 'the most unmade first').toBe(nodeAt(network, 5));
    expect(router.step(1, nodeAt(network, 4))).toBe(nodeAt(network, 3));
  });

  it('passes over a lodging it cannot reach and scrubs the dirty venue', () => {
    const network = networkOf([...street(8), { tileX: 20, tileZ: 0, y: 0 }]);
    const { router } = housekeepersOn(network, {
      venues: [shop('bakery#0', 1)],
      dirt: [0.2],
      lodgings: [cottage('villa#0', 20)],
      unmade: [8],
    });
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 3));
    expect(router.atWork(0)).toBeNull();
  });

  it('makes up nothing when it is given no lodgings', () => {
    const network = networkOf(street(8));
    const { router, made } = housekeepersOn(network, {
      venues: [shop('bakery#0', 1)],
      dirt: [0.2],
      unmade: [8],
    });
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 3));
    router.step(0, nodeAt(network, 1));
    for (let tick = 1; tick <= 30; tick++) router.tick(tick);
    expect(made).toEqual([]);
  });

  it('carries a room being made up, and its claim, through a snapshot', () => {
    const network = networkOf(street(8));
    const setup = () =>
      housekeepersOn(network, {
        venues: [shop('bakery#0', 1)],
        dirt: [0.2],
        lodgings: [cottage('cottage#0', 7)],
        unmade: [6],
        workers: 2,
      });
    const before = setup();
    before.router.step(0, nodeAt(network, 4));
    before.router.step(0, nodeAt(network, 7));
    const saved = before.router.snapshot();
    expect(Array.from(saved.roomOf)).toEqual([0, -1]);

    const after = setup();
    after.router.restore(saved);
    expect(after.router.workingCount).toBe(1);
    expect(after.router.step(1, nodeAt(network, 4)), 'the room was left unclaimed').toBe(
      nodeAt(network, 3),
    );
    for (let tick = 1; tick <= 30; tick++) after.router.tick(tick);
    expect(after.made).toEqual([[0, BEDS_PER_SPELL]]);
  });
});

// Across the street from the shops, with its door on the paving at `tileX`.
const staffHouse = (key: string, tileX: number): Depot => ({
  key,
  tileX,
  tileZ: 1,
  tilesX: 1,
  tilesZ: 1,
  x: (tileX + 0.5) * TILE_VOXELS,
  z: 1.5 * TILE_VOXELS,
  doors: [{ x: (tileX + 0.5) * TILE_VOXELS, z: TILE_VOXELS, facing: 2 }],
});

const suppliedOn = (
  network: WalkNetwork,
  parts: {
    readonly depots?: readonly Depot[];
    readonly supplyNode?: number;
    readonly litter?: Litter;
    readonly duty?: Uint8Array;
    readonly clockedOff?: number[];
  } = {},
) => {
  const venues = [shop('bakery#0', 1)];
  const upkeep = createUpkeep(venues.length);
  let crowd: Crowd | null = null;
  const router = createStaffRouter({
    staff: cleaners(1),
    venues,
    network,
    upkeep: () => upkeep,
    crowd: () => crowd!,
    ...(parts.depots ? { depots: parts.depots } : {}),
    ...(parts.supplyNode === undefined ? {} : { supplyNode: () => parts.supplyNode! }),
    ...(parts.litter ? { litter: () => parts.litter! } : {}),
    ...(parts.duty ? { duty: () => parts.duty! } : {}),
    ...(parts.clockedOff
      ? { onClockedOff: (worker: number) => parts.clockedOff!.push(worker) }
      : {}),
    seed: 11,
  });
  crowd = createCrowd({
    network,
    count: 1,
    variants: 1,
    seed: 3,
    routeOf: (worker, at) => router.step(worker, at),
  });
  let now = 0;
  // Long enough for any spell or restock, each on a clock that only goes forwards.
  const wait = (): void => {
    for (const end = now + 30; now < end;) router.tick(++now);
  };
  const scrubTheBakery = (): void => {
    upkeep.level[0] = 0.2;
    router.step(0, nodeAt(network, 4));
    expect(router.step(0, nodeAt(network, 1))).toBe(-1);
    wait();
  };
  const soilTheBakery = (): void => {
    upkeep.level[0] = 0.2;
  };
  return { router, crowd, wait, scrubTheBakery, soilTheBakery };
};

describe('supplies', () => {
  it('walks a cleaner to the staff house after a load of scrubs, before the next dirty venue', () => {
    const network = networkOf(street(12));
    const { router, wait, scrubTheBakery, soilTheBakery } = suppliedOn(network, {
      depots: [staffHouse('staff-house#0', 10)],
    });
    for (let spell = 0; spell < SPELLS_PER_LOAD - 1; spell++) scrubTheBakery();
    soilTheBakery();
    expect(router.step(0, nodeAt(network, 4)), 'went back with a load left').toBe(
      nodeAt(network, 3),
    );
    expect(router.step(0, nodeAt(network, 1))).toBe(-1);
    wait();
    soilTheBakery();
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 5));
    expect(router.atWork(0)).toBeNull();
  });

  it('restocks inside the staff house, and goes back to work with a full load', () => {
    const network = networkOf(street(12));
    const { router, crowd, wait, scrubTheBakery, soilTheBakery } = suppliedOn(network, {
      depots: [staffHouse('staff-house#0', 10)],
    });
    for (let spell = 0; spell < SPELLS_PER_LOAD; spell++) scrubTheBakery();
    soilTheBakery();
    expect(router.step(0, nodeAt(network, 10))).toBe(-1);
    expect(isWaiting(crowd, 0), 'walked straight past the shelves').toBe(true);
    expect(crowd.z[0]).toBeCloseTo(1.5 * TILE_VOXELS);
    expect(router.workingCount).toBe(1);
    expect(router.atWork(0), 'a staff house is not a venue').toBeNull();
    wait();
    expect(router.workingCount).toBe(0);
    for (let spell = 0; spell < SPELLS_PER_LOAD - 1; spell++) scrubTheBakery();
    soilTheBakery();
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 3));
  });

  it('fetches supplies from the entrance on a plot with no staff house', () => {
    const network = networkOf(street(12));
    const { router, crowd, scrubTheBakery, soilTheBakery } = suppliedOn(network, {
      supplyNode: nodeAt(network, 11),
    });
    for (let spell = 0; spell < SPELLS_PER_LOAD; spell++) scrubTheBakery();
    soilTheBakery();
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 5));
    expect(router.step(0, nodeAt(network, 11))).toBe(-1);
    expect(isWaiting(crowd, 0)).toBe(true);
    expect(router.workingCount).toBe(1);
  });

  it('refills where they stand with neither a staff house nor an entrance', () => {
    const network = networkOf(street(12));
    const { router, scrubTheBakery, soilTheBakery } = suppliedOn(network);
    for (let spell = 0; spell < SPELLS_PER_LOAD; spell++) scrubTheBakery();
    soilTheBakery();
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 3));
    expect(router.workingCount).toBe(0);
  });

  it('spends nothing on a sweep', () => {
    const network = networkOf(street(12));
    const litter = createLitter(12, 1);
    const { router, wait, soilTheBakery } = suppliedOn(network, {
      depots: [staffHouse('staff-house#0', 10)],
      litter,
    });
    for (let sweep = 0; sweep <= SPELLS_PER_LOAD; sweep++) {
      litter.level[6] = 1;
      router.step(0, nodeAt(network, 4));
      expect(router.step(0, nodeAt(network, 6))).toBe(-1);
      wait();
    }
    soilTheBakery();
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 3));
  });

  it('keeps an empty cart empty through a rebuild and a snapshot', () => {
    const network = networkOf(street(12));
    const depots = [staffHouse('staff-house#0', 10)];
    const before = suppliedOn(network, { depots });
    for (let spell = 0; spell < SPELLS_PER_LOAD; spell++) before.scrubTheBakery();
    before.router.rebuild([shop('bakery#0', 1)], network, [], depots);
    before.soilTheBakery();
    expect(before.router.step(0, nodeAt(network, 4)), 'the edit refilled the cart').toBe(
      nodeAt(network, 5),
    );

    const saved = before.router.snapshot();
    expect(Array.from(saved.load)).toEqual([0]);
    const after = suppliedOn(network, { depots });
    after.router.restore(saved);
    after.soilTheBakery();
    expect(after.router.step(0, nodeAt(network, 4)), 'the load was restocked').toBe(
      nodeAt(network, 5),
    );
  });
});

describe('clocking off', () => {
  it('walks a cleaner let go to the staff house, and takes them off there', () => {
    const network = networkOf(street(12));
    const duty = Uint8Array.from([1]);
    const clockedOff: number[] = [];
    const { router } = suppliedOn(network, {
      depots: [staffHouse('staff-house#0', 10)],
      duty,
      clockedOff,
    });
    duty[0] = 0;
    router.clockOff(0);
    router.clockOff(0);
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 5));
    expect(clockedOff, 'went before reaching the door').toEqual([]);
    expect(router.step(0, nodeAt(network, 10))).toBe(-1);
    expect(clockedOff).toEqual([0]);
  });

  it('sends a cleaner taken back on while walking home back to work', () => {
    const network = networkOf(street(12));
    const duty = Uint8Array.from([1]);
    const clockedOff: number[] = [];
    const { router, soilTheBakery } = suppliedOn(network, {
      depots: [staffHouse('staff-house#0', 10)],
      duty,
      clockedOff,
    });
    duty[0] = 0;
    router.clockOff(0);
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 5));
    duty[0] = 1;
    soilTheBakery();
    expect(router.step(0, nodeAt(network, 5))).toBe(nodeAt(network, 4));
    expect(router.step(0, nodeAt(network, 10)), 'still walking home').toBe(nodeAt(network, 9));
    expect(clockedOff).toEqual([]);
  });

  it('takes a cleaner off where they stand when the staff house is cut off', () => {
    const island = [...street(8), { tileX: 10, tileZ: 0, y: 0 }, { tileX: 11, tileZ: 0, y: 0 }];
    const network = networkOf(island);
    const duty = Uint8Array.from([1]);
    const clockedOff: number[] = [];
    const { router } = suppliedOn(network, {
      depots: [staffHouse('staff-house#0', 11)],
      duty,
      clockedOff,
    });
    duty[0] = 0;
    router.clockOff(0);
    expect(router.step(0, nodeAt(network, 4))).toBe(-1);
    expect(clockedOff).toEqual([0]);
  });
});

describe('taskOf', () => {
  it('says a worker on duty with nothing to do is idle', () => {
    const network = networkOf(street(8));
    const { router } = staffOn(network, [shop('bakery#0', 1)], [1]);
    expect(router.step(0, nodeAt(network, 4))).toBe(-1);
    const task = router.taskOf(0);
    expect(task.kind).toBe('idle');
    expect(task.working).toBe(false);
    expect(task.load).toBe(SPELLS_PER_LOAD);
  });

  it('names the venue on the way there, and says so once at it', () => {
    const network = networkOf(street(8));
    const { router } = staffOn(network, [shop('bakery#0', 1), shop('bar#0', 7)], [0.6, 0.2]);
    router.step(0, nodeAt(network, 4));
    const task = createStaffTask();
    expect(router.taskOf(0, task)).toBe(task);
    expect(task).toMatchObject({ kind: 'venue', venue: 1, working: false });
    router.step(0, nodeAt(network, 7));
    expect(router.taskOf(0, task)).toMatchObject({ kind: 'venue', venue: 1, working: true });
  });

  it('names the littered tile a cleaner is sweeping', () => {
    const network = networkOf(street(8));
    const litter = littered([[6, 0.75]]);
    let crowd: Crowd | null = null;
    const router = createStaffRouter({
      staff: cleaners(1),
      venues: [],
      network,
      upkeep: () => createUpkeep(0),
      crowd: () => crowd!,
      litter: () => litter,
      seed: 11,
    });
    crowd = createCrowd({ network, count: 1, variants: 1, seed: 3 });
    router.step(0, nodeAt(network, 2));
    expect(router.taskOf(0)).toMatchObject({ kind: 'sweep', tile: 6, working: false });
    router.step(0, nodeAt(network, 6));
    expect(router.taskOf(0)).toMatchObject({ kind: 'sweep', tile: 6, working: true });
  });

  it('says off duty for a worker not on the roster, and going home for one let go', () => {
    const network = networkOf(street(12));
    const duty = Uint8Array.from([1]);
    const { router } = suppliedOn(network, {
      depots: [staffHouse('staff-house#0', 10)],
      duty,
      clockedOff: [],
    });
    duty[0] = 0;
    router.clockOff(0);
    expect(router.taskOf(0).kind).toBe('home');
    router.step(0, nodeAt(network, 10));
    expect(router.taskOf(0).kind).toBe('off');
  });
});

describe('orders', () => {
  const orderedCrew = (
    roles: readonly StaffRole[],
    parts: {
      readonly dirt?: readonly number[];
      readonly broken?: readonly (number | null)[];
    } = {},
  ) => {
    const network = networkOf(street(8));
    const venues = [shop('bakery#0', 1), shop('bar#0', 7)];
    const upkeep = createUpkeep(venues.length);
    for (const [venue, level] of (parts.dirt ?? []).entries()) upkeep.level[venue] = level;
    const breakdowns = brokenAt(venues.length, parts.broken ?? []);
    const staff = crew(roles);
    const build = () => {
      let crowd: Crowd | null = null;
      const router = createStaffRouter({
        staff,
        venues,
        network,
        upkeep: () => upkeep,
        breakdowns: () => breakdowns,
        crowd: () => crowd!,
        seed: 11,
      });
      crowd = createCrowd({
        network,
        count: staff.count,
        variants: STAFF_ROLES.length,
        variantOf: (worker) => staff.variant[worker] ?? 0,
        seed: 3,
        routeOf: (worker, at) => router.step(worker, at),
      });
      return router;
    };
    return { router: build(), build, network, upkeep, breakdowns };
  };

  it('sends a cleaner to the ordered venue before a dirtier one', () => {
    const { router, network } = orderedCrew(['cleaner'], { dirt: [0.6, 0.2] });
    expect(router.order('cleaner', { venue: 0 })).toBe(true);
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 3));
    expect(router.ordersOf()).toMatchObject([
      { role: 'cleaner', venue: 0, worker: 0, taken: true },
    ]);
    expect(router.taskOf(0)).toMatchObject({ kind: 'venue', venue: 0, ordered: true });
  });

  it('ends the order once the work is done', () => {
    const { router, network, breakdowns } = orderedCrew(['mechanic'], { broken: [null, 5] });
    router.order('mechanic', { venue: 1 });
    router.step(0, nodeAt(network, 4));
    expect(router.step(0, nodeAt(network, 7))).toBe(-1);
    for (let tick = 1; tick < REPAIR_TICKS.min; tick++) router.tick(tick);
    expect(router.ordersOf(), 'ended while the mending was still going on').toHaveLength(1);
    for (let tick = REPAIR_TICKS.min; tick <= REPAIR_TICKS.max; tick++) router.tick(tick);
    expect(isBroken(breakdowns, 1)).toBe(false);
    expect(router.ordersOf()).toEqual([]);
  });

  it('ends the order and lets the worker go when the venue is mended before they get there', () => {
    const { router, network, breakdowns } = orderedCrew(['mechanic'], { broken: [null, 5] });
    router.order('mechanic', { venue: 1 });
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 5));
    repair(breakdowns, 1);
    router.tick(1);
    expect(router.ordersOf()).toEqual([]);
    expect(router.taskOf(0).kind).toBe('idle');
  });

  it('keeps an open order through a save and a load', () => {
    const { router, build, network } = orderedCrew(['mechanic', 'cleaner'], {
      broken: [5, null],
      dirt: [1, 0.5],
    });
    router.order('mechanic', { venue: 0 });
    router.order('cleaner', { venue: 1 });
    router.step(0, nodeAt(network, 4));
    const loaded = build();
    loaded.restore(router.snapshot());
    expect(loaded.ordersOf()).toEqual(router.ordersOf());
    expect(loaded.taskOf(0)).toMatchObject({ kind: 'venue', venue: 0, ordered: true });
  });

  it('refuses an order with nothing to do, and changes nothing without one', () => {
    const { router, network } = orderedCrew(['cleaner', 'mechanic'], { dirt: [1, 0.5] });
    const none = router.ordersOf();
    expect(router.order('cleaner', { venue: 0 }), 'the bakery is clean').toBe(false);
    expect(router.order('mechanic', { venue: 1 }), 'the bar is not broken').toBe(false);
    expect(router.order('cleaner', { tile: 3 }), 'no litter is kept').toBe(false);
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 5));
    router.tick(1);
    expect(router.ordersOf()).toBe(none);
    expect(router.snapshot().orders).toEqual([]);
  });

  it('sends a cleaner to sweep an ordered tile', () => {
    const network = networkOf(street(8));
    const litter = littered([[6, PIECE]]);
    let crowd: Crowd | null = null;
    const router = createStaffRouter({
      staff: cleaners(1),
      venues: [],
      network,
      upkeep: () => createUpkeep(0),
      crowd: () => crowd!,
      litter: () => litter,
      seed: 11,
    });
    crowd = createCrowd({ network, count: 1, variants: 1, seed: 3 });
    expect(router.order('cleaner', { tile: 6 })).toBe(true);
    expect(router.step(0, nodeAt(network, 2))).toBe(nodeAt(network, 3));
    expect(router.step(0, nodeAt(network, 6))).toBe(-1);
    for (let tick = 1; tick <= 10; tick++) router.tick(tick);
    expect(litterAt(litter, 6, 0)).toBe(0);
    expect(router.ordersOf()).toEqual([]);
  });

  it('calls a cleaner off a walk to litter of their own choosing', () => {
    const network = networkOf(street(8));
    const litter = littered([
      [1, 1],
      [6, PIECE],
    ]);
    let crowd: Crowd | null = null;
    const router = createStaffRouter({
      staff: cleaners(1),
      venues: [],
      network,
      upkeep: () => createUpkeep(0),
      crowd: () => crowd!,
      litter: () => litter,
      seed: 11,
    });
    crowd = createCrowd({ network, count: 1, variants: 1, seed: 3 });
    expect(router.step(0, nodeAt(network, 4))).toBe(nodeAt(network, 3));
    expect(router.order('cleaner', { tile: 6 })).toBe(true);
    expect(router.step(0, nodeAt(network, 3))).toBe(nodeAt(network, 4));
    expect(router.taskOf(0)).toMatchObject({ kind: 'sweep', tile: 6, ordered: true });
  });
});

const waiters = (count: number): Staff => ({
  count,
  role: Array.from({ length: count }, () => 'waiter'),
  variant: new Int32Array(count),
});

describe('a waiter', () => {
  const bar = (key: string, tileX: number, flags: Partial<Venue> = {}): Venue => ({
    ...shop(key, tileX),
    role: 'drink',
    satisfies: [{ need: 'thirst', amount: 1 }],
    ...flags,
  });
  const poolAt = (tileX: number): Venue => ({
    ...shop('swimming-pool#0', tileX),
    id: 'swimming-pool',
    role: 'activity',
    bathing: true,
    shelter: 'open',
  });
  const waitersOn = (
    venues: readonly Venue[],
    options: { weather?: Weather; count?: number } = {},
  ) => {
    const network = networkOf(street(12));
    const count = options.count ?? 1;
    const duty = new Uint8Array(count).fill(1);
    const served: [number, number][] = [];
    let crowd: Crowd | null = null;
    const router = createStaffRouter({
      staff: waiters(count),
      duty: () => duty,
      supplyNode: () => nodeAt(network, 11),
      venues,
      network,
      upkeep: () => createUpkeep(venues.length),
      crowd: () => crowd!,
      weather: () => options.weather ?? 'clear',
      serving: {
        thirstyAt: (venue) => (venues[venue]?.bathing === true ? 3 : 0),
        serve: (venue, from) => served.push([venue, from]),
      },
      seed: 11,
    });
    crowd = createCrowd({
      network,
      count,
      variants: 1,
      seed: 3,
      routeOf: (worker, at) => router.step(worker, at),
    });
    // Steps the worker along until held, and answers where they stopped.
    const walk = (worker: number, from: number): number => {
      let at = from;
      for (let steps = 0; steps < 40; steps++) {
        const next = router.step(worker, at);
        if (next < 0) return at;
        at = next;
      }
      throw new Error('never stopped');
    };
    // Somewhere on the doorstep: a venue's doors are the paving either side of its tile.
    const tileOf = (node: number): number => network.nodes[node]!.tileX;
    return { network, router, served, walk, tileOf, duty };
  };

  it('fetches a tray at the bar, then serves it at the pool, and is free again after', () => {
    const venues = [bar('resort-bar#0', 1), poolAt(7)];
    const { network, router, served, walk, tileOf } = waitersOn(venues);
    const atBar = walk(0, nodeAt(network, 4));
    expect(Math.abs(tileOf(atBar) - 1)).toBeLessThanOrEqual(1);
    expect(router.taskOf(0)).toMatchObject({ kind: 'fetch', venue: 0, working: true });
    expect(served).toEqual([]);
    for (let tick = 1; tick <= FETCH_TICKS; tick++) router.tick(tick);
    expect(router.taskOf(0)).toMatchObject({ kind: 'serve', venue: 1, working: false });
    expect(Math.abs(tileOf(walk(0, atBar)) - 7)).toBeLessThanOrEqual(1);
    expect(router.taskOf(0)).toMatchObject({ kind: 'serve', working: true });
    expect(served).toEqual([[1, 0]]);
    for (let tick = FETCH_TICKS + 1; tick <= FETCH_TICKS + SERVE_TICKS; tick++) router.tick(tick);
    expect(router.taskOf(0).kind).toBe('idle');
  });

  it('skips a shut bar for an open one further off', () => {
    const shut = { hours: { opens: 0, closes: 1 } };
    const venues = [bar('resort-bar#0', 5, shut), bar('poolside-bar#0', 1), poolAt(7)];
    const { network, router, walk, tileOf } = waitersOn(venues);
    expect(tileOf(walk(0, nodeAt(network, 6)))).toBeLessThanOrEqual(2);
    expect(router.taskOf(0)).toMatchObject({ kind: 'fetch', venue: 1 });
  });

  it('waits at the bar while the rain shuts the pool, and serves nobody', () => {
    const venues = [bar('resort-bar#0', 1), poolAt(7)];
    const { network, router, served, walk, tileOf } = waitersOn(venues, { weather: 'rain' });
    expect(tileOf(walk(0, nodeAt(network, 6)))).toBeLessThanOrEqual(2);
    expect(router.taskOf(0)).toMatchObject({ kind: 'idle', working: true });
    for (let tick = 1; tick <= 30; tick++) router.tick(tick);
    expect(served).toEqual([]);
  });

  it('leaves no pool claimed when sent home mid-round', () => {
    const venues = [bar('resort-bar#0', 1), poolAt(7)];
    const { network, router, walk, duty } = waitersOn(venues, { count: 2 });
    router.step(0, nodeAt(network, 4));
    expect(router.taskOf(0).kind).toBe('fetch');
    router.step(1, nodeAt(network, 4));
    expect(router.taskOf(1).kind, 'two waiters at one pool').toBe('idle');
    duty[0] = 0;
    router.clockOff(0);
    router.step(0, nodeAt(network, 3));
    expect(router.taskOf(0).kind).toBe('home');
    walk(1, nodeAt(network, 1));
    expect(router.taskOf(1).kind).toBe('fetch');
  });

  it('carries a round through a save: the tray, the bar and the pool it is for', () => {
    const venues = [bar('resort-bar#0', 1), poolAt(7)];
    const live = waitersOn(venues, { count: 2 });
    live.walk(0, live.network.nodes.length - 1);
    for (let tick = 1; tick <= FETCH_TICKS; tick++) live.router.tick(tick);
    const saved = live.router.snapshot();
    const twin = waitersOn(venues, { count: 2 });
    twin.router.restore(saved);
    expect(twin.router.snapshot()).toEqual(saved);
    expect(twin.router.taskOf(0)).toEqual(live.router.taskOf(0));
    expect(twin.router.taskOf(0)).toMatchObject({ kind: 'serve', venue: 1 });
    twin.router.step(1, nodeAt(twin.network, 4));
    expect(twin.router.taskOf(1).kind, 'the restored claim was lost').toBe('idle');
  });
});

describe('a gardener', () => {
  const MORNING = 7 * 60;
  const MIDDAY = 13 * 60;
  const gardenersOn = (options: { clock?: () => number } = {}) => {
    const network = networkOf(street(12));
    const along = (from: number, to: number): number[] => {
      const nodes: number[] = [];
      for (let tileX = from; tileX <= to; tileX++) nodes.push(nodeAt(network, tileX));
      return nodes;
    };
    const planted = (key: string, tileX: number, work: ModelTending): Planting => ({
      key,
      id: work === 'water' ? 'flowerbed' : 'hedge',
      tileX,
      tileZ: 1,
      tilesX: 1,
      tilesZ: 1,
      work,
      nodes: along(tileX - 1, tileX + 1),
    });
    const gardens = createGardens([
      planted('flowerbed@2,1', 2, 'water'),
      planted('hedge@8,1', 8, 'trim'),
      planted('hedge@9,1', 9, 'trim'),
      planted('hedge@10,1', 10, 'trim'),
    ]);
    let crowd: Crowd | null = null;
    const router = createStaffRouter({
      staff: crew(['gardener']),
      venues: [],
      network,
      upkeep: () => createUpkeep(0),
      crowd: () => crowd!,
      tickOfDay: options.clock ?? (() => MORNING),
      gardens: () => gardens,
      seed: 11,
    });
    crowd = createCrowd({
      network,
      count: 1,
      variants: 1,
      seed: 3,
      routeOf: (worker, at) => router.step(worker, at),
    });
    const walk = (from: number): number => {
      let at = from;
      for (let steps = 0; steps < 40; steps++) {
        const next = router.step(0, at);
        if (next < 0) return at;
        at = next;
      }
      throw new Error('never stopped');
    };
    return { network, router, gardens, walk };
  };

  it('walks to the untidiest planting near them and puts it right', () => {
    const { network, router, gardens, walk } = gardenersOn();
    gardens.tidiness.set([0.875, 0.625, 0.5, 0.75]);
    const stood = walk(nodeAt(network, 5));
    expect(router.taskOf(0)).toMatchObject({ kind: 'tend', planting: 2, working: true });
    expect(network.nodes[stood]!.tileX).toBe(8);
    for (let tick = 1; tick <= TEND_TICKS; tick++) router.tick(tick);
    expect(router.taskOf(0).kind).not.toBe('tend');
    // The whole length in reach of where they stood: tile 8 reaches the hedges on 8 and 9 only.
    expect([...gardens.tidiness]).toEqual([0.875, 1, 1, 0.75]);
  });

  it('waters a bed before trimming a hedge about as untidy', () => {
    const { network, router, gardens, walk } = gardenersOn();
    gardens.tidiness.set([0.5, 0.5, 1, 1]);
    walk(nodeAt(network, 5));
    expect(router.taskOf(0)).toMatchObject({ kind: 'tend', planting: 0 });
  });

  it('leaves the beds alone through the midday heat, unless sent', () => {
    const { network, router, gardens, walk } = gardenersOn({ clock: () => MIDDAY });
    gardens.tidiness.set([0.2, 1, 1, 1]);
    walk(nodeAt(network, 6));
    expect(router.taskOf(0)).toMatchObject({ kind: 'idle', planting: -1 });
    expect(router.order('gardener', { planting: 1 })).toBe(false);
    expect(router.order('gardener', { planting: 0 })).toBe(true);
    for (let tick = 1; tick <= 10; tick++) router.tick(tick);
    walk(nodeAt(network, 6));
    expect(router.taskOf(0)).toMatchObject({ kind: 'tend', planting: 0, ordered: true });
    for (let tick = 11; tick <= 11 + TEND_TICKS; tick++) router.tick(tick);
    expect(gardens.tidiness[0]).toBe(1);
    expect(router.ordersOf()).toEqual([]);
  });

  it('rests on while nothing needs tending, and comes out once a bed does', () => {
    const { network, router, gardens, walk } = gardenersOn();
    walk(nodeAt(network, 6));
    for (let tick = 1; tick <= 60; tick++) router.tick(tick);
    expect(router.taskOf(0)).toMatchObject({ kind: 'idle', working: true });
    gardens.tidiness[0] = 0.5;
    for (let tick = 61; tick <= 80; tick++) router.tick(tick);
    expect(router.taskOf(0).working).toBe(false);
    walk(nodeAt(network, 6));
    expect(router.taskOf(0)).toMatchObject({ kind: 'tend', planting: 0, working: true });
  });

  it('carries an order by the planting’s key across an edit', () => {
    const { network, router, gardens } = gardenersOn({ clock: () => MIDDAY });
    gardens.tidiness[3] = 0.1;
    router.order('gardener', { planting: 3 });
    router.rebuild([], network);
    expect(router.ordersOf()).toMatchObject([{ role: 'gardener', planting: 3 }]);
  });

  it('saves who is tending what, and restores it', () => {
    const { network, router, gardens, walk } = gardenersOn();
    gardens.tidiness[0] = 0.3;
    walk(nodeAt(network, 6));
    const saved = router.snapshot();
    const { router: again } = gardenersOn();
    again.restore(saved);
    expect(again.taskOf(0)).toMatchObject({ kind: 'tend', planting: 0, working: true });
  });
});
