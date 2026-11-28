import { describe, expect, it } from 'vitest';
import { faceTowards, flyToward, settle, turnMatrix, type Flyer } from './flight';

const flyer = (): Flyer => ({
  x: new Float32Array(1),
  y: new Float32Array(1),
  z: new Float32Array(1),
  heading: new Float32Array(1),
  bank: new Float32Array(1),
  pitch: new Float32Array(1),
});

const apply = (m: Float32Array, v: readonly [number, number, number]): number[] => [
  m[0]! * v[0] + m[3]! * v[1] + m[6]! * v[2],
  m[1]! * v[0] + m[4]! * v[1] + m[7]! * v[2],
  m[2]! * v[0] + m[5]! * v[1] + m[8]! * v[2],
];

const close = (actual: readonly number[], expected: readonly number[]): void =>
  actual.forEach((value, at) => expect(value).toBeCloseTo(expected[at]!, 5));

describe('flying toward a point', () => {
  it('gets there, however it was facing, and says so', () => {
    const bird = flyer();
    bird.heading[0] = Math.PI;
    const to = { x: 30, y: 10, z: 40 };
    const motion = { speed: 8, turnRate: 2.5 };
    let arrived = false;
    for (let step = 0; step < 200 && !arrived; step++)
      arrived = flyToward(bird, 0, to, motion, 0.1);
    expect(arrived).toBe(true);
    close([bird.x[0]!, bird.y[0]!, bird.z[0]!], [30, 10, 40]);
    expect(bird.heading[0]).toBeCloseTo(Math.atan2(30, 40), 2);
  });

  it('leans into a turn, the inner wing down, and levels out again on the ground', () => {
    const bird = flyer();
    for (let step = 0; step < 3; step++) {
      flyToward(bird, 0, { x: 100, y: 0, z: 1 }, { speed: 1, turnRate: 1 }, 0.1);
    }
    expect(bird.bank[0]).toBeLessThan(-0.1);
    for (let step = 0; step < 30; step++) settle(bird, 0, 0.1);
    expect(Math.abs(bird.bank[0]!)).toBeLessThan(0.01);
  });

  it('raises the beak climbing', () => {
    const bird = flyer();
    for (let step = 0; step < 10; step++) {
      flyToward(bird, 0, { x: 0, y: 100, z: 100 }, { speed: 1, turnRate: 1 }, 0.1);
    }
    expect(bird.pitch[0]).toBeLessThan(0);
  });

  it('turns a standing bird round by the short way', () => {
    const bird = flyer();
    bird.heading[0] = 3;
    for (let step = 0; step < 40; step++) faceTowards(bird, 0, -3, 0.1);
    expect(bird.heading[0]).toBeCloseTo(-3, 2);
  });
});

describe('the matrix a bird is put with', () => {
  it('is the heading alone when level, matching the yaw of a plain put', () => {
    const heading = 0.8;
    const m = turnMatrix(heading, 0, 0, new Float32Array(9));
    close(Array.from(m), [
      Math.cos(heading),
      0,
      -Math.sin(heading),
      0,
      1,
      0,
      Math.sin(heading),
      0,
      Math.cos(heading),
    ]);
  });

  it('tips the beak down for a positive pitch, and the +x wing up for a positive bank', () => {
    close(apply(turnMatrix(0, 0.5, 0, new Float32Array(9)), [0, 0, 1]), [
      0,
      -Math.sin(0.5),
      Math.cos(0.5),
    ]);
    close(apply(turnMatrix(0, 0, 0.5, new Float32Array(9)), [1, 0, 0]), [
      Math.cos(0.5),
      Math.sin(0.5),
      0,
    ]);
  });

  it('turns the pitched and banked bird with its heading', () => {
    const level = apply(turnMatrix(0, 0.3, 0.2, new Float32Array(9)), [0, 0, 1]);
    const turned = apply(turnMatrix(Math.PI / 2, 0.3, 0.2, new Float32Array(9)), [0, 0, 1]);
    close(turned, [level[2]!, level[1]!, -level[0]!]);
  });
});
