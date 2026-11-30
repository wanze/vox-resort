import { describe, expect, it } from 'vitest';
import { OVERGROWN_IDS, RUN_MODELS } from './index.ts';

describe('OVERGROWN_IDS', () => {
  it('draws every hedge piece as its overgrown piece, which is never offered', () => {
    const byId = new Map(RUN_MODELS.map((source) => [source.id, source]));
    expect(OVERGROWN_IDS.get('hedge')).toBe('hedge-overgrown');
    expect(OVERGROWN_IDS.get('hedge-corner')).toBe('hedge-overgrown-corner');
    expect(OVERGROWN_IDS.has('stone-wall')).toBe(false);
    for (const [tame, wild] of OVERGROWN_IDS) {
      expect(byId.get(tame)?.tended, tame).toBe('trim');
      expect(byId.get(wild)?.groundDecides, wild).toBe(true);
      expect(byId.get(wild)?.tended, wild).toBeUndefined();
      expect(byId.get(wild)?.run?.joins, wild).toEqual(byId.get(tame)?.run?.joins);
    }
  });
});
