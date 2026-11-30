import { describe, expect, it } from 'vitest';
import { RESTING } from '../../crowd/domain/crowd';
import { createExtras, EXTRA_PROP, hireExtra, letGo, NO_JOB, showExtra, standing } from './extras';

describe('extras', () => {
  it('hires the first free extra of the model asked for, until none is left', () => {
    const extras = createExtras([0, 1, 0]);
    expect(hireExtra(extras, 0, 7)).toBe(0);
    expect(hireExtra(extras, 0, 8)).toBe(2);
    expect(hireExtra(extras, 0, 9)).toBe(-1);
    expect(hireExtra(extras, 1, 9)).toBe(1);
    expect([...extras.job]).toEqual([7, 9, 8]);
  });

  it('shows an extra where they stand and hides them again when let go', () => {
    const extras = createExtras([0]);
    const extra = hireExtra(extras, 0, 1);
    showExtra(extras, extra, { ...standing(), x: 3, z: 4, prop: EXTRA_PROP.rake });
    expect([extras.x[extra], extras.z[extra], extras.shown[extra]]).toEqual([3, 4, 1]);
    expect(extras.pose[extra]).toBe(RESTING.none);
    letGo(extras, extra);
    expect([extras.shown[extra], extras.prop[extra], extras.job[extra]]).toEqual([
      0,
      EXTRA_PROP.none,
      NO_JOB,
    ]);
  });
});
