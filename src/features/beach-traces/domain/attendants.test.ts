import { describe, expect, it } from 'vitest';
import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { blockedAt } from '../../crowd/domain/sandGrid';
import { walkNetworkFor, type PavedTile } from '../../crowd/domain/walkNetwork';
import { EXTRA_PROP, standing } from '../../extras/domain/extras';
import type { LevelProvider } from '../../layout/domain/elevation';
import { beachTilesOf, shoreFor, waterStartZ } from '../../layout/domain/shoreline';
import {
  CANOPY_HELD,
  furledShareAt,
  FURL_HOURS,
  OPEN_HOURS,
} from '../../rendering/domain/canopyFurl';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import {
  attendantsFor,
  blocksOf,
  furledBy,
  parasolRounds,
  planBeachDay,
  RAKE_FROM,
  rakedBetween,
  rakeLanes,
  stepAttendant,
  TILES_PER_ATTENDANT,
  type Parasol,
} from './attendants';

const FLAT: LevelProvider = () => 0;

const shore = shoreFor({
  tilesX: 30,
  tilesZ: 20,
  shore: { inset: 1, beach: 4, wave: 1, seed: 3 },
})!;

const waterZ = (tileX: number): number => waterStartZ(shore, tileX);
const tiles = beachTilesOf(shore).map(({ x, z }) => ({ tileX: x, tileZ: z }));
// Down to the back of the beach in its own column, which the wave moves.
const pathDown = (tileX: number): PavedTile[] =>
  Array.from({ length: waterZ(tileX) - 4 - 2 }, (_, index) => ({ tileX, tileZ: 2 + index, y: 0 }));

const network = walkNetworkFor({ paved: pathDown(12), levelOf: FLAT, shore, tilesX: 30 });

const parasolAt = (key: string, tileX: number, depth: number): Parasol => ({
  key,
  x: (tileX + 0.5) * TILE_VOXELS,
  z: (waterZ(tileX) - 1 - depth + 0.5) * TILE_VOXELS,
  away: { x: 1, z: 0 },
});

const parasols = [parasolAt('a', 3, 1), parasolAt('b', 20, 2), parasolAt('c', 27, 1)];

const day = planBeachDay({ tiles, waterZ, network, parasols, homes: [] });

describe('rakeLanes', () => {
  const blocks = blocksOf(tiles, attendantsFor(tiles.length));
  const lanes = rakeLanes(tiles, waterZ, blocks);

  it('has one attendant for every forty tiles of sand', () => {
    expect(tiles.length).toBeGreaterThan(TILES_PER_ATTENDANT * 2);
    expect(blocks).toHaveLength(Math.ceil(tiles.length / TILES_PER_ATTENDANT));
    expect(attendantsFor(0)).toBe(0);
    expect(attendantsFor(1)).toBe(1);
  });

  it('covers every tile once', () => {
    const covered = lanes.flatMap((lane) => lane.tiles);
    expect(covered.toSorted((a, b) => a - b)).toEqual(tiles.map((_, index) => index));
  });

  it('never gives two attendants one lane', () => {
    const owners = new Map<string, Set<number>>();
    for (const lane of lanes) {
      for (const tile of lane.tiles) {
        const { tileX } = tiles[tile]!;
        const key = `${tileX}:${lane.depth}`;
        owners.set(key, (owners.get(key) ?? new Set()).add(lane.attendant));
      }
    }
    for (const owner of owners.values()) expect(owner.size).toBe(1);
  });

  it('follows the shore, the same depth back from the water along each lane', () => {
    for (const lane of lanes) {
      for (const tile of lane.tiles) {
        const { tileX, tileZ } = tiles[tile]!;
        expect(waterZ(tileX) - 1 - tileZ).toBe(lane.depth);
      }
    }
  });
});

describe('parasolRounds', () => {
  it('deals each parasol to the attendant whose columns it is in, nearest first', () => {
    const blocks = [
      { from: 0, to: 10 },
      { from: 10, to: 30 },
    ];
    const near = parasolAt('near', 12, 0);
    const far = parasolAt('far', 25, 0);
    const west = parasolAt('west', 2, 0);
    const rounds = parasolRounds([far, west, near], blocks, [
      { x: 0, z: 0 },
      { x: 11 * TILE_VOXELS, z: 0 },
    ]);
    expect(rounds).toEqual([[1], [2, 0]]);
  });
});

