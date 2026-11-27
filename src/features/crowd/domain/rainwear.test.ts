import { describe, expect, it } from 'vitest';
import { Matrix3, Matrix4, Vector3 } from 'three/webgpu';
import { ADULT_VOXELS, CHILD_VOXELS } from '../../../../voxel-gen/people/figure.ts';
import { WEATHERS } from '../../sim/domain/weather';
import {
  canopyAt,
  gustOf,
  gustTurn,
  isRainy,
  rainwearOf,
  UMBRELLA_COLOURS,
  UMBRELLA_SHARE,
  umbrellaColourOf,
  type Gust,
  type Point,
} from './rainwear';

const PEOPLE = 10_000;

const out = (): Point => ({ x: 0, y: 0, z: 0 });

describe('isRainy', () => {
  it('holds for rain and storm only', () => {
    expect(WEATHERS.filter(isRainy)).toEqual(['rain', 'storm']);
  });
});

describe('rainwearOf', () => {
  it('gives about the share an umbrella, and the rest a hand over the head', () => {
    let umbrellas = 0;
    for (let person = 0; person < PEOPLE; person++) {
      const wear = rainwearOf(person, false, false);
      expect(wear).not.toBe('none');
      if (wear === 'umbrella') umbrellas++;
    }
    expect(Math.abs(umbrellas / PEOPLE - UMBRELLA_SHARE)).toBeLessThan(0.02);
  });

  it('gives the same person the same answer every time', () => {
    for (let person = 0; person < 200; person++) {
      expect(rainwearOf(person, false, false)).toBe(rainwearOf(person, false, false));
      expect(umbrellaColourOf(person)).toBe(umbrellaColourOf(person));
    }
  });

  it('gives nobody seated or in a wheelchair anything', () => {
    for (let person = 0; person < 200; person++) {
      expect(rainwearOf(person, true, false)).toBe('none');
      expect(rainwearOf(person, false, true)).toBe('none');
    }
  });
});

describe('umbrellaColourOf', () => {
  it('deals every colour, about evenly', () => {
    const counts = Array.from({ length: UMBRELLA_COLOURS }, () => 0);
    for (let person = 0; person < PEOPLE; person++) counts[umbrellaColourOf(person)]!++;
    for (const count of counts) {
      expect(Math.abs(count / PEOPLE - 1 / UMBRELLA_COLOURS)).toBeLessThan(0.02);
    }
  });
});

describe('canopyAt', () => {
  const at = { x: 10, y: 2, z: -4 };

  it('puts the umbrella in front, on the +x side, and higher for a taller figure', () => {
    const adult = canopyAt(at, ADULT_VOXELS, 1, 0, out());
    expect(adult.x).toBeGreaterThan(at.x);
    expect(adult.z).toBeGreaterThan(at.z);
    expect(adult.y).toBeGreaterThan(at.y);
    expect(canopyAt(at, CHILD_VOXELS, 1, 0, out()).y).toBeCloseTo(adult.y - 1);
  });

  it('turns the offset with the heading', () => {
    const ahead = canopyAt(at, ADULT_VOXELS, 1, 0, out());
    const turned = canopyAt(at, ADULT_VOXELS, 0, 1, out());
    // A quarter turn: +z goes to +x, and the figure's +x to -z.
    expect(turned.x - at.x).toBeCloseTo(ahead.z - at.z);
    expect(turned.z - at.z).toBeCloseTo(-(ahead.x - at.x));
    expect(turned.y).toBeCloseTo(ahead.y);
  });
});

describe('gustTurn', () => {
  it('is the heading alone without a gust, as the instance matrix turns a figure', () => {
    const heading = 0.8;
    const turn = new Float32Array(9);
    gustTurn(Math.cos(heading), Math.sin(heading), { roll: 0, pitch: 0 }, turn);
    const expected = new Matrix3().setFromMatrix4(new Matrix4().makeRotationY(heading));
    for (const [index, value] of expected.elements.entries()) {
      expect(turn[index]).toBeCloseTo(value);
    }
  });

  it('stays a rotation through a gust, tipping the pole a little off the vertical', () => {
    const gust: Gust = { roll: 0, pitch: 0 };
    const turn = new Float32Array(9);
    for (let clock = 0; clock < 20; clock += 0.7) {
      gustOf(clock, 17, gust);
      gustTurn(Math.cos(clock), Math.sin(clock), gust, turn);
      const matrix = new Matrix3().fromArray(turn);
      expect(matrix.determinant()).toBeCloseTo(1);
      const pole = new Vector3(0, 1, 0).applyMatrix3(matrix);
      expect(pole.length()).toBeCloseTo(1);
      expect(pole.y).toBeGreaterThan(Math.cos(0.3));
    }
  });
});

describe('gustOf', () => {
  it('blows different people differently at the same moment', () => {
    const a = gustOf(5, 1, { roll: 0, pitch: 0 });
    const b = gustOf(5, 2, { roll: 0, pitch: 0 });
    expect(a.roll).not.toBeCloseTo(b.roll);
  });
});
