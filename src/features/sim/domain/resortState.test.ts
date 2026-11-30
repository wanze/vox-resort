import { describe, expect, it } from 'vitest';
import { createBreakdowns } from './breakdowns';
import { settledFor } from './condition';
import {
  countArrivals,
  countPhoto,
  countReview,
  HISTORY_DAYS,
  reportOf,
  startDay,
} from './dayReport';
import { createGuests } from '../../guests/domain/guests';
import type { Home } from '../../guests/domain/homes';
import { createRandom } from '../../layout/domain/random';
import { createFootfall } from '../../overlays/domain/overlays';
import { createHappiness } from './happiness';
import { createLedger, record } from './ledger';
import { createCarrying, createLitter } from './litter';
import { createNeeds } from './needs';
import { createPhotos, NEVER, notePhoto } from './photos';
import { ratingFor } from './rating';
import { createPrestige, prestigeAfterDay } from './prestige';
import { closeSeason, firstSeason, startTally, tallyDay } from './season';
import { resortSnapshotSchema } from './resortSnapshot';
import { restoreResort, snapshotResort, type ResortState } from './resortState';
import { earn } from './takings';
import { createDay, createThoughts, tallyInto, think } from './thoughts';
import { createUpkeep } from './upkeep';
import { createGardens, tidinessOf, type Planting } from './gardens';

const HOMES: readonly Home[] = [{ key: 'hotel#0', id: 'hotel', label: 'Hotel', beds: 30 }];
const VENUES = [{ key: 'bar#0' }, { key: 'pool#0' }];
const LODGINGS = [{ key: 'hotel#0' }];
const STAFF = 6;
const PLANTINGS: readonly Planting[] = ['bed#0', 'hedge#0'].map((key, tileX) => ({
  key,
  id: key.split('#')[0]!,
  tileX,
  tileZ: 0,
  tilesX: 1,
  tilesZ: 1,
  work: key.startsWith('bed') ? 'water' : 'trim',
  nodes: [0],
}));

function stateFor(seed: number): ResortState {
  const guests = createGuests({ count: 40, homes: HOMES, variants: 4, childVariant: 3, seed });
  return {
    guests,
    needs: createNeeds(guests, seed),
    happiness: createHappiness(40),
    thoughts: createThoughts(40),
    thoughtDay: createDay(),
    carrying: createCarrying(40),
    litter: createLitter(6, 5),
    upkeep: createUpkeep(VENUES.length),
    gardens: createGardens(PLANTINGS),
    breakdowns: createBreakdowns(VENUES.length),
    venues: VENUES,
    lodgings: LODGINGS,
    takings: new Map(),
    names: new Map(),
    footfall: createFootfall(9),
    reviews: [],
    today: startDay(0),
    history: [],
    rating: ratingFor({ happiness: null, present: 0, housed: 0 }),
    prestige: createPrestige(),
    ledger: createLedger('sandbox', 0),
    arrivalsPlanned: 0,
    arrivalsAdmitted: 0,
    arrivals: createRandom(8),
    open: true,
    beds: { total: 30, taken: 0 },
    staffing: 'normal',
    staffOff: new Uint8Array(STAFF),
    prices: {},
    condition: new Map(),
    renovating: new Map(),
    constructing: new Map(),
    closing: new Map(),
    photos: createPhotos(40, 9),
  };
}

function played(): ResortState {
  const state = stateFor(5);
  state.needs.level.hunger[1] = 0.1;
  state.needs.level.health[3] = 0.35;
  state.happiness.level[2] = 0.3;
  think(state.thoughts, 3, 'filthy', 'Bar', 77);
  tallyInto(state.thoughtDay, 'filthy', 'Bar');
  state.carrying.nodes[4] = 5;
  state.litter.level[7] = 0.75;
  state.upkeep.level[1] = 0.4;
  state.gardens.tidiness[1] = 0.25;
  state.breakdowns.broken[1] = 1;
  state.breakdowns.since[1] = 300;
  state.breakdowns.worn[1] = 40;
  earn(state.takings, 'bar#0', 120);
  state.names = new Map([['bar#0', 'The Anchor']]);
  state.footfall.seen[2] = 11;
  state.footfall.mood[2] = 6.5;
  state.reviews = [
    {
      party: 2,
      family: 'Meier',
      partyKind: 'couple',
      name: 'Anna',
      nights: 4,
      stars: 4,
      complaint: 'filthy',
      praise: null,
      subject: 'Bar',
    },
  ];
  state.rating = { stars: 3.5, happiness: 0.6, housed: 0.9, cleanliness: 0.8 };
  state.ledger = record(createLedger('tycoon', 8000), 'visit', 35);
  state.arrivalsPlanned = 12;
  state.arrivalsAdmitted = 5;
  state.arrivals();
  state.arrivals();
  state.open = false;
  state.beds = { total: 30, taken: 18 };
  return state;
}

