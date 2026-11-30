import { describe, expect, it } from 'vitest';
import { ADULT_VOXELS } from '../../../../voxel-gen/people/figure.ts';
import { RESTING } from '../../crowd/domain/crowd';
import { DRAWN_POSE, poseWith } from '../../rendering/domain/poses';
import { heldWorkOf, WORK } from './casting';
import { heldPose, KNEEL, loadedOf, toolAt, toolboxBeside, toolOf, type Held } from './tools';

const figure = { x: 10, y: 2, z: -4, height: ADULT_VOXELS };
const held = (): Held => ({ x: 0, y: 0, z: 0, tilt: 0 });

describe('toolOf', () => {
  it('gives each work its tool, at work and walking between jobs', () => {
    expect(toolOf(WORK.sweep, false, 'cleaner')).toBe('broom');
    expect(toolOf(WORK.none, true, 'cleaner')).toBe('broomCarried');
    expect(toolOf(WORK.mend, false, 'mechanic')).toBe('hammer');
    expect(toolOf(WORK.none, true, 'mechanic')).toBe('toolbox');
    expect(toolOf(WORK.watch, false, 'lifeguard')).toBe('binoculars');
    expect(toolOf(WORK.none, false, 'lifeguard')).toBe('binoculars');
  });

  it('leaves animators and walking lifeguards empty-handed', () => {
    expect(toolOf(WORK.show, false, 'animator')).toBeNull();
    expect(toolOf(WORK.none, true, 'animator')).toBeNull();
    expect(toolOf(WORK.none, true, 'lifeguard')).toBeNull();
  });
});

describe('heldPose', () => {
  it('turns a walk into a carry and keeps its progress', () => {
    const walk = poseWith(RESTING.none, 0.25);
    expect(heldPose('broomCarried', walk)).toBeCloseTo(DRAWN_POSE.shoulder + 0.25);
    expect(heldPose('toolbox', walk)).toBeCloseTo(DRAWN_POSE.haul + 0.25);
    expect(heldPose('binoculars', walk)).toBe(walk);
    expect(heldPose('toolbox', RESTING.standing)).toBe(RESTING.standing);
    expect(heldPose(null, walk)).toBe(walk);
  });
});

describe('toolAt', () => {
  it('turns the offset with the heading', () => {
    const ahead = held();
    const turned = held();
    const pose = poseWith(DRAWN_POSE.strike, 0.3);
    toolAt('hammer', figure, 1, 0, pose, ahead);
    toolAt('hammer', figure, 0, 1, pose, turned);
    // A quarter turn takes the figure's +x to -z and its front to +x.
    expect(turned.x - figure.x).toBeCloseTo(ahead.z - figure.z);
    expect(turned.z - figure.z).toBeCloseTo(-(ahead.x - figure.x));
    expect(turned.y).toBeCloseTo(ahead.y);
  });

  it('slides the broom head in and out with the stroke, along the ground', () => {
    const along = (progress: number): number => {
      const out = held();
      expect(toolAt('broom', figure, 1, 0, poseWith(DRAWN_POSE.sweep, progress), out)).toBe(
        'broom',
      );
      expect(out.y).toBeCloseTo(figure.y);
      expect(out.tilt).toBeLessThan(0);
      return out.z - figure.z;
    };
    expect(Math.abs(along(0.25) - along(0.75))).toBeGreaterThan(0.4);
    expect(along(0)).toBeCloseTo(along(0.5));
  });

  it('lays a carried broom back over the shoulder, the bristles behind and up', () => {
    const out = held();
    expect(toolAt('broomCarried', figure, 1, 0, DRAWN_POSE.shoulder, out)).toBe('broom');
    expect(out.z).toBeLessThan(figure.z);
    expect(out.y).toBeGreaterThan(figure.y + ADULT_VOXELS / 2);
    expect(out.tilt).toBeGreaterThan(Math.PI / 2);
  });

  it('hangs a carried toolbox off the ground at the hand that hauls it', () => {
    const out = held();
    expect(toolAt('toolbox', figure, 1, 0, DRAWN_POSE.haul, out)).toBe('toolbox');
    expect(out.x).toBeGreaterThan(figure.x);
    expect(out.y).toBeGreaterThan(figure.y);
    expect(out.tilt).toBe(0);
  });

  it('raises the hammer back over the arm at the top of a strike', () => {
    const hanging = held();
    const raised = held();
    toolAt('hammer', figure, 1, 0, RESTING.standing, hanging);
    toolAt('hammer', figure, 1, 0, poseWith(DRAWN_POSE.strike, 0.5), raised);
    expect(hanging.tilt).toBeCloseTo(Math.PI / 2);
    expect(raised.tilt).toBeLessThan(0);
    expect(raised.y).toBeGreaterThan(hanging.y + 2);
  });

  it('puts binoculars at the eyes when raised and on the chest otherwise, lower sat', () => {
    const raised = held();
    const worn = held();
    const sat = held();
    toolAt('binoculars', figure, 1, 0, DRAWN_POSE.binoculars, raised);
    toolAt('binoculars', figure, 1, 0, RESTING.standing, worn);
    toolAt('binoculars', figure, 1, 0, RESTING.sitting, sat);
    expect(raised.y).toBeGreaterThan(worn.y);
    expect(raised.z).toBeGreaterThan(worn.z);
    expect(sat.y).toBeLessThan(worn.y);
    expect(raised.x).toBeCloseTo(figure.x);
  });

  it('draws nothing for a tool the pose does not hold', () => {
    expect(toolAt('broom', figure, 1, 0, RESTING.standing, held())).toBeNull();
    expect(toolAt('toolbox', figure, 1, 0, RESTING.standing, held())).toBeNull();
    expect(toolAt('broomCarried', figure, 1, 0, RESTING.none, held())).toBeNull();
  });
});

