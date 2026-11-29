import { describe, expect, it } from 'vitest';
import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { SUNRISE_TIME, SUNSET_TIME } from '../../lighting/domain/dayNight';
import type { Weather } from '../../sim/domain/weather';
import {
  createFlock,
  DAWN_DELAY,
  FRAME,
  frameOf,
  GULLS,
  isBirdDay,
  isGrounded,
  LAND_REACH,
  LEAVE_SECONDS,
  MAX_AIRBORNE,
  PIGEONS,
  settleFlock,
  SPECIES,
  STATE,
  stepFlock,
  wantedGulls,
  type Flock,
  type FlockWorld,
} from './flock';
import { SHY_EVERY } from './shy';
import { attract, NO_SPOTS, spotAt, spotsOf, type Spots } from './spots';

const row = (tiles: number, tileZ: number, y: number): Spots =>
  spotsOf(Array.from({ length: tiles }, (_, tileX) => ({ tileX, tileZ, y })));

const BEACH = row(12, 4, 1.5);
const SEA = row(12, 8, 0.1);
const PLAZAS = row(6, 0, 2);

const worldOf = (over: Partial<FlockWorld> = {}): FlockWorld => ({
  beach: BEACH,
  sea: SEA,
  plazas: PLAZAS,
  roofs: NO_SPOTS,
  day: true,
  weather: 'clear',
  fireworks: false,
  scare: () => false,
  ...over,
});

const DT = SHY_EVERY / 2;

function run(flock: Flock, world: FlockWorld, seconds: number, each?: () => void): void {
  for (let elapsed = 0; elapsed < seconds; elapsed += DT) {
    stepFlock(flock, DT, world);
    each?.();
  }
}

const present = (flock: Flock, species: number): number => {
  let count = 0;
  for (let bird = 0; bird < flock.count; bird++) {
    if (flock.species[bird] === species && flock.state[bird] !== STATE.away) count++;
  }
  return count;
};

const fullFlock = (seed = 7): Flock => createFlock({ seed, gulls: GULLS, pigeons: PIGEONS });

describe('a gull', () => {
  it('lands within the longest it stays up, and only ever stands on the beach', () => {
    const flock = createFlock({ seed: 3, gulls: 1, pigeons: 0 });
    const world = worldOf();
    let airborne = 0;
    let longest = 0;
    let landings = 0;
    run(flock, world, 600, () => {
      const state = flock.state[0]!;
      if (isGrounded(state)) {
        if (airborne > 0) landings++;
        expect(spotAt(BEACH, flock.x[0]!, flock.z[0]!)).toBeGreaterThanOrEqual(0);
        expect(flock.y[0]).toBeCloseTo(1.5);
        airborne = 0;
      } else if (state !== STATE.away) {
        airborne += DT;
        longest = Math.max(longest, airborne);
      }
    });
    expect(landings).toBeGreaterThan(3);
    expect(longest).toBeLessThan(MAX_AIRBORNE);
  });

  it('comes down near where it circles on a long beach, and spends much of its time on the sand', () => {
    const beach = row(200, 4, 1.5);
    const sea = row(200, 8, 0.1);
    const flock = createFlock({ seed: 2, gulls: GULLS, pigeons: 0 });
    const world = worldOf({ beach, sea });
    settleFlock(flock, world);
    const was = Array.from(flock.state);
    const descents: number[] = [];
    let grounded = 0;
    let about = 0;
    run(flock, world, 300, () => {
      for (let bird = 0; bird < flock.count; bird++) {
        const state = flock.state[bird]!;
        if (state === STATE.descend && was[bird] !== STATE.descend) {
          descents.push(
            Math.hypot(
              flock.targetX[bird]! - flock.x[bird]!,
              flock.targetZ[bird]! - flock.z[bird]!,
            ),
          );
        }
        if (state !== STATE.away) about++;
        if (isGrounded(state)) grounded++;
        was[bird] = state;
      }
    });
    expect(descents.length).toBeGreaterThan(30);
    // The reach, the widest circle and a tile's scatter: a gull may start down from its far side.
    for (const distance of descents) expect(distance).toBeLessThan(LAND_REACH[0]! + 40 + 10);
    expect(grounded / about).toBeGreaterThan(0.35);
  });

  it('is nowhere without a beach', () => {
    const flock = fullFlock();
    const world = worldOf({ beach: NO_SPOTS });
    expect(wantedGulls(world)).toBe(0);
    settleFlock(flock, world);
    run(flock, world, 120);
    expect(present(flock, SPECIES.gull)).toBe(0);
    expect(present(flock, SPECIES.pigeon)).toBeGreaterThan(0);
  });

  it('chooses a littered tile more than a clean one', () => {
    const beach = row(2, 4, 1.5);
    attract(beach, [{ x: TILE_VOXELS + 4, z: 4 * TILE_VOXELS + 4 }]);
    const landed = [0, 0];
    for (let seed = 1; seed <= 300; seed++) {
      const flock = createFlock({ seed, gulls: 1, pigeons: 0 });
      settleFlock(flock, worldOf({ beach }));
      const spot = spotAt(beach, flock.x[0]!, flock.z[0]!);
      if (isGrounded(flock.state[0]!)) landed[spot]!++;
    }
    expect(landed[1]!).toBeGreaterThan(landed[0]! * 2);
  });
});

