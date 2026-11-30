import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { GUEST_NEEDS, TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import referenceJson from '../../../../fixtures/reference-resort.json';
import type { GuestNeed, Shelter } from '../../../../voxel-gen/voxelgen.ts';
import { binReachOf } from '../../catalog/domain/objectTypes';
import { seatSiteOf } from '../../catalog/domain/placementFacts';
import { seatSpotsFor } from '../../crowd/domain/seating';
import {
  createCrowd,
  holdAt,
  isOffPlot,
  isRoaming,
  isWaiting,
  MAX_STEP,
  releaseTo,
  reseatCrowd,
  RESTING,
  restingOn,
  restoreCrowd,
  seatIsFree,
  sitsDown,
  snapshotCrowd,
  stepCrowd,
  takeOffPlot,
  type Crowd,
} from '../../crowd/domain/crowd';
import { blockedAt } from '../../crowd/domain/sandGrid';
import type { SeatSpot } from '../../crowd/domain/seating';
import {
  BEACH_SURFACE,
  walkNetworkFor,
  type PavedTile,
  type WalkNetwork,
} from '../../crowd/domain/walkNetwork';
import {
  bedCount,
  checkOutParty,
  createGuests,
  homeOf,
  partyOf,
  presentCount,
  restoreGuests,
  snapshotGuests,
  type Guests,
} from '../../guests/domain/guests';
import { createRandom } from '../../layout/domain/random';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import { ownedSpan } from '../../land/domain/landRights';
import { terrainFor } from '../../layout/domain/terrain';
import { referenceWorldOf } from '../../resort-prep/domain/referenceResort';
import { planOfWorld } from '../../resort-prep/domain/savedWorld';
import { NO_HOME, type Home } from '../../guests/domain/homes';
import type { LevelProvider } from '../../layout/domain/elevation';
import { beachDepthAt, shoreFor, terrainAt } from '../../layout/domain/shoreline';
import { createNeeds, decayNeeds, restoreNeeds, snapshotNeeds, type Needs } from './needs';
import { nodeIndexFor } from '../../crowd/domain/nearestNode';
import { doorsFor } from './doors';
import type { CartStand } from './cartStands';
import { gatewaysOn, type Gateway } from './gateways';
import { lodgingFor, lodgingsOn, type Lodging } from './lodgings';
import {
  binCoverFor,
  createCarrying,
  createLitter,
  litterSummary,
  pickUp,
  stepWith,
} from './litter';
import { mix } from '../../random/domain/hash';
import { bedtimeOf, homeHoursOf } from './night';
import { MAX_QUEUE_SHOWN, queueLaneFor, sandLaneFor } from './queueLane';
import { sandRoutesFor } from './sandRoute';
import { ARCHETYPES } from './archetypes';
import { beachVenueFor, isBeach, LOUNGER_RELIEF, SHADE_RELIEF } from './beach';
import type { ShadeMap } from './shade';
import { crowdScaleFor } from './crowdRate';
import { arrivalsDueBy, bedsOn, checkInDue, runCheckIn, wavesDue } from './checkIn';
import { createHappiness, meanHappiness } from './happiness';
import { arrivalsFor, ratingFor } from './rating';
import { createBreakdowns, isBroken, type Breakdowns } from './breakdowns';
import { burnTheSunbathers, hurt, mishap } from './incidents';
import { createRouter, type Router } from './router';
import { routerPerPerson, routerVenuesMatch } from './routerSnapshot';
import { guestsSnapshotSchema } from './resortSnapshot';
import { advanceClock, createSimClock, SPEED_DAY_SECONDS, withSpeed } from './simClock';
import { reliefAt, shelterOf, venuesOn, type Venue } from './venues';
import { isOpenIn, weatherEffect, type Weather } from './weather';
import { carryUpkeep, cleanliness, createUpkeep, NEEDS_CLEANING, type Upkeep } from './upkeep';
import { onDuty, rosterFor, SEEDED_STAFF, STAFF_ROLES, staffPool, workplacesOf } from './staff';
import { VISIT } from './occupancy';
import { venuePull } from './pricing';
import { createStaffRouter, meanCleanliness } from './staffRouter';

const FLAT: LevelProvider = () => 0;

const street = (length: number): PavedTile[] =>
  Array.from({ length }, (_, tileX) => ({ tileX, tileZ: 0, y: 0 }));

const networkOf = (paved: PavedTile[]): WalkNetwork =>
  walkNetworkFor({ paved, levelOf: FLAT, shore: null, tilesX: 40 });

const nodeAt = (network: WalkNetwork, tileX: number, tileZ = 0): number =>
  network.nodes.findIndex((node) => node.tileX === tileX && node.tileZ === tileZ);

const NOON = 12 * 60;

const HOMES: readonly Home[] = [{ key: 'hotel#0', id: 'hotel', label: 'Hotel', beds: 40 }];

const guests: Guests = createGuests({
  count: 60,
  homes: HOMES,
  variants: 4,
  childVariant: 3,
  seed: 5,
});

const bakery = (tileX: number): Venue => ({
  key: 'bakery#0',
  id: 'bakery',
  label: 'Bakery',
  role: 'food',
  satisfies: [{ need: 'hunger', amount: 0.5 }],
  capacity: 8,
  dwellSeconds: { min: 240, max: 480 },
  x: (tileX + 0.5) * TILE_VOXELS,
  z: -0.5 * TILE_VOXELS,
  tileX,
  tileZ: -1,
  tilesX: 1,
  tilesZ: 1,
  doors: [],
});

const wanting = (person: number, need: GuestNeed | null): Needs => {
  const needs = createNeeds(guests, 7);
  for (let other = 0; other < guests.count; other++) {
    for (const each of GUEST_NEEDS) needs.level[each][other] = 1;
  }
  if (need !== null) needs.level[need][person] = 0;
  return needs;
};

const spotless = (venues: number): (() => Upkeep) => {
  const upkeep = createUpkeep(venues);
  return () => upkeep;
};

type Heard = NonNullable<Parameters<typeof createRouter>[0]['onThought']>;

type EventParts = Pick<
  Parameters<typeof createRouter>[0],
  'upLate' | 'eventStay' | 'onWoke' | 'outLate' | 'onNightOver' | 'hostsEvent'
>;

const hearing = (): { heard: [number, string, string | null][]; onThought: Heard } => {
  const heard: [number, string, string | null][] = [];
  return { heard, onThought: (person, kind, subject) => heard.push([person, kind, subject]) };
};

const routerOn = (
  network: WalkNetwork,
  venues: readonly Venue[],
  needs: Needs,
  night: {
    readonly lodgings: readonly Lodging[];
    readonly tickOfDay: () => number;
    readonly gateways?: readonly Gateway[];
    readonly onLeave?: (person: number) => void;
    readonly onVisited?: (person: number, venue: Venue) => void;
    readonly onThought?: Heard;
    readonly events?: EventParts;
    readonly shade?: ShadeMap;
    readonly priceAppeal?: (venue: number) => number;
    readonly conditionOf?: (venue: number) => number;
    readonly shut?: (venue: number) => boolean;
    readonly unbuilt?: (venue: number) => boolean;
    readonly cartStands?: () => readonly CartStand[];
  } = {
    lodgings: [],
    tickOfDay: () => NOON,
  },
  roamsBeach = true,
  weather: Weather = 'clear',
): { router: ReturnType<typeof createRouter>; crowd: Crowd; upkeep: Upkeep } => {
  let crowd: Crowd | null = null;
  const upkeep = createUpkeep(venues.length);
  const router = createRouter({
    guests,
    needs,
    venues,
    lodgings: night.lodgings,
    gateways: night.gateways ?? [],
    onLeave: night.onLeave ?? (() => {}),
    onVisited: night.onVisited ?? (() => {}),
    ...(night.onThought ? { onThought: night.onThought } : {}),
    ...night.events,
    network,
    tickOfDay: night.tickOfDay,
    crowd: () => crowd!,
    upkeep: () => upkeep,
    weather: () => weather,
    ...(night.shade ? { shade: () => night.shade ?? null } : {}),
    ...(night.priceAppeal ? { priceAppeal: night.priceAppeal } : {}),
    ...(night.conditionOf ? { conditionOf: night.conditionOf } : {}),
    ...(night.shut ? { shut: night.shut } : {}),
    ...(night.unbuilt ? { unbuilt: night.unbuilt } : {}),
    ...(night.cartStands ? { cartStands: night.cartStands } : {}),
    seed: 13,
  });
  crowd = createCrowd({
    network,
    count: guests.count,
    variants: 4,
    seed: 3,
    routeOf: (person, at) => router.step(person, at),
    roamsBeach,
  });
  for (let person = 0; person < crowd.count; person++) {
    crowd.x[person] = 0;
    crowd.z[person] = 0;
  }
  return { router, crowd, upkeep };
};

describe('createRouter', () => {
  it('walks a hungry guest towards the bakery from anywhere along the corridor', () => {
    const network = networkOf(street(8));
    const needs = wanting(0, 'hunger');
    const { router } = routerOn(network, [bakery(7)], needs);
    for (const tileX of [0, 2, 5]) {
      expect(router.step(0, nodeAt(network, tileX)), `tile ${tileX}`).toBe(
        nodeAt(network, tileX + 1),
      );
    }
  });

  it('leaves a guest on the sand by day, even with an errand to run', () => {
    const network = networkOf(street(8));
    const { router } = routerOn(network, [bakery(7)], wanting(0, 'hunger'));
    router.step(0, nodeAt(network, 0));
    expect(router.goalOf(0)).not.toBeNull();
    expect(router.offTheSand(0)).toBe(false);
    expect(router.offTheSand(-1)).toBe(false);
  });

  it('leaves a content guest to wander', () => {
    const network = networkOf(street(8));
    const { router } = routerOn(network, [bakery(7)], wanting(0, null));
    expect(router.step(0, nodeAt(network, 0))).toBe(-1);
  });

  it('leaves a guest to wander when nothing on the plot serves what they want', () => {
    const network = networkOf(street(8));
    const { router } = routerOn(network, [bakery(7)], wanting(0, 'hygiene'));
    expect(router.step(0, nodeAt(network, 0))).toBe(-1);
  });

  it('hears a hungry guest on a plot with nothing to eat say so, and a content one say nothing', () => {
    const network = networkOf(street(8));
    const { heard, onThought } = hearing();
    const night = { lodgings: [], tickOfDay: () => NOON, onThought };
    const shut = { ...bakery(7), satisfies: [{ need: 'fun' as const, amount: 0.5 }] };
    routerOn(network, [shut], wanting(0, 'hunger'), night).router.step(0, nodeAt(network, 0));
    routerOn(network, [shut], wanting(1, null), night).router.step(1, nodeAt(network, 0));
    expect(heard).toEqual([[0, 'nothing-for', 'hunger']]);
  });

  it('holds a guest inside for the declared dwell, and feeds them on the way out', () => {
    const network = networkOf(street(8));
    const needs = wanting(0, 'hunger');
    const { router, crowd } = routerOn(network, [bakery(7)], needs);
    const door = nodeAt(network, 7);
    router.step(0, nodeAt(network, 0));
    expect(router.goalOf(0)?.key).toBe('bakery#0');

    expect(router.step(0, door)).toBe(-1);
    expect(isWaiting(crowd, 0), 'walked straight through the bakery').toBe(true);
    expect(needs.level.hunger[0]).toBe(0);
    expect(router.occupancyOf('bakery#0')).toEqual({ inside: 1, waiting: 0 });

    for (let tick = 1; tick <= 8; tick++) router.tick(tick);
    expect(needs.level.hunger[0]).toBeCloseTo(0.5);
    expect(isWaiting(crowd, 0)).toBe(false);
    expect(router.occupancyOf('bakery#0')).toEqual({ inside: 0, waiting: 0 });
  });

  it('counts who is inside by index, and nobody past the list', () => {
    const network = networkOf(street(8));
    const { router } = routerOn(network, [bakery(7)], wanting(0, 'hunger'));
    router.step(0, nodeAt(network, 0));
    expect(router.occupantsAt(0)).toBe(0);
    router.step(0, nodeAt(network, 7));
    expect(router.occupantsAt(0)).toBe(1);
    expect(router.occupantsAt(5)).toBe(0);
  });

  it('wears the venue a visit was made to, on the way out with the relief', () => {
    const network = networkOf(street(8));
    const needs = wanting(0, 'hunger');
    const { router, upkeep } = routerOn(network, [bakery(7)], needs);
    router.step(0, nodeAt(network, 0));
    router.step(0, nodeAt(network, 7));
    expect(cleanliness(upkeep, 0)).toBe(1);

    for (let tick = 1; tick <= 8; tick++) router.tick(tick);
    expect(needs.level.hunger[0]).toBeCloseTo(0.5);
    expect(cleanliness(upkeep, 0)).toBeLessThan(1);
  });

  it('reports a visit that ran its course once, with the venue it was made to', () => {
    const network = networkOf(street(8));
    const visited: [number, string][] = [];
    const { router } = routerOn(network, [bakery(7)], wanting(0, 'hunger'), {
      lodgings: [],
      tickOfDay: () => NOON,
      onVisited: (person, venue) => visited.push([person, venue.key]),
    });
    router.step(0, nodeAt(network, 0));
    router.step(0, nodeAt(network, 7));
    expect(visited, 'reported on arrival').toEqual([]);

    for (let tick = 1; tick <= 8; tick++) router.tick(tick);
    expect(visited).toEqual([[0, 'bakery#0']]);
  });

  it('aims a party member who decided nothing at the venue their sibling chose', () => {
    const network = networkOf(street(8));
    const person = [...Array(guests.count).keys()].find(
      (candidate) => partyOf(guests, candidate).length > 1,
    )!;
    const sibling = partyOf(guests, person).find((member) => member !== person)!;
    const { router } = routerOn(network, [bakery(7)], wanting(person, 'hunger'));

    router.step(person, nodeAt(network, 0));
    expect(router.goalOf(sibling)?.key).toBe('bakery#0');
    expect(router.step(sibling, nodeAt(network, 3))).toBe(nodeAt(network, 4));
  });

  it('keeps a slower sibling on the way to a venue the first one out has already left', () => {
    const network = networkOf(street(8));
    const person = [...Array(guests.count).keys()].find(
      (candidate) => partyOf(guests, candidate).length > 1,
    )!;
    const sibling = partyOf(guests, person).find((member) => member !== person)!;
    const needs = wanting(person, 'hunger');
    const drinks = {
      ...bakery(0),
      key: 'kiosk#0',
      satisfies: [{ need: 'thirst' as const, amount: 0.5 }],
    };
    const { router } = routerOn(network, [bakery(7), drinks], needs);

    router.step(person, nodeAt(network, 6));
    router.step(person, nodeAt(network, 7));
    needs.level.thirst[person] = 0;
    for (let tick = 1; tick <= 8; tick++) router.tick(tick);
    router.step(person, nodeAt(network, 7));

    expect(router.goalOf(person)?.key).toBe('kiosk#0');
    expect(router.goalOf(sibling)?.key, 'turned round on the way').toBe('bakery#0');
    expect(router.step(sibling, nodeAt(network, 3))).toBe(nodeAt(network, 4));
  });

  it('builds one field per venue and no more, however many guests walk to it', () => {
    const network = networkOf(street(8));
    const needs = wanting(0, 'hunger');
    needs.level.hunger[1] = 0;
    const { router } = routerOn(network, [bakery(7)], needs);
    expect(router.fieldCount).toBe(0);
    router.step(0, nodeAt(network, 0));
    expect(router.fieldCount).toBe(1);
    router.step(1, nodeAt(network, 2));
    expect(router.fieldCount).toBe(1);
  });

  it('leaves a guest to wander towards a venue with no door at all', () => {
    const network = networkOf(street(8));
    const stranded = { ...bakery(3), tileZ: 5, z: 5.5 * TILE_VOXELS };
    const { router } = routerOn(network, [stranded], wanting(0, 'hunger'));
    expect(router.step(0, nodeAt(network, 0))).toBe(-1);
    expect(router.goalOf(0)).toBeNull();
  });

  const threeApart = (): [number, number, number] => {
    const parties = new Set<number>();
    const found: number[] = [];
    for (let person = 0; person < guests.count && found.length < 3; person++) {
      const party = guests.party[person]!;
      if (parties.has(party)) continue;
      parties.add(party);
      found.push(person);
    }
    return found as [number, number, number];
  };

  const famished = (): Needs => {
    const needs = wanting(0, 'hunger');
    for (let person = 0; person < guests.count; person++) needs.level.hunger[person] = 0;
    return needs;
  };

  it('walks a guest past the bakeries that are filling up, with no line at any of them', () => {
    const network = networkOf(street(40));
    const holdsOne = (tileX: number, key: string): Venue => ({
      ...bakery(tileX),
      key,
      capacity: 1,
    });
    const near = [holdsOne(25, 'bakery#0'), holdsOne(35, 'bakery#1')];
    const far = holdsOne(0, 'bakery#2');
    const standing = [...near, far];
    const [first, second, third] = threeApart();
    const at = nodeAt(network, 30);

    const quiet = routerOn(network, standing, famished());
    quiet.router.step(third, at);
    expect(near.map((venue) => venue.key)).toContain(quiet.router.goalOf(third)?.key);

    const { router } = routerOn(network, standing, famished());
    const walkIn = (person: number): void => {
      router.step(person, at);
      const goal = router.goalOf(person)!;
      router.step(person, nodeAt(network, goal.tileX));
    };
    walkIn(first);
    walkIn(second);
    expect(router.visitOf(first)?.venue.key).not.toBe(router.visitOf(second)?.venue.key);
    for (const venue of near)
      expect(router.occupancyOf(venue.key)).toEqual({ inside: 1, waiting: 0 });

    router.step(third, at);
    expect(router.goalOf(third)?.key).toBe('bakery#2');
  });

  it('answers the venue a guest is inside by its index, and nothing once they leave', () => {
    const network = networkOf(street(40));
    const standing = [
      { ...bakery(25), key: 'bakery#0' },
      { ...bakery(35), key: 'bakery#1' },
    ];
    const needs = wanting(0, 'hunger');
    const { router } = routerOn(network, standing, needs);
    expect(router.venueIndexOf(0), 'before any visit').toBe(-1);
    router.step(0, nodeAt(network, 30));
    const chosen = router.goalOf(0)!;
    router.step(0, nodeAt(network, chosen.tileX));
    expect(router.visitOf(0)?.waiting).toBe(false);
    expect(router.venueIndexOf(0)).toBe(standing.indexOf(chosen));
    for (let tick = 1; tick <= 12; tick++) router.tick(tick);
    expect(router.visitOf(0)).toBeNull();
    expect(router.venueIndexOf(0)).toBe(-1);
  });

  it('sends a guest to the other bakery on the way out of one, and forgets it on a rebuild', () => {
    const network = networkOf(street(40));
    const east = { ...bakery(25), key: 'bakery#0' };
    const west = { ...bakery(35), key: 'bakery#1' };
    const standing = [east, west];
    const needs = wanting(0, 'hunger');
    const { router } = routerOn(network, standing, needs);
    const at = nodeAt(network, 30);

    router.step(0, at);
    const chosen = router.goalOf(0)!;
    const other = standing.find((venue) => venue.key !== chosen.key)!;
    router.step(0, nodeAt(network, chosen.tileX));
    expect(router.visitOf(0)?.venue.key).toBe(chosen.key);
    for (let tick = 1; tick <= 12; tick++) router.tick(tick);
    expect(router.visitOf(0)).toBeNull();

    needs.level.hunger[0] = 0;
    router.step(0, nodeAt(network, chosen.tileX));
    expect(router.goalOf(0)?.key, 'walked straight back into the one they left').toBe(other.key);

    router.rebuild(standing, [], [], network);
    needs.level.hunger[0] = 0;
    router.step(0, at);
    expect(router.goalOf(0)?.key).toBe(chosen.key);
  });

  it('throws away its fields and its goals when the graph is rebuilt', () => {
    const network = networkOf(street(8));
    const { router } = routerOn(network, [bakery(7)], wanting(0, 'hunger'));
    router.step(0, nodeAt(network, 0));
    expect(router.fieldCount).toBe(1);
    expect(router.goalOf(0)).not.toBeNull();

    const rebuilt = networkOf(street(10));
    router.rebuild([bakery(9)], [], [], rebuilt);
    expect(router.fieldCount).toBe(0);
    expect(router.goalOf(0)).toBeNull();
  });
});

const gateway = (tileX: number): Gateway => ({
  key: 'entrance#0',
  tileX,
  tileZ: -1,
  tilesX: 1,
  tilesZ: 1,
  x: (tileX + 0.5) * TILE_VOXELS,
  z: -0.5 * TILE_VOXELS,
  doors: [],
});

const cheaper = (choices: (string | undefined)[]): number =>
  choices.filter((key) => key === 'bakery#1').length;

describe('a venue priced off its list', () => {
  const network = networkOf(street(13));
  const bakeries = [bakery(2), { ...bakery(10), key: 'bakery#1' }];
  const hungry = (): Needs => {
    const needs = createNeeds(guests, 7);
    for (const need of GUEST_NEEDS) needs.level[need].fill(1);
    needs.level.hunger.fill(0);
    return needs;
  };
  const choicesWith = (priceAppeal?: (venue: number) => number): (string | undefined)[] => {
    const night = { lodgings: [], tickOfDay: () => NOON, ...(priceAppeal ? { priceAppeal } : {}) };
    const { router } = routerOn(network, bakeries, hungry(), night);
    return Array.from({ length: guests.count }, (_, person) => {
      router.step(person, nodeAt(network, 6));
      return router.goalOf(person)?.key;
    });
  };

  it('chooses exactly as before while every venue is at list price', () => {
    expect(choicesWith(() => venuePull(1))).toEqual(choicesWith());
  });

  it('sends more guests to the cheaper of two bakeries', () => {
    const plain = cheaper(choicesWith());
    const priced = cheaper(choicesWith((venue) => (venue === 0 ? venuePull(2) : 1)));
    expect(plain).toBeGreaterThan(0);
    expect(plain).toBeLessThan(guests.count);
    expect(priced).toBeGreaterThan(plain);
  });
});

describe('a worn venue', () => {
  const network = networkOf(street(13));
  const bakeries = [bakery(2), { ...bakery(10), key: 'bakery#1' }];
  const hungry = (): Needs => {
    const needs = createNeeds(guests, 7);
    for (const need of GUEST_NEEDS) needs.level[need].fill(1);
    needs.level.hunger.fill(0);
    return needs;
  };
  const choicesWith = (conditionOf?: (venue: number) => number): (string | undefined)[] => {
    const night = { lodgings: [], tickOfDay: () => NOON, ...(conditionOf ? { conditionOf } : {}) };
    const { router } = routerOn(network, bakeries, hungry(), night);
    return Array.from({ length: guests.count }, (_, person) => {
      router.step(person, nodeAt(network, 6));
      return router.goalOf(person)?.key;
    });
  };

  it('chooses exactly as before while every venue is as new', () => {
    expect(choicesWith(() => 1)).toEqual(choicesWith());
  });

  it('sends fewer guests to the run-down one of two bakeries', () => {
    const plain = cheaper(choicesWith());
    const worn = cheaper(choicesWith((venue) => (venue === 1 ? 0 : 1)));
    expect(plain).toBeGreaterThan(0);
    expect(worn).toBeLessThan(plain);
  });

  it('turns away at the door a guest who set off before it shut for renovation, and says why', () => {
    const street8 = networkOf(street(8));
    const { heard, onThought } = hearing();
    let shut = false;
    const night = { lodgings: [], tickOfDay: () => NOON, onThought, shut: () => shut };
    const { router } = routerOn(street8, [bakery(7)], hungry(), night);
    router.step(0, nodeAt(street8, 0));
    expect(router.goalOf(0)?.key).toBe('bakery#0');

    shut = true;
    expect(router.step(0, nodeAt(street8, 7))).toBe(-1);
    expect(router.visitOf(0)).toBeNull();
    expect(heard[0]).toEqual([0, 'renovating', 'Bakery']);
  });
});

describe('a venue still going up', () => {
  const network = networkOf(street(13));
  const bakeries = [bakery(2), { ...bakery(10), key: 'bakery#1' }];

  it('is passed over without a word, as if it were not there', () => {
    const needs = createNeeds(guests, 7);
    for (const need of GUEST_NEEDS) needs.level[need].fill(1);
    needs.level.hunger.fill(0);
    const { heard, onThought } = hearing();
    const night = {
      lodgings: [],
      tickOfDay: () => NOON,
      onThought,
      unbuilt: (at: number) => at === 0,
    };
    const { router } = routerOn(network, bakeries, needs, night);
    router.step(0, nodeAt(network, 2));
    expect(router.goalOf(0)?.key).toBe('bakery#1');
    expect(heard).toEqual([]);
  });
});

describe('a venue shut for renovation', () => {
  const network = networkOf(street(13));
  const bakeries = [bakery(2), { ...bakery(10), key: 'bakery#1' }];
  const hungry = (): Needs => {
    const needs = createNeeds(guests, 7);
    for (const need of GUEST_NEEDS) needs.level[need].fill(1);
    needs.level.hunger.fill(0);
    return needs;
  };
  const choosingWith = (shut: number) => {
    const { heard, onThought } = hearing();
    const night = {
      lodgings: [],
      tickOfDay: () => NOON,
      onThought,
      shut: (at: number) => at === shut,
    };
    const { router } = routerOn(network, bakeries, hungry(), night);
    router.step(0, nodeAt(network, 6));
    return { goal: router.goalOf(0)?.key, heard };
  };

  it('sends a guest whose pick it is to the other one, minding the longer walk', () => {
    const wished = choosingWith(-1).goal;
    const shut = wished === 'bakery#0' ? 0 : 1;
    const { goal, heard } = choosingWith(shut);
    expect(goal).toBeDefined();
    expect(goal).not.toBe(wished);
    expect(heard).toEqual([[0, 'renovating', 'Bakery']]);
  });

  it('says nothing to a guest who would have gone elsewhere anyway', () => {
    const wished = choosingWith(-1).goal;
    const { goal, heard } = choosingWith(wished === 'bakery#0' ? 1 : 0);
    expect(goal).toBe(wished);
    expect(heard).toEqual([]);
  });

  it('turns out whoever is inside or in line unserved, and stops whoever is on the way', () => {
    const street8 = networkOf(street(8));
    const needs = hungry();
    const { heard, onThought } = hearing();
    let shut = false;
    const night = { lodgings: [], tickOfDay: () => NOON, onThought, shut: () => shut };
    const small = { ...bakery(7), capacity: 1 };
    const { router } = routerOn(street8, [small], needs, night);
    const others = (person: number) => guests.party[person] !== guests.party[0];
    const queued = Array.from({ length: guests.count }, (_, at) => at).find(others)!;
    const walking = Array.from({ length: guests.count }, (_, at) => at).find(
      (person) => others(person) && guests.party[person] !== guests.party[queued],
    )!;
    for (const person of [0, queued, walking]) router.step(person, nodeAt(street8, 0));
    router.step(0, nodeAt(street8, 7));
    router.step(queued, nodeAt(street8, 7));
    expect(router.visitOf(0)?.waiting).toBe(false);
    expect(router.visitOf(queued)?.waiting).toBe(true);
    expect(router.goalOf(walking)?.key).toBe('bakery#0');

    shut = true;
    router.turnOut(0);
    expect(router.visitOf(0)).toBeNull();
    expect(router.visitOf(queued)).toBeNull();
    expect(router.goalOf(walking)).toBeNull();
    expect(router.occupancyOf('bakery#0')).toEqual({ inside: 0, waiting: 0 });
    expect(needs.level.hunger[0]).toBe(0);
    expect(heard).toEqual([
      [0, 'renovating', 'Bakery'],
      [queued, 'renovating', 'Bakery'],
    ]);
  });
});

describe('a stay that is over', () => {
  const leavingOn = (onLeave?: (person: number) => void) => {
    const network = networkOf(street(8));
    const needs = wanting(0, 'hunger');
    const { router, crowd } = routerOn(network, [bakery(7)], needs, {
      lodgings: [],
      tickOfDay: () => NOON,
      gateways: [gateway(0)],
      ...(onLeave ? { onLeave } : {}),
    });
    return { network, needs, router, crowd };
  };

  it('walks a guest whose stay is over towards the gate from anywhere on the corridor', () => {
    const { network, router } = leavingOn();
    router.sendHome(0);
    for (const tileX of [6, 4, 2]) {
      expect(router.step(0, nodeAt(network, tileX)), `tile ${tileX}`).toBe(
        nodeAt(network, tileX - 1),
      );
    }
    expect(router.arrivalNode, 'no way onto the plot either').toBeGreaterThanOrEqual(0);
  });

  it('hands somebody who reaches the gate over once, and only once', () => {
    const left: number[] = [];
    const { network, router } = leavingOn((person) => left.push(person));
    router.sendHome(0);
    router.sendHome(0);
    expect(left).toEqual([]);

    expect(router.step(0, nodeAt(network, 1)), 'the crowd must not aim them anywhere').toBe(-1);
    expect(left).toEqual([0]);
    router.step(0, nodeAt(network, 1));
    expect(left, 'handed over twice').toEqual([0]);
  });

  it('does not drag a guest out of a venue, and walks them out when the visit ends', () => {
    const left: number[] = [];
    const { network, needs, router, crowd } = leavingOn((person) => left.push(person));
    router.step(0, nodeAt(network, 0));
    expect(router.step(0, nodeAt(network, 7))).toBe(-1);
    expect(isWaiting(crowd, 0)).toBe(true);

    router.sendHome(0);
    expect(isWaiting(crowd, 0), 'dragged out of the bakery to catch a coach').toBe(true);
    expect(left).toEqual([]);
    expect(router.occupancyOf('bakery#0')).toEqual({ inside: 1, waiting: 0 });

    for (let tick = 1; tick <= 8; tick++) router.tick(tick);
    expect(isWaiting(crowd, 0)).toBe(false);
    expect(needs.level.hunger[0], 'they were fed on the way out all the same').toBeCloseTo(0.5);
    expect(router.step(0, nodeAt(network, 6))).toBe(nodeAt(network, 5));
  });

  it('puts somebody who checks in back on the plot, walking like anybody else', () => {
    const { network, router, crowd } = leavingOn();
    takeOffPlot(crowd, 0, 0, 0, 0);
    router.sendHome(0);

    router.admit(0, nodeAt(network, 0));
    expect(isOffPlot(crowd, 0)).toBe(false);
    expect(crowd.node[0]).toBe(nodeAt(network, 0));
    expect(router.step(0, nodeAt(network, 2))).toBe(nodeAt(network, 3));
    expect(router.goalOf(0)?.key).toBe('bakery#0');
  });
});

const standOf = (carts: number, x = 0, key = 'stand'): CartStand => ({
  key,
  x,
  z: 0,
  bays: Array.from({ length: carts }, () => ({ x, y: 0, z: 0, heading: 0 })),
});

describe('a stay with luggage', () => {
  const housed = [...Array(guests.count).keys()].find((person) => homeOf(guests, person))!;
  const deskOnly = {
    key: 'reception#0',
    id: 'reception',
    label: 'Reception',
    role: 'service',
    satisfies: [],
    receives: true,
    dwellSeconds: { min: 30, max: 90 },
  } as const;
  const desk: Venue = { ...bakery(7), ...deskOnly };

  const stayOn = (shut = false) => {
    const network = networkOf(street(8));
    const left: number[] = [];
    const { router, crowd } = routerOn(network, [desk], wanting(housed, null), {
      lodgings: [hotel()],
      tickOfDay: () => NOON,
      gateways: [gateway(0)],
      onLeave: (person) => left.push(person),
      shut: () => shut,
    });
    const throughTheDesk = () => {
      expect(router.step(housed, nodeAt(network, 7)), 'into the desk').toBe(-1);
      for (let tick = 1; tick <= 10 && isWaiting(crowd, housed); tick++) router.tick(tick);
      expect(isWaiting(crowd, housed), 'still at the desk').toBe(false);
    };
    return { network, router, left, throughTheDesk };
  };

  it('carries the bags past the desk to the room, and sets them down at its door', () => {
    const { network, router, throughTheDesk } = stayOn();
    router.admit(housed, nodeAt(network, 0));
    expect(router.luggageOf(housed)).toBe('to-room');
    expect(router.step(housed, nodeAt(network, 2))).toBe(nodeAt(network, 3));
    throughTheDesk();
    expect(router.isArriving(housed)).toBe(false);
    expect(router.luggageOf(housed)).toBe('to-room');
    expect(router.isFree(housed), 'free to be invited with the bags in hand').toBe(false);
    expect(router.step(housed, nodeAt(network, 6))).toBe(nodeAt(network, 5));

    expect(router.pauseAt(housed, nodeAt(network, 3)), 'stopped short of the door').toBeNull();
    const pause = router.pauseAt(housed, nodeAt(network, 1));
    expect(pause?.pose).toBe(RESTING.standing);
    expect(router.luggageOf(housed)).toBeNull();
    expect(router.isFree(housed)).toBe(true);
    expect(router.pauseAt(housed, nodeAt(network, 1)), 'set down twice').toBeNull();
  });

  it('sets the bags down without a pause when the crowd never asks for one', () => {
    const { network, router, throughTheDesk } = stayOn();
    router.admit(housed, nodeAt(network, 0));
    throughTheDesk();
    router.step(housed, nodeAt(network, 1));
    expect(router.luggageOf(housed)).toBeNull();
  });

  it('fetches the bags on the last morning, checks out at the desk, and waves at the gate', () => {
    const { network, router, left, throughTheDesk } = stayOn();
    router.sendHome(housed);
    expect(router.luggageOf(housed)).toBe('fetching');
    expect(router.step(housed, nodeAt(network, 5))).toBe(nodeAt(network, 4));
    expect(router.pauseAt(housed, nodeAt(network, 1))?.pose).toBe(RESTING.standing);
    expect(router.luggageOf(housed)).toBe('checking-out');
    expect(router.step(housed, nodeAt(network, 1)), 'out of the gate unchecked').toBe(
      nodeAt(network, 2),
    );
    throughTheDesk();
    expect(router.luggageOf(housed)).toBe('to-gate');
    expect(router.step(housed, nodeAt(network, 6))).toBe(nodeAt(network, 5));

    expect(router.pauseAt(housed, nodeAt(network, 0))?.pose).toBe(DRAWN_POSE.wave);
    expect(left).toEqual([]);
    expect(router.step(housed, nodeAt(network, 0))).toBe(-1);
    expect(left).toEqual([housed]);
    expect(router.luggageOf(housed)).toBeNull();
  });

  it('carries bags never taken to the room straight to the desk', () => {
    const { network, router } = stayOn();
    router.admit(housed, nodeAt(network, 0));
    router.sendHome(housed);
    expect(router.luggageOf(housed)).toBe('checking-out');
    expect(router.step(housed, nodeAt(network, 3))).toBe(nodeAt(network, 4));
  });

  it('passes a desk shut for renovation by on the way out', () => {
    const { network, router } = stayOn(true);
    router.sendHome(housed);
    router.pauseAt(housed, nodeAt(network, 1));
    expect(router.step(housed, nodeAt(network, 3))).toBe(nodeAt(network, 2));
    expect(router.luggageOf(housed)).toBe('to-gate');
  });

  it('keeps the bags still to go to the room across a rebuild, and drops a leaver back', () => {
    const { network, router } = stayOn();
    const sibling = [...Array(guests.count).keys()].find(
      (person) => person !== housed && homeOf(guests, person),
    )!;
    router.admit(housed, nodeAt(network, 0));
    router.sendHome(sibling);
    router.rebuild([desk], [hotel()], [gateway(0)], network);
    expect(router.luggageOf(housed)).toBe('to-room');
    expect(router.luggageOf(sibling)).toBeNull();
  });

  // A party of grown-ups on foot with a bed, so any of them may push.
  const family = guests.parties
    .map((party) => party.members)
    .find(
      (members) =>
        members.length >= 2 &&
        members.every((member) => guests.child[member] === 0 && homeOf(guests, member)) &&
        guests.parties[guests.party[members[0]!]!]!.wheelchair < 0,
    )!;
  const [first, second] = family as [number, number];
  const loner = [...Array(guests.count).keys()].find(
    (person) =>
      homeOf(guests, person) &&
      guests.child[person] === 0 &&
      !family.includes(person) &&
      guests.parties[guests.party[person]!]!.wheelchair < 0,
  )!;

  const cartsOn = (carts: number, length = 8, stands = [standOf(carts)]) => {
    const network = networkOf(street(length));
    const { heard, onThought } = hearing();
    const { router, crowd } = routerOn(
      network,
      [{ ...bakery(length - 1), ...deskOnly }],
      wanting(first, null),
      {
        lodgings: [hotel()],
        tickOfDay: () => NOON,
        gateways: [gateway(0)],
        onThought,
        cartStands: () => stands,
      },
    );
    const checkIn = (person: number) => {
      router.admit(person, nodeAt(network, 0));
      expect(router.step(person, nodeAt(network, length - 1)), 'into the desk').toBe(-1);
      for (let tick = 1; tick <= 10 && isWaiting(crowd, person); tick++) router.tick(tick);
    };
    return { network, router, heard, checkIn, stands };
  };

  it('loads the party’s bags on a cart at the desk, and leaves it at the door for the night', () => {
    const { network, router, checkIn } = cartsOn(1);
    for (const member of family) router.admit(member, nodeAt(network, 0));
    checkIn(first);
    expect(router.cartOf(first)).toBe('pushing');
    for (const member of family.slice(1)) expect(router.cartOf(member)).toBe('loaded');

    checkIn(loner);
    expect(router.cartOf(loner), 'a cart that is already out').toBeNull();

    const door = network.nodes[nodeAt(network, 1)]!;
    const pause = router.pauseAt(first, nodeAt(network, 1))!;
    expect(router.cartOf(first)).toBeNull();
    expect(router.parkedCarts).toEqual([
      { x: door.x, y: door.y, z: door.z, heading: pause.heading, until: 3 * 60, stand: 'stand' },
    ]);
    router.pauseAt(second, nodeAt(network, 1));
    expect(router.cartOf(second)).toBeNull();
    expect(router.parkedCarts, 'parked twice').toHaveLength(1);
    router.sendHome(loner);
    router.pauseAt(loner, nodeAt(network, 1));
    expect(router.cartOf(loner), 'back at its stand before the night').toBeNull();
    router.tick(3 * 60 - 1);
    expect(router.parkedCarts).toHaveLength(1);
    router.tick(3 * 60);
    expect(router.parkedCarts, 'still at the door after the night').toEqual([]);
    router.sendHome(first);
    router.pauseAt(first, nodeAt(network, 1));
    expect(router.cartOf(first), 'home again once its time is up').toBe('pushing');
  });

  it('takes the cart from the nearest stand with one in, and empties that stand', () => {
    const near = standOf(1, 0, 'near');
    const far = standOf(1, 9999, 'far');
    const { network, router, checkIn } = cartsOn(1, 8, [far, near]);
    expect(router.freeCartsAt(near)).toBe(1);
    checkIn(first);
    expect(router.freeCartsAt(near)).toBe(0);
    expect(router.freeCartsAt(far)).toBe(1);
    checkIn(loner);
    expect(router.cartOf(loner), 'from the far stand once the near one is empty').toBe('pushing');
    expect(router.freeCartsAt(far)).toBe(0);
    router.pauseAt(first, nodeAt(network, 1));
    expect(router.freeCartsAt(near), 'still out at the door').toBe(0);
    router.tick(3 * 60);
    expect(router.freeCartsAt(near), 'back in its bay after the night').toBe(1);
  });

  it('gives the party a cart at the room’s door on the way out, and frees it at the gate', () => {
    const { network, router } = cartsOn(1);
    for (const member of family) router.sendHome(member);
    router.pauseAt(first, nodeAt(network, 1));
    expect(router.cartOf(first)).toBe('pushing');
    expect(router.cartOf(second)).toBe('loaded');
    router.pauseAt(second, nodeAt(network, 1));
    expect(router.cartOf(second), 'a second cart for the same party').toBe('loaded');
    router.forget(first);
    expect(router.cartOf(first)).toBeNull();
  });

  it('hears a guest who carries their bags a long way say so, and one with a cart say nothing', () => {
    for (const carts of [0, 1]) {
      const { heard, checkIn } = cartsOn(carts, 20);
      checkIn(first);
      const said = heard.some(([person, kind]) => person === first && kind === 'heavy-bags');
      expect(said, `${carts} carts`).toBe(carts === 0);
    }
    const { heard, checkIn } = cartsOn(0, 8);
    checkIn(first);
    expect(
      heard.map(([, kind]) => kind),
      'a short walk',
    ).not.toContain('heavy-bags');
  });

  it('saves where the luggage is, and puts it back on a restore', () => {
    const { network, router } = stayOn();
    router.admit(housed, nodeAt(network, 0));
    const again = stayOn().router;
    again.restore(router.snapshot());
    expect(again.luggageOf(housed)).toBe('to-room');
  });
});

const TICKS_EVERY = 2;

const TICKS_PER_DAY = 1440;

const OPENS_AT = 8 * 60;

describe('a venue that holds only as many as it says', () => {
  const shower = (tileX: number): Venue => ({
    ...bakery(tileX),
    key: 'beach-shower#0',
    id: 'beach-shower',
    label: 'Beach shower',
    role: 'service',
    satisfies: [{ need: 'hygiene', amount: 0.6 }],
    capacity: 1,
    dwellSeconds: { min: 30, max: 90 },
  });

  const strangers = (): [number, number] => {
    const first = 0;
    const second = [...Array(guests.count).keys()].find(
      (person) => guests.party[person] !== guests.party[first],
    )!;
    return [first, second];
  };

  const grubby = (): Needs => {
    const needs = wanting(0, 'hygiene');
    for (let person = 0; person < guests.count; person++) needs.level.hygiene[person] = 0;
    return needs;
  };

  it('takes the first guest in and stands the second in the line outside', () => {
    const network = networkOf(street(8));
    const { router, crowd } = routerOn(network, [shower(7)], grubby());
    const [first, second] = strangers();
    const door = nodeAt(network, 7);
    for (const person of [first, second]) router.step(person, nodeAt(network, 0));

    expect(router.step(first, door)).toBe(-1);
    expect(router.step(second, door)).toBe(-1);
    expect(router.occupancyOf('beach-shower#0')).toEqual({ inside: 1, waiting: 1 });
    expect(router.queuedAt(0)).toBe(1);
    expect(router.queuedAt(5)).toBe(0);
    expect(isWaiting(crowd, first)).toBe(true);
    expect(isWaiting(crowd, second)).toBe(true);
    expect(crowd.x[first]).toBeCloseTo(shower(7).x);
    expect(crowd.z[first]).toBeCloseTo(shower(7).z);
    expect(crowd.z[second]).toBeGreaterThan(crowd.z[first]!);
  });

  it('lets a lobby take a welcome beyond its desks, and only while one is on there', () => {
    const network = networkOf(street(8));
    const desk: Venue = { ...shower(7), receives: true, lobby: 2 };
    const [first, second] = strangers();
    const door = nodeAt(network, 7);
    for (const hosting of [true, false]) {
      const { router } = routerOn(network, [desk], grubby(), {
        lodgings: [],
        tickOfDay: () => NOON,
        events: { hostsEvent: () => hosting },
      });
      for (const person of [first, second]) router.step(person, nodeAt(network, 0));
      router.step(first, door);
      router.step(second, door);
      expect(router.occupancyOf('beach-shower#0')).toEqual(
        hosting ? { inside: 2, waiting: 0 } : { inside: 1, waiting: 1 },
      );
    }
  });

  it('leaves both of them standing for as long as the clock does not run', () => {
    const network = networkOf(street(8));
    const { router, crowd } = routerOn(network, [shower(7)], grubby());
    const [first, second] = strangers();
    const door = nodeAt(network, 7);
    for (const person of [first, second]) router.step(person, nodeAt(network, 0));
    router.step(first, door);
    router.step(second, door);
    const where = [crowd.x[first], crowd.z[first], crowd.x[second], crowd.z[second]];

    for (let step = 0; step < 200; step++) stepCrowd(crowd, MAX_STEP);
    expect([crowd.x[first], crowd.z[first], crowd.x[second], crowd.z[second]]).toEqual(where);
    expect(router.occupancyOf('beach-shower#0')?.inside).toBe(1);
  });

  it('lets the first out with their need met and the second in, on the same tick', () => {
    const network = networkOf(street(8));
    const needs = grubby();
    const { router, crowd } = routerOn(network, [shower(7)], needs);
    const [first, second] = strangers();
    const door = nodeAt(network, 7);
    for (const person of [first, second]) router.step(person, nodeAt(network, 0));
    router.step(first, door);
    router.step(second, door);

    router.tick(1);
    expect(needs.level.hygiene[first]).toBeCloseTo(0.6);
    expect(isWaiting(crowd, first)).toBe(false);
    expect(needs.level.hygiene[second]).toBe(0);
    expect(router.occupancyOf('beach-shower#0')).toEqual({ inside: 1, waiting: 0 });
    expect(crowd.x[second]).toBeCloseTo(shower(7).x);
  });

  it('sends a guest who finds a full line somewhere else entirely', () => {
    const network = networkOf(street(20));
    const needs = grubby();
    const near = shower(2);
    const far: Venue = {
      ...shower(7),
      key: 'beach-shower#1',
      satisfies: [{ need: 'hygiene', amount: 0.01 }],
    };
    const { router } = routerOn(network, [near, far], needs);
    const door = nodeAt(network, 2);
    const queued = [...Array(guests.count).keys()].slice(0, MAX_QUEUE_SHOWN + 1);
    for (const person of queued) {
      router.step(person, nodeAt(network, 0));
      router.step(person, door);
    }
    expect(router.occupancyOf('beach-shower#0')).toEqual({
      inside: 1,
      waiting: MAX_QUEUE_SHOWN,
    });

    const late = guests.count - 1;
    router.step(late, nodeAt(network, 0));
    router.step(late, door);
    expect(router.goalOf(late)?.key).toBe('beach-shower#1');
    expect(router.occupancyOf('beach-shower#0')?.waiting).toBe(MAX_QUEUE_SHOWN);
  });

  it('stands the line back along the paving, not out along a ray from the venue', () => {
    const network = networkOf(street(8));
    const { router, crowd } = routerOn(network, [shower(7)], grubby());
    const door = nodeAt(network, 7);
    const people = [0, 1, 2];
    for (const person of people) {
      router.step(person, nodeAt(network, 0));
      router.step(person, door);
    }
    expect(router.occupancyOf('beach-shower#0')).toEqual({ inside: 1, waiting: 2 });
    const [, front, behind] = people as [number, number, number];
    const node = network.nodes[door]!;
    expect(crowd.x[front]).toBeCloseTo(node.x);
    expect(crowd.z[front]).toBeCloseTo(node.z);
    expect(crowd.z[behind]).toBeCloseTo(node.z);
    expect(crowd.x[behind]).toBeLessThan(node.x);
  });

  it('balks the guest who finds the lane down a short spur already full', () => {
    const network = networkOf([
      { tileX: 7, tileZ: 0, y: 0 },
      { tileX: 7, tileZ: 1, y: 0 },
    ]);
    const { router } = routerOn(network, [shower(7)], grubby());
    const door = nodeAt(network, 7, 0);
    const start = nodeAt(network, 7, 1);
    const arrive = (person: number): void => {
      router.step(person, start);
      router.step(person, door);
    };
    for (const person of [0, 1, 2, 3]) arrive(person);
    expect(router.occupancyOf('beach-shower#0')).toEqual({ inside: 1, waiting: 3 });

    const late = 4;
    arrive(late);
    expect(router.occupancyOf('beach-shower#0')?.waiting).toBe(3);
    expect(router.visitOf(late)).toBeNull();
    expect(router.goalOf(late)).toBeNull();
  });

  it('hears the guest turned away from a full line say so, naming the place', () => {
    const network = networkOf([
      { tileX: 7, tileZ: 0, y: 0 },
      { tileX: 7, tileZ: 1, y: 0 },
    ]);
    const { heard, onThought } = hearing();
    const { router } = routerOn(network, [shower(7)], grubby(), {
      lodgings: [],
      tickOfDay: () => NOON,
      onThought,
    });
    for (const person of [0, 1, 2, 3, 4]) {
      router.step(person, nodeAt(network, 7, 1));
      router.step(person, nodeAt(network, 7, 0));
    }
    expect(heard[0]).toEqual([4, 'queue-too-long', 'Beach shower']);
    expect(
      heard.every(([person]) => person === 4),
      'somebody let in complained',
    ).toBe(true);
  });

  it('names a renamed place in the next thought, and steers exactly as before', () => {
    const network = networkOf([
      { tileX: 7, tileZ: 0, y: 0 },
      { tileX: 7, tileZ: 1, y: 0 },
    ]);
    const night = (onThought: Heard) => ({ lodgings: [], tickOfDay: () => NOON, onThought });
    const renamed = hearing();
    const kept = hearing();
    const twins = [
      routerOn(network, [shower(7)], grubby(), night(renamed.onThought)),
      routerOn(network, [shower(7)], grubby(), night(kept.onThought)),
    ];
    const arrive = (person: number) =>
      twins.map(({ router }) => [
        router.step(person, nodeAt(network, 7, 1)),
        router.step(person, nodeAt(network, 7, 0)),
      ]);
    for (const person of [0, 1]) arrive(person);
    twins[0]!.router.relabel([{ ...shower(7), label: 'The Rinse', kind: 'Beach shower' }]);
    for (const person of [2, 3, 4]) {
      const [after, before] = arrive(person);
      expect(after).toEqual(before);
    }
    expect(renamed.heard[0]).toEqual([4, 'queue-too-long', 'The Rinse']);
    expect(kept.heard[0]).toEqual([4, 'queue-too-long', 'Beach shower']);
    expect(renamed.heard.slice(1)).toEqual(kept.heard.slice(1));
    expect(twins[0]!.router.snapshot()).toEqual(twins[1]!.router.snapshot());
    expect(() => twins[0]!.router.relabel([{ ...shower(7), key: 'other' }])).toThrow();
  });

  it('throws the lanes away with the fields, and lays new ones on the new graph', () => {
    const { router, crowd } = routerOn(networkOf(street(8)), [shower(7)], grubby());
    const queue = (network: WalkNetwork): void => {
      for (const person of [0, 1]) {
        router.step(person, nodeAt(network, 0, network.nodes[0]!.tileZ));
        router.step(person, nodeAt(network, 7, network.nodes[0]!.tileZ));
      }
    };
    queue(networkOf(street(8)));
    expect(crowd.z[1]).toBeCloseTo(TILE_VOXELS / 2);

    const moved = networkOf(Array.from({ length: 8 }, (_, tileX) => ({ tileX, tileZ: 3, y: 0 })));
    router.rebuild([{ ...shower(7), tileZ: 2, z: 2.5 * TILE_VOXELS }], [], [], moved);
    for (const person of [0, 1]) releaseTo(crowd, person, nodeAt(moved, 0, 3));
    queue(moved);
    expect(router.occupancyOf('beach-shower#0')).toEqual({ inside: 1, waiting: 1 });
    expect(crowd.z[1]).toBeCloseTo(3.5 * TILE_VOXELS);
  });

  it('counts a guest it let in as a visit, and one it turned away as a balk', () => {
    const network = networkOf([
      { tileX: 7, tileZ: 0, y: 0 },
      { tileX: 7, tileZ: 1, y: 0 },
    ]);
    const { router } = routerOn(network, [shower(7)], grubby());
    const door = nodeAt(network, 7, 0);
    const start = nodeAt(network, 7, 1);
    const arrive = (person: number): void => {
      router.step(person, start);
      router.step(person, door);
    };
    expect(router.dayVisits().size).toBe(0);
    expect(router.dayBalks().size).toBe(0);

    for (const person of [0, 1, 2, 3]) arrive(person);
    expect(router.dayVisits()).toEqual(new Map([['beach-shower#0', 4]]));
    expect(router.dayBalks().size).toBe(0);

    arrive(4);
    expect(router.dayVisits().get('beach-shower#0')).toBe(4);
    expect(router.dayBalks()).toEqual(new Map([['beach-shower#0', 1]]));
  });

  it('starts a fresh day on forgetTheDay, and on a rebuild', () => {
    const network = networkOf(street(8));
    const { router } = routerOn(network, [shower(7)], grubby());
    const door = nodeAt(network, 7);
    for (const person of [0, 1, 2]) {
      router.step(person, nodeAt(network, 0));
      router.step(person, door);
    }
    expect(router.dayVisits().get('beach-shower#0')).toBe(3);

    router.forgetTheDay();
    expect(router.dayVisits().size).toBe(0);
    expect(router.dayBalks().size).toBe(0);
    expect(router.occupancyOf('beach-shower#0')?.inside).toBe(1);

    for (const person of [0, 1, 2]) router.step(person, door);
    expect(router.dayVisits().size).toBeGreaterThan(0);
    router.rebuild([shower(7)], [], [], networkOf(street(8)));
    expect(router.dayVisits().size).toBe(0);
    expect(router.dayBalks().size).toBe(0);
  });

  it('counts everybody inside and everybody in a line for the stats readout', () => {
    const network = networkOf(street(8));
    const { router } = routerOn(network, [shower(7)], grubby());
    expect(router.occupancyTotals).toEqual({ inside: 0, waiting: 0 });
    const door = nodeAt(network, 7);
    for (const person of [0, 1, 2]) {
      router.step(person, nodeAt(network, 0));
      router.step(person, door);
    }
    expect(router.occupancyTotals).toEqual({ inside: 1, waiting: 2 });
    expect(router.occupancyOf('nothing#0')).toBeNull();
  });

  it('keeps whoever is inside or in the line of a building the rebuild leaves standing', () => {
    const network = networkOf(street(8));
    const { router, crowd } = routerOn(network, [shower(7)], grubby());
    const door = nodeAt(network, 7);
    for (const person of [0, 1, 2]) {
      router.step(person, nodeAt(network, 0));
      router.step(person, door);
    }
    const visits = [0, 1, 2].map((person) => router.visitOf(person));

    const rebuilt = networkOf(street(8).toReversed());
    expect(nodeAt(rebuilt, 7)).not.toBe(door);
    router.rebuild([shower(7)], [], [], rebuilt);
    expect(router.occupancyTotals).toEqual({ inside: 1, waiting: 2 });
    expect([0, 1, 2].map((person) => router.visitOf(person))).toEqual(visits);
    const reseated = reseatCrowd(crowd, rebuilt, (person) => router.holds(person));
    for (const person of [0, 1, 2]) {
      expect(router.holds(person)).toBe(true);
      expect(isWaiting(reseated, person)).toBe(true);
    }

    for (let tick = 1; tick <= 3 && router.visitOf(0); tick++) router.tick(tick);
    expect(router.visitOf(0)).toBeNull();
    expect(reseated.node[0], 'not let out of the door on the new graph').toBe(nodeAt(rebuilt, 7));
    expect(router.occupancyOf('beach-shower#0')).toEqual({ inside: 1, waiting: 1 });
  });

  it('empties a venue the rebuild moved, and lets go of everybody in it', () => {
    const network = networkOf(street(8));
    const { router, crowd } = routerOn(network, [shower(7)], grubby());
    const door = nodeAt(network, 7);
    for (const person of [0, 1, 2]) {
      router.step(person, nodeAt(network, 0));
      router.step(person, door);
    }
    expect(router.occupancyTotals).toEqual({ inside: 1, waiting: 2 });

    const rebuilt = networkOf(street(10));
    router.rebuild([shower(9)], [], [], rebuilt);
    expect(router.occupancyTotals).toEqual({ inside: 0, waiting: 0 });
    const reseated = reseatCrowd(crowd, rebuilt, (person) => router.holds(person));
    for (const person of [0, 1, 2]) expect(isWaiting(reseated, person)).toBe(false);
  });
});

const hotel = (tileZ = -1): Lodging => ({
  key: 'hotel#0',
  id: 'hotel',
  label: 'Hotel',
  beds: 40,
  dwellSeconds: { min: 25_200, max: 32_400 },
  tileX: 0,
  tileZ,
  tilesX: 1,
  tilesZ: 1,
  x: 0.5 * TILE_VOXELS,
  z: (tileZ + 0.5) * TILE_VOXELS,
  doors: [],
});

// The longest beach stay, four hours, and the walk out to the spot.
const STAY_TICKS = 300;

const untilSettled = (crowd: Crowd, people: readonly number[]): boolean => {
  for (let step = 0; step < 600; step++) {
    if (people.every((person) => isWaiting(crowd, person))) return true;
    stepCrowd(crowd, MAX_STEP);
  }
  return false;
};

const resting = (crowd: Crowd, person: number): boolean =>
  sitsDown(restingOn(crowd, person)) || restingOn(crowd, person) === RESTING.lying;

describe('a visit to the beach', () => {
  const shore = shoreFor({
    tilesX: 20,
    tilesZ: 20,
    shore: { inset: 1, beach: 6, wave: 0, seed: 1 },
  });
  const paved: PavedTile[] = Array.from({ length: 8 }, (_, index) => ({
    tileX: 10,
    tileZ: 10 + index,
    y: 0,
  }));
  const network = walkNetworkFor({ paved, levelOf: FLAT, shore, tilesX: 20 });

  const bored = () => {
    const needs = wanting(0, 'fun');
    const { router, crowd } = routerOn(network, [], needs);
    router.step(0, nodeAt(network, 10, 10));
    return { needs, router, crowd };
  };

  it('is chosen for fun on a plot with a beach, and walked to at the nearest gate', () => {
    const { router } = bored();
    expect(router.goalOf(0)?.label).toBe('Beach');
    expect(router.fieldCount).toBe(1);
    expect(router.step(0, nodeAt(network, 10, 11))).not.toBe(-1);
  });

  const loungers: SeatSpot[] = [
    [13, 12],
    [12, 13],
  ].map(([tileX, tileZ]) => ({
    x: (tileX! + 0.5) * TILE_VOXELS,
    z: (tileZ! + 0.5) * TILE_VOXELS,
    y: BEACH_SURFACE + 5,
    heading: 0,
    pose: 'lie' as const,
    tileX: tileX!,
    tileZ: tileZ!,
  }));

  const onTheBeach = (
    people: readonly number[],
    options: {
      readonly walked?: WalkNetwork;
      readonly night?: Parameters<typeof routerOn>[3];
      readonly venues?: readonly Venue[];
      readonly weather?: Weather;
      readonly shade?: ShadeMap;
    } = {},
  ) => {
    const walked = options.walked ?? network;
    const needs = wanting(people[0]!, 'fun');
    for (const person of people) needs.level.fun[person] = 0;
    const night = options.night ?? { lodgings: [], tickOfDay: () => NOON };
    const { router, crowd, upkeep } = routerOn(
      walked,
      options.venues ?? [],
      needs,
      options.shade ? { ...night, shade: options.shade } : night,
      false,
      options.weather,
    );
    const above = walked.nodes[nodeAt(walked, 10, 11)]!;
    for (const person of people) {
      router.step(person, nodeAt(walked, 10, 10));
      holdAt(crowd, person, above.x, above.y, above.z, 0);
      releaseTo(crowd, person, walked.gates[0]!);
    }
    return { needs, router, crowd, upkeep };
  };

  const family = guests.parties.find(
    (party) => party.kind === 'family' && party.members.some((m) => guests.child[m] === 1),
  )!.members;

  const SAND_TICKS_EVERY = 10;

  it('settles a bored guest on the sand for the visit, and walks them back to the gate after', () => {
    const { needs, router, crowd } = onTheBeach([0]);
    let roamed = false;
    let rested: { x: number; z: number; stay: string | null } | null = null;
    let setOffFrom = -1;
    let backAt = -1;
    let jumped = 0;
    for (let step = 0; step < 4000 && backAt === -1; step++) {
      const was = { x: crowd.x[0]!, z: crowd.z[0]! };
      if (crowd.node[0]! >= 0) setOffFrom = crowd.node[0]!;
      stepCrowd(crowd, MAX_STEP);
      if (step % SAND_TICKS_EVERY === 0) router.tick(step / SAND_TICKS_EVERY);
      jumped = Math.max(jumped, Math.hypot(crowd.x[0]! - was.x, crowd.z[0]! - was.z));
      roamed ||= isRoaming(crowd, 0);
      if (!rested && isWaiting(crowd, 0)) {
        expect(resting(crowd, 0), 'held standing on the sand').toBe(true);
        rested = { x: crowd.x[0]!, z: crowd.z[0]!, stay: router.stayOf(0) };
      }
      if (rested && router.visitOf(0) === null && crowd.node[0]! >= 0) backAt = crowd.node[0]!;
    }
    expect(rested, 'never settled anywhere').not.toBeNull();
    expect(rested!.stay).toBe('resting');
    const tileX = Math.floor(rested!.x / TILE_VOXELS);
    const tileZ = Math.floor(rested!.z / TILE_VOXELS);
    expect(terrainAt(shore, tileX, tileZ)).toBe('beach');
    expect(Math.abs(tileX - 10) + Math.abs(tileZ - 12)).toBeLessThanOrEqual(12);
    expect(roamed, 'wandered the beach').toBe(false);
    expect(needs.level.fun[0]).toBeGreaterThan(0.5);
    expect(backAt, 'never came back onto the boardwalk').toBe(setOffFrom);
    expect(network.gates).toContain(backAt);
    expect(jumped).toBeLessThan(TILE_VOXELS / 2);
  });

  it('walks the sand on the way to the pitch and back, but not while resting there', () => {
    const { router, crowd } = onTheBeach([0]);
    const seen = new Map<string, boolean>();
    for (let step = 0; step < 4000 && !seen.has('leaving'); step++) {
      stepCrowd(crowd, MAX_STEP);
      if (step % SAND_TICKS_EVERY === 0) router.tick(step / SAND_TICKS_EVERY);
      const stay = router.stayOf(0);
      if (stay && !seen.has(stay)) seen.set(stay, router.walksTheSand(0));
    }
    expect(Object.fromEntries(seen)).toEqual({ arriving: true, resting: false, leaving: true });
    router.sendHome(0);
    expect(router.walksTheSand(0)).toBe(false);
  });

  it('settles a family together, the adults lying down and the children sitting', () => {
    const { router, crowd } = onTheBeach(family);
    expect(untilSettled(crowd, family), 'the family never all settled').toBe(true);
    for (const person of family) {
      expect(router.stayOf(person)).toBe('resting');
      const child = guests.child[person] === 1;
      expect(restingOn(crowd, person)).toBe(child ? DRAWN_POSE.sitFlat : RESTING.lying);
      for (const other of family) {
        const apart = Math.hypot(
          crowd.x[person]! - crowd.x[other]!,
          crowd.z[person]! - crowd.z[other]!,
        );
        expect(apart).toBeLessThanOrEqual(2 * TILE_VOXELS);
      }
    }
  });

  it('lies the adults on the free loungers beside the pitch, and frees them after', () => {
    const walked = walkNetworkFor({ paved, levelOf: FLAT, shore, tilesX: 20, seats: loungers });
    expect(walked.beachSeats).toHaveLength(2);
    const { router, crowd } = onTheBeach(family, { walked });
    expect(untilSettled(crowd, family)).toBe(true);
    const adults = family.filter((person) => guests.child[person] !== 1);
    const held = adults.map((adult) => crowd.seat[adult]!);
    for (const adult of adults) expect(restingOn(crowd, adult)).toBe(RESTING.lying);
    expect(new Set(held)).toEqual(new Set(walked.beachSeats));

    const freed = new Set<number>();
    for (let tick = 1; tick <= STAY_TICKS && freed.size < adults.length; tick++) {
      router.tick(tick);
      for (const [index, adult] of adults.entries()) {
        if (router.visitOf(adult) === null && !freed.has(adult)) {
          expect(seatIsFree(crowd, held[index]!), 'a lounger held after the stay').toBe(true);
          freed.add(adult);
        }
      }
    }
    expect(freed.size, 'the stay never ended').toBe(adults.length);
  });

  it('rests the adults on loungers better than the child on the sand', () => {
    const walked = walkNetworkFor({ paved, levelOf: FLAT, shore, tilesX: 20, seats: loungers });
    const { router, crowd, needs } = onTheBeach(family, { walked });
    for (const person of family) needs.level.energy[person] = 0;
    expect(untilSettled(crowd, family)).toBe(true);
    for (
      let tick = 1;
      tick <= STAY_TICKS && family.some((person) => router.visitOf(person));
      tick++
    ) {
      router.tick(tick);
    }
    const beach = beachVenueFor(walked)!;
    const onSand = reliefAt(beach, 'energy');
    const onLounger = onSand + LOUNGER_RELIEF[0]!.amount;
    for (const person of family) {
      const rested = guests.child[person] === 1 ? onSand : onLounger;
      expect(needs.level.energy[person]!).toBeCloseTo(rested);
    }
  });

  it('pitches two parties at the same gate on different tiles', () => {
    const second = [...Array(guests.count).keys()].find(
      (person) => guests.party[person] !== guests.party[0],
    )!;
    const { crowd } = onTheBeach([0, second]);
    expect(untilSettled(crowd, [0, second])).toBe(true);
    const tileOf = (person: number): string =>
      `${Math.floor(crowd.x[person]! / TILE_VOXELS)},${Math.floor(crowd.z[person]! / TILE_VOXELS)}`;
    expect(tileOf(0)).not.toBe(tileOf(second));
  });

  it('ends the stay of a guest with a bed when they go home for the evening, and walks them back', () => {
    const housed = [...Array(guests.count).keys()].find((person) => homeOf(guests, person))!;
    const { homeAt } = homeHoursOf(guests.party[housed]!);
    const { needs, router, crowd } = onTheBeach([housed], {
      night: { lodgings: [hotel()], tickOfDay: () => NOON },
    });
    router.tick(homeAt - 3);
    expect(untilSettled(crowd, [housed])).toBe(true);
    expect(router.visitOf(housed)).not.toBeNull();
    router.tick(homeAt - 2);
    expect(isWaiting(crowd, housed), 'called in before the evening').toBe(true);

    router.tick(homeAt);
    expect(router.visitOf(housed)).toBeNull();
    expect(isWaiting(crowd, housed), 'still lying on the sand for the evening').toBe(false);
    expect(router.stayOf(housed)).toBe('leaving');
    expect(needs.level.fun[housed]).toBeGreaterThan(0.5);
  });

  const kiosk: Venue = {
    ...bakery(13),
    key: 'poolside-bar#0',
    id: 'poolside-bar',
    label: 'Poolside Bar',
    role: 'drink',
    satisfies: [{ need: 'thirst', amount: 1 }],
    capacity: 4,
    dwellSeconds: { min: 60, max: 120 },
    tileZ: 14,
    z: 14.5 * TILE_VOXELS,
  };

  const until = (
    crowd: Crowd,
    router: ReturnType<typeof createRouter>,
    done: () => boolean,
    steps = 4000,
  ): boolean => {
    for (let step = 0; step < steps; step++) {
      if (done()) return true;
      stepCrowd(crowd, MAX_STEP);
      if (step % SAND_TICKS_EVERY === 0) router.tick(step / SAND_TICKS_EVERY);
    }
    return done();
  };

  it('gets a thirsty guest up off their towel for a drink, and settles them again after', () => {
    const { needs, router, crowd } = onTheBeach([0], { venues: [kiosk] });
    expect(untilSettled(crowd, [0])).toBe(true);
    const spot = { x: crowd.x[0]!, z: crowd.z[0]!, seat: crowd.seat[0]! };
    needs.level.fun[0] = 1;
    needs.level.thirst[0] = 0;

    expect(
      until(crowd, router, () => router.visitOf(0)?.venue.key === kiosk.key),
      'never went for a drink',
    ).toBe(true);
    expect(router.goalOf(0)?.key, 'the party was moved on, not one guest').toBe(kiosk.key);
    expect(
      until(crowd, router, () => needs.level.thirst[0]! > 0.5),
      'never got the drink',
    ).toBe(true);

    expect(
      until(crowd, router, () => router.stayOf(0) === 'resting'),
      'never came back to the pitch',
    ).toBe(true);
    expect(router.visitOf(0)?.venue.label).toBe('Beach');
    expect(resting(crowd, 0)).toBe(true);
    expect(crowd.x[0]).toBeCloseTo(spot.x);
    expect(crowd.z[0]).toBeCloseTo(spot.z);
    expect(crowd.seat[0]).toBe(spot.seat);
  });

  const tickUntil = (
    crowd: Crowd,
    router: ReturnType<typeof createRouter>,
    from: number,
    to: number,
    done: () => boolean,
  ): number | null => {
    for (let tick = from; tick <= to; tick++) {
      for (let frame = 0; frame < SAND_TICKS_EVERY; frame++) stepCrowd(crowd, MAX_STEP);
      router.tick(tick);
      if (done()) return tick;
    }
    return null;
  };

  it('leaves a guest who has just lain down resting a while before an errand gets them up', () => {
    const { needs, router, crowd } = onTheBeach([0], { venues: [kiosk] });
    expect(untilSettled(crowd, [0])).toBe(true);
    needs.level.fun[0] = 1;
    needs.level.thirst[0] = 0;
    const away = () => router.goalOf(0)?.key === kiosk.key;
    const left = tickUntil(crowd, router, 1, 120, away);
    expect(left, 'never went for a drink').not.toBeNull();
    expect(left!, 'got up the moment they lay down').toBeGreaterThanOrEqual(40);
  });

  it('sends a hurt guest off the beach, for the first aid the sand does not sell', () => {
    const { needs, router, crowd } = onTheBeach([0], { venues: [kiosk] });
    expect(untilSettled(crowd, [0])).toBe(true);
    needs.level.fun[0] = 1;
    needs.level.health[0] = 0.35;
    const off = tickUntil(crowd, router, 1, 120, () => router.visitOf(0) === null);
    expect(off, 'lay out the stay hurt').not.toBeNull();
    expect(router.goalOf(0)?.key).not.toBe(kiosk.key);
  });

  it('ends the stay of a whole party at once, so none of its loungers stands empty', () => {
    const walked = walkNetworkFor({ paved, levelOf: FLAT, shore, tilesX: 20, seats: loungers });
    const { router, crowd } = onTheBeach(family, { walked });
    expect(untilSettled(crowd, family)).toBe(true);
    const leftAt = new Map<number, number>();
    for (let tick = 1; tick <= STAY_TICKS && leftAt.size < family.length; tick++) {
      router.tick(tick);
      for (const person of family) {
        if (router.visitOf(person) === null && !leftAt.has(person)) leftAt.set(person, tick);
      }
    }
    expect(leftAt.size, 'the stay never ended').toBe(family.length);
    expect(new Set(leftAt.values()).size).toBe(1);
  });

  it('burns only who lies on the open sand: a lounger stands under a parasol', () => {
    const walked = walkNetworkFor({ paved, levelOf: FLAT, shore, tilesX: 20, seats: loungers });
    const { router, crowd } = onTheBeach(family, { walked });
    expect(untilSettled(crowd, family)).toBe(true);
    for (const person of family) {
      expect(router.stayOf(person)).toBe('resting');
      expect(router.isSunbathing(person)).toBe(guests.child[person] === 1);
    }
  });

  const shadeEverywhere: ShadeMap = {
    tilesX: 20,
    tiles: new Set(Array.from({ length: 400 }, (_, tile) => tile)),
  };

  it('burns nobody resting in the shade', () => {
    const { router, crowd } = onTheBeach(family, { shade: shadeEverywhere });
    expect(untilSettled(crowd, family)).toBe(true);
    for (const person of family) {
      expect(router.stayOf(person)).toBe('resting');
      expect(router.isSunbathing(person)).toBe(false);
    }
  });

  const energyAfterStay = (options: Parameters<typeof onTheBeach>[1]): number => {
    const { router, crowd, needs } = onTheBeach([0], options);
    needs.level.energy[0] = 0;
    expect(untilSettled(crowd, [0])).toBe(true);
    for (let tick = 1; tick <= STAY_TICKS && router.visitOf(0); tick++) router.tick(tick);
    expect(router.visitOf(0), 'the stay never ended').toBeNull();
    return needs.level.energy[0]!;
  };

  it('rests a guest in the shade better in a heatwave, and only then', () => {
    const onSand = reliefAt(beachVenueFor(network)!, 'energy');
    const hot = energyAfterStay({ shade: shadeEverywhere, weather: 'heatwave' });
    expect(hot).toBeCloseTo(onSand + SHADE_RELIEF[0]!.amount);
    expect(energyAfterStay({ shade: shadeEverywhere, weather: 'clear' })).toBeCloseTo(onSand);
  });

  it('changes nothing with no shade on the plot', () => {
    const onSand = reliefAt(beachVenueFor(network)!, 'energy');
    expect(energyAfterStay({ weather: 'heatwave' })).toBeCloseTo(onSand);
    const { router, crowd } = onTheBeach([0], { weather: 'heatwave' });
    expect(untilSettled(crowd, [0])).toBe(true);
    expect(router.isSunbathing(0)).toBe(true);
  });

  it('wears the kiosk an errand off a pitch was run to, the way any visit does', () => {
    const { needs, router, crowd, upkeep } = onTheBeach([0], { venues: [kiosk] });
    expect(untilSettled(crowd, [0])).toBe(true);
    needs.level.fun[0] = 1;
    needs.level.thirst[0] = 0;
    expect(
      until(crowd, router, () => needs.level.thirst[0]! > 0.5),
      'never got the drink',
    ).toBe(true);
    expect(cleanliness(upkeep, 0)).toBeLessThan(1);
  });

  it('reports the kiosk an errand off a pitch was run to as a visit', () => {
    const visited: string[] = [];
    const { needs, router, crowd } = onTheBeach([0], {
      venues: [kiosk],
      night: {
        lodgings: [],
        tickOfDay: () => NOON,
        onVisited: (person, venue) => {
          if (person === 0) visited.push(venue.key);
        },
      },
    });
    expect(untilSettled(crowd, [0])).toBe(true);
    needs.level.fun[0] = 1;
    needs.level.thirst[0] = 0;
    expect(
      until(crowd, router, () => needs.level.thirst[0]! > 0.5),
      'never got the drink',
    ).toBe(true);
    expect(visited).toContain(kiosk.key);
  });

  it('walks a guest off the beach from the kiosk when their stay is over', () => {
    const clock = { tick: NOON };
    const housed = [...Array(guests.count).keys()].find((person) => homeOf(guests, person))!;
    const { needs, router, crowd } = onTheBeach([housed], {
      venues: [kiosk],
      night: { lodgings: [hotel()], tickOfDay: () => clock.tick },
    });
    expect(untilSettled(crowd, [housed])).toBe(true);
    needs.level.fun[housed] = 1;
    needs.level.thirst[housed] = 0;
    expect(
      until(crowd, router, () => router.visitOf(housed)?.venue.key === kiosk.key),
      'never went for a drink',
    ).toBe(true);

    clock.tick = bedtimeOf(guests.party[housed]!).sleepAt;
    expect(
      until(crowd, router, () => crowd.node[housed]! >= 0),
      'never came back onto the boardwalk',
    ).toBe(true);
    expect(network.gates).toContain(crowd.node[housed]);
    expect(router.stayOf(housed)).toBeNull();
    expect(needs.level.fun[housed], 'the stay gave nothing back').toBeGreaterThan(0.5);
  });

  it('brings a guest on a stay back onto the graph when it is rebuilt, rather than roaming', () => {
    const { router, crowd } = onTheBeach([0]);
    expect(untilSettled(crowd, [0])).toBe(true);
    router.rebuild([], [], [], network);
    const reseated = reseatCrowd(crowd, network);
    let back = false;
    for (let step = 0; step < 600 && !back; step++) {
      stepCrowd(reseated, MAX_STEP);
      back = reseated.node[0]! >= 0;
    }
    expect(back, 'a simulated minute and still out on the sand').toBe(true);
  });

  const showOn = (beach: number, guestsAt: readonly number[], end: { at: number }) => ({
    lodgings: [],
    tickOfDay: () => NOON,
    events: {
      eventStay: (person: number, venue: number) =>
        venue === beach && guestsAt.includes(person) ? end.at : -1,
    },
  });

  it('stands a party invited to a show facing the sea, the children sitting', () => {
    const { router, crowd } = onTheBeach(family, { night: showOn(0, family, { at: 2_000 }) });
    expect(untilSettled(crowd, family), 'the family never all settled').toBe(true);
    for (const person of family) {
      expect(router.stayOf(person)).toBe('resting');
      const child = guests.child[person] === 1;
      expect(restingOn(crowd, person)).toBe(child ? DRAWN_POSE.sitFlat : RESTING.standing);
      const tileZ = Math.floor(crowd.z[person]! / TILE_VOXELS);
      expect(
        beachDepthAt(shore, Math.floor(crowd.x[person]! / TILE_VOXELS), tileZ),
      ).toBeLessThanOrEqual(1);
    }
  });

  it('sends nobody invited to a show on an errand, however thirsty', () => {
    const { needs, router, crowd } = onTheBeach([0], {
      venues: [kiosk],
      night: showOn(1, partyOf(guests, 0), { at: 2_000 }),
    });
    expect(untilSettled(crowd, [0])).toBe(true);
    needs.level.fun[0] = 1;
    needs.level.thirst[0] = 0;
    const away = () => router.goalOf(0)?.key === kiosk.key;
    expect(tickUntil(crowd, router, 1, 200, away)).toBeNull();
  });

  it('keeps a guest waiting for a show out of the sea', () => {
    const watcher = onTheBeach([0], { night: showOn(0, partyOf(guests, 0), { at: 2_000 }) });
    expect(untilSettled(watcher.crowd, [0])).toBe(true);
    expect(watcher.router.restingUntil(0)).toBeNaN();
    const plain = onTheBeach([0]);
    expect(untilSettled(plain.crowd, [0])).toBe(true);
    expect(plain.router.restingUntil(0)).toBeGreaterThan(0);
  });

  it('invites a party already on the sand where it is, gets it up, and keeps it there for the show', () => {
    const show = { at: -1 };
    const { router, crowd } = onTheBeach(family, { night: showOn(0, family, show) });
    expect(untilSettled(crowd, family)).toBe(true);
    const spots = family.map((person) => [crowd.x[person], crowd.z[person]]);
    show.at = 2 * STAY_TICKS;
    expect(router.invite(family[0]!, 0)).toBe(true);
    for (let tick = 1; tick < show.at; tick++) router.tick(tick);
    for (const [at, person] of family.entries()) {
      expect(router.visitOf(person)?.venue.label).toBe('Beach');
      const child = guests.child[person] === 1;
      expect(restingOn(crowd, person)).toBe(child ? DRAWN_POSE.sitFlat : RESTING.standing);
      expect(crowd.heading[person]).toBe(0);
      expect([crowd.x[person], crowd.z[person]]).toEqual(spots[at]);
    }
    router.tick(show.at);
    expect(family.every((person) => router.visitOf(person) === null)).toBe(true);
  });

  it('sits a party on its loungers up for a show, and lies nobody down for one', () => {
    const show = { at: -1 };
    const walked = walkNetworkFor({ paved, levelOf: FLAT, shore, tilesX: 20, seats: loungers });
    const { router, crowd } = onTheBeach(family, { walked, night: showOn(0, family, show) });
    expect(untilSettled(crowd, family)).toBe(true);
    expect(family.some((person) => restingOn(crowd, person) === RESTING.lying)).toBe(true);
    show.at = 2 * STAY_TICKS;
    expect(router.invite(family[0]!, 0)).toBe(true);
    for (const person of family) {
      expect(restingOn(crowd, person)).not.toBe(RESTING.lying);
      expect(restingOn(crowd, person)).not.toBe(RESTING.none);
    }
  });

  it('still refuses a party on the sand an invitation anywhere but the beach', () => {
    const { router, crowd } = onTheBeach(family, { venues: [kiosk] });
    expect(untilSettled(crowd, family)).toBe(true);
    expect(router.invite(family[0]!, 0)).toBe(false);
  });

  it('calls a party off the sand for an event of its own, free to be invited once it is up', () => {
    const { router, crowd } = onTheBeach(family, { venues: [kiosk] });
    expect(untilSettled(crowd, family)).toBe(true);
    // Long before the stay would have run out by itself.
    const stayEnds = router.restingUntil(family[0]!);
    expect(stayEnds).toBeGreaterThan(40);
    router.callOffTheSand(family[0]!);
    const allFree = (): boolean => family.every((person) => router.isFree(person));
    for (let step = 0, tick = 1; tick < stayEnds && !allFree(); step++) {
      stepCrowd(crowd, MAX_STEP);
      if (step % TICKS_EVERY === 0) router.tick(tick++);
    }
    expect(allFree()).toBe(true);
    expect(router.invite(family[0]!, 0)).toBe(true);
  });

  it('is not a venue on a plot with no beach', () => {
    const { router } = routerOn(networkOf(street(8)), [], wanting(0, 'fun'));
    router.step(0, 0);
    expect(router.goalOf(0)).toBeNull();
  });
});

describe('a building on the beach', () => {
  const shore = shoreFor({
    tilesX: 20,
    tilesZ: 20,
    shore: { inset: 1, beach: 6, wave: 0, seed: 1 },
  });
  const paved: PavedTile[] = Array.from({ length: 8 }, (_, index) => ({
    tileX: 10,
    tileZ: 4 + index,
    y: 0,
  }));

  const shower: Venue = {
    ...bakery(4),
    key: 'beach-shower#0',
    id: 'beach-shower',
    label: 'Beach shower',
    role: 'service',
    satisfies: [{ need: 'hygiene', amount: 0.6 }],
    capacity: 1,
    dwellSeconds: { min: 30, max: 90 },
    tileZ: 14,
    z: 14.5 * TILE_VOXELS,
  };
  const inShower = (crowd: Crowd, person: number): boolean =>
    Math.abs(crowd.x[person]! - shower.x) < TILE_VOXELS / 2 &&
    Math.abs(crowd.z[person]! - shower.z) < TILE_VOXELS / 2;
  const network = walkNetworkFor({
    paved,
    levelOf: FLAT,
    shore,
    tilesX: 20,
    obstacles: [{ x: 4 * TILE_VOXELS, z: 14 * TILE_VOXELS, width: 16, depth: 16 }],
  });
  const gate = network.gates[0]!;

  const onTheBoardwalk = (needs: Needs, people: readonly number[]) => {
    const { router, crowd } = routerOn(network, [shower], needs);
    const start = network.nodes[nodeAt(network, 10, 8)]!;
    for (const person of people) {
      router.step(person, nodeAt(network, 10, 4));
      holdAt(crowd, person, start.x, start.y, start.z, 0);
      releaseTo(crowd, person, nodeAt(network, 10, 9));
    }
    return { router, crowd };
  };

  it('walks a grubby guest over the sand to it, holds them, and lets them back on at the gate', () => {
    expect(network.gates).toHaveLength(1);
    const needs = wanting(0, 'hygiene');
    const { router, crowd } = onTheBoardwalk(needs, [0]);
    expect(router.goalOf(0)?.key).toBe('beach-shower#0');

    let onTheSand = false;
    let heldInside = false;
    let backAt = -1;
    for (let step = 0; step < 4000 && backAt === -1; step++) {
      stepCrowd(crowd, MAX_STEP);
      // Looked for before the tick: a visit shorter than a tick starts and ends inside one.
      if (router.visitOf(0) !== null && isWaiting(crowd, 0) && inShower(crowd, 0)) {
        heldInside = true;
      }
      if (step % TICKS_EVERY === 0) router.tick(step / TICKS_EVERY);
      const visiting = router.visitOf(0) !== null;
      if (!visiting && !isRoaming(crowd, 0) && crowd.z[0]! > 12 * TILE_VOXELS) onTheSand = true;
      if (heldInside && !visiting && crowd.node[0]! >= 0) backAt = crowd.node[0]!;
    }
    expect(onTheSand, 'never walked out over the sand').toBe(true);
    expect(heldInside, 'never stood in the shower').toBe(true);
    expect(needs.level.hygiene[0]).toBeCloseTo(0.6);
    expect(backAt, 'never came back onto the boardwalk').toBe(gate);
  });

  it('keeps a guest in it through a rebuild, and walks them back over the sand after', () => {
    const { router, crowd } = onTheBoardwalk(wanting(0, 'hygiene'), [0]);
    let step = 0;
    const inside = (people: Crowd): boolean =>
      router.visitOf(0) !== null && isWaiting(people, 0) && inShower(people, 0);
    // Looked for before the tick: a visit shorter than a tick starts and ends inside one.
    for (; step < 4000; step++) {
      stepCrowd(crowd, MAX_STEP);
      if (inside(crowd)) break;
      if (step % TICKS_EVERY === 0) router.tick(step / TICKS_EVERY);
    }
    expect(inside(crowd), 'never stood in the shower').toBe(true);

    router.rebuild([shower], [], [], network);
    const reseated = reseatCrowd(crowd, network, (person) => router.holds(person));
    expect(inside(reseated)).toBe(true);
    let backAt = -1;
    for (; step < 8000 && backAt === -1; step++) {
      stepCrowd(reseated, MAX_STEP);
      if (step % TICKS_EVERY === 0) router.tick(step / TICKS_EVERY);
      if (router.visitOf(0) === null && reseated.node[0]! >= 0) backAt = reseated.node[0]!;
    }
    expect(backAt, 'never came back onto the boardwalk').toBe(gate);
  });

  it('stands a second guest in a line on the sand, outside the shower', () => {
    const needs = wanting(0, 'hygiene');
    const second = [...Array(guests.count).keys()].find(
      (person) => guests.party[person] !== guests.party[0],
    )!;
    needs.level.hygiene[second] = 0;
    const { router, crowd } = onTheBoardwalk(needs, [0, second]);

    let waiting = false;
    for (let step = 0; step < 4000 && !waiting; step++) {
      stepCrowd(crowd, MAX_STEP);
      waiting = [0, second].some((person) => router.visitOf(person)?.waiting === true);
    }
    expect(waiting, 'nobody ever had to wait').toBe(true);
    expect(router.occupancyOf('beach-shower#0')).toEqual({ inside: 1, waiting: 1 });
    const inLine = router.visitOf(0)?.waiting ? 0 : second;
    expect(isWaiting(crowd, inLine)).toBe(true);
    expect(inShower(crowd, inLine)).toBe(false);
    expect(crowd.y[inLine]).toBeCloseTo(BEACH_SURFACE);
    const tileX = Math.floor(crowd.x[inLine]! / TILE_VOXELS);
    const tileZ = Math.floor(crowd.z[inLine]! / TILE_VOXELS);
    expect(terrainAt(shore, tileX, tileZ)).toBe('beach');
    expect(blockedAt(network.sand!, crowd.x[inLine]!, crowd.z[inLine]!)).toBe(false);
  });

  it('leaves somebody on their way when the router is rebuilt mid-walk, roaming the sand', () => {
    const { router, crowd } = onTheBoardwalk(wanting(0, 'hygiene'), [0]);
    let out = false;
    for (let step = 0; step < 4000 && !out; step++) {
      stepCrowd(crowd, MAX_STEP);
      out = crowd.z[0]! > 12.5 * TILE_VOXELS;
    }
    expect(out, 'never got onto the sand').toBe(true);
    expect(isRoaming(crowd, 0)).toBe(false);

    router.rebuild([shower], [], [], network);
    for (let step = 0; step < 1000 && !isRoaming(crowd, 0); step++) stepCrowd(crowd, MAX_STEP);
    expect(isRoaming(crowd, 0)).toBe(true);
    const there = { x: crowd.x[0]!, z: crowd.z[0]! };
    for (let step = 0; step < 300; step++) stepCrowd(crowd, MAX_STEP);
    expect(Math.hypot(crowd.x[0]! - there.x, crowd.z[0]! - there.z)).toBeGreaterThan(1);
  });
});

describe('the night', () => {
  const housed = [...Array(guests.count).keys()].find((person) => homeOf(guests, person))!;
  const homeless = [...Array(guests.count).keys()].find(
    (person) => guests.home[person] === NO_HOME,
  )!;

  const nightOn = (person: number, lodging = hotel()) => {
    const network = networkOf(street(8));
    const needs = wanting(person, 'hunger');
    const clock = { tick: bedtimeOf(guests.party[person]!).sleepAt };
    const { router, crowd } = routerOn(network, [bakery(7)], needs, {
      lodgings: [lodging],
      tickOfDay: () => clock.tick,
    });
    return { network, needs, clock, router, crowd };
  };

  it('walks a guest home at bedtime, however hungry they are for the bakery', () => {
    const { network, clock, router } = nightOn(housed);
    expect(router.step(housed, nodeAt(network, 4))).toBe(nodeAt(network, 3));
    expect(router.homewardTo(housed)?.key).toBe('hotel#0');
    clock.tick = NOON;
    expect(router.step(housed, nodeAt(network, 4))).toBe(nodeAt(network, 5));
    expect(router.homewardTo(housed)).toBeNull();
  });

  it('puts a guest to bed inside their lodging when they reach its door', () => {
    const { network, router, crowd } = nightOn(housed);
    expect(router.step(housed, nodeAt(network, 1))).toBe(-1);
    expect(router.isAsleep(housed)).toBe(true);
    expect(router.asleepCount).toBe(1);
    expect(isWaiting(crowd, housed)).toBe(true);
    expect(crowd.x[housed]).toBeCloseTo(hotel().x);
    expect(crowd.z[housed]).toBeCloseTo(hotel().z);
    expect(router.step(housed, nodeAt(network, 1))).toBe(-1);
    expect(router.asleepCount).toBe(1);
  });

  it('gets them up at their wake tick, rested, and home for the morning', () => {
    const { network, needs, router, crowd } = nightOn(housed);
    router.step(housed, nodeAt(network, 1));
    needs.level.energy[housed] = 0.2;
    const { wakeAt } = bedtimeOf(guests.party[housed]!);

    router.tick(TICKS_PER_DAY + wakeAt - 1);
    expect(router.isAsleep(housed), 'up before their time').toBe(true);
    router.tick(TICKS_PER_DAY + wakeAt);
    expect(router.isAsleep(housed)).toBe(false);
    expect(router.asleepCount).toBe(0);
    expect(router.awakeAtHome(housed)).toBe(0);
    expect(router.homeCount).toBe(1);
    expect(isWaiting(crowd, housed), 'out before the morning at home').toBe(true);
    expect(needs.level.energy[housed]).toBe(1);
  });

  it('sends them out of the door once the morning at home is over', () => {
    const { network, router, crowd } = nightOn(housed);
    router.step(housed, nodeAt(network, 1));
    const { outAt } = homeHoursOf(guests.party[housed]!);

    router.tick(TICKS_PER_DAY + outAt - 1);
    expect(router.homeCount).toBe(1);
    router.tick(TICKS_PER_DAY + outAt);
    expect(router.awakeAtHome(housed)).toBe(-1);
    expect(router.homeCount).toBe(0);
    expect(isWaiting(crowd, housed)).toBe(false);
  });

  it('sends a guest home before bed, up and about there until bedtime', () => {
    const { network, clock, router, crowd } = nightOn(housed);
    const { homeAt } = homeHoursOf(guests.party[housed]!);
    const { sleepAt } = bedtimeOf(guests.party[housed]!);
    clock.tick = homeAt;
    expect(router.step(housed, nodeAt(network, 4))).toBe(nodeAt(network, 3));
    expect(router.step(housed, nodeAt(network, 1))).toBe(-1);
    expect(router.isAsleep(housed)).toBe(false);
    expect(router.awakeAtHome(housed)).toBe(0);
    expect(isWaiting(crowd, housed)).toBe(true);
    expect(router.isFree(housed)).toBe(false);

    router.tick(sleepAt - 1);
    expect(router.isAsleep(housed), 'in bed before bedtime').toBe(false);
    router.tick(sleepAt);
    expect(router.isAsleep(housed)).toBe(true);
    expect(router.awakeAtHome(housed)).toBe(-1);
    expect(router.asleepCount).toBe(1);
    expect(router.homeCount).toBe(1);
  });

  it('lets a guest home for the evening go when they are sent off the plot', () => {
    const { network, clock, router } = nightOn(housed);
    clock.tick = homeHoursOf(guests.party[housed]!).homeAt;
    router.step(housed, nodeAt(network, 1));
    router.sendHome(housed);
    expect(router.awakeAtHome(housed)).toBe(-1);
    expect(router.homeCount).toBe(0);
    expect(router.isLeaving(housed)).toBe(true);
  });

  it('never puts a guest with no bed to sleep, and routes them to venues all night', () => {
    const { network, router } = nightOn(homeless);
    expect(router.step(homeless, nodeAt(network, 4))).toBe(nodeAt(network, 5));
    expect(router.step(homeless, nodeAt(network, 1))).not.toBe(-1);
    expect(router.isAsleep(homeless)).toBe(false);
    expect(router.homewardTo(homeless)).toBeNull();
  });

  it('hears a guest with no bed at night say so, and a guest with one say nothing', () => {
    const network = networkOf(street(8));
    const { heard, onThought } = hearing();
    const clock = { tick: bedtimeOf(guests.party[homeless]!).sleepAt };
    const { router } = routerOn(network, [bakery(7)], wanting(homeless, 'hunger'), {
      lodgings: [hotel()],
      tickOfDay: () => clock.tick,
      onThought,
    });
    router.step(homeless, nodeAt(network, 4));
    router.step(homeless, nodeAt(network, 5));
    expect(heard.filter(([person]) => person === homeless).length).toBeGreaterThan(0);
    expect(heard.every(([person, kind]) => person === homeless && kind === 'no-bed')).toBe(true);

    clock.tick = bedtimeOf(guests.party[housed]!).sleepAt;
    heard.length = 0;
    router.step(housed, nodeAt(network, 4));
    expect(heard).toEqual([]);
  });

  it('lets a guest whose lodging no paving reaches walk instead of sleeping', () => {
    const { network, router } = nightOn(housed, hotel(5));
    expect(router.step(housed, nodeAt(network, 4))).toBe(nodeAt(network, 5));
    expect(router.isAsleep(housed)).toBe(false);
  });

  it('wants a guest off the sand at bedtime only when they have a bed, and not once in it', () => {
    const { network, router } = nightOn(housed);
    expect(router.offTheSand(housed)).toBe(true);
    expect(nightOn(homeless).router.offTheSand(homeless)).toBe(false);
    router.step(housed, nodeAt(network, 1));
    expect(router.isAsleep(housed)).toBe(true);
    expect(router.offTheSand(housed)).toBe(false);
  });

  it('leaves a guest asleep through a rebuild, and gets them up by the door on the new graph', () => {
    const { network, clock, router, crowd } = nightOn(housed);
    router.step(housed, nodeAt(network, 1));
    const rebuilt = networkOf(street(8).toReversed());
    expect(nodeAt(rebuilt, 1)).not.toBe(nodeAt(network, 1));
    router.rebuild([bakery(7)], [hotel()], [], rebuilt);
    expect(router.isAsleep(housed)).toBe(true);
    expect(router.asleepCount).toBe(1);
    expect(router.holds(housed)).toBe(true);
    clock.tick = NOON;
    router.tick(NOON);
    expect(router.isAsleep(housed)).toBe(false);
    expect(crowd.node[housed]).toBe(nodeAt(rebuilt, 1));
  });

  it('wakes a guest whose lodging the rebuild moved', () => {
    const { network, router } = nightOn(housed);
    router.step(housed, nodeAt(network, 1));
    router.rebuild([bakery(9)], [hotel(1)], [], networkOf(street(10)));
    expect(router.asleepCount).toBe(0);
    expect(router.isAsleep(housed)).toBe(false);
    expect(router.holds(housed)).toBe(false);
  });
});

describe('invitations', () => {
  const housed = [...Array(guests.count).keys()].find((person) => homeOf(guests, person))!;
  const STAGE_AT = 6;

  const stageAt = (tileX: number): Venue => ({
    ...bakery(tileX),
    key: 'kids-club#0',
    id: 'kids-club',
    label: 'Kids club',
    role: 'activity',
    satisfies: [{ need: 'fun', amount: 0.3 }],
    capacity: 20,
    dwellSeconds: { min: 60, max: 120 },
    stage: true,
  });

  const invited = (
    events: EventParts,
    clock = { tick: NOON },
  ): { network: WalkNetwork; router: Router; needs: Needs; crowd: Crowd } => {
    const network = networkOf(street(8));
    const needs = wanting(housed, 'hunger');
    const { router, crowd } = routerOn(network, [bakery(0), stageAt(STAGE_AT)], needs, {
      lodgings: [hotel()],
      tickOfDay: () => clock.tick,
      events,
    });
    return { network, router, needs, crowd };
  };

  it('walks an invited party to the event instead of where they would have gone', () => {
    const { network, router } = invited({});
    const sibling = partyOf(guests, housed).find((member) => member !== housed);
    expect(router.invite(housed, 1)).toBe(true);
    expect(router.goalOf(housed)?.key).toBe('kids-club#0');
    if (sibling !== undefined) expect(router.goalOf(sibling)?.key).toBe('kids-club#0');
    expect(router.step(housed, nodeAt(network, 3))).toBe(nodeAt(network, 4));
  });

  it('keeps an invited guest inside until the event ends', () => {
    const end = 300;
    const { network, router } = invited({
      eventStay: (person, venue) => (person === housed && venue === 1 ? end : -1),
    });
    router.invite(housed, 1);
    expect(router.step(housed, nodeAt(network, STAGE_AT))).toBe(-1);
    for (let tick = 1; tick < end; tick++) router.tick(tick);
    expect(router.visitOf(housed)?.venue.key).toBe('kids-club#0');
    router.tick(end);
    expect(router.visitOf(housed)).toBeNull();
  });

  it('keeps an invited party up past its bedtime, and sends it home once that is over', () => {
    const party = guests.party[housed]!;
    const up = { late: true };
    const clock = { tick: bedtimeOf(party).sleepAt + 5 };
    const { network, router } = invited({ upLate: (each) => up.late && each === party }, clock);
    expect(router.invite(housed, 1)).toBe(true);
    expect(router.step(housed, nodeAt(network, 4))).toBe(nodeAt(network, 5));
    expect(router.offTheSand(housed)).toBe(false);
    up.late = false;
    expect(router.step(housed, nodeAt(network, 4))).toBe(nodeAt(network, 3));
    expect(router.homewardTo(housed)?.key).toBe('hotel#0');
  });

  it('tells of every guest who wakes, once', () => {
    const woke: number[] = [];
    const clock = { tick: bedtimeOf(guests.party[housed]!).sleepAt };
    const { network, router } = invited({ onWoke: (person) => woke.push(person) }, clock);
    router.step(housed, nodeAt(network, 1));
    expect(router.isAsleep(housed)).toBe(true);
    const { wakeAt } = bedtimeOf(guests.party[housed]!);
    router.tick(TICKS_PER_DAY + wakeAt - 1);
    expect(woke).toEqual([]);
    router.tick(TICKS_PER_DAY + wakeAt);
    router.tick(TICKS_PER_DAY + wakeAt + 1);
    expect(woke).toEqual([housed]);
  });

  it('invites nobody asleep, inside a venue, or out of range', () => {
    const clock = { tick: bedtimeOf(guests.party[housed]!).sleepAt };
    const night = invited({}, clock);
    night.router.step(housed, nodeAt(night.network, 1));
    expect(night.router.isAsleep(housed)).toBe(true);
    expect(night.router.invite(housed, 1)).toBe(false);

    const day = invited({});
    day.router.step(housed, nodeAt(day.network, 2));
    expect(day.router.step(housed, nodeAt(day.network, 0))).toBe(-1);
    expect(day.router.visitOf(housed)?.venue.key).toBe('bakery#0');
    expect(day.router.isFree(housed)).toBe(false);
    expect(day.router.invite(housed, 1)).toBe(false);
    expect(day.router.invite(-1, 1)).toBe(false);
    expect(day.router.invite(guests.count - 1, 9)).toBe(false);
  });
});

describe('a night out', () => {
  const party = guests.party[0]!;
  const LATE = 23 * 60;

  const funAt = (tileX: number, key: string): Venue => ({
    ...bakery(tileX),
    key,
    id: key.split('#')[0]!,
    label: key,
    role: 'activity',
    satisfies: [{ need: 'fun', amount: 0.8 }],
  });
  const club = { ...funAt(7, 'night-club#0'), hours: { opens: 20 * 60, closes: 2 * 60 } };

  const outOn = (tick: number, outLate: boolean) => {
    const network = networkOf(street(8));
    const { heard, onThought } = hearing();
    const over: number[] = [];
    const { router } = routerOn(network, [funAt(1, 'minigolf#0'), club], wanting(0, 'fun'), {
      lodgings: [],
      tickOfDay: () => tick,
      onThought,
      events: {
        outLate: (each) => outLate && each === party,
        onNightOver: (each) => over.push(each),
      },
    });
    router.step(0, nodeAt(network, 0));
    return { router, heard, over };
  };

  it('takes a party out late past the closer minigolf, to the venue that keeps late hours', () => {
    const { router, over } = outOn(LATE, true);
    expect(router.goalOf(0)?.key).toBe('night-club#0');
    expect(over).toEqual([]);
  });

  it('ends the night of a party out late once nothing late is open, without a complaint', () => {
    const { router, heard, over } = outOn(3 * 60, true);
    expect(router.goalOf(0)).toBeNull();
    expect(over).toEqual([party]);
    expect(heard.filter(([, kind]) => kind === 'nothing-for')).toEqual([]);
  });

  it('leaves the choice of a party not out late as it was', () => {
    const { router, over } = outOn(LATE, false);
    expect(router.goalOf(0)?.key).toBe('minigolf#0');
    expect(over).toEqual([]);
  });
});

interface Watch {
  readonly roamsBeach?: boolean;
  readonly step?: (router: Router, person: number, at: number) => number;
  readonly tick?: (crowd: Crowd, people: Guests) => void;
  readonly framesPerTick?: number;
}

const NORMAL_FRAMES_PER_TICK = Math.round(
  (crowdScaleFor('normal') * SPEED_DAY_SECONDS.normal) / TICKS_PER_DAY / MAX_STEP,
);

interface ShareOut {
  readonly ranked: readonly (readonly [string, number])[];
  readonly busiest: ReadonlyMap<
    string,
    { readonly key: string; readonly share: number; readonly of: number }
  >;
  readonly ignored: readonly string[];
}

// Wants only: first aid serves health, which nobody needs until somebody is hurt.
const serves = (venue: Venue): boolean =>
  venue.satisfies.some((relief) => relief.amount > 0 && GUEST_NEEDS.includes(relief.need));

const shareOutOf = (
  standing: readonly Venue[],
  visits: ReadonlyMap<string, number>,
  reachable: (venue: Venue) => boolean,
): ShareOut => {
  const ranked = [...visits.entries()].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const busiest = new Map<string, { key: string; share: number; of: number }>();
  for (const need of GUEST_NEEDS) {
    const serving = standing.filter((venue) =>
      venue.satisfies.some((relief) => relief.need === need && relief.amount > 0),
    );
    let of = 0;
    let most = { key: 'nothing', visits: 0 };
    for (const venue of serving) {
      const went = visits.get(venue.key) ?? 0;
      of += went;
      if (went > most.visits) most = { key: venue.key, visits: went };
    }
    if (of > 0) busiest.set(need, { key: most.key, share: most.visits / of, of });
  }
  const ignored = standing
    .filter((venue) => serves(venue) && reachable(venue) && !(visits.get(venue.key)! > 0))
    .map((venue) => venue.key);
  return { ranked, busiest, ignored };
};

// For the golden test: a typed array's type is part of a save's shape.
const shapeOf = (value: unknown): unknown => {
  if (ArrayBuffer.isView(value)) {
    return `${value.constructor.name}(${(value as unknown as ArrayLike<unknown>).length})`;
  }
  if (Array.isArray(value)) return `Array(${value.length})`;
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.keys(value)
        .toSorted()
        .map((key) => [key, shapeOf((value as Record<string, unknown>)[key])]),
    );
  }
  return typeof value;
};
const digestOf = (value: unknown): string =>
  createHash('sha256')
    .update(
      JSON.stringify(value, (_key, inner: unknown) => {
        if (ArrayBuffer.isView(inner)) {
          return [inner.constructor.name, ...Array.from(inner as unknown as ArrayLike<unknown>)];
        }
        if (typeof inner !== 'object' || inner === null || Array.isArray(inner)) return inner;
        return Object.fromEntries(
          Object.keys(inner)
            .toSorted()
            .map((key) => [key, (inner as Record<string, unknown>)[key]]),
        );
      }),
    )
    .digest('hex')
    .slice(0, 16);

