import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { WET_BAND } from '../../rendering/domain/terrainSurface';

export interface TraceTile {
  readonly tileX: number;
  readonly tileZ: number;
}

// Finer than a tile, so a path walked across the sand shows as a path and not as a row of
// trampled squares; the texture's filtering softens it further.
export const CELLS_PER_TILE = 4;
export const CELL_VOXELS = TILE_VOXELS / CELLS_PER_TILE;

// Drawing only, as the birds are: nothing in the sim or a save reads it, and a load seeds it
// from the hour. Per cell of the box round the sand, how walked over it is (0 smooth to 1
// trampled all over) and how much of the morning's raking still shows.
export interface Traces {
  readonly tiles: readonly TraceTile[];
  readonly firstX: number;
  readonly firstZ: number;
  readonly columns: number;
  readonly rows: number;
  // Per tile of the box, the index into tiles, or -1.
  readonly slotAt: Int32Array;
  readonly width: number;
  readonly height: number;
  readonly trodden: Float32Array;
  readonly stripes: Float32Array;
}

export function createTraces(tiles: readonly TraceTile[]): Traces {
  let firstX = Number.POSITIVE_INFINITY;
  let firstZ = Number.POSITIVE_INFINITY;
  let lastX = Number.NEGATIVE_INFINITY;
  let lastZ = Number.NEGATIVE_INFINITY;
  for (const tile of tiles) {
    firstX = Math.min(firstX, tile.tileX);
    firstZ = Math.min(firstZ, tile.tileZ);
    lastX = Math.max(lastX, tile.tileX);
    lastZ = Math.max(lastZ, tile.tileZ);
  }
  const none = tiles.length === 0;
  const columns = none ? 0 : lastX - firstX + 1;
  const rows = none ? 0 : lastZ - firstZ + 1;
  const slotAt = new Int32Array(columns * rows).fill(-1);
  const left = none ? 0 : firstX;
  const top = none ? 0 : firstZ;
  for (const [slot, tile] of tiles.entries()) {
    slotAt[(tile.tileZ - top) * columns + tile.tileX - left] = slot;
  }
  const width = columns * CELLS_PER_TILE;
  const height = rows * CELLS_PER_TILE;
  return {
    tiles,
    firstX: left,
    firstZ: top,
    columns,
    rows,
    slotAt,
    width,
    height,
    trodden: new Float32Array(width * height),
    stripes: new Float32Array(width * height),
  };
}

export function slotOfTile(traces: Traces, tileX: number, tileZ: number): number {
  const column = tileX - traces.firstX;
  const row = tileZ - traces.firstZ;
  if (column < 0 || column >= traces.columns || row < 0 || row >= traces.rows) return -1;
  return traces.slotAt[row * traces.columns + column]!;
}

// The cell a point lies in, or -1 off the open sand.
export function cellAt(traces: Traces, x: number, z: number): number {
  const tileX = Math.floor(x / TILE_VOXELS);
  const tileZ = Math.floor(z / TILE_VOXELS);
  if (slotOfTile(traces, tileX, tileZ) < 0) return -1;
  const column = Math.floor(x / CELL_VOXELS) - traces.firstX * CELLS_PER_TILE;
  const row = Math.floor(z / CELL_VOXELS) - traces.firstZ * CELLS_PER_TILE;
  return row * traces.width + column;
}

// Sampled a few times a cell, so a walk across one is never missed; `amount` per voxel walked.
export function treadLine(
  traces: Traces,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  amount: number,
): void {
  const length = Math.hypot(bx - ax, bz - az);
  const samples = Math.max(1, Math.ceil(length / (CELL_VOXELS / 2)));
  const each = (amount * length) / samples;
  for (let sample = 0; sample < samples; sample++) {
    const f = (sample + 0.5) / samples;
    const cell = cellAt(traces, ax + (bx - ax) * f, az + (bz - az) * f);
    if (cell >= 0) traces.trodden[cell] = Math.min(1, traces.trodden[cell]! + each);
  }
}