describe('planBeachDay', () => {
  it('rakes every tile after the rake sets out, pushing the rake', () => {
    expect([...day.rakedAt].every((hour) => hour >= RAKE_FROM)).toBe(true);
    const at = standing();
    const first = Math.min(...day.rakedAt);
    expect(stepAttendant(day, 0, first, at) || stepAttendant(day, 1, first, at)).toBe(true);
    expect(at.prop).toBe(EXTRA_PROP.rake);
  });

  it('has nobody out before the rake or in the middle of the night', () => {
    const at = standing();
    for (let attendant = 0; attendant < day.routes.length; attendant++) {
      expect(stepAttendant(day, attendant, RAKE_FROM - 0.1, at)).toBe(false);
      expect(stepAttendant(day, attendant, 23, at)).toBe(false);
    }
  });

  it('comes down the last of the paving to the gate, and goes back up it', () => {
    const gate = network.nodes[network.gates[0]!]!;
    const rakeRoute = day.routes[0]![0]!;
    const at = standing();
    stepAttendant(day, 0, rakeRoute.hour[0]! + 1e-6, at);
    expect(Math.floor(at.x / TILE_VOXELS)).toBe(12);
    expect(Math.floor(at.z / TILE_VOXELS)).toBe(gate.tileZ - 4);
    const last = rakeRoute.count - 1;
    expect(rakeRoute.x[last]).toBeCloseTo(at.x);
    expect(rakeRoute.z[last]).toBeCloseTo(at.z);
  });

  it('visits every parasol on both rounds, reaching up at it', () => {
    const raked = Math.max(...day.rakedAt);
    expect([...day.openedAt].every((hour) => hour > RAKE_FROM && hour < OPEN_HOURS.to)).toBe(true);
    expect(Math.min(...day.openedAt)).toBeLessThan(raked + 1);
    expect([...day.furledAt].every((hour) => hour >= FURL_HOURS.from)).toBe(true);
    const visit = day.furledAt[1]!;
    const reaching = day.routes.some((_, attendant) => {
      const at = standing();
      if (!stepAttendant(day, attendant, visit, at)) return false;
      const near = Math.hypot(at.x - parasols[1]!.x, at.z - parasols[1]!.z) < 4;
      return near && at.pose === DRAWN_POSE.reach;
    });
    expect(reaching).toBe(true);
  });

  it('sets out from home early enough to rake from dawn, and walks back home after', () => {
    const home = network.nodes.findIndex((node) => node.tileZ === 2);
    const homed = planBeachDay({ tiles, waterZ, network, parasols, homes: [home] });
    const at = standing();
    for (const [attendant, trips] of homed.routes.entries()) {
      const first = trips[0]!;
      expect(first.hour[0]).toBeLessThan(RAKE_FROM);
      stepAttendant(homed, attendant, first.hour[0]! + 1e-6, at);
      expect(at.z).toBeCloseTo(network.nodes[home]!.z, 0);
      for (const trip of trips.filter((each) => each.count > 0)) {
        expect(trip.x[trip.count - 1]).toBeCloseTo(network.nodes[home]!.x);
        expect(trip.z[trip.count - 1]).toBeCloseTo(network.nodes[home]!.z);
      }
    }
    expect([...homed.rakedAt].every((hour) => hour >= RAKE_FROM)).toBe(true);
    expect([...homed.openedAt].every((hour) => hour > RAKE_FROM)).toBe(true);
    expect([...homed.furledAt].every((hour) => hour >= FURL_HOURS.from)).toBe(true);
  });

  it('is never in two places at once', () => {
    const home = network.nodes.findIndex((node) => node.tileZ === 2);
    const homed = planBeachDay({ tiles, waterZ, network, parasols, homes: [home] });
    for (const trips of homed.routes) {
      const used = trips.filter((trip) => trip.count > 1);
      for (let trip = 1; trip < used.length; trip++) {
        expect(used[trip]!.hour[0]).toBeGreaterThanOrEqual(used[trip - 1]!.hour.at(-1)!);
      }
    }
  });

  it('rakes round a shower on the sand rather than through it, and still counts its tile', () => {
    const shower = tiles.find((tile) => tile.tileX === 6 && waterZ(6) - 1 - tile.tileZ === 1)!;
    const box = {
      x: shower.tileX * TILE_VOXELS,
      z: shower.tileZ * TILE_VOXELS,
      width: 16,
      depth: 16,
    };
    const blocked = walkNetworkFor({
      paved: pathDown(12),
      levelOf: FLAT,
      shore,
      tilesX: 30,
      obstacles: [box],
    });
    const raked = planBeachDay({ tiles, waterZ, network: blocked, parasols: [], homes: [] });
    expect(raked.rakedAt[tiles.indexOf(shower)]).toBeGreaterThanOrEqual(RAKE_FROM);
    const at = standing();
    const trip = raked.routes[0]![0]!;
    for (let hour = trip.hour[0]!; hour < trip.hour.at(-1)!; hour += 0.002) {
      if (!stepAttendant(raked, 0, hour, at)) continue;
      expect(blockedAt(blocked.sand!, at.x, at.z), `at ${hour}`).toBe(false);
    }
  });

  it('plans nothing for a resort with no sand', () => {
    const none = planBeachDay({ tiles: [], waterZ, network, parasols, homes: [] });
    expect(none.routes).toEqual([]);
    expect([...none.openedAt].every(Number.isNaN)).toBe(true);
  });

  it('puts them straight on the sand when there is no paving to come by', () => {
    const bare = walkNetworkFor({ paved: [], levelOf: FLAT, shore, tilesX: 30 });
    const alone = planBeachDay({ tiles, waterZ, network: bare, parasols: [], homes: [] });
    expect([...alone.rakedAt].every((hour) => hour >= RAKE_FROM)).toBe(true);
  });
});