describe('on the reference resort', () => {
  const layout = referenceWorldOf(referenceJson);
  const plan = planOfWorld(layout);
  const terrain = terrainFor(plan);
  const levelOf: LevelProvider = (x, z) => terrain.levelOf(x, z);
  const span = ownedSpan(plan.land ?? null, plan);
  const network = walkNetworkFor({
    paved: layout.paths,
    levelOf,
    shore: shoreFor(plan),
    tilesX: plan.tilesX,
    span,
  });
  const venues = venuesOn(layout.placements);

  it('stands every place in every line on a paved tile', () => {
    const paved = new Set(layout.paths.map((tile) => `${tile.tileX},${tile.tileZ}`));
    const index = nodeIndexFor(network);
    let spots = 0;
    let off: string | null = null;
    for (const venue of venues) {
      for (const door of doorsFor(venue, index).nodes) {
        for (const [slot, spot] of queueLaneFor(network, door, venue).entries()) {
          spots++;
          const tile = `${Math.floor(spot.x / TILE_VOXELS)},${Math.floor(spot.z / TILE_VOXELS)}`;
          if (!paved.has(tile)) off ??= `${venue.key} door ${door} slot ${slot} on ${tile}`;
        }
      }
    }
    expect(spots, 'no lanes laid at all').toBeGreaterThan(venues.length);
    expect(off).toBeNull();
  });

  it('walks a starving guest nearer the place they chose', () => {
    expect(venues.length).toBeGreaterThan(0);
    const people = createGuests({
      count: 200,
      homes: [{ key: 'hotel#0', id: 'hotel', label: 'Hotel', beds: 200 }],
      variants: 4,
      childVariant: 3,
      seed: 11,
    });
    const needs = createNeeds(people, 9);

    let crowd: Crowd | null = null;
    const router = createRouter({
      guests: people,
      needs,
      venues,
      lodgings: [],
      gateways: [],
      onLeave: () => {},
      network,
      tickOfDay: () => NOON,
      crowd: () => crowd!,
      upkeep: spotless(venues.length),
      seed: 17,
    });
    crowd = createCrowd({
      network,
      count: people.count,
      variants: 4,
      seed: 3,
      routeOf: (person, at) => router.step(person, at),
    });

    // Alone, as a sibling may already have set off with the party for a venue that feeds nobody.
    const hungry = [...Array(people.count).keys()].find(
      (person) => !isRoaming(crowd!, person) && partyOf(people, person).length === 1,
    )!;
    needs.level.hunger[hungry] = 0;

    for (let step = 0; step < 60; step++) stepCrowd(crowd, MAX_STEP);
    const goal = router.goalOf(hungry);
    expect(goal, 'a hungry guest on a plot with food chose nowhere').not.toBeNull();
    const distanceTo = (): number =>
      Math.hypot(goal!.x - crowd!.x[hungry]!, goal!.z - crowd!.z[hungry]!);
    const before = distanceTo();

    let nearest = before;
    for (let step = 0; step < 2400; step++) {
      stepCrowd(crowd, MAX_STEP);
      if (step % TICKS_EVERY === 0) router.tick(step / TICKS_EVERY);
      nearest = Math.min(nearest, distanceTo());
    }

    expect(nearest).toBeLessThan(before);
    expect(needs.level.hunger[hungry]).toBeGreaterThan(0);
    expect(crowd.x[hungry]).toBeGreaterThanOrEqual(0);
    expect(crowd.z[hungry]).toBeGreaterThanOrEqual(0);
    expect(crowd.x[hungry]).toBeLessThanOrEqual(plan.tilesX * TILE_VOXELS);
    expect(crowd.z[hungry]).toBeLessThanOrEqual(plan.tilesZ * TILE_VOXELS);
  });

  const starving = (
    capacityOf: (venue: Venue) => number,
    need: GuestNeed = 'hunger',
    walked: WalkNetwork = network,
    watch: Watch = {},
  ) => {
    const people = createGuests({
      count: 600,
      homes: [{ key: 'hotel#0', id: 'hotel', label: 'Hotel', beds: 600 }],
      variants: 4,
      childVariant: 3,
      seed: 12,
    });
    const needs = createNeeds(people, 13);
    needs.level[need].fill(0);
    const before = new Float32Array(needs.level[need]);
    const standing: Venue[] = [];
    for (const venue of venues) standing.push({ ...venue, capacity: capacityOf(venue) });

    let crowd: Crowd | null = null;
    const router = createRouter({
      guests: people,
      needs,
      venues: standing,
      lodgings: [],
      gateways: [],
      onLeave: () => {},
      network: walked,
      tickOfDay: () => NOON,
      crowd: () => crowd!,
      upkeep: spotless(standing.length),
      seed: 19,
    });
    crowd = createCrowd({
      network: walked,
      count: people.count,
      variants: 4,
      seed: 4,
      routeOf: (person, at) =>
        watch.step ? watch.step(router, person, at) : router.step(person, at),
      roamsBeach: watch.roamsBeach ?? true,
    });

    const food = standing.filter((venue) => venue.satisfies.some((relief) => relief.need === need));
    expect(food.length, `a plot with nothing for ${need} on it`).toBeGreaterThan(0);
    const served = new Set<string>();

    let queued = 0;
    let busiest = 0;
    let over: string | null = null;
    for (let tick = 1; tick <= TICKS_PER_DAY / 2; tick++) {
      const frames = watch.framesPerTick ?? TICKS_EVERY;
      for (let frame = 0; frame < frames; frame++) stepCrowd(crowd, MAX_STEP);
      router.tick(tick);
      watch.tick?.(crowd, people);
      for (const venue of food) {
        const here = router.occupancyOf(venue.key)!;
        if (here.inside > venue.capacity)
          over ??= `${venue.key} held ${here.inside} on tick ${tick}`;
        queued = Math.max(queued, here.waiting);
        busiest = Math.max(busiest, here.inside);
        if (here.inside > 0) served.add(venue.id);
      }
    }

    let fed = 0;
    let confused: string | null = null;
    for (let person = 0; person < people.count; person++) {
      if (needs.level[need][person]! > before[person]!) fed++;
      const visit = router.visitOf(person);
      if (visit && !standing.includes(visit.venue) && !isBeach(visit.venue)) {
        confused ??= `person ${person}`;
      }
    }
    return { over, queued, busiest, fed, confused, served, router, food };
  };

  it('never lets a venue hold more people than it says it does', () => {
    const run = starving((venue) => venue.capacity);
    expect(run.over).toBeNull();
    expect(run.confused).toBeNull();
    expect(run.busiest, 'nobody ever got inside anything').toBeGreaterThan(0);
    expect(run.fed, 'half a simulated day and nobody ate').toBeGreaterThan(0);
  });

  const furnished = walkNetworkFor({
    paved: layout.paths,
    levelOf,
    shore: shoreFor(plan),
    tilesX: plan.tilesX,
    span,
    obstacles: layout.placements,
  });
  const furnishedIndex = nodeIndexFor(furnished);
  const SAND_TILES = 40;

  it('reaches every venue on the plot', () => {
    const unreachable = venues
      .filter((venue) => {
        const doors = doorsFor(venue, furnishedIndex, furnished);
        if (doors.nodes.length > 0) return false;
        return sandRoutesFor(furnished, doors.sand, SAND_TILES).length === 0;
      })
      .map((venue) => `${venue.key} at ${venue.tileX},${venue.tileZ}`);
    expect(unreachable).toEqual([]);
  });

  it('keeps every line on the sand and every step over it on open beach', () => {
    const shore = furnished.beach!.shore;
    let points = 0;
    let off: string | null = null;
    const check = (what: string, point: { readonly x: number; readonly z: number }): void => {
      points++;
      const tile = terrainAt(
        shore,
        Math.floor(point.x / TILE_VOXELS),
        Math.floor(point.z / TILE_VOXELS),
      );
      if (tile !== 'beach' || blockedAt(furnished.sand!, point.x, point.z)) {
        off ??= `${what} at ${point.x},${point.z}`;
      }
    };
    for (const venue of venues) {
      const doors = doorsFor(venue, furnishedIndex, furnished);
      if (doors.nodes.length > 0) continue;
      for (const route of sandRoutesFor(furnished, doors.sand, SAND_TILES)) {
        for (const [leg, point] of route.waypoints.entries()) {
          check(`${venue.key} from gate ${route.gate}, waypoint ${leg}`, point);
        }
        const towards = route.waypoints.at(-2) ?? furnished.nodes[route.gate]!;
        for (const [slot, spot] of sandLaneFor(
          furnished,
          route.waypoints.at(-1)!,
          towards,
        ).entries()) {
          check(`${venue.key} line slot ${slot}`, spot);
        }
      }
    }
    expect(points, 'nothing on the sand to check').toBeGreaterThan(100);
    expect(off).toBeNull();
  });

  it('sends grubby guests over the sand to wash on the beach', () => {
    const run = starving((venue) => venue.capacity, 'hygiene', furnished, {
      framesPerTick: NORMAL_FRAMES_PER_TICK,
    });
    expect(run.over).toBeNull();
    expect(run.confused).toBeNull();
    const onTheBeach = [...run.served].filter(
      (id) => id === 'beach-shower' || id === 'changing-cabins',
    );
    expect(
      onTheBeach,
      `half a day and nobody washed on the beach: ${[...run.served].join(', ')}`,
    ).not.toEqual([]);
  });

  it('settles bored guests on the beach in parties, and nobody roams it', () => {
    const seated = walkNetworkFor({
      paved: layout.paths,
      levelOf,
      shore: shoreFor(plan),
      tilesX: plan.tilesX,
      span,
      obstacles: layout.placements,
      seats: seatSpotsFor(layout.placements.map(seatSiteOf)),
    });
    expect(seated.beachSeats.length, 'no loungers on the beach').toBeGreaterThan(0);
    const shore = seated.beach!.shore;
    const seen = { roamers: 0, peak: 0, onLoungers: 0, arrivals: 0, turnedBack: 0 };
    const turnedBackAt = new Set<number>();
    let off: string | null = null;
    let overlap: string | null = null;

    const run = starving((venue) => venue.capacity, 'fun', seated, {
      roamsBeach: false,
      framesPerTick: NORMAL_FRAMES_PER_TICK,
      step: (router, person, at) => {
        const toTheBeach =
          seated.nodes[at]?.gate === true &&
          router.visitOf(person) === null &&
          router.goalOf(person)?.label === 'Beach';
        const onward = router.step(person, at);
        if (!toTheBeach) return onward;
        seen.arrivals++;
        if (router.stayOf(person) !== 'arriving') {
          seen.turnedBack++;
          turnedBackAt.add(at);
        }
        return onward;
      },
      tick: (crowd, people) => {
        const lying: number[] = [];
        let onLoungers = 0;
        for (let person = 0; person < crowd.count; person++) {
          if (isRoaming(crowd, person)) seen.roamers++;
          if (!isWaiting(crowd, person) || !resting(crowd, person)) continue;
          lying.push(person);
          if (crowd.seat[person]! >= 0) onLoungers++;
          const { x, y, z } = { x: crowd.x[person]!, y: crowd.y[person]!, z: crowd.z[person]! };
          if (y >= 2) continue;
          const tile = terrainAt(shore, Math.floor(x / TILE_VOXELS), Math.floor(z / TILE_VOXELS));
          if (tile !== 'beach' || blockedAt(seated.sand!, x, z))
            off ??= `person ${person} at ${x},${z}`;
        }
        const onSand = lying.filter((person) => crowd.y[person]! < 2).length;
        seen.peak = Math.max(seen.peak, onSand);
        seen.onLoungers = Math.max(seen.onLoungers, onLoungers);
        for (const [index, a] of lying.entries()) {
          for (const b of lying.slice(index + 1)) {
            if (people.party[a] === people.party[b]) continue;
            if (Math.hypot(crowd.x[a]! - crowd.x[b]!, crowd.z[a]! - crowd.z[b]!) < 3) {
              overlap ??= `people ${a} and ${b}`;
            }
          }
        }
      },
    });

    expect(run.over).toBeNull();
    expect(run.confused).toBeNull();
    expect(seen.roamers, 'somebody roamed the beach').toBe(0);
    expect(seen.peak, `the most ever resting on the sand at once`).toBeGreaterThanOrEqual(20);
    expect(seen.onLoungers, 'nobody lay on a lounger').toBeGreaterThan(0);
    expect(off).toBeNull();
    expect(overlap).toBeNull();
    expect(
      seen.turnedBack,
      `${seen.turnedBack} of ${seen.arrivals} turned back at gates ${[...turnedBackAt].join(', ')}`,
    ).toBeLessThanOrEqual(0.1 * seen.arrivals);
  });

  // The declared capacities never bind on this plot, so a line only forms at capacity 1.
  it('grows a line at the door when every place holds one person', () => {
    const run = starving(() => 1);
    expect(run.over).toBeNull();
    expect(run.confused).toBeNull();
    expect(run.busiest).toBe(1);
    expect(run.queued, 'six hundred hungry guests and no line anywhere').toBeGreaterThan(0);
    expect(run.fed, 'a line formed and nothing ever came out of it').toBeGreaterThan(1);
  });
  it('counts the doors that turned people away, and where most of it happened', () => {
    const run = starving(() => 1);
    const balks = run.router.dayBalks();
    expect(balks.size, 'six hundred hungry guests and nobody ever refused').toBeGreaterThan(0);

    const worst = [...balks.entries()].toSorted((a, b) => b[1] - a[1])[0]!;
    expect(run.food.map((venue) => venue.key)).toContain(worst[0]);
    expect(run.router.dayVisits().get(worst[0])).toBeGreaterThan(0);
    for (const key of balks.keys()) expect(run.router.dayVisits().has(key)).toBe(true);
  });

  it('sends the resort to bed at night and gets it up in the morning', () => {
    const lodgings = lodgingsOn(layout.placements);
    const people = createGuests({
      count: 800,
      homes: lodgings.toSorted((a, b) => b.beds - a.beds || a.key.localeCompare(b.key)),
      variants: 4,
      childVariant: 3,
      seed: 21,
    });
    const needs = createNeeds(people, 23);
    let ticks = 20 * 60;

    let crowd: Crowd | null = null;
    const router = createRouter({
      guests: people,
      needs,
      venues,
      lodgings,
      gateways: [],
      onLeave: () => {},
      network,
      tickOfDay: () => ticks % TICKS_PER_DAY,
      crowd: () => crowd!,
      upkeep: spotless(venues.length),
      seed: 29,
    });
    crowd = createCrowd({
      network,
      count: people.count,
      variants: 4,
      seed: 5,
      routeOf: (person, at) => router.step(person, at),
    });

    const housed = [...Array(people.count).keys()].filter((person) => homeOf(people, person));
    expect(housed.length).toBeLessThan(people.count);
    const wentToBedWith = new Float32Array(people.count).fill(-1);
    const gotUpWith = new Float32Array(people.count).fill(-1);
    let strangerBed: string | null = null;
    let homelessAsleep: string | null = null;
    let atTwo = { onTheGraph: 0, bedward: 0 };

    while (ticks < TICKS_PER_DAY + 9 * 60) {
      for (let frame = 0; frame < TICKS_EVERY; frame++) stepCrowd(crowd, MAX_STEP);
      ticks++;
      decayNeeds(needs, people, 1);
      router.tick(ticks);
      for (const person of housed) {
        if (wentToBedWith[person]! >= 0 && gotUpWith[person] === -1 && !router.isAsleep(person)) {
          gotUpWith[person] = needs.level.energy[person]!;
        }
        if (!router.isAsleep(person) || wentToBedWith[person] !== -1) continue;
        wentToBedWith[person] = needs.level.energy[person]!;
        const home = lodgings[lodgingFor(lodgings, homeOf(people, person)!.key)]!;
        const there =
          Math.abs(crowd.x[person]! - home.x) < 1e-3 && Math.abs(crowd.z[person]! - home.z) < 1e-3;
        if (!there) strangerBed ??= `person ${person} is not in ${home.key}`;
      }
      if (ticks !== TICKS_PER_DAY + 2 * 60) continue;
      for (let person = 0; person < people.count; person++) {
        if (people.home[person] === NO_HOME && router.isAsleep(person)) {
          homelessAsleep ??= `person ${person}`;
        }
      }
      const walking = housed.filter(
        (person) => !isRoaming(crowd!, person) && router.visitOf(person) === null,
      );
      atTwo = {
        onTheGraph: walking.length,
        bedward: walking.filter((person) => router.homewardTo(person) !== null).length,
      };
    }

    expect(strangerBed).toBeNull();
    expect(homelessAsleep).toBeNull();
    expect(atTwo.bedward).toBeGreaterThanOrEqual(0.7 * atTwo.onTheGraph);
    const slept = housed.filter((person) => wentToBedWith[person]! >= 0);
    expect(slept.length, 'a whole night and nobody reached a bed').toBeGreaterThan(0);
    expect(router.asleepCount, 'somebody is still in bed at nine').toBe(0);
    const tired = slept.find((person) => !(gotUpWith[person]! > wentToBedWith[person]!));
    expect(tired, 'got up as tired as they went to bed').toBeUndefined();
  });

  it('feeds a hungry family at the edge of its reach before the walk has eaten the meal', () => {
    const people = createGuests({
      count: 200,
      homes: [{ key: 'hotel#0', id: 'hotel', label: 'Hotel', beds: 200 }],
      variants: 4,
      childVariant: 3,
      seed: 11,
    });
    const needs = createNeeds(people, 9);
    for (const need of GUEST_NEEDS) needs.level[need].fill(1);
    const food = venues.filter((venue) => venue.satisfies.some((each) => each.need === 'hunger'));

    let clock = withSpeed(createSimClock(0, 10 / 24), 'normal');
    let crowd: Crowd | null = null;
    const router = createRouter({
      guests: people,
      needs,
      venues,
      lodgings: [],
      gateways: [],
      onLeave: () => {},
      network,
      tickOfDay: () => clock.ticks % TICKS_PER_DAY,
      crowd: () => crowd!,
      upkeep: spotless(venues.length),
      seed: 17,
    });
    crowd = createCrowd({
      network,
      count: people.count,
      variants: 4,
      seed: 3,
      routeOf: (person, at) => router.step(person, at),
    });

    const reach = ARCHETYPES.family.reach;
    const nearestFood = (person: number): number =>
      Math.min(
        ...food.map((venue) =>
          Math.hypot(venue.x - crowd!.x[person]!, venue.z - crowd!.z[person]!),
        ),
      );
    const family = [...Array(people.count).keys()].filter(
      (person) =>
        people.parties[people.party[person]!]!.kind === 'family' &&
        people.parties[people.party[person]!]!.wheelchair < 0 &&
        !isRoaming(crowd!, person) &&
        nearestFood(person) <= reach,
    );
    const hungry = family.toSorted((a, b) => nearestFood(b) - nearestFood(a))[0]!;
    expect(
      nearestFood(hungry),
      'nobody in a family starts near the edge of their reach',
    ).toBeGreaterThan(reach / 2);
    needs.level.hunger[hungry] = 0.3;

    const scale = crowdScaleFor('normal');
    let setOff: { tick: number; hunger: number } | null = null;
    let arrived: { tick: number; hunger: number } | null = null;
    let left: number | null = null;
    const frame = 1 / 60;
    const until = clock.ticks + 6 * 60;
    while (left === null && clock.ticks < until) {
      const advanced = advanceClock(clock, frame);
      clock = advanced.clock;
      if (advanced.ticks > 0) {
        decayNeeds(needs, people, advanced.ticks);
        for (let tick = advanced.ticks; tick > 0; tick--) router.tick(clock.ticks - tick + 1);
      }
      stepCrowd(crowd, frame * scale);

      const hunger = needs.level.hunger[hungry]!;
      if (!setOff && router.goalOf(hungry)) setOff = { tick: clock.ticks, hunger };
      if (setOff && !arrived && router.visitOf(hungry)) arrived = { tick: clock.ticks, hunger };
      if (arrived && !router.visitOf(hungry)) left = hunger;
    }

    console.log(
      'family goal',
      router.goalOf(hungry)?.key,
      router.visitOf(hungry)?.venue.key,
      setOff,
      arrived,
    );
    expect(setOff, 'a hungry family chose nowhere to eat').not.toBeNull();
    expect(arrived, 'six simulated hours and they never got there').not.toBeNull();
    expect(left, 'they never came out again').not.toBeNull();
    expect(left!).toBeGreaterThan(setOff!.hunger);
    expect(arrived!.tick - setOff!.tick).toBeLessThan(120);
  });

  const OPENS_ON = 2;

  // At `normal`'s pace: at real time nobody reaches a gate in three days.
  it('lets stays end and coaches fill the beds they gave back', () => {
    const homes = lodgingsOn(layout.placements).map((lodging) => ({
      key: lodging.key,
      id: lodging.id,
      label: lodging.label,
      beds: lodging.beds,
    }));
    const people = createGuests({
      count: 400,
      homes: homes.toSorted((a, b) => b.beds - a.beds),
      variants: 4,
      childVariant: 3,
      seed: 12,
    });
    const needs = createNeeds(people, 13);
    const happiness = createHappiness(people.count);
    const gateways = gatewaysOn(layout.placements);
    expect(gateways.length, 'the plot has no gate at all').toBeGreaterThan(0);

    let crowd: Crowd | null = null;
    const arrivals = createRandom(41);
    let checkedOut = 0;
    const router = createRouter({
      guests: people,
      needs,
      venues,
      lodgings: lodgingsOn(layout.placements),
      gateways,
      onLeave: (person) => {
        const left = checkOutParty(people, people.party[person]!);
        checkedOut += left.length;
        for (const member of left) {
          router.forget(member);
          takeOffPlot(crowd!, member, crowd!.x[member]!, crowd!.y[member]!, crowd!.z[member]!);
        }
      },
      network,
      tickOfDay: () => tick % TICKS_PER_DAY,
      crowd: () => crowd!,
      upkeep: spotless(venues.length),
      seed: 19,
    });
    crowd = createCrowd({
      network,
      count: people.count,
      variants: 4,
      seed: 4,
      routeOf: (person, at) => router.step(person, at),
      offTheSand: (person) => router.offTheSand(person),
      roamsBeach: false,
    });

    const beds = bedCount(people).beds;
    let tick = OPENS_ON * TICKS_PER_DAY;
    let checkedIn = 0;
    let moved: string | null = null;
    let overCapacity: string | null = null;
    let overBeds: string | null = null;
    const parked = new Map<number, string>();

    // Opened on day 2: `createGuests` spreads arrivals over each stay, so nobody
    // leaves before the second morning and day 0 would be two days of nothing.
    for (tick = OPENS_ON * TICKS_PER_DAY; tick <= (OPENS_ON + 3) * TICKS_PER_DAY; tick++) {
      for (let frame = 0; frame < NORMAL_FRAMES_PER_TICK; frame++) stepCrowd(crowd, MAX_STEP);
      decayNeeds(needs, people, 1);
      router.tick(tick);
      if (checkInDue(tick, tick)) {
        const day = Math.floor(tick / TICKS_PER_DAY);
        const rating = ratingFor({
          happiness: meanHappiness(happiness, people),
          present: presentCount(people),
          housed: bedCount(people).taken,
        });
        const arrived = runCheckIn({
          guests: people,
          needs,
          happiness,
          rating,
          day,
          random: arrivals,
        });
        checkedIn += arrived.length;
        for (const person of arrived) router.admit(person, router.arrivalNode);
        for (let person = 0; person < people.count; person++) {
          if (people.present[person] !== 1) continue;
          if (people.arrivedOn[person]! + people.nights[person]! >= day) continue;
          router.sendHome(person);
        }
      }
      for (let person = 0; person < people.count; person++) {
        const here = `${crowd.x[person]},${crowd.y[person]},${crowd.z[person]}`;
        if (!isOffPlot(crowd, person)) {
          parked.delete(person);
          continue;
        }
        const was = parked.get(person);
        if (was === undefined) parked.set(person, here);
        else if (was !== here) moved ??= `person ${person} moved from ${was} to ${here}`;
      }
      if (presentCount(people) > people.count) overCapacity ??= `on tick ${tick}`;
      if (bedCount(people).taken > beds) overBeds ??= `on tick ${tick}`;
    }

    const sentBy = Math.floor((tick - 1) / TICKS_PER_DAY) - 1;
    let stranded = 0;
    for (let person = 0; person < people.count; person++) {
      if (people.present[person] !== 1) continue;
      if (people.arrivedOn[person]! + people.nights[person]! < sentBy) stranded++;
    }
    expect(stranded, 'somebody was sent for a gate and never reached one').toBe(0);
    expect(checkedOut, 'three days and nobody left').toBeGreaterThan(0);
    expect(checkedIn, 'three days and nobody arrived').toBeGreaterThan(0);
    expect(moved, 'somebody off the plot was walked about').toBeNull();
    expect(overCapacity, 'more guests than the plot has bodies').toBeNull();
    expect(overBeds, 'more beds taken than the plot has').toBeNull();
    expect(presentCount(people)).toBe(bedCount(people).taken);
  });
  // Four receptions of capacity 12, opened empty on a five-star day: the most a day can send them.
  // Measured: 178 admitted, none still checking in at 21:00, and a line of 12 at worst.
  it("checks a whole opening day's arrivals in at the desks by evening", () => {
    const seated = walkNetworkFor({
      paved: layout.paths,
      levelOf,
      shore: shoreFor(plan),
      tilesX: plan.tilesX,
      span,
      obstacles: layout.placements,
      seats: seatSpotsFor(layout.placements.map(seatSiteOf)),
    });
    const lodgings = lodgingsOn(layout.placements);
    const people = createGuests({
      count: 560,
      homes: lodgings.toSorted((a, b) => b.beds - a.beds || a.key.localeCompare(b.key)),
      variants: 4,
      childVariant: 3,
      seed: 12,
      away: true,
    });
    const needs = createNeeds(people, 13);
    const happiness = createHappiness(people.count);
    const desks = venues.filter((venue) => venue.receives);
    expect(desks.map((venue) => venue.capacity)).toEqual([12]);
    let tick = 10 * 60;

    let crowd: Crowd | null = null;
    const router = createRouter({
      guests: people,
      needs,
      venues,
      lodgings,
      gateways: gatewaysOn(layout.placements),
      onLeave: () => {},
      network: seated,
      tickOfDay: () => tick % TICKS_PER_DAY,
      crowd: () => crowd!,
      upkeep: spotless(venues.length),
      seed: 19,
    });
    crowd = createCrowd({
      network: seated,
      count: people.count,
      variants: 4,
      seed: 4,
      routeOf: (person, at) => router.step(person, at),
      offTheSand: (person) => router.offTheSand(person),
      roamsBeach: false,
    });
    for (let person = 0; person < people.count; person++) {
      takeOffPlot(crowd, person, crowd.x[person]!, crowd.y[person]!, crowd.z[person]!);
    }
    expect(router.receptionReachable, 'the entrance reaches no desk').toBe(true);

    const rating = ratingFor({ happiness: 1, present: 10, housed: 10 });
    const arrivals = createRandom(41);
    let planned = 0;
    let admitted = 0;
    let longestLine = 0;
    let stillArriving = -1;
    for (; tick <= TICKS_PER_DAY; tick++) {
      for (let frame = 0; frame < NORMAL_FRAMES_PER_TICK; frame++) stepCrowd(crowd, MAX_STEP);
      decayNeeds(needs, people, 1);
      router.tick(tick);
      for (const wave of wavesDue(tick, tick)) {
        if (wave === 0) planned = arrivalsFor(rating, bedsOn(people));
        const arrived = runCheckIn({
          guests: people,
          needs,
          happiness,
          rating,
          day: 0,
          random: arrivals,
          room: arrivalsDueBy(planned, wave) - admitted,
        });
        admitted += arrived.length;
        for (const person of arrived) router.admit(person, router.arrivalNode);
      }
      for (const desk of desks) {
        longestLine = Math.max(longestLine, router.occupancyOf(desk.key)!.waiting);
      }
      if (tick === 21 * 60) {
        stillArriving = 0;
        for (let person = 0; person < people.count; person++) {
          if (people.present[person] === 1 && router.isArriving(person)) stillArriving++;
        }
      }
    }

    console.log(
      `${admitted} of ${planned} planned arrivals, ${stillArriving} still checking in at 21:00, ` +
        `longest line at the desk ${longestLine}`,
    );
    expect(admitted, 'a five-star opening day and nobody came').toBeGreaterThan(0);
    expect(longestLine, 'nobody ever waited at the desk').toBeGreaterThan(0);
    expect(
      (admitted - stillArriving) / admitted,
      'the desk did not see the day through',
    ).toBeGreaterThanOrEqual(0.95);
  });

  const aDayOnThePlot = () => {
    const seated = walkNetworkFor({
      paved: layout.paths,
      levelOf,
      shore: shoreFor(plan),
      tilesX: plan.tilesX,
      span,
      obstacles: layout.placements,
      seats: seatSpotsFor(layout.placements.map(seatSiteOf)),
    });
    const lodgings = lodgingsOn(layout.placements);
    const people = createGuests({
      count: 600,
      homes: lodgings.toSorted((a, b) => b.beds - a.beds || a.key.localeCompare(b.key)),
      variants: 4,
      childVariant: 3,
      seed: 12,
    });
    const needs = createNeeds(people, 13);
    const upkeep = createUpkeep(venues.length);
    let ticks = OPENS_AT;

    let crowd: Crowd | null = null;
    const router = createRouter({
      guests: people,
      needs,
      venues,
      lodgings,
      gateways: [],
      onLeave: () => {},
      network: seated,
      tickOfDay: () => ticks % TICKS_PER_DAY,
      crowd: () => crowd!,
      upkeep: () => upkeep,
      seed: 19,
    });
    crowd = createCrowd({
      network: seated,
      count: people.count,
      variants: 4,
      seed: 4,
      routeOf: (person, at) => router.step(person, at),
      roamsBeach: false,
    });

    const employed = staffPool();
    // Cleaners only: a lifeguard on post at a pool a cleaner scrubs would read as two at one venue.
    const cleaning = { venues: venues.length, bathing: 0, posts: 0, stages: 0 };
    const duty = onDuty(employed, rosterFor(cleaning));
    let workers: Crowd | null = null;
    const staffRouter = createStaffRouter({
      staff: employed,
      venues,
      network: seated,
      upkeep: () => upkeep,
      crowd: () => workers!,
      duty: () => duty,
      seed: 9,
    });
    workers = createCrowd({
      network: seated,
      count: employed.count,
      variants: 1,
      seed: 5,
      seededCount: SEEDED_STAFF,
      routeOf: (worker, at) => staffRouter.step(worker, at),
      roamsBeach: false,
    });
    for (let worker = 0; worker < employed.count; worker++) {
      if (duty[worker] === 1) continue;
      takeOffPlot(workers, worker, workers.x[worker]!, workers.y[worker]!, workers.z[worker]!);
    }

    const doubled: string[] = [];
    let dirtiestSeen = 1;
    let scrubbedBack = false;
    const wasDirty = new Set<number>();

    for (let step = 0; step < TICKS_PER_DAY; step++) {
      for (let frame = 0; frame < NORMAL_FRAMES_PER_TICK; frame++) {
        stepCrowd(crowd, MAX_STEP);
        stepCrowd(workers, MAX_STEP);
      }
      ticks++;
      decayNeeds(needs, people, 1);
      router.tick(ticks);
      staffRouter.tick(ticks);

      const held = new Map<string, number>();
      for (let worker = 0; worker < workers.count; worker++) {
        const at = staffRouter.atWork(worker);
        if (!at) continue;
        const already = held.get(at.key);
        if (already !== undefined) doubled.push(`${at.key}: ${already} and ${worker}`);
        held.set(at.key, worker);
      }
      for (let venue = 0; venue < venues.length; venue++) {
        const level = cleanliness(upkeep, venue);
        dirtiestSeen = Math.min(dirtiestSeen, level);
        if (level < NEEDS_CLEANING) wasDirty.add(venue);
        else if (wasDirty.has(venue)) scrubbedBack = true;
      }
    }

    const standing = [...venues, beachVenueFor(seated)!];
    const index = nodeIndexFor(seated);
    const reachable = (venue: Venue): boolean => {
      if (isBeach(venue)) return true;
      const doors = doorsFor(venue, index, seated);
      if (doors.nodes.length > 0) return true;
      return sandRoutesFor(seated, doors.sand, SAND_TILES).length > 0;
    };
    return {
      router,
      venues: standing,
      reachable,
      people,
      needs,
      upkeep,
      staff: { employed, router: staffRouter, doubled, dirtiestSeen, scrubbedBack },
    };
  };

  // Everything a day on the plot changes, as showcase.ts wires it, so that a twin restored from
  // a snapshot can be run beside the plot it was taken from.
  const livePlot = (
    events: EventParts = {},
    options: { readonly venues?: readonly Venue[]; readonly lifeguards?: boolean } = {},
  ) => {
    let standing = options.venues ?? venues;
    const seated = walkNetworkFor({
      paved: layout.paths,
      levelOf,
      shore: shoreFor(plan),
      tilesX: plan.tilesX,
      span,
      obstacles: layout.placements,
      seats: seatSpotsFor(layout.placements.map(seatSiteOf)),
    });
    const lodgings = lodgingsOn(layout.placements);
    const people = createGuests({
      count: 600,
      homes: lodgings.toSorted((a, b) => b.beds - a.beds || a.key.localeCompare(b.key)),
      variants: 4,
      childVariant: 3,
      seed: 12,
    });
    const needs = createNeeds(people, 13);
    let upkeep = createUpkeep(standing.length);
    const litter = createLitter(plan.tilesX, plan.tilesZ);
    const carrying = createCarrying(people.count);
    const cover = binCoverFor([], plan.tilesX, plan.tilesZ);
    let ticks = OPENS_AT;

    let crowd: Crowd | null = null;
    const router = createRouter({
      guests: people,
      needs,
      venues: standing,
      lodgings,
      gateways: [],
      onLeave: () => {},
      onVisited: (person, venue) =>
        pickUp(
          carrying,
          person,
          venue.litter ?? 0,
          (mix(person * 2_654_435_761 + ticks) % 1024) / 1024,
        ),
      network: seated,
      tickOfDay: () => ticks % TICKS_PER_DAY,
      crowd: () => crowd!,
      upkeep: () => upkeep,
      seed: 19,
      ...events,
    });
    crowd = createCrowd({
      network: seated,
      count: people.count,
      variants: 4,
      seed: 4,
      routeOf: (person, at) => {
        const node = seated.nodes[at];
        if (node) stepWith(litter, carrying, cover, person, node.tileX, node.tileZ);
        return router.step(person, at);
      },
      offTheSand: (person) => router.offTheSand(person),
      roamsBeach: false,
    });

    const employed = staffPool();
    const duty = onDuty(employed, rosterFor(workplacesOf(venues, seated.posts)));
    if (options.lifeguards === false) {
      for (let worker = 0; worker < employed.count; worker++) {
        if (employed.role[worker] === 'lifeguard') duty[worker] = 0;
      }
    }
    let workers: Crowd | null = null;
    const staffRouter = createStaffRouter({
      staff: employed,
      venues: standing,
      network: seated,
      upkeep: () => upkeep,
      crowd: () => workers!,
      duty: () => duty,
      litter: () => litter,
      occupants: (venue) => router.occupancyOf(standing[venue]!.key)?.inside ?? 0,
      seed: 9,
    });
    workers = createCrowd({
      network: seated,
      count: employed.count,
      variants: 3,
      variantOf: (worker) => employed.variant[worker] ?? 0,
      seed: 5,
      seededCount: SEEDED_STAFF,
      routeOf: (worker, at) => staffRouter.step(worker, at),
      roamsBeach: false,
    });
    for (let worker = 0; worker < employed.count; worker++) {
      if (duty[worker] === 1) continue;
      takeOffPlot(workers, worker, workers.x[worker]!, workers.y[worker]!, workers.z[worker]!);
    }

    const snapshot = () => ({
      ticks,
      guests: snapshotGuests(people),
      needs: snapshotNeeds(needs),
      upkeep: upkeep.level.slice(),
      litter: litter.level.slice(),
      carrying: carrying.nodes.slice(),
      router: router.snapshot(),
      staff: staffRouter.snapshot(),
      crowd: snapshotCrowd(crowd!),
      workers: snapshotCrowd(workers!),
    });
    return {
      employed,
      router,
      snapshot,
      get ticks() {
        return ticks;
      },
      runTo(until: number) {
        while (ticks < until) {
          for (let frame = 0; frame < NORMAL_FRAMES_PER_TICK; frame++) {
            stepCrowd(crowd!, MAX_STEP);
            stepCrowd(workers!, MAX_STEP);
          }
          ticks++;
          decayNeeds(needs, people, 1);
          router.tick(ticks);
          staffRouter.tick(ticks);
        }
      },
      // In the order showcase.ts loads a save.
      restore(saved: ReturnType<typeof snapshot>) {
        ticks = saved.ticks;
        restoreGuests(people, saved.guests);
        restoreNeeds(needs, saved.needs);
        carrying.nodes.set(saved.carrying);
        litter.level.set(saved.litter);
        upkeep.level.set(saved.upkeep);
        router.restore(saved.router);
        staffRouter.restore(saved.staff);
        crowd = restoreCrowd(crowd!, saved.crowd);
        workers = restoreCrowd(workers!, saved.workers);
      },
      // In the order showcase.ts rebuilds after an edit.
      rebuild(next: readonly Venue[]) {
        upkeep = carryUpkeep(upkeep, standing, next);
        standing = next;
        router.rebuild(next, lodgings, [], seated);
        staffRouter.rebuild(next, seated);
        crowd = reseatCrowd(crowd!, seated, (person) => router.holds(person));
        workers = reseatCrowd(workers!, seated);
      },
    };
  };

  it('carries a restored plot on exactly as the one it was saved from, by day and by night', () => {
    const live = livePlot();
    const { role } = live.employed;
    const twinFrom = (saved: ReturnType<typeof live.snapshot>) => {
      const twin = livePlot();
      twin.restore(saved);
      expect(twin.snapshot(), 'the restore itself lost something').toEqual(saved);
      live.runTo(saved.ticks + 60);
      twin.runTo(saved.ticks + 60);
      expect(twin.snapshot()).toEqual(live.snapshot());
    };

    live.runTo(15 * 60);
    const working = (wanted: string) => {
      const { working: on } = live.snapshot().staff;
      return role.some((kind, worker) => kind === wanted && on[worker] === 1);
    };
    // On to the next tick with a line somewhere, a cleaner at work and a show on, or the snapshot
    // would not prove queues, cleaning and shows survive.
    const ready = () =>
      live.router.occupancyTotals.waiting > 0 && working('cleaner') && working('animator');
    while (!ready() && live.ticks < 17 * 60) {
      live.runTo(live.ticks + 1);
    }
    const afternoon = live.snapshot();
    const guest = afternoon.router;
    const staff = afternoon.staff;
    const at = (worker: number, kind: string) =>
      role[worker] === kind && staff.working[worker] === 1;
    expect(guest.occupancy.state.includes(VISIT.waiting), 'nobody queued').toBe(true);
    expect(guest.occupancy.state.includes(VISIT.inside), 'nobody inside').toBe(true);
    expect(guest.claims.length, 'nobody claimed a pitch on the beach').toBeGreaterThan(0);
    expect(
      guest.errands.venue.some((venue) => venue >= 0),
      'nobody ran an errand',
    ).toBe(true);
    expect(
      role.some((_, worker) => at(worker, 'cleaner')),
      'nobody cleaning',
    ).toBe(true);
    expect(
      role.some((_, worker) => at(worker, 'animator')),
      'no show on',
    ).toBe(true);
    expect(
      role.some((_, worker) => at(worker, 'lifeguard') && staff.towerOf[worker]! >= 0),
      'no lifeguard up a tower',
    ).toBe(true);
    twinFrom(afternoon);

    live.runTo(23 * 60 + 30);
    const night = live.snapshot();
    expect(night.router.asleep.includes(1), 'nobody asleep').toBe(true);
    twinFrom(night);
  });

  it('saves both routers in the shape and with the values they had at 57d0685', () => {
    const live = livePlot();
    live.runTo(16 * 60);
    const a = live.snapshot();
    live.runTo(23 * 60 + 30);
    const b = live.snapshot();
    expect(shapeOf(a.router)).toMatchInlineSnapshot(`
      {
        "arriving": "Uint8Array(600)",
        "asleep": "Uint8Array(600)",
        "balkCount": "Int32Array(58)",
        "cart": "Uint8Array(600)",
        "claims": "Array(135)",
        "doorOf": "Int32Array(600)",
        "errands": {
          "back": "Uint8Array(600)",
          "leg": "Int32Array(600)",
          "route": "Array(600)",
          "venue": "Int32Array(600)",
        },
        "fetching": "Int32Array(600)",
        "fieldsBuilt": "Array(54)",
        "goals": {
          "need": "Int8Array(600)",
          "venue": "Int32Array(600)",
        },
        "homeLodging": "Int32Array(600)",
        "homeward": "Uint8Array(600)",
        "justLeft": "Int32Array(600)",
        "leaving": "Uint8Array(600)",
        "lookAgainAt": "Int32Array(600)",
        "luggage": "Uint8Array(600)",
        "now": "number",
        "occupancy": {
          "at": "Int32Array(600)",
          "queues": "Array(58)",
          "slot": "Int32Array(600)",
          "state": "Uint8Array(600)",
          "until": "Float64Array(600)",
        },
        "partyPitches": "Array(197)",
        "random": "number",
        "spotOf": "Int32Array(600)",
        "stayRoutes": "Array(600)",
        "stayUntil": "Int32Array(600)",
        "stays": "Int32Array(600)",
        "stepFreeFieldsBuilt": "Array(54)",
        "visitCount": "Int32Array(58)",
      }
    `);
    expect(shapeOf(a.staff)).toMatchInlineSnapshot(`
      {
        "assigned": "Int32Array(56)",
        "barOf": "Int32Array(56)",
        "doorOf": "Int32Array(56)",
        "goingHome": "Uint8Array(56)",
        "lastStage": "Int32Array(56)",
        "legOf": "Int32Array(56)",
        "legRoute": "Array(56)",
        "load": "Uint8Array(56)",
        "now": "number",
        "orders": "Array(0)",
        "plantingOf": "Int32Array(56)",
        "random": "number",
        "restocking": "Uint8Array(56)",
        "roomOf": "Int32Array(56)",
        "round": "Uint8Array(56)",
        "servedOf": "Int32Array(56)",
        "sheltering": "Uint8Array(56)",
        "tileOf": "Int32Array(56)",
        "towerOf": "Int32Array(56)",
        "until": "Int32Array(56)",
        "working": "Uint8Array(56)",
      }
    `);
    expect(shapeOf(b.router)).toMatchInlineSnapshot(`
      {
        "arriving": "Uint8Array(600)",
        "asleep": "Uint8Array(600)",
        "balkCount": "Int32Array(58)",
        "cart": "Uint8Array(600)",
        "claims": "Array(85)",
        "doorOf": "Int32Array(600)",
        "errands": {
          "back": "Uint8Array(600)",
          "leg": "Int32Array(600)",
          "route": "Array(600)",
          "venue": "Int32Array(600)",
        },
        "fetching": "Int32Array(600)",
        "fieldsBuilt": "Array(55)",
        "goals": {
          "need": "Int8Array(600)",
          "venue": "Int32Array(600)",
        },
        "homeLodging": "Int32Array(600)",
        "homeward": "Uint8Array(600)",
        "justLeft": "Int32Array(600)",
        "leaving": "Uint8Array(600)",
        "lookAgainAt": "Int32Array(600)",
        "luggage": "Uint8Array(600)",
        "now": "number",
        "occupancy": {
          "at": "Int32Array(600)",
          "queues": "Array(58)",
          "slot": "Int32Array(600)",
          "state": "Uint8Array(600)",
          "until": "Float64Array(600)",
        },
        "partyPitches": "Array(197)",
        "random": "number",
        "spotOf": "Int32Array(600)",
        "stayRoutes": "Array(600)",
        "stayUntil": "Int32Array(600)",
        "stays": "Int32Array(600)",
        "stepFreeFieldsBuilt": "Array(55)",
        "visitCount": "Int32Array(58)",
      }
    `);
    expect(shapeOf(b.staff)).toMatchInlineSnapshot(`
      {
        "assigned": "Int32Array(56)",
        "barOf": "Int32Array(56)",
        "doorOf": "Int32Array(56)",
        "goingHome": "Uint8Array(56)",
        "lastStage": "Int32Array(56)",
        "legOf": "Int32Array(56)",
        "legRoute": "Array(56)",
        "load": "Uint8Array(56)",
        "now": "number",
        "orders": "Array(0)",
        "plantingOf": "Int32Array(56)",
        "random": "number",
        "restocking": "Uint8Array(56)",
        "roomOf": "Int32Array(56)",
        "round": "Uint8Array(56)",
        "servedOf": "Int32Array(56)",
        "sheltering": "Uint8Array(56)",
        "tileOf": "Int32Array(56)",
        "towerOf": "Int32Array(56)",
        "until": "Int32Array(56)",
        "working": "Uint8Array(56)",
      }
    `);
    expect(digestOf(a.router)).toMatchInlineSnapshot(`"bee9a1785d03f619"`);
    expect(digestOf(a.staff)).toMatchInlineSnapshot(`"1f96f230265de41f"`);
    expect(digestOf(b.router)).toMatchInlineSnapshot(`"680748a36ea48409"`);
    expect(digestOf(b.staff)).toMatchInlineSnapshot(`"9bb761f5d81470c4"`);
  });

  it('holds nothing across a rebuild that a snapshot does not carry', () => {
    // A lifeguard's keptWater is set by a rebuild and not saved, so no twin could match it.
    const live = livePlot({}, { lifeguards: false });
    live.runTo(16 * 60);
    const fewer = venues.slice(1);
    live.rebuild(fewer);
    const rebuilt = live.snapshot().router;
    expect(routerVenuesMatch(rebuilt, fewer.length + 1)).toBe(true);
    for (const column of routerPerPerson(rebuilt)) expect(column.length).toBe(600);

    const twin = livePlot({}, { venues: fewer, lifeguards: false });
    twin.restore(live.snapshot());
    expect(twin.snapshot()).toEqual(live.snapshot());
    live.runTo(live.ticks + 60);
    twin.runTo(live.ticks);
    expect(twin.snapshot()).toEqual(live.snapshot());
  });

  it('runs a plot with no event on exactly as one with no event parts at all', () => {
    const bare = livePlot();
    const inert = livePlot({ upLate: () => false, eventStay: () => -1, onWoke: () => {} });
    bare.runTo(20 * 60 + 30);
    inert.runTo(20 * 60 + 30);
    expect(inert.snapshot()).toEqual(bare.snapshot());
  });

  // What showcase.ts wires, with no cleaners: the bins alone decide where it lands.
  it('litters the plot over a day where no bin is in reach, but not into a landfill', () => {
    const seated = walkNetworkFor({
      paved: layout.paths,
      levelOf,
      shore: shoreFor(plan),
      tilesX: plan.tilesX,
      span,
      obstacles: layout.placements,
      seats: seatSpotsFor(layout.placements.map(seatSiteOf)),
    });
    const lodgings = lodgingsOn(layout.placements);
    const people = createGuests({
      count: 600,
      homes: lodgings.toSorted((a, b) => b.beds - a.beds || a.key.localeCompare(b.key)),
      variants: 4,
      childVariant: 3,
      seed: 12,
    });
    const needs = createNeeds(people, 13);
    const upkeep = createUpkeep(venues.length);
    const bins = [...layout.placements, ...layout.props]
      .filter((placement) => binReachOf(placement.id) > 0)
      .map(({ tileX, tileZ, tilesX, tilesZ, id }) => ({
        tileX,
        tileZ,
        tilesX,
        tilesZ,
        reach: binReachOf(id),
      }));
    const litter = createLitter(plan.tilesX, plan.tilesZ);
    const carrying = createCarrying(people.count);
    const cover = binCoverFor(bins, plan.tilesX, plan.tilesZ);
    let ticks = OPENS_AT;
    let dropped = 0;
    let binned = 0;

    let crowd: Crowd | null = null;
    const router = createRouter({
      guests: people,
      needs,
      venues,
      lodgings,
      gateways: [],
      onLeave: () => {},
      onVisited: (person, venue) =>
        pickUp(
          carrying,
          person,
          venue.litter ?? 0,
          (mix(person * 2_654_435_761 + ticks) % 1024) / 1024,
        ),
      network: seated,
      tickOfDay: () => ticks % TICKS_PER_DAY,
      crowd: () => crowd!,
      upkeep: () => upkeep,
      seed: 19,
    });
    crowd = createCrowd({
      network: seated,
      count: people.count,
      variants: 4,
      seed: 4,
      routeOf: (person, at) => {
        const node = seated.nodes[at];
        if (node) {
          const held = carrying.nodes[person]!;
          const version = litter.version;
          stepWith(litter, carrying, cover, person, node.tileX, node.tileZ);
          if (litter.version !== version) dropped++;
          else if (held > 0 && carrying.nodes[person] === 0) binned++;
        }
        return router.step(person, at);
      },
      roamsBeach: false,
    });

    for (let step = 0; step < TICKS_PER_DAY; step++) {
      for (let frame = 0; frame < NORMAL_FRAMES_PER_TICK; frame++) stepCrowd(crowd, MAX_STEP);
      ticks++;
      decayNeeds(needs, people, 1);
      router.tick(ticks);
    }

    const { fouled } = litterSummary(litter);
    const report = `${bins.length} bins; ${dropped} pieces dropped, ${binned} binned, ${fouled} tiles fouled`;
    console.log(report);
    expect(bins.length, 'the plot has no litter bin').toBeGreaterThan(0);
    expect(dropped, report).toBeGreaterThan(0);
    expect(binned, report).toBeGreaterThan(0);
    expect(fouled, report).toBeGreaterThanOrEqual(5);
    expect(fouled, report).toBeLessThanOrEqual(40);
  });

  it('wears the plot out over a day, and has the cleaners keep up with it', () => {
    const run = aDayOnThePlot();
    const { employed, doubled, dirtiestSeen, scrubbedBack } = run.staff;
    console.log(
      `${employed.count} cleaners over a day: dirtiest venue ${dirtiestSeen.toFixed(2)}, ` +
        `mean ${meanCleanliness(run.upkeep, run.upkeep.venues).toFixed(2)}`,
    );

    expect(employed.count, 'a plot full of venues and nobody to clean them').toBeGreaterThan(0);
    expect(dirtiestSeen, 'a whole day and nothing on the plot got dirty').toBeLessThan(
      NEEDS_CLEANING,
    );
    expect(scrubbedBack, 'nothing that got dirty was ever cleaned again').toBe(true);
    expect(doubled, `two cleaners took the same venue: ${doubled[0]}`).toEqual([]);
  });

  it("records how the day's visits were shared out, and shares them out", () => {
    const run = aDayOnThePlot();
    const visits = run.router.dayVisits();
    const share = shareOutOf(run.venues, visits, run.reachable);
    const total = [...visits.values()].reduce((sum, each) => sum + each, 0);

    console.log(`visits, most first (${total} in the day):`);
    for (const [key, went] of share.ranked) console.log(`  ${key}: ${went}`);
    console.log("the busiest venue's share of the visits to each need:");
    for (const [need, most] of share.busiest) {
      console.log(`  ${need}: ${most.key} took ${most.share.toFixed(2)} of ${most.of}`);
    }
    console.log(`reachable venues nobody visited (${share.ignored.length}):`);
    for (const key of share.ignored) console.log(`  ${key}`);

    expect(total, 'a whole day and nobody went anywhere').toBeGreaterThan(0);

    // The gym drains energy, so it is the venue at the edge: one of the two may go unvisited on
    // the reference resort. A saved key is `id@x,z`, a generated one `id#n`.
    const quiet = [...new Set(share.ignored.map((key) => key.split(/[#@]/)[0]!))];
    expect(
      quiet.every((id) => id.startsWith('gym-pavilion')),
      quiet.join(', '),
    ).toBe(true);

    // The beach takes 0.65 of the visits for energy on the reference resort; the bound guards
    // against one venue taking a need over.
    const BUSIEST_SHARE = 0.68;
    for (const [need, most] of share.busiest) {
      expect(
        most.share,
        `${need}: ${most.key} took ${most.share.toFixed(2)} of ${most.of}`,
      ).toBeLessThanOrEqual(BUSIEST_SHARE);
    }
  });

  // What showcase.ts wires for breakdowns and incidents, with the plot's own roster, first-aid
  // posts and towers. Bins and litter are left out: they are not what is measured.
  it('breaks things and hurts people over three days, and the staff keep up', () => {
    const seated = walkNetworkFor({
      paved: layout.paths,
      levelOf,
      shore: shoreFor(plan),
      tilesX: plan.tilesX,
      span,
      obstacles: layout.placements,
      seats: seatSpotsFor(layout.placements.map(seatSiteOf)),
    });
    const lodgings = lodgingsOn(layout.placements);
    const people = createGuests({
      count: 600,
      homes: lodgings.toSorted((a, b) => b.beds - a.beds || a.key.localeCompare(b.key)),
      variants: 4,
      childVariant: 3,
      seed: 12,
    });
    const needs = createNeeds(people, 13);
    const upkeep = createUpkeep(venues.length);
    const breakdowns = createBreakdowns(venues.length);
    const HEATWAVE_DAY = 1;
    let ticks = OPENS_AT;
    const dayOf = (): number => Math.floor((ticks - OPENS_AT) / TICKS_PER_DAY);
    const weather = (): Weather => (dayOf() === HEATWAVE_DAY ? 'heatwave' : 'clear');

    const hurtOn = [new Set<number>(), new Set<number>(), new Set<number>()];
    const bySun = new Set<number>();
    const sunbathers = new Set<number>();
    const employed = staffPool();
    const roster = rosterFor(workplacesOf(venues, seated.posts));
    const duty = onDuty(employed, roster);
    let crowd: Crowd | null = null;
    let workers: Crowd | null = null;
    let staffRouter: ReturnType<typeof createStaffRouter> | null = null;
    const router = createRouter({
      guests: people,
      needs,
      venues,
      lodgings,
      gateways: [],
      onLeave: () => {},
      onVisited: (person, venue) => {
        if (venue.bathing !== true) return;
        const index = venues.findIndex((each) => each.key === venue.key);
        const watched = index >= 0 ? staffRouter!.watching(index) : staffRouter!.watchingBeach;
        if (!mishap(person, ticks, watched)) return;
        hurt(needs, person);
        hurtOn[dayOf()]!.add(person);
      },
      network: seated,
      tickOfDay: () => ticks % TICKS_PER_DAY,
      crowd: () => crowd!,
      upkeep: () => upkeep,
      breakdowns: () => breakdowns,
      weather,
      seed: 19,
    });
    crowd = createCrowd({
      network: seated,
      count: people.count,
      variants: 4,
      seed: 6,
      routeOf: (person, at) => router.step(person, at),
      roamsBeach: false,
    });
    staffRouter = createStaffRouter({
      staff: employed,
      venues,
      network: seated,
      upkeep: () => upkeep,
      breakdowns: () => breakdowns,
      crowd: () => workers!,
      weather,
      duty: () => duty,
      occupants: (venue) => router.occupancyOf(venues[venue]!.key)?.inside ?? 0,
      seed: 9,
    });
    workers = createCrowd({
      network: seated,
      count: employed.count,
      variants: STAFF_ROLES.length,
      variantOf: (worker) => employed.variant[worker] ?? 0,
      seed: 5,
      routeOf: (worker, at) => staffRouter!.step(worker, at),
      roamsBeach: false,
    });
    for (let worker = 0; worker < employed.count; worker++) {
      if (duty[worker] === 1) continue;
      takeOffPlot(workers, worker, workers.x[worker]!, workers.y[worker]!, workers.z[worker]!);
    }

    const brokeOn = [0, 0, 0];
    const outages: { key: string; from: number; to: number | null }[] = [];
    const open = new Map<number, number>();
    const treatedBy = new Map<number, number>();
    for (let step = 0; step < 3 * TICKS_PER_DAY; step++) {
      for (let frame = 0; frame < NORMAL_FRAMES_PER_TICK; frame++) {
        stepCrowd(crowd, MAX_STEP);
        stepCrowd(workers, MAX_STEP);
      }
      ticks++;
      decayNeeds(needs, people, 1, weatherEffect(weather()));
      router.tick(ticks);
      staffRouter.tick(ticks);
      if (ticks % 60 === 0 && weather() === 'heatwave') {
        burnTheSunbathers(
          needs,
          people.present,
          (person) => {
            const onTheSand = router.isSunbathing(person);
            if (onTheSand) sunbathers.add(person);
            return onTheSand;
          },
          ticks / 60,
          (person) => {
            bySun.add(person);
            hurtOn[dayOf()]!.add(person);
          },
        );
      }
      for (let venue = 0; venue < venues.length; venue++) {
        const down = isBroken(breakdowns, venue);
        if (down && !open.has(venue)) {
          open.set(venue, outages.length);
          outages.push({ key: venues[venue]!.key, from: ticks, to: null });
          brokeOn[dayOf()]!++;
        } else if (!down && open.has(venue)) {
          outages[open.get(venue)!]!.to = ticks;
          open.delete(venue);
        }
      }
      for (const person of hurtOn[HEATWAVE_DAY]!) {
        if (needs.level.health[person] === 1 && !treatedBy.has(person))
          treatedBy.set(person, ticks);
      }
    }

    const endOfHeatwave = OPENS_AT + (HEATWAVE_DAY + 1) * TICKS_PER_DAY;
    const hurtInHeat = hurtOn[HEATWAVE_DAY]!;
    const treated = [...hurtInHeat].filter(
      (person) => (treatedBy.get(person) ?? Infinity) <= endOfHeatwave,
    );
    const present = people.present.reduce((sum, each) => sum + each, 0);
    const lasted = outages.map((each) => (each.to ?? ticks) - each.from);
    // Stuck only past the longest repair the run saw: one broken late on the last evening is
    // still waiting for the mechanic's shift when the run ends.
    const longestRepair = Math.max(180, ...lasted.filter((_, at) => outages[at]!.to !== null));
    const stillDown = outages.filter(
      (each) => each.to === null && ticks - each.from > longestRepair,
    );
    const reliable = venues.filter((venue) => venue.reliability !== undefined).length;
    const report = [
      `${reliable} unreliable venues, ${roster.mechanic} mechanics, ${roster.lifeguard} lifeguards`,
      `breakdowns per day: ${brokeOn.join(', ')}`,
      `outages: ${outages.map((each, at) => `${each.key} ${lasted[at]} min${each.to === null ? ' (open)' : ''}`).join('; ')}`,
      `hurt per day: ${hurtOn.map((each) => each.size).join(', ')} of ${present}`,
      `sunburnt: ${bySun.size} of ${sunbathers.size} on the sand in the heatwave`,
      `hurt in the heatwave and treated that day: ${treated.length} of ${hurtInHeat.size}`,
    ].join('\n');
    console.log(report);

    // One day may pass quietly: wear builds with visits, and which day that is moves with the plot.
    // Up to seven: the reference resort's worst day breaks five, and its one mechanic clears it.
    for (const count of brokeOn) expect(count, report).toBeLessThanOrEqual(7);
    expect(brokeOn.filter((count) => count > 0).length, report).toBeGreaterThanOrEqual(
      brokeOn.length - 1,
    );
    expect(
      brokeOn.reduce((sum, count) => sum + count, 0),
      report,
    ).toBeGreaterThanOrEqual(3);
    expect(stillDown, report).toEqual([]);
    expect(hurtInHeat.size, report).toBeGreaterThanOrEqual(1);
    expect(hurtInHeat.size, report).toBeLessThanOrEqual(present * 0.1);
    // Not half: a beach the cleaners keep tidy draws more sunbathers, and more burns than first aid
    // sees to the same day. A quarter, as a third tipped when a new beach venue reshuffled the plot.
    expect(treated.length * 4, report).toBeGreaterThanOrEqual(hurtInHeat.size);
  });

  it('empties what has no roof in a storm, and fills what has one', () => {
    const lodgings = lodgingsOn(layout.placements);
    const visitsUnder = (weather: Weather): ReadonlyMap<string, number> => {
      const people = createGuests({
        count: 300,
        homes: lodgings.toSorted((a, b) => b.beds - a.beds || a.key.localeCompare(b.key)),
        variants: 4,
        childVariant: 3,
        seed: 12,
      });
      const needs = createNeeds(people, 13);
      const upkeep = createUpkeep(venues.length);
      let ticks = OPENS_AT;
      let crowd: Crowd | null = null;
      const router = createRouter({
        guests: people,
        needs,
        venues,
        lodgings,
        gateways: [],
        onLeave: () => {},
        network,
        tickOfDay: () => ticks % TICKS_PER_DAY,
        crowd: () => crowd!,
        upkeep: () => upkeep,
        weather: () => weather,
        seed: 19,
      });
      crowd = createCrowd({
        network,
        count: people.count,
        variants: 4,
        seed: 4,
        routeOf: (person, at) => router.step(person, at),
        roamsBeach: false,
      });
      for (let tick = 0; tick < TICKS_PER_DAY / 8; tick++) {
        for (let frame = 0; frame < NORMAL_FRAMES_PER_TICK; frame++) stepCrowd(crowd, MAX_STEP);
        ticks++;
        decayNeeds(needs, people, 1, weatherEffect(weather));
        router.tick(ticks);
      }
      return router.dayVisits();
    };

    const clear = visitsUnder('clear');
    const storm = visitsUnder('storm');
    const standing = [...venues, beachVenueFor(network)!];
    const tally = (visits: ReadonlyMap<string, number>, shelter: Shelter): number =>
      standing
        .filter((venue) => shelterOf(venue) === shelter)
        .reduce((sum, venue) => sum + (visits.get(venue.key) ?? 0), 0);

    expect(tally(clear, 'open'), 'nothing open was visited on a clear day').toBeGreaterThan(0);
    expect(tally(storm, 'open')).toBe(0);
    expect(tally(storm, 'covered')).toBeGreaterThanOrEqual(tally(clear, 'covered'));
    expect(tally(storm, 'covered')).toBeGreaterThan(0);
  });

  it('leaves something open for every need a storm could make somebody want', () => {
    const closed = weatherEffect('storm');
    const open = [...venues, beachVenueFor(network)!].filter((venue) =>
      isOpenIn(shelterOf(venue), closed),
    );
    const unserved = GUEST_NEEDS.filter((need) => !open.some((venue) => reliefAt(venue, need) > 0));
    const clearUnserved = GUEST_NEEDS.filter(
      (need) => ![...venues].some((venue) => reliefAt(venue, need) > 0),
    );
    expect(unserved, `a storm leaves ${unserved.join(', ')} unserved`).toEqual(clearUnserved);
  });
});

describe('a venue the weather has shut', () => {
  const pool = (tileX: number): Venue => ({
    ...bakery(tileX),
    key: 'swimming-pool#0',
    id: 'swimming-pool',
    label: 'Pool',
    role: 'activity',
    satisfies: [{ need: 'fun', amount: 0.8 }],
    dwellSeconds: { min: 30 * 60, max: 60 * 60 },
    shelter: 'open',
  });

  const hall = (tileX: number): Venue => ({
    ...pool(tileX),
    key: 'game-hall#0',
    id: 'game-hall',
    label: 'Games Hall',
    shelter: 'covered',
  });

  it('turns a guest away at the door, and lets them decide again on the spot', () => {
    const network = networkOf(street(8));
    const needs = wanting(0, 'fun');
    let weather: Weather = 'clear';
    let crowd: Crowd | null = null;
    const upkeep = createUpkeep(1);
    const venues = [pool(7)];
    const router = createRouter({
      guests,
      needs,
      venues,
      lodgings: [],
      gateways: [],
      onLeave: () => {},
      network,
      tickOfDay: () => NOON,
      crowd: () => crowd!,
      upkeep: () => upkeep,
      weather: () => weather,
      seed: 13,
    });
    crowd = createCrowd({
      network,
      count: guests.count,
      variants: 4,
      seed: 3,
      routeOf: (person, at) => router.step(person, at),
    });
    router.step(0, nodeAt(network, 0));
    expect(router.goalOf(0)?.key).toBe('swimming-pool#0');

    weather = 'storm';
    const door = nodeAt(network, 7);
    expect(router.step(0, door)).toBe(-1);
    expect(router.visitOf(0)).toBeNull();
    expect(router.goalOf(0), 'sent straight back to the pool that just shut').toBeNull();
    expect(needs.level.fun[0], 'relieved by a pool that was closed').toBe(0);
  });

  it('hears a guest who reaches a door the weather shut on the way say so', () => {
    const network = networkOf(street(8));
    const needs = wanting(0, 'fun');
    const { heard, onThought } = hearing();
    let weather: Weather = 'clear';
    let crowd: Crowd | null = null;
    const upkeep = createUpkeep(1);
    const router = createRouter({
      guests,
      needs,
      venues: [pool(7)],
      lodgings: [],
      gateways: [],
      onLeave: () => {},
      onThought,
      network,
      tickOfDay: () => NOON,
      crowd: () => crowd!,
      upkeep: () => upkeep,
      weather: () => weather,
      seed: 13,
    });
    crowd = createCrowd({
      network,
      count: guests.count,
      variants: 4,
      seed: 3,
      routeOf: (person, at) => router.step(person, at),
    });
    router.step(0, nodeAt(network, 0));
    expect(heard).toEqual([]);

    weather = 'rain';
    router.step(0, nodeAt(network, 7));
    expect(heard[0]).toEqual([0, 'closed', 'Pool']);
  });

  it('sends them to the covered one instead, where the plot has one', () => {
    const network = networkOf(street(8));
    const venues = [pool(7), hall(6)];
    expect(routerOn(network, venues, wanting(0, 'fun')).router.step(0, nodeAt(network, 0)));
    const clear = routerOn(network, venues, wanting(0, 'fun'));
    clear.router.step(0, nodeAt(network, 0));
    expect(clear.router.goalOf(0)?.key, 'the pool is the better visit in the dry').toBe(
      'swimming-pool#0',
    );
    const storm = routerOn(network, venues, wanting(0, 'fun'), undefined, true, 'storm');
    storm.router.step(0, nodeAt(network, 0));
    expect(storm.router.goalOf(0)?.key).toBe('game-hall#0');
  });

  it('leaves a guest to wander when the storm shut the only thing serving them', () => {
    const network = networkOf(street(8));
    const { router } = routerOn(network, [pool(7)], wanting(0, 'fun'), undefined, true, 'storm');
    expect(router.step(0, nodeAt(network, 0))).toBe(-1);
    expect(router.goalOf(0)).toBeNull();
  });

  it('does not throw out somebody who is already inside when the sky turns', () => {
    const network = networkOf(street(8));
    const needs = wanting(0, 'fun');
    let weather: Weather = 'clear';
    let crowd: Crowd | null = null;
    const upkeep = createUpkeep(1);
    const venues = [pool(7)];
    const router = createRouter({
      guests,
      needs,
      venues,
      lodgings: [],
      gateways: [],
      onLeave: () => {},
      network,
      tickOfDay: () => NOON,
      crowd: () => crowd!,
      upkeep: () => upkeep,
      weather: () => weather,
      seed: 13,
    });
    crowd = createCrowd({
      network,
      count: guests.count,
      variants: 4,
      seed: 3,
      routeOf: (person, at) => router.step(person, at),
    });
    router.step(0, nodeAt(network, 0));
    router.step(0, nodeAt(network, 7));
    expect(router.visitOf(0)?.waiting).toBe(false);
    expect(router.occupancyOf('swimming-pool#0')).toEqual({ inside: 1, waiting: 0 });

    weather = 'storm';
    let inside = 0;
    for (let tick = 1; tick <= 90; tick++) {
      if (router.visitOf(0) !== null) inside = tick;
      router.tick(tick);
    }
    const dry = routerOn(network, venues, wanting(0, 'fun'));
    dry.router.step(0, nodeAt(network, 0));
    dry.router.step(0, nodeAt(network, 7));
    let dryInside = 0;
    for (let tick = 1; tick <= 90; tick++) {
      if (dry.router.visitOf(0) !== null) dryInside = tick;
      dry.router.tick(tick);
    }
    expect(inside, 'put out of the pool the moment it rained').toBe(dryInside);
    expect(inside, 'a pool visit that took no time at all').toBeGreaterThan(29);
    expect(router.visitOf(0), 'never let out again').toBeNull();
    expect(needs.level.fun[0], 'the visit they were having was not paid out').toBeGreaterThan(0);
  });

  it('sends a heatwave guest to the bar a clear day sent them to the court', () => {
    const network = networkOf(street(12));
    const court: Venue = {
      ...bakery(11),
      key: 'tennis-court#0',
      id: 'tennis-court',
      label: 'Court',
      role: 'activity',
      satisfies: [{ need: 'fun', amount: 0.8 }],
      shelter: 'open',
    };
    const bar: Venue = {
      ...bakery(11),
      key: 'resort-bar#0',
      id: 'resort-bar',
      label: 'Bar',
      role: 'drink',
      satisfies: [{ need: 'thirst', amount: 1 }],
      shelter: 'covered',
    };
    const person = 0;
    const needs = wanting(person, null);
    needs.level.fun[person] = 0.3;
    needs.level.thirst[person] = 0.3;

    const clear = routerOn(network, [court, bar], needs, undefined, true, 'clear');
    clear.router.step(person, nodeAt(network, 0));
    const chosenClear = clear.router.goalOf(person)?.key;

    const hot = routerOn(network, [court, bar], needs, undefined, true, 'heatwave');
    hot.router.step(person, nodeAt(network, 0));
    expect(hot.router.goalOf(person)?.key, `clear chose ${chosenClear}`).toBe('resort-bar#0');
    expect(chosenClear).toBe('tennis-court#0');
  });
});

describe('a venue that has broken down', () => {
  const slide = (tileX: number, reliability?: number): Venue => ({
    ...bakery(tileX),
    key: 'waterpark#0',
    id: 'waterpark',
    label: 'Waterpark',
    role: 'activity',
    satisfies: [{ need: 'fun', amount: 1 }],
    dwellSeconds: { min: 60, max: 120 },
    ...(reliability === undefined ? {} : { reliability }),
  });

  const brokenRouter = (venues: readonly Venue[], needs: Needs, breakdowns: Breakdowns) => {
    const network = networkOf(street(8));
    const { heard, onThought } = hearing();
    let crowd: Crowd | null = null;
    const router = createRouter({
      guests,
      needs,
      venues,
      lodgings: [],
      gateways: [],
      onLeave: () => {},
      onThought,
      network,
      tickOfDay: () => NOON,
      crowd: () => crowd!,
      upkeep: spotless(venues.length),
      breakdowns: () => breakdowns,
      seed: 13,
    });
    crowd = createCrowd({
      network,
      count: guests.count,
      variants: 4,
      seed: 3,
      routeOf: (person, at) => router.step(person, at),
    });
    return { network, router, heard };
  };

  it('is passed over for the sound one, as a venue the rain shut is', () => {
    const venues = [slide(7), { ...slide(3), key: 'waterpark#1' }];
    const breakdowns = createBreakdowns(venues.length);
    const sound = brokenRouter(venues, wanting(0, 'fun'), breakdowns);
    sound.router.step(0, nodeAt(sound.network, 6));
    expect(sound.router.goalOf(0)?.key).toBe('waterpark#0');

    breakdowns.broken[0] = 1;
    const { network, router } = brokenRouter(venues, wanting(0, 'fun'), breakdowns);
    router.step(0, nodeAt(network, 6));
    expect(router.goalOf(0)?.key).toBe('waterpark#1');
  });

  it('turns away at the door a guest who set off before it broke, and says why', () => {
    const breakdowns = createBreakdowns(1);
    const needs = wanting(0, 'fun');
    const { network, router, heard } = brokenRouter([slide(7)], needs, breakdowns);
    router.step(0, nodeAt(network, 0));
    expect(router.goalOf(0)?.key).toBe('waterpark#0');

    breakdowns.broken[0] = 1;
    expect(router.step(0, nodeAt(network, 7))).toBe(-1);
    expect(router.visitOf(0)).toBeNull();
    expect(router.goalOf(0)).toBeNull();
    expect(needs.level.fun[0], 'relieved by a slide that was broken').toBe(0);
    expect(heard[0]).toEqual([0, 'broken', 'Waterpark']);
  });

  it('wears the venue with every visit, and breaks one the art calls unreliable', () => {
    const breakdowns = createBreakdowns(1);
    const needs = wanting(0, 'fun');
    const { network, router } = brokenRouter([slide(7, 1)], needs, breakdowns);
    router.step(0, nodeAt(network, 0));
    router.step(0, nodeAt(network, 7));
    expect(router.visitOf(0)?.venue.key).toBe('waterpark#0');
    for (let tick = 1; tick <= 5; tick++) router.tick(tick);
    expect(router.visitOf(0)).toBeNull();
    expect(breakdowns.worn[0]).toBe(1);
    expect(isBroken(breakdowns, 0), 'one chance in one, and it held').toBe(true);
    expect(breakdowns.since[0]).toBeGreaterThan(0);
  });
});

describe('checking in at reception', () => {
  const reception = (tileX: number, key = 'reception#0'): Venue => ({
    ...bakery(tileX),
    key,
    id: 'reception',
    label: 'Reception',
    role: 'service',
    satisfies: [],
    capacity: 12,
    dwellSeconds: { min: 120, max: 480 },
    receives: true,
  });

  const arrivingOn = (venues: readonly Venue[], length = 8) => {
    const network = networkOf(street(length));
    const needs = wanting(0, 'hunger');
    const { router, crowd } = routerOn(network, venues, needs, {
      lodgings: [],
      tickOfDay: () => NOON,
      gateways: [gateway(0)],
    });
    return { network, needs, router, crowd };
  };

  it('sends an arriving guest to the desk before anything they want', () => {
    const { network, router } = arrivingOn([bakery(7), reception(2)]);
    router.admit(0, nodeAt(network, 0));
    expect(router.isArriving(0)).toBe(true);
    expect(router.step(0, nodeAt(network, 0))).toBe(nodeAt(network, 1));
    expect(router.goalOf(0)?.key).toBe('reception#0');
    expect(router.receptionReachable).toBe(true);
  });

  it('lets them choose for themselves once they have checked in', () => {
    const { network, router, crowd } = arrivingOn([bakery(7), reception(2)]);
    router.admit(0, nodeAt(network, 0));
    router.step(0, nodeAt(network, 0));
    expect(router.step(0, nodeAt(network, 2))).toBe(-1);
    expect(isWaiting(crowd, 0), 'walked straight past the desk').toBe(true);
    expect(router.occupancyOf('reception#0')).toEqual({ inside: 1, waiting: 0 });

    for (let tick = 1; tick <= 10; tick++) router.tick(tick);
    expect(router.isArriving(0)).toBe(false);
    expect(router.step(0, nodeAt(network, 3))).toBe(nodeAt(network, 4));
    expect(router.goalOf(0)?.key).toBe('bakery#0');
  });

  it('sends them to the nearest of two desks', () => {
    const { network, router } = arrivingOn(
      [reception(1, 'reception#0'), bakery(3), reception(8, 'reception#1')],
      12,
    );
    router.admit(0, nodeAt(network, 11));
    expect(router.step(0, nodeAt(network, 11))).toBe(nodeAt(network, 10));
    expect(router.goalOf(0)?.key).toBe('reception#1');
  });

  it('checks straight in when they are let in at the door of the desk', () => {
    const { network, router, crowd } = arrivingOn([bakery(7), reception(0)]);
    router.admit(0, nodeAt(network, 0));
    expect(router.step(0, nodeAt(network, 0))).toBe(-1);
    expect(isWaiting(crowd, 0)).toBe(true);
    expect(router.occupancyOf('reception#0')).toEqual({ inside: 1, waiting: 0 });
  });

  it('does not hold up a guest who has no desk to reach', () => {
    const { network, router } = arrivingOn([bakery(7)]);
    expect(router.receptionReachable).toBe(false);
    router.admit(0, nodeAt(network, 0));
    expect(router.step(0, nodeAt(network, 0))).toBe(nodeAt(network, 1));
    expect(router.isArriving(0)).toBe(false);
    expect(router.goalOf(0)?.key).toBe('bakery#0');
  });

  it('sends them past a desk under renovation to the next one', () => {
    const network = networkOf(street(12));
    const venues = [reception(1, 'reception#0'), bakery(3), reception(8, 'reception#1')];
    const night = { lodgings: [], tickOfDay: () => NOON, shut: (venue: number) => venue === 2 };
    const { router } = routerOn(network, venues, wanting(0, 'hunger'), night);
    router.admit(0, nodeAt(network, 11));
    expect(router.step(0, nodeAt(network, 11))).toBe(nodeAt(network, 10));
    expect(router.goalOf(0)?.key).toBe('reception#0');
  });

  it('still has them on their way to check in after the graph is rebuilt', () => {
    const { network, router } = arrivingOn([bakery(7), reception(2)]);
    router.admit(0, nodeAt(network, 0));
    const rebuilt = networkOf(street(10));
    router.rebuild([bakery(9), reception(4)], [], [gateway(0)], rebuilt);
    expect(router.isArriving(0)).toBe(true);
    expect(router.step(0, nodeAt(rebuilt, 1))).toBe(nodeAt(rebuilt, 2));
    expect(router.goalOf(0)?.key).toBe('reception#0');
  });
});

// The terrace is one level up north of z = 1, with a street along each level. A flight climbs
// it at x = 0 and, when asked, a ramp at x = 4; the bakery stands on top.
const terrace = (ramp: boolean): WalkNetwork => {
  const paved: PavedTile[] = [];
  for (let tileX = 0; tileX <= 4; tileX++) {
    paved.push({ tileX, tileZ: 0, y: 8 }, { tileX, tileZ: 3, y: 0 });
  }
  paved.push(
    { tileX: 0, tileZ: 2, y: 0, id: 'path', rotation: 0 },
    { tileX: 0, tileZ: 1, y: 0, id: 'stairs', rotation: 0 },
  );
  if (ramp) {
    paved.push(
      { tileX: 4, tileZ: 2, y: 0, id: 'ramp-foot', rotation: 0 },
      { tileX: 4, tileZ: 1, y: 0, id: 'ramp-head', rotation: 0 },
    );
  }
  return walkNetworkFor({
    paved,
    levelOf: (_x, tileZ) => (tileZ < 1 ? 1 : 0),
    shore: null,
    tilesX: 8,
  });
};

const below = (network: WalkNetwork, tileX: number): number =>
  network.nodes.findIndex((node) => node.tileX === tileX && node.tileZ === 3);

const walk = (router: Router, network: WalkNetwork, person: number, from: number) => {
  const tiles: string[] = [];
  let at = from;
  for (let hop = 0; hop < 40; hop++) {
    const next = router.step(person, at);
    if (next < 0) break;
    at = next;
    tiles.push(`${network.nodes[at]!.tileX},${network.nodes[at]!.tileZ}`);
  }
  return { tiles, arrived: router.visitOf(person) !== null };
};

describe('a party with a wheelchair', () => {
  const seated = guests.party[0]!;
  const walker = guests.parties.find((_, index) => index !== seated)!.members[0]!;

  const inChair: Guests = {
    ...guests,
    parties: guests.parties.map((party, index) =>
      Object.assign({}, party, { wheelchair: index === seated ? 0 : -1 }),
    ),
  };

  const routerFor = (
    people: Guests,
    network: WalkNetwork,
    venues: readonly Venue[],
    need: GuestNeed,
  ) => {
    const needs = createNeeds(people, 7);
    for (let other = 0; other < people.count; other++) {
      for (const each of GUEST_NEEDS) needs.level[each][other] = 1;
    }
    needs.level[need][0] = 0;
    needs.level[need][walker] = 0;
    let crowd: Crowd | null = null;
    const heard = hearing();
    const router = createRouter({
      guests: people,
      needs,
      venues,
      lodgings: [],
      gateways: [],
      onLeave: () => {},
      onThought: heard.onThought,
      network,
      tickOfDay: () => NOON,
      crowd: () => crowd!,
      upkeep: spotless(venues.length),
      seed: 13,
    });
    crowd = createCrowd({
      network,
      count: people.count,
      variants: 4,
      seed: 3,
      routeOf: (person, at) => router.step(person, at),
      roamsBeach: false,
    });
    return { router, crowd, heard: heard.heard };
  };

  it('crosses a terrace by the ramp, never by the stairs', () => {
    const network = terrace(true);
    const { router } = routerFor(inChair, network, [bakery(2)], 'hunger');
    const route = walk(router, network, 0, below(network, 0));
    expect(route.arrived).toBe(true);
    expect(route.tiles).toContain('4,1');
    expect(route.tiles).not.toContain('0,1');
  });

  it('takes the stairs as ever when nobody in the party uses a wheelchair', () => {
    const network = terrace(true);
    const { router } = routerFor(inChair, network, [bakery(2)], 'hunger');
    const route = walk(router, network, walker, below(network, 0));
    expect(route.arrived).toBe(true);
    expect(route.tiles).toContain('0,1');
  });

  it('never reaches a venue up a flight with no ramp, and says why', () => {
    const network = terrace(false);
    const { router, heard } = routerFor(inChair, network, [bakery(2)], 'hunger');
    expect(walk(router, network, 0, below(network, 0)).arrived).toBe(false);
    expect(heard).toContainEqual([0, 'no-step-free', 'Bakery']);
    expect(walk(router, network, walker, below(network, 0)).arrived).toBe(true);
  });

  it('never goes onto the sand, where the beach is the only fun there is', () => {
    const shore = shoreFor({
      tilesX: 20,
      tilesZ: 20,
      shore: { inset: 1, beach: 6, wave: 0, seed: 1 },
    });
    const paved: PavedTile[] = Array.from({ length: 8 }, (_, index) => ({
      tileX: 10,
      tileZ: 10 + index,
      y: 0,
    }));
    const network = walkNetworkFor({ paved, levelOf: FLAT, shore, tilesX: 20 });
    const { router, crowd, heard } = routerFor(inChair, network, [], 'fun');
    router.step(0, nodeAt(network, 10, 10));
    router.step(walker, nodeAt(network, 10, 10));
    expect(router.goalOf(0)).toBeNull();
    expect(router.goalOf(walker)?.label).toBe('Beach');
    for (let step = 0; step < 1500; step++) {
      stepCrowd(crowd, MAX_STEP);
      if (step % 10 === 0) router.tick(step / 10);
      expect(isRoaming(crowd, 0) || router.stayOf(0) !== null).toBe(false);
    }
    expect(heard.some(([person, kind]) => person === 0 && kind === 'no-step-free')).toBe(false);
  });

  it('keeps who uses the wheelchair, and the fields they walk, through a save and a load', () => {
    const network = terrace(true);
    const { router } = routerFor(inChair, network, [bakery(2)], 'hunger');
    walk(router, network, 0, below(network, 0));
    const saved = router.snapshot();
    expect(saved.stepFreeFieldsBuilt).toEqual([0]);
    const fresh = routerFor(inChair, network, [bakery(2)], 'hunger').router;
    fresh.restore(saved);
    expect(fresh.snapshot().stepFreeFieldsBuilt).toEqual([0]);

    const loaded = createGuests({ count: 60, homes: HOMES, variants: 4, childVariant: 3, seed: 9 });
    restoreGuests(loaded, guestsSnapshotSchema.parse(snapshotGuests(inChair)));
    expect(loaded.parties[seated]!.wheelchair).toBe(0);
  });
});
