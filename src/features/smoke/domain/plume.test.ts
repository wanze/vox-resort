import { describe, expect, it } from 'vitest';
import { DOWNWIND } from '../../weather/domain/beachFlags';
import {
  createPuffBuffer,
  LIFE,
  PUFFS,
  settle,
  strengthOf,
  windOf,
  writePlumes,
  writePuffs,
  type Flue,
  type SmokeDay,
} from './plume';

const at = (hour: number, rest: Partial<SmokeDay> = {}): SmokeDay => ({
  tickOfDay: hour * 60,
  weather: 'clear',
  cold: 0,
  ...rest,
});

const FLUE: Flue = { x: 40, y: 30, z: 20, kind: 'hearth' };

describe('strengthOf', () => {
  it('lights a hearth in the morning and the evening while somebody is up at home', () => {
    expect(strengthOf('hearth', true, at(7))).toBeGreaterThan(0);
    expect(strengthOf('hearth', true, at(20))).toBeGreaterThan(0);
    expect(strengthOf('hearth', true, at(14))).toBe(0);
  });

  it('leaves the chimney of an empty lodging cold', () => {
    expect(strengthOf('hearth', false, at(7))).toBe(0);
  });

  it('lights no hearth in a heatwave', () => {
    expect(strengthOf('hearth', true, at(7, { weather: 'heatwave' }))).toBe(0);
  });

  it('burns thicker in the rain and in the off-season', () => {
    const fair = strengthOf('hearth', true, at(7));
    expect(strengthOf('hearth', true, at(7, { weather: 'rain' }))).toBeGreaterThan(fair);
    expect(strengthOf('hearth', true, at(7, { cold: 1 }))).toBeGreaterThan(fair);
  });

  it('bakes at six in the morning, and is done by noon', () => {
    expect(strengthOf('oven', true, at(6))).toBeGreaterThan(0);
    expect(strengthOf('oven', true, at(12))).toBe(0);
  });

  it('cooks harder at noon than at four in the afternoon, and not at all while shut', () => {
    const noon = strengthOf('kitchen', true, at(13));
    expect(noon).toBeGreaterThan(strengthOf('kitchen', true, at(16)));
    expect(strengthOf('kitchen', true, at(16))).toBeGreaterThan(0);
    expect(strengthOf('kitchen', false, at(13))).toBe(0);
  });
});

describe('windOf', () => {
  it('stands the smoke upright on a still clear morning and lays it over in a storm', () => {
    expect(windOf(at(7))).toBeLessThan(windOf(at(15)));
    expect(windOf(at(15, { weather: 'storm' }))).toBeGreaterThan(
      windOf(at(15, { weather: 'rain' })),
    );
  });
});

describe('settle', () => {
  it('comes up and dies back over a few seconds rather than at once', () => {
    expect(settle(0, 1, 0.2)).toBeGreaterThan(0);
    expect(settle(0, 1, 0.2)).toBeLessThan(1);
    expect(settle(1, 0, 0.2)).toBeLessThan(1);
    expect(settle(0.5, 0.5, 1)).toBe(0.5);
    expect(settle(0, 1, 100)).toBe(1);
  });
});

describe('writePuffs', () => {
  const puffs = (seconds: number, wind = 1, strength = 1) => {
    const out = createPuffBuffer(1);
    writePuffs(FLUE, strength, wind, 0, seconds, out, 0);
    return out;
  };

  it('rises from the flue and drifts downwind as it climbs', () => {
    const out = puffs(3);
    let low = 0;
    let high = 0;
    for (let index = 1; index < PUFFS; index++) {
      if (out.y[index]! < out.y[low]!) low = index;
      if (out.y[index]! > out.y[high]!) high = index;
    }
    expect(out.y[low]!).toBeGreaterThanOrEqual(FLUE.y);
    const downwind = (index: number) =>
      (out.x[index]! - FLUE.x) * DOWNWIND.x + (out.z[index]! - FLUE.z) * DOWNWIND.z;
    expect(downwind(high)).toBeGreaterThan(downwind(low));
    expect(downwind(high)).toBeGreaterThan(0);
  });

  it('grows as it rises, and is gone before it is reborn at the flue', () => {
    const out = puffs(1.7);
    for (let index = 0; index < PUFFS; index++) {
      expect(out.scale[index]!).toBeLessThanOrEqual(2);
    }
    const sizes = Array.from({ length: 60 }, (_, step) => puffs((step / 60) * LIFE).scale[0]!);
    expect(Math.max(...sizes)).toBeGreaterThan(1);
    expect(Math.min(...sizes)).toBeLessThan(0.5);
  });

  it('draws a faint plume with fewer puffs, and none at no strength', () => {
    const count = (strength: number) =>
      Array.from(puffs(2, 1, strength).scale).filter((scale) => scale > 0).length;
    expect(count(0)).toBe(0);
    expect(count(0.3)).toBeLessThan(count(1));
    expect(count(0.3)).toBeGreaterThanOrEqual(6);
  });

  it('writes only its own puffs, into the buffer it is given', () => {
    const out = createPuffBuffer(3);
    const { x } = out;
    writePuffs(FLUE, 1, 1, 0, 2, out, PUFFS);
    expect(out.x).toBe(x);
    expect(Array.from(out.x.subarray(0, PUFFS)).every((value) => value === 0)).toBe(true);
    expect(Array.from(out.x.subarray(2 * PUFFS)).every((value) => value === 0)).toBe(true);
    expect(out.x[PUFFS]!).not.toBe(0);
  });

  it('does not breathe in step with a neighbouring chimney', () => {
    const out = createPuffBuffer(2);
    writePuffs(FLUE, 1, 0, 0, 2, out, 0);
    writePuffs({ ...FLUE, x: FLUE.x + 16 }, 1, 0, 0, 2, out, PUFFS);
    const heights = (first: number) =>
      Array.from(out.y.subarray(first, first + PUFFS)).map((y) => y.toFixed(3));
    expect(heights(0)).not.toEqual(heights(PUFFS));
  });

  it('darkens against the night sky', () => {
    const day = createPuffBuffer(1);
    const night = createPuffBuffer(1);
    writePuffs(FLUE, 1, 1, 0, 2, day, 0);
    writePuffs(FLUE, 1, 1, 1, 2, night, 0);
    expect(night.r[0]!).toBeLessThan(day.r[0]!);
  });
});

describe('writePlumes', () => {
  const FLUES: readonly Flue[] = [FLUE, { ...FLUE, x: FLUE.x + 16 }, { ...FLUE, x: FLUE.x + 32 }];
  const plumes = { wind: 1, night: 0, seconds: 2 };

  it('packs only the plumes still burning, from the front', () => {
    const out = createPuffBuffer(FLUES.length);
    const drawn = Float32Array.from([0, 1, 0]);
    expect(writePlumes(FLUES, drawn, [0, 1, 0], 0.2, plumes, out)).toBe(PUFFS);
    expect(out.x[0]!).toBeGreaterThan(FLUE.x + 8);
  });

  it('brings a plume up and lets one die back over a few steps', () => {
    const out = createPuffBuffer(FLUES.length);
    const drawn = Float32Array.from([1, 0, 0]);
    expect(writePlumes(FLUES, drawn, [0, 1, 0], 0.2, plumes, out)).toBe(2 * PUFFS);
    expect(drawn[0]!).toBeLessThan(1);
    expect(drawn[1]!).toBeGreaterThan(0);
    expect(writePlumes(FLUES, drawn, [0, 1, 0], 100, plumes, out)).toBe(PUFFS);
  });
});
