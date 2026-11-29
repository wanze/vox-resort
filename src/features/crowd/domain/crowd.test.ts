import { describe, expect, it } from 'vitest';
import { LEVEL_VOXELS, TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import type { LevelProvider } from '../../layout/domain/elevation';
import { shoreFor, terrainAt } from '../../layout/domain/shoreline';
import {
  createCrowd,
  holdAt,
  holdOnSeat,
  isOffPlot,
  isRoaming,
  isSeated,
  isWaiting,
  MAX_STEP,
  MAX_SUBSTEPS,
  ON_SAND,
  putOnPlot,
  releaseTo,
  reseatCrowd,
  RESTING,
  restoreCrowd,
  restingOn,
  isPausing,
  pauseLeft,
  rouseSunbathers,
  seatIsFree,
  snapshotCrowd,
  stepCrowd,
  stepOntoSand,
  takeOffPlot,
  WALK_SPEED,
  type Pause,
  walkSandTo,
  type Crowd,
} from './crowd';
import {
  BEACH_SURFACE,
  walkingSurface,
  walkNetworkFor,
  type PavedTile,
  type WalkNetwork,
} from './walkNetwork';
import type { SeatSpot } from './seating';
import { LANE, MAX_SIDE } from './avoidance';
import { crowdSnapshotSchema } from './crowdSnapshot';
import { DRAWN_POSE } from '../../rendering/domain/poses';

const FLAT: LevelProvider = () => 0;

const STEP_AT_Z2: LevelProvider = (_x, z) => (z <= 1 ? 1 : 0);

const street = (length: number): PavedTile[] =>
  Array.from({ length }, (_, tileX) => ({ tileX, tileZ: 0, y: 0 }));

const networkOf = (paved: PavedTile[], levelOf: LevelProvider = FLAT): WalkNetwork =>
  walkNetworkFor({ paved, levelOf, shore: null, tilesX: 20 });

const run = (crowd: Crowd, seconds: number, frame = 1 / 60): void => {
  for (let elapsed = 0; elapsed < seconds; elapsed += frame) stepCrowd(crowd, frame);
};

describe('createCrowd', () => {
  it('puts everybody on the network, spread along it rather than stacked', () => {
    const crowd = createCrowd({ network: networkOf(street(10)), count: 40, variants: 4, seed: 1 });
    expect(crowd.count).toBe(40);
    for (let i = 0; i < crowd.count; i++) {
      expect(crowd.x[i]!, 'off the west end').toBeGreaterThanOrEqual(0);
      expect(crowd.x[i]!, 'off the east end').toBeLessThanOrEqual(10 * TILE_VOXELS);
      expect(crowd.y[i]).toBe(walkingSurface(0));
    }
    expect(new Set(Array.from(crowd.x.slice(0, crowd.count))).size).toBeGreaterThan(20);
  });

  it('draws on every person model it is offered', () => {
    const crowd = createCrowd({ network: networkOf(street(20)), count: 200, variants: 4, seed: 2 });
    expect(new Set(Array.from(crowd.variant)).size).toBe(4);
    for (const variant of crowd.variant) {
      expect(variant).toBeGreaterThanOrEqual(0);
      expect(variant).toBeLessThan(4);
    }
  });

  it('takes its variants from outside when told, without moving anybody', () => {
    const options = { network: networkOf(street(12)), count: 12, variants: 4, seed: 7 };
    const drawn = createCrowd(options);
    const chosen = createCrowd({ ...options, variantOf: () => 2 });
    expect(Array.from(chosen.variant)).toEqual(Array(12).fill(2));
    expect(Array.from(drawn.variant)).toEqual([0, 1, 0, 1, 3, 2, 2, 3, 0, 1, 1, 0]);
    expect(Array.from(chosen.x)).toEqual(Array.from(drawn.x));
    expect(Array.from(chosen.phase)).toEqual(Array.from(drawn.phase));
  });

  it('gives everybody their own pace and their own place in the walk cycle', () => {
    const crowd = createCrowd({ network: networkOf(street(20)), count: 60, variants: 2, seed: 3 });
    const speeds = Array.from(crowd.speed);
    expect(new Set(speeds).size).toBeGreaterThan(50);
    expect(Math.min(...speeds)).toBeGreaterThan(WALK_SPEED * 0.7);
    expect(Math.max(...speeds)).toBeLessThan(WALK_SPEED * 1.3);
    expect(new Set(Array.from(crowd.phase)).size).toBeGreaterThan(50);
  });

  it('leaves a plot with no paving on it empty rather than throwing', () => {
    const crowd = createCrowd({ network: networkOf([]), count: 100, variants: 4, seed: 4 });
    expect(crowd.count).toBe(0);
    expect(crowd.capacity).toBe(100);
    expect(Array.from(crowd.offPlot).every((off) => off === 1)).toBe(true);
    expect(() => stepCrowd(crowd, 1 / 60)).not.toThrow();
  });

  it('keeps the bodies of an empty plot waiting off it until they are put on new paving', () => {
    const crowd = reseatCrowd(
      createCrowd({ network: networkOf([]), count: 20, variants: 4, seed: 4 }),
      networkOf(street(6)),
    );
    expect(crowd.count).toBe(crowd.capacity);
    expect(Array.from(crowd.offPlot).every((off) => off === 1)).toBe(true);
    putOnPlot(crowd, 3, 0);
    expect(isOffPlot(crowd, 3)).toBe(false);
    expect(isOffPlot(crowd, 4)).toBe(true);
  });

  it('replays the same crowd for the same seed, and a different one otherwise', () => {
    const walked = (seed: number): number[] => {
      const crowd = createCrowd({ network: networkOf(street(12)), count: 30, variants: 4, seed });
      run(crowd, 20);
      return [...crowd.x, ...crowd.z];
    };
    expect(walked(7)).toEqual(walked(7));
    expect(walked(7)).not.toEqual(walked(8));
  });
});

describe('stepCrowd', () => {
  it('walks people at the pace they were given', () => {
    const crowd = createCrowd({ network: networkOf(street(60)), count: 1, variants: 1, seed: 5 });
    const startX = crowd.x[0]!;
    const seconds = 3;
    run(crowd, seconds);
    const covered = Math.abs(crowd.x[0]! - startX);
    expect(covered).toBeGreaterThan(crowd.speed[0]! * seconds * 0.8);
    expect(covered).toBeLessThan(crowd.speed[0]! * seconds * 1.05);
  });

  it('keeps everybody on the paving, however long they walk', () => {
    const crowd = createCrowd({ network: networkOf(street(30)), count: 50, variants: 4, seed: 6 });
    run(crowd, 120);
    for (let i = 0; i < crowd.count; i++) {
      expect(crowd.x[i]!).toBeGreaterThanOrEqual(-MAX_SIDE);
      expect(crowd.x[i]!).toBeLessThanOrEqual(30 * TILE_VOXELS + MAX_SIDE);
      expect(Math.abs(crowd.z[i]! - 0.5 * TILE_VOXELS)).toBeLessThanOrEqual(MAX_SIDE + 0.01);
      expect(Number.isFinite(crowd.x[i]!)).toBe(true);
    }
  });

  it('turns people to face the way they are walking', () => {
    const crowd = createCrowd({ network: networkOf(street(40)), count: 20, variants: 1, seed: 7 });
    stepCrowd(crowd, 1 / 60);
    for (let i = 0; i < crowd.count; i++) {
      expect(Math.abs(crowd.heading[i]!)).toBeCloseTo(Math.PI / 2);
    }
  });

  it('clamps a frame that was away for a minute', () => {
    const one = createCrowd({ network: networkOf(street(60)), count: 5, variants: 1, seed: 8 });
    const other = createCrowd({ network: networkOf(street(60)), count: 5, variants: 1, seed: 8 });
    stepCrowd(one, 60);
    stepCrowd(other, MAX_STEP * MAX_SUBSTEPS);
    expect(Array.from(one.x)).toEqual(Array.from(other.x));
  });

  it('does nothing at all on a frame of no time', () => {
    const crowd = createCrowd({ network: networkOf(street(20)), count: 10, variants: 1, seed: 9 });
    const before = [...crowd.x];
    stepCrowd(crowd, 0);
    expect([...crowd.x]).toEqual(before);
  });

  it('prefers walking on to turning straight back round', () => {
    const crowd = createCrowd({ network: networkOf(street(60)), count: 1, variants: 1, seed: 10 });
    const startX = crowd.x[0]!;
    const seconds = 30;
    run(crowd, seconds);
    const walked = crowd.speed[0]! * seconds;
    expect(Math.abs(crowd.x[0]! - startX)).toBeGreaterThan(walked * 0.85);
  });

  it('turns round at a dead end rather than walking off it', () => {
    const crowd = createCrowd({ network: networkOf(street(3)), count: 4, variants: 1, seed: 11 });
    run(crowd, 60);
    for (let i = 0; i < crowd.count; i++) {
      expect(crowd.x[i]!).toBeGreaterThanOrEqual(0);
      expect(crowd.x[i]!).toBeLessThanOrEqual(3 * TILE_VOXELS);
    }
  });

  it('allocates nothing per frame', () => {
    const crowd = createCrowd({
      network: networkOf(street(20)),
      count: 100,
      variants: 4,
      seed: 12,
    });
    const arrays = [crowd.x, crowd.y, crowd.z, crowd.heading, crowd.t, crowd.node];
    run(crowd, 60);
    expect([crowd.x, crowd.y, crowd.z, crowd.heading, crowd.t, crowd.node]).toEqual(arrays);
  });
});

const nodeAt = (network: WalkNetwork, tileX: number): number =>
  network.nodes.findIndex((node) => node.tileX === tileX && node.tileZ === 0);

describe('a step longer than MAX_STEP', () => {
  const twins = (): [Crowd, Crowd] => {
    const paved = [...street(30), { tileX: 10, tileZ: 1, y: 0 }, { tileX: 10, tileZ: 2, y: 0 }];
    const options = { network: networkOf(paved), count: 40, variants: 4, seed: 31 };
    return [createCrowd(options), createCrowd(options)];
  };

  it('ends up where the same number of steps of MAX_STEP would, to the voxel', () => {
    const [once, often] = twins();
    const start = Array.from(once.x);
    const n = 16;
    for (let frame = 0; frame < 20; frame++) {
      stepCrowd(once, n * MAX_STEP);
      for (let step = 0; step < n; step++) stepCrowd(often, MAX_STEP);
    }
    let furthest = 0;
    for (let i = 0; i < once.count; i++) {
      furthest = Math.max(
        furthest,
        Math.hypot(once.x[i]! - often.x[i]!, once.y[i]! - often.y[i]!, once.z[i]! - often.z[i]!),
      );
    }
    expect(furthest).toBeLessThan(1);
    expect(Array.from(once.node)).toEqual(Array.from(often.node));
    expect(start.filter((x, i) => Math.abs(x - once.x[i]!) > TILE_VOXELS).length).toBeGreaterThan(
      once.count / 2,
    );
  });

  it('clamps a step past the ceiling rather than running it', () => {
    const [clamped, ceiling] = twins();
    stepCrowd(clamped, MAX_STEP * MAX_SUBSTEPS * 50);
    stepCrowd(ceiling, MAX_STEP * MAX_SUBSTEPS);
    expect(Array.from(clamped.x)).toEqual(Array.from(ceiling.x));
    expect(Array.from(clamped.z)).toEqual(Array.from(ceiling.z));
  });

  it('refuses a NaN step as it refuses a step of no time', () => {
    const [crowd] = twins();
    const before = [...crowd.x];
    stepCrowd(crowd, Number.NaN);
    expect([...crowd.x]).toEqual(before);
  });

  it('leaves a held person on their spot however many steps it runs', () => {
    const [crowd] = twins();
    holdAt(crowd, 0, 4.5 * TILE_VOXELS, walkingSurface(0), 2, 0.5);
    for (let frame = 0; frame < 30; frame++) stepCrowd(crowd, MAX_STEP * MAX_SUBSTEPS);
    expect(crowd.x[0]).toBeCloseTo(4.5 * TILE_VOXELS);
    expect(crowd.z[0]).toBeCloseTo(2);
    expect(isWaiting(crowd, 0)).toBe(true);
  });

  it('still gets two people walking at each other past each other at the ceiling', () => {
    const headOn = (): Crowd => {
      const network = networkOf(street(40));
      const crowd = createCrowd({ network, count: 2, variants: 1, seed: 32 });
      const ends = [nodeAt(network, 0), nodeAt(network, 39)] as const;
      for (const [person, end] of ends.entries()) {
        const node = network.nodes[end]!;
        holdAt(crowd, person, node.x, node.y, node.z, 0);
        releaseTo(crowd, person, ends[1 - person]!);
      }
      return crowd;
    };
    const atCeiling = headOn();
    const watched = headOn();
    let closest = Infinity;
    for (let frame = 0; frame < 30; frame++) {
      stepCrowd(atCeiling, MAX_STEP * MAX_SUBSTEPS);
      for (let step = 0; step < MAX_SUBSTEPS; step++) {
        stepCrowd(watched, MAX_STEP);
        closest = Math.min(
          closest,
          Math.hypot(watched.x[0]! - watched.x[1]!, watched.z[0]! - watched.z[1]!),
        );
      }
      expect(Math.abs(atCeiling.x[0]! - watched.x[0]!)).toBeLessThan(1);
      expect(Math.abs(atCeiling.z[1]! - watched.z[1]!)).toBeLessThan(1);
    }
    expect(closest).toBeGreaterThan(3);
    expect(atCeiling.x[0]!).toBeGreaterThan(atCeiling.x[1]!);
  });
});

describe('being told where to go', () => {
  it('walks exactly as it always did when nothing is routing it', () => {
    const crowd = createCrowd({
      network: networkOf(street(60)),
      count: 1,
      variants: 1,
      seed: 10,
    });
    run(crowd, 30);
    expect(crowd.x[0]).toBeCloseTo(239.3424, 3);
  });

  it('sends everybody the way the router says, wherever they came from', () => {
    const network = networkOf(street(20));
    const crowd = createCrowd({
      network,
      count: 30,
      variants: 1,
      seed: 13,
      routeOf: (_person, at) => {
        const tileX = network.nodes[at]!.tileX;
        return tileX === 0 ? -1 : nodeAt(network, tileX - 1);
      },
    });
    run(crowd, 120);
    for (let i = 0; i < crowd.count; i++) {
      expect(crowd.x[i]!, `person ${i}`).toBeLessThan(3 * TILE_VOXELS);
    }
  });

  it('wanders as usual for anybody the router has nothing to say about', () => {
    const network = networkOf(street(60));
    const routed = createCrowd({
      network,
      count: 1,
      variants: 1,
      seed: 10,
      routeOf: () => -1,
    });
    const wandering = createCrowd({
      network: networkOf(street(60)),
      count: 1,
      variants: 1,
      seed: 10,
    });
    run(routed, 30);
    run(wandering, 30);
    expect(routed.x[0]).toBe(wandering.x[0]);
  });

  it('does not pin somebody to the node they are standing on', () => {
    const network = networkOf(street(20));
    const crowd = createCrowd({
      network,
      count: 4,
      variants: 1,
      seed: 14,
      routeOf: (_person, at) => at,
    });
    const startX = [...crowd.x];
    run(crowd, 60);
    for (let i = 0; i < crowd.count; i++) {
      expect(Math.abs(crowd.x[i]! - startX[i]!), `person ${i}`).toBeGreaterThan(TILE_VOXELS);
    }
  });

  it('keeps its router across a rebuild of the graph', () => {
    const network = networkOf(street(20));
    let asked = 0;
    const crowd = createCrowd({
      network,
      count: 10,
      variants: 1,
      seed: 15,
      routeOf: () => {
        asked++;
        return -1;
      },
    });
    run(crowd, 10);
    const before = asked;
    expect(before).toBeGreaterThan(0);
    const reseated = reseatCrowd(crowd, networkOf(street(24)));
    asked = 0;
    run(reseated, 10);
    expect(asked).toBeGreaterThan(0);
  });
});

describe('walking a flight of stairs', () => {
  const levelOf = STEP_AT_Z2;
  const paved: PavedTile[] = [
    { tileX: 0, tileZ: 0, y: LEVEL_VOXELS },
    { tileX: 0, tileZ: 1, y: LEVEL_VOXELS },
    { tileX: 0, tileZ: 2, y: 0 },
    { tileX: 0, tileZ: 3, y: 0 },
  ];

  it('carries people up and down it without anybody knowing it is there', () => {
    const crowd = createCrowd({
      network: networkOf(paved, levelOf),
      count: 8,
      variants: 1,
      seed: 13,
    });
    const heights = new Set<number>();
    for (let frame = 0; frame < 3000; frame++) {
      stepCrowd(crowd, 1 / 60);
      for (let i = 0; i < crowd.count; i++) heights.add(Math.round(crowd.y[i]!));
    }
    expect(heights.has(walkingSurface(0))).toBe(true);
    expect(heights.has(walkingSurface(LEVEL_VOXELS))).toBe(true);
    expect(heights.size).toBeGreaterThan(4);
  });

  it('never puts anyone below the paving or above the top terrace', () => {
    const crowd = createCrowd({
      network: networkOf(paved, levelOf),
      count: 8,
      variants: 1,
      seed: 14,
    });
    for (let frame = 0; frame < 2000; frame++) {
      stepCrowd(crowd, 1 / 60);
      for (let i = 0; i < crowd.count; i++) {
        expect(crowd.y[i]!).toBeGreaterThanOrEqual(walkingSurface(0));
        expect(crowd.y[i]!).toBeLessThanOrEqual(walkingSurface(LEVEL_VOXELS));
      }
    }
  });
});

describe('roaming the beach', () => {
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
  const network = walkNetworkFor({ paved, levelOf: FLAT, shore, tilesX: 20 });

  it('has gates to leave by', () => {
    expect(network.gates.length).toBeGreaterThan(0);
  });

  it('lets people off the paving and onto the open sand', () => {
    const crowd = createCrowd({ network, count: 30, variants: 4, seed: 15 });
    let roaming = 0;
    for (let frame = 0; frame < 6000; frame++) {
      stepCrowd(crowd, 1 / 60);
      for (let i = 0; i < crowd.count; i++) if (crowd.node[i] === -1) roaming++;
    }
    expect(roaming, 'nobody ever left the boardwalk').toBeGreaterThan(0);
  });

  it('lets a router send somebody arriving at a gate out onto the sand, and keeps them there', () => {
    const sent: number[] = [];
    let crowd: Crowd | null = null;
    crowd = createCrowd({
      network,
      count: 20,
      variants: 1,
      seed: 40,
      routeOf: (person, at) => {
        if (!network.nodes[at]!.gate) return -1;
        stepOntoSand(crowd!, person, at);
        if (crowd!.node[person] === -1) sent.push(person);
        return -1;
      },
    });
    let aimedBack: string | null = null;
    for (let frame = 0; frame < 60 * 60 && sent.length < 3; frame++) {
      const before = sent.length;
      stepCrowd(crowd, 1 / 60);
      for (const person of sent.slice(before)) {
        if (crowd.node[person] !== -1) aimedBack ??= `person ${person}`;
      }
    }
    expect(sent.length, 'nobody reached a gate').toBeGreaterThan(0);
    expect(aimedBack).toBeNull();
  });

  it('sends nobody onto the sand from a node that is not a gate', () => {
    const crowd = createCrowd({ network, count: 4, variants: 1, seed: 41 });
    const inland = network.nodes.findIndex((node) => !node.gate);
    const walking = [...Array(crowd.count).keys()].find((i) => crowd.node[i]! >= 0)!;
    stepOntoSand(crowd, walking, inland);
    expect(crowd.node[walking]).toBeGreaterThanOrEqual(0);
  });

  it('roams exactly as before for a crowd told nobody has anywhere to be', () => {
    const told = createCrowd({
      network,
      count: 30,
      variants: 4,
      seed: 15,
      offTheSand: () => false,
    });
    const untold = createCrowd({ network, count: 30, variants: 4, seed: 15 });
    run(told, 60);
    run(untold, 60);
    expect(Array.from(told.x)).toEqual(Array.from(untold.x));
    expect(Array.from(told.z)).toEqual(Array.from(untold.z));
  });

  it('roams exactly as before for a crowd told in so many words that it roams', () => {
    const told = createCrowd({ network, count: 30, variants: 4, seed: 15, roamsBeach: true });
    const untold = createCrowd({ network, count: 30, variants: 4, seed: 15 });
    run(told, 60);
    run(untold, 60);
    expect(Array.from(told.x)).toEqual(Array.from(untold.x));
    expect(Array.from(told.z)).toEqual(Array.from(untold.z));
  });

  it('puts nobody on the sand, and lets nobody stroll onto it, in a crowd that does not roam', () => {
    const crowd = createCrowd({ network, count: 30, variants: 4, seed: 15, roamsBeach: false });
    const roamers = (): number =>
      Array.from({ length: crowd.count }, (_, i) => isRoaming(crowd, i)).filter(Boolean).length;
    expect(roamers()).toBe(0);
    let ever = 0;
    for (let frame = 0; frame < 6000; frame++) {
      stepCrowd(crowd, 1 / 60);
      ever = Math.max(ever, roamers());
    }
    expect(ever, 'somebody wandered off the boardwalk').toBe(0);
  });

  it('walks a stray back to the paving in a crowd that does not roam', () => {
    const crowd = createCrowd({
      network,
      count: 6,
      variants: 1,
      seed: 42,
      roamsBeach: false,
      routeOf: () => -1,
    });
    const gate = network.nodes[network.gates[0]!]!;
    holdAt(crowd, 0, gate.x, gate.y, gate.z, 0);
    walkSandTo(crowd, 0, 6.5 * TILE_VOXELS, 14.5 * TILE_VOXELS);
    let strayed = false;
    let back = false;
    for (let step = 0; step < 600 && !back; step++) {
      stepCrowd(crowd, MAX_STEP);
      strayed ||= isRoaming(crowd, 0);
      back = strayed && crowd.node[0]! >= 0;
    }
    expect(strayed, 'the forgotten errand never became a stray').toBe(true);
    expect(back, 'a minute and still out on the sand').toBe(true);
  });

  it('brings everybody with somewhere to be off the sand, and lets nobody back on', () => {
    const crowd = createCrowd({
      network,
      count: 30,
      variants: 4,
      seed: 15,
      offTheSand: () => true,
    });
    const roaming = (i: number): boolean => crowd.node[i] === -1;
    const startedOnSand = Array.from({ length: crowd.count }, (_, i) => roaming(i));
    expect(startedOnSand.some(Boolean), 'nobody to bring in').toBe(true);
    const cameOff = startedOnSand.map((on) => !on);
    let wentBack: string | null = null;
    for (let step = 0; step < 3000; step++) {
      stepCrowd(crowd, MAX_STEP);
      for (let i = 0; i < crowd.count; i++) {
        if (!roaming(i)) cameOff[i] = true;
        else if (cameOff[i]) wentBack ??= `person ${i} at step ${step}`;
      }
    }
    expect(wentBack).toBeNull();
    const stillOut = cameOff.filter((off) => !off).length;
    expect(stillOut, 'five minutes and still out on the beach').toBe(0);
  });

  it('keeps a roamer on the sand and out of the sea', () => {
    const crowd = createCrowd({ network, count: 30, variants: 4, seed: 16 });
    for (let frame = 0; frame < 6000; frame++) {
      stepCrowd(crowd, 1 / 60);
      for (let i = 0; i < crowd.count; i++) {
        const tileX = Math.floor(crowd.x[i]! / TILE_VOXELS);
        const tileZ = Math.floor(crowd.z[i]! / TILE_VOXELS);
        expect(terrainAt(shore, tileX, tileZ), `${tileX},${tileZ} at frame ${frame}`).not.toBe(
          'water',
        );
      }
    }
  });

  it('walks round what stands on the sand rather than through it', () => {
    const boxes = Array.from({ length: 16 }, (_, index) => ({
      x: (index < 8 ? 2 + index : 12 + index - 8) * TILE_VOXELS + 4,
      z: (index % 2 === 0 ? 13 : 15) * TILE_VOXELS + 4,
      width: 8,
      depth: 8,
    }));
    const furnished = walkNetworkFor({ paved, levelOf: FLAT, shore, tilesX: 20, obstacles: boxes });
    const crowd = createCrowd({ network: furnished, count: 40, variants: 2, seed: 18 });
    const startX = Float32Array.from(crowd.x);
    let travelled = 0;
    const intruders: string[] = [];
    for (let frame = 0; frame < 60 * 180; frame++) {
      stepCrowd(crowd, 1 / 60);
      if (frame % 10 !== 0) continue;
      for (let i = 0; i < crowd.count; i++) {
        if (crowd.node[i] !== -1) continue;
        for (const box of boxes) {
          const inside =
            crowd.x[i]! > box.x &&
            crowd.x[i]! < box.x + box.width &&
            crowd.z[i]! > box.z &&
            crowd.z[i]! < box.z + box.depth;
          if (inside) intruders.push(`person ${i} at frame ${frame}`);
        }
      }
    }
    expect(intruders).toEqual([]);
    for (let i = 0; i < crowd.count; i++) travelled += Math.abs(crowd.x[i]! - startX[i]!);
    expect(travelled / crowd.count).toBeGreaterThan(TILE_VOXELS);
  });

  it('brings people back onto the paving again', () => {
    const crowd = createCrowd({ network, count: 30, variants: 4, seed: 17 });
    const wasRoaming = new Uint8Array(crowd.count);
    let returned = 0;
    for (let frame = 0; frame < 12000; frame++) {
      stepCrowd(crowd, 1 / 60);
      for (let i = 0; i < crowd.count; i++) {
        const roaming = crowd.node[i] === -1;
        if (wasRoaming[i] && !roaming) returned++;
        wasRoaming[i] = roaming ? 1 : 0;
      }
    }
    expect(returned, 'everybody stayed on the beach for ever').toBeGreaterThan(0);
  });
});

const SIT_LIMIT = 400;

const sitters = (crowd: Crowd): number[] => Array.from(crowd.seatBy);

const onFoot = (person: number): boolean => person % 2 === 0;

const anyoneSeated = (crowd: Crowd): number => {
  for (let i = 0; i < crowd.count; i++) if (isSeated(crowd, i)) return i;
  return -1;
};

describe('the people who sit down', () => {
  const benched = (length: number, seats = 3): WalkNetwork =>
    walkNetworkFor({
      paved: street(length),
      levelOf: FLAT,
      shore: null,
      tilesX: 20,
      seats: Array.from({ length: seats }, (_, index) => ({
        x: (Math.floor(length / 2) + 0.25 + index * 0.1) * TILE_VOXELS,
        z: TILE_VOXELS * 1.5,
        y: walkingSurface(0) + 2,
        heading: Math.PI,
        pose: 'sit' as const,
        tileX: Math.floor(length / 2),
        tileZ: 1,
      })),
    });

  it('fills a bench beside a busy path', () => {
    const crowd = createCrowd({ network: benched(9), count: 30, variants: 2, seed: 11 });
    expect(sitters(crowd)).toEqual([-1, -1, -1]);
    run(crowd, 120);
    expect(sitters(crowd).filter((person) => person >= 0).length).toBeGreaterThan(0);
  });

  it('leaves the bench to the rest for somebody who stays on their feet', () => {
    const crowd = createCrowd({
      network: benched(9),
      count: 30,
      variants: 2,
      seed: 11,
      staysOnFoot: onFoot,
    });
    const sat = new Set<number>();
    for (let elapsed = 0; elapsed < 300; elapsed += 1 / 30) {
      stepCrowd(crowd, 1 / 30);
      for (const person of sitters(crowd)) if (person >= 0) sat.add(person);
    }
    expect(sat.size).toBeGreaterThan(0);
    expect([...sat].filter(onFoot)).toEqual([]);
  });

  const untilSeated = (crowd: Crowd, seconds = 600): number => {
    for (let elapsed = 0; elapsed < seconds; elapsed += 1 / 30) {
      stepCrowd(crowd, 1 / 30);
      const seated = anyoneSeated(crowd);
      if (seated >= 0) return seated;
    }
    throw new Error('nobody sat down');
  };

  it('seats a person on the seat, facing the way the seat faces', () => {
    const crowd = createCrowd({ network: benched(9), count: 30, variants: 2, seed: 12 });
    const person = untilSeated(crowd);
    const spot = crowd.network.seats[crowd.seat[person]!]!;
    expect(crowd.x[person]).toBeCloseTo(spot.x);
    expect(crowd.y[person]).toBeCloseTo(spot.y);
    expect(crowd.z[person]).toBeCloseTo(spot.z);
    expect(crowd.heading[person]).toBeCloseTo(spot.heading);
  });

  it('never seats two people on one seat', () => {
    const crowd = createCrowd({ network: benched(9), count: 60, variants: 2, seed: 13 });
    for (let elapsed = 0; elapsed < 600; elapsed += 1 / 30) {
      stepCrowd(crowd, 1 / 30);
      const held = Array.from(crowd.seat).filter((seat) => seat >= 0);
      expect(new Set(held).size, 'two people on one seat').toBe(held.length);
      for (let i = 0; i < crowd.count; i++) {
        if (crowd.seat[i]! >= 0) expect(crowd.seatBy[crowd.seat[i]!]).toBe(i);
      }
    }
  });

  it('gets people up again, and back onto the paving', () => {
    const crowd = createCrowd({ network: benched(9), count: 30, variants: 2, seed: 14 });
    const first = untilSeated(crowd);
    let walkedOn = false;
    for (let elapsed = 0; elapsed < SIT_LIMIT && !walkedOn; elapsed += 1 / 30) {
      stepCrowd(crowd, 1 / 30);
      walkedOn = crowd.seat[first] === -1 && !isSeated(crowd, first);
    }
    expect(walkedOn, 'the first sitter never got up').toBe(true);
    expect(crowd.rate[first]!).toBeGreaterThan(1 / SIT_LIMIT);
  });

  it('holds a seat while walking to it, so nobody sets off for a taken one', () => {
    const crowd = createCrowd({ network: benched(9, 1), count: 40, variants: 2, seed: 15 });
    run(crowd, 400);
    const claims = Array.from(crowd.seat).filter((seat) => seat === 0).length;
    expect(claims).toBeLessThanOrEqual(1);
  });

  it('leaves a seated person exactly where they sat', () => {
    const crowd = createCrowd({ network: benched(9), count: 40, variants: 2, seed: 16 });
    const person = untilSeated(crowd);
    const where = [crowd.x[person]!, crowd.y[person]!, crowd.z[person]!];
    run(crowd, 5);
    expect(isSeated(crowd, person)).toBe(true);
    expect([crowd.x[person]!, crowd.y[person]!, crowd.z[person]!]).toEqual(where);
  });

  it('walks a plot with nothing to sit on exactly as it did before', () => {
    const bare = createCrowd({ network: networkOf(street(9)), count: 20, variants: 2, seed: 17 });
    run(bare, 120);
    expect(bare.seatBy).toHaveLength(0);
    for (const seat of bare.seat) expect(seat).toBe(-1);
  });
});

const loungers = (count: number): SeatSpot[] =>
  Array.from({ length: count }, (_, index) => ({
    x: (12 + index) * TILE_VOXELS + 8,
    z: 14 * TILE_VOXELS + 8,
    y: BEACH_SURFACE + 5,
    heading: 0,
    pose: 'lie' as const,
    tileX: 12 + index,
    tileZ: 14,
  }));

describe('the people who lie down', () => {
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
  const sandy = (count = 6): WalkNetwork =>
    walkNetworkFor({ paved, levelOf: FLAT, shore, tilesX: 20, seats: loungers(count) });

  it('takes loungers nobody could have reached from the paving', () => {
    const network = sandy();
    expect(network.beachSeats).toHaveLength(6);
    const crowd = createCrowd({ network, count: 40, variants: 2, seed: 21 });
    let lying = 0;
    for (let frame = 0; frame < 60 * 600; frame++) {
      stepCrowd(crowd, 1 / 60);
      for (let i = 0; i < crowd.count; i++) if (restingOn(crowd, i) === RESTING.lying) lying++;
    }
    expect(lying, 'nobody ever lay on a lounger').toBeGreaterThan(0);
  });

  it('never sits a guest on a post, however long they roam the sand beside it', () => {
    const post: SeatSpot = {
      ...loungers(1)[0]!,
      pose: 'sit',
      x: 13 * TILE_VOXELS + 8,
      z: 13 * TILE_VOXELS + 8,
      tileX: 13,
      tileZ: 13,
      post: 'lifeguard',
    };
    const network = walkNetworkFor({
      paved,
      levelOf: FLAT,
      shore,
      tilesX: 20,
      seats: [...loungers(6), post],
    });
    const [held] = network.posts as [number];
    const crowd = createCrowd({ network, count: 40, variants: 2, seed: 21 });
    let lying = 0;
    for (let frame = 0; frame < 60 * 600; frame++) {
      stepCrowd(crowd, 1 / 60);
      expect(crowd.seatBy[held], 'a guest took the post').toBe(-1);
      for (let i = 0; i < crowd.count; i++) if (restingOn(crowd, i) === RESTING.lying) lying++;
    }
    expect(lying, 'nobody used the loungers either, so nothing was proved').toBeGreaterThan(0);
  });

  it('reports lying rather than sitting, off the seat rather than the person', () => {
    const crowd = createCrowd({ network: sandy(), count: 40, variants: 2, seed: 22 });
    const seen = new Set<number>();
    for (let frame = 0; frame < 60 * 600; frame++) {
      stepCrowd(crowd, 1 / 60);
      if (frame % 60 !== 0) continue;
      for (let i = 0; i < crowd.count; i++) {
        const pose = restingOn(crowd, i);
        expect(pose).toBe(isSeated(crowd, i) ? RESTING.lying : RESTING.none);
        seen.add(pose);
      }
    }
    expect(seen, 'nobody was ever seen lying down').toContain(RESTING.lying);
  });

  it('sends a sunbather back out onto the sand rather than to a node', () => {
    const crowd = createCrowd({ network: sandy(1), count: 40, variants: 2, seed: 23 });
    let rose = 0;
    let onSand = 0;
    for (let frame = 0; frame < 60 * 900; frame++) {
      const before = crowd.seatBy[0]!;
      stepCrowd(crowd, 1 / 60);
      if (before >= 0 && crowd.seatBy[0] === -1) {
        rose++;
        if (crowd.node[before] === -1) onSand++;
      }
    }
    expect(rose, 'the lounger was never given up').toBeGreaterThan(0);
    expect(onSand).toBe(rose);
  });

  it('gets a sunbather up and off the beach once they have somewhere to be', () => {
    let called = false;
    const crowd = createCrowd({
      network: sandy(),
      count: 40,
      variants: 2,
      seed: 21,
      offTheSand: () => called,
    });
    let lying = -1;
    for (let frame = 0; frame < 60 * 600 && lying < 0; frame++) {
      stepCrowd(crowd, 1 / 60);
      for (let i = 0; i < crowd.count; i++) if (restingOn(crowd, i) === RESTING.lying) lying = i;
    }
    expect(lying, 'nobody ever lay on a lounger').toBeGreaterThanOrEqual(0);
    rouseSunbathers(crowd);
    stepCrowd(crowd, MAX_STEP);
    expect(restingOn(crowd, lying)).toBe(RESTING.lying);

    called = true;
    rouseSunbathers(crowd);
    stepCrowd(crowd, MAX_STEP);
    expect(restingOn(crowd, lying), 'still lying down').toBe(RESTING.none);
    expect(crowd.seat[lying]).toBe(-1);
    for (let step = 0; step < 3000 && crowd.node[lying]! < 0; step++) stepCrowd(crowd, MAX_STEP);
    expect(crowd.node[lying], 'never made it back to the boardwalk').toBeGreaterThanOrEqual(0);
  });

  it('keeps a lounger held while its sunbather walks over to it', () => {
    const crowd = createCrowd({ network: sandy(2), count: 40, variants: 2, seed: 24 });
    for (let frame = 0; frame < 60 * 600; frame++) {
      stepCrowd(crowd, 1 / 60);
      const held = Array.from(crowd.seat).filter((seat) => seat >= 0);
      expect(new Set(held).size, 'two people on one lounger').toBe(held.length);
    }
  });
});

const personOf = (crowd: Crowd) => ({
  variant: Array.from(crowd.variant),
  speed: Array.from(crowd.speed),
  phase: Array.from(crowd.phase),
  capacity: crowd.capacity,
});

const positionsOf = (crowd: Crowd) => [
  Array.from(crowd.x),
  Array.from(crowd.y),
  Array.from(crowd.z),
];

const boardwalk = (length: number): PavedTile[] =>
  Array.from({ length }, (_, index) => ({ tileX: 10, tileZ: 10 + index, y: 0 }));

describe('the people the simulation holds still', () => {
  const SPOT = { x: 4.5 * TILE_VOXELS, y: walkingSurface(0), z: 2 };

  it('draws a held person standing, not walking on the spot', () => {
    const crowd = createCrowd({ network: networkOf(street(12)), count: 4, variants: 2, seed: 26 });
    expect(restingOn(crowd, 0)).toBe(RESTING.none);
    holdAt(crowd, 0, SPOT.x, SPOT.y, SPOT.z, 0);
    expect(restingOn(crowd, 0)).toBe(RESTING.standing);
    releaseTo(crowd, 0, 8);
    expect(restingOn(crowd, 0)).toBe(RESTING.none);
  });

  it('leaves somebody held exactly where they were put, however long it runs', () => {
    const crowd = createCrowd({ network: networkOf(street(12)), count: 4, variants: 2, seed: 21 });
    holdAt(crowd, 0, SPOT.x, SPOT.y, SPOT.z, 1.25);
    for (let step = 0; step < 100; step++) stepCrowd(crowd, MAX_STEP);
    expect(crowd.x[0]).toBeCloseTo(SPOT.x);
    expect(crowd.y[0]).toBeCloseTo(SPOT.y);
    expect(crowd.z[0]).toBeCloseTo(SPOT.z);
    expect(crowd.heading[0]).toBeCloseTo(1.25);
    expect(isWaiting(crowd, 0)).toBe(true);
    expect(crowd.x[1]).not.toBeCloseTo(crowd.fromX[1]!);
  });

  it('does not let a crush push a held person off their spot', () => {
    const crowd = createCrowd({ network: networkOf(street(12)), count: 10, variants: 2, seed: 22 });
    for (let i = 0; i < crowd.count; i++) holdAt(crowd, i, SPOT.x, SPOT.y, SPOT.z, 0);
    for (let i = 1; i < crowd.count; i++) releaseTo(crowd, i, 0);
    for (let step = 0; step < 120; step++) stepCrowd(crowd, MAX_STEP);
    expect(crowd.side[0]).toBe(0);
    expect(crowd.x[0]).toBeCloseTo(SPOT.x);
    expect(crowd.z[0]).toBeCloseTo(SPOT.z);
  });

  it('frees the seat of anybody taken in hand on their way to one', () => {
    const network = walkNetworkFor({
      paved: street(9),
      levelOf: FLAT,
      shore: null,
      tilesX: 20,
      seats: [
        {
          x: 4.25 * TILE_VOXELS,
          z: TILE_VOXELS * 1.5,
          y: walkingSurface(0) + 2,
          heading: Math.PI,
          pose: 'sit' as const,
          tileX: 4,
          tileZ: 1,
        },
      ],
    });
    const crowd = createCrowd({ network, count: 30, variants: 2, seed: 23 });
    let person = -1;
    for (let elapsed = 0; person < 0 && elapsed < 600; elapsed += 1 / 30) {
      stepCrowd(crowd, 1 / 30);
      person = crowd.seatBy[0]!;
    }
    expect(person, 'nobody ever went for the bench').toBeGreaterThanOrEqual(0);
    holdAt(crowd, person, SPOT.x, SPOT.y, SPOT.z, 0);
    expect(crowd.seat[person]).toBe(-1);
    expect(crowd.seatBy[0]).toBe(-1);
  });

  it('puts a released person back on a segment, and they arrive', () => {
    const network = networkOf(street(12));
    const crowd = createCrowd({ network, count: 2, variants: 1, seed: 24 });
    holdAt(crowd, 0, SPOT.x, SPOT.y, SPOT.z, 0);
    releaseTo(crowd, 0, 8);
    expect(isWaiting(crowd, 0)).toBe(false);
    expect(crowd.node[0]).toBe(8);
    expect(crowd.cameFrom[0]).toBe(-1);
    run(crowd, 30);
    expect(Math.hypot(crowd.x[0]! - SPOT.x, crowd.z[0]! - SPOT.z)).toBeGreaterThan(TILE_VOXELS);
  });

  it('walks a held person again when the graph is rebuilt under them', () => {
    const network = networkOf(street(12));
    const crowd = createCrowd({ network, count: 4, variants: 2, seed: 25 });
    holdAt(crowd, 0, SPOT.x, SPOT.y, SPOT.z, 0);
    const reseated = reseatCrowd(crowd, networkOf(street(14)));
    expect(isWaiting(reseated, 0)).toBe(false);
    run(reseated, 20);
    expect(Math.hypot(reseated.x[0]! - SPOT.x, reseated.z[0]! - SPOT.z)).toBeGreaterThan(1);
  });
});

describe('the people who are not on the plot at all', () => {
  const SPOT = { x: 4.5 * TILE_VOXELS, y: walkingSurface(0), z: 2 };

  it('stands somebody taken off the plot still, and never steps them', () => {
    const crowd = createCrowd({ network: networkOf(street(12)), count: 4, variants: 2, seed: 51 });
    expect(isOffPlot(crowd, 0)).toBe(false);
    takeOffPlot(crowd, 0, SPOT.x, SPOT.y, SPOT.z);
    expect(isOffPlot(crowd, 0)).toBe(true);
    for (let step = 0; step < 200; step++) stepCrowd(crowd, MAX_STEP);
    expect(crowd.x[0]).toBeCloseTo(SPOT.x);
    expect(crowd.y[0]).toBeCloseTo(SPOT.y);
    expect(crowd.z[0]).toBeCloseTo(SPOT.z);
    expect(crowd.x[1]).not.toBeCloseTo(crowd.fromX[1]!);
  });

  it('walks somebody put back on the plot again, from the node they were put back at', () => {
    const crowd = createCrowd({ network: networkOf(street(12)), count: 2, variants: 1, seed: 52 });
    takeOffPlot(crowd, 0, SPOT.x, SPOT.y, SPOT.z);
    putOnPlot(crowd, 0, 8);
    expect(isOffPlot(crowd, 0)).toBe(false);
    expect(crowd.node[0]).toBe(8);
    run(crowd, 30);
    expect(Math.hypot(crowd.x[0]! - SPOT.x, crowd.z[0]! - SPOT.z)).toBeGreaterThan(TILE_VOXELS);
  });

  it('leaves them off the plot, and where they stand, when the graph is rebuilt', () => {
    const crowd = createCrowd({ network: networkOf(street(12)), count: 4, variants: 2, seed: 53 });
    takeOffPlot(crowd, 0, SPOT.x, SPOT.y, SPOT.z);
    const reseated = reseatCrowd(crowd, networkOf(street(14)));
    expect(isOffPlot(reseated, 0)).toBe(true);
    run(reseated, 20);
    expect(reseated.x[0]).toBeCloseTo(SPOT.x);
    expect(reseated.z[0]).toBeCloseTo(SPOT.z);
    expect(isWaiting(reseated, 1)).toBe(false);
  });
});

describe('resting where the simulation puts them', () => {
  const shore = shoreFor({
    tilesX: 20,
    tilesZ: 20,
    shore: { inset: 1, beach: 6, wave: 0, seed: 1 },
  });
  const network = walkNetworkFor({
    paved: boardwalk(8),
    levelOf: FLAT,
    shore,
    tilesX: 20,
    seats: loungers(2),
  });

  it('draws somebody held sitting on the sand as sitting, and leaves them there', () => {
    const crowd = createCrowd({ network, count: 6, variants: 2, seed: 30 });
    const spot = { x: 6.5 * TILE_VOXELS, y: BEACH_SURFACE + 1.5, z: 14.5 * TILE_VOXELS };
    holdAt(crowd, 0, spot.x, spot.y, spot.z, 0, RESTING.sitting);
    expect(restingOn(crowd, 0)).toBe(RESTING.sitting);
    for (let step = 0; step < 200; step++) stepCrowd(crowd, MAX_STEP);
    expect(restingOn(crowd, 0)).toBe(RESTING.sitting);
    expect([crowd.x[0], crowd.y[0], crowd.z[0]]).toEqual([
      Math.fround(spot.x),
      Math.fround(spot.y),
      Math.fround(spot.z),
    ]);
  });

  it('lies somebody on a free lounger, keeps it theirs, and frees it when they are let go', () => {
    const crowd = createCrowd({ network, count: 6, variants: 2, seed: 31 });
    const [lounger] = network.beachSeats as [number];
    const seat = network.seats[lounger]!;
    expect(seatIsFree(crowd, lounger)).toBe(true);
    expect(holdOnSeat(crowd, 0, lounger)).toBe(true);
    expect(restingOn(crowd, 0)).toBe(RESTING.lying);
    expect(isWaiting(crowd, 0)).toBe(true);
    expect(crowd.seat[0]).toBe(lounger);
    expect(seatIsFree(crowd, lounger)).toBe(false);
    expect(crowd.heading[0]).toBeCloseTo(seat.heading);
    for (let step = 0; step < 200; step++) stepCrowd(crowd, MAX_STEP);
    expect(restingOn(crowd, 0)).toBe(RESTING.lying);

    expect(holdOnSeat(crowd, 1, lounger), 'two people on one lounger').toBe(false);
    expect(isWaiting(crowd, 1)).toBe(false);
    expect(holdOnSeat(crowd, 1, network.seats.length)).toBe(false);

    releaseTo(crowd, 0, network.gates[0]!);
    expect(crowd.seat[0]).toBe(-1);
    expect(seatIsFree(crowd, lounger)).toBe(true);
  });
});

const until = (crowd: Crowd, asked: number[], person: number, times: number): void => {
  for (let step = 0; step < 600; step++) {
    if (asked.filter((each) => each === person).length >= times) return;
    stepCrowd(crowd, MAX_STEP);
  }
};

describe('an errand over the sand', () => {
  const shore = shoreFor({
    tilesX: 20,
    tilesZ: 20,
    shore: { inset: 1, beach: 6, wave: 0, seed: 1 },
  });
  const network = walkNetworkFor({ paved: boardwalk(8), levelOf: FLAT, shore, tilesX: 20 });
  const FIRST = { x: 6.5 * TILE_VOXELS, z: 14.5 * TILE_VOXELS };
  const SECOND = { x: 3.5 * TILE_VOXELS, z: 13.5 * TILE_VOXELS };

  const errand = (onSand: (crowd: Crowd, person: number, asked: number) => void) => {
    const asked: number[] = [];
    let crowd: Crowd | null = null;
    crowd = createCrowd({
      network,
      count: 6,
      variants: 1,
      seed: 42,
      routeOf: (person, at) => {
        if (at === ON_SAND) {
          asked.push(person);
          onSand(crowd!, person, asked.filter((each) => each === person).length);
        }
        return -1;
      },
    });
    const person = [...Array(crowd.count).keys()].find((i) => crowd!.node[i]! >= 0)!;
    const gate = network.nodes[network.gates[0]!]!;
    holdAt(crowd, person, gate.x, gate.y, gate.z, 0);
    walkSandTo(crowd, person, FIRST.x, FIRST.z);
    return { crowd, person, asked };
  };

  it('walks them to the point and asks the router once when they get there', () => {
    const { crowd, person, asked } = errand(() => undefined);
    expect(isRoaming(crowd, person)).toBe(false);
    expect(crowd.lane[person]).toBe(LANE.sand);
    until(crowd, asked, person, 1);
    expect(asked.filter((each) => each === person)).toHaveLength(1);
    expect(Math.hypot(crowd.fromX[person]! - FIRST.x, crowd.fromZ[person]! - FIRST.z)).toBeLessThan(
      1,
    );
    run(crowd, 30);
    expect(asked.filter((each) => each === person)).toHaveLength(1);
  });

  it('chains a second leg when the router sends them on', () => {
    const { crowd, person, asked } = errand((people, i, times) => {
      if (times === 1) walkSandTo(people, i, SECOND.x, SECOND.z);
    });
    until(crowd, asked, person, 2);
    expect(asked.filter((each) => each === person)).toHaveLength(2);
    expect(
      Math.hypot(crowd.fromX[person]! - SECOND.x, crowd.fromZ[person]! - SECOND.z),
    ).toBeLessThan(1);
  });

  it('turns somebody the router forgot into a roamer rather than leaving them stood there', () => {
    const { crowd, person, asked } = errand(() => undefined);
    until(crowd, asked, person, 1);
    stepCrowd(crowd, MAX_STEP);
    expect(isRoaming(crowd, person)).toBe(true);
    expect(network.gates).toContain(crowd.gate[person]);
    const there = { x: crowd.x[person]!, z: crowd.z[person]! };
    run(crowd, 20);
    expect(Math.hypot(crowd.x[person]! - there.x, crowd.z[person]! - there.z)).toBeGreaterThan(1);
  });

  it('turns somebody back from where they have got to, not from where they set off', () => {
    const { crowd, person } = errand(() => undefined);
    for (let step = 0; step < 30; step++) stepCrowd(crowd, MAX_STEP);
    const there = { x: crowd.x[person]!, z: crowd.z[person]! };
    const gate = network.gates[0]!;
    expect(
      Math.hypot(there.x - crowd.fromX[person]!, there.z - crowd.fromZ[person]!),
    ).toBeGreaterThan(TILE_VOXELS / 2);
    walkSandTo(crowd, person, SECOND.x, SECOND.z);
    stepCrowd(crowd, MAX_STEP);
    expect(Math.hypot(crowd.x[person]! - there.x, crowd.z[person]! - there.z)).toBeLessThan(2);
    for (let step = 0; step < 10; step++) stepCrowd(crowd, MAX_STEP);
    const later = { x: crowd.x[person]!, z: crowd.z[person]! };
    releaseTo(crowd, person, gate);
    stepCrowd(crowd, MAX_STEP);
    expect(Math.hypot(crowd.x[person]! - later.x, crowd.z[person]! - later.z)).toBeLessThan(2);
  });

  it('walks somebody let go from the sand back to the paving over sand', () => {
    const gate = network.gates[0]!;
    const { crowd, person, asked } = errand((people, i) => releaseTo(people, i, gate));
    until(crowd, asked, person, 1);
    expect(crowd.node[person]).toBe(gate);
    expect(crowd.lane[person]).toBe(LANE.sand);

    holdAt(crowd, person, FIRST.x, BEACH_SURFACE, FIRST.z, 0);
    releaseTo(crowd, person, gate);
    expect(crowd.lane[person]).toBe(LANE.sand);
    const node = network.nodes[gate]!;
    holdAt(crowd, person, node.x, node.y, node.z, 0);
    releaseTo(crowd, person, gate);
    expect(crowd.lane[person]).toBe(LANE.paved);
  });

  it('leaves an errand-runner on the sand, as a roamer, across a rebuild', () => {
    const { crowd, person } = errand(() => undefined);
    stepCrowd(crowd, MAX_STEP);
    const rebuilt = walkNetworkFor({
      paved: [...boardwalk(8), { tileX: 11, tileZ: 10, y: 0 }],
      levelOf: FLAT,
      shore,
      tilesX: 20,
    });
    const reseated = reseatCrowd(crowd, rebuilt);
    expect(isRoaming(reseated, person)).toBe(true);
    expect(rebuilt.gates).toContain(reseated.gate[person]);
  });

  const furnishedBeach = (): WalkNetwork => {
    const paved = [
      ...boardwalk(8),
      ...Array.from({ length: 12 }, (_, tileX) => ({ tileX: tileX + 4, tileZ: 9, y: 0 })),
    ];
    const seats: SeatSpot[] = Array.from({ length: 6 }, (_, index) => ({
      x: (3 + index * 2) * TILE_VOXELS + 8,
      z: 14 * TILE_VOXELS + 8,
      y: 3,
      heading: 0,
      pose: 'lie' as const,
      tileX: 3 + index * 2,
      tileZ: 14,
    }));
    seats.push({
      x: 6 * TILE_VOXELS + 4,
      z: 8 * TILE_VOXELS + 12,
      y: walkingSurface(0) + 2,
      heading: 0,
      pose: 'lie',
      tileX: 6,
      tileZ: 8,
    });
    const obstacles = Array.from({ length: 8 }, (_, index) => ({
      x: (2 + index * 2) * TILE_VOXELS + 4,
      z: 15 * TILE_VOXELS + 4,
      width: 8,
      depth: 8,
    }));
    return walkNetworkFor({ paved, levelOf: FLAT, shore, tilesX: 20, seats, obstacles });
  };

  // Pinned: every bench comparison relies on a router-less crowd replaying the same afternoon.
  it('replays a crowd with no router to the voxel over 2 000 steps', () => {
    const furnished = furnishedBeach();
    const crowd = createCrowd({ network: furnished, count: 40, variants: 4, seed: 27 });
    for (let step = 0; step < 2000; step++) stepCrowd(crowd, MAX_STEP);
    let hash = 2166136261;
    for (const column of [crowd.x, crowd.z]) {
      for (const byte of new Uint8Array(column.buffer, column.byteOffset, column.byteLength)) {
        hash = Math.imul(hash ^ byte, 16777619) >>> 0;
      }
    }
    expect(hash).toBe(1811117000);
  });

  it('carries a restored crowd on exactly as the saved one goes on', () => {
    const saved = createCrowd({ network: furnishedBeach(), count: 40, variants: 4, seed: 27 });
    for (let step = 0; step < 700; step++) stepCrowd(saved, MAX_STEP);
    const twin = restoreCrowd(
      createCrowd({ network: furnishedBeach(), count: 40, variants: 4, seed: 27 }),
      snapshotCrowd(saved),
    );
    expect(
      Array.from(saved.seatBy).some((person) => person >= 0),
      'nobody sat down',
    ).toBe(true);
    expect(
      Array.from(saved.node).some((node) => node === -1),
      'nobody roams',
    ).toBe(true);

    for (let step = 0; step < 900; step++) {
      stepCrowd(saved, MAX_STEP);
      stepCrowd(twin, MAX_STEP);
    }
    expect(snapshotCrowd(twin)).toEqual(snapshotCrowd(saved));
  });

  it('saves copies, which the crowd walking on does not change', () => {
    const crowd = createCrowd({ network: furnishedBeach(), count: 40, variants: 4, seed: 27 });
    const snapshot = snapshotCrowd(crowd);
    const x = snapshot.x[0];
    for (let step = 0; step < 50; step++) stepCrowd(crowd, MAX_STEP);
    expect(snapshot.x[0]).toBe(x);
    expect(crowdSnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(crowdSnapshotSchema.safeParse({ ...snapshot, rate: [...snapshot.rate] }).success).toBe(
      false,
    );
  });
});

describe('reseatCrowd', () => {
  const crossroads = (length: number): PavedTile[] => [
    ...street(length),
    ...Array.from({ length: 6 }, (_, index) => ({
      tileX: Math.floor(length / 2),
      tileZ: index + 1,
      y: 0,
    })),
  ];

  const walked = (network: WalkNetwork, seed: number, count = 40): Crowd => {
    const crowd = createCrowd({ network, count, variants: 4, seed });
    run(crowd, 30);
    return crowd;
  };

  it('keeps who everybody is', () => {
    const crowd = walked(networkOf(street(20)), 31);
    const before = personOf(crowd);
    const reseated = reseatCrowd(crowd, networkOf(crossroads(20)));
    expect(personOf(reseated)).toEqual(before);
  });

  it('keeps everybody where they are standing', () => {
    const crowd = walked(networkOf(street(20)), 32);
    const before = positionsOf(crowd);
    const reseated = reseatCrowd(crowd, networkOf(crossroads(24)));
    expect(positionsOf(reseated)).toEqual(before);
  });

  it('gives every seat up, against the new network’s seats', () => {
    const seat: SeatSpot = {
      x: 4.3 * TILE_VOXELS,
      z: 1.5 * TILE_VOXELS,
      y: walkingSurface(0) + 2,
      heading: Math.PI,
      pose: 'sit',
      tileX: 4,
      tileZ: 1,
    };
    const benched = walkNetworkFor({
      paved: street(9),
      levelOf: FLAT,
      shore: null,
      tilesX: 20,
      seats: [seat, { ...seat, x: 4.5 * TILE_VOXELS }],
    });
    const crowd = createCrowd({ network: benched, count: 40, variants: 2, seed: 33 });
    run(crowd, 120);
    expect(
      Array.from(crowd.seat).some((held) => held >= 0),
      'nobody sat down',
    ).toBe(true);
    const moved = walkNetworkFor({
      paved: street(9),
      levelOf: FLAT,
      shore: null,
      tilesX: 20,
      seats: [seat, { ...seat, x: 4.5 * TILE_VOXELS }, { ...seat, x: 4.7 * TILE_VOXELS }],
    });
    const reseated = reseatCrowd(crowd, moved);
    expect(Array.from(reseated.seat)).toEqual(Array(reseated.capacity).fill(-1));
    expect(Array.from(reseated.seatBy)).toEqual([-1, -1, -1]);
    for (let i = 0; i < reseated.count; i++) expect(isSeated(reseated, i)).toBe(false);
  });

  it('leaves whoever the sim still holds exactly where it holds them, and only them', () => {
    const crowd = walked(networkOf(street(20)), 42, 4);
    holdAt(crowd, 0, 3 * TILE_VOXELS, walkingSurface(0), 2, 1, RESTING.sitting);
    holdAt(crowd, 1, 6 * TILE_VOXELS, walkingSurface(0), 2, 1);
    const reseated = reseatCrowd(crowd, networkOf(crossroads(20)), (person) => person === 0);
    run(reseated, 10);
    expect(isWaiting(reseated, 0)).toBe(true);
    expect(restingOn(reseated, 0)).toBe(RESTING.sitting);
    expect([reseated.x[0], reseated.z[0]]).toEqual([Math.fround(3 * TILE_VOXELS), 2]);
    expect(isWaiting(reseated, 1)).toBe(false);
  });

  it('puts everybody on the new graph', () => {
    const crowd = walked(networkOf(crossroads(20)), 34);
    const network = networkOf(street(12));
    const reseated = reseatCrowd(crowd, network);
    for (let i = 0; i < reseated.count; i++) {
      const node = reseated.node[i]!;
      expect(node === -1 || (node >= 0 && node < network.nodes.length), `node ${node}`).toBe(true);
      const cameFrom = reseated.cameFrom[i]!;
      expect(cameFrom >= -1 && cameFrom < network.nodes.length).toBe(true);
    }
  });

  it('walks a person to the node beside them, not to the first node there is', () => {
    const crowd = walked(networkOf(street(40)), 35);
    const network = networkOf(street(40).toReversed());
    expect(network.nodes[0]!.tileX).toBe(39);
    const reseated = reseatCrowd(crowd, network);
    let westerners = 0;
    for (let i = 0; i < reseated.count; i++) {
      const node = network.nodes[reseated.node[i]!]!;
      expect(Math.abs(node.x - reseated.x[i]!), `person ${i}`).toBeLessThanOrEqual(TILE_VOXELS);
      if (reseated.x[i]! < 20 * TILE_VOXELS) westerners++;
    }
    expect(westerners).toBeGreaterThan(0);
  });

  it('empties the plot when every path is taken up, without throwing', () => {
    const crowd = walked(networkOf(street(20)), 36);
    const reseated = reseatCrowd(crowd, networkOf([]));
    expect(reseated.count).toBe(0);
    expect(reseated.capacity).toBe(crowd.capacity);
    expect(() => stepCrowd(reseated, 1 / 60)).not.toThrow();
  });

  it('brings everybody back when paving is laid again', () => {
    const crowd = walked(networkOf(street(20)), 37);
    const before = personOf(crowd);
    const emptied = reseatCrowd(crowd, networkOf([]));
    const back = reseatCrowd(emptied, networkOf(crossroads(20)));
    expect(back.count).toBe(crowd.capacity);
    expect(personOf(back)).toEqual(before);
    const startX = Float32Array.from(back.x);
    run(back, 5);
    let moved = 0;
    for (let i = 0; i < back.count; i++) if (back.x[i] !== startX[i]) moved++;
    expect(moved).toBeGreaterThan(back.count / 2);
  });

  it('walks on afterwards, and stays on the new graph', () => {
    const crowd = walked(networkOf(crossroads(30)), 38);
    const network = networkOf(street(10));
    const reseated = reseatCrowd(crowd, network);
    run(reseated, 120);
    for (let frame = 0; frame < 600; frame++) {
      stepCrowd(reseated, 1 / 60);
      for (let i = 0; i < reseated.count; i++) {
        const node = reseated.node[i]!;
        expect(node >= 0 && node < network.nodes.length, `node ${node}`).toBe(true);
        expect(Number.isFinite(reseated.x[i]!)).toBe(true);
      }
    }
    for (let i = 0; i < reseated.count; i++) {
      expect(reseated.x[i]!).toBeGreaterThanOrEqual(-MAX_SIDE);
      expect(reseated.x[i]!).toBeLessThanOrEqual(10 * TILE_VOXELS + MAX_SIDE);
      expect(Math.abs(reseated.z[i]! - 0.5 * TILE_VOXELS)).toBeLessThanOrEqual(MAX_SIDE + 0.01);
    }
  });

  describe('on the beach', () => {
    const shore = shoreFor({
      tilesX: 20,
      tilesZ: 20,
      shore: { inset: 1, beach: 6, wave: 0, seed: 1 },
    });
    const beachOf = (paved: PavedTile[], seats: SeatSpot[] = []): WalkNetwork =>
      walkNetworkFor({ paved, levelOf: FLAT, shore, tilesX: 20, seats });

    it('leaves a roamer out on the sand', () => {
      const crowd = createCrowd({
        network: beachOf(boardwalk(8)),
        count: 40,
        variants: 2,
        seed: 39,
      });
      const roamers = Array.from({ length: crowd.count }, (_, i) => i).filter(
        (i) => crowd.node[i] === -1,
      );
      expect(roamers.length).toBeGreaterThan(0);
      const network = beachOf([...boardwalk(8), { tileX: 11, tileZ: 10, y: 0 }]);
      const reseated = reseatCrowd(crowd, network);
      for (const i of roamers) {
        expect(reseated.node[i], `person ${i}`).toBe(-1);
        expect(network.gates).toContain(reseated.gate[i]);
      }
    });

    it('gets a sunbather up onto the sand rather than onto the boardwalk', () => {
      const network = beachOf(boardwalk(8), loungers(6));
      const crowd = createCrowd({ network, count: 40, variants: 2, seed: 40 });
      let lying = -1;
      for (let frame = 0; frame < 60 * 600 && lying === -1; frame++) {
        stepCrowd(crowd, 1 / 60);
        for (let i = 0; i < crowd.count; i++) {
          if (restingOn(crowd, i) === RESTING.lying) lying = i;
        }
      }
      expect(lying, 'nobody lay down').toBeGreaterThanOrEqual(0);
      const reseated = reseatCrowd(crowd, beachOf(boardwalk(8), loungers(6)));
      expect(reseated.node[lying]).toBe(-1);
      expect(reseated.seat[lying]).toBe(-1);
    });

    it('walks somebody held inside what stands on the sand back to the paving', () => {
      const court = { x: 4 * TILE_VOXELS, z: 13 * TILE_VOXELS, width: 32, depth: 32 };
      const courtside = (): WalkNetwork =>
        walkNetworkFor({
          paved: boardwalk(8),
          levelOf: FLAT,
          shore,
          tilesX: 20,
          obstacles: [court],
        });
      const crowd = createCrowd({
        network: courtside(),
        count: 4,
        variants: 1,
        seed: 41,
        roamsBeach: false,
      });
      holdAt(crowd, 0, court.x + 16, BEACH_SURFACE, court.z + 16, 0);
      const reseated = reseatCrowd(crowd, courtside());
      for (let step = 0; step < 2000; step++) stepCrowd(reseated, MAX_STEP);
      expect(isRoaming(reseated, 0)).toBe(false);
      expect(reseated.x[0]).not.toBe(Math.fround(court.x + 16));
    });
  });
});

describe('pausing for a photo', () => {
  const PAUSE: Pause = { seconds: 6, heading: 1, pose: DRAWN_POSE.photo };

  const benchedStreet = (): WalkNetwork =>
    walkNetworkFor({
      paved: street(12),
      levelOf: FLAT,
      shore: null,
      tilesX: 20,
      seats: [4, 8].map((tileX) => ({
        x: (tileX + 0.5) * TILE_VOXELS,
        z: TILE_VOXELS * 1.5,
        y: walkingSurface(0) + 2,
        heading: Math.PI,
        pose: 'sit' as const,
        tileX,
        tileZ: 1,
      })),
    });

  it('replays exactly as a crowd without the option while it never pauses anybody', () => {
    const options = { network: benchedStreet(), count: 30, variants: 2, seed: 51 };
    const plain = createCrowd(options);
    const asked = createCrowd({ ...options, pausesAt: () => null });
    for (let step = 0; step < 3000; step++) {
      stepCrowd(plain, MAX_STEP);
      stepCrowd(asked, MAX_STEP);
    }
    expect(snapshotCrowd(asked)).toEqual(snapshotCrowd(plain));
  });

  it('stands a person on the node for the pause without a draw, then asks again', () => {
    let asked = 0;
    let drawnBefore = 0;
    const crowd: Crowd = createCrowd({
      network: benchedStreet(),
      count: 1,
      variants: 1,
      seed: 52,
      pausesAt: () => {
        asked++;
        if (asked > 1) return null;
        drawnBefore = crowd.random.state();
        return PAUSE;
      },
    });
    for (let step = 0; step < 10_000; step++) {
      stepCrowd(crowd, MAX_STEP);
      if (asked > 0) break;
    }
    expect(crowd.random.state()).toBe(drawnBefore);
    const at = [crowd.x[0], crowd.z[0]];
    expect(crowd.heading[0]).toBeCloseTo(PAUSE.heading);
    expect(restingOn(crowd, 0)).toBe(DRAWN_POSE.photo);
    for (let step = 0; step < 55; step++) stepCrowd(crowd, MAX_STEP);
    expect([crowd.x[0], crowd.z[0]]).toEqual(at);
    expect(restingOn(crowd, 0)).toBe(DRAWN_POSE.photo);
    expect(asked).toBe(1);
    for (let step = 0; step < 20; step++) stepCrowd(crowd, MAX_STEP);
    expect(asked).toBe(2);
    expect(restingOn(crowd, 0)).toBe(RESTING.none);
    expect([crowd.x[0], crowd.z[0]]).not.toEqual(at);
  });

  it.each([RESTING.standing, DRAWN_POSE.pet])(
    'draws pose %d for the pause it was handed, and counts down what is left of it',
    (pose) => {
      let asked = 0;
      const crowd = createCrowd({
        network: benchedStreet(),
        count: 1,
        variants: 1,
        seed: 52,
        pausesAt: () => (asked++ === 0 ? { ...PAUSE, pose } : null),
      });
      for (let step = 0; step < 10_000; step++) {
        stepCrowd(crowd, MAX_STEP);
        if (asked > 0) break;
      }
      expect(isPausing(crowd, 0)).toBe(true);
      expect(restingOn(crowd, 0)).toBe(pose);
      const left = pauseLeft(crowd, 0);
      expect(left).toBeGreaterThan(0);
      expect(left).toBeLessThanOrEqual(PAUSE.seconds);
      for (let step = 0; step < 10; step++) stepCrowd(crowd, MAX_STEP);
      expect(pauseLeft(crowd, 0)).toBeCloseTo(left - 10 * MAX_STEP, 4);
      for (let step = 0; step < 100; step++) stepCrowd(crowd, MAX_STEP);
      expect(isPausing(crowd, 0)).toBe(false);
      expect(restingOn(crowd, 0)).toBe(RESTING.none);
    },
  );

  // Paused once per person, at the first node they reach, so a twin's own record can match.
  const oncePerPerson = (paused: Set<number>) => (person: number) => {
    if (paused.has(person)) return null;
    paused.add(person);
    return PAUSE;
  };

  it('carries a crowd restored mid-pause on as the saved one goes on', () => {
    const paused = new Set<number>();
    const options = { network: benchedStreet(), count: 20, variants: 2, seed: 53 };
    const saved = createCrowd({ ...options, pausesAt: oncePerPerson(paused) });
    let posing = -1;
    while (posing < 0) {
      stepCrowd(saved, MAX_STEP);
      for (let i = 0; i < saved.count && posing < 0; i++) {
        if (restingOn(saved, i) === DRAWN_POSE.photo) posing = i;
      }
    }
    const twin = restoreCrowd(
      createCrowd({ ...options, pausesAt: oncePerPerson(new Set(paused)) }),
      snapshotCrowd(saved),
    );
    expect(restingOn(twin, posing)).toBe(DRAWN_POSE.photo);
    for (let step = 0; step < 900; step++) {
      stepCrowd(saved, MAX_STEP);
      stepCrowd(twin, MAX_STEP);
    }
    expect(snapshotCrowd(twin)).toEqual(snapshotCrowd(saved));
  });

  it('walks a person paused during an edit to the nearest node, no longer posing', () => {
    const crowd = createCrowd({
      network: benchedStreet(),
      count: 1,
      variants: 1,
      seed: 54,
      pausesAt: oncePerPerson(new Set()),
    });
    while (restingOn(crowd, 0) !== DRAWN_POSE.photo) stepCrowd(crowd, MAX_STEP);
    const reseated = reseatCrowd(crowd, benchedStreet());
    expect(restingOn(reseated, 0)).toBe(RESTING.none);
    expect(reseated.lane[0]).toBe(LANE.paved);
  });
});

const untilPosing = (crowd: Crowd): number => {
  for (let step = 0; step < 6000; step++) {
    stepCrowd(crowd, MAX_STEP);
    for (let i = 0; i < crowd.count; i++) {
      if (crowd.node[i] !== -1 && restingOn(crowd, i) === DRAWN_POSE.photo) return i;
    }
  }
  throw new Error('nobody paused on the sand');
};

describe('pausing for a photo on the sand', () => {
  const PAUSE: Pause = { seconds: 6, heading: 1, pose: DRAWN_POSE.photo };
  const shore = shoreFor({
    tilesX: 20,
    tilesZ: 20,
    shore: { inset: 1, beach: 6, wave: 0, seed: 1 },
  });
  const beach = (): WalkNetwork =>
    walkNetworkFor({ paved: boardwalk(8), levelOf: FLAT, shore, tilesX: 20 });
  const FIRST = { x: 6.5 * TILE_VOXELS, z: 14.5 * TILE_VOXELS };
  const SECOND = { x: 3.5 * TILE_VOXELS, z: 13.5 * TILE_VOXELS };

  // Out from a gate, a second leg, then back to the gate: every sand leg a beach guest walks.
  const errands = (
    network: WalkNetwork,
    options: {
      seed: number;
      count: number;
      pausesAt?: (person: number, node: number) => Pause | null;
    },
  ) => {
    const legs = new Map<number, number>();
    const asked: number[] = [];
    let crowd: Crowd | null = null;
    crowd = createCrowd({
      network,
      variants: 2,
      roamsBeach: false,
      ...options,
      routeOf: (person, at) => {
        if (at !== ON_SAND && !network.nodes[at]!.gate) return -1;
        if (at === ON_SAND) asked.push(person);
        const leg = legs.get(person) ?? 0;
        legs.set(person, (leg + 1) % 3);
        if (leg === 0) walkSandTo(crowd!, person, FIRST.x, FIRST.z);
        else if (leg === 1) walkSandTo(crowd!, person, SECOND.x, SECOND.z);
        else releaseTo(crowd!, person, network.gates[0]!);
        return -1;
      },
    });
    return { crowd, asked, legs };
  };

  const onSand = (crowd: Crowd) => (person: number, node: number) =>
    node === ON_SAND && crowd.node[person] !== -1 ? PAUSE : null;

  it('replays exactly as a beach crowd without the option while it never pauses anybody', () => {
    const plain = errands(beach(), { seed: 61, count: 20 });
    const asked = errands(beach(), { seed: 61, count: 20, pausesAt: () => null });
    for (let step = 0; step < 4000; step++) {
      stepCrowd(plain.crowd, MAX_STEP);
      stepCrowd(asked.crowd, MAX_STEP);
    }
    expect(plain.asked.length, 'nobody walked the sand').toBeGreaterThan(10);
    expect(snapshotCrowd(asked.crowd)).toEqual(snapshotCrowd(plain.crowd));
  });

  it('stands a person at the end of a sand leg for the pause, then asks the router as before', () => {
    let paused = 0;
    let drawn = 0;
    const network = beach();
    const holder: { crowd: Crowd | null } = { crowd: null };
    const walked = errands(network, {
      seed: 62,
      count: 1,
      pausesAt: (_, node) => {
        if (node !== ON_SAND || paused > 0) return null;
        paused++;
        drawn = holder.crowd!.random.state();
        return PAUSE;
      },
    });
    holder.crowd = walked.crowd;
    const { crowd, asked, legs } = walked;
    legs.set(0, 1);
    const gate = network.nodes[network.gates[0]!]!;
    holdAt(crowd, 0, gate.x, gate.y, gate.z, 0);
    walkSandTo(crowd, 0, FIRST.x, FIRST.z);
    for (
      let step = 0;
      step < 600 && asked.length === 0 && crowd.holdPose[0] !== DRAWN_POSE.photo;
      step++
    ) {
      stepCrowd(crowd, MAX_STEP);
    }
    expect(paused).toBe(1);
    expect(crowd.random.state()).toBe(drawn);
    expect(asked).toHaveLength(0);
    expect(crowd.heading[0]).toBeCloseTo(PAUSE.heading);
    expect(restingOn(crowd, 0)).toBe(DRAWN_POSE.photo);
    const at = [crowd.x[0], crowd.z[0]];
    expect(Math.hypot(at[0]! - FIRST.x, at[1]! - FIRST.z)).toBeLessThan(1);
    for (let step = 0; step < 55; step++) stepCrowd(crowd, MAX_STEP);
    expect([crowd.x[0], crowd.z[0]]).toEqual(at);
    expect(asked).toHaveLength(0);
    for (let step = 0; step < 20; step++) stepCrowd(crowd, MAX_STEP);
    expect(asked).toEqual([0]);
    expect(restingOn(crowd, 0)).toBe(RESTING.none);
    expect(crowd.lane[0]).toBe(LANE.sand);
    expect(isRoaming(crowd, 0)).toBe(false);
  });

  it('carries a crowd restored mid-pause on the sand on as the saved one goes on', () => {
    const network = beach();
    const holder: { crowd: Crowd | null } = { crowd: null };
    const pausesAt = (person: number, node: number) => onSand(holder.crowd!)(person, node);
    const saved = errands(network, { seed: 63, count: 12, pausesAt });
    holder.crowd = saved.crowd;
    const posing = untilPosing(saved.crowd);
    expect(saved.crowd.toX[posing]).toBe(saved.crowd.fromX[posing]);
    const twinHolder: { crowd: Crowd | null } = { crowd: null };
    const twin = errands(beach(), {
      seed: 63,
      count: 12,
      pausesAt: (person, node) => onSand(twinHolder.crowd!)(person, node),
    });
    for (const [person, leg] of saved.legs) twin.legs.set(person, leg);
    const restored = restoreCrowd(twin.crowd, snapshotCrowd(saved.crowd));
    twinHolder.crowd = restored;
    expect(restingOn(restored, posing)).toBe(DRAWN_POSE.photo);
    for (let step = 0; step < 900; step++) {
      stepCrowd(saved.crowd, MAX_STEP);
      stepCrowd(restored, MAX_STEP);
    }
    expect(snapshotCrowd(restored)).toEqual(snapshotCrowd(saved.crowd));
  });

  it('leaves a person paused on the sand during an edit on the sand, no longer posing', () => {
    const holder: { crowd: Crowd | null } = { crowd: null };
    const walked = errands(beach(), {
      seed: 64,
      count: 12,
      pausesAt: (person, node) => onSand(holder.crowd!)(person, node),
    });
    holder.crowd = walked.crowd;
    const posing = untilPosing(walked.crowd);
    const reseated = reseatCrowd(walked.crowd, beach());
    expect(isRoaming(reseated, posing)).toBe(true);
    expect(restingOn(reseated, posing)).toBe(RESTING.none);
    expect(reseated.lane[posing]).toBe(LANE.sand);
  });
});