function reportedOn(state: ResortState, day: number) {
  return reportOf({
    counts: countReview(countArrivals(startDay(day), 6), 4),
    rating: state.rating,
    present: 22,
    beds: state.beds,
    ledger: state.ledger,
    thoughts: state.thoughtDay,
  });
}

describe('snapshotResort', () => {
  it('restores into a fresh resort so that it snapshots the same again', () => {
    const saved = snapshotResort(played());
    const fresh = stateFor(9);
    restoreResort(fresh, saved);
    expect(snapshotResort(fresh)).toEqual(saved);
    expect(resortSnapshotSchema.safeParse(saved).success).toBe(true);
  });

  it('keeps each planting’s tidiness, and a save from before gardeners loads every bed tidy', () => {
    const saved = snapshotResort(played());
    const fresh = stateFor(9);
    restoreResort(fresh, saved);
    expect(tidinessOf(fresh.gardens, 'hedge#0')).toBe(0.25);
    expect(fresh.gardens.plantings).toBe(PLANTINGS);
    const { gardens: _dropped, ...older } = saved;
    const old = stateFor(9);
    old.gardens.tidiness[0] = 0.5;
    restoreResort(old, older);
    expect([...old.gardens.tidiness]).toEqual([1, 1]);
  });

  it('carries the arrivals stream on where it was', () => {
    const state = played();
    const fresh = stateFor(9);
    restoreResort(fresh, snapshotResort(state));
    expect(fresh.arrivals()).toBe(state.arrivals());
  });

  it('bumps the litter version, so the drawing picks up the restored pieces', () => {
    const fresh = stateFor(9);
    restoreResort(fresh, snapshotResort(played()));
    expect(fresh.litter.version).toBe(1);
  });

  it('keeps the staffing level through a save', () => {
    const state = played();
    state.staffing = 'lean';
    const fresh = stateFor(9);
    restoreResort(fresh, snapshotResort(state));
    expect(fresh.staffing).toBe('lean');
  });

  it('keeps the staff gone home for the night through a save', () => {
    const state = played();
    state.staffOff = Uint8Array.of(0, 1, 1, 0, 0, 1);
    const fresh = stateFor(9);
    restoreResort(fresh, snapshotResort(state));
    expect([...fresh.staffOff]).toEqual([0, 1, 1, 0, 0, 1]);
  });

  it('has every worker on from a save before staff went home at night', () => {
    const state = played();
    state.staffOff = Uint8Array.of(0, 1, 1, 0, 0, 1);
    const { staffOff: _off, ...older } = snapshotResort(state);
    const fresh = stateFor(9);
    fresh.staffOff[2] = 1;
    restoreResort(fresh, resortSnapshotSchema.parse(older));
    expect([...fresh.staffOff]).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('keeps the reputation reached and the streaks through a save', () => {
    const state = played();
    let { prestige } = state;
    for (let day = 0; day < 9; day++) prestige = prestigeAfterDay(prestige, 4.1, day).prestige;
    state.prestige = prestige;
    state.history = [{ ...reportedOn(state, 6), reached: [3.5, 4] }];
    const saved = snapshotResort(state);
    expect(resortSnapshotSchema.safeParse(saved).success).toBe(true);
    const fresh = stateFor(9);
    restoreResort(fresh, resortSnapshotSchema.parse(saved));
    expect(fresh.prestige).toEqual(prestige);
    expect(fresh.history[0]!.reached).toEqual([3.5, 4]);
  });

  it('starts with nothing reached from a save before reputation', () => {
    const state = played();
    for (let day = 0; day < 7; day++) {
      state.prestige = prestigeAfterDay(state.prestige, 4.1, day).prestige;
    }
    const { prestige: _prestige, ...older } = snapshotResort(state);
    const fresh = stateFor(9);
    fresh.prestige = state.prestige;
    restoreResort(fresh, resortSnapshotSchema.parse(older));
    expect(fresh.prestige).toEqual(createPrestige());
  });

  it('brings a resort back to normal staffing from a save that hired per role and painted zones', () => {
    const { staffing: _staffing, ...newer } = snapshotResort(played());
    const older = {
      ...newer,
      hiring: { cleaner: 3, lifeguard: null, animator: null, mechanic: null },
      zones: new Int8Array(30).fill(-1),
    };
    const fresh = stateFor(9);
    fresh.staffing = 'generous';
    restoreResort(fresh, resortSnapshotSchema.parse(older));
    expect(fresh.staffing).toBe('normal');
  });

  it('keeps the day counts and the reports of the days before', () => {
    const state = played();
    state.history = [reportedOn(state, 3), reportedOn(state, 4)];
    state.today = countArrivals(startDay(5), 2);
    const saved = snapshotResort(state);
    const fresh = stateFor(9);
    restoreResort(fresh, saved);
    expect(fresh.history).toEqual(state.history);
    expect(fresh.today).toEqual({ from: 5, arrived: 2, left: 0, reviews: 0, reviewStars: 0 });
    expect(resortSnapshotSchema.safeParse(saved).success).toBe(true);
  });

  it('refuses a history longer than the days it keeps', () => {
    const state = played();
    state.history = Array.from({ length: HISTORY_DAYS + 1 }, (_, day) => reportedOn(state, day));
    expect(resortSnapshotSchema.safeParse(snapshotResort(state)).success).toBe(false);
  });

  it('reads a save from before events with no events column and no events counted', () => {
    const saved = snapshotResort(played());
    const { events: _today, ...today } = saved.ledger.today;
    const parsed = resortSnapshotSchema.parse({ ...saved, ledger: { ...saved.ledger, today } });
    expect(parsed.ledger.today.events).toBe(0);
    expect(parsed.today.events).toBeUndefined();
  });

  it('reads a day with fireworks and one from before them', () => {
    const state = played();
    const tally = { held: 1, audience: 80, called: 0, fireworks: 1, postponed: 1 };
    state.today = { ...state.today, events: tally };
    state.history = [{ ...reportedOn(state, 1), events: { held: 2, audience: 9, called: 0 } }];
    const parsed = resortSnapshotSchema.parse(snapshotResort(state));
    expect(parsed.today.events).toEqual(tally);
    expect(parsed.history[0]!.events?.fireworks ?? 0).toBe(0);
  });

  it('reads a day with a welcome and one from before it', () => {
    const state = played();
    state.today = { ...state.today, welcome: { welcomed: 7, gap: null } };
    state.history = [{ ...reportedOn(state, 1), welcome: { welcomed: 0, gap: 'no-stage' } }];
    const saved = snapshotResort(state);
    expect(resortSnapshotSchema.parse(saved).history[0]!.welcome?.gap).toBe('no-stage');
    expect(resortSnapshotSchema.parse(saved).today.welcome?.welcomed).toBe(7);
    const { welcome: _welcome, ...before } = saved.today;
    expect(resortSnapshotSchema.parse({ ...saved, today: before }).today.welcome).toBeUndefined();
  });

  it('refuses litter saved as a plain list', () => {
    const saved = snapshotResort(played());
    expect(resortSnapshotSchema.safeParse({ ...saved, litter: [...saved.litter] }).success).toBe(
      false,
    );
  });

  it("keeps the photo times, the heat and the day's photos through a save", () => {
    const state = played();
    notePhoto(state.photos, 4, 2, 600);
    const shot = { key: 'sunset@1,2', subject: 'Sunset', kind: 'sunset' as const, x: 8, y: 2 };
    state.today = countPhoto(state.today, { ...shot, z: 9, heading: 1, minute: 1260 });
    state.history = [{ ...reportedOn(state, 1), photos: state.today.photos! }];
    const saved = snapshotResort(state);
    expect(resortSnapshotSchema.safeParse(saved).success).toBe(true);
    const fresh = stateFor(9);
    restoreResort(fresh, saved);
    expect(fresh.photos.lastAt[4]).toBe(600);
    expect(fresh.photos.heat[2]).toBe(1);
    expect(fresh.today.photos).toEqual(state.today.photos);
    expect(fresh.history[0]!.photos).toEqual(state.today.photos);
  });

  it('keeps a sunrise through a save beside the kinds an older save has', () => {
    const state = played();
    const shot = { subject: 'Sunrise', x: 8, y: 2, z: 9, heading: 1, minute: 365 };
    state.today = countPhoto(state.today, { ...shot, key: 'sunrise@1,2', kind: 'sunrise' });
    state.today = countPhoto(state.today, { ...shot, key: 'sunset@1,2', kind: 'sunset' });
    const fresh = stateFor(9);
    restoreResort(fresh, resortSnapshotSchema.parse(snapshotResort(state)));
    expect(fresh.today.photos!.spots.map((spot) => spot.kind).toSorted()).toEqual([
      'sunrise',
      'sunset',
    ]);
  });

  it("keeps a photo's framing through a save, and reads a spot saved without one", () => {
    const state = played();
    const shot = { key: 'sea@1,2', subject: 'Sea', kind: 'sea' as const, x: 8, y: 2, z: 9 };
    state.today = countPhoto(state.today, { ...shot, heading: 1, minute: 600, fov: 52, tilt: 0 });
    const saved = snapshotResort(state);
    const fresh = stateFor(9);
    restoreResort(fresh, resortSnapshotSchema.parse(saved));
    expect(fresh.today.photos!.spots[0]).toMatchObject({ fov: 52, tilt: 0 });
    const { fov: _fov, tilt: _tilt, ...plain } = saved.today.photos!.spots[0]!;
    const before = { ...saved, today: { ...saved.today, photos: { taken: 1, spots: [plain] } } };
    const parsed = resortSnapshotSchema.parse(before).today.photos!.spots[0]!;
    expect('fov' in parsed || 'tilt' in parsed).toBe(false);
  });

  it('restores a save from before photos with nobody having taken one', () => {
    const state = played();
    notePhoto(state.photos, 4, 2, 600);
    const { photos: _photos, ...before } = snapshotResort(state);
    const fresh = stateFor(9);
    notePhoto(fresh.photos, 1, 3, 90);
    restoreResort(fresh, resortSnapshotSchema.parse(before));
    expect(fresh.photos.lastAt.every((at) => at === NEVER)).toBe(true);
    expect(fresh.photos.heat.every((heat) => heat === 0)).toBe(true);
    expect(fresh.today.photos).toBeUndefined();
  });

  it('keeps what each guest expects, and reads a save from before expectations as easy-going', () => {
    const state = played();
    state.happiness.expects[2] = 0.6;
    const saved = snapshotResort(state);
    const fresh = stateFor(9);
    restoreResort(fresh, resortSnapshotSchema.parse(saved));
    expect(fresh.happiness.expects[2]).toBeCloseTo(0.6);

    const { expects: _expects, ...happiness } = saved.happiness;
    restoreResort(fresh, resortSnapshotSchema.parse({ ...saved, happiness }));
    expect(fresh.happiness.expects.every((expects) => expects === 0)).toBe(true);
  });

  it("keeps the player's prices through a save", () => {
    const state = played();
    state.prices = { villa: 1.3, restaurant: 0.8 };
    const fresh = stateFor(9);
    restoreResort(fresh, resortSnapshotSchema.parse(snapshotResort(state)));
    expect(fresh.prices).toEqual({ villa: 1.3, restaurant: 0.8 });
  });

  it('reads a save from before prices at list price, and refuses a price out of range', () => {
    const { prices: _prices, ...before } = snapshotResort(played());
    expect(resortSnapshotSchema.parse(before).prices).toEqual({});
    const dear = { ...before, prices: { villa: 9 } };
    expect(resortSnapshotSchema.safeParse(dear).success).toBe(false);
  });

  it("keeps every building's wear and the renovations under way through a save", () => {
    const state = played();
    state.condition = new Map([
      ['bar#0', 0.42],
      ['hotel#0', 0.9],
    ]);
    state.renovating = new Map([['pool#0', 1_200]]);
    state.closing = new Map([['hotel#0', 640]]);
    const fresh = stateFor(9);
    restoreResort(fresh, resortSnapshotSchema.parse(snapshotResort(state)));
    expect([...fresh.condition]).toEqual([
      ['bar#0', 0.42],
      ['hotel#0', 0.9],
    ]);
    expect([...fresh.renovating]).toEqual([['pool#0', 1_200]]);
    expect([...fresh.closing]).toEqual([['hotel#0', 640]]);
  });

  it('keeps the buildings still going up through a save', () => {
    const state = played();
    state.constructing = new Map([['hotel#0', 2_400]]);
    const fresh = stateFor(9);
    restoreResort(fresh, resortSnapshotSchema.parse(snapshotResort(state)));
    expect([...fresh.constructing]).toEqual([['hotel#0', 2_400]]);
  });

  it('has nothing going up in a save from before buildings took time', () => {
    const { constructing: _constructing, ...before } = snapshotResort(played());
    const fresh = stateFor(9);
    fresh.constructing = new Map([['bar#0', 60]]);
    restoreResort(fresh, resortSnapshotSchema.parse(before));
    expect(fresh.constructing.size).toBe(0);
  });

  it('settles every standing building of a save from before ageing, each its own way worn', () => {
    const {
      condition: _condition,
      renovating: _renovating,
      closing: _closing,
      ...before
    } = snapshotResort(played());
    const fresh = stateFor(9);
    restoreResort(fresh, resortSnapshotSchema.parse(before));
    expect([...fresh.condition.keys()]).toEqual(['bar#0', 'pool#0', 'hotel#0']);
    expect([...fresh.condition]).toEqual([...settledFor(['bar#0', 'pool#0', 'hotel#0'])]);
    expect(fresh.renovating.size).toBe(0);
    expect(fresh.closing.size).toBe(0);
  });
});

describe('the seasons in a save', () => {
  it('round-trips the season, its tally and the reports of the last ones', () => {
    const state: ResortState = { ...played(), season: firstSeason(3) };
    state.seasonTally = tallyDay(startTally(), reportedOn(state, 4));
    state.seasons = [closeSeason(state.seasonTally, { ...firstSeason(0), number: 2 }, 900)];
    state.season = { number: 3, startedOn: 60, state: 'break' };
    const saved = resortSnapshotSchema.parse(snapshotResort(state));
    const fresh: ResortState = { ...stateFor(5), season: firstSeason(0) };
    restoreResort(fresh, saved, 70);
    expect(fresh.season).toEqual(state.season);
    expect(fresh.seasonTally).toEqual(state.seasonTally);
    expect(fresh.seasons).toEqual(state.seasons);
    expect(snapshotResort(fresh)).toEqual(saved);
  });

  it('keeps a season a debug jump started before day 0', () => {
    const state: ResortState = { ...played(), season: { ...firstSeason(0), startedOn: -24 } };
    state.seasons = [closeSeason(startTally(), state.season!, 0)];
    const saved = resortSnapshotSchema.parse(snapshotResort(state));
    expect(saved.season?.startedOn).toBe(-24);
    expect(saved.seasons?.[0]?.startedOn).toBe(-24);
  });

  it('keeps what the season paper reads from the tally and the reports through a save', () => {
    const spot = {
      key: 'sunset@pier',
      subject: 'Sunset at the Pier',
      kind: 'sunset' as const,
      count: 7,
      x: 1,
      y: 2,
      z: 3,
      heading: 0.5,
      minute: 1_200,
    };
    const story = {
      voices: [{ kind: 'queue-too-long' as const, subject: 'Tiki Bar', count: 30 }],
      events: { held: 4, audience: 120, called: 1, fireworks: 2 },
      photos: 41,
      topSpot: spot,
    };
    const state: ResortState = { ...played(), season: firstSeason(3) };
    state.seasonTally = { ...startTally(), ...story };
    state.seasons = [closeSeason(state.seasonTally, { ...firstSeason(0), number: 2 }, 900)];
    const saved = resortSnapshotSchema.parse(snapshotResort(state));
    const fresh: ResortState = { ...stateFor(5), season: firstSeason(0) };
    restoreResort(fresh, saved, 10);
    expect(fresh.seasonTally).toMatchObject(story);
    expect(fresh.seasons?.[0]).toMatchObject(story);
  });

  it('reads a season saved before the season paper with none of its fields', () => {
    const state: ResortState = { ...played(), season: firstSeason(3), seasonTally: startTally() };
    state.seasons = [closeSeason(startTally(), { ...firstSeason(0), number: 2 }, 900)];
    const saved = resortSnapshotSchema.parse(snapshotResort(state));
    expect(saved.seasons[0]).not.toHaveProperty('voices');
    expect(saved.seasons[0]).not.toHaveProperty('topSpot');
    expect(saved.seasonTally).not.toHaveProperty('events');
  });

  it('places a save from before seasons in one by its day, with an empty tally', () => {
    const { season: _season, seasons: _seasons, ...before } = snapshotResort(played());
    const fresh: ResortState = { ...stateFor(5), season: firstSeason(0) };
    restoreResort(fresh, resortSnapshotSchema.parse(before), 89);
    expect(fresh.season).toEqual({ number: 4, startedOn: 84, state: 'running' });
    expect(fresh.seasonTally).toEqual(startTally());
    expect(fresh.seasons).toEqual([]);
  });
});
