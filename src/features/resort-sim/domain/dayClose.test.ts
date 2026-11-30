import { describe, expect, it } from 'vitest';
import referenceJson from '../../../../fixtures/reference-resort.json';
import { createBookings } from '../../bookings/domain/bookings';
import { buildCostOf, nightPriceOf, priceOf } from '../../catalog/domain/prices';
import { createEvents } from '../../events/domain/eventRuns';
import { createGuests, presentCount } from '../../guests/domain/guests';
import { NO_HOME } from '../../guests/domain/homes';
import { referenceWorldOf } from '../../resort-prep/domain/referenceResort';
import { countArrivals, startDay } from '../../sim/domain/dayReport';
import { createHappiness } from '../../sim/domain/happiness';
import { createLedger } from '../../sim/domain/ledger';
import { lodgingsOn } from '../../sim/domain/lodgings';
import { NIGHT_NOISE_DISCOUNT } from '../../sim/domain/nightNoise';
import { createPrestige, STREAK_DAYS } from '../../sim/domain/prestige';
import { EMPTY_STARS, ratingFor } from '../../sim/domain/rating';
import { firstSeason, startTally } from '../../sim/domain/season';
import { wagesFor } from '../../sim/domain/staff';
import { maintenanceFor } from '../../sim/domain/takings';
import { createDay } from '../../sim/domain/thoughts';
import { createUpkeep } from '../../sim/domain/upkeep';
import { venuesOn } from '../../sim/domain/venues';
import { closeTheDay, paidShareFor, payTheBills, rateTheDay, type DayCloseState } from './dayClose';

const world = referenceWorldOf(referenceJson);
const [lodging] = lodgingsOn(world.placements);
const placed = world.placements.filter((placement) => placement.key === lodging!.key);
const venues = venuesOn(world.placements).slice(0, 4);
const home = { key: lodging!.key, id: lodging!.id, label: lodging!.label, beds: 4 };
const ROSTER = { cleaner: 2, lifeguard: 1, animator: 1, mechanic: 0, waiter: 0, gardener: 0 };

// The whole plot at full scenery, so a standing lodging is priced above its bare rate.
const fullScenery = { tilesX: 256, tilesZ: 256, value: new Float32Array(256 * 256).fill(1) };

function stateOf(overrides: Partial<DayCloseState> = {}): DayCloseState {
  const guests = createGuests({ count: 8, homes: [home], variants: 2, childVariant: 1, seed: 3 });
  return {
    plot: { placements: placed, props: world.props.slice(0, 3) },
    ledger: createLedger('sandbox', 0),
    roster: ROSTER,
    takings: new Map(),
    guests,
    lodgings: [lodging!],
    scenery: fullScenery,
    prices: {},
    condition: new Map(),
    lastNightNoise: new Map(),
    season: null,
    seasonTally: startTally(),
    happiness: createHappiness(guests.count),
    upkeep: createUpkeep(venues.length),
    venues,
    rating: ratingFor({ happiness: null, present: 0, housed: 0 }),
    prestige: createPrestige(),
    open: true,
    today: startDay(0),
    history: [],
    beds: { total: 4, taken: 4 },
    thoughtDay: createDay(),
    events: createEvents(guests.count),
    bookings: createBookings(),
    ...overrides,
  };
}

const housedOf = (state: DayCloseState): number =>
  Array.from(state.guests.home).filter(
    (each, person) => each !== NO_HOME && state.guests.present[person] === 1,
  ).length;

describe('payTheBills', () => {
  it('closes the day on the wages and the maintenance, and bills tonight into the new one', () => {
    const state = stateOf();
    payTheBills(state);
    const standing = [...state.plot.placements, ...state.plot.props];
    expect(state.ledger.yesterday.wages).toBe(-wagesFor(ROSTER));
    expect(state.ledger.yesterday.maintenance).toBe(
      -maintenanceFor(standing.map((placement) => buildCostOf(placement.id))),
    );
    expect(housedOf(state)).toBeGreaterThan(0);
    expect(state.ledger.today.night).toBeGreaterThan(0);
    expect(state.takings.get(home.key)).toBe(state.ledger.today.night);
  });

  it('prices a night by the setting of a lodging that stands, and bare where it is gone', () => {
    const standing = stateOf();
    payTheBills(standing);
    const gone = stateOf({ lodgings: [] });
    payTheBills(gone);
    const housed = housedOf(standing);
    expect(nightPriceOf(home.id, 1)).toBeGreaterThan(priceOf(home.id));
    expect(standing.ledger.today.night).toBe(housed * nightPriceOf(home.id, 1));
    expect(gone.ledger.today.night).toBe(housed * priceOf(home.id));
  });

  it('lets a run-down lodging for less a night, and charges more to keep it up', () => {
    const fresh = stateOf();
    payTheBills(fresh);
    const worn = stateOf({ condition: new Map([[home.key, 0]]) });
    payTheBills(worn);
    const housed = housedOf(worn);
    expect(worn.ledger.today.night).toBe(housed * nightPriceOf(home.id, 1, 0.7));
    // Two and a half times its 1 % share, give or take the rounding of each bill.
    const extra = buildCostOf(placed[0]!.id) * 0.01 * 1.5;
    const moved = fresh.ledger.yesterday.maintenance - worn.ledger.yesterday.maintenance;
    expect(Math.abs(moved - extra)).toBeLessThanOrEqual(1);
  });

  it('reads the share of the list price a bed is charged at, 1 where it is bare', () => {
    expect(paidShareFor(stateOf(), 0)).toBeCloseTo(nightPriceOf(home.id, 1) / priceOf(home.id));
    expect(paidShareFor(stateOf(), 0)).toBeGreaterThan(1);
    expect(paidShareFor(stateOf({ lodgings: [] }), 0)).toBe(1);
  });
});

