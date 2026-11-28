import { describe, expect, it } from 'vitest';
import { DOG_COATS } from '../../../../voxel-gen/props/dog.ts';
import { checkOutParty, createGuests, type Guests } from '../../guests/domain/guests';
import type { Home } from '../../guests/domain/homes';
import { coatOf, DOG_SHARE, dogRosterFor, dogWalkerOf, refreshDogRoster, walksDog } from './owners';

const HOMES: readonly Home[] = [{ key: 'hotel#0', id: 'hotel', label: 'Hotel', beds: 4000 }];

const guestsOf = (count = 2000): Guests =>
  createGuests({ count, homes: HOMES, variants: 4, childVariant: 3, seed: 9 });

const walkersOf = (guests: Guests): number[] =>
  guests.parties.map((_, party) => dogWalkerOf(guests, party)).filter((person) => person >= 0);

describe('who walks a dog', () => {
  it('gives about the share of parties a dog, held by one grown-up of theirs', () => {
    const guests = guestsOf();
    const walkers = walkersOf(guests);
    const share = walkers.length / guests.parties.length;
    expect(share).toBeGreaterThan(DOG_SHARE * 0.6);
    expect(share).toBeLessThan(DOG_SHARE * 1.4);
    for (const person of walkers) {
      expect(guests.child[person]).toBe(0);
      const party = guests.parties[guests.party[person]!]!;
      expect(party.members).toContain(person);
      expect(party.wheelchair).not.toBe(person);
    }
  });

  it('answers the same for a party every time, and the same coat for everyone in it', () => {
    const guests = guestsOf();
    expect(walkersOf(guests)).toEqual(walkersOf(guestsOf()));
    for (const party of guests.parties) {
      const coats = new Set(party.members.map((person) => coatOf(guests, person)));
      expect(coats.size).toBe(1);
      const coat = [...coats][0]!;
      expect(coat).toBeGreaterThanOrEqual(0);
      expect(coat).toBeLessThan(DOG_COATS);
    }
  });

  it('stops walking the dog on checking out, and the roster counts again on a new tick', () => {
    const guests = guestsOf();
    const roster = refreshDogRoster(dogRosterFor(guests.count), guests, 0);
    const walkers = Array.from(roster.walkers.subarray(0, roster.count));
    expect(walkers).toEqual(walkersOf(guests).toSorted((a, b) => a - b));
    const leaver = walkers[0]!;
    expect(walksDog(guests, leaver)).toBe(true);
    checkOutParty(guests, guests.party[leaver]!);
    expect(walksDog(guests, leaver)).toBe(false);
    refreshDogRoster(roster, guests, 0);
    expect(roster.count).toBe(walkers.length);
    refreshDogRoster(roster, guests, 1);
    expect(roster.count).toBe(walkers.length - 1);
    expect(Array.from(roster.walkers.subarray(0, roster.count))).not.toContain(leaver);
  });
});
