import { beforeAll, describe, expect, it } from 'vitest';
import { ORIGINAL_TYPES } from '../../catalog/domain/objectTypes';
import { layoutItemFor } from '../../build/domain/buildPlan';
import { layoutResort, streetTiles, type Placement } from './resortLayout';
import { tileKey } from './tileKey';
import {
  BOARDWALK_ID,
  BRIDGE_ID,
  BRIDGE_RAMP_ID,
  JETTY_ID,
  DERIVED_IDS,
  HEDGE_ID,
  LAMP_ID,
  PATH_ID,
  KERB_IDS,
  RAILING_ID,
  RAMP_FOOT_ID,
  RAMP_HEAD_ID,
  STAIR_RAILING_LEFT_ID,
  STAIRS_ID,
  WOODEN_IDS,
  type Plaza,
} from './resortPlan';
import { elevationFor, levelAt, maxLevelOf, raisedTilesOf } from './elevation';
import {
  beachDepthAt,
  beachTilesOf,
  shoreFor,
  terrainAt,
  waterStartZ,
  waterTilesOf,
} from './shoreline';
import { groundAt } from './ground';
import { terrainFor } from './terrain';
import { groundTakes } from './placementGround';
import { rotateExtent, ROTATIONS } from './rotation';
import {
  clampParams,
  emptyResortPlan,
  generateResort,
  landscapeOffered,
  PLOT_DENSITY,
  PLOT_TILES,
  type GeneratorType,
  type ResortParams,
} from './resortGenerator';

const STONE_OF = new Map([...WOODEN_IDS].map(([stone, wood]) => [wood, stone]));

// Wood or stone is the ground's say, not the climb's: these read only which climb was laid.
const inStone = (tile: Placement): Placement => ({ ...tile, id: STONE_OF.get(tile.id) ?? tile.id });

const TYPES: GeneratorType[] = ORIGINAL_TYPES.map((type) => ({
  id: type.id,
  category: type.category,
  tilesX: type.model.tiles.x,
  tilesZ: type.model.tiles.z,
  placement: type.model.placement,
  litters: (type.model.venue?.litter ?? 0) > 0,
  binReach: type.model.binReach,
  carts: type.model.carts?.length ?? 0,
  doorFacings: type.venue?.doors?.map((door) => door.facing) ?? [],
}));

const ITEMS = ORIGINAL_TYPES.map(layoutItemFor);

const BY_ID = new Map(TYPES.map((type) => [type.id, type]));

const footprintOf = (plot: { id: string; rotation?: 0 | 1 | 2 | 3 }) => {
  const type = BY_ID.get(plot.id)!;
  return rotateExtent(type.tilesX, type.tilesZ, plot.rotation ?? 0);
};

const params = (overrides: Partial<ResortParams> = {}): ResortParams => ({
  tilesX: 112,
  tilesZ: 100,
  density: 0.7,
  seed: 1,
  ...overrides,
});

const BIN_ID = 'litter-bin';

const count = (plan: ReturnType<typeof generateResort>, id: string) =>
  plan.plots.filter((plot) => plot.id === id).length;

const inside = (rect: Plaza, x: number, z: number) =>
  x >= rect.x0 && x <= rect.x1 && z >= rect.z0 && z <= rect.z1;

const SWEEP: ResortParams[] = [
  ...Array.from({ length: 12 }, (_, seed) => params({ seed })),
  ...[PLOT_TILES.min, 56, 80, 112, 140, 160].flatMap((size) => [
    params({ tilesX: size, tilesZ: size, seed: size }),
    params({
      tilesX: size,
      tilesZ: Math.max(PLOT_TILES.min, Math.round(size * 0.6)),
      seed: size + 1,
    }),
  ]),
  ...[200, PLOT_TILES.max].map((size) =>
    params({ tilesX: size, tilesZ: size, density: 1, seed: size }),
  ),
  ...[0.2, 0.4, 1].map((density) => params({ density, seed: 99 })),
];

const plans = new Map<ResortParams, ReturnType<typeof generateResort>>();
function planOf(set: ResortParams): ReturnType<typeof generateResort> {
  let plan = plans.get(set);
  if (!plan) {
    plan = generateResort(TYPES, set);
    plans.set(set, plan);
  }
  return plan;
}

// Grown up front under their own timeout; the largest plots take over a second each.
beforeAll(() => {
  for (const set of SWEEP) planOf(set);
}, 120_000);

describe('clampParams', () => {
  it('pulls a plot too small up to the smallest one that works', () => {
    expect(clampParams(params({ tilesX: 4, tilesZ: 4 }))).toMatchObject({
      tilesX: PLOT_TILES.min,
      tilesZ: PLOT_TILES.min,
    });
  });

  it('pulls a plot too large down to what is worth baking', () => {
    expect(clampParams(params({ tilesX: 5000, tilesZ: 5000 }))).toMatchObject({
      tilesX: PLOT_TILES.max,
      tilesZ: PLOT_TILES.max,
    });
  });

  it('keeps density in range and the seed a whole number', () => {
    expect(clampParams(params({ density: 5 })).density).toBe(PLOT_DENSITY.max);
    expect(clampParams(params({ density: -1 })).density).toBe(PLOT_DENSITY.min);
    expect(clampParams(params({ seed: -7.8 })).seed).toBe(7);
  });

  it('rounds a fractional plot size to whole tiles', () => {
    expect(clampParams(params({ tilesX: 80.6 })).tilesX).toBe(81);
  });
});

