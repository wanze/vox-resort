import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import {
  holdAt,
  holdOnSeat,
  isWaiting,
  ON_SAND,
  putOnPlot,
  releaseTo,
  RESTING,
  seatIsFree,
  walkSandTo,
  type Crowd,
  type Pause,
} from '../../crowd/domain/crowd';
import { BEACH_SURFACE, type WalkNetwork } from '../../crowd/domain/walkNetwork';
import { createCartPool, type CartStand, type ParkedCart } from './cartStands';
import { homeOf, partyOf, usesWheelchair, type Guests } from '../../guests/domain/guests';
import { createRandom, resumeRandom } from '../../layout/domain/random';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import { saltFor, tasteFor } from './appeal';
import { isBroken, wear, type Breakdowns } from './breakdowns';
import { appealFactor, reliabilityFactor } from './condition';
import { chooseVenue, TASTE_SPREAD } from './chooseVenue';
import { walkingTicks } from './crowdRate';
import { doorsFor } from './doors';
import { type FlowField, type FlowOptions } from './flowField';
import {
  clearAllGoals,
  clearGoal,
  clearPartyGoal,
  createGoals,
  NO_GOAL,
  restoreGoals,
  setPartyGoal,
  setPartyVenue,
  snapshotGoals,
  type Goals,
} from './goals';
import { type Gateway } from './gateways';
import { lodgingFor, type Lodging } from './lodgings';
import { relieve, strongestNeed, type Needs } from './needs';
import { isBedtime, isHomeTime, NIGHT_RELIEF } from './night';
import { isBeach, LOUNGER_RELIEF, SHADE_RELIEF, withBeach } from './beach';
import { pitchFor, type PitchSpot } from './beachPitch';
import { arriveAt, type ArrivalOutcome, leaveVenue, sweepOccupancy, VISIT } from './occupancy';
import { routerVenuesMatch, type RouterSnapshot } from './routerSnapshot';
import {
  AT_HOME,
  CART,
  createRouterState,
  LUGGAGE,
  restoreRouterState,
  snapshotRouterState,
  type Claim,
  type RouterState,
} from './routerState';
import { MAX_QUEUE_SHOWN, queueLaneFor, sandLaneFor, type QueueSpot } from './queueLane';
import { sandFieldFor, sandRoutesFor, type SandField, type SandRoute } from './sandRoute';
import { shadedAt, type ShadeMap } from './shade';
import { TICKS_PER_DAY } from './simClock';
import { cleanliness, soil, type Upkeep } from './upkeep';
import { openNow } from './hours';
import { weatherEffect, type Weather } from './weather';
import { appetiteAt } from './mealtimes';
import { createVenueRoutes, SAND_ROUTE_TILES } from './venueRoutes';
import { eventRoomOf, type Venue } from './venues';

// Duplicated rather than imported: simClock's constant is private to the clock.
const TICK_SECONDS = 60;

// -1 is an answer (stand still, or wander), not the absence of one.
const BY_DAY = -2;

// Twice needs.ts's content line, so nobody on the sand jumps up every few minutes.
const FETCH_URGENCY = 0.4;

const STEP_FREE: FlowOptions = { stepFree: true };

// Answers of towardRoom besides a next node, apart from BY_DAY and -1 as they are.
const AT_DOOR = -3;
const NO_WAY = -4;

// Crowd seconds: long enough to read as setting bags down or picking them up, and a wave.
const BAGS_SECONDS = 2.5;
const WAVE_SECONDS = 3;

// Ticks before a cart taken out of the gate is back at its stand.
const CART_RETURN_TICKS = 45;

// The tick of the night the staff wheel the carts left at the doors back to their stands.
const CARTS_COLLECTED_AT = 3 * 60;

// Tiles of paving past which bags carried by hand weigh on the guest, and they say so.
const HEAVY_HOPS = 12;

// Stops a guest whose nearest kiosk is unreachable from sweeping the beach every tick.
const LOOK_AGAIN_TICKS = 15;

// A guest who has just lain down stays down a while before anything gets them up again, or
// a grubby guest walks from the gate to the shower and the lounger is only ever passed.
const SETTLE_TICKS = 45;

const LUGGAGE_STAGES: readonly (LuggageStage | null)[] = [
  null,
  'to-room',
  'fetching',
  'checking-out',
  'to-gate',
  'to-gate',
];

// What a rebuild reads of the router it replaces, to carry over who stays put.
interface Before {
  readonly venues: readonly Venue[];
  readonly lodgings: readonly Lodging[];
  readonly network: WalkNetwork;
  readonly state: RouterState;
}

// Everything here follows from the graph and the venue list, so a rebuild starts it afresh.
interface GuestCaches {
  // One field per venue, not per need: a per-need field routes to the nearest venue and
  // ignores chooseVenue's weighing. Built lazily; a sweep costs about 0.5 ms.
  fields: (FlowField | null)[];
  // A party with a wheelchair walks fields of its own, built only once one of them asks.
  stepFreeFields: (FlowField | null)[];
  lanes: (readonly QueueSpot[] | null)[];
  sandRoutes: (readonly SandRoute[] | null)[];
  readonly sandFields: (SandField | null)[];
  readonly standsOnSand: Int8Array;
  // Hashed from the key, not the index, so a rebuild does not reshuffle preferences.
  readonly salts: Int32Array;
  cutOffField: FlowField | null;
  // One multi-source field rather than one per gate: a guest leaves by the nearest gate.
  leavingField: FlowField | null;
  stepFreeLeaving: FlowField | null;
  gateNodes: readonly number[] | null;
}

export type BeachStay = 'arriving' | 'resting' | 'leaving';

// Only 'fetching' walks with empty hands: the bags are still in the room.
export type LuggageStage = 'to-room' | 'fetching' | 'checking-out' | 'to-gate';

// Pushing the party's cart, or walking beside it with their own bags on board.
export type CartRole = 'pushing' | 'loaded';

export interface VenueOccupancy {
  readonly inside: number;
  readonly waiting: number;
}

// Allocates, but is only read once a frame for the selected guest.
export interface Visit {
  readonly venue: Venue;
  readonly waiting: boolean;
  readonly place: number;
}

export interface Router {
  step(person: number, at: number): number;
  // Needed beside `step` because the sand has no nodes. Deliberately not tied to venue
  // goals: nearly every party always has an errand, and that emptied the beach by afternoon.
  offTheSand(person: number): boolean;
  tick(now: number): void;
  // Node indices mean nothing across a rebuild; a stale field walks guests into walls. Whoever
  // is in or queuing at a building that still stands, or asleep in one, stays put.
  rebuild(
    venues: readonly Venue[],
    lodgings: readonly Lodging[],
    gateways: readonly Gateway[],
    network: WalkNetwork,
  ): void;
  // Asked by the crowd's reseat after a rebuild: everybody else is walked to the new graph.
  holds(person: number): boolean;
  // The same venues, renamed: unlike rebuild it keeps every field, lane and visit. Throws
  // when the list differs in anything but labels' length or keys, which is a caller's bug.
  relabel(venues: readonly Venue[]): void;
  // Nobody is dragged out of a venue or a line; they leave when the visit ends.
  sendHome(person: number): void;
  // Shut for renovation: whoever is in or queuing there leaves unserved, and nobody walks on to it.
  turnOut(venue: number): void;
  admit(person: number, node: number): void;
  // Called for every member of a departing party, or a visit left standing would later
  // walk an empty body out of the door.
  forget(person: number): void;
  readonly arrivalNode: number;
  // False with no entrance, or no reception the entrance reaches.
  readonly receptionReachable: boolean;
  isArriving(person: number): boolean;
  // Sent home and on the way to a gate; checked out once there.
  isLeaving(person: number): boolean;
  luggageOf(person: number): LuggageStage | null;
  cartOf(person: number): CartRole | null;
  // Left at the doors until the night; not saved, so a load finds them back at their stands.
  readonly parkedCarts: readonly ParkedCart[];
  // The carts in a stand's bays now, for the stand to be drawn emptying.
  freeCartsAt(stand: CartStand): number;
  // Asked by the crowd on reaching a node: a stop at the room's door, or a wave at the gate. It
  // moves the stay on as it answers, so the step that follows the pause goes on from there.
  pauseAt(person: number, node: number): Pause | null;
  readonly fieldCount: number;
  readonly asleepCount: number;
  // Asleep, or home and awake before bed or after waking.
  readonly homeCount: number;
  isAsleep(person: number): boolean;
  // The lodging somebody is home and awake in, -1 for anybody asleep or out.
  awakeAtHome(person: number): number;
  // Neither asleep, arriving, leaving, inside, in a line nor on the sand.
  isFree(person: number): boolean;
  // Sends the whole party to the venue as checking in does; false for anybody not free. A party
  // resting on the beach, invited to the beach, stays where it is until the event's end.
  invite(person: number, venue: number): boolean;
  // Ends the party's rest on the sand now, so it walks back up and is free to be invited to an
  // event of its own; a party watching a show on the beach stays for it.
  callOffTheSand(person: number): void;
  // One array lookup rather than an object: read per tick for every guest.
  isWaitingAt(person: number): boolean;
  // Inside or in the line, -1 otherwise; a lookup for the reason isWaitingAt is one.
  venueIndexOf(person: number): number;
  // The rank in the line, -1 when not waiting; a lookup for the reason isWaitingAt is one.
  queuePlaceOf(person: number): number;
  homewardTo(person: number): Lodging | null;
  readonly occupancyTotals: VenueOccupancy;
  goalOf(person: number): Venue | null;
  occupancyOf(venueKey: string): VenueOccupancy | null;
  // By index, for a question asked per venue per choice; 0 past the end.
  occupantsAt(venue: number): number;
  queuedAt(venue: number): number;
  dayBalks(): ReadonlyMap<string, number>;
  dayVisits(): ReadonlyMap<string, number>;
  forgetTheDay(): void;
  visitOf(person: number): Visit | null;
  stayOf(person: number): BeachStay | null;
  // On a leg over the sand to or from their pitch, or on an errand from it.
  walksTheSand(person: number): boolean;
  // When a resting beach stay ends, in ticks; NaN for anybody not resting there.
  restingUntil(person: number): number;
  // Resting on the open sand: a lounger stands under a parasol, and a sail shades a towel.
  isSunbathing(person: number): boolean;
  snapshot(): RouterSnapshot;
  // Onto a router built from the lists the snapshot was taken on, in the same order: every
  // index it holds is into them. Throws when the venue count says otherwise.
  restore(snapshot: RouterSnapshot): void;
}

