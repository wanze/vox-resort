import { describe, expect, it } from 'vitest';
import { clearRun, ledgesOn } from './ledges';
import { spotsOf } from './spots';

// Paving at 2 for z below 40, a terrace at 10 from 50 on, a wall between.
const ground = (_x: number, z: number): number => {
  if (z < 40) return 2;
  if (z >= 50) return 10;
  return Number.NaN;
};

const step = (_x: number, z: number): number => (z < 10 ? 0 : 6);
const ramp = (_x: number, z: number): number => z / 4;

describe('clearRun', () => {
  it('walks across level ground, and not into a wall or off a drop', () => {
    expect(clearRun(ground, 0, 0, 30, 30)).toBe(true);
    expect(clearRun(ground, 0, 30, 0, 45)).toBe(false);
    expect(clearRun(step, 0, 0, 0, 20)).toBe(false);
  });

  it('climbs a ramp a little at a time', () => {
    expect(clearRun(ramp, 0, 0, 0, 40)).toBe(true);
  });
});

describe('ledgesOn', () => {
  it('finds where a cat jumps up from beside a wall, and weights out one it cannot reach', () => {
    const spots = spotsOf(
      [
        { tileX: 0, tileZ: 2, y: 8, x: 8, z: 44 },
        { tileX: 3, tileZ: 2, y: 40, x: 56, z: 44 },
      ],
      0,
    );
    const ledges = ledgesOn(spots, ground);
    expect(spots.weight[0]).toBe(1);
    expect(ground(ledges.footX[0]!, ledges.footZ[0]!)).toBe(ledges.footY[0]);
    expect(ledges.footY[0]).toBe(2);
    expect(spots.weight[1]).toBe(0);
    expect(spots.total).toBe(1);
  });

  it('weights out a ledge somebody walks on', () => {
    const spots = spotsOf([{ tileX: 0, tileZ: 0, y: 6, x: 8, z: 8 }], 0);
    ledgesOn(spots, ground);
    expect(spots.weight[0]).toBe(0);
  });
});