describe('generateResort', () => {
  it('is a pure function of its parameters', () => {
    expect(generateResort(TYPES, params())).toEqual(generateResort(TYPES, params()));
  });

  it('owns its whole plot, so it carries no land grid', () => {
    expect(generateResort(TYPES, params())).not.toHaveProperty('land');
  });

  it('gives a different resort for a different seed', () => {
    const one = generateResort(TYPES, params({ seed: 1 }));
    const other = generateResort(TYPES, params({ seed: 2 }));
    expect(one.plots).not.toEqual(other.plots);
  });

  it('builds more on a denser plot', () => {
    const sparse = generateResort(TYPES, params({ density: PLOT_DENSITY.min }));
    const packed = generateResort(TYPES, params({ density: PLOT_DENSITY.max }));
    // Only a quarter more: the beach and the hill ignore the density slider.
    expect(packed.plots.length).toBeGreaterThan(sparse.plots.length * 1.25);
  });

  it('builds more on a bigger plot', () => {
    const small = generateResort(TYPES, params({ tilesX: 48, tilesZ: 48 }));
    const large = generateResort(TYPES, params({ tilesX: 144, tilesZ: 144 }));
    expect(large.plots.length).toBeGreaterThan(small.plots.length);
  });

  it('never places an object the layout scatters for itself', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      for (const plot of plan.plots) {
        expect([...DERIVED_IDS]).not.toContain(plot.id);
      }
    }
  });

  it('stands the whole catalogue, at every size and density it offers', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const planted = new Set(plan.plots.map((plot) => plot.id));
      const owed = TYPES.filter((type) => !DERIVED_IDS.has(type.id) && !planted.has(type.id));
      expect({ set, missing: owed.map((type) => type.id) }).toEqual({ set, missing: [] });
      expect(plan.standsWholeCatalogue).toBe(true);
    }
  });

  it('keeps every object inside the plot, turned as it stands', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      for (const plot of plan.plots) {
        const footprint = footprintOf(plot);
        expect(plot.tileX).toBeGreaterThanOrEqual(0);
        expect(plot.tileZ).toBeGreaterThanOrEqual(0);
        expect(plot.tileX + footprint.x).toBeLessThanOrEqual(plan.tilesX);
        expect(plot.tileZ + footprint.z).toBeLessThanOrEqual(plan.tilesZ);
      }
    }
  });

  it('never overlaps two objects, turned as they stand', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const taken = new Set<string>();
      for (const plot of plan.plots) {
        const footprint = footprintOf(plot);
        for (let z = plot.tileZ; z < plot.tileZ + footprint.z; z++) {
          for (let x = plot.tileX; x < plot.tileX + footprint.x; x++) {
            expect(taken.has(tileKey(x, z))).toBe(false);
            taken.add(tileKey(x, z));
          }
        }
      }
    }
  });

  it('does not stand the whole resort facing one way', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const turns = new Set(plan.plots.map((plot) => plot.rotation ?? 0));
      expect({ set, turns: turns.size }).toEqual({ set, turns: ROTATIONS.length });
    }
  });

  it('keeps most objects square to the row they stand in', () => {
    for (const set of SWEEP) {
      const plots = planOf(set).plots;
      const square = plots.filter((plot) => (plot.rotation ?? 0) % 2 === 0).length;
      expect({ set, most: square > plots.length * 0.6 }).toEqual({ set, most: true });
    }
  });

  it('stands the gates on the plot edges, facing in, and nowhere else', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const gates = plan.plots.filter((plot) => plot.id === 'entrance');
      expect({ set, gates }).toMatchObject({
        set,
        gates: [
          { tileZ: 0, rotation: 0 },
          { tileX: 0, rotation: 1 },
          { tileX: plan.tilesX - 1, rotation: 3 },
        ],
      });
    }
  });

  it('stands luggage carts just inside the gates, and nowhere else', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const gates = plan.plots.filter((plot) => plot.id === 'entrance');
      const stands = plan.plots.filter((plot) => plot.id === 'cart-stand');
      expect({ set, stands: stands.length }).toEqual({ set, stands: gates.length });
      for (const stand of stands) {
        const near = gates.some((gate) => {
          const { x, z } = footprintOf(gate);
          const dx = Math.max(gate.tileX - stand.tileX, stand.tileX - (gate.tileX + x - 1), 0);
          const dz = Math.max(gate.tileZ - stand.tileZ, stand.tileZ - (gate.tileZ + z - 1), 0);
          return Math.max(dx, dz) <= 3;
        });
        expect({ set, stand, near }).toEqual({ set, stand, near: true });
        const front = [
          [0, 1],
          [1, 0],
          [0, -1],
          [-1, 0],
        ][stand.rotation ?? 0]!;
        const facesStreet = streetTiles(plan).some(
          (tile) => tile.x === stand.tileX + front[0]! && tile.z === stand.tileZ + front[1]!,
        );
        expect({ set, stand, facesStreet }).toEqual({ set, stand, facesStreet: true });
      }
    }
  });

  it('routes streets that stay on the plot', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      expect(() => streetTiles(plan)).not.toThrow();
      expect(streetTiles(plan).length).toBeGreaterThan(0);
    }
  });

  it('produces a plan the layout accepts, at every size, seed and density', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      expect(() => layoutResort(ITEMS, plan)).not.toThrow();
    }
  });

  it('stands a litter bin within reach of nearly every stall that sells food', () => {
    const reach = ORIGINAL_TYPES.find((type) => type.id === BIN_ID)!.model.binReach;
    for (const set of SWEEP) {
      const plan = planOf(set);
      const rectOf = (plot: (typeof plan.plots)[number]) => {
        const footprint = footprintOf(plot);
        return {
          x0: plot.tileX,
          x1: plot.tileX + footprint.x - 1,
          z0: plot.tileZ,
          z1: plot.tileZ + footprint.z - 1,
        };
      };
      const bins = plan.plots.filter((plot) => plot.id === BIN_ID).map(rectOf);
      const stalls = plan.plots.filter((plot) => BY_ID.get(plot.id)?.litters).map(rectOf);
      const binned = stalls.filter((stall) =>
        bins.some(
          (bin) =>
            Math.max(bin.x0 - stall.x1, stall.x0 - bin.x1, bin.z0 - stall.z1, stall.z0 - bin.z1) <=
            reach,
        ),
      );
      // A packed row can leave a stall with no free tile round it that blocks nobody's door.
      expect({ set, most: binned.length >= stalls.length * 0.8 }).toEqual({ set, most: true });
    }
  });

  it('lays paths, lamps and hedges out around what it generated', () => {
    const layout = layoutResort(ITEMS, generateResort(TYPES, params()));
    expect(layout.paths.length).toBeGreaterThan(0);
    expect(layout.props.some((prop) => prop.id === LAMP_ID)).toBe(true);
    expect(layout.props.some((prop) => prop.id === HEDGE_ID)).toBe(true);
  });
});

describe('the advanced settings', () => {
  const CONFIGS: ResortParams[] = [
    params({ seed: 4, config: { housing: 'mixed', villaShare: 0.3, beach: 'packed' } }),
    params({
      tilesX: 56,
      tilesZ: 56,
      seed: 56,
      config: { parkShare: 0, beach: 'quiet' },
    }),
    params({ tilesX: 160, tilesZ: 160, seed: 7, config: { parkShare: 0.4, villaShare: 0 } }),
    params({ tilesX: 240, tilesZ: 200, seed: 9, config: { parkShare: 0.4 } }),
  ];

  it('keeps every rule the default sweep holds, whatever the settings', () => {
    for (const set of CONFIGS) {
      const plan = planOf(set);
      const planted = new Set(plan.plots.map((plot) => plot.id));
      const owed = TYPES.filter((type) => !DERIVED_IDS.has(type.id) && !planted.has(type.id));
      expect({ set, missing: owed.map((type) => type.id) }).toEqual({ set, missing: [] });
      const taken = new Set<string>();
      for (const plot of plan.plots) {
        const footprint = footprintOf(plot);
        for (let z = plot.tileZ; z < plot.tileZ + footprint.z; z++) {
          for (let x = plot.tileX; x < plot.tileX + footprint.x; x++) {
            expect({ set, clash: taken.has(tileKey(x, z)) }).toEqual({ set, clash: false });
            taken.add(tileKey(x, z));
          }
        }
      }
      expect(() => layoutResort(ITEMS, plan)).not.toThrow();
    }
  }, 60_000);

  it('grows the same resort from an empty config as from the defaults', () => {
    expect(generateResort(TYPES, params({ config: {} }))).toEqual(generateResort(TYPES, params()));
  });

  it('lays out no parks at a park share of nothing', () => {
    expect(planOf(CONFIGS[1]!).parks ?? []).toEqual([]);
  });

  it('fills a packed beach fuller than a quiet one', () => {
    const quiet = generateResort(TYPES, params({ config: { beach: 'quiet' } }));
    const packed = generateResort(TYPES, params({ config: { beach: 'packed' } }));
    expect(count(packed, 'sun-lounger')).toBeGreaterThan(count(quiet, 'sun-lounger'));
  });

  it('grows parks across two districts on a large plot', () => {
    const plan = planOf(CONFIGS[3]!);
    const widths = (plan.parks ?? []).map((park) => park.x1 - park.x0 + 1);
    expect(Math.max(...widths)).toBeGreaterThan(Math.min(...widths) * 1.8);
  });
});

