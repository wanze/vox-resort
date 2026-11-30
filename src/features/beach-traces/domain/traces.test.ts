import { describe, expect, it } from 'vitest';
import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { WET_BAND } from '../../rendering/domain/terrainSurface';
import {
  carryTraces,
  cellAt,
  CELL_VOXELS,
  CELLS_PER_TILE,
  createFootsteps,
  createTraces,
  flatSandOf,
  packTraces,
  rake,
  seedFor,
  slotOfTile,
  trailsOf,
  TREAD_PER_VOXEL,
  tread,
  treadLine,
  type SandRect,
} from './traces';

const row = (count: number, tileZ = 10) =>
  Array.from({ length: count }, (_, index) => ({ tileX: 5 + index, tileZ }));

const centre = (tile: number): number => (tile + 0.5) * TILE_VOXELS;

const walkers = (points: readonly [number, number][], child?: number[]) => ({
  count: points.length,
  x: Float32Array.from(points.map(([x]) => x)),
  z: Float32Array.from(points.map(([, z]) => z)),
  ...(child ? { child: Uint8Array.from(child) } : {}),
});

const sum = (values: Float32Array): number => values.reduce((total, value) => total + value, 0);

describe('createTraces', () => {
  it('finds each tile and each cell by where it lies, and nothing off the open sand', () => {
    const traces = createTraces([...row(3), { tileX: 6, tileZ: 12 }]);
    expect(slotOfTile(traces, 6, 10)).toBe(1);
    expect(slotOfTile(traces, 6, 12)).toBe(3);
    expect(slotOfTile(traces, 6, 11)).toBe(-1);
    expect(traces.width).toBe(3 * CELLS_PER_TILE);
    expect(cellAt(traces, 5 * TILE_VOXELS + 0.5, 10 * TILE_VOXELS + 0.5)).toBe(0);
    expect(cellAt(traces, 5 * TILE_VOXELS + CELL_VOXELS + 0.5, 10 * TILE_VOXELS + 0.5)).toBe(1);
    expect(cellAt(traces, centre(6), centre(11))).toBe(-1);
  });

  it('holds nothing for a resort with no sand', () => {
    const traces = createTraces([]);
    expect(cellAt(traces, 0, 0)).toBe(-1);
    tread(traces, walkers([[0, 0]]), createFootsteps(1));
  });
});

describe('treadLine', () => {
  it('wears the cells along the way and none beside it', () => {
    const traces = createTraces(row(3));
    const z = 10 * TILE_VOXELS + 1;
    treadLine(traces, 5 * TILE_VOXELS, z, 8 * TILE_VOXELS, z, 0.01);
    expect(sum(traces.trodden)).toBeCloseTo(0.01 * 3 * TILE_VOXELS);
    expect(traces.trodden[0]).toBeGreaterThan(0);
    expect(traces.trodden[traces.width]).toBe(0);
  });
});

describe('tread', () => {
  it('leaves prints along the way walked since the last sample, children twice as many', () => {
    const traces = createTraces(row(3));
    const steps = createFootsteps(2);
    const z = 10 * TILE_VOXELS + 1;
    const from = 5 * TILE_VOXELS + 1;
    tread(
      traces,
      walkers([
        [from, z],
        [from, z + 8],
      ]),
      steps,
    );
    expect(sum(traces.trodden)).toBe(0);
    tread(
      traces,
      walkers(
        [
          [from + 10, z],
          [from + 10, z + 8],
        ],
        [0, 1],
      ),
      steps,
    );
    expect(sum(traces.trodden)).toBeCloseTo(TREAD_PER_VOXEL * 10 * 3);
  });

  it('leaves nothing for somebody standing about, and nothing across a jump', () => {
    const traces = createTraces(row(3));
    const steps = createFootsteps(1);
    const z = 10 * TILE_VOXELS + 1;
    tread(traces, walkers([[centre(5), z]]), steps);
    tread(traces, walkers([[centre(5) + 0.2, z]]), steps);
    tread(traces, walkers([[centre(5) + 100, z]]), steps);
    expect(sum(traces.trodden)).toBe(0);
  });

  it('skips the hidden, whose positions are NaN', () => {
    const traces = createTraces(row(1));
    const steps = createFootsteps(1);
    tread(traces, walkers([[Number.NaN, Number.NaN]]), steps);
    tread(traces, walkers([[centre(5), centre(10)]]), steps);
    expect(sum(traces.trodden)).toBe(0);
  });
});

