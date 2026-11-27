import { describe, expect, it } from 'vitest';
import {
  claimSpectacle,
  emptiedFor,
  GAZE_TURN,
  NOTICED,
  POSTURE,
  REACH,
  reactionFor,
  reactionOf,
  reactsAfter,
  SEATED_TURN_LIMIT,
  spectaclesFor,
  strongestSpectacle,
  type Onlooker,
  type Posture,
  type Spectacle,
  type SpectacleKind,
} from './spectacle';

const spectacleAt = (kind: SpectacleKind, x: number, z: number, y = 200): Spectacle => ({
  x,
  y,
  z,
  strength: 1,
  reach: REACH[kind],
  kind,
  age: 1_000,
  clap: false,
});

// Faces +z, so a spectacle along +x is a quarter turn to the left of their heading.
const onlooker = (posture: Posture, x = 0, z = 0): Onlooker => ({
  x,
  y: 0,
  z,
  heading: 0,
  posture,
});

describe('strongestSpectacle', () => {
  it('feels a spectacle less the further off it is, and not at all past its reach', () => {
    const spectacles = spectaclesFor(1);
    Object.assign(claimSpectacle(spectacles, 'stage')!, { x: 0, z: 0, strength: 1 });
    const felt = { strength: 0 };
    expect(strongestSpectacle(spectacles, 10, 0, felt)).toBe(0);
    const near = felt.strength;
    expect(strongestSpectacle(spectacles, 20, 0, felt)).toBe(0);
    expect(felt.strength).toBeLessThan(near);
    expect(felt.strength).toBeCloseTo(1 - 20 / REACH.stage, 5);
    expect(strongestSpectacle(spectacles, REACH.stage + 1, 0, felt)).toBe(-1);
  });

  it('notices nothing felt below NOTICED', () => {
    const spectacles = spectaclesFor(1);
    Object.assign(claimSpectacle(spectacles, 'stage')!, { x: 0, z: 0, strength: NOTICED * 0.9 });
    expect(strongestSpectacle(spectacles, 0, 0, { strength: 0 })).toBe(-1);
  });

  it('picks the one felt most', () => {
    const spectacles = spectaclesFor(2);
    Object.assign(claimSpectacle(spectacles, 'stage')!, { x: 0, z: 0, strength: 1 });
    Object.assign(claimSpectacle(spectacles, 'sky')!, { x: 100, z: 0, strength: 1 });
    expect(strongestSpectacle(spectacles, 5, 0, { strength: 0 })).toBe(0);
    expect(strongestSpectacle(spectacles, 60, 0, { strength: 0 })).toBe(1);
  });

  it('empties the buffer it holds when that has room, and makes a bigger one when not', () => {
    const held = spectaclesFor(2);
    claimSpectacle(held, 'sky');
    const again = emptiedFor(held, 2);
    expect(again).toBe(held);
    expect(again.count).toBe(0);
    const bigger = emptiedFor(held, 5);
    expect(bigger.items).toHaveLength(5);
    expect(bigger.count).toBe(0);
  });

  it('hands out no more slots than it holds', () => {
    const spectacles = spectaclesFor(1);
    expect(claimSpectacle(spectacles, 'sky')).not.toBeNull();
    expect(claimSpectacle(spectacles, 'sky')).toBeNull();
    expect(spectacles.count).toBe(1);
  });
});

describe('reactsAfter', () => {
  it('reaches the near before the far, and gives a person the same delay every frame', () => {
    expect(reactsAfter(100, 3)).toBeGreaterThan(reactsAfter(5, 3));
    expect(reactsAfter(40, 7)).toBe(reactsAfter(40, 7));
    for (let person = 0; person < 50; person++) {
      expect(reactsAfter(0, person)).toBeGreaterThanOrEqual(0);
      expect(reactsAfter(0, person)).toBeLessThan(0.6);
    }
  });
});

describe('reactionOf', () => {
  it('turns somebody standing to face the spectacle, and tips the head up for the sky', () => {
    const out = reactionFor();
    expect(reactionOf(spectacleAt('sky', 50, 0), 1, 0, onlooker(POSTURE.standing), out)).toBe(true);
    expect(out.turn).toBeCloseTo(Math.PI / 2, 5);
    expect(out.yaw).toBe(0);
    expect(out.pitch).toBeGreaterThan(0);
  });

  it('keeps the head level for a stage', () => {
    const out = reactionFor();
    reactionOf(spectacleAt('stage', 10, 0, 0), 1, 0, onlooker(POSTURE.standing), out);
    expect(out.turn).toBeCloseTo(Math.PI / 2, 5);
    expect(out.pitch).toBe(0);
  });

  it('turns a sitter no further than SEATED_TURN_LIMIT, and the head the rest', () => {
    const out = reactionFor();
    reactionOf(spectacleAt('sky', 50, 0), 1, 0, onlooker(POSTURE.seated), out);
    expect(out.turn).toBeCloseTo(SEATED_TURN_LIMIT, 5);
    expect(out.yaw).toBeCloseTo(Math.PI / 2 - SEATED_TURN_LIMIT, 5);
    expect(out.cheer).toBe(false);
    expect(out.clap).toBe(false);
  });

  it('turns only the head of a walker, within GAZE_TURN, and keeps it level', () => {
    const out = reactionFor();
    reactionOf(spectacleAt('sky', 50, 0), 1, 0, onlooker(POSTURE.walking), out);
    expect(out.turn).toBe(0);
    expect(out.yaw).toBeCloseTo(GAZE_TURN, 5);
    expect(out.pitch).toBe(0);
  });

  it('lets somebody lying look up at the sky, and ignore a stage', () => {
    const out = reactionFor();
    expect(reactionOf(spectacleAt('sky', 50, 0), 1, 0, onlooker(POSTURE.lying), out)).toBe(true);
    expect(out.turn).toBe(0);
    expect(out.yaw).toBe(0);
    expect(out.pitch).toBeGreaterThan(0);
    expect(reactionOf(spectacleAt('stage', 5, 0), 1, 0, onlooker(POSTURE.lying), out)).toBe(false);
  });

  it('does nothing below NOTICED, or before the wave arrives', () => {
    const out = reactionFor();
    const spectacle = spectacleAt('sky', 100, 0);
    expect(reactionOf(spectacle, NOTICED / 2, 0, onlooker(POSTURE.standing), out)).toBe(false);
    spectacle.age = reactsAfter(100, 0) - 0.01;
    expect(reactionOf(spectacle, 1, 0, onlooker(POSTURE.standing), out)).toBe(false);
    expect(out.turn).toBe(0);
    spectacle.age = reactsAfter(100, 0);
    expect(reactionOf(spectacle, 1, 0, onlooker(POSTURE.standing), out)).toBe(true);
  });

  it('has a share of those standing cheer a strong sky, and everybody clap when asked to', () => {
    const out = reactionFor();
    const sky = spectacleAt('sky', 0, 30);
    let cheers = 0;
    for (let person = 0; person < 400; person++) {
      reactionOf(sky, 1, person, onlooker(POSTURE.standing), out);
      if (out.cheer) cheers++;
    }
    expect(cheers / 400).toBeGreaterThan(0.15);
    expect(cheers / 400).toBeLessThan(0.35);
    reactionOf(sky, 0.3, 0, onlooker(POSTURE.standing), out);
    sky.clap = true;
    for (let person = 0; person < 20; person++) {
      reactionOf(sky, 1, person, onlooker(POSTURE.standing), out);
      expect(out.clap).toBe(true);
      expect(out.cheer).toBe(false);
    }
  });
});