describe('the shore a generated plot gets', () => {
  it('cuts the sea into every plot, whatever its size', () => {
    for (const set of SWEEP) {
      const shore = shoreFor(planOf(set));
      expect({ set, sea: (shore ? waterTilesOf(shore) : []).length > 0 }).toEqual({
        set,
        sea: true,
      });
    }
  });

  it('stands nothing in the water', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const shore = shoreFor(plan)!;
      const wet = plan.plots.filter((plot) => terrainAt(shore, plot.tileX, plot.tileZ) === 'water');
      expect({ set, wet }).toEqual({ set, wet: [] });
    }
  });

  it('fills the sand with loungers and a club to walk to', () => {
    const plan = generateResort(TYPES, params({ tilesX: 112, tilesZ: 100 }));
    const shore = shoreFor(plan)!;
    const onSand = plan.plots.filter(
      (plot) => terrainAt(shore, plot.tileX, plot.tileZ) === 'beach',
    );
    expect(onSand.length).toBeGreaterThan(100);
    for (const id of ['sun-lounger', 'beach-club', 'poolside-bar']) {
      expect({ id, stood: onSand.some((plot) => plot.id === id) }).toEqual({ id, stood: true });
    }
  });

  it('lays the loungers out in three lines along the water', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const shore = shoreFor(plan)!;
      const depths = new Set(
        plan.plots
          .filter(
            (plot) =>
              plot.id === 'sun-lounger' && terrainAt(shore, plot.tileX, plot.tileZ) === 'beach',
          )
          .map((plot) => beachDepthAt(shore, plot.tileX, plot.tileZ)),
      );
      expect({ set, lines: depths.size }).toEqual({ set, lines: 3 });
      const sorted = [...depths].toSorted((a, b) => a - b);
      for (const [index, depth] of sorted.slice(1).entries()) {
        expect({ set, apart: depth - sorted[index]! >= 2 }).toEqual({ set, apart: true });
      }
    }
  });

  it('paves nothing across the beach but the piers, and steps onto its landward edge', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const shore = shoreFor(plan)!;
      const { paths } = layoutResort(ITEMS, plan);
      const onSand = paths.filter((tile) => terrainAt(shore, tile.tileX, tile.tileZ) === 'beach');
      const depthOf = (tile: { tileX: number; tileZ: number }) =>
        beachDepthAt(shore, tile.tileX, tile.tileZ);
      const piers = new Set(onSand.filter((tile) => depthOf(tile) === 0).map((tile) => tile.tileX));
      const stray = onSand.filter(
        (tile) => !piers.has(tile.tileX) && depthOf(tile) < shore.spec.beach - 2,
      );
      expect({ set, piers: piers.size > 0 && piers.size <= 2, stray }).toEqual({
        set,
        piers: true,
        stray: [],
      });
    }
  });

  it('brings a way onto the sand within half a bay of every lounger', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const shore = shoreFor(plan)!;
      const { paths } = layoutResort(ITEMS, plan);
      const ways = paths
        .filter((tile) => terrainAt(shore, tile.tileX, tile.tileZ) === 'beach')
        .map((tile) => tile.tileX);
      // 24 columns to a bay: a step down the middle of each, or a pier beside it.
      const far = plan.plots
        .filter(
          (plot) =>
            plot.id === 'sun-lounger' && terrainAt(shore, plot.tileX, plot.tileZ) === 'beach',
        )
        .filter((plot) => !ways.some((tileX) => Math.abs(tileX - plot.tileX) <= 12))
        .map((plot) => `${plot.tileX},${plot.tileZ}`);
      expect({ set, far }).toEqual({ set, far: [] });
    }
  });

  it('stands nothing anybody sleeps in on the beach itself', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const shore = shoreFor(plan)!;
      const lodging = plan.plots.filter(
        (plot) =>
          terrainAt(shore, plot.tileX, plot.tileZ) === 'beach' &&
          BY_ID.get(plot.id)!.category === 'lodging',
      );
      expect({ set, lodging }).toEqual({ set, lodging: [] });
    }
  });

  it('leaves the tideline and the lane behind the beach clear', () => {
    const plan = generateResort(TYPES, params({ tilesX: 112, tilesZ: 100 }));
    const shore = shoreFor(plan)!;
    const byId = new Map(TYPES.map((type) => [type.id, type]));
    const covered = new Set<string>();
    for (const plot of plan.plots) {
      const type = byId.get(plot.id)!;
      const footprint = rotateExtent(type.tilesX, type.tilesZ, plot.rotation ?? 0);
      for (let x = plot.tileX; x < plot.tileX + footprint.x; x++) {
        for (let z = plot.tileZ; z < plot.tileZ + footprint.z; z++) covered.add(`${x},${z}`);
      }
    }
    const reserved = beachTilesOf(shore).filter((tile) => {
      const depth = beachDepthAt(shore, tile.x, tile.z);
      return depth === 0 || depth === shore.spec.beach - 1;
    });
    expect(reserved.length).toBeGreaterThan(0);
    expect(reserved.filter((tile) => covered.has(`${tile.x},${tile.z}`))).toEqual([]);
  });

  it('paves the water with jetties, the beach with boardwalks, the steps with stairs or ramps and the rest with flagstones', () => {
    const plan = generateResort(TYPES, params({ tilesX: 112, tilesZ: 100 }));
    const shore = shoreFor(plan)!;
    const elevation = elevationFor(plan)!;
    const terrain = terrainFor(plan);
    const paths = layoutResort(ITEMS, plan).paths.map(inStone);
    const paved = new Set(paths.map((tile) => `${tile.tileX},${tile.tileZ}`));
    const heads = new Set(
      paths.filter((tile) => tile.id === RAMP_HEAD_ID).map((tile) => `${tile.tileX},${tile.tileZ}`),
    );

    expect(paths.some((tile) => tile.id === BOARDWALK_ID)).toBe(true);
    expect(paths.some((tile) => tile.id === STAIRS_ID)).toBe(true);
    expect(heads.size).toBeGreaterThan(0);
    expect(paths.some((tile) => tile.id === JETTY_ID)).toBe(true);

    for (const tile of paths) {
      const level = levelAt(elevation, tile.tileX, tile.tileZ);
      const climbs = [
        [0, -1],
        [-1, 0],
        [0, 1],
        [1, 0],
      ].some(
        ([dx, dz]) =>
          paved.has(`${tile.tileX + dx!},${tile.tileZ + dz!}`) &&
          levelAt(elevation, tile.tileX + dx!, tile.tileZ + dz!) === level + 1,
      );
      const footing = [
        [0, -1],
        [-1, 0],
        [0, 1],
        [1, 0],
      ].some(([dx, dz]) => heads.has(`${tile.tileX + dx!},${tile.tileZ + dz!}`));
      const ground = groundAt(shore, elevation, tile.tileX, tile.tileZ);
      const inland = terrain.surfaceOf(tile.tileX, tile.tileZ) === 'water' && ground !== 'water';
      const wanted = inland
        ? tile.id === BRIDGE_RAMP_ID
          ? BRIDGE_RAMP_ID
          : BRIDGE_ID
        : ground === 'water'
          ? JETTY_ID
          : climbs
            ? tile.id === RAMP_HEAD_ID
              ? RAMP_HEAD_ID
              : STAIRS_ID
            : footing && tile.id === RAMP_FOOT_ID
              ? RAMP_FOOT_ID
              : ground === 'sand'
                ? BOARDWALK_ID
                : PATH_ID;
      expect({ key: tile.key, id: tile.id }).toEqual({ key: tile.key, id: wanted });
    }
  });

  it('runs two piers out over the water, and paves nothing else wet', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const shore = shoreFor(plan)!;
      const { paths } = layoutResort(ITEMS, plan);
      const wet = paths.filter((tile) => terrainAt(shore, tile.tileX, tile.tileZ) === 'water');
      expect({ set, other: wet.filter((tile) => tile.id !== JETTY_ID) }).toEqual({
        set,
        other: [],
      });
      const columns = new Set(wet.map((tile) => tile.tileX));
      expect({ set, columns: columns.size }).toEqual({ set, columns: Math.min(2, columns.size) });
      expect(columns.size).toBeGreaterThan(0);
    }
  });

  it('stops each pier the same distance out whatever the plot is', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const shore = shoreFor(plan)!;
      const { paths } = layoutResort(ITEMS, plan);
      const wet = paths.filter((tile) => tile.id === JETTY_ID);
      for (const tile of wet) {
        const out = tile.tileZ - waterStartZ(shore, tile.tileX);
        expect({ set, x: tile.tileX, out }).toEqual({ set, x: tile.tileX, out });
        expect(out).toBeGreaterThanOrEqual(0);
        expect(out).toBeLessThan(6);
      }
    }
  });

  it('stands a lifeguard tower along the tideline, and none of them inland', () => {
    const plan = generateResort(TYPES, params({ tilesX: 112, tilesZ: 100 }));
    const shore = shoreFor(plan)!;
    const towers = plan.plots.filter((plot) => plot.id === 'lifeguard-tower');
    expect(towers.length).toBeGreaterThan(2);
    for (const tower of towers) {
      expect({
        x: tower.tileX,
        depth: beachDepthAt(shore, tower.tileX, tower.tileZ),
        rotation: tower.rotation,
      }).toEqual({ x: tower.tileX, depth: 1, rotation: 0 });
    }
  });

  it('stands every object that declares its ground on that ground, whole', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const terrain = terrainFor(plan);
      const view = {
        levelOf: terrain.levelOf,
        isSand: (x: number, z: number) => terrain.surfaceOf(x, z) === 'sand',
        isSea: terrain.isSea,
      };
      const wrong = plan.plots.filter((plot) => {
        const ground = BY_ID.get(plot.id)!.placement?.ground;
        if (!ground) return false;
        const footprint = footprintOf(plot);
        for (let x = plot.tileX; x < plot.tileX + footprint.x; x++) {
          for (let z = plot.tileZ; z < plot.tileZ + footprint.z; z++) {
            if (!groundTakes(ground, view, x, z)) return true;
          }
        }
        return false;
      });
      expect({ set, wrong }).toEqual({ set, wrong: [] });
    }
  });

  it('stands the volleyball courts and the pedalo rental in the numbers their models ask for', () => {
    const small = planOf(SWEEP.find((set) => set.tilesX === PLOT_TILES.min)!);
    const large = planOf(SWEEP.find((set) => set.tilesX === PLOT_TILES.max)!);
    expect(count(small, 'volleyball')).toBe(1);
    expect(count(large, 'volleyball')).toBe(3);
    for (const set of SWEEP) {
      const plan = planOf(set);
      expect({ set, courts: count(plan, 'volleyball') <= 3 }).toEqual({ set, courts: true });
      expect({ set, minigolf: count(plan, 'minigolf') <= 3 }).toEqual({ set, minigolf: true });
      expect({ set, rentals: count(plan, 'pedalo-rental') }).toEqual({ set, rentals: 1 });
    }
  });

  it('stands the pedalo rental beside a pier, at the water', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const shore = shoreFor(plan)!;
      const { paths } = layoutResort(ITEMS, plan);
      const piers = new Set(paths.filter((tile) => tile.id === JETTY_ID).map((tile) => tile.tileX));
      const hut = plan.plots.find((plot) => plot.id === 'pedalo-rental')!;
      expect({ set, depth: beachDepthAt(shore, hut.tileX, hut.tileZ + 1) }).toEqual({
        set,
        depth: 1,
      });
      const beside = [...piers].some((x) => Math.abs(hut.tileX - x) <= 8);
      expect({ set, beside }).toEqual({ set, beside: true });
    }
  });

  it('lays the loungers out as a grid, a lounger behind a lounger', () => {
    const plan = generateResort(TYPES, params({ tilesX: 112, tilesZ: 100 }));
    const shore = shoreFor(plan)!;
    // The beach rows only: a pool's loungers stand inland in whatever column the pool left them.
    const loungers = plan.plots.filter(
      (plot) => plot.id === 'sun-lounger' && terrainAt(shore, plot.tileX, plot.tileZ) === 'beach',
    );
    const lines = Map.groupBy(loungers, (plot) => beachDepthAt(shore, plot.tileX, plot.tileZ));
    const columns = [...lines.values()].map((line) => new Set(line.map((plot) => plot.tileX)));
    const all = new Set(loungers.map((plot) => plot.tileX));
    expect(all.size).toBeGreaterThan(3);
    // Both shore huts want the first sea lane, so the second stands in a bay and skips the set it
    // touches on its line only; a set is four columns.
    const huts = plan.plots.filter((plot) => {
      const placement = BY_ID.get(plot.id)?.placement;
      return placement?.ground === 'shore' && placement.perResort !== undefined;
    });
    const byHut = (x: number): boolean =>
      huts.some((hut) => x >= hut.tileX - 4 && x < hut.tileX + footprintOf(hut).x + 4);
    for (const x of all) {
      if (byHut(x)) continue;
      const behind = columns.filter((line) => line.has(x)).length;
      expect({ x, behind }).toEqual({ x, behind: columns.length });
      expect({ x, alone: !all.has(x - 1) && !all.has(x + 1) }).toEqual({ x, alone: true });
    }
    for (const plot of loungers) expect(plot.rotation).toBe(0);
  });

  it('lays no flight anywhere on the beach but the row it climbs off', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const shore = shoreFor(plan)!;
      const { paths } = layoutResort(ITEMS, plan);
      const wrong = paths.filter(
        (tile) =>
          tile.id === STAIRS_ID &&
          terrainAt(shore, tile.tileX, tile.tileZ) === 'beach' &&
          beachDepthAt(shore, tile.tileX, tile.tileZ) !== shore.spec.beach - 1,
      );
      expect({ set, wrong }).toEqual({ set, wrong: [] });
    }
  });
});

