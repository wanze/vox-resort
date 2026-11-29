import { describe, expect, it } from 'vitest';
import { RESTING } from '../../crowd/domain/crowd';
import { createGuests, type Guests } from '../../guests/domain/guests';
import type { Home } from '../../guests/domain/homes';
import { walksDog } from '../../pets/domain/owners';
import { PET_SECONDS } from '../../pets/domain/stops';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import type { Sighting } from './colony';
import { CAT_REACH, catStop, WATCH_SECONDS, type CatLookup } from './petting';

const HOMES: readonly Home[] = [{ key: 'hotel#0', id: 'hotel', label: 'Hotel', beds: 1000 }];
const guests: Guests = createGuests({
  count: 300,
  homes: HOMES,
  variants: 4,
  childVariant: 3,
  seed: 4,
});

const first = (test: (person: number) => boolean): number => {
  const person = Array.from({ length: guests.count }, (_, at) => at).find(test);
  if (person === undefined) throw new Error('nobody fits');
  return person;
};

const free = (person: number): boolean =>
  !walksDog(guests, person) && guests.parties[guests.party[person]!]!.wheelchair !== person;
const grownUp = first((person) => guests.child[person] === 0 && free(person));
const child = first((person) => guests.child[person] === 1 && free(person));
const walker = first((person) => walksDog(guests, person));

interface Claimed {
  cat: number;
  tame: boolean;
}

function lookup(bold: number, at = { x: 5, z: 0 }): CatLookup & { claims: Claimed[] } {
  const claims: Claimed[] = [];
  return {
    claims,
    sittingNear: (x, z, reach): Sighting | null =>
      Math.hypot(at.x - x, at.z - z) <= reach ? { cat: 2, x: at.x, z: at.z, bold } : null,
    claim: (cat, _x, _z, tame) => claims.push({ cat, tame }),
  };
}

const stops = (person: number, cats: CatLookup) =>
  Array.from({ length: 400 }, (_, tick) => catStop({ guests, person, node: 3, tick }, 0, 0, cats));

describe('catStop', () => {
  it('stops a passer-by for a sitting cat now and then, facing it, and claims the cat', () => {
    const cats = lookup(1);
    const pauses = stops(grownUp, cats).filter((pause) => pause !== null);
    expect(pauses.length).toBeGreaterThan(40);
    expect(pauses.length).toBeLessThan(200);
    expect(cats.claims).toHaveLength(pauses.length);
    for (const pause of pauses) expect(pause.heading).toBeCloseTo(Math.PI / 2);
    expect(pauses.every((pause) => pause.pose === DRAWN_POSE.pet)).toBe(true);
    expect(pauses[0]!.seconds).toBe(PET_SECONDS);
  });

  it('has a shy cat walk off oftener, the guest left standing to watch it go', () => {
    const cats = lookup(0);
    const pauses = stops(grownUp, cats).filter((pause) => pause !== null);
    const watched = pauses.filter((pause) => pause.pose === RESTING.standing);
    expect(watched.length).toBeGreaterThan(pauses.length / 2);
    expect(watched[0]!.seconds).toBe(WATCH_SECONDS);
    expect(cats.claims.filter((claim) => !claim.tame)).toHaveLength(watched.length);
  });

  it('stops a child oftener than a grown-up', () => {
    const count = (person: number) => stops(person, lookup(1)).filter(Boolean).length;
    expect(count(child)).toBeGreaterThan(count(grownUp));
  });

  it('never stops a dog walker, or anybody with no cat in reach', () => {
    expect(stops(walker, lookup(1)).every((pause) => pause === null)).toBe(true);
    const far = lookup(1, { x: CAT_REACH + 1, z: 0 });
    expect(stops(grownUp, far).every((pause) => pause === null)).toBe(true);
    expect(far.claims).toHaveLength(0);
  });
});
