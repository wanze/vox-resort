import { describe, expect, it } from 'vitest';
import { paintFootprints, PRINT_TEXELS } from './tracesAtlas';

describe('paintFootprints', () => {
  it('paints steps of many ranks over a mostly bare repeat, the same way every time', () => {
    const texels = paintFootprints();
    expect(texels).toHaveLength(PRINT_TEXELS * PRINT_TEXELS);
    const painted = texels.filter((texel) => texel > 0);
    expect(painted.length).toBeGreaterThan(texels.length * 0.05);
    expect(painted.length).toBeLessThan(texels.length * 0.6);
    expect(new Set(painted).size).toBeGreaterThan(20);
    expect(paintFootprints()).toEqual(texels);
  });
});
