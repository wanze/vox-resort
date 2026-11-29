import { describe, expect, it } from 'vitest';
import { LEAF } from './models/foliage.ts';
import { ledgesOf, perchesOf, TILE_VOXELS, type PaintedVoxel } from './voxelgen.ts';

const T = TILE_VOXELS;

function model(
  fill: (x: number, y: number, z: number) => boolean,
  width: number,
  height: number,
  color = 0,
) {
  const voxels: PaintedVoxel[] = [];
  for (let y = 0; y < height; y++) {
    for (let z = 0; z < T; z++) {
      for (let x = 0; x < width; x++) if (fill(x, y, z)) voxels.push({ x, y, z, color });
    }
  }
  return { width, depth: T, height, voxels };
}

const triples = (perches: readonly number[]): number[][] =>
  Array.from({ length: perches.length / 3 }, (_, at) => perches.slice(at * 3, at * 3 + 3));

const post = (x: number, y: number, z: number): boolean =>
  y < 3 || (x >= 6 && x < 9 && z >= 6 && z < 9);

describe('perchesOf', () => {
  it('puts a bird on a flat roof, nearest the middle of each tile', () => {
    const perches = triples(perchesOf(model(() => true, 2 * T, 20)));
    expect(perches).toEqual([
      [T / 2 - 0.5, 20, T / 2 - 0.5],
      [T + T / 2 - 0.5, 20, T / 2 - 0.5],
    ]);
  });

  it('takes the ridge of a pitched roof, which is level along its length', () => {
    // Eaves at 14, rising a layer a voxel in towards a ridge along x.
    const roof = (_x: number, y: number, z: number): boolean => y < 14 + Math.min(z, T - 1 - z);
    const [perch] = triples(perchesOf(model(roof, T, 24)));
    expect(perch).toEqual([T / 2 - 0.5, 14 + T / 2 - 1, T / 2 - 0.5]);
  });

  it('keeps off a post, low ground and a canopy', () => {
    expect(perchesOf(model(post, T, 20))).toEqual([]);
    expect(perchesOf(model(() => true, T, 6))).toEqual([]);
    const roofed = model(() => true, T, 20);
    const canopy = roofed.voxels.filter((voxel) => voxel.y === 19);
    expect(perchesOf({ ...roofed, canopy: { open: canopy, furled: [] } })).toEqual([]);
  });
});

// A wall four voxels thick along x through the middle of the tile.
const wall = (_x: number, _y: number, z: number): boolean => z >= 6 && z < 10;

describe('ledgesOf', () => {
  it('puts a cat on top of a low wall', () => {
    const [ledge] = triples(ledgesOf(model(wall, T, 6)));
    expect(ledge).toEqual([T / 2 - 0.5, 6, T / 2 - 0.5]);
  });

  it('takes a roof low enough to jump to, but not a house or a kerb', () => {
    expect(ledgesOf(model(() => true, T, 14))).toHaveLength(3);
    expect(ledgesOf(model(() => true, T, 20))).toEqual([]);
    expect(ledgesOf(model(() => true, T, 2))).toEqual([]);
  });

  it('keeps off a hedge, which is leaves all along the top', () => {
    expect(ledgesOf(model(wall, T, 7, LEAF.mid))).toEqual([]);
  });
});
