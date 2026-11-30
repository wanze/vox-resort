import { describe, expect, it } from 'vitest';
import type { ModelTending } from '../../../../voxel-gen/voxelgen.ts';
import type { NodeIndex } from '../../crowd/domain/nearestNode';
import type { Placement } from '../../layout/domain/resortLayout';
import {
  createGardens,
  decay,
  inGardenHours,
  meanTidiness,
  NEEDS_TENDING,
  plantingsOn,
  tend,
  tendAround,
  tendedScenery,
  tidinessByKey,
  tidinessOf,
  UNTIDY_PER_DAY,
  untidiest,
  untidiestBelow,
  type Planting,
} from './gardens';
import { TICKS_PER_DAY } from './simClock';

const planting = (key: string, work: ModelTending, tileX = 0, tileZ = 0): Planting => ({
  key,
  id: work === 'water' ? 'bed' : 'hedge',
  tileX,
  tileZ,
  tilesX: 1,
  tilesZ: 1,
  work,
  nodes: [0],
});

const placed = (id: string, tileX: number, tileZ: number): Placement =>
  ({ id, key: `${id}@${tileX},${tileZ}`, tileX, tileZ, tilesX: 1, tilesZ: 1 }) as Placement;

// A path along tileZ 0, one node a tile.
const pathAlongTheTop: NodeIndex = {
  at: (tileX, tileZ) => (tileZ === 0 && tileX >= 0 && tileX < 10 ? [tileX] : undefined),
};

const tendedOf = (id: string): ModelTending | null =>
  id === 'bed' ? 'water' : id === 'hedge' ? 'trim' : null;

describe('plantingsOn', () => {
  it('lists what the art says is tended, with the paving a gardener works it from', () => {
    const plantings = plantingsOn(
      [placed('bed', 3, 1), placed('tree', 4, 1), placed('hedge', 5, 2)],
      tendedOf,
      pathAlongTheTop,
    );
    expect(plantings.map((each) => [each.key, each.work, each.nodes])).toEqual([
      ['bed@3,1', 'water', [2, 3, 4]],
      ['hedge@5,2', 'trim', [3, 4, 5, 6, 7]],
    ]);
  });

  it('leaves out a planting out on the lawn, which nobody could reach', () => {
    expect(plantingsOn([placed('bed', 3, 5)], tendedOf, pathAlongTheTop)).toEqual([]);
  });
});

describe('decay', () => {
  it('takes four untended days from tidy to overgrown', () => {
    const gardens = createGardens([planting('a', 'trim')]);
    decay(gardens, TICKS_PER_DAY, 'clear');
    expect(gardens.tidiness[0]).toBeCloseTo(1 - UNTIDY_PER_DAY);
    for (let day = 0; day < 4; day++) decay(gardens, TICKS_PER_DAY, 'clear');
    expect(gardens.tidiness[0]).toBe(0);
  });

  it('dries a bed out faster in a heatwave and slower in the rain', () => {
    const gardens = createGardens([planting('a', 'water'), planting('b', 'water')]);
    decay(gardens, TICKS_PER_DAY, 'clear');
    const clear = 1 - gardens.tidiness[0]!;
    const hot = createGardens([planting('a', 'water')]);
    decay(hot, TICKS_PER_DAY, 'heatwave');
    const wet = createGardens([planting('a', 'water')]);
    decay(wet, TICKS_PER_DAY, 'rain');
    expect(1 - hot.tidiness[0]!).toBeGreaterThan(clear);
    expect(1 - wet.tidiness[0]!).toBeLessThan(clear);
  });

  it('grows a hedge at the same pace whatever the weather', () => {
    const hot = createGardens([planting('a', 'trim')]);
    decay(hot, TICKS_PER_DAY, 'heatwave');
    const wet = createGardens([planting('a', 'trim')]);
    decay(wet, TICKS_PER_DAY, 'rain');
    expect(hot.tidiness[0]).toBeCloseTo(wet.tidiness[0]!);
  });
});

describe('tend', () => {
  it('puts a planting right whatever state it was in', () => {
    const gardens = createGardens([planting('a', 'water'), planting('b', 'trim')]);
    decay(gardens, 3 * TICKS_PER_DAY, 'clear');
    tend(gardens, 1);
    expect(gardens.tidiness[1]).toBe(1);
    expect(gardens.tidiness[0]).toBeLessThan(1);
    tend(gardens, 7);
    expect(meanTidiness(gardens)).toBeLessThan(1);
  });
});

