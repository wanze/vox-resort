import { describe, expect, it } from 'vitest';
import { CHILD_REACH, fillShyGrid, isScared, shyGridFor, type Walkers } from './shy';

const walkers = (at: readonly [number, number][], child: readonly number[] = []): Walkers => ({
  count: at.length,
  x: Float32Array.from(at, ([x]) => x),
  z: Float32Array.from(at, ([, z]) => z),
  child: Uint8Array.from(at, (_, person) => child[person] ?? 0),
});

describe('a bird looking round', () => {
  it('is scared by somebody inside its radius, and not by somebody beyond it', () => {
    const grid = fillShyGrid(shyGridFor(4), [walkers([[100, 100]])]);
    expect(isScared(grid, 104, 100, 6)).toBe(true);
    expect(isScared(grid, 107, 100, 6)).toBe(false);
    expect(isScared(grid, 100, 93, 6)).toBe(false);
  });

  it('is scared by a child from twice as far', () => {
    const grid = fillShyGrid(shyGridFor(4), [walkers([[100, 100]], [1])]);
    expect(isScared(grid, 100 + 6 * CHILD_REACH - 0.5, 100, 6)).toBe(true);
    expect(isScared(grid, 100 + 6 * CHILD_REACH + 0.5, 100, 6)).toBe(false);
  });

  it('counts every group handed over, and nobody hidden', () => {
    const hidden = walkers([[Number.NaN, Number.NaN]]);
    const grid = fillShyGrid(shyGridFor(4), [hidden, walkers([[0, 0]]), walkers([[50, -30]])]);
    expect(isScared(grid, 51, -30, 4)).toBe(true);
    expect(isScared(grid, 1, 1, 4)).toBe(true);
    expect(isScared(grid, 25, 0, 4)).toBe(false);
  });

  it('forgets where people were on a refill', () => {
    const grid = fillShyGrid(shyGridFor(4), [walkers([[10, 10]])]);
    fillShyGrid(grid, [walkers([[80, 80]])]);
    expect(isScared(grid, 10, 10, 6)).toBe(false);
    expect(isScared(grid, 80, 80, 6)).toBe(true);
  });

  it('refills the same buffers, growing only when the people outgrow them', () => {
    const grid = shyGridFor(2);
    const { head, next } = grid;
    const refilled = fillShyGrid(grid, [walkers([[0, 0]]), walkers([[5, 5]])]);
    expect(refilled).toBe(grid);
    expect(refilled.head).toBe(head);
    expect(refilled.next).toBe(next);
    const grown = fillShyGrid(grid, [
      walkers([
        [0, 0],
        [1, 1],
        [2, 2],
      ]),
    ]);
    expect(grown).not.toBe(grid);
    expect(fillShyGrid(grown, [walkers([[0, 0]])])).toBe(grown);
  });
});

describe('a cat looking round', () => {
  it('counts a whole group from as far as its reach says', () => {
    const dogs = { ...walkers([[100, 100]]), reach: 3 };
    const grid = fillShyGrid(shyGridFor(4), [dogs]);
    expect(isScared(grid, 100 + 4 * 3 - 0.5, 100, 4)).toBe(true);
    expect(isScared(grid, 100 + 4 * 3 + 0.5, 100, 4)).toBe(false);
  });

  it('says who scared it: the one furthest inside their reach', () => {
    const grid = fillShyGrid(shyGridFor(4), [
      walkers([[103, 100]]),
      { ...walkers([[95, 100]]), reach: 3 },
    ]);
    const into = { x: 0, z: 0 };
    expect(isScared(grid, 100, 100, 4, into)).toBe(true);
    expect(into).toEqual({ x: 95, z: 100 });
  });
});