describe('toolboxBeside', () => {
  it('stands the box on the ground a kneeling mechanic is sunk into, by the free hand', () => {
    const out = toolboxBeside(figure, 1, 0, held());
    expect(out.y).toBeCloseTo(figure.y + KNEEL);
    expect(out.x).toBeLessThan(figure.x);
    expect(out.z).toBeCloseTo(figure.z);
  });
});

describe('a gardener’s tools', () => {
  const standing = { x: 0, y: 0, z: 0, height: ADULT_VOXELS };

  it('waters with the can and trims with the shears, and carries whichever the next job wants', () => {
    expect(toolOf(WORK.water, false, 'gardener')).toBe('wateringCan');
    expect(toolOf(WORK.trim, false, 'gardener')).toBe('shears');
    expect(toolOf(WORK.none, true, 'gardener', false)).toBe('wateringCanCarried');
    expect(toolOf(WORK.none, true, 'gardener', true)).toBe('shears');
    expect(toolOf(WORK.none, false, 'gardener')).toBeNull();
    expect(heldPose('wateringCanCarried', 0.4)).toBe(poseWith(DRAWN_POSE.haul, 0.4));
  });

  it('draws the can only while pouring or carried, and the shears always', () => {
    const pour = poseWith(DRAWN_POSE.strike, 0.12);
    expect(toolAt('wateringCan', standing, 1, 0, pour, held())).toBe('wateringCan');
    expect(toolAt('wateringCan', standing, 1, 0, RESTING.standing, held())).toBeNull();
    const haul = poseWith(DRAWN_POSE.haul, 0.2);
    expect(toolAt('wateringCanCarried', standing, 1, 0, haul, held())).toBe('wateringCan');
    const snip = poseWith(DRAWN_POSE.shake, 0.3);
    const out = held();
    expect(toolAt('shears', standing, 1, 0, snip, out)).toBe('shears');
    expect(out.tilt).toBeCloseTo(Math.PI / 2);
  });

  it('says what is in hand from the task: a full tray, or the shears for a hedge', () => {
    expect(loadedOf('waiter', { kind: 'serve' }, null)).toBe(true);
    expect(loadedOf('waiter', { kind: 'fetch' }, null)).toBe(false);
    expect(loadedOf('gardener', { kind: 'tend' }, 'trim')).toBe(true);
    expect(loadedOf('gardener', { kind: 'tend' }, 'water')).toBe(false);
    expect(loadedOf('cleaner', { kind: 'sweep' }, 'trim')).toBe(false);
  });
});

describe('heldWorkOf', () => {
  it('holds a sweeper or a gardener at work where the sim stands them, and nobody else', () => {
    expect(heldWorkOf('sweep', true, null)).toBe(WORK.sweep);
    expect(heldWorkOf('tend', true, 'water')).toBe(WORK.water);
    expect(heldWorkOf('tend', true, 'trim')).toBe(WORK.trim);
    expect(heldWorkOf('tend', false, 'trim')).toBe(WORK.none);
    expect(heldWorkOf('venue', true, null)).toBe(WORK.none);
  });
});