describe('the districts a generated plot lays out by design', () => {
  it('lays out parks with a pond, a bridge over it, trees and benches', () => {
    const plan = generateResort(TYPES, params({ tilesX: 112, tilesZ: 100 }));
    const { paths, props } = layoutResort(ITEMS, plan);
    const parks = plan.parks ?? [];
    expect(parks.length).toBeGreaterThan(1);
    for (const park of parks) {
      const ramps = paths.filter(
        (tile) => tile.id === BRIDGE_RAMP_ID && inside(park, tile.tileX, tile.tileZ),
      );
      const benches = props.filter(
        (prop) => prop.id === 'bench' && inside(park, prop.tileX, prop.tileZ),
      );
      const trees = plan.plots.filter(
        (plot) =>
          BY_ID.get(plot.id)!.category === 'grounds' && inside(park, plot.tileX, plot.tileZ),
      );
      expect({ park, ramps: ramps.length % 2 }).toEqual({ park, ramps: 0 });
      expect({ park, benches: benches.length > 0 }).toEqual({ park, benches: true });
      expect({ park, trees: trees.length > 0 }).toEqual({ park, trees: true });
    }
  });

  it('lays the parks out in more than one design, with tables, fountains and long bridges', () => {
    const inParks = (plan: ReturnType<typeof generateResort>, id: string) =>
      plan.plots.filter(
        (plot) =>
          plot.id === id && (plan.parks ?? []).some((park) => inside(park, plot.tileX, plot.tileZ)),
      ).length;
    const grown = SWEEP.map(planOf);
    expect(grown.some((plan) => inParks(plan, 'picnic-table') > 0)).toBe(true);
    expect(grown.some((plan) => inParks(plan, 'fountain') > 0)).toBe(true);
    const decks = grown.some((plan) => {
      const { paths } = layoutResort(ITEMS, plan);
      return paths.some(
        (tile) =>
          tile.id === BRIDGE_ID &&
          (plan.parks ?? []).some((park) => inside(park, tile.tileX, tile.tileZ)),
      );
    });
    expect(decks).toBe(true);
    const ponds = new Set(
      grown.flatMap((plan) =>
        (plan.parks ?? []).map(
          (park) =>
            (plan.terrain ?? []).filter((edit) => inside(park, edit.tileX, edit.tileZ)).length,
        ),
      ),
    );
    expect(ponds.size).toBeGreaterThan(3);
  });

  it('stands villas only in the numbers their model allows, and only among houses', () => {
    const cap = BY_ID.get('villa')!.placement!.perResort!;
    for (const set of SWEEP) {
      const plan = planOf(set);
      const villas = plan.plots.filter((plot) => plot.id === 'villa');
      expect({ set, capped: villas.length <= cap.max }).toEqual({ set, capped: true });
      const houses = plan.plots.filter(
        (plot) => plot.id !== 'villa' && BY_ID.get(plot.id)!.category === 'lodging',
      );
      const lonely = villas.filter(
        (villa) =>
          !houses.some(
            (house) =>
              Math.abs(house.tileX - villa.tileX) <= 16 && Math.abs(house.tileZ - villa.tileZ) <= 8,
          ),
      );
      // The one the catalogue is owed stands wherever there is room when no bench is deep enough
      // for a villa, which on the 80-tile plot left it among no houses at all.
      const owed = villas.length === cap.min ? cap.min : 0;
      expect({ set, lonely: lonely.length <= owed }).toEqual({ set, lonely: true });
    }
  });

  it('stands fountains only in plazas and parks, and loungers only on the sand or by a pool', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const shore = shoreFor(plan)!;
      const elevation = elevationFor(plan);
      const squares = [...plan.plazas, ...(plan.parks ?? [])];
      const stray = plan.plots.filter(
        (plot) =>
          plot.id === 'fountain' && !squares.some((rect) => inside(rect, plot.tileX, plot.tileZ)),
      );
      expect({ set, stray }).toEqual({ set, stray: [] });
      const pools = plan.plots.filter((plot) => plot.id === 'swimming-pool');
      const inland = plan.plots.filter(
        (plot) =>
          plot.id === 'sun-lounger' &&
          terrainAt(shore, plot.tileX, plot.tileZ) !== 'beach' &&
          levelAt(elevation, plot.tileX, plot.tileZ) === 0 &&
          !pools.some((pool) => {
            const extent = footprintOf(pool);
            return (
              plot.tileX === pool.tileX + extent.x &&
              plot.tileZ >= pool.tileZ &&
              plot.tileZ < pool.tileZ + extent.z
            );
          }),
      );
      expect({ set, inland: inland.length <= 1 }).toEqual({ set, inland: true });
    }
  });

  it('keeps the parks for plots with room to spare after the catalogue', () => {
    const small = planOf(SWEEP.find((set) => set.tilesX === PLOT_TILES.min)!);
    expect(small.standsWholeCatalogue).toBe(true);
    const large = planOf(SWEEP.find((set) => set.tilesX === PLOT_TILES.max)!);
    expect((large.parks ?? []).length).toBeGreaterThan(5);
  });

  it('stands the houses on flat ground in rows facing the streets', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const elevation = elevationFor(plan);
      const flat = plan.plots.filter(
        (plot) =>
          BY_ID.get(plot.id)!.category === 'lodging' &&
          levelAt(elevation, plot.tileX, plot.tileZ) === 0,
      );
      const square = flat.filter((plot) => (plot.rotation ?? 0) % 2 === 0);
      expect({ set, square: square.length >= flat.length * 0.9 }).toEqual({ set, square: true });
    }
  });
});

