import { describe, expect, it } from 'vitest';
import type { CrewPlace, VenuePlaces } from '../../choreography/domain/places';
import { RESTING } from '../../crowd/domain/crowd';
import { createExtras, EXTRA_PROP, standing } from '../../extras/domain/extras';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import { crewOf, performCrew, performPost, type CrewPost } from './crew';

const place = (act: CrewPlace['act'], x = 10, more: CrewPlace['stops'] = []): CrewPlace => ({
  x,
  y: 4,
  z: 20,
  heading: 0,
  act,
  stops: [{ x, z: 20 }, ...more],
});

const venue = (crew: readonly CrewPlace[]): VenuePlaces => ({
  visitors: [],
  watchers: [],
  animators: [],
  lifeguards: [],
  crew,
});

const codeOf = (pose: number): number => Math.floor(pose);

// Every pose a post takes over a minute of the act clock, a frame a tenth of a second apart.
function posesOf(post: CrewPost): Set<number> {
  const codes = new Set<number>();
  const at = standing();
  for (let clock = 0; clock < 60; clock += 0.1) {
    performPost(post, clock, at);
    codes.add(codeOf(at.pose));
  }
  return codes;
}

describe('crewOf', () => {
  it('stands a post at every crew place of an open venue, and none at a shut one', () => {
    const places = [venue([place('shake'), place('serve', 14)]), venue([place('cook')])];
    expect(crewOf(places, () => true).map((post) => [post.venue, post.place.act])).toEqual([
      [0, 'shake'],
      [0, 'serve'],
      [1, 'cook'],
    ]);
    expect(crewOf(places, (at) => at === 1).map((post) => post.venue)).toEqual([1]);
    expect(crewOf(places, () => false)).toEqual([]);
  });

  it('salts posts apart by where they stand', () => {
    const [a, b] = crewOf([venue([place('shake'), place('shake', 14)])], () => true);
    expect(a!.salt).not.toBe(b!.salt);
  });
});

describe('performPost', () => {
  const postOf = (crewPlace: CrewPlace): CrewPost => crewOf([venue([crewPlace])], () => true)[0]!;

  it('shakes in spells at the spot, standing between them', () => {
    const post = postOf(place('shake'));
    expect(posesOf(post)).toEqual(new Set([DRAWN_POSE.shake, RESTING.standing]));
    const at = standing();
    performPost(post, 3, at);
    expect([at.x, at.y, at.z, at.prop]).toEqual([10, 4, 20, EXTRA_PROP.none]);
  });

  it('stirs low and never stops', () => {
    const post = postOf(place('cook'));
    expect(posesOf(post)).toEqual(new Set([DRAWN_POSE.strike]));
    const at = standing();
    for (let clock = 0; clock < 10; clock += 0.1) {
      performPost(post, clock, at);
      expect(at.pose - DRAWN_POSE.strike).toBeLessThanOrEqual(0.15);
    }
  });

  it('hands things over the counter now and then', () => {
    expect(posesOf(postOf(place('serve')))).toEqual(new Set([DRAWN_POSE.reach, RESTING.standing]));
  });

  it('walks a tray round the tables and back to the spot', () => {
    const post = postOf(
      place('tables', 10, [
        { x: 20, z: 20 },
        { x: 20, z: 30 },
      ]),
    );
    const at = standing();
    let furthest = 0;
    for (let clock = 0; clock < 120; clock += 0.1) {
      performPost(post, clock, at);
      expect(at.prop).toBe(EXTRA_PROP.tray);
      furthest = Math.max(furthest, at.z);
      expect(at.x).toBeGreaterThanOrEqual(10);
      expect(at.x).toBeLessThanOrEqual(20);
    }
    expect(furthest).toBe(30);
    expect(posesOf(post)).toEqual(new Set([RESTING.none, RESTING.standing, DRAWN_POSE.reach]));
  });

  it('waits at the spot with nobody in to work for, whatever the act', () => {
    const at = standing();
    for (const act of ['shake', 'cook', 'serve', 'tables'] as const) {
      const post = postOf(place(act, 10, [{ x: 20, z: 20 }]));
      for (let clock = 0; clock < 30; clock += 0.5) {
        performPost(post, clock, at, false);
        expect([at.pose, at.x, at.z, at.prop]).toEqual([RESTING.standing, 10, 20, EXTRA_PROP.none]);
      }
    }
  });

  it('serves at the spot when a tables server has no round', () => {
    expect(posesOf(postOf(place('tables')))).toEqual(new Set([DRAWN_POSE.reach, RESTING.standing]));
  });
});

describe('performCrew', () => {
  it('shows one extra per post and hides the rest', () => {
    const extras = createExtras([0, 1, 0]);
    const posts = crewOf([venue([place('shake'), place('cook', 14)])], () => true);
    performCrew(extras, posts, 1, standing());
    expect([...extras.shown]).toEqual([1, 1, 0]);
    expect([extras.x[0], extras.x[1]]).toEqual([10, 14]);
    performCrew(extras, posts, 1, standing(), () => false);
    expect(extras.pose[0]).toBe(RESTING.standing);
    performCrew(extras, [], 1, standing());
    expect([...extras.shown]).toEqual([0, 0, 0]);
  });
});
