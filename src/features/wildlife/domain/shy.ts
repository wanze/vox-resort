import { cellSlot } from '../../random/domain/hash';

// Seconds between a grounded bird's looks round, and between refills of the grid it looks in.
export const SHY_EVERY = 0.25;

// A child running at the birds is the moment: they count from this many times as far.
export const CHILD_REACH = 2;

// A gull's radius from a child, so the common case searches only the cells around a bird.
const CELL = 12;

const TABLE_SIZE = 1024;

export interface Walkers {
  readonly count: number;
  readonly x: ArrayLike<number>;
  readonly z: ArrayLike<number>;
  // 1 for a child; left out, everybody counts as grown up.
  readonly child?: ArrayLike<number>;
}

export interface ShyGrid {
  readonly head: Int32Array;
  readonly next: Int32Array;
  readonly x: Float32Array;
  readonly z: Float32Array;
  readonly reach: Uint8Array;
}

export const shyGridFor = (capacity: number): ShyGrid => ({
  head: new Int32Array(TABLE_SIZE).fill(-1),
  next: new Int32Array(capacity),
  x: new Float32Array(capacity),
  z: new Float32Array(capacity),
  reach: new Uint8Array(capacity),
});

// Cells collide in the table now and then; that only adds people the distance turns away.
const bucketOf = (cellX: number, cellZ: number): number => cellSlot(cellX, cellZ, TABLE_SIZE);

const cellOf = (at: number): number => Math.floor(at / CELL);

const totalOf = (groups: readonly Walkers[]): number =>
  groups.reduce((total, group) => total + group.count, 0);

// A new grid only when the people outgrow it; otherwise the same buffers, rewritten.
export function fillShyGrid(grid: ShyGrid, groups: readonly Walkers[]): ShyGrid {
  const total = totalOf(groups);
  const filled = total > grid.next.length ? shyGridFor(total) : grid;
  filled.head.fill(-1);
  let slot = 0;
  for (const group of groups) {
    for (let person = 0; person < group.count; person++) {
      const x = group.x[person]!;
      const z = group.z[person]!;
      // Hidden people are drawn nowhere.
      if (Number.isNaN(x) || Number.isNaN(z)) continue;
      filled.x[slot] = x;
      filled.z[slot] = z;
      filled.reach[slot] = group.child?.[person] === 1 ? CHILD_REACH : 1;
      const bucket = bucketOf(cellOf(x), cellOf(z));
      filled.next[slot] = filled.head[bucket]!;
      filled.head[bucket] = slot;
      slot++;
    }
  }
  return filled;
}

function nearIn(grid: ShyGrid, bucket: number, x: number, z: number, radius: number): boolean {
  for (let slot = grid.head[bucket]!; slot >= 0; slot = grid.next[slot]!) {
    const reach = radius * grid.reach[slot]!;
    if ((grid.x[slot]! - x) ** 2 + (grid.z[slot]! - z) ** 2 < reach * reach) return true;
  }
  return false;
}

export function isScared(grid: ShyGrid, x: number, z: number, radius: number): boolean {
  const cells = Math.ceil((radius * CHILD_REACH) / CELL);
  const cellX = cellOf(x);
  const cellZ = cellOf(z);
  for (let dz = -cells; dz <= cells; dz++) {
    for (let dx = -cells; dx <= cells; dx++) {
      if (nearIn(grid, bucketOf(cellX + dx, cellZ + dz), x, z, radius)) return true;
    }
  }
  return false;
}