const waterOf = (plan: ReturnType<typeof emptyResortPlan>) => {
  const terrain = terrainFor(plan);
  return (plan.terrain ?? []).filter(
    (edit) => edit.surface === 'water' && !terrain.isSea(edit.tileX, edit.tileZ),
  );
};

const islandOf = (plan: ReturnType<typeof emptyResortPlan>) => {
  const terrain = terrainFor(plan);
  return (plan.terrain ?? []).filter(
    (edit) => edit.level > 0 && terrain.isSea(edit.tileX, edit.tileZ),
  );
};

const hillsOf = (plan: ReturnType<typeof emptyResortPlan>) =>
  (plan.terrain ?? []).filter(
    (edit) => edit.surface === 'grass' && edit.level > plan.elevation!.terraces.at(-1)!.level,
  );

describe('emptyResortPlan', () => {
  it('has nothing on it', () => {
    const plan = emptyResortPlan(80, 80);
    expect(plan.plots).toEqual([]);
    expect(plan.nodes).toEqual([]);
    expect(plan.edges).toEqual([]);
    expect(plan.plazas).toEqual([]);
  });

  it('does not claim to stand the catalogue, so the layout lets it be empty', () => {
    expect(emptyResortPlan(80, 80).standsWholeCatalogue).toBe(false);
    const layout = layoutResort(ITEMS, emptyResortPlan(80, 80));
    expect(layout.placements).toEqual([]);
    expect(layout.paths).toEqual([]);
    expect(layout.props).toEqual([]);
  });

  it('starts owning a block four parcels wide and five deep on a bare world', () => {
    const land = emptyResortPlan(256, 256, 1).land!;
    expect(land.parcelsX).toBe(16);
    expect(land.parcelsZ).toBe(16);
    expect(land.owned.reduce((sum, owned) => sum + owned, 0)).toBe(20);
  });

  it('keeps its size, clamped to what the generator will work at', () => {
    expect(emptyResortPlan(64, 72)).toMatchObject({ tilesX: 64, tilesZ: 72 });
    expect(emptyResortPlan(1, 1)).toMatchObject({ tilesX: PLOT_TILES.min, tilesZ: PLOT_TILES.min });
  });

  it('runs a river along the coast by default, and none when asked not to', () => {
    expect(waterOf(emptyResortPlan(112, 100, 3)).length).toBeGreaterThan(112);
    expect(waterOf(emptyResortPlan(112, 100, 3, { river: false }))).toEqual([]);
  });

  it('climbs two or three steps of sand off the beach before the grass starts', () => {
    const tops = new Set<number>();
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const plan = emptyResortPlan(112, 100, seed, { river: false, hills: false });
      const terraces = plan.elevation!.terraces;
      const sand = terraces.filter((terrace) => terrace.surface === 'sand');
      expect(sand.length === 2 || sand.length === 3).toBe(true);
      expect(terraces.at(-1)).toMatchObject({ surface: 'grass', level: sand.length + 1 });
      tops.add(sand.length);
      const terrain = terrainFor(plan);
      const shore = shoreFor(plan)!;
      for (let tileX = 0; tileX < plan.tilesX; tileX += 7) {
        const water = waterStartZ(shore, tileX);
        expect(terrain.tileAt(tileX, water - 1)).toEqual({ level: 0, surface: 'sand' });
        expect(terrain.tileAt(tileX, water - shore.spec.beach - 1)).toEqual({
          level: 1,
          surface: 'sand',
        });
        expect(terrain.tileAt(tileX, 0)).toEqual({ level: sand.length + 1, surface: 'grass' });
      }
    }
    expect(tops).toEqual(new Set([2, 3]));
  });

  it('leaves room for a ramp on every step of sand, and a shelf on top for bungalows', () => {
    for (const size of [PLOT_TILES.min, 100]) {
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        const terraces = emptyResortPlan(size, size, seed).elevation!.terraces;
        const depths = terraces
          .filter((terrace) => terrace.surface === 'sand')
          .map((terrace, index) => terraces[index + 1]!.inset - terrace.inset);
        expect({ size, seed, steps: depths.slice(0, -1).every((depth) => depth >= 3) }).toEqual({
          size,
          seed,
          steps: true,
        });
        expect({ size, seed, shelf: depths.at(-1)! >= 6 }).toEqual({ size, seed, shelf: true });
      }
    }
  });

  it('raises hills out on the grass by default, and none when asked not to', () => {
    expect(hillsOf(emptyResortPlan(112, 100, 3)).length).toBeGreaterThan(50);
    expect(hillsOf(emptyResortPlan(112, 100, 3, { hills: false }))).toEqual([]);
  });

  it('keeps the river on the level grass whether or not there are hills', () => {
    for (const hills of [true, false]) {
      const plan = emptyResortPlan(112, 100, 3, { hills });
      const levels = new Set(waterOf(plan).map((edit) => edit.level));
      const grass = plan.elevation!.terraces.at(-1)!.level;
      expect({ hills, levels: [...levels] }).toEqual({ hills, levels: [grass] });
    }
  });

  it('raises an island in the bay only when asked, deepening the bay to hold it', () => {
    const plain = emptyResortPlan(112, 100, 3);
    const isled = emptyResortPlan(112, 100, 3, { island: true });
    expect(islandOf(plain)).toEqual([]);
    expect(islandOf(isled).length).toBeGreaterThan(20);
    expect(isled.shore!.inset).toBeGreaterThan(plain.shore!.inset);
  });

  it('lays out ground the elevation and the layout accept, whatever is asked for', () => {
    for (const size of [PLOT_TILES.min, 80, 160, PLOT_TILES.max]) {
      for (const land of [
        {},
        { island: true },
        { hills: false, island: true },
        { river: false, hills: false, island: false },
      ]) {
        const plan = emptyResortPlan(size, size, size, land);
        expect(() => elevationFor(plan)).not.toThrow();
        expect(() => layoutResort(ITEMS, plan)).not.toThrow();
      }
    }
  });
});