// One walk across the sand leaves a faint line of prints; a few dozen beat a path.
export const TREAD_PER_VOXEL = 0.015;

// Under it somebody is standing about, or lying down, which leaves no new prints; past it they
// were moved, not walked, as a load or a long stride of the clock moves them.
const LEAST_STEP = 0.5;
const MOST_STEP = 2 * TILE_VOXELS;

export interface Treaders {
  readonly count: number;
  readonly x: ArrayLike<number>;
  readonly z: ArrayLike<number>;
  // 1 for a child, who runs about and counts twice; left out, nobody does.
  readonly child?: ArrayLike<number>;
}

// Where each person was when they last left a print; NaN for nobody yet.
export interface Footsteps {
  readonly x: Float32Array;
  readonly z: Float32Array;
}

export const createFootsteps = (capacity: number): Footsteps => ({
  x: new Float32Array(capacity).fill(Number.NaN),
  z: new Float32Array(capacity).fill(Number.NaN),
});

export function forgetFootsteps(footsteps: Footsteps): void {
  footsteps.x.fill(Number.NaN);
  footsteps.z.fill(Number.NaN);
}

// Along the line each person walked since their last print, so the prints follow where people
// actually go. Nobody hidden counts: their positions are NaN.
export function tread(traces: Traces, people: Treaders, footsteps: Footsteps): void {
  const count = Math.min(people.count, footsteps.x.length);
  for (let person = 0; person < count; person++) {
    const x = people.x[person]!;
    const z = people.z[person]!;
    const lastX = footsteps.x[person]!;
    const lastZ = footsteps.z[person]!;
    const step = Math.hypot(x - lastX, z - lastZ);
    if (step < LEAST_STEP) continue;
    if (step <= MOST_STEP) {
      const weight = people.child?.[person] === 1 ? 2 : 1;
      treadLine(traces, lastX, lastZ, x, z, TREAD_PER_VOXEL * weight);
    }
    footsteps.x[person] = x;
    footsteps.z[person] = z;
  }
}

function eachCellOf(traces: Traces, slot: number, visit: (cell: number) => void): void {
  const tile = traces.tiles[slot]!;
  const column = (tile.tileX - traces.firstX) * CELLS_PER_TILE;
  const row = (tile.tileZ - traces.firstZ) * CELLS_PER_TILE;
  for (let dz = 0; dz < CELLS_PER_TILE; dz++) {
    for (let dx = 0; dx < CELLS_PER_TILE; dx++) visit((row + dz) * traces.width + column + dx);
  }
}

export function rake(traces: Traces, slot: number): void {
  eachCellOf(traces, slot, (cell) => {
    traces.trodden[cell] = 0;
    traces.stripes[cell] = 1;
  });
}

export interface SandPoint {
  readonly x: number;
  readonly z: number;
}

// A way people take every day, for seeding: `weight` times a single trail's prints.
export interface Trail {
  readonly from: SandPoint;
  readonly to: SandPoint;
  readonly weight: number;
}

// Into the water and back is most of what a day on a lounger is.
const SWIM_WEIGHT = 0.6;

// From each pitch to the gate nearest it, and down to the water: where the paths form by the
// end of a day, the ones by the gates shared and so the most beaten.
export function trailsOf(
  pitches: readonly SandPoint[],
  gates: readonly SandPoint[],
  waterZ: (x: number) => number,
): Trail[] {
  const trails: Trail[] = [];
  for (const pitch of pitches) {
    let gate: SandPoint | null = null;
    for (const each of gates) {
      const nearer =
        !gate ||
        Math.hypot(each.x - pitch.x, each.z - pitch.z) <
          Math.hypot(gate.x - pitch.x, gate.z - pitch.z);
      if (nearer) gate = each;
    }
    if (gate) trails.push({ from: gate, to: pitch, weight: 1 });
    const water = { x: pitch.x, z: waterZ(pitch.x) - CELL_VOXELS };
    if (water.z > pitch.z) trails.push({ from: pitch, to: water, weight: SWIM_WEIGHT });
  }
  return trails;
}