describe('tendAround', () => {
  const at = (key: string, work: ModelTending, nodes: readonly number[]): Planting => ({
    ...planting(key, work),
    nodes,
  });

  it('trims the whole length in reach of where they stand, and nothing else', () => {
    const gardens = createGardens([
      at('a', 'trim', [3, 4]),
      at('b', 'trim', [4]),
      at('c', 'trim', [5]),
      at('bed', 'water', [4]),
      at('theirs', 'trim', [4]),
    ]);
    gardens.tidiness.fill(0.5);
    tendAround(gardens, 0, 4, (index) => index === 4);
    expect([...gardens.tidiness]).toEqual([1, 1, 0.5, 0.5, 0.5]);
  });
});

describe('createGardens', () => {
  it('keeps a planting’s tidiness by key across an edit, and starts a new one tidy', () => {
    const before = createGardens([planting('a', 'water'), planting('b', 'trim')]);
    decay(before, 2 * TICKS_PER_DAY, 'clear');
    const after = createGardens(
      [planting('new', 'water'), planting('b', 'trim')],
      tidinessByKey(before),
    );
    expect(tidinessOf(after, 'new')).toBe(1);
    expect(tidinessOf(after, 'b')).toBeCloseTo(before.tidiness[1]!);
    expect(tidinessOf(after, 'a')).toBe(1);
  });

  it('reads anything that is not a planting as tidy', () => {
    expect(tidinessOf(createGardens([]), 'tree@1,1')).toBe(1);
    expect(meanTidiness(createGardens([]))).toBe(1);
  });
});

const anywhere = (): boolean => true;

describe('untidiest', () => {
  const gardens = createGardens([
    planting('hedge', 'trim', 0, 0),
    planting('bed', 'water', 1, 0),
    planting('far', 'water', 40, 0),
  ]);
  const here = { tileX: 0, tileZ: 0 };

  it('waters a bed before trimming a hedge about as untidy', () => {
    gardens.tidiness.set([0.5, 0.52, 0.9]);
    expect(untidiest(gardens, anywhere, here)).toBe(1);
  });

  it('trims the hedge beside them before crossing the plot to a bed a little worse', () => {
    gardens.tidiness.set([0.5, 0.9, 0.4]);
    expect(untidiest(gardens, anywhere, here)).toBe(0);
  });

  it('crosses the plot once the far bed is neglected enough', () => {
    gardens.tidiness.set([0.5, 0.9, 0.05]);
    expect(untidiest(gardens, anywhere, here)).toBe(2);
    expect(untidiest(gardens, (index) => index !== 2, here)).toBe(0);
  });

  it('leaves what is still tidy enough alone', () => {
    const tidy = createGardens([planting('a', 'water')]);
    tidy.tidiness[0] = NEEDS_TENDING;
    expect(untidiest(tidy, () => true, null)).toBe(-1);
  });
});

describe('untidiestBelow', () => {
  it('names the worst planting under the line, and none when all are above it', () => {
    const gardens = createGardens([planting('a', 'water'), planting('b', 'trim')]);
    gardens.tidiness.set([0.25, 0.1]);
    expect(untidiestBelow(gardens, 0.3)).toBe(1);
    expect(untidiestBelow(gardens, 0.05)).toBe(-1);
  });
});

describe('tendedScenery', () => {
  it('keeps a tidy planting at full strength and an overgrown one at some', () => {
    expect(tendedScenery(1)).toBe(1);
    expect(tendedScenery(0)).toBeCloseTo(0.4);
  });
});

describe('inGardenHours', () => {
  it('works the morning and the early evening, and rests through the midday heat', () => {
    expect(inGardenHours(5 * 60 + 59)).toBe(false);
    expect(inGardenHours(6 * 60)).toBe(true);
    expect(inGardenHours(12 * 60)).toBe(false);
    expect(inGardenHours(16 * 60)).toBe(true);
    expect(inGardenHours(19 * 60)).toBe(false);
    expect(inGardenHours(TICKS_PER_DAY + 7 * 60)).toBe(true);
  });
});