describe('the hill a generated plot gets', () => {
  it('raises a hill behind the beach and comes back down to sea level behind it', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const elevation = elevationFor(plan);
      if (!elevation) continue;
      const levels = elevation.spec.terraces.map((terrace) => terrace.level);
      expect({ set, first: levels[0], last: levels[levels.length - 1] }).toEqual({
        set,
        first: 1,
        last: 0,
      });
      expect({ set, peak: maxLevelOf(elevation) >= 3 }).toEqual({ set, peak: true });
      const steps = levels.map((level, index) => Math.abs(level - (levels[index - 1] ?? 0)));
      expect({ set, steps: steps.every((step) => step === 1) }).toEqual({ set, steps: true });
    }
  });

  it('carries the beach up the dune and turns to grass above it', () => {
    const plan = generateResort(TYPES, params({ tilesX: 112, tilesZ: 100 }));
    const elevation = elevationFor(plan)!;
    const surfaces = elevation.spec.terraces.map((terrace) => terrace.surface);
    expect(surfaces.slice(0, 3)).toEqual(['sand', 'sand', 'sand']);
    expect(surfaces.slice(3).every((surface) => surface === 'grass')).toBe(true);
    const shore = shoreFor(plan);
    const shelf = raisedTilesOf(elevation).filter(
      (tile) => groundAt(shore, elevation, tile.x, tile.z) === 'sand',
    );
    expect(shelf.length).toBeGreaterThan(500);
  });

  it('leaves the plot too shallow for a hill flat rather than half-terraced', () => {
    const plan = generateResort(TYPES, params({ tilesX: 40, tilesZ: 40 }));
    expect(plan.elevation).toBeUndefined();
    expect(layoutResort(ITEMS, plan).paths.some((tile) => tile.id === STAIRS_ID)).toBe(false);
  });

  it('stands a neighbourhood on the hill rather than a token building', () => {
    const plan = generateResort(TYPES, params({ tilesX: 112, tilesZ: 100 }));
    const { placements } = layoutResort(ITEMS, plan);
    const raised = placements.filter((placement) => placement.y > 0);
    expect(raised.length).toBeGreaterThan(20);
    expect(new Set(raised.map((placement) => placement.id)).size).toBeGreaterThan(3);
  });

  it('puts the bungalows on the shelf and the houses on the benches above it', () => {
    const plan = generateResort(TYPES, params({ tilesX: 112, tilesZ: 100 }));
    const elevation = elevationFor(plan)!;
    const shore = shoreFor(plan);
    const on = (id: string, surface: string): number =>
      plan.plots.filter(
        (plot) => plot.id === id && groundAt(shore, elevation, plot.tileX, plot.tileZ) === surface,
      ).length;
    // Floors, not measurements: the count is a by-product of packing and moves whenever the
    // catalogue changes.
    expect(on('bungalow', 'sand')).toBeGreaterThanOrEqual(10);
    expect(on('house', 'grass')).toBeGreaterThanOrEqual(8);
    const heights = new Set(
      plan.plots
        .filter((plot) => plot.id === 'house')
        .map((plot) => levelAt(elevation, plot.tileX, plot.tileZ)),
    );
    expect(heights.size).toBeGreaterThanOrEqual(4);
  });

  it('stands every bungalow on the shelf facing the sea', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const elevation = elevationFor(plan);
      if (!elevation) continue;
      const turned = plan.plots.filter(
        (plot) =>
          plot.id === 'bungalow' &&
          levelAt(elevation, plot.tileX, plot.tileZ) > 0 &&
          (plot.rotation ?? 0) !== 0,
      );
      expect({ set, turned }).toEqual({ set, turned: [] });
    }
  });

  it('never turns a whole cross street into one long staircase', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const { paths } = layoutResort(ITEMS, plan);
      const perRow = new Map<number, number>();
      for (const tile of paths) {
        if (tile.id !== STAIRS_ID) continue;
        perRow.set(tile.tileZ, (perRow.get(tile.tileZ) ?? 0) + 1);
      }
      const widest = Math.max(0, ...perRow.values());
      // Far above what lanes crossing a street account for, far below the wall a split street gives.
      expect({ set, widest: widest < plan.tilesX / 4 }).toEqual({ set, widest: true });
    }
  });

  it('keeps every east-west street off the hill entirely', () => {
    for (const set of SWEEP) {
      const plan = planOf(set);
      const elevation = elevationFor(plan);
      if (!elevation) continue;
      const across = plan.edges.filter((edge) => edge.from.startsWith('band'));
      const nodes = new Map(plan.nodes.map((node) => [node.id, node]));
      const raised = across.flatMap((edge) => {
        const row = nodes.get(edge.from)!.tileZ;
        return Array.from({ length: plan.tilesX }, (_, tileX) => tileX)
          .filter((tileX) => levelAt(elevation, tileX, row) > 0)
          .map((tileX) => `${tileX},${row}`);
      });
      expect({ set, raised }).toEqual({ set, raised: [] });
    }
  });

  it('climbs the hill from both sides', () => {
    const plan = generateResort(TYPES, params({ tilesX: 112, tilesZ: 100 }));
    const { paths } = layoutResort(ITEMS, plan);
    const turns = new Set(
      paths.filter((tile) => tile.id === STAIRS_ID).map((tile) => tile.rotation),
    );
    expect(turns.has(0)).toBe(true);
    expect(turns.has(2)).toBe(true);
  });

  it('runs a walk along the benches, at several heights up the hill', () => {
    const plan = generateResort(TYPES, params({ tilesX: 112, tilesZ: 100 }));
    const elevation = elevationFor(plan)!;
    const { paths } = layoutResort(ITEMS, plan);
    const perLevel = new Map<number, number>();
    for (const tile of paths) {
      const level = levelAt(elevation, tile.tileX, tile.tileZ);
      perLevel.set(level, (perLevel.get(level) ?? 0) + 1);
    }
    const walked = [...perLevel.entries()].filter(
      ([level, tiles]) => level > 0 && tiles > plan.tilesX * 0.6,
    );
    expect(walked.length).toBeGreaterThanOrEqual(4);
  });

  it('rails the walks along the top of a step and the flights between them', () => {
    const plan = generateResort(TYPES, params({ tilesX: 112, tilesZ: 100 }));
    const { rails, paths } = layoutResort(ITEMS, plan);
    const paved = new Set(paths.map((tile) => tileKey(tile.tileX, tile.tileZ)));

    expect(rails.some((rail) => rail.id === RAILING_ID)).toBe(true);
    expect(rails.some((rail) => rail.id === STAIR_RAILING_LEFT_ID)).toBe(true);
    for (const rail of rails) {
      expect({ key: rail.key, on: paved.has(tileKey(rail.tileX, rail.tileZ)) }).toEqual({
        key: rail.key,
        on: true,
      });
    }
    // A railed climb stands two balustrades, one a flank. The dune's front is railed on purpose.
    const terrain = terrainFor(plan);
    const offDune = rails.filter(
      (rail) =>
        !KERB_IDS.has(rail.id) &&
        (terrain.surfaceOf(rail.tileX, rail.tileZ) !== 'sand' ||
          terrain.levelOf(rail.tileX, rail.tileZ) !== 3),
    );
    expect(offDune.length).toBeLessThan(paths.length / 6);
  });

  it('paves the front of the dune, so a railing runs along the top of it', () => {
    for (const set of SWEEP.filter((candidate) => candidate.tilesZ >= 100)) {
      const plan = planOf(set);
      const terrain = terrainFor(plan);
      const rails = layoutResort(ITEMS, plan).rails.map(inStone);
      const columns = new Set(
        rails
          .filter(
            (rail) =>
              rail.id === RAILING_ID &&
              terrain.surfaceOf(rail.tileX, rail.tileZ) === 'sand' &&
              terrain.levelOf(rail.tileX, rail.tileZ) === 3,
          )
          .map((rail) => rail.tileX),
      );
      expect({ set, railed: columns.size > plan.tilesX * 0.6 }).toEqual({ set, railed: true });
    }
  });

  it('ramps every path that comes down the dune to the beach', () => {
    for (const seed of [1, 2, 3]) {
      const plan = generateResort(TYPES, params({ seed }));
      const terrain = terrainFor(plan);
      const paths = layoutResort(ITEMS, plan).paths.map(inStone);
      const onDune = paths.filter(
        (tile) =>
          terrain.surfaceOf(tile.tileX, tile.tileZ) === 'sand' &&
          terrain.levelOf(tile.tileX, tile.tileZ) < 3,
      );
      expect(onDune.filter((tile) => tile.id === RAMP_HEAD_ID).length).toBeGreaterThan(5);
      expect(onDune.filter((tile) => tile.id === STAIRS_ID)).toEqual([]);
    }
  });

  it('lays a flight where a path crosses a step and nowhere else', () => {
    const plan = generateResort(TYPES, params({ tilesX: 112, tilesZ: 100 }));
    const { paths } = layoutResort(ITEMS, plan);
    const stairs = paths.filter((tile) => tile.id === STAIRS_ID).length;
    expect(stairs).toBeGreaterThan(5);
    expect(stairs).toBeLessThan(paths.length / 8);
  });
});