describe('a grounded bird', () => {
  it('takes off the step it is scared', () => {
    const flock = fullFlock();
    const world = worldOf();
    settleFlock(flock, world);
    const standing = Array.from({ length: flock.count }, (_, bird) => bird).filter((bird) =>
      isGrounded(flock.state[bird]!),
    );
    expect(standing.length).toBeGreaterThan(0);
    stepFlock(flock, SHY_EVERY, worldOf({ scare: () => true }));
    for (const bird of standing) expect(flock.state[bird]).toBe(STATE.flee);
  });

  it('settles somewhere else after a scare by day, rather than vanishing', () => {
    const flock = createFlock({ seed: 2, gulls: 0, pigeons: 1 });
    settleFlock(flock, worldOf());
    expect(isGrounded(flock.state[0]!)).toBe(true);
    stepFlock(flock, SHY_EVERY, worldOf({ scare: () => true }));
    expect(flock.state[0]).toBe(STATE.flee);
    let landed = false;
    run(flock, worldOf(), 40, () => {
      expect(flock.state[0]).not.toBe(STATE.away);
      landed ||= isGrounded(flock.state[0]!);
    });
    expect(landed).toBe(true);
  });

  it('is scared only from its own species’ radius', () => {
    const flock = fullFlock();
    const radii = new Set<number>();
    const world = worldOf({ scare: (_x, _z, radius) => (radii.add(radius), false) });
    settleFlock(flock, world);
    stepFlock(flock, SHY_EVERY, world);
    expect([...radii].toSorted()).toEqual([4, 6]);
  });
});

describe('a bird on a roof', () => {
  // A ridge along the beach, a tile back from it, over the plazas.
  const ROOFS = spotsOf(
    Array.from({ length: 12 }, (_, tileX) => ({ tileX, tileZ: 2, y: 30 })),
    0,
  );

  function onRoofs(seconds: number, scare = false) {
    const flock = fullFlock(3);
    const world = worldOf({ roofs: ROOFS, scare: () => scare });
    settleFlock(flock, world);
    const perched = { birds: new Set<number>(), shared: 0, hops: 0 };
    run(flock, world, seconds, () => {
      const taken = new Set<string>();
      for (let bird = 0; bird < flock.count; bird++) {
        const state = flock.state[bird]!;
        if (!isGrounded(state) || spotAt(ROOFS, flock.x[bird]!, flock.z[bird]!) < 0) continue;
        if (Math.abs(flock.y[bird]! - 30) > 0.01) continue;
        perched.birds.add(bird);
        const at = `${flock.x[bird]},${flock.z[bird]}`;
        if (taken.has(at)) perched.shared++;
        taken.add(at);
        if (state === STATE.hop) perched.hops++;
      }
    });
    return perched;
  }

  it('stands on the ridge itself, one to a perch, and never hops off it', () => {
    const perched = onRoofs(300);
    expect(perched.birds.size).toBeGreaterThan(5);
    expect(perched.shared).toBe(0);
    expect(perched.hops).toBe(0);
  });

  it('is not scared by the people below', () => {
    expect(onRoofs(300, true).birds.size).toBeGreaterThan(0);
  });
});

