import { describe, expect, it } from 'vitest';
import type { SmokeSite } from '../../catalog/domain/placementFacts';
import { weatherEffect } from '../../sim/domain/weather';
import { chimneysOf, feedChimneys, type Hosts } from './chimneys';

const site = (key: string, kind: SmokeSite['kind']): SmokeSite => ({ key, x: 0, y: 0, z: 0, kind });

const FLUES = [site('house#1', 'hearth'), site('house#2', 'hearth'), site('diner#1', 'kitchen')];
const LODGINGS = [{ key: 'house#2' }, { key: 'house#1' }];
const VENUES = [{ key: 'bar#1' }, { key: 'diner#1' }];

const hosts = (homes: readonly number[], rest: Partial<Hosts> = {}): Hosts => ({
  people: homes.length,
  awakeAtHome: (person) => homes[person] ?? -1,
  venues: [{}, { hours: { opens: 7 * 60, closes: 22 * 60 } }],
  effect: weatherEffect('clear'),
  between: false,
  ...rest,
});

const MORNING = { tickOfDay: 8 * 60, weather: 'clear', cold: 0 } as const;

describe('chimneysOf', () => {
  it('ties a hearth to its lodging and a kitchen to its venue, by key', () => {
    expect(Array.from(chimneysOf(FLUES, LODGINGS, VENUES).fires)).toEqual([1, 0, 1]);
  });

  it('ties a flue whose building is not on either list to nothing', () => {
    expect(Array.from(chimneysOf([site('shed#1', 'hearth')], LODGINGS, VENUES).fires)).toEqual([
      -1,
    ]);
  });
});

describe('feedChimneys', () => {
  it('smokes only the lodgings somebody is up in', () => {
    const chimneys = chimneysOf(FLUES, LODGINGS, VENUES);
    const wanted = feedChimneys(chimneys, hosts([1, 1, -1]), MORNING);
    expect(wanted[0]).toBeGreaterThan(0);
    expect(wanted[1]).toBe(0);
  });

  it('smokes a kitchen while it is open, never after closing or between seasons', () => {
    const chimneys = chimneysOf(FLUES, LODGINGS, VENUES);
    expect(feedChimneys(chimneys, hosts([]), MORNING)[2]).toBeGreaterThan(0);
    expect(feedChimneys(chimneys, hosts([]), { ...MORNING, tickOfDay: 23 * 60 })[2]).toBe(0);
    expect(feedChimneys(chimneys, hosts([], { between: true }), MORNING)[2]).toBe(0);
  });

  it('writes into the chimneys it is given', () => {
    const chimneys = chimneysOf(FLUES, LODGINGS, VENUES);
    expect(feedChimneys(chimneys, hosts([]), MORNING)).toBe(chimneys.wanted);
  });
});