const fnv1a = (text: string): number => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193) >>> 0;
  }
  return hash;
};

// The bins by the stalls are stood last, after everything the hash was pinned on.
const withoutNeighbourhoods = (plan: ReturnType<typeof generateResort>) => {
  const { neighbourhoods: _, ...rest } = plan;
  const plots = [...rest.plots];
  while (plots.at(-1)?.id === BIN_ID) plots.pop();
  return { ...rest, plots };
};

const inPlot = (plan: ReturnType<typeof generateResort>) =>
  (plan.terrain ?? []).filter(
    (edit) =>
      edit.tileX >= 0 && edit.tileZ >= 0 && edit.tileX < plan.tilesX && edit.tileZ < plan.tilesZ,
  );

describe('the landscape a grown resort asks for', () => {
  const LANDS = [{ river: true }, { hills: true }, { island: true }];
  const ALL = { river: true, hills: true, island: true };
  const landed = (land: ResortParams['land'], size = 160, seed = 3) =>
    planOf(params({ tilesX: size, tilesZ: size, seed, ...(land ? { land } : {}) }));
  it('leaves the ground plain unless asked', () => {
    const plain = landed(undefined);
    expect(inPlot(plain).filter((edit) => edit.surface !== 'water')).toEqual([]);
    expect(landed({ river: false, hills: false, island: false })).toEqual(plain);
  });

  it('runs a winding canal across the town, bridged by every street down the plot', () => {
    const plan = landed({ river: true });
    const terrain = terrainFor(plan);
    // West of the plot nothing but the canal is water, so its course can be read there.
    const course = Map.groupBy(
      (plan.terrain ?? []).filter((edit) => edit.surface === 'water' && edit.tileX < 0),
      (edit) => edit.tileX,
    );
    expect(course.size).toBeGreaterThan(plan.tilesX / 2);
    for (const column of course.values()) expect(column).toHaveLength(2);
    expect(new Set([...course.values()].map((column) => column[0]!.tileZ)).size).toBeGreaterThan(2);

    const inland = (tileX: number, tileZ: number): boolean =>
      terrain.surfaceOf(tileX, tileZ) === 'water' && !terrain.isSea(tileX, tileZ);
    const { paths, rails } = layoutResort(ITEMS, plan);
    const bridged = new Set(
      paths.filter((tile) => inland(tile.tileX, tile.tileZ)).map((tile) => tile.tileX),
    );
    expect(bridged.size).toBeGreaterThanOrEqual(5);
    expect(paths.some((tile) => tile.id === BRIDGE_ID || tile.id === BRIDGE_RAMP_ID)).toBe(true);
    const quays = rails.filter(
      (rail) => inland(rail.tileX, rail.tileZ - 1) || inland(rail.tileX, rail.tileZ + 1),
    );
    expect(quays.length).toBeGreaterThan(plan.tilesX);
  });

  it('raises the hills inside the blocks, never under a street', () => {
    const plan = landed({ hills: true });
    const hills = inPlot(plan).filter((edit) => edit.surface === 'grass');
    expect(hills.length).toBeGreaterThan(100);
    const streets = new Set(streetTiles(plan).map((tile) => tileKey(tile.x, tile.z)));
    for (const hill of hills) expect(streets.has(tileKey(hill.tileX, hill.tileZ))).toBe(false);
    const terrain = terrainFor(plan);
    const wooded = plan.plots.filter(
      (plot) =>
        BY_ID.get(plot.id)!.category === 'grounds' && terrain.levelOf(plot.tileX, plot.tileZ) > 0,
    );
    expect(wooded.length).toBeGreaterThan(10);
  });

  it('raises an island out in the bay, with palms on it', () => {
    const plan = landed({ island: true });
    const terrain = terrainFor(plan);
    const island = inPlot(plan).filter((edit) => terrain.isSea(edit.tileX, edit.tileZ));
    expect(island.length).toBeGreaterThan(50);
    const onIsland = plan.plots.filter((plot) => terrain.isSea(plot.tileX, plot.tileZ));
    expect(onIsland.length).toBeGreaterThan(0);
    for (const plot of onIsland) expect(['palm', 'olive', 'tikitorch']).toContain(plot.id);
  });

  it('stands the whole catalogue and lays out, with every landscape at every size', () => {
    for (const land of [...LANDS, ALL]) {
      for (const size of [PLOT_TILES.min, 80, 112, 200]) {
        const plan = landed(land, size, size);
        expect({ land, size, whole: plan.standsWholeCatalogue }).toEqual({
          land,
          size,
          whole: true,
        });
        expect(() => layoutResort(ITEMS, plan)).not.toThrow();
      }
    }
  }, 120_000);

  it('offers each option only on a plot it fits, and ignores it below', () => {
    expect(landscapeOffered(PLOT_TILES.min, PLOT_TILES.min)).toEqual({
      river: false,
      hills: false,
      island: false,
    });
    expect(landscapeOffered(72, 48)).toEqual({ river: true, hills: true, island: false });
    expect(landscapeOffered(72, 64)).toEqual({ river: true, hills: true, island: true });
    expect(landed(ALL, PLOT_TILES.min, 2)).toEqual(landed(undefined, PLOT_TILES.min, 2));
  });

  it('delivers every option it offers, from the smallest plot it offers it on', () => {
    for (const [tilesX, tilesZ] of [
      [72, 48],
      [72, 64],
      [80, 80],
      [128, 104],
    ] as const) {
      for (const land of [...LANDS, ALL]) {
        const offered = landscapeOffered(tilesX, tilesZ);
        for (const seed of [1, 2, 3]) {
          const plan = planOf(params({ tilesX, tilesZ, seed, land }));
          const terrain = terrainFor(plan);
          const edits = plan.terrain ?? [];
          const got = {
            river: edits.some((edit) => edit.surface === 'water' && edit.tileX < 0),
            hills: edits.some(
              (edit) =>
                edit.surface === 'grass' &&
                edit.tileX >= 0 &&
                !terrain.isSea(edit.tileX, edit.tileZ),
            ),
            island: edits.some((edit) => terrain.isSea(edit.tileX, edit.tileZ)),
          };
          for (const option of Object.keys(land) as (keyof typeof got)[]) {
            const at = { tilesX, tilesZ, seed, land, option };
            expect({ ...at, got: got[option] }).toEqual({ ...at, got: offered[option] });
          }
        }
      }
    }
  }, 300_000);
});

