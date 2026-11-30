import { describe, expect, it } from 'vitest';
import type { Placement } from '../../layout/domain/resortLayout';
import { createGardens, type Planting } from '../../sim/domain/gardens';
import { sceneryAt, sceneryFieldFor } from '../../sim/domain/scenery';
import { growTheGardens, spreadScenery } from './gardening';
import type { SimState } from './simState';

const bed: Placement = {
  id: 'flowerbed',
  key: 'flowerbed@2,2',
  tileX: 2,
  tileZ: 2,
  tilesX: 1,
  tilesZ: 1,
} as Placement;

const planting: Planting = { ...bed, work: 'water', nodes: [0] };

const gardenedWith = (plantings: readonly Planting[]) => {
  const resort = {
    gardens: createGardens(plantings),
    scenery: sceneryFieldFor([], 6, 6),
    sceneryPlacements: [bed],
    plan: { tilesX: 6, tilesZ: 6 } as SimState['plan'],
  };
  spreadScenery(resort);
  return resort;
};

describe('growTheGardens', () => {
  it('wilts the beds by the hour and spreads the scenery again, a little plainer', () => {
    const resort = gardenedWith([planting]);
    const tidy = sceneryAt(resort.scenery, 2, 2);
    expect(tidy).toBeGreaterThan(0);
    growTheGardens(resort, 'heatwave');
    expect(resort.gardens.tidiness[0]).toBeLessThan(1);
    expect(sceneryAt(resort.scenery, 2, 2)).toBeLessThan(tidy);
  });

  it('leaves the scenery alone on a plot with nothing to tend', () => {
    const resort = gardenedWith([]);
    const before = resort.scenery;
    growTheGardens(resort, 'clear');
    expect(resort.scenery).toBe(before);
  });
});
