import { describe, expect, it } from 'vitest';
import { armedBrush, armedLand, armedObject, armedRemove, type BuildTool } from './buildTool';

const OBJECT: BuildTool = { kind: 'object', id: 'cottage' };
const BRUSH: BuildTool = { kind: 'terrain', brush: 'raise' };
const REMOVE: BuildTool = { kind: 'remove' };
const LAND: BuildTool = { kind: 'land' };

describe('armedRemove', () => {
  it('is armed by the bulldozer and by nothing else', () => {
    expect([REMOVE, OBJECT, BRUSH, null].map(armedRemove)).toEqual([true, false, false, false]);
  });
});

describe('the bulldozer disarms the other two', () => {
  it('leaves no object armed', () => {
    expect(armedObject(REMOVE)).toBeNull();
    expect(armedObject(OBJECT)).toBe('cottage');
  });

  it('leaves no brush armed', () => {
    expect(armedBrush(REMOVE)).toBeNull();
    expect(armedBrush(BRUSH)).toBe('raise');
  });
});

describe('armedLand', () => {
  it('is armed by the land tool and by nothing else', () => {
    expect([LAND, REMOVE, OBJECT, BRUSH, null].map(armedLand)).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
    expect(armedRemove(LAND)).toBe(false);
  });
});