// A day's worth of guests along one trail, by the end of the day.
const TRAIL_PER_VOXEL = 0.09;

// The guests are about from breakfast to dinner; a tile raked at dawn is walked over through it.
const DAY_OUT = { from: 8, to: 18 } as const;

const dayOutBy = (hour: number): number =>
  Math.min(1, Math.max(0, (hour - DAY_OUT.from) / (DAY_OUT.to - DAY_OUT.from)));

// A tile not raked yet today still has yesterday's prints; NaN for one no rake reaches.
export function seedFor(
  traces: Traces,
  hour: number,
  rakedAt: Float32Array,
  trails: readonly Trail[],
): void {
  traces.trodden.fill(0);
  traces.stripes.fill(0);
  for (const { from, to, weight } of trails) {
    treadLine(traces, from.x, from.z, to.x, to.z, TRAIL_PER_VOXEL * weight);
  }
  for (let slot = 0; slot < traces.tiles.length; slot++) {
    const at = rakedAt[slot]!;
    // False for NaN as well.
    const rakedToday = at <= hour;
    const share = rakedToday ? dayOutBy(hour) - dayOutBy(at) : 1;
    eachCellOf(traces, slot, (cell) => {
      traces.trodden[cell]! *= share;
      traces.stripes[cell] = rakedToday ? 1 : 0;
    });
  }
}

// After an edit, every tile still open keeps what was walked and raked on it; the rest stay as
// they were seeded.
export function carryTraces(from: Traces, to: Traces): void {
  for (const [slot, tile] of to.tiles.entries()) {
    const was = slotOfTile(from, tile.tileX, tile.tileZ);
    if (was < 0) continue;
    const cells: number[] = [];
    eachCellOf(from, was, (cell) => cells.push(cell));
    let index = 0;
    eachCellOf(to, slot, (cell) => {
      const old = cells[index++]!;
      to.trodden[cell] = from.trodden[old]!;
      to.stripes[cell] = from.stripes[old]!;
    });
  }
}

// Two bytes a cell, as the shader samples them: how walked over, and the stripes left.
export function packTraces(traces: Traces, into: Uint8Array): void {
  for (let cell = 0; cell < traces.trodden.length; cell++) {
    into[cell * 2] = Math.round(traces.trodden[cell]! * 255);
    into[cell * 2 + 1] = Math.round(traces.stripes[cell]! * 255);
  }
}

export interface SandRect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

// The flat part of a tile, in voxels: where water lies beside it, the wet band runs down to it
// and a flat quad would float over the slope. A corner touching water only on the diagonal
// gives up its north or south strip instead.
export function flatSandOf(
  tileX: number,
  tileZ: number,
  isWater: (tileX: number, tileZ: number) => boolean,
  out: SandRect,
): SandRect {
  const west = isWater(tileX - 1, tileZ);
  const east = isWater(tileX + 1, tileZ);
  const north = isWater(tileX, tileZ - 1);
  const south = isWater(tileX, tileZ + 1);
  const sides = !west && !east;
  const cornerNorth = sides && (isWater(tileX - 1, tileZ - 1) || isWater(tileX + 1, tileZ - 1));
  const cornerSouth = sides && (isWater(tileX - 1, tileZ + 1) || isWater(tileX + 1, tileZ + 1));
  out.x0 = tileX * TILE_VOXELS + (west ? WET_BAND : 0);
  out.x1 = (tileX + 1) * TILE_VOXELS - (east ? WET_BAND : 0);
  out.z0 = tileZ * TILE_VOXELS + (north || cornerNorth ? WET_BAND : 0);
  out.z1 = (tileZ + 1) * TILE_VOXELS - (south || cornerSouth ? WET_BAND : 0);
  return out;
}