export function createRouter(parts: {
  readonly guests: Guests;
  readonly needs: Needs;
  readonly venues: readonly Venue[];
  readonly lodgings: readonly Lodging[];
  readonly gateways: readonly Gateway[];
  readonly network: WalkNetwork;
  // A callback because this module knows where people walk, not who they are.
  readonly onLeave: (person: number) => void;
  // One call per visit that ran its course, whichever way out it took.
  readonly onVisited?: (person: number, venue: Venue) => void;
  // Told what the router already decided, never asked: nothing here reads a thought back.
  readonly onThought?: (
    person: number,
    kind:
      | 'queue-too-long'
      | 'closed'
      | 'broken'
      | 'nothing-for'
      | 'no-bed'
      | 'no-step-free'
      | 'renovating'
      | 'heavy-bags',
    subject: string | null,
  ) => void;
  // Late-bound: an arrival happens between ticks, and the clock knows the hour.
  readonly tickOfDay: () => number;
  // Late-bound: `relocate` replaces the crowd, and a held one would move people from
  // before the edit.
  readonly crowd: () => Crowd;
  // Late-bound for the same reason: an edit replaces the venue list and its upkeep.
  readonly upkeep: () => Upkeep;
  // Late-bound for the same reason. Omitted, nothing ever breaks.
  readonly breakdowns?: () => Breakdowns;
  readonly weather?: () => Weather;
  // Late-bound for the same reason. Omitted, the sand has no shade.
  readonly shade?: () => ShadeMap | null;
  readonly seed: number;
  // A party invited to an event stays up for it, and stays inside until it ends (-1 for no event).
  readonly upLate?: (party: number) => boolean;
  // Up past its own bedtime for a night out, not for an event.
  readonly outLate?: (party: number) => boolean;
  // Out late with nothing open that serves it: the party goes to bed, and says nothing.
  readonly onNightOver?: (party: number) => void;
  readonly eventStay?: (person: number, venue: number) => number;
  readonly onWoke?: (person: number) => void;
  // Multiplies a venue's appeal by its price; absent, every venue is at list price.
  readonly priceAppeal?: (venue: number) => number;
  // A venue's wear, 1 as new; absent, everything is new.
  readonly conditionOf?: (venue: number) => number;
  // Shut for renovation; absent, nothing ever is.
  readonly shut?: (venue: number) => boolean;
  // Still going up: nobody knows it is there yet, so nobody is sent away from it.
  readonly unbuilt?: (venue: number) => boolean;
  // How much a venue smells or is loud from its neighbours, 0 to 1; absent, nothing does.
  readonly nuisanceOf?: (venue: number) => number;
  // An event is on or due here, so it holds its event room: a reception its lobby, not its desks.
  readonly hostsEvent?: (venue: number) => boolean;
  // The plot's cart stands, late-bound as an edit adds or clears one; absent, none.
  readonly cartStands?: () => readonly CartStand[];
}): Router {
  const { guests, needs, crowd } = parts;
  const onVisited = parts.onVisited ?? ((): void => {});
  const onThought = parts.onThought ?? ((): void => {});
  const weatherNow = parts.weather ?? ((): Weather => 'clear');
  // What guests want by, which follows the meals as well as the weather.
  const appetiteNow = () => appetiteAt(weatherEffect(weatherNow()), parts.tickOfDay());
  const goals: Goals = createGoals(guests.count);
  let random = createRandom(parts.seed);

  let venues = withBeach(parts.venues, parts.network);
  let lodgings = parts.lodgings;
  let gateways = parts.gateways;
  let network = parts.network;
  let routes = createVenueRoutes(network, venues, lodgings);
  let caches = cachesFor(venues);
  // Never destructured outside one function body: a rebuild or a restore replaces it whole.
  let state = createRouterState(guests.count, guests.parties.length, venues.length);
  const findHomes = (): void => {
    for (let person = 0; person < guests.count; person++) {
      const home = homeOf(guests, person);
      state.homeLodging[person] = home ? lodgingFor(lodgings, home.key) : -1;
    }
  };
  findHomes();
  let now = 0;
  // Those taken out of the gate come back soon; those left at the doors wait for the night.
  const carts = createCartPool();

  // Rebuilt first: queue limits and walking distances read which fields exist.
  const restoreFields = (swept: readonly number[], stepFreeSwept: readonly number[]): void => {
    caches.fields = venues.map(() => null);
    caches.stepFreeFields = venues.map(() => null);
    caches.lanes = venues.map(() => null);
    caches.sandRoutes = venues.map(() => null);
    for (const venue of swept) fieldFor(venue);
    for (const venue of stepFreeSwept) stepFreeFieldFor(venue);
  };

  // Asked of the party, which routes as one: nobody goes on ahead up a flight.
  const isStepFree = (person: number): boolean =>
    (guests.parties[guests.party[person] ?? -1]?.wheelchair ?? -1) >= 0;

  const cutOff = (): FlowField => {
    caches.cutOffField ??= {
      next: new Int32Array(network.nodes.length).fill(-1),
      hops: new Int32Array(network.nodes.length).fill(-1),
    };
    return caches.cutOffField;
  };

  // No sand leg: the beach and a venue reached over the sand are out of reach in a wheelchair.
  const stepFreeFieldFor = (venue: number): FlowField => {
    const existing = caches.stepFreeFields[venue];
    if (existing) return existing;
    const declared = venues[venue]!;
    const doors = isBeach(declared) ? null : doorsFor(declared, routes.index, network);
    const field = doors && doors.nodes.length > 0 ? routes.sweep(doors.nodes, STEP_FREE) : cutOff();
    caches.stepFreeFields[venue] = field;
    if (doors && doors.nodes.length > 0) {
      caches.lanes[venue] ??= longestLane(network, doors.nodes, declared);
    }
    return field;
  };

  const reachedOverSand = (venue: number): boolean => isBeach(venues[venue]!) || isOnSand(venue);

  const routeField = (person: number, venue: number): FlowField =>
    isStepFree(person) ? stepFreeFieldFor(venue) : fieldFor(venue);

  const fieldFor = (venue: number): FlowField => {
    const existing = caches.fields[venue];
    if (existing) return existing;
    const declared = venues[venue]!;
    if (isBeach(declared)) {
      // Nobody queues for sand: no lane is laid, so the line is never joined.
      const field = routes.sweep(network.gates);
      caches.fields[venue] = field;
      return field;
    }
    const doors = doorsFor(declared, routes.index, network);
    const overSand = doors.nodes.length === 0 ? routes.sandRoutesOf(venue) : [];
    caches.sandRoutes[venue] = overSand;
    const field = routes.sweep(
      overSand.length > 0
        ? overSand.map((route) => route.gate).toSorted((a, b) => a - b)
        : doors.nodes,
    );
    caches.fields[venue] = field;
    caches.lanes[venue] =
      overSand.length > 0
        ? longestSandLane(network, overSand)
        : longestLane(network, doors.nodes, declared);
    return field;
  };

  // Cached per venue because a stay looks for somewhere to go every quarter hour.
  const isOnSand = (venue: number): boolean => {
    const known = caches.standsOnSand[venue]!;
    if (known >= 0) return known === 1;
    const declared = venues[venue]!;
    const doors = isBeach(declared) ? null : doorsFor(declared, routes.index, network);
    const answer = doors !== null && doors.nodes.length === 0 && doors.sand.length > 0;
    caches.standsOnSand[venue] = answer ? 1 : 0;
    return answer;
  };

  const sandFieldOf = (venue: number): SandField => {
    const existing = caches.sandFields[venue];
    if (existing) return existing;
    const field = sandFieldFor(
      network,
      doorsFor(venues[venue]!, routes.index, network).sand,
      SAND_ROUTE_TILES,
    );
    caches.sandFields[venue] = field;
    return field;
  };

  // Null is a real state, a plot nobody can leave, which the HUD shows.
  const leavingFieldOf = (stepFree: boolean): FlowField | null => {
    const known = stepFree ? caches.stepFreeLeaving : caches.leavingField;
    if (known) return known;
    const sources = gateNodesOf();
    if (sources.length === 0) return null;
    const field = routes.sweep(sources, stepFree ? STEP_FREE : undefined);
    if (stepFree) caches.stepFreeLeaving = field;
    else caches.leavingField = field;
    return field;
  };

  const gateNodesOf = (): readonly number[] => {
    if (caches.gateNodes) return caches.gateNodes;
    const found = new Set<number>();
    for (const gateway of gateways) {
      for (const node of doorsFor(gateway, routes.index).nodes) found.add(node);
    }
    caches.gateNodes = [...found].toSorted((a, b) => a - b);
    return caches.gateNodes;
  };

  const sandLegFrom = (venue: number, field: FlowField, at: number): number => {
    const overSand = caches.sandRoutes[venue];
    if (!overSand || overSand.length === 0) return 0;
    let gate = at;
    while (field.next[gate]! !== gate) gate = field.next[gate]!;
    return overSand.find((route) => route.gate === gate)?.length ?? 0;
  };

  // The ceiling is safe where no lane is laid yet: nobody can be waiting there.
  const queueLimit = (venue: number): number => caches.lanes[venue]?.length ?? MAX_QUEUE_SHOWN;

  const roomOf = (venue: number): number => {
    const place = venues[venue];
    if (!place) return 0;
    return parts.hostsEvent?.(venue) === true ? eventRoomOf(place) : place.capacity;
  };

  // Seeded, so bench runs replay the same scene. Never zero, or a visit would admit and
  // release in one call and no queue would ever form.
  const dwellTicksFor = (venue: Venue): number => {
    const { min, max } = venue.dwellSeconds;
    return Math.max(1, Math.round((min + random() * (max - min)) / TICK_SECONDS));
  };

  // Drawn even for an invited guest, so the stream is where it was whether or not anybody is.
  const dwellFor = (person: number, venue: number): number => {
    const drawn = dwellTicksFor(venues[venue]!);
    const stay = parts.eventStay?.(person, venue) ?? -1;
    return stay >= now ? Math.max(1, stay - now) : drawn;
  };

  const bedtime = (party: number, tickOfDay: number): boolean =>
    isBedtime(party, tickOfDay, parts.upLate?.(party) ?? false);

  const homeTime = (party: number, tickOfDay: number): boolean =>
    isHomeTime(party, tickOfDay, parts.upLate?.(party) ?? false);

  // Only from fields already built: sweeping just to score would make the lazy build eager.
  // Unvisited venues are scored on the straight line, except for a party in a wheelchair, whose
  // field is swept as it considers: a straight line would hide that the way there is all stairs.
  const walkingDistanceAt = (at: number, stepFree: boolean) =>
    stepFree ? rollingDistanceAt(at) : onFootDistanceAt(at);

  const rollingDistanceAt =
    (at: number) =>
    (venue: number): number => {
      const hops = stepFreeFieldFor(venue).hops[at] ?? -1;
      return hops < 0 ? Number.POSITIVE_INFINITY : hops * TILE_VOXELS;
    };

  const onFootDistanceAt =
    (at: number) =>
    (venue: number): number => {
      // The beach is swept as soon as it is considered: a straight line to the middle
      // of a band says nothing about the distance to the nearest gate.
      const field = caches.fields[venue] ?? (isBeach(venues[venue]!) ? fieldFor(venue) : null);
      if (!field) {
        const { x, z } = venues[venue]!;
        const node = network.nodes[at];
        return node ? Math.hypot(x - node.x, z - node.z) : Number.POSITIVE_INFINITY;
      }
      const hops = field.hops[at] ?? -1;
      if (hops < 0) return Number.POSITIVE_INFINITY;
      return hops * TILE_VOXELS + sandLegFrom(venue, field, at);
    };

  const queueLength = (venue: number): number => state.occupancy.queues[venue]?.length ?? 0;

  const occupants = (venue: number): number => state.occupancy.inside[venue] ?? 0;

  // The synthetic beach lies past the upkeep array and so reads as spotless, which is right.
  const cleanOf = (venue: number): number => cleanliness(parts.upkeep(), venue);

  // A tired venue looks dirtier from outside, so wear reaches the choice without a term of its own.
  const { conditionOf } = parts;
  const lookOf = conditionOf
    ? (venue: number): number => cleanOf(venue) * appealFactor(conditionOf(venue))
    : cleanOf;

  // Spread rather than passed: an absent option must be missing, not undefined.
  const minding = parts.nuisanceOf ? { nuisance: parts.nuisanceOf } : {};

  const isShut = (venue: number): boolean => parts.shut?.(venue) === true;

  const isBrokenDown = (venue: number): boolean => {
    const breakdowns = parts.breakdowns?.();
    return breakdowns !== undefined && isBroken(breakdowns, venue);
  };

  // Asked every time rather than kept: the day can turn over between ticks.
  const isOpenButForWorks = (venue: number): boolean => {
    const declared = venues[venue];
    if (!declared || isBrokenDown(venue) || parts.unbuilt?.(venue) === true) return false;
    return openNow(declared, weatherEffect(weatherNow()), parts.tickOfDay());
  };

  const isOpen = (venue: number): boolean => !isShut(venue) && isOpenButForWorks(venue);

  const wearOut = (venue: number): void => {
    const breakdowns = parts.breakdowns?.();
    if (!breakdowns) return;
    const { reliability } = venues[venue]!;
    const worn =
      reliability === undefined || !conditionOf
        ? reliability
        : reliability * reliabilityFactor(conditionOf(venue));
    wear(breakdowns, venue, worn, caches.salts[venue]!, now);
  };

  const affinityOf =
    (person: number) =>
    (venue: number): number =>
      tasteFor(caches.salts[venue] ?? 0, person, TASTE_SPREAD);

  // One closure per choice, as affinityOf is, and none more while every venue is at list price.
  const { priceAppeal } = parts;
  const pricedAffinityOf = (person: number): ((venue: number) => number) => {
    const taste = affinityOf(person);
    return priceAppeal ? (venue) => taste(venue) * priceAppeal(venue) : taste;
  };

  const shutReason = (venue: number): 'broken' | 'renovating' | 'closed' => {
    if (isBrokenDown(venue)) return 'broken';
    return isShut(venue) ? 'renovating' : 'closed';
  };

  const admitAt = (person: number, venue: number): ArrivalOutcome => {
    // A venue the hours or the weather shut while somebody is inside is not emptied; works are.
    if (!isOpen(venue)) {
      onThought(person, shutReason(venue), venues[venue]?.label ?? null);
      return 'balked';
    }
    if (queueLength(venue) >= queueLimit(venue)) {
      state.balkCount[venue]!++;
      onThought(person, 'queue-too-long', venues[venue]!.label);
      return 'balked';
    }
    state.visitCount[venue]!++;
    return arriveAt(state.occupancy, person, venue, roomOf(venue), dwellFor(person, venue), now);
  };

  // Past midnight the minigolf is no night out: only a venue that keeps hours is.
  const keepsHours = (venue: number): boolean => venues[venue]!.hours !== undefined;

  const isOpenLate = (venue: number): boolean => isOpen(venue) && keepsHours(venue);

  const isOpenLateButForWorks = (venue: number): boolean =>
    isOpenButForWorks(venue) && keepsHours(venue);

  const isOutLate = (person: number): boolean => parts.outLate?.(guests.party[person]!) ?? false;

  const openFor = (person: number): ((venue: number) => boolean) =>
    isOutLate(person) ? isOpenLate : isOpen;

  const choiceFor = (
    person: number,
    at: number,
    stepFree: boolean,
    open: (venue: number) => boolean = openFor(person),
  ) => {
    const people = crowd();
    return chooseVenue({
      needs,
      guests,
      person,
      venues,
      x: people.x[person] ?? 0,
      z: people.z[person] ?? 0,
      walkingDistance: walkingDistanceAt(at, stepFree),
      queueLength,
      queueLimit,
      occupants,
      affinity: pricedAffinityOf(person),
      justLeft: state.justLeft[person]!,
      cleanliness: lookOf,
      ...minding,
      isOpen: open,
      weather: appetiteNow(),
    });
  };

  // Each venue is scored on its own, so a wish that is not shut is the choice anyway, and only a
  // guest whose pick is under renovation chooses twice and minds the longer walk.
  const choiceMindingWorks = (person: number, at: number, stepFree: boolean) => {
    if (!parts.shut) return choiceFor(person, at, stepFree);
    const late = isOutLate(person);
    const wish = choiceFor(person, at, stepFree, late ? isOpenLateButForWorks : isOpenButForWorks);
    if (!wish || !isShut(wish.venue)) return wish;
    onThought(person, 'renovating', venues[wish.venue]!.label);
    return choiceFor(person, at, stepFree);
  };

  const decide = (person: number, at: number): void => {
    const stepFree = isStepFree(person);
    const choice = choiceMindingWorks(person, at, stepFree);
    if (choice) {
      setPartyGoal(goals, guests, person, choice);
      return;
    }
    if (isOutLate(person)) {
      parts.onNightOver?.(guests.party[person]!);
      return;
    }
    // Only here: chooseVenue's null also means content, which is no complaint.
    const wanted = strongestNeed(needs, guests, person, appetiteNow());
    if (!wanted) return;
    // Asked only for the user in the chair, whose complaint it is: on foot they would have gone.
    // Not for the sand, which no paving fixes: that stays plain missing.
    const onFoot = stepFree && usesWheelchair(guests, person) ? choiceFor(person, at, false) : null;
    if (onFoot && !reachedOverSand(onFoot.venue)) {
      onThought(person, 'no-step-free', venues[onFoot.venue]!.label);
    } else onThought(person, 'nothing-for', wanted.need);
  };

  // The height is the door node's: a venue knows its middle, not the ground height there.
  const stand = (person: number, venue: number, door: number, waiting: boolean): void => {
    const people = crowd();
    const lane = caches.lanes[venue] ?? [];
    const onSand = door < 0 || (caches.sandRoutes[venue]?.length ?? 0) > 0;
    const spot =
      waiting && lane.length > 0
        ? lane[Math.min(state.occupancy.slot[person]!, lane.length - 1)]!
        : {
            x: venues[venue]!.x,
            z: venues[venue]!.z,
            y: onSand ? BEACH_SURFACE : network.nodes[door]!.y,
            heading: people.heading[person] ?? 0,
          };
    holdAt(people, person, spot.x, spot.y, spot.z, spot.heading);
  };

  // A source's own field entry is itself, which identifies a door without per-person lists.
  const arriveIfThere = (person: number, at: number): boolean => {
    const goal = goals.venue[person]!;
    if (goal === NO_GOAL || goal >= venues.length) return false;
    const venue = venues[goal]!;
    if (routeField(person, goal).next[at] !== at) return false;
    const overSand = caches.sandRoutes[goal] ?? [];
    if (overSand.length > 0) return setOffOverSand(person, goal, at, overSand);

    const outcome = admitAt(person, goal);
    if (outcome === 'balked') {
      // chooseVenue sees the same full queue, so they will not set off for it again.
      clearPartyGoal(goals, guests, person);
      return false;
    }
    state.doorOf[person] = at;
    if (!isBeach(venue)) {
      stand(person, goal, at, outcome === 'waiting');
      return true;
    }
    if (settleOnSand(person, at)) return true;
    // No room near this gate: the visit ends here, and the relief keeps them from
    // choosing the same gate again.
    endVisitAtTheGate(person, goal, venue);
    return false;
  };

  // No onVisited: the guest never settled, so there was no visit to have run its course.
  const endVisitAtTheGate = (person: number, at: number, venue: Venue): void => {
    leaveVenue(state.occupancy, person);
    state.justLeft[person] = at;
    relieve(needs, person, venue.satisfies);
    clearPartyGoal(goals, guests, person);
    state.doorOf[person] = -1;
  };

  const settleOnSand = (person: number, gate: number): boolean => {
    const party = guests.party[person]!;
    const members = partyOf(guests, person);
    state.partyPitches[party] ??= claimPitch(gate, members, watching(person));
    const shared = state.partyPitches[party];
    if (shared && stayAt(person, shared, members.indexOf(person), gate)) return true;
    if (shared) dropIfEmpty(shared, party);
    const own = claimPitch(gate, [person], watching(person));
    if (own && stayAt(person, own, 0, gate)) return true;
    if (own) dropIfEmpty(own, party);
    return false;
  };

  const claimPitch = (gate: number, members: readonly number[], watch: boolean): Claim | null => {
    const people = crowd();
    const pitch = pitchFor({
      network,
      gate,
      members: members.map((member) => ({ child: guests.child[member] === 1 })),
      taken: state.pitched,
      loungerFree: (seat) => !state.promised.has(seat) && seatIsFree(people, seat),
      shaded: (tile) => parts.shade?.()?.tiles.has(tile) === true,
      hot: weatherNow() === 'heatwave',
      ...(watch ? { watch } : {}),
    });
    if (!pitch) return null;
    state.pitched.add(pitch.tile);
    for (const spot of pitch.spots) if (spot.seat >= 0) state.promised.add(spot.seat);
    return { pitch, routes: sandRoutesFor(network, [pitch], SAND_ROUTE_TILES), holders: 0 };
  };

  const dropIfEmpty = (claim: Claim, party: number): void => {
    if (claim.holders > 0) return;
    state.pitched.delete(claim.pitch.tile);
    for (const spot of claim.pitch.spots) state.promised.delete(spot.seat);
    if (state.partyPitches[party] === claim) state.partyPitches[party] = null;
  };

  const stayAt = (person: number, claim: Claim, member: number, gate: number): boolean => {
    const route = claim.routes.find((each) => each.gate === gate);
    const spot = claim.pitch.spots[member];
    if (!route || !spot) return false;
    claim.holders++;
    state.stays[person] = claim;
    state.spotOf[person] = member;
    const last = route.waypoints.at(-1)!;
    const onward = Math.hypot(spot.x - last.x, spot.z - last.z);
    const toSpot: SandRoute =
      onward > 0
        ? { ...route, waypoints: [...route.waypoints, spot], length: route.length + onward }
        : route;
    setOffAlong(person, venues.length - 1, toSpot);
    state.occupancy.until[person] = stayEndFor(person, claim, toSpot);
    return true;
  };

  const restOnLounger = (person: number, venue: number): void => {
    const spot = state.stays[person]?.pitch.spots[state.spotOf[person]!];
    if (venue !== beachIndex() || !spot || spot.seat < 0) return;
    relieve(needs, person, LOUNGER_RELIEF);
  };

  const restInShade = (person: number, venue: number): void => {
    const pitch = state.stays[person]?.pitch;
    const spot = pitch?.spots[state.spotOf[person]!];
    if (venue !== beachIndex() || !pitch || !spot || spot.seat >= 0) return;
    if (weatherNow() !== 'heatwave' || parts.shade?.()?.tiles.has(pitch.tile) !== true) return;
    relieve(needs, person, SHADE_RELIEF);
  };

  // One end for the party: a pitch holds every member's lounger until the last one leaves, so
  // staggered ends left loungers promised and empty. The stay is timed from the gate, so the
  // walk to a far lounger is added rather than eaten into.
  const stayEndFor = (person: number, claim: Claim, route: SandRoute): number => {
    for (const member of partyOf(guests, person)) {
      if (member === person || state.stays[member] !== claim) continue;
      return state.fetching[member]! >= 0
        ? state.stayUntil[member]!
        : state.occupancy.until[member]!;
    }
    return state.occupancy.until[person]! + walkingTicks(route.length);
  };

  const leaveStay = (person: number): void => {
    const claim = state.stays[person];
    if (!claim) return;
    state.stays[person] = null;
    claim.holders--;
    dropIfEmpty(claim, guests.party[person]!);
  };

  // Nobody watches a show lying down: up on the sand, or sat up on the lounger, facing the sea.
  const holdToWatch = (people: Crowd, person: number, spot: PitchSpot): void => {
    const sitting = guests.child[person] === 1 || spot.seat >= 0;
    holdAt(
      people,
      person,
      spot.x,
      spot.y,
      spot.z,
      0,
      sitting ? DRAWN_POSE.sitFlat : RESTING.standing,
    );
  };

  const restAtSpot = (person: number, claim: Claim): void => {
    // The spot is the last waypoint, so the walk back starts with the one before.
    state.errands.leg[person]! -= 1;
    const people = crowd();
    const spot = claim.pitch.spots[state.spotOf[person]!]!;
    state.lookAgainAt[person] = now + SETTLE_TICKS;
    if (watching(person)) {
      holdToWatch(people, person, spot);
      return;
    }
    if (spot.seat >= 0 && holdOnSeat(people, person, spot.seat)) return;
    if (spot.seat >= 0) {
      holdAt(people, person, claim.pitch.x, BEACH_SURFACE, claim.pitch.z, 0, RESTING.lying);
      return;
    }
    holdAt(people, person, spot.x, spot.y, spot.z, spot.heading, spot.pose);
  };

  // Lets guests fetch things without leaving the beach: walking back to the paving meant
  // they never came back, and the sand emptied.
  const sendOnErrands = (): void => {
    const beach = beachIndex();
    if (beach < 0 || !(state.occupancy.inside[beach]! > 0)) return;
    const people = crowd();
    for (let person = 0; person < guests.count; person++) {
      if (!dueAnotherLook(person, beach, people)) continue;
      // The weather too, or nobody on the sand wants a drink in a heatwave.
      const wanted = strongestNeed(needs, guests, person, appetiteNow());
      // Even for what the beach gives: its relief comes when the stay ends, and skipping it left a
      // volleyball court on the sand with nobody bored enough to walk over.
      if (!wanted || wanted.urgency < FETCH_URGENCY) continue;
      state.lookAgainAt[person] = now + LOOK_AGAIN_TICKS;
      // First aid is on the paving, and an errand would fetch whatever the sand sells: a hurt
      // guest would otherwise lie out the rest of a long stay.
      if (wanted.need === 'health') state.occupancy.until[person] = now;
      else fetchOverTheSand(person, people);
    }
  };

  // Last, as it asks the events: it runs per guest per tick while anybody is on the sand.
  const dueAnotherLook = (person: number, beach: number, people: Crowd): boolean => {
    if (state.occupancy.state[person] !== VISIT.inside || state.occupancy.at[person] !== beach)
      return false;
    return isWaiting(people, person) && now >= state.lookAgainAt[person]! && !watching(person);
  };

  // Everything off the sand scores Infinity: leaving the beach is a separate decision,
  // taken when the stay ends. The party goal is untouched.
  const fetchOverTheSand = (person: number, people: Crowd): void => {
    const claim = state.stays[person];
    if (!claim) return;
    const choice = chooseVenue({
      needs,
      guests,
      person,
      venues,
      x: people.x[person] ?? 0,
      z: people.z[person] ?? 0,
      walkingDistance: acrossTheSandFrom(people.x[person] ?? 0, people.z[person] ?? 0),
      queueLength,
      queueLimit,
      occupants,
      affinity: pricedAffinityOf(person),
      justLeft: state.justLeft[person]!,
      cleanliness: lookOf,
      ...minding,
      isOpen,
      weather: appetiteNow(),
    });
    if (!choice) return;
    fieldFor(choice.venue);
    const waypoints = sandFieldOf(choice.venue).routeFrom(claim.pitch);
    if (!waypoints) return;
    state.stayUntil[person] = state.occupancy.until[person]!;
    state.stayRoutes[person] = state.errands.route[person] ?? null;
    // Out of the beach's count while away, or the sweep would end a stay at a bar.
    leaveVenue(state.occupancy, person);
    state.fetching[person] = choice.venue;
    setOffAlong(person, choice.venue, { gate: -1, waypoints, length: 0 });
  };

  const acrossTheSandFrom =
    (x: number, z: number) =>
    (venue: number): number =>
      isOnSand(venue)
        ? Math.hypot(venues[venue]!.x - x, venues[venue]!.z - z)
        : Number.POSITIVE_INFINITY;

  // At least a tick, so an expired stay ends from the spot and they leave like anybody else.
  const backToThePitch = (person: number): void => {
    state.fetching[person] = -1;
    const beach = beachIndex();
    const route = state.stayRoutes[person];
    const claim = state.stays[person];
    if (beach < 0 || !route || !claim) return;
    arriveAt(
      state.occupancy,
      person,
      beach,
      venues[beach]!.capacity,
      Math.max(1, state.stayUntil[person]! - now),
      now,
    );
    state.errands.venue[person] = beach;
    state.errands.route[person] = route;
    state.errands.back[person] = 0;
    state.errands.leg[person] = route.waypoints.length - 1;
    const spot = route.waypoints.at(-1)!;
    walkSandTo(crowd(), person, spot.x, spot.z);
  };

  // Worn on both ways out of a visit, or venues served from the beach would stay spotless.
  const endVisit = (person: number, venue: number): void => {
    relieve(needs, person, venues[venue]!.satisfies);
    soil(parts.upkeep(), venue, venues[venue]!.capacity);
    wearOut(venue);
    onVisited(person, venues[venue]!);
  };

  const leaveErrand = (person: number, venue: number): void => {
    const route = errandOf(person);
    const staying =
      state.stays[person] !== null && now < state.stayUntil[person]! && !dueHome(person);
    if (route && staying) {
      walkBack(person, route);
      return;
    }
    endStayFromErrand(person, venue);
  };

  const endStayFromErrand = (person: number, venue: number): void => {
    const beach = beachIndex();
    if (beach >= 0) relieve(needs, person, venues[beach]!.satisfies);
    restOnLounger(person, beach);
    restInShade(person, beach);
    leaveStay(person);
    state.fetching[person] = -1;
    state.stayRoutes[person] = null;
    clearPartyGoal(goals, guests, person);
    const home = caches.sandRoutes[venue]?.[0];
    if (!home) {
      state.errands.venue[person] = -1;
      return;
    }
    state.errands.venue[person] = venue;
    state.errands.route[person] = home;
    state.errands.leg[person] = home.waypoints.length;
    walkBack(person, home);
  };

  const dueHome = (person: number): boolean =>
    state.homeLodging[person]! >= 0 && homeTime(guests.party[person]!, parts.tickOfDay());

  const beachIndex = (): number => {
    const last = venues.length - 1;
    return last >= 0 && isBeach(venues[last]!) ? last : -1;
  };

  // Invited to a show on the sand: no swim, no errand, and a pitch facing the sea.
  const watching = (person: number): boolean => {
    const beach = beachIndex();
    return beach >= 0 && (parts.eventStay?.(person, beach) ?? -1) >= now;
  };

  const restingOnBeach = (person: number, beach: number): boolean =>
    state.occupancy.state[person] === VISIT.inside &&
    state.occupancy.at[person] === beach &&
    state.fetching[person]! < 0;

  const inviteInPlace = (person: number, beach: number): boolean => {
    const members = partyOf(guests, person);
    if (!members.every((member) => restingOnBeach(member, beach))) return false;
    const people = crowd();
    for (const member of members) {
      const stay = parts.eventStay?.(member, beach) ?? -1;
      state.occupancy.until[member] = Math.max(state.occupancy.until[member]!, stay);
      const spot = state.stays[member]?.pitch.spots[state.spotOf[member]!];
      // One still walking out is posed when it reaches the spot.
      if (spot && isWaiting(people, member)) holdToWatch(people, member, spot);
    }
    return true;
  };

  const setOffOverSand = (
    person: number,
    venue: number,
    gate: number,
    overSand: readonly SandRoute[],
  ): boolean => {
    const route = overSand.find((each) => each.gate === gate);
    if (!route || queueLength(venue) >= queueLimit(venue)) {
      clearPartyGoal(goals, guests, person);
      return false;
    }
    setOffAlong(person, venue, route);
    return true;
  };

  const setOffAlong = (person: number, venue: number, route: SandRoute): void => {
    state.errands.venue[person] = venue;
    state.errands.route[person] = route;
    state.errands.leg[person] = 0;
    state.errands.back[person] = 0;
    const first = route.waypoints[0]!;
    walkSandTo(crowd(), person, first.x, first.z);
  };

  const errandOf = (person: number): SandRoute | undefined =>
    state.errands.venue[person]! < 0 ? undefined : (state.errands.route[person] ?? undefined);

  const walkBack = (person: number, route: SandRoute): void => {
    state.errands.back[person] = 1;
    const leg = state.errands.leg[person]! - 1;
    state.errands.leg[person] = leg;
    const point = route.waypoints[leg];
    if (point) {
      walkSandTo(crowd(), person, point.x, point.z);
      return;
    }
    state.errands.venue[person] = -1;
    // An errand from a pitch started on the sand and never touched the graph.
    if (state.fetching[person]! >= 0) {
      backToThePitch(person);
      return;
    }
    if (route.gate >= 0 && route.gate < network.nodes.length) {
      releaseTo(crowd(), person, route.gate);
    }
  };

  const alongTheSand = (person: number): number => {
    const route = person >= 0 && person < goals.count ? errandOf(person) : undefined;
    if (!route) return -1;
    if (state.errands.back[person] === 1) {
      walkBack(person, route);
      return -1;
    }
    const leg = state.errands.leg[person]! + 1;
    state.errands.leg[person] = leg;
    const next = route.waypoints[leg];
    const stay = state.stays[person];
    if (next) walkSandTo(crowd(), person, next.x, next.z);
    else if (state.fetching[person]! >= 0) reachSandDoor(person, route);
    else if (stay) restAtSpot(person, stay);
    else reachSandDoor(person, route);
    return -1;
  };

  const reachSandDoor = (person: number, route: SandRoute): void => {
    const venue = state.errands.venue[person]!;
    const outcome = admitAt(person, venue);
    if (outcome !== 'balked') {
      stand(person, venue, -1, outcome === 'waiting');
      return;
    }
    // Coming from their own pitch, they keep their party's goal.
    if (state.fetching[person]! < 0) clearPartyGoal(goals, guests, person);
    walkBack(person, route);
  };

  const backOffTheSand = (person: number): void => {
    if (person < 0 || person >= goals.count) return;
    state.errands.venue[person] = -1;
  };

  const callInForBed = (tickOfDay: number): void => {
    const beach = venues.length - 1;
    const venue = venues[beach];
    if (!venue || !isBeach(venue) || !(state.occupancy.inside[beach]! > 0)) return;
    for (let person = 0; person < guests.count; person++) {
      if (state.occupancy.state[person] !== VISIT.inside || state.occupancy.at[person] !== beach)
        continue;
      if (state.homeLodging[person]! < 0 || !homeTime(guests.party[person]!, tickOfDay)) continue;
      leaveVenue(state.occupancy, person);
      leave(person, beach);
    }
  };

  // The relief is applied here, at the end of the visit, not on arrival.
  const leave = (person: number, venue: number): void => {
    endVisit(person, venue);
    goOut(person, venue);
  };

  // The desk checks the whole party in, so a sibling still on the way there has nothing left to
  // do at it. Anywhere else, a slower sibling still on the way keeps going.
  const isDesk = (venue: number): boolean => venues[venue]?.receives === true;

  // Checked in or out, the party as one; a sibling still fetching bags comes past the desk anyway.
  const checkedAtDesk = (person: number): void => {
    const checkingIn = state.arriving[person] === 1;
    for (const member of partyOf(guests, person)) {
      state.arriving[member] = 0;
      if (state.luggage[member] === LUGGAGE.checkingOut) state.luggage[member] = LUGGAGE.toGate;
    }
    if (!checkingIn) return;
    const door = state.doorOf[person]!;
    const toRoom = (member: number) => state.luggage[member] === LUGGAGE.toRoom;
    if (door < 0 || loadCart(person, toRoom)) return;
    const lodging = state.homeLodging[person]!;
    if (lodging < 0) return;
    const hops = routes.lodgingField(lodging, isStepFree(person)).hops[door] ?? -1;
    if (hops > HEAVY_HOPS) onThought(person, 'heavy-bags', null);
  };

  const canPush = (member: number): boolean =>
    guests.child[member] !== 1 && !usesWheelchair(guests, member);

  // From the stand nearest to where they are: by the desk on arrival, by the room on the way out.
  const takeCart = (person: number): boolean => {
    const people = crowd();
    const stands = parts.cartStands?.() ?? [];
    return carts.take(person, stands, people.x[person] ?? 0, people.z[person] ?? 0);
  };

  // Pushed by a grown-up on foot, everybody else's bags riding on it; a party already pushing one
  // loads whoever has just picked theirs up. False when there is no cart to be had.
  const loadCart = (person: number, carrying: (member: number) => boolean): boolean => {
    const members = partyOf(guests, person).filter(carrying);
    if (members.some((member) => state.cart[member] === CART.pushing)) {
      for (const member of members) state.cart[member] ||= CART.loaded;
      return true;
    }
    const pusher = [person, ...members].find((member) => carrying(member) && canPush(member));
    if (pusher === undefined || !takeCart(pusher)) return false;
    for (const member of members) {
      state.cart[member] = member === pusher ? CART.pushing : CART.loaded;
    }
    return true;
  };

  const unloadCart = (person: number): void => {
    if (state.cart[person] === CART.pushing) carts.giveBack(person, now + CART_RETURN_TICKS);
    state.cart[person] = CART.none;
  };

  const parkCart = (person: number, node: number, heading: number): void => {
    const spot = network.nodes[node];
    if (state.cart[person] !== CART.pushing || !spot) return unloadCart(person);
    state.cart[person] = CART.none;
    const day = Math.floor(now / TICKS_PER_DAY) * TICKS_PER_DAY;
    const tonight = day + CARTS_COLLECTED_AT;
    const until = tonight > now ? tonight : tonight + TICKS_PER_DAY;
    carts.park(person, { x: spot.x, y: spot.y, z: spot.z, heading, until });
  };

  const forgetVisit = (person: number, venue: number): void => {
    if (isDesk(venue)) clearPartyGoal(goals, guests, person);
    else clearGoal(goals, person);
  };

  const goOut = (person: number, venue: number): void => {
    if (isDesk(venue)) checkedAtDesk(person);
    // Before the errand branch, so a drink fetched from a pitch counts too.
    state.justLeft[person] = venue;
    if (state.fetching[person] === venue) {
      leaveErrand(person, venue);
      return;
    }
    restOnLounger(person, venue);
    restInShade(person, venue);
    forgetVisit(person, venue);
    const door = state.doorOf[person]!;
    state.doorOf[person] = -1;
    const overSand = state.errands.venue[person] === venue ? errandOf(person) : undefined;
    leaveStay(person);
    if (overSand) walkBack(person, overSand);
    else if (door >= 0 && door < network.nodes.length) releaseTo(crowd(), person, door);
  };

  // A guest with no reachable bed gets BY_DAY and walks all night on purpose: the resort
  // should show it. Guests inside a venue at bedtime are never asked; this runs on arrival.
  const homewardStep = (person: number, at: number): number => {
    const lodging = state.homeLodging[person]!;
    const onward =
      lodging < 0 ? -1 : (routes.lodgingField(lodging, isStepFree(person)).next[at] ?? -1);
    if (onward < 0) {
      onThought(person, 'no-bed', null);
      return BY_DAY;
    }
    state.homeward[person] = 1;
    if (onward !== at) return onward;
    comeHome(person, lodging, at);
    return -1;
  };

  // The door is kept in the visit column, which nobody at home uses.
  const comeHome = (person: number, lodging: number, door: number): void => {
    const people = crowd();
    const { x, z } = lodgings[lodging]!;
    holdAt(people, person, x, network.nodes[door]!.y, z, people.heading[person] ?? 0);
    clearPartyGoal(goals, guests, person);
    state.doorOf[person] = door;
    const asleep = bedtime(guests.party[person]!, parts.tickOfDay());
    state.asleep[person] = asleep ? AT_HOME.asleep : AT_HOME.awake;
    state.homeCount++;
    if (asleep) state.asleepCount++;
  };

  // Checks "no longer bedtime" rather than the exact turn of the hour, which a multi-tick frame
  // or a dragged clock could step over.
  const passTheNight = (tickOfDay: number): void => {
    for (let person = 0; person < guests.count; person++) {
      if (state.homeCount === 0) break;
      const home = state.asleep[person]!;
      if (home === AT_HOME.awake) endTheEvening(person, tickOfDay);
      else if (home === AT_HOME.asleep) wakeIfUp(person, tickOfDay);
    }
  };

  const endTheEvening = (person: number, tickOfDay: number): void => {
    const party = guests.party[person]!;
    if (bedtime(party, tickOfDay)) {
      state.asleep[person] = AT_HOME.asleep;
      state.asleepCount++;
    } else if (!homeTime(party, tickOfDay)) getUp(person);
  };

  const wakeIfUp = (person: number, tickOfDay: number): void => {
    const party = guests.party[person]!;
    if (isBedtime(party, tickOfDay)) return;
    relieve(needs, person, NIGHT_RELIEF);
    parts.onWoke?.(person);
    if (!homeTime(party, tickOfDay)) {
      getUp(person);
      return;
    }
    state.asleep[person] = AT_HOME.awake;
    state.asleepCount--;
  };

  const leaveHome = (person: number): void => {
    if (state.asleep[person] === AT_HOME.asleep) state.asleepCount--;
    if (state.asleep[person] !== AT_HOME.away) state.homeCount--;
    state.asleep[person] = AT_HOME.away;
  };

  const getUp = (person: number): void => {
    leaveHome(person);
    state.homeward[person] = 0;
    const door = state.doorOf[person]!;
    state.doorOf[person] = -1;
    if (door >= 0 && door < network.nodes.length) releaseTo(crowd(), person, door);
  };

  // Asked before the night, so a departing guest heads for the gate, not a bed no longer
  // theirs. There is no teleport: a guest who cannot reach a gate stays on the plot.
  const leavingStep = (person: number, at: number): number => {
    if (person < 0 || person >= goals.count || state.leaving[person] !== 1) return BY_DAY;
    const bags = fetchStep(person, at);
    if (bags !== BY_DAY) return bags;
    const desk = checkOutStep(person, at);
    if (desk !== BY_DAY) return desk;
    const field = leavingFieldOf(isStepFree(person));
    const onward = field?.next[at] ?? -1;
    if (onward < 0) return BY_DAY;
    if (onward !== at) return onward;
    leaveThePlot(person);
    return -1;
  };

  const towardRoom = (person: number, at: number): number => {
    const lodging = state.homeLodging[person]!;
    if (lodging < 0) return NO_WAY;
    const onward = routes.lodgingField(lodging, isStepFree(person)).next[at] ?? -1;
    if (onward < 0) return NO_WAY;
    return onward === at ? AT_DOOR : onward;
  };

  // With no way to the room the bags are let go of, or they would be carried all stay.
  const settlingStep = (person: number, at: number): number => {
    if (state.luggage[person] !== LUGGAGE.toRoom || state.arriving[person] === 1) return BY_DAY;
    const onward = towardRoom(person, at);
    if (onward >= 0) return onward;
    state.luggage[person] = LUGGAGE.none;
    parkCart(person, at, crowd().heading[person] ?? 0);
    return BY_DAY;
  };

  // At the door, or with no way back to it, they go on to the desk with what they have.
  const fetchStep = (person: number, at: number): number => {
    if (state.luggage[person] !== LUGGAGE.fetching) return BY_DAY;
    const onward = towardRoom(person, at);
    if (onward >= 0) return onward;
    pickUpBags(person, at);
    return BY_DAY;
  };

  const leavingWithBags = (member: number): boolean =>
    state.leaving[member] === 1 && state.luggage[member] !== LUGGAGE.none;

  // From the room, the walk that weighs is the one to the desk.
  const pickUpBags = (person: number, at: number): void => {
    state.luggage[person] = LUGGAGE.checkingOut;
    if (loadCart(person, leavingWithBags)) return;
    const desk = nearestReception(at, isStepFree(person), true);
    const hops = desk < 0 ? -1 : (routeField(person, desk).hops[at] ?? -1);
    if (hops > HEAVY_HOPS) onThought(person, 'heavy-bags', null);
  };

  // A desk shut, closed, out of reach or with too long a line is passed by for the gate.
  const checkOutStep = (person: number, at: number): number => {
    if (state.luggage[person] !== LUGGAGE.checkingOut) return BY_DAY;
    const desk = checkOutDesk(person, at);
    const onward = towardDesk(person, desk, at);
    if (onward !== BY_DAY) return onward;
    if (desk >= 0 && goals.venue[person] === desk) clearPartyGoal(goals, guests, person);
    state.luggage[person] = LUGGAGE.toGate;
    return BY_DAY;
  };

  // The next node, -1 once let in at the desk, or BY_DAY with no desk to go on to.
  const towardDesk = (person: number, desk: number, at: number): number => {
    const onward = desk < 0 ? -1 : (routeField(person, desk).next[at] ?? -1);
    if (onward >= 0 && onward !== at) return onward;
    return onward === at && arriveIfThere(person, at) ? -1 : BY_DAY;
  };

  // The party's desk once one of them has picked it, so they all check out at the same one.
  const checkOutDesk = (person: number, at: number): number => {
    const goal = goals.venue[person]!;
    if (goal !== NO_GOAL && isDesk(goal) && isOpen(goal)) return goal;
    const desk = nearestReception(at, isStepFree(person), true);
    if (desk < 0 || !isOpen(desk)) return -1;
    setPartyVenue(goals, guests, person, desk);
    return desk;
  };

  const roomPause = (person: number, node: number, next: number): Pause | null => {
    if (towardRoom(person, node) !== AT_DOOR) return null;
    const people = crowd();
    const lodging = lodgings[state.homeLodging[person]!]!;
    const heading = Math.atan2(lodging.x - people.x[person]!, lodging.z - people.z[person]!);
    if (next === LUGGAGE.checkingOut) pickUpBags(person, node);
    else {
      state.luggage[person] = next;
      parkCart(person, node, heading);
    }
    return { seconds: BAGS_SECONDS, heading, pose: RESTING.standing };
  };

  const arrivingPause = (person: number, node: number): Pause | null =>
    state.luggage[person] === LUGGAGE.toRoom && state.arriving[person] === 0
      ? roomPause(person, node, LUGGAGE.none)
      : null;

  const leavingPause = (person: number, node: number): Pause | null => {
    const stage = state.luggage[person];
    if (stage === LUGGAGE.fetching) return roomPause(person, node, LUGGAGE.checkingOut);
    return stage === LUGGAGE.toGate ? gatePause(person, node) : null;
  };

  // Turned round at the gate, to wave back at the resort they walked out of.
  const gatePause = (person: number, node: number): Pause | null => {
    const field = leavingFieldOf(isStepFree(person));
    if (field?.next[node] !== node) return null;
    state.luggage[person] = LUGGAGE.waved;
    const heading = (crowd().heading[person] ?? 0) + Math.PI;
    return { seconds: WAVE_SECONDS, heading, pose: DRAWN_POSE.wave };
  };

  const leaveThePlot = (person: number): void => {
    forgetPerson(person);
    parts.onLeave(person);
  };

  const forgetPerson = (person: number): void => {
    if (person < 0 || person >= goals.count) return;
    state.leaving[person] = 0;
    state.homeward[person] = 0;
    leaveHome(person);
    leaveVenue(state.occupancy, person);
    leaveStay(person);
    clearPartyGoal(goals, guests, person);
    state.errands.venue[person] = -1;
    state.errands.route[person] = null;
    state.errands.back[person] = 0;
    state.fetching[person] = -1;
    state.stayRoutes[person] = null;
    state.doorOf[person] = -1;
    state.arriving[person] = 0;
    state.luggage[person] = LUGGAGE.none;
    unloadCart(person);
  };

  // Least hops, ties to the lower index; only fields for receiving venues are swept.
  const nearestReception = (at: number, stepFree: boolean, skipShut = false): number => {
    let best = -1;
    let bestHops = Number.POSITIVE_INFINITY;
    for (let venue = 0; venue < venues.length; venue++) {
      if (!venues[venue]!.receives || (skipShut && isShut(venue))) continue;
      const field = stepFree ? stepFreeFieldFor(venue) : fieldFor(venue);
      const hops = field.hops[at] ?? -1;
      if (hops < 0 || hops >= bestHops) continue;
      best = venue;
      bestHops = hops;
    }
    return best;
  };

  // A guest who cannot reach a desk was already let in, and must not stand still for ever; nor
  // wait six hours at one under renovation.
  const sendToDesk = (person: number, at: number): boolean => {
    if (state.arriving[person] !== 1) return false;
    const reception = nearestReception(at, isStepFree(person), true);
    if (reception < 0) {
      state.arriving[person] = 0;
      return false;
    }
    setPartyVenue(goals, guests, person, reception);
    return true;
  };

  // Answers whether they went in on the spot. Tried at once only if they were not just turned
  // away, which would count a balk twice.
  const setGoal = (person: number, at: number, turnedAway: boolean): boolean => {
    if (sendToDesk(person, at)) return !turnedAway && arriveIfThere(person, at);
    decide(person, at);
    return false;
  };

  const isFree = (person: number): boolean =>
    person >= 0 &&
    person < goals.count &&
    state.asleep[person] === AT_HOME.away &&
    state.leaving[person] === 0 &&
    state.arriving[person] === 0 &&
    state.luggage[person] === LUGGAGE.none &&
    state.occupancy.state[person] === VISIT.away &&
    state.errands.venue[person] === -1;

  const dayStep = (person: number, at: number): number => {
    const hadGoal = goals.venue[person] !== NO_GOAL;
    if (arriveIfThere(person, at)) return -1;
    if (goals.venue[person] === NO_GOAL && setGoal(person, at, hadGoal)) return -1;

    const chosen = goals.venue[person]!;
    if (chosen === NO_GOAL || chosen >= venues.length) return -1;
    const onward = routeField(person, chosen).next[at] ?? -1;
    // Forgotten rather than retried at every arrival; they decide afresh at the next node.
    if (onward < 0) {
      clearPartyGoal(goals, guests, person);
      return -1;
    }
    return onward;
  };

  // The one place an out-of-range person index is turned away; later code indexes columns.
  const nightStep = (person: number, at: number): number => {
    if (person < 0 || person >= goals.count) return -1;
    if (state.asleep[person] !== AT_HOME.away) return -1;
    state.homeward[person] = 0;
    if (!homeTime(guests.party[person]!, parts.tickOfDay())) return BY_DAY;
    return homewardStep(person, at);
  };

  // Only a building standing where it stood: one moved or turned has other doors and places.
  // The beach is left out, as its pitches and loungers are renumbered under whoever stays there.
  const carryOver = (before: Before): void => {
    const venueAfter = venuesAfter(before.venues, venues);
    for (let person = 0; person < guests.count; person++) carryInside(before, person, venueAfter);
    for (const [old, queue] of before.state.occupancy.queues.entries()) {
      const venue = venueAfter[old]!;
      for (const person of queue) carryWaiting(before, person, old, venue);
    }
    for (let person = 0; person < guests.count; person++) {
      if (before.state.asleep[person] !== AT_HOME.away) carrySleeper(before, person);
    }
  };

  // Not somebody fetching from the beach: the pitch they would go back to is not carried.
  const carryInside = (before: Before, person: number, venueAfter: readonly number[]): void => {
    const { occupancy: was, fetching } = before.state;
    if (was.state[person] !== VISIT.inside || fetching[person]! >= 0) return;
    const old = was.at[person]!;
    const venue = venueAfter[old]!;
    if (venue < 0 || !findWayOut(before, person, old, venue)) return;
    const { occupancy } = state;
    occupancy.state[person] = VISIT.inside;
    occupancy.at[person] = venue;
    occupancy.until[person] = was.until[person]!;
    occupancy.inside[venue]! += 1;
  };

  // Stood again: the line may be laid elsewhere on the new graph.
  const carryWaiting = (before: Before, person: number, old: number, venue: number): void => {
    if (venue < 0 || before.state.fetching[person]! >= 0) return;
    if (!findWayOut(before, person, old, venue)) return;
    const queue = state.occupancy.queues[venue]!;
    state.occupancy.state[person] = VISIT.waiting;
    state.occupancy.at[person] = venue;
    state.occupancy.slot[person] = queue.length;
    queue.push(person);
    fieldFor(venue);
    stand(person, venue, state.doorOf[person]!, true);
  };

  const carrySleeper = (before: Before, person: number): void => {
    const lodging = state.homeLodging[person]!;
    const was = before.lodgings[before.state.homeLodging[person]!];
    const declared = lodgings[lodging];
    if (!was || !declared || was.key !== declared.key || !sameFootprint(was, declared)) return;
    const door = nearestNode(network, doorsFor(declared, routes.index).nodes, before, person);
    if (door < 0) return;
    state.doorOf[person] = door;
    state.asleep[person] = before.state.asleep[person]!;
    state.homeCount++;
    if (state.asleep[person] === AT_HOME.asleep) state.asleepCount++;
    state.homeward[person] = before.state.homeward[person]!;
  };

  // The way they will leave by, on the new graph: the door nearest the old one, or the route
  // over the sand that ends nearest where the old one did. False when there is none.
  const findWayOut = (before: Before, person: number, old: number, venue: number): boolean => {
    if (before.state.doorOf[person]! >= 0) {
      const door = nearestNode(
        network,
        doorsFor(venues[venue]!, routes.index, network).nodes,
        before,
        person,
      );
      state.doorOf[person] = door;
      return door >= 0;
    }
    const route =
      before.state.errands.venue[person] === old ? before.state.errands.route[person] : null;
    const end = route?.waypoints.at(-1);
    if (!end) return false;
    fieldFor(venue);
    let best: SandRoute | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const candidate of caches.sandRoutes[venue] ?? []) {
      const door = candidate.waypoints.at(-1)!;
      const distance = Math.hypot(door.x - end.x, door.z - end.z);
      if (distance < bestDistance) {
        best = candidate;
        bestDistance = distance;
      }
    }
    if (!best) return false;
    state.errands.venue[person] = venue;
    state.errands.route[person] = best;
    // Past the last waypoint, as reaching the door left them.
    state.errands.leg[person] = best.waypoints.length;
    state.errands.back[person] = 0;
    return true;
  };

  return {
    step(person, at) {
      if (at === ON_SAND) return alongTheSand(person);
      backOffTheSand(person);
      const away = leavingStep(person, at);
      if (away !== BY_DAY) return away;
      const settling = settlingStep(person, at);
      if (settling !== BY_DAY) return settling;
      const night = nightStep(person, at);
      if (night !== BY_DAY) return night;
      return dayStep(person, at);
    },

    offTheSand(person) {
      if (person < 0 || person >= goals.count || state.asleep[person] !== AT_HOME.away)
        return false;
      return dueHome(person);
    },

    sendHome(person) {
      if (person < 0 || person >= goals.count || state.leaving[person] === 1) return;
      state.leaving[person] = 1;
      // Bags never taken to the room are still in hand.
      const unpacked = state.luggage[person] !== LUGGAGE.toRoom;
      state.luggage[person] = unpacked ? LUGGAGE.fetching : LUGGAGE.checkingOut;
      clearPartyGoal(goals, guests, person);
      if (state.asleep[person] !== AT_HOME.away) getUp(person);
    },

    turnOut(venue) {
      if (venue < 0 || venue >= venues.length) return;
      const { label } = venues[venue]!;
      const { occupancy } = state;
      for (let person = 0; person < guests.count; person++) {
        if (occupancy.state[person] !== VISIT.away && occupancy.at[person] === venue) {
          leaveVenue(occupancy, person);
          goOut(person, venue);
          onThought(person, 'renovating', label);
        } else if (goals.venue[person] === venue && state.errands.venue[person] !== venue) {
          // Over the sand they are on a route of its own, and are turned away at the door.
          clearPartyGoal(goals, guests, person);
        }
      }
    },

    admit(person, node) {
      if (person < 0 || person >= goals.count) return;
      forgetPerson(person);
      state.arriving[person] = 1;
      state.luggage[person] = LUGGAGE.toRoom;
      // The body was somebody else's, or nobody's, so the bed it walked to is not theirs.
      const home = homeOf(guests, person);
      state.homeLodging[person] = home ? lodgingFor(lodgings, home.key) : -1;
      const people = crowd();
      const gate = network.nodes[node];
      // Stood at the gate first, or a body dealt on an empty plot walks in from the origin.
      if (gate) holdAt(people, person, gate.x, gate.y, gate.z, people.heading[person] ?? 0);
      putOnPlot(people, person, node);
    },

    forget(person) {
      forgetPerson(person);
    },

    get arrivalNode() {
      return gateNodesOf()[0] ?? -1;
    },

    get receptionReachable() {
      const gate = gateNodesOf()[0];
      return gate !== undefined && nearestReception(gate, false) >= 0;
    },

    isArriving(person) {
      return state.arriving[person] === 1;
    },

    isLeaving(person) {
      return state.leaving[person] === 1;
    },

    luggageOf(person) {
      return LUGGAGE_STAGES[state.luggage[person] ?? LUGGAGE.none] ?? null;
    },

    get parkedCarts() {
      return carts.parked;
    },

    freeCartsAt(cartStand) {
      return carts.freeAt(cartStand);
    },

    cartOf(person) {
      const cart = state.cart[person];
      if (cart === CART.pushing) return 'pushing';
      return cart === CART.loaded ? 'loaded' : null;
    },

    pauseAt(person, node) {
      if (person < 0 || person >= goals.count || node < 0) return null;
      return state.leaving[person] === 1 ? leavingPause(person, node) : arrivingPause(person, node);
    },

    isFree(person) {
      return isFree(person);
    },

    invite(person, venue) {
      if (venue >= 0 && venue === beachIndex() && inviteInPlace(person, venue)) return true;
      if (!isFree(person) || venue < 0 || venue >= venues.length) return false;
      state.homeward[person] = 0;
      setPartyVenue(goals, guests, person, venue);
      return true;
    },

    callOffTheSand(person) {
      const beach = beachIndex();
      if (beach < 0 || person < 0 || person >= goals.count) return;
      for (const member of partyOf(guests, person)) {
        if (!restingOnBeach(member, beach) || watching(member)) continue;
        state.occupancy.until[member] = Math.min(state.occupancy.until[member]!, now);
      }
    },

    tick(at) {
      now = at;
      carts.collect(at);
      const swept = sweepOccupancy(
        state.occupancy,
        roomOf,
        (venue, person) => (venues[venue] ? dwellFor(person, venue) : 1),
        at,
      );
      for (let each = 0; each < swept.left.length; each++) {
        leave(swept.left[each]!, swept.leftFrom[each]!);
      }
      for (const person of swept.admitted) {
        stand(person, state.occupancy.at[person]!, state.doorOf[person]!, false);
      }
      for (const person of swept.moved) {
        stand(person, state.occupancy.at[person]!, state.doorOf[person]!, true);
      }
      if (state.homeCount > 0) passTheNight(at % TICKS_PER_DAY);
      callInForBed(at % TICKS_PER_DAY);
      sendOnErrands();
    },

    relabel(renamed) {
      const next = withBeach(renamed, network);
      const same =
        next.length === venues.length && next.every((venue, at) => venue.key === venues[at]!.key);
      if (!same) throw new Error('relabel was handed a different venue list; rebuild instead');
      venues = next;
    },

    rebuild(nextVenues, nextLodgings, nextGateways, nextNetwork) {
      const before: Before = { venues, lodgings, network, state };
      venues = withBeach(nextVenues, nextNetwork);
      lodgings = nextLodgings;
      gateways = nextGateways;
      network = nextNetwork;
      routes = createVenueRoutes(nextNetwork, venues, nextLodgings);
      caches = cachesFor(venues);
      // Leavers are re-sent on the next day's pass; their node indices mean nothing now.
      state = createRouterState(guests.count, guests.parties.length, venues.length);
      // Kept across a rebuild: it is a fact about the guest, not about the graph. The bags still
      // to go to the room are too; a leaver is re-sent, and fetches them again.
      state.arriving.set(before.state.arriving);
      for (let person = 0; person < guests.count; person++) {
        if (before.state.luggage[person] !== LUGGAGE.toRoom) continue;
        state.luggage[person] = LUGGAGE.toRoom;
        state.cart[person] = before.state.cart[person]!;
      }
      findHomes();
      clearAllGoals(goals);
      carryOver(before);
    },

    holds(person) {
      return (
        state.asleep[person] !== AT_HOME.away ||
        (state.occupancy.state[person] ?? VISIT.away) !== VISIT.away
      );
    },

    get fieldCount() {
      return routes.sweeps;
    },

    get asleepCount() {
      return state.asleepCount;
    },

    get homeCount() {
      return state.homeCount;
    },

    isAsleep(person) {
      return state.asleep[person] === AT_HOME.asleep;
    },

    awakeAtHome(person) {
      return state.asleep[person] === AT_HOME.awake ? state.homeLodging[person]! : -1;
    },

    isWaitingAt(person) {
      return state.occupancy.state[person] === VISIT.waiting;
    },

    venueIndexOf(person) {
      const visit = state.occupancy.state[person];
      return visit === undefined || visit === VISIT.away ? -1 : state.occupancy.at[person]!;
    },

    queuePlaceOf(person) {
      return state.occupancy.state[person] === VISIT.waiting ? state.occupancy.slot[person]! : -1;
    },

    homewardTo(person) {
      if (state.homeward[person] !== 1) return null;
      return lodgings[state.homeLodging[person]!] ?? null;
    },

    get occupancyTotals() {
      let inside = 0;
      let waiting = 0;
      for (let venue = 0; venue < venues.length; venue++) {
        inside += state.occupancy.inside[venue] ?? 0;
        waiting += queueLength(venue);
      }
      return { inside, waiting };
    },

    goalOf(person) {
      if (person < 0 || person >= goals.count) return null;
      if (state.fetching[person]! >= 0) return venues[state.fetching[person]!] ?? null;
      const goal = goals.venue[person]!;
      return goal === NO_GOAL ? null : (venues[goal] ?? null);
    },

    visitOf(person) {
      if (person < 0 || person >= state.occupancy.people) return null;
      const visit = state.occupancy.state[person];
      if (visit === VISIT.away) return null;
      const venue = venues[state.occupancy.at[person]!];
      if (!venue) return null;
      return { venue, waiting: visit === VISIT.waiting, place: state.occupancy.slot[person]! };
    },

    stayOf(person) {
      if (person < 0 || person >= goals.count) return null;
      if (state.fetching[person]! >= 0) return state.errands.back[person] === 1 ? 'arriving' : null;
      const venue = venues[state.errands.venue[person]!];
      if (!venue || !isBeach(venue)) return null;
      if (state.errands.back[person] === 1) return 'leaving';
      return isWaiting(crowd(), person) ? 'resting' : 'arriving';
    },

    walksTheSand(person) {
      if (person < 0 || person >= goals.count) return false;
      if (state.asleep[person] !== AT_HOME.away || state.leaving[person] === 1) return false;
      if (state.fetching[person]! >= 0) return true;
      const stay = this.stayOf(person);
      return stay === 'arriving' || stay === 'leaving';
    },

    restingUntil(person) {
      if (this.stayOf(person) !== 'resting' || watching(person)) return Number.NaN;
      return state.occupancy.until[person]!;
    },

    isSunbathing(person) {
      if (this.stayOf(person) !== 'resting' || crowd().seat[person]! >= 0) return false;
      return !shadedAt(parts.shade?.() ?? null, crowd().x[person]!, crowd().z[person]!);
    },

    occupantsAt: occupants,

    queuedAt: queueLength,

    occupancyOf(venueKey) {
      const venue = venues.findIndex((candidate) => candidate.key === venueKey);
      if (venue === -1) return null;
      return { inside: state.occupancy.inside[venue] ?? 0, waiting: queueLength(venue) };
    },

    // Built on demand: read once a day, but written on every arrival.
    dayBalks() {
      return tallyOf(venues, state.balkCount);
    },

    dayVisits() {
      return tallyOf(venues, state.visitCount);
    },

    forgetTheDay() {
      state.balkCount.fill(0);
      state.visitCount.fill(0);
    },

    snapshot() {
      return {
        ...snapshotRouterState(state),
        goals: snapshotGoals(goals),
        fieldsBuilt: caches.fields.flatMap((field, venue) => (field ? [venue] : [])),
        stepFreeFieldsBuilt: caches.stepFreeFields.flatMap((field, venue) =>
          field ? [venue] : [],
        ),
        now,
        random: random.state(),
      };
    },

    restore(snapshot) {
      if (!routerVenuesMatch(snapshot, venues.length)) {
        throw new Error(
          `The save was taken on ${snapshot.balkCount.length} venues, not ${venues.length}`,
        );
      }
      restoreFields(snapshot.fieldsBuilt, snapshot.stepFreeFieldsBuilt);
      restoreGoals(goals, snapshot.goals);
      state = restoreRouterState(snapshot);
      now = snapshot.now;
      random = resumeRandom(snapshot.random);
    },
  };
}