describe('rake', () => {
  it('smooths every cell of the tile and leaves stripes on it, and only on it', () => {
    const traces = createTraces(row(2));
    traces.trodden.fill(0.5);
    rake(traces, 1);
    const cells = Array.from({ length: CELLS_PER_TILE }, (_, k) => CELLS_PER_TILE + k);
    for (const cell of cells) {
      expect(traces.trodden[cell]).toBe(0);
      expect(traces.stripes[cell]).toBe(1);
    }
    expect(traces.trodden[0]).toBe(0.5);
    expect(traces.stripes[0]).toBe(0);
  });
});

describe('trailsOf', () => {
  it('runs a trail from each pitch to its nearest gate and one down to the water', () => {
    const pitch = { x: 100, z: 50 };
    const trails = trailsOf(
      [pitch],
      [
        { x: 0, z: 0 },
        { x: 90, z: 10 },
      ],
      () => 200,
    );
    expect(trails).toHaveLength(2);
    expect(trails[0]!.from).toEqual({ x: 90, z: 10 });
    expect(trails[1]!.to.z).toBeGreaterThan(pitch.z);
  });
});

describe('seedFor', () => {
  const z = 10 * TILE_VOXELS + 1;
  const trails = [{ from: { x: centre(5), z }, to: { x: centre(6), z }, weight: 1 }];

  it('grows along the trails with the hour on raked tiles, and keeps yesterday on others', () => {
    const traces = createTraces(row(2));
    const rakedAt = Float32Array.of(6, Number.NaN);
    const raked = [7, 11, 15, 19].map((hour) => {
      seedFor(traces, hour, rakedAt, trails);
      return traces.trodden[2]!;
    });
    expect(raked).toEqual(raked.toSorted((a, b) => a - b));
    expect(raked[0]).toBe(0);
    expect(raked.at(-1)).toBeGreaterThan(0);
    expect(traces.stripes[2]).toBe(1);
    expect(traces.trodden[CELLS_PER_TILE + 1]).toBeGreaterThan(0);
    expect(traces.stripes[CELLS_PER_TILE + 1]).toBe(0);
    expect(traces.trodden[traces.width * 3]).toBe(0);
  });
});

describe('carryTraces', () => {
  it('keeps what was walked on every tile that is still open sand', () => {
    const before = createTraces(row(2));
    before.trodden.fill(0.4);
    before.stripes.fill(1);
    const after = createTraces([
      { tileX: 6, tileZ: 10 },
      { tileX: 9, tileZ: 10 },
    ]);
    carryTraces(before, after);
    expect(after.trodden[0]).toBe(before.trodden[0]);
    expect(after.stripes[0]).toBe(1);
    expect(after.trodden[after.width - 1]).toBe(0);
  });
});

describe('packTraces', () => {
  it('packs the wear and the stripes into two bytes a cell', () => {
    const traces = createTraces(row(1));
    traces.trodden[0] = 1;
    traces.stripes[1] = 0.5;
    const bytes = new Uint8Array(traces.trodden.length * 2);
    packTraces(traces, bytes);
    expect([bytes[0], bytes[1], bytes[2], bytes[3]]).toEqual([255, 0, 0, 128]);
  });
});

const sea = (fromZ: number) => (_x: number, tileZ: number) => tileZ >= fromZ;
const pond = (x: number, tileZ: number) => x === 3 && tileZ === 4;

describe('flatSandOf', () => {
  const out: SandRect = { x0: 0, z0: 0, x1: 0, z1: 0 };

  it('takes the whole tile away from the water', () => {
    expect(flatSandOf(2, 3, sea(10), out)).toEqual({ x0: 32, x1: 48, z0: 48, z1: 64 });
  });

  it('leaves out the wet band on the side the water is', () => {
    expect(flatSandOf(2, 3, sea(4), out)).toEqual({ x0: 32, x1: 48, z0: 48, z1: 64 - WET_BAND });
  });

  it('gives up a strip for a corner that touches water only on the diagonal', () => {
    expect(flatSandOf(2, 3, pond, out).z1).toBe(64 - WET_BAND);
  });
});
