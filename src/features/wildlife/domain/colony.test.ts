import { describe, expect, it } from 'vitest';
import { CAT_FRAME } from '../../../../voxel-gen/props/cat.ts';
import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { SUNSET_TIME } from '../../lighting/domain/dayNight';
import {
  catFrame,
  CATS,
  claimCat,
  createColony,
  settleColony,
  shyRadiusOf,
  sittingNear,
  CAT_STATE,
  stepColony,
  strandAway,
  wantedCats,
  type Colony,
  type ColonyWorld,
  type Sighting,
} from './colony';
import { nodeIndexFor } from '../../crowd/domain/nearestNode';
import { walkNetworkFor } from '../../crowd/domain/walkNetwork';
import { createFlock, isGrounded, SPECIES, STATE as BIRD } from './flock';
import { ledgesOn } from './ledges';
import { SHY_EVERY, type Scarer } from './shy';
import { NO_SPOTS, spotsOf, type Spots } from './spots';
import { trailsTo, type Trails } from './trails';

const T = TILE_VOXELS;
const MIDNIGHT = 0;
const NOON = 0.5;
const PAVING = 2;
// A paved square of 8 by 4 tiles, the ground everywhere on it 2, nothing off it.
const SQUARE = { x: 8 * T, z: 4 * T };
const ground = (x: number, z: number): number =>
  x >= 0 && x < SQUARE.x && z >= 0 && z < SQUARE.z ? PAVING : Number.NaN;

const plazas = (): Spots =>
  spotsOf(
    Array.from({ length: 32 }, (_, at) => ({
      tileX: at % 8,
      tileZ: Math.floor(at / 8),
      y: PAVING,
    })),
  );

// A wall top just past the square's far edge, 6 above the paving.
const wall = (): Spots => spotsOf([{ tileX: 4, tileZ: 4, y: PAVING + 6, z: SQUARE.z + 4 }], 0);

const DT = SHY_EVERY / 2;

const worldOf = (over: Partial<ColonyWorld> = {}): ColonyWorld => ({
  plazas: plazas(),
  ledges: ledgesOn(NO_SPOTS, ground),
  time: MIDNIGHT,
  weather: 'clear',
  fireworks: false,
  flock: null,
  ground,
  trails: null,
  scare: () => false,
  petterAt: () => false,
  ...over,
});

function run(colony: Colony, world: ColonyWorld, seconds: number, each?: () => void): void {
  for (let elapsed = 0; elapsed < seconds; elapsed += DT) {
    stepColony(colony, DT, world);
    each?.();
  }
}

const out = (colony: Colony): number =>
  colony.state.filter((state) => state !== CAT_STATE.away).length;

function sittingAt(colony: Colony, cat: number, x: number, z: number): void {
  colony.state[cat] = CAT_STATE.sit;
  colony.timer[cat] = 1000;
  colony.x[cat] = x;
  colony.y[cat] = PAVING;
  colony.z[cat] = z;
  colony.ledge[cat] = -1;
  colony.up[cat] = 0;
}

describe('how many cats are out', () => {
  it('has the colony out at night, one cat by day, and none in a storm or a show', () => {
    const night = worldOf();
    expect(wantedCats(night)).toBeGreaterThanOrEqual(3);
    expect(wantedCats(night)).toBeLessThanOrEqual(CATS);
    expect(wantedCats(worldOf({ time: NOON }))).toBe(1);
    expect(wantedCats(worldOf({ time: SUNSET_TIME - 0.5 / 24 }))).toBe(wantedCats(night));
    expect(wantedCats(worldOf({ weather: 'storm' }))).toBe(0);
    expect(wantedCats(worldOf({ fireworks: true }))).toBe(0);
    expect(wantedCats(worldOf({ weather: 'rain' }))).toBe(Math.floor(wantedCats(night) / 2));
    expect(wantedCats(worldOf({ plazas: NO_SPOTS }))).toBe(0);
  });

  it('settles the cats wanted on a resort opened at night, standing on the paving', () => {
    const colony = createColony({ seed: 3, cats: CATS });
    const world = worldOf();
    settleColony(colony, world);
    expect(out(colony)).toBe(wantedCats(world));
    for (let cat = 0; cat < colony.count; cat++) {
      if (colony.state[cat] === CAT_STATE.away) continue;
      expect(colony.y[cat]).toBe(ground(colony.x[cat]!, colony.z[cat]!));
    }
  });

  it('sends every cat away for the fireworks', () => {
    const colony = createColony({ seed: 3, cats: CATS });
    settleColony(colony, worldOf());
    run(colony, worldOf({ fireworks: true }), 30);
    expect(out(colony)).toBe(0);
  });
});

