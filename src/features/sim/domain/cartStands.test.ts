import { describe, expect, it } from 'vitest';
import { createCartPool, type CartStand } from './cartStands';

const standAt = (key: string, x: number, carts: number): CartStand => ({
  key,
  x,
  z: 0,
  bays: Array.from({ length: carts }, () => ({ x, y: 0, z: 0, heading: 0 })),
});

const spot = { x: 1, y: 0, z: 2, heading: 0, until: 100 };

describe('a cart pool', () => {
  it('lends from the nearest stand with a cart in, and none once every stand is empty', () => {
    const pool = createCartPool();
    const near = standAt('near', 0, 1);
    const far = standAt('far', 50, 1);
    expect(pool.take(1, [far, near], 5, 0)).toBe(true);
    expect(pool.freeAt(near)).toBe(0);
    expect(pool.freeAt(far)).toBe(1);
    expect(pool.take(2, [far, near], 5, 0)).toBe(true);
    expect(pool.freeAt(far)).toBe(0);
    expect(pool.take(3, [far, near], 5, 0)).toBe(false);
  });

  it('keeps a cart out while it is wheeled back or left at a door, then has it in again', () => {
    const pool = createCartPool();
    const stand = standAt('stand', 0, 2);
    pool.take(1, [stand], 0, 0);
    pool.take(2, [stand], 0, 0);
    pool.giveBack(1, 40);
    pool.park(2, spot);
    expect(pool.parked).toEqual([{ ...spot, stand: 'stand' }]);
    pool.collect(39);
    expect(pool.freeAt(stand)).toBe(0);
    pool.collect(40);
    expect(pool.freeAt(stand)).toBe(1);
    pool.collect(100);
    expect(pool.freeAt(stand)).toBe(2);
    expect(pool.parked).toEqual([]);
  });

  it('draws a cart nobody took from a stand where it is left, and counts it against none', () => {
    const pool = createCartPool();
    const stand = standAt('stand', 0, 1);
    pool.park(7, spot);
    expect(pool.parked).toHaveLength(1);
    expect(pool.freeAt(stand)).toBe(1);
  });
});