describe('the neighbourhoods a generated plot names', () => {
  // Pinned before neighbourhoods existed: naming them must not move anything else on the plot.
  it('leaves the rest of the plan exactly as it was', () => {
    for (const [seed, hash] of [
      [1, 3386858664],
      [7, 2921893220],
    ] as const) {
      const plan = generateResort(TYPES, params({ seed }));
      expect(fnv1a(JSON.stringify(withoutNeighbourhoods(plan))), `seed ${seed}`).toBe(hash);
    }
  });

  it('names one per district, none overlapping, and holds most of what stands', () => {
    for (const seed of [1, 7]) {
      const plan = generateResort(TYPES, params({ seed }));
      const neighbourhoods = plan.neighbourhoods ?? [];
      expect(neighbourhoods.length, `seed ${seed}`).toBeGreaterThan(1);
      neighbourhoods.forEach((one, index) => {
        for (const other of neighbourhoods.slice(index + 1)) {
          const apart =
            one.x1 < other.x0 || other.x1 < one.x0 || one.z1 < other.z0 || other.z1 < one.z0;
          expect(apart, `seed ${seed}: ${JSON.stringify([one, other])}`).toBe(true);
        }
      });
      // Not every plot: the shore and the hill are filled apart from the districts, houses included.
      const housed = plan.plots.filter((plot) =>
        neighbourhoods.some((rect) => inside(rect, plot.tileX, plot.tileZ)),
      );
      expect(housed.length, `seed ${seed}`).toBeGreaterThan(plan.plots.length * 0.75);
    }
  });
});