describe('a cat about the square', () => {
  it('never steps off the ground it walks on, whatever it is doing', () => {
    const colony = createColony({ seed: 9, cats: CATS });
    const world = worldOf();
    let walked = 0;
    run(colony, world, 600, () => {
      for (let cat = 0; cat < colony.count; cat++) {
        const state = colony.state[cat]!;
        if (state !== CAT_STATE.prowl && state !== CAT_STATE.flee && state !== CAT_STATE.leave)
          continue;
        walked++;
        expect(ground(colony.x[cat]!, colony.z[cat]!)).toBe(PAVING);
      }
    });
    expect(walked).toBeGreaterThan(0);
  });

  it('runs from whoever scares it, the shy one from further than the bold one', () => {
    const colony = createColony({ seed: 4, cats: 1 });
    sittingAt(colony, 0, 4 * T, 2 * T);
    const from: Scarer = { x: 4 * T - 3, z: 2 * T };
    const world = worldOf({
      scare: (x, z, radius, into) => {
        into.x = from.x;
        into.z = from.z;
        return Math.hypot(x - from.x, z - from.z) < radius;
      },
    });
    run(colony, world, 1);
    expect(colony.state[0]).toBe(CAT_STATE.flee);
    run(colony, world, 2);
    expect(colony.x[0]).toBeGreaterThan(4 * T);
    colony.bold[0] = 0;
    const shy = shyRadiusOf(colony, 0);
    colony.bold[0] = 1;
    expect(shyRadiusOf(colony, 0)).toBeLessThan(shy);
  });

  it('jumps up onto a wall and is left alone there', () => {
    const colony = createColony({ seed: 5, cats: 1 });
    const world = worldOf({
      ledges: ledgesOn(wall(), ground),
      scare: (_x, _z, _radius, into) => {
        into.x = 0;
        into.z = 0;
        return true;
      },
    });
    sittingAt(colony, 0, 4.5 * T, 3 * T);
    let up = false;
    run(colony, world, 30, () => {
      up ||= colony.up[0] === 1;
    });
    expect(up).toBe(true);
    if (colony.up[0] === 1) expect(colony.y[0]).toBe(PAVING + 6);
  });
});

describe('a cat and a pigeon', () => {
  it('stalks a pigeon on the paving, and the pounce puts it up', () => {
    const flock = createFlock({ seed: 1, gulls: 0, pigeons: 1 });
    expect(flock.species[0]).toBe(SPECIES.pigeon);
    flock.state[0] = BIRD.stand;
    flock.timer[0] = 1000;
    flock.x[0] = 4 * T + 12;
    flock.y[0] = PAVING;
    flock.z[0] = 2 * T;
    const colony = createColony({ seed: 6, cats: 1 });
    sittingAt(colony, 0, 4 * T, 2 * T);
    const world = worldOf({ flock, time: NOON });
    const seen = new Set<number>();
    run(colony, world, 40, () => {
      seen.add(colony.state[0]!);
      if (isGrounded(flock.state[0]!)) flock.timer[0] = 1000;
    });
    expect(seen.has(CAT_STATE.stalk)).toBe(true);
    expect(seen.has(CAT_STATE.pounce)).toBe(true);
    expect(flock.state[0]).not.toBe(BIRD.stand);
  });
});

const sighting = (): Sighting => ({ cat: -1, x: 0, z: 0, bold: 0 });