describe('rateTheDay', () => {
  it('gives fewer stars for dirty venues than for clean ones, all else equal', () => {
    const clean = stateOf();
    rateTheDay(clean);
    const dirty = stateOf();
    dirty.upkeep.level.fill(0);
    rateTheDay(dirty);
    expect(presentCount(clean.guests)).toBeGreaterThan(0);
    expect(dirty.rating.cleanliness).toBe(0);
    expect(dirty.rating.stars).toBeLessThan(clean.rating.stars);
  });
});

describe('closeTheDay', () => {
  it('only restarts the counts on the day they started', () => {
    const state = stateOf({ today: countArrivals(startDay(3), 2) });
    closeTheDay(state, 3);
    expect(state.history).toEqual([]);
    expect(state.today).toEqual(startDay(3));
  });

  it('keeps a report of the day before on a later one', () => {
    const state = stateOf({ today: startDay(3) });
    closeTheDay(state, 4);
    expect(state.history.map((day) => day.day)).toEqual([3]);
    expect(state.today).toEqual(startDay(4));
  });

  it('notes a missed welcome when guests arrived and none was held', () => {
    const state = stateOf({ venues: [], today: countArrivals(startDay(3), 2) });
    closeTheDay(state, 4);
    expect(state.history[0]!.welcome).toEqual({ welcomed: 0, gap: 'no-stage' });
  });

  it('notes nothing when nobody arrived', () => {
    const state = stateOf({ venues: [], today: startDay(3) });
    closeTheDay(state, 4);
    expect(state.history[0]!.welcome).toBeUndefined();
  });
});

const emptied = (state: DayCloseState): DayCloseState => {
  state.guests.present.fill(0);
  return state;
};

describe('a season', () => {
  const good = { stars: 4.4, happiness: 0.9, housed: 1, cleanliness: 1 };

  it('keeps the stars of an empty resort on a season’s first morning, and only then', () => {
    const first = emptied(stateOf({ season: firstSeason(5), rating: good }));
    rateTheDay(first);
    expect(first.rating.stars).toBe(4.4);
    const later = emptied(stateOf({ season: firstSeason(5), rating: good }));
    later.seasonTally = { ...startTally(), days: 1 };
    rateTheDay(later);
    expect(later.rating.stars).toBe(EMPTY_STARS);
  });

  it('tallies the days of the season and none outside it', () => {
    const state = stateOf({ season: firstSeason(5), today: startDay(4) });
    closeTheDay(state, 5);
    expect(state.seasonTally.days).toBe(0);
    closeTheDay(state, 6);
    closeTheDay(state, 7);
    expect(state.seasonTally.days).toBe(2);
  });
});

function closeWeek(state: DayCloseState, from: number, days = STREAK_DAYS): void {
  state.today = startDay(from);
  for (let day = from + 1; day <= from + days; day++) closeTheDay(state, day);
}

describe('the reputation', () => {
  const fourStars = { stars: 4, happiness: 0.8, housed: 1, cleanliness: 1 };

  it('reaches a tier after a week at it, and says so on that day’s report', () => {
    const state = stateOf({ rating: fourStars });
    closeWeek(state, 10);
    expect(state.prestige.unlocked).toBe(4);
    expect(state.history.at(-1)!.reached).toEqual([3.5, 4]);
    expect(state.history.slice(0, -1).some((day) => day.reached)).toBe(false);
  });

  it('counts no day while the resort is shut, and keeps the streak through it', () => {
    const state = stateOf({ rating: fourStars });
    closeWeek(state, 10, STREAK_DAYS - 1);
    const shut = { ...state, open: false, rating: { ...fourStars, stars: 1 } };
    closeWeek(shut, 20, 3);
    expect(shut.prestige.streaks[0]).toBe(STREAK_DAYS - 1);
    const reopened = { ...shut, open: true, rating: fourStars };
    closeWeek(reopened, 30, 1);
    expect(reopened.prestige.unlocked).toBe(4);
  });

  it('counts no day of a season break, and tallies what the season reached', () => {
    const state = stateOf({ season: firstSeason(10), rating: fourStars });
    closeWeek(state, 10);
    expect(state.seasonTally.reached).toEqual([3.5, 4]);
    const broken = stateOf({ season: { ...firstSeason(10), state: 'break' }, rating: fourStars });
    closeWeek(broken, 10);
    expect(broken.prestige.streaks[0]).toBe(0);
  });
});

describe('a noisy night', () => {
  it('bills a lodging less its whole discount after the worst night, rounded once', () => {
    const noisy = stateOf({
      lastNightNoise: new Map([[home.key, { kind: 'noise', from: 'Club', felt: 1, woken: 4 }]]),
    });
    payTheBills(noisy);
    const factor = 1 - NIGHT_NOISE_DISCOUNT;
    expect(noisy.ledger.today.night).toBe(housedOf(noisy) * nightPriceOf(home.id, 1, factor));
  });

  it('bills as ever where no night was settled', () => {
    const quiet = stateOf();
    const other = stateOf({
      lastNightNoise: new Map([['elsewhere', { kind: 'noise', from: 'Club', felt: 1, woken: 4 }]]),
    });
    payTheBills(quiet);
    payTheBills(other);
    expect(other.ledger.today.night).toBe(quiet.ledger.today.night);
  });
});
