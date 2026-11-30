import { describe, expect, it } from 'vitest';
import {
  createGardens,
  NEEDS_TENDING,
  OVERGROWN_BELOW,
  type Planting,
} from '../../sim/domain/gardens';
import { drawnIdOf, gardenLookOf, wiltOf } from './plantingLook';

describe('wiltOf', () => {
  it('keeps a bed fresh until it needs a gardener, and wilts it fully by overgrown', () => {
    expect(wiltOf(1)).toBe(0);
    expect(wiltOf(NEEDS_TENDING)).toBe(0);
    expect(wiltOf(0)).toBe(1);
    expect(wiltOf(NEEDS_TENDING / 2)).toBe(0.5);
  });

  it('moves in eighths, so an hour’s wilting seldom changes what is drawn', () => {
    expect(wiltOf(0.7)).toBe(wiltOf(0.69));
    expect((wiltOf(0.3) * 8) % 1).toBe(0);
  });
});

describe('drawnIdOf', () => {
  it('draws a hedge left too long as its overgrown piece, the same piece of the run', () => {
    expect(drawnIdOf('hedge-tee', OVERGROWN_BELOW - 0.01)).toBe('hedge-overgrown-tee');
    expect(drawnIdOf('hedge-tee', OVERGROWN_BELOW)).toBe('hedge-tee');
  });

  it('leaves anything the art draws no wild look for as it is', () => {
    expect(drawnIdOf('flowerbed', 0)).toBe('flowerbed');
  });
});

const planting = (key: string, id: string, work: Planting['work']): Planting => ({
  key,
  id,
  work,
  tileX: 0,
  tileZ: 0,
  tilesX: 1,
  tilesZ: 1,
  nodes: [],
});

describe('gardenLookOf', () => {
  it('wilts every bed, and swaps only a hedge drawn as other than it should be', () => {
    const gardens = createGardens([
      planting('bed', 'flowerbed', 'water'),
      planting('wild', 'hedge', 'trim'),
      planting('trimmed', 'hedge-end', 'trim'),
      planting('gone', 'hedge', 'trim'),
    ]);
    gardens.tidiness.set([0, 0.1, 1, 0.1]);
    const drawn = new Map([
      ['wild', 'hedge'],
      ['trimmed', 'hedge-overgrown-end'],
    ]);
    expect(gardenLookOf(gardens, (key) => drawn.get(key))).toEqual({
      wilts: [['bed', 1]],
      swaps: [
        ['wild', 'hedge-overgrown'],
        ['trimmed', 'hedge-end'],
      ],
    });
  });
});
