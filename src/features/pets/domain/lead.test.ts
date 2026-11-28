import { describe, expect, it } from 'vitest';
import { handHeight } from '../../../../voxel-gen/people/figure.ts';
import { handOf, LEAD_SEGMENTS, leadPoints, stretchMatrix } from './lead';

const column = (m: Float32Array, at: number): number[] => [
  m[at * 3]!,
  m[at * 3 + 1]!,
  m[at * 3 + 2]!,
];
const dot = (a: number[], b: number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const cross = (a: number[], b: number[]): number[] => [
  a[1]! * b[2]! - a[2]! * b[1]!,
  a[2]! * b[0]! - a[0]! * b[2]!,
  a[0]! * b[1]! - a[1]! * b[0]!,
];

describe('the hand that holds the lead', () => {
  it('is the figure’s -x hand, at the fingertips', () => {
    const hand = handOf({ x: 0, y: 2, z: 0 }, 7, 0, { x: 0, y: 0, z: 0 });
    expect(hand.x).toBeLessThan(0);
    expect(hand.z).toBeCloseTo(0);
    expect(hand.y).toBeGreaterThan(2 + handHeight(7));
    const turned = handOf({ x: 0, y: 2, z: 0 }, 7, Math.PI / 2, { x: 0, y: 0, z: 0 });
    expect(turned.x).toBeCloseTo(0);
    expect(turned.z).toBeGreaterThan(0);
  });
});

describe('the lead', () => {
  it('runs from hand to collar and hangs lowest in the middle', () => {
    const points = leadPoints(
      { x: 0, y: 4, z: 0 },
      { x: 10, y: 4, z: 0 },
      new Float32Array((LEAD_SEGMENTS + 1) * 3),
    );
    expect([points[0], points[1], points[2]]).toEqual([0, 4, 0]);
    const last = LEAD_SEGMENTS * 3;
    expect([points[last], points[last + 1], points[last + 2]]).toEqual([10, 4, 0]);
    const middle = (LEAD_SEGMENTS / 2) * 3;
    expect(points[middle]).toBeCloseTo(5);
    for (let at = 1; at < LEAD_SEGMENTS; at++) expect(points[at * 3 + 1]).toBeLessThan(4);
    expect(points[middle + 1]).toBeLessThan(points[3 + 1]!);
  });

  it('stretches a cube along each stretch, thin across it, without turning it inside out', () => {
    for (const [dx, dy, dz] of [
      [3, -1, 2],
      [0, -2, 0],
      [-4, 0.5, 0],
    ] as const) {
      const m = stretchMatrix(dx, dy, dz, 0.25, 0.5, new Float32Array(9));
      const [right, up, along] = [column(m, 0), column(m, 1), column(m, 2)];
      expect(along[0]! * 0.5).toBeCloseTo(dx);
      expect(along[1]! * 0.5).toBeCloseTo(dy);
      expect(along[2]! * 0.5).toBeCloseTo(dz);
      expect(Math.hypot(...right)).toBeCloseTo(0.5);
      expect(Math.hypot(...up)).toBeCloseTo(0.5);
      expect(dot(right, along)).toBeCloseTo(0);
      expect(dot(up, along)).toBeCloseTo(0);
      expect(dot(cross(right, up), along)).toBeGreaterThan(0);
    }
  });
});
