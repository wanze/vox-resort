import { describe, expect, it } from 'vitest';
import {
  accept,
  createBookings,
  offered,
  type BookingsState,
} from '../../bookings/domain/bookings';
import { peopleExpected, type Offer } from '../../bookings/domain/offers';
import { createEvents } from '../../events/domain/eventRuns';
import { createGuests } from '../../guests/domain/guests';
import { createRandom } from '../../layout/domain/random';
import { startDay } from '../../sim/domain/dayReport';
import { createHappiness } from '../../sim/domain/happiness';
import { createLedger } from '../../sim/domain/ledger';
import { createCarrying } from '../../sim/domain/litter';
import { createNeeds } from '../../sim/domain/needs';
import { createPrestige } from '../../sim/domain/prestige';
import { ratingFor } from '../../sim/domain/rating';
import { firstSeason, lastNightOf } from '../../sim/domain/season';
import { createDay, createThoughts } from '../../sim/domain/thoughts';
import type { ArrivalsState } from './arrivals';
import { admitBookedGroups, offerTheDay } from './bookingSteps';

const HOMES = [
  { key: 'villa#1', id: 'villa', label: 'Villa', beds: 12 },
  { key: 'bungalow#2', id: 'bungalow', label: 'Bungalow', beds: 8 },
];
const ARRIVAL_NODE = 7;

function stateOf(away: boolean): ArrivalsState {
  const guests = createGuests({
    count: 40,
    homes: HOMES,
    variants: 2,
    childVariant: 1,
    seed: 4,
    away,
  });
  return {
    router: {
      arrivalNode: ARRIVAL_NODE,
      receptionReachable: true,
      admit: () => {},
      sendHome: () => {},
    },
    guests,
    needs: createNeeds(guests, 1),
    happiness: createHappiness(guests.count),
    lodgings: [],
    scenery: { tilesX: 0, tilesZ: 0, value: new Float32Array(0) },
    prices: {},
    condition: new Map(),
    lastNightNoise: new Map(),
    closing: new Map(),
    renovating: new Map(),
    constructing: new Map(),
    events: createEvents(guests.count),
    homeEarly: new Set(),
    nightOwls: new Set(),
    carrying: createCarrying(guests.count),
    thoughts: createThoughts(guests.count),
    thoughtDay: createDay(),
    venues: [],
    unreachable: new Set(),
    bookings: createBookings(),
    today: startDay(0),
    rating: ratingFor({ happiness: 1, present: 1, housed: 1, cleanliness: 1 }),
    open: true,
    season: null,
    arrivalsPlanned: 10,
    arrivalsAdmitted: 0,
    newcomers: [],
    arrivals: createRandom(8),
    beds: { total: 20, taken: 0 },
  };
}

const groupOffer = (over: Partial<Offer> = {}): Offer => ({
  id: 1,
  operator: 'Sunshine Tours',
  kind: 'family',
  parties: 2,
  arrivesOn: 3,
  nights: 5,
  premium: 0.3,
  promisedStars: 4,
  bonusShare: 0.3,
  requirements: [],
  expiresOn: 2,
  ...over,
});

const bookedWith = (offer: Offer): BookingsState =>
  accept(offered(createBookings(), offer, 9), offer.id).state;

const collecting = () => {
  const calls: (readonly number[])[] = [];
  return { calls, admit: (arrived: readonly number[]) => calls.push(arrived) };
};

describe('admitBookedGroups', () => {
  it('turns the whole group away at the door of a closed resort', () => {
    const state = stateOf(true);
    const offer = groupOffer({ arrivesOn: 0, parties: 2 });
    state.bookings = bookedWith(offer);
    const { calls, admit } = collecting();
    admitBookedGroups(state, 0, false, admit);
    expect(calls).toEqual([]);
    expect(state.today.turnedAway).toBe(peopleExpected({ kind: offer.kind, parties: 2 }));
    expect(state.bookings.accepted).toEqual([]);
    expect(state.bookings.settled[0]).toMatchObject({ id: 1, outcome: 'failed' });
  });

  it('ends a group’s stay with the season', () => {
    const state = stateOf(true);
    state.season = firstSeason(0);
    const arrivesOn = lastNightOf(state.season);
    state.bookings = bookedWith(groupOffer({ arrivesOn, nights: 5 }));
    const { calls, admit } = collecting();
    admitBookedGroups(state, arrivesOn, true, admit);
    const admitted = calls.flat();
    expect(admitted.length).toBeGreaterThan(0);
    for (const person of admitted) expect(state.guests.nights[person]).toBe(1);
  });
});

describe('offerTheDay', () => {
  it('brings no offer outside a season', () => {
    const resort = {
      bookings: createBookings(),
      season: null,
      prestige: createPrestige(),
      ledger: createLedger('tycoon', 1000),
      beds: { total: 20 },
    };
    expect(offerTheDay(resort, 0)).toEqual([]);
    expect(resort.bookings.open).toEqual([]);
  });
});