describe('the world sending the birds away', () => {
  it('empties the flock by night within the time it takes to leave', () => {
    const flock = fullFlock();
    settleFlock(flock, worldOf());
    run(flock, worldOf(), 30);
    expect(present(flock, SPECIES.gull) + present(flock, SPECIES.pigeon)).toBeGreaterThan(0);
    run(flock, worldOf({ day: false }), LEAVE_SECONDS);
    expect(present(flock, SPECIES.gull) + present(flock, SPECIES.pigeon)).toBe(0);
  });

  it('brings them back after dawn', () => {
    const flock = fullFlock();
    run(flock, worldOf(), 90);
    expect(present(flock, SPECIES.gull)).toBe(wantedGulls(worldOf()));
  });

  it('halves the gulls in the rain, standing on the sand facing the wind, and sends the pigeons off', () => {
    const flock = fullFlock();
    settleFlock(flock, worldOf());
    const clear = present(flock, SPECIES.gull);
    const rain = worldOf({ weather: 'rain' });
    run(flock, rain, 180);
    expect(present(flock, SPECIES.gull)).toBe(Math.floor(clear / 2));
    expect(present(flock, SPECIES.pigeon)).toBe(0);
    for (let bird = 0; bird < flock.count; bird++) {
      if (flock.state[bird] === STATE.away) continue;
      expect(flock.state[bird]).toBe(STATE.stand);
      expect(Math.abs(flock.heading[bird]!)).toBeLessThan(0.05);
    }
  });

  it.each<Weather>(['storm'])('keeps every bird away in a %s', (weather) => {
    const flock = fullFlock();
    settleFlock(flock, worldOf());
    run(flock, worldOf({ weather }), LEAVE_SECONDS);
    expect(present(flock, SPECIES.gull) + present(flock, SPECIES.pigeon)).toBe(0);
  });

  it('scatters every bird the moment a show starts, and keeps them off until it ends', () => {
    const flock = fullFlock();
    settleFlock(flock, worldOf());
    stepFlock(flock, DT, worldOf({ fireworks: true }));
    for (let bird = 0; bird < flock.count; bird++) {
      expect([STATE.away, STATE.flee]).toContain(flock.state[bird]);
    }
    run(flock, worldOf({ fireworks: true }), LEAVE_SECONDS);
    expect(present(flock, SPECIES.gull) + present(flock, SPECIES.pigeon)).toBe(0);
  });

  it('keeps the birds away until half an hour after sunrise and from sunset', () => {
    expect(isBirdDay(SUNRISE_TIME)).toBe(false);
    expect(isBirdDay(SUNRISE_TIME + DAWN_DELAY + 0.001)).toBe(true);
    expect(isBirdDay(SUNSET_TIME)).toBe(false);
  });
});

describe('pigeons', () => {
  it('are nowhere without a venue that feeds', () => {
    const flock = fullFlock();
    const world = worldOf({ plazas: NO_SPOTS });
    settleFlock(flock, world);
    run(flock, world, 60);
    expect(present(flock, SPECIES.pigeon)).toBe(0);
  });

  it('stay on the plazas once landed', () => {
    const flock = createFlock({ seed: 5, gulls: 0, pigeons: 4 });
    run(flock, worldOf(), 300, () => {
      for (let bird = 0; bird < flock.count; bird++) {
        if (flock.state[bird] !== STATE.stand) continue;
        expect(flock.y[bird]).toBeCloseTo(2);
      }
    });
  });
});

describe('the flock as a whole', () => {
  it('flies the same way from the same seed', () => {
    const a = fullFlock(11);
    const b = fullFlock(11);
    run(a, worldOf(), 60);
    run(b, worldOf(), 60);
    expect(Array.from(a.x)).toEqual(Array.from(b.x));
    expect(Array.from(a.state)).toEqual(Array.from(b.state));
  });

  it('draws standing birds standing, flying ones gliding or flapping, and the away ones not at all', () => {
    const flock = fullFlock();
    run(flock, worldOf(), 120);
    const seen = new Set<number>();
    run(flock, worldOf(), 30, () => {
      for (let bird = 0; bird < flock.count; bird++) {
        const frame = frameOf(flock, bird);
        const state = flock.state[bird]!;
        if (state === STATE.away) expect(frame).toBe(-1);
        else if (isGrounded(state)) expect(frame).toBe(FRAME.stand);
        else expect([FRAME.glide, FRAME.flap]).toContain(frame);
        seen.add(frame);
      }
    });
    expect(seen).toEqual(new Set([-1, FRAME.glide, FRAME.flap, FRAME.stand]));
  });
});