describe('furledBy', () => {
  it('furls a parasol when its attendant reaches it, and not before', () => {
    const visit = day.furledAt[0]!;
    expect(visit).toBeLessThan(FURL_HOURS.to);
    expect(furledBy(day, 0, visit - 0.01)).toBe(CANOPY_HELD.open);
    expect(furledBy(day, 0, visit)).toBe(CANOPY_HELD.furled);
  });

  it('opens a parasol when its attendant reaches it, before the window too, and keeps it open', () => {
    const visit = day.openedAt[2]!;
    expect(furledBy(day, 2, visit - 0.01)).not.toBe(CANOPY_HELD.open);
    expect(furledBy(day, 2, visit)).toBe(CANOPY_HELD.open);
    expect(furledBy(day, 2, (visit + OPEN_HOURS.to) / 2)).toBe(CANOPY_HELD.open);
  });

  it('opens the parasols straight after the raking, with nobody waiting about', () => {
    const at = standing();
    for (let attendant = 0; attendant < day.routes.length; attendant++) {
      const trip = day.routes[attendant]![0]!;
      for (let point = 1; point < trip.count - 1; point++) {
        const still = trip.x[point] === trip.x[point + 1] && trip.z[point] === trip.z[point + 1];
        if (!still) continue;
        stepAttendant(day, attendant, (trip.hour[point]! + trip.hour[point + 1]!) / 2, at);
        expect(at.pose).toBe(DRAWN_POSE.reach);
      }
    }
  });

  it("hands every parasol back to the clock at the end of the window, at the clock's state", () => {
    for (const [hour, share] of [
      [OPEN_HOURS.to, 0],
      [FURL_HOURS.to, 1],
    ] as const) {
      for (let parasol = 0; parasol < parasols.length; parasol++) {
        expect(furledBy(day, parasol, hour)).toBe(CANOPY_HELD.clock);
      }
      expect(furledShareAt(hour / 24)).toBe(share);
    }
  });

  it('leaves a parasol no round reaches to the clock', () => {
    const lonely = planBeachDay({ tiles: [], waterZ, network, parasols, homes: [] });
    expect(furledBy(lonely, 0, 19)).toBe(CANOPY_HELD.clock);
  });
});

describe('rakedBetween', () => {
  it('finds each tile once over consecutive spans of the morning', () => {
    const seen: number[] = [];
    for (let hour = 5; hour < 12; hour += 0.25) {
      rakedBetween(day, hour, hour + 0.25, (tile) => seen.push(tile));
    }
    expect(seen.toSorted((a, b) => a - b)).toEqual(tiles.map((_, index) => index));
  });
});