// Per venue before the rebuild, its index after, or -1 when it is not carried.
function venuesAfter(before: readonly Venue[], after: readonly Venue[]): readonly number[] {
  const byKey = new Map(after.map((venue, at) => [venue.key, at]));
  return before.map((venue) => {
    const at = byKey.get(venue.key) ?? -1;
    return at >= 0 && !isBeach(venue) && sameFootprint(venue, after[at]!) ? at : -1;
  });
}

type Footprint = Pick<Venue, 'tileX' | 'tileZ' | 'tilesX' | 'tilesZ'>;

const sameFootprint = (a: Footprint, b: Footprint): boolean =>
  a.tileX === b.tileX && a.tileZ === b.tileZ && a.tilesX === b.tilesX && a.tilesZ === b.tilesZ;

function nearestNode(
  network: WalkNetwork,
  candidates: readonly number[],
  before: Before,
  person: number,
): number {
  const was = before.network.nodes[before.state.doorOf[person]!];
  if (!was) return -1;
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const node = network.nodes[candidate]!;
    const distance = Math.hypot(node.x - was.x, node.z - was.z);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

function tallyOf(venues: readonly Venue[], counts: Int32Array): ReadonlyMap<string, number> {
  const tally = new Map<string, number>();
  for (let venue = 0; venue < venues.length; venue++) {
    const count = counts[venue] ?? 0;
    if (count > 0) tally.set(venues[venue]!.key, count);
  }
  return tally;
}

function longestSandLane(network: WalkNetwork, routes: readonly SandRoute[]): readonly QueueSpot[] {
  let best: readonly QueueSpot[] = [];
  const doors = new Set<string>();
  for (const route of routes) {
    const door = route.waypoints.at(-1)!;
    const key = `${door.x},${door.z}`;
    if (doors.has(key)) continue;
    doors.add(key);
    const lane = sandLaneFor(network, door, route.waypoints.at(-2) ?? network.nodes[route.gate]!);
    if (lane.length > best.length) best = lane;
  }
  return best;
}

// One lane per venue: a queue split between two doors would scatter its slots.
function longestLane(
  network: WalkNetwork,
  doors: readonly number[],
  venue: Venue,
): readonly QueueSpot[] {
  let best: readonly QueueSpot[] = [];
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const door of doors) {
    const lane = queueLaneFor(network, door, venue);
    const { x, z } = network.nodes[door]!;
    const distance = Math.hypot(x - venue.x, z - venue.z);
    if (lane.length < best.length) continue;
    if (lane.length === best.length && distance >= bestDistance) continue;
    best = lane;
    bestDistance = distance;
  }
  return best;
}

function cachesFor(venues: readonly Venue[]): GuestCaches {
  return {
    fields: venues.map(() => null),
    stepFreeFields: venues.map(() => null),
    lanes: venues.map(() => null),
    sandRoutes: venues.map(() => null),
    sandFields: venues.map(() => null),
    standsOnSand: new Int8Array(venues.length).fill(-1),
    salts: saltsFor(venues),
    cutOffField: null,
    leavingField: null,
    stepFreeLeaving: null,
    gateNodes: null,
  };
}

function saltsFor(venues: readonly Venue[]): Int32Array {
  const salts = new Int32Array(venues.length);
  for (const [index, venue] of venues.entries()) salts[index] = saltFor(venue.key);
  return salts;
}
