import { describe, expect, it } from 'vitest';
import { CATALOGUE_SOURCES } from './catalogue.ts';
import { buildModel } from './voxelgen.ts';

const SMOKING = CATALOGUE_SOURCES.types
  .map((type) => buildModel(type.model))
  .filter((model) => (model.smoke ?? []).length > 0);

// The flue's middle may fall between columns: the columns either side of it make up its mouth.
const mouthOf = (at: number): readonly number[] =>
  Number.isInteger(at) ? [at - 1, at] : [Math.floor(at)];

describe('the smoke the models declare', () => {
  it('comes out of the chimneys and flues that exist as art', () => {
    const ids = new Set(SMOKING.map((model) => model.id));
    for (const id of ['bakery', 'house', 'restaurant', 'snack-bar']) expect(ids).toContain(id);
  });

  it('rises from the top of a painted flue with open sky above it', () => {
    for (const { id, smoke, voxels } of SMOKING) {
      const tops = new Map<string, number>();
      for (const { x, y, z } of voxels) {
        const key = `${x},${z}`;
        tops.set(key, Math.max(tops.get(key) ?? -1, y));
      }
      for (const flue of smoke!) {
        for (const x of mouthOf(flue.x)) {
          for (const z of mouthOf(flue.z)) {
            expect(tops.get(`${x},${z}`), `${id} flue column ${x},${z}`).toBe(flue.y - 1);
          }
        }
      }
    }
  });
});