describe('a guest stopping for a cat', () => {
  it('finds a sitting cat within reach, and not one already claimed', () => {
    const colony = createColony({ seed: 7, cats: 2 });
    sittingAt(colony, 0, 50, 30);
    colony.state[1] = CAT_STATE.prowl;
    expect(sittingNear(colony, 52, 30, 8, sighting())?.cat).toBe(0);
    expect(sittingNear(colony, 70, 30, 8, sighting())).toBeNull();
    claimCat(colony, 0, 52, 30, true);
    expect(sittingNear(colony, 52, 30, 8, sighting())).toBeNull();
  });

  it('comes to stand in front of a guest who bows to stroke it', () => {
    const colony = createColony({ seed: 7, cats: 1 });
    sittingAt(colony, 0, 50, 30);
    claimCat(colony, 0, 56, 30, true);
    const world = worldOf({ petterAt: (x, z) => x === 56 && z === 30 });
    run(colony, world, 3);
    expect(colony.state[0]).toBe(CAT_STATE.petted);
    expect(Math.hypot(colony.x[0]! - 56, colony.z[0]! - 30)).toBeCloseTo(2.5, 1);
    expect(catFrame(colony, 0)).toBe(CAT_FRAME.sit);
    run(colony, worldOf(), 6);
    expect(colony.state[0]).not.toBe(CAT_STATE.petted);
  });

  it('walks off, away from them, when it is a shy one', () => {
    const colony = createColony({ seed: 7, cats: 1 });
    sittingAt(colony, 0, 4 * T, 2 * T);
    claimCat(colony, 0, 4 * T - 6, 2 * T, false);
    run(colony, worldOf(), 1);
    expect(colony.state[0]).toBe(CAT_STATE.prowl);
    expect(colony.targetX[0]).toBeGreaterThan(4 * T);
  });
});

describe('the frames', () => {
  it('draws nothing for a cat away, and steps through two frames as it walks', () => {
    const colony = createColony({ seed: 8, cats: CATS });
    expect(catFrame(colony, 0)).toBe(-1);
    const frames = new Set<number>();
    run(colony, worldOf(), 120, () => {
      for (let cat = 0; cat < colony.count; cat++) frames.add(catFrame(colony, cat));
    });
    expect(frames.has(CAT_FRAME.walkA)).toBe(true);
    expect(frames.has(CAT_FRAME.walkB)).toBe(true);
    expect(frames.has(CAT_FRAME.sit)).toBe(true);
  });
});

describe('after an edit', () => {
  it('sends away a cat on a ledge or stood where there is no ground now, and keeps the rest', () => {
    const colony = createColony({ seed: 2, cats: 3 });
    sittingAt(colony, 0, 30, 30);
    sittingAt(colony, 1, 40, 30);
    colony.ledge[1] = 0;
    sittingAt(colony, 2, SQUARE.x + 20, 30);
    strandAway(colony, ground);
    expect(Array.from(colony.state)).toEqual([CAT_STATE.sit, CAT_STATE.away, CAT_STATE.away]);
  });
});

// The square paved, its gate at the corner tile (0, 0).
const GATE = { x: 0.5 * T, z: 0.5 * T };

function squareTrails(): Trails {
  const network = walkNetworkFor({
    paved: Array.from({ length: 32 }, (_, at) => ({
      tileX: at % 8,
      tileZ: Math.floor(at / 8),
      y: PAVING,
    })),
    levelOf: () => 0,
    shore: null,
    tilesX: 8,
  });
  return trailsTo(network, nodeIndexFor(network), [GATE])!;
}

const fromGate = (colony: Colony, cat: number): number =>
  Math.hypot(colony.x[cat]! - GATE.x, colony.z[cat]! - GATE.z);

describe('coming and going by a gate', () => {
  it('trots to the gate to leave, and is gone only once there', () => {
    const colony = createColony({ seed: 3, cats: 1 });
    sittingAt(colony, 0, 7.5 * T, 3.5 * T);
    const world = worldOf({ trails: squareTrails(), weather: 'storm' });
    let gone = Number.NaN;
    let left = false;
    run(colony, world, 120, () => {
      left ||= colony.state[0] === CAT_STATE.leave;
      if (colony.state[0] === CAT_STATE.away && Number.isNaN(gone)) gone = fromGate(colony, 0);
    });
    expect(left).toBe(true);
    expect(gone).toBeLessThan(1);
  });

  it('comes in at the gate and walks on to the square', () => {
    const colony = createColony({ seed: 3, cats: 1 });
    const world = worldOf({ trails: squareTrails() });
    let first = Number.NaN;
    let entering = false;
    let furthest = 0;
    run(colony, world, 60, () => {
      if (colony.state[0] !== CAT_STATE.away && Number.isNaN(first)) first = fromGate(colony, 0);
      entering ||= colony.state[0] === CAT_STATE.enter;
      furthest = Math.max(furthest, fromGate(colony, 0));
    });
    expect(first).toBeLessThan(1);
    expect(entering).toBe(true);
    expect(furthest).toBeGreaterThan(2 * T);
  });
});
