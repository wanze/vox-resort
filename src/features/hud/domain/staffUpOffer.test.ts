import { describe, expect, it } from 'vitest';
import type { Advice, AdviceKind } from '../../sim/domain/advice';
import { staffUpOffer } from './staffUpOffer';

const advice = (kind: AdviceKind): Advice => ({
  kind,
  weight: 0.5,
  subject: 'Splash Point',
  count: 1,
  at: { tileX: 0, tileZ: 0 },
  need: null,
});

describe('staffUpOffer', () => {
  it('raises the level one step for a place its staff see to', () => {
    expect(staffUpOffer(advice('unwatched'), 'normal')).toEqual({ level: 'generous' });
    expect(staffUpOffer(advice('broken'), 'lean')).toEqual({ level: 'normal' });
    expect(staffUpOffer(advice('dirty'), 'lean')).toEqual({ level: 'normal' });
    expect(staffUpOffer(advice('unmade'), 'lean')).toEqual({ level: 'normal' });
    expect(staffUpOffer(advice('untidy'), 'lean')).toEqual({ level: 'normal' });
  });

  it('offers nothing where more staff are not the answer', () => {
    expect(staffUpOffer(advice('full-lines'), 'lean')).toBeNull();
  });

  it('offers nothing once the resort is staffed generously', () => {
    expect(staffUpOffer(advice('unwatched'), 'generous')).toBeNull();
  });

  it('offers nothing before the staff are counted', () => {
    expect(staffUpOffer(advice('unwatched'), null)).toBeNull();
  });
});
