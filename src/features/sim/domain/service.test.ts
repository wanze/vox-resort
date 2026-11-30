import { describe, expect, it } from 'vitest';
import { isServed, SERVED_BELOW, servedVenues, serveRound, TRAY, WAITER_REACH } from './service';
import type { Venue } from './venues';

const venueAt = (key: string, flags: Partial<Venue>): Venue => ({
  key,
  id: key.split('#')[0]!,
  label: key,
  role: 'activity',
  satisfies: [],
  capacity: 10,
  dwellSeconds: { min: 60, max: 120 },
  x: 0,
  z: 0,
  tileX: 0,
  tileZ: 0,
  tilesX: 1,
  tilesZ: 1,
  doors: [],
  ...flags,
});

const pool = venueAt('swimming-pool#1', { bathing: true });
const bar = venueAt('resort-bar#1', { role: 'drink' });
const farBar = venueAt('poolside-bar#1', { role: 'drink' });
const restaurant = venueAt('restaurant#1', { role: 'food' });
const beach = venueAt('beach', { bathing: true });

describe('isServed', () => {
  it('serves the beach and the pool with loungers, never the restaurant or the sea sports', () => {
    expect(isServed(pool)).toBe(true);
    expect(isServed(beach)).toBe(true);
    expect(isServed(restaurant)).toBe(false);
    expect(isServed(venueAt('water-sports#1', { bathing: true }))).toBe(false);
  });
});

describe('servedVenues', () => {
  const venues = [pool, bar, farBar, restaurant, beach];
  const walks: Record<string, number> = { '1>0': 8, '2>0': 3, '1>4': 5, '2>4': -1 };
  const hops = (from: number, to: number): number => walks[`${from}>${to}`] ?? 99;

  it('pairs each served venue with its nearest open bar within reach', () => {
    expect(servedVenues(venues, hops, () => true)).toEqual([
      { venue: 0, bar: 2 },
      { venue: 4, bar: 1 },
    ]);
  });

  it('skips a closed bar for the next one, and a venue with none open', () => {
    expect(servedVenues(venues, hops, (venue) => venue !== 2)).toEqual([
      { venue: 0, bar: 1 },
      { venue: 4, bar: 1 },
    ]);
    expect(servedVenues(venues, hops, (venue) => venue !== 1 && venue !== 2)).toEqual([]);
  });

  it('serves nothing shut, and nothing past the reach', () => {
    expect(servedVenues(venues, hops, (venue) => venue !== 0)).toEqual([{ venue: 4, bar: 1 }]);
    expect(
      servedVenues(
        venues,
        () => WAITER_REACH + 1,
        () => true,
      ),
    ).toEqual([]);
  });

  it('has nothing to serve without a bar', () => {
    expect(
      servedVenues(
        [pool, restaurant, beach],
        () => 1,
        () => true,
      ),
    ).toEqual([]);
  });
});

describe('serveRound', () => {
  const thirst = Float32Array.from([0.1, 0.9, 0.2, 0.3, 0.4, 0.5, SERVED_BELOW]);

  it('serves only the thirsty, at most a tray, and charges the bar for each', () => {
    const round = serveRound([0, 1, 2, 3, 4, 5, 6], thirst, 100, 4);
    expect(round.served).toHaveLength(TRAY);
    expect(round.served.every((person) => thirst[person]! < SERVED_BELOW)).toBe(true);
    expect(round.earned).toBe(TRAY * 4);
  });

  it('serves nobody who is not staying there, and nothing to an empty venue', () => {
    expect(serveRound([1, 6], thirst, 100, 4)).toEqual({ served: [], earned: 0 });
    expect(serveRound([], thirst, 100, 4)).toEqual({ served: [], earned: 0 });
  });

  it('picks the same guests for the same tick, and others another time', () => {
    const staying = [0, 2, 3, 4, 5];
    expect(serveRound(staying, thirst, 7, 4)).toEqual(serveRound(staying, thirst, 7, 4));
    const picks = new Set(
      Array.from({ length: 20 }, (_, tick) => serveRound(staying, thirst, tick, 4).served.join()),
    );
    expect(picks.size).toBeGreaterThan(1);
  });
});
