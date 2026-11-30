import type { TileRect } from '../../layout/domain/parkShapes';
import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import {
  holdAt,
  holdOnSeat,
  ON_SAND,
  releaseTo,
  walkSandTo,
  type Crowd,
} from '../../crowd/domain/crowd';
import { blockedAt } from '../../crowd/domain/sandGrid';
import { BEACH_SURFACE, type WalkNetwork } from '../../crowd/domain/walkNetwork';
import { createRandom, resumeRandom } from '../../layout/domain/random';
import { isBeach } from '../../layout/domain/shoreline';
import { beachVenueFor } from './beach';
import { brokenFirst, isBroken, repair, type Breakdowns } from './breakdowns';
import type { Depot } from './depots';
import { doorsFor } from './doors';
import { flowFieldFor, type FlowField } from './flowField';
import {
  inGardenHours,
  NEEDS_TENDING,
  tendAround,
  TEND_TICKS,
  untidiest,
  type Gardens,
  type Planting,
} from './gardens';
import { openNow } from './hours';
import type { Lodging } from './lodgings';
import { litterAt, mostLittered, PIECE, sweep, type Litter } from './litter';
import { sandRoutesFor, walkableOverSand, type SandPoint, type SandRoute } from './sandRoute';
import {
  FETCH_TICKS,
  hopsFrom,
  SERVE_TICKS,
  servedVenues,
  servingNodes,
  type Service,
} from './service';
import type { Staff } from './staff';
import { staffVenuesMatch, type StaffRouterSnapshot } from './staffRouterSnapshot';
import {
  cleanliness,
  dirtiest,
  NEEDS_CLEANING,
  scrub,
  SCRUB_PER_SPELL,
  type Upkeep,
} from './upkeep';
import { createVenueRoutes, SAND_ROUTE_TILES } from './venueRoutes';
import {
  createStaffClaims,
  createStaffRouterState,
  restoreStaffState,
  snapshotStaffState,
  type StaffRouterState,
} from './staffRouterState';
import { shelterOf, type Venue } from './venues';
import { isOpenIn, weatherEffect, type Weather, type WeatherEffect } from './weather';

// In ticks (simulated minutes), drawn either way so cleaners who set off together do not finish together for ever.
const SPELL_TICKS = { min: 15, max: 25 } as const;

// One room a spell, so a hotel after a busy morning is several spells, not one.
export const BEDS_PER_SPELL = 4;

// Four spells is a morning's round; a sweep needs no supplies, so it takes none.
export const SPELLS_PER_LOAD = 4;

// A quick stop at the shelves: the walk there and back is what a restock costs.
const RESTOCK_TICKS = { min: 5, max: 10 } as const;

// A sweep is a broom along one tile, shorter than scrubbing a venue.
const SWEEP_TICKS = { min: 4, max: 8 } as const;

// A show is an hour or two.
export const SHOW_TICKS = { min: 60, max: 120 } as const;

// About an hour: long enough that a breakdown is felt, short enough for one mechanic to see
// several in a day.
export const REPAIR_TICKS = { min: 30, max: 60 } as const;

// A lifeguard's spell never runs out: only the weather, the roster or an edit moves them.
const FOR_EVER = 0x7fffffff;

// Tasks are few, so a handful of fields covers them; a map that grows for a week is a leak.
const MAX_NODE_FIELDS = 64;

// A plot in pieces could otherwise sweep a field per littered tile on every step.
const MAX_TILE_TRIES = 8;

// A cleaner on the sand moves on to littered sand this many tiles away rather than walking back
// to the paving between tiles, and the others leave that patch to them: a tideline is one round.
const SAND_ROUND_TILES = 4;

const tileCentre = (grid: Pick<Litter, 'tilesX'>, tile: number): SandPoint => ({
  x: ((tile % grid.tilesX) + 0.5) * TILE_VOXELS,
  z: (Math.floor(tile / grid.tilesX) + 0.5) * TILE_VOXELS,
});

// Nearest first, ties to the lower index, so two runs of the same round agree.
function tilesAround(
  grid: Pick<Litter, 'tilesX' | 'tilesZ'>,
  centre: number,
  reach: number,
): readonly number[] {
  const centreX = centre % grid.tilesX;
  const centreZ = Math.floor(centre / grid.tilesX);
  const around: { readonly tile: number; readonly distance: number }[] = [];
  for (
    let tileZ = Math.max(0, centreZ - reach);
    tileZ <= Math.min(grid.tilesZ - 1, centreZ + reach);
    tileZ++
  ) {
    for (
      let tileX = Math.max(0, centreX - reach);
      tileX <= Math.min(grid.tilesX - 1, centreX + reach);
      tileX++
    ) {
      around.push({
        tile: tileZ * grid.tilesX + tileX,
        distance: Math.hypot(tileX - centreX, tileZ - centreZ),
      });
    }
  }
  return around
    .toSorted((a, b) => a.distance - b.distance || a.tile - b.tile)
    .map((each) => each.tile);
}

// The seat is inside the tower's own footprint, which the sand grid blocks, so the leg ends on
// open sand beside it and the last step is the ladder.
const FOOT_REACH = [0.75, 1.25].map((tiles) => tiles * TILE_VOXELS);

const COMPASS = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;

const NOBODY = -1;

const NOON = 12 * 60;

// Where a waiter is in a round: a stand at the bar between rounds is a wait, not a round.
const ROUND = { none: 0, fetch: 1, serve: 2, wait: 3 } as const;

// A waiter with nothing to carry stands at the bar this long before looking again, held rather
// than wandering: a wander draws from the staff crowd's stream, which every other body shares.
const WAIT_TICKS = 10;

export const STAFF_TASK_KINDS = [
  'off',
  'idle',
  'venue',
  'room',
  'sweep',
  'restock',
  'tower',
  'fetch',
  'serve',
  'tend',
  'home',
] as const;

export type StaffTaskKind = (typeof STAFF_TASK_KINDS)[number];

// Mutable so a caller asking every frame can hand the same one back. An index is -1 where the
// task has none: a venue, a room's lodging, a litter tile, a tower's seat, a depot restocked in,
// a bed or hedge tended.
export interface StaffTask {
  kind: StaffTaskKind;
  venue: number;
  lodging: number;
  tile: number;
  planting: number;
  seat: number;
  depot: number;
  // At it rather than on the way there.
  working: boolean;
  // Spells left in a cleaner's cart.
  load: number;
  // Sent there by an order rather than by their own choice.
  ordered: boolean;
}

export const createStaffTask = (): StaffTask => ({
  kind: 'off',
  venue: -1,
  lodging: -1,
  tile: -1,
  planting: -1,
  seat: -1,
  depot: -1,
  working: false,
  load: 0,
  ordered: false,
});

export type OrderRole = 'mechanic' | 'cleaner' | 'gardener';

export type OrderTarget =
  | { readonly venue: number }
  | { readonly tile: number }
  | { readonly planting: number };

// A tile is an index into the litter grid, tileZ * tilesX + tileX, and a planting one into the
// gardens. Reserved for the nearest free worker until they step, taken once they have claimed it.
export interface Order {
  readonly role: OrderRole;
  readonly venue: number;
  readonly tile: number;
  readonly planting: number;
  readonly worker: number;
  readonly taken: boolean;
}

// A handful is all a player gives at once; more would be a second job queue.
const MAX_ORDERS = 8;

export interface StaffRouter {
  step(worker: number, at: number): number;
  tick(now: number): void;
  rebuild(
    venues: readonly Venue[],
    network: WalkNetwork,
    lodgings?: readonly Lodging[],
    depots?: readonly Depot[],
  ): void;
  clockOn(worker: number): void;
  // Idempotent: a shift change lists a worker still walking home as leaving on every edit.
  clockOff(worker: number): void;
  atWork(worker: number): Venue | null;
  // A read for the HUD: what the worker is doing, without changing what they will do.
  taskOf(worker: number, into?: StaffTask): StaffTask;
  performingAt(venue: number): boolean;
  watching(venue: number): boolean;
  readonly watchingBeach: boolean;
  // A lifeguard is sat there or on the way: water somebody is coming to is not a gap to report.
  guarded(venue: number): boolean;
  readonly beachGuarded: boolean;
  readonly workingCount: number;
  snapshot(): StaffRouterSnapshot;
  // Onto a router built on the venues and network the snapshot was taken on; throws otherwise.
  restore(snapshot: StaffRouterSnapshot): void;
  // False when it cannot be given: nothing to do there, already ordered, or too many open.
  order(role: OrderRole, target: OrderTarget): boolean;
  // The same array until an order is given, taken or ended, so a caller can compare it.
  ordersOf(): readonly Order[];
}

export function createStaffRouter(parts: {
  readonly staff: Staff;
  readonly venues: readonly Venue[];
  readonly network: WalkNetwork;
  readonly upkeep: () => Upkeep;
  // Late-bound: it is built with this router.
  readonly crowd: () => Crowd;
  // A venue the rain has shut gets no cleaner; it is scrubbed when it reopens.
  readonly weather?: () => Weather;
  // Omitted, it is always noon, inside any sensible opening hours.
  readonly tickOfDay?: () => number;
  // Late-bound for the reason upkeep is. Omitted, nothing is ever broken.
  readonly breakdowns?: () => Breakdowns;
  // Late-bound: the roster follows the plot. Omitted, everybody is on duty.
  readonly duty?: () => Uint8Array;
  // Late-bound for the reason upkeep is. Omitted, nothing is ever swept.
  readonly litter?: () => Litter;
  // Where litter can lie: the land owned. Undefined, or omitted, the whole grid is looked over.
  readonly litterWindow?: () => TileRect | undefined;
  // Guests inside a venue, from the guests' router. Omitted, every stage and pool is as busy.
  readonly occupants?: (venue: number) => number;
  // Omitted, no lodging is ever made up.
  readonly lodgings?: readonly Lodging[];
  // Late-bound: the beds live on the guests, which a load replaces in place.
  readonly beds?: () => {
    readonly unmadeAt: (lodging: number) => number;
    readonly make: (lodging: number, most: number) => void;
  };
  // Omitted, and with no supply node, a cleaner restocks where they stand.
  readonly depots?: readonly Depot[];
  // Late-bound: the entrance moves with an edit. Where supplies come in with no depot.
  readonly supplyNode?: () => number;
  // Omitted, a worker let go walks home and stays on the plot.
  readonly onClockedOff?: (worker: number) => void;
  // A stage with an event coming up gets no spontaneous show, and an event an animator hosts
  // is worked until it ends. Omitted, nothing is ever booked.
  readonly booked?: (venue: number) => boolean;
  readonly hosting?: () => readonly { readonly venue: number; readonly until: number }[];
  // Under renovation or still going up: no show and no watch, and a lifeguard there waits at the
  // door. Omitted, nothing ever is.
  readonly shut?: (venue: number) => boolean;
  // Late-bound to the guests' router, whose list has the beach one past the resort's venues.
  // Omitted, nobody is ever served.
  readonly serving?: {
    readonly thirstyAt: (venue: number) => number;
    readonly serve: (venue: number, bar: number) => void;
  };
  // Late-bound: an edit and a load replace the gardens. Omitted, nothing ever needs tending.
  readonly gardens?: () => Gardens;
  // Seeded so a bench run replays the same scene.
  readonly seed: number;
}): StaffRouter {
  const { staff } = parts;
  let random = createRandom(parts.seed);
  const weatherNow = parts.weather ?? ((): Weather => 'clear');
  const tickOfDay = parts.tickOfDay ?? ((): number => NOON);
  const isOnDuty = (worker: number): boolean => (parts.duty?.()[worker] ?? 1) === 1;
  const isBrokenDown = (venue: number): boolean => {
    const breakdowns = parts.breakdowns?.();
    return breakdowns !== undefined && isBroken(breakdowns, venue);
  };
  const isShut = (venue: number): boolean => parts.shut?.(venue) === true;
  const isUsable = (venue: number): boolean => !isBrokenDown(venue) && !isShut(venue);

  let venues = parts.venues;
  let network = parts.network;
  let lodgings = parts.lodgings ?? [];
  let depots = parts.depots ?? [];
  let routes = createVenueRoutes(network, venues, lodgings);
  let caches = staffCachesFor(venues);
  // Neither is destructured outside one function body: a rebuild or a restore replaces them whole.
  let claims = createStaffClaims(venues.length, lodgings.length, 0);
  let state = createStaffRouterState(staff.count, SPELLS_PER_LOAD);
  let workingCount = 0;
  let now = 0;
  // The list the planting indices in the state and the orders are into, which an edit replaces.
  // Read on first use: the router is built before the resort that holds the gardens.
  let plantingsHeld: readonly Planting[] | null = null;
  const plantingsNow = (): readonly Planting[] =>
    (plantingsHeld ??= parts.gardens?.().plantings ?? []);

  const ticksIn = (range: { readonly min: number; readonly max: number }): number =>
    range.min + Math.round(random() * (range.max - range.min));

  // A venue whose doors reach no paving sweeps to -1 throughout, which is how pick passes over it.
  const fieldFor = (venue: number): FlowField =>
    (caches.fields[venue] ??= flowFieldFor(network, doorsFor(venues[venue]!, routes.index).nodes));

  const claimsOf = (worker: number): Int32Array => {
    const role = staff.role[worker];
    if (role === 'animator') return claims.showBy;
    if (role === 'mechanic') return claims.repairBy;
    return role === 'lifeguard' ? claims.watchedBy : claims.claimedBy;
  };

  const claim = (worker: number, venue: number): number => {
    if (venue < 0) return NOBODY;
    claimsOf(worker)[venue] = worker;
    state.assigned[worker] = venue;
    return venue;
  };

  // Dirtiest first, so an unreachable venue is swept once instead of every venue being swept per worker.
  const pick = (worker: number, at: number): number => {
    const passedOver = new Set<number>();
    for (let attempt = 0; attempt < venues.length; attempt++) {
      const effect = weatherEffect(weatherNow());
      const venue = dirtiest(
        parts.upkeep(),
        (each) =>
          claims.claimedBy[each] === NOBODY &&
          !passedOver.has(each) &&
          !isBrokenDown(each) &&
          // Hours are not asked: a club is best cleaned in the morning, while it is shut.
          isOpenIn(shelterOf(venues[each]!), effect),
        NEEDS_CLEANING,
      );
      if (venue < 0) return NOBODY;
      if (claimReachable(worker, venue, at)) return venue;
      passedOver.add(venue);
    }
    return NOBODY;
  };

  // The busiest first: a show or a watch is worth most where most guests are. Guests are counted
  // before the field is swept, so only a better candidate costs a sweep.
  const busiest = (
    at: number,
    eligible: (venue: number) => boolean,
    reaches: (venue: number) => boolean = (venue) => fieldFor(venue).next[at]! >= 0,
  ): number => {
    let best = NOBODY;
    let most = -1;
    for (let venue = 0; venue < venues.length; venue++) {
      if (!eligible(venue)) continue;
      const inside = parts.occupants?.(venue) ?? 0;
      if (inside <= most || !reaches(venue)) continue;
      best = venue;
      most = inside;
    }
    return best;
  };

  const stageFree = (venue: number, effect: WeatherEffect): boolean => {
    const place = venues[venue]!;
    return (
      (place.stage === true || place.dj === true) &&
      claims.showBy[venue] === NOBODY &&
      isUsable(venue) &&
      openNow(place, effect, tickOfDay()) &&
      !(parts.booked?.(venue) ?? false)
    );
  };

  const hostedUntil = (venue: number): number => {
    for (const show of parts.hosting?.() ?? []) if (show.venue === venue) return show.until;
    return -1;
  };

  const pickHosted = (worker: number, at: number): number => {
    for (const { venue } of parts.hosting?.() ?? []) {
      if (venue >= venues.length || claims.showBy[venue] !== NOBODY) continue;
      if (fieldFor(venue).next[at]! >= 0) return claim(worker, venue);
    }
    return NOBODY;
  };

  const audienceAt = (venue: number): boolean => (parts.occupants?.(venue) ?? 1) > 0;

  // The last stage only when nothing else is free, so a show moves round the plot. An empty room
  // gets none: a show played to nobody looks like a bug.
  const pickStage = (worker: number, at: number): number => {
    const effect = weatherEffect(weatherNow());
    const last = state.lastStage[worker]!;
    const free = (venue: number): boolean => stageFree(venue, effect) && audienceAt(venue);
    const elsewhere = busiest(at, (venue) => venue !== last && free(venue));
    if (elsewhere >= 0 || last < 0) return claim(worker, elsewhere);
    return claim(
      worker,
      busiest(at, (venue) => venue === last && free(venue)),
    );
  };

  // A booked show is played out whoever turns up; one the animator chose ends with its audience.
  const playingToNobody = (worker: number): boolean => {
    if (staff.role[worker] !== 'animator') return false;
    const venue = state.assigned[worker]!;
    return venue >= 0 && hostedUntil(venue) < 0 && !audienceAt(venue);
  };

  // Over the sand too, as water sports on the beach has no door on the paving. The water watched
  // before an edit comes first, or every edit would shuffle the lifeguards round the pools.
  const pickWater = (worker: number, at: number): number => {
    const effect = weatherEffect(weatherNow());
    const unwatched = (venue: number): boolean => {
      const place = venues[venue]!;
      return (
        place.bathing === true &&
        claims.watchedBy[venue] === NOBODY &&
        !isShut(venue) &&
        openNow(place, effect, tickOfDay())
      );
    };
    const reaches = (venue: number): boolean =>
      fieldFor(venue).next[at]! >= 0 || sandRouteTo(venue, at) !== undefined;
    const kept = state.keptWater[worker]!;
    state.keptWater[worker] = NOBODY;
    const venue =
      kept >= 0 && unwatched(kept) && reaches(kept) ? kept : busiest(at, unwatched, reaches);
    return venue >= 0 && claimReachable(worker, venue, at) ? venue : NOBODY;
  };

  // A beach building has no door on the paving, so a worker walks the last leg over the sand.
  const sandRouteTo = (venue: number, at: number): SandRoute | undefined =>
    routes.sandRoutesOf(venue).find((route) => nodeFieldFor(route.gate).next[at]! >= 0);

  // The paving when it reaches, so a venue with doors on both sides is not walked to over the sand.
  const claimReachable = (worker: number, venue: number, at: number): boolean => {
    if (fieldFor(venue).next[at]! >= 0) return claim(worker, venue) >= 0;
    const overSand = sandRouteTo(venue, at);
    if (!overSand) return false;
    state.legRoute[worker] = overSand;
    return claim(worker, venue) >= 0;
  };

  // Weather is no bar: a machine is mended under a roof or in the rain alike.
  const pickRepair = (worker: number, at: number): number => {
    const breakdowns = parts.breakdowns?.();
    if (!breakdowns) return NOBODY;
    const passedOver = new Set<number>();
    for (let attempt = 0; attempt < venues.length; attempt++) {
      const venue = brokenFirst(
        breakdowns,
        (each) => each < venues.length && claims.repairBy[each] === NOBODY && !passedOver.has(each),
      );
      if (venue < 0) return NOBODY;
      if (claimReachable(worker, venue, at)) return venue;
      passedOver.add(venue);
    }
    return NOBODY;
  };

  const standAt = (worker: number, node: number): void => {
    const people = parts.crowd();
    const at = network.nodes[node]!;
    holdAt(people, worker, at.x, at.y, at.z, people.heading[worker] ?? 0);
  };

  // The middle of the footprint, so somebody at work is under the roof rather than in the doorway.
  const standIn = (
    worker: number,
    place: { readonly x: number; readonly z: number },
    door: number,
  ): void => {
    const people = parts.crowd();
    holdAt(people, worker, place.x, network.nodes[door]!.y, place.z, people.heading[worker] ?? 0);
  };

  const standInside = (worker: number, venue: number, door: number): void =>
    standIn(worker, venues[venue]!, door);

  const spellFor = (worker: number): number => {
    const role = staff.role[worker];
    if (role === 'lifeguard') return FOR_EVER;
    if (role === 'mechanic') return now + ticksIn(REPAIR_TICKS);
    // Not drawn for a hosted show, so the stream is where it was whether or not one is booked.
    const hosted = role === 'animator' ? hostedUntil(state.assigned[worker]!) : -1;
    if (hosted >= 0) return Math.max(now + 1, hosted);
    return now + ticksIn(role === 'animator' ? SHOW_TICKS : SPELL_TICKS);
  };

  const roomFieldFor = (lodging: number): FlowField => routes.lodgingField(lodging, false);

  // The most unmade beds first: a bed that cannot be sold is worse than a dirty venue. Beds are
  // counted before the field is swept, so only a better candidate costs a sweep.
  const pickRoom = (worker: number, at: number): number => {
    const beds = parts.beds?.();
    if (!beds) return NOBODY;
    let best = NOBODY;
    let most = 0;
    for (let lodging = 0; lodging < lodgings.length; lodging++) {
      if (claims.roomBy[lodging] !== NOBODY) continue;
      const unmade = beds.unmadeAt(lodging);
      if (unmade <= most || roomFieldFor(lodging).next[at]! < 0) continue;
      best = lodging;
      most = unmade;
    }
    if (best >= 0) {
      claims.roomBy[best] = worker;
      state.roomOf[worker] = best;
    }
    return best;
  };

  const giveUpRoom = (worker: number): void => {
    const room = state.roomOf[worker]!;
    if (room >= 0 && claims.roomBy[room] === worker) claims.roomBy[room] = NOBODY;
    state.roomOf[worker] = NOBODY;
  };

  const setToMakeUp = (worker: number, room: number, door: number): void => {
    standIn(worker, lodgings[room]!, door);
    state.doorOf[worker] = door;
    state.until[worker] = now + ticksIn(SPELL_TICKS);
    state.working[worker] = 1;
    workingCount++;
  };

  const roomStep = (worker: number, at: number): number => {
    const room = state.roomOf[worker]!;
    const onward = roomFieldFor(room).next[at] ?? -1;
    if (onward < 0) {
      giveUpRoom(worker);
      return -1;
    }
    if (onward !== at) return onward;
    setToMakeUp(worker, room, at);
    return -1;
  };

  // Only a cleaner with nothing on hand looks for a room: one already sent somewhere sees it through.
  const roomFor = (worker: number, at: number): number => {
    if (state.roomOf[worker]! >= 0) return state.roomOf[worker]!;
    return state.assigned[worker]! < 0 && state.tileOf[worker]! < 0 ? pickRoom(worker, at) : NOBODY;
  };

  const setToWork = (worker: number, venue: number, door: number): void => {
    standInside(worker, venue, door);
    state.doorOf[worker] = door;
    state.until[worker] = spellFor(worker);
    state.working[worker] = 1;
    workingCount++;
  };

  // Sized to the litter grid on first use, which is not known until the resort is.
  const tileClaims = (litter: Litter): Int32Array => {
    if (claims.tileClaimedBy.length !== litter.level.length) {
      claims.tileClaimedBy = new Int32Array(litter.level.length).fill(NOBODY);
    }
    return claims.tileClaimedBy;
  };

  const nodeOnTile = (litter: Litter, tile: number): number =>
    routes.index.at(tile % litter.tilesX, Math.floor(tile / litter.tilesX))?.[0] ?? NOBODY;

  const nodeFieldFor = (node: number): FlowField => {
    const known = caches.nodeFields.get(node);
    if (known) return known;
    if (caches.nodeFields.size >= MAX_NODE_FIELDS) caches.nodeFields.clear();
    const field = flowFieldFor(network, [node]);
    caches.nodeFields.set(node, field);
    return field;
  };

  const depotFieldNow = (): FlowField | null => {
    if (caches.depotField !== undefined) return caches.depotField;
    caches.depotAtNode.clear();
    depots.forEach((depot, each) => {
      for (const node of doorsFor(depot, routes.index).nodes) {
        if (!caches.depotAtNode.has(node)) caches.depotAtNode.set(node, each);
      }
    });
    const nodes = [...caches.depotAtNode.keys()].toSorted((a, b) => a - b);
    caches.depotField = nodes.length > 0 ? flowFieldFor(network, nodes) : null;
    return caches.depotField;
  };

  // The entrance is asked afresh every time, as it moves with an edit that keeps this router.
  const supplyField = (): FlowField | null => {
    const depot = depotFieldNow();
    if (depot) return depot;
    const node = parts.supplyNode?.() ?? -1;
    return node >= 0 && node < network.nodes.length ? nodeFieldFor(node) : null;
  };

  const onTheBeach = (litter: Litter, tile: number): boolean =>
    network.beach !== null &&
    isBeach(network.beach.shore, tile % litter.tilesX, Math.floor(tile / litter.tilesX));

  // Sand has no node: a sweep there is a leg from a gate, as a beach building's is.
  const sandRouteToTile = (litter: Litter, tile: number, at: number): SandRoute | undefined => {
    if (!onTheBeach(litter, tile)) return undefined;
    let overSand = caches.tileSandRoutes.get(tile);
    if (!overSand) {
      const x = ((tile % litter.tilesX) + 0.5) * TILE_VOXELS;
      const z = (Math.floor(tile / litter.tilesX) + 0.5) * TILE_VOXELS;
      if (caches.tileSandRoutes.size >= MAX_NODE_FIELDS) caches.tileSandRoutes.clear();
      overSand = sandRoutesFor(network, feetOf({ x, z }), SAND_ROUTE_TILES);
      caches.tileSandRoutes.set(tile, overSand);
    }
    return overSand.find((route) => nodeFieldFor(route.gate).next[at]! >= 0);
  };

  const claimTile = (worker: number, litter: Litter, tile: number): void => {
    tileClaims(litter)[tile] = worker;
    state.tileOf[worker] = tile;
  };

  // The paving when the tile has a node, so a stair onto the sand is not swept from the beach.
  const claimReachableTile = (
    worker: number,
    at: number,
    litter: Litter,
    tile: number,
  ): boolean => {
    const node = nodeOnTile(litter, tile);
    if (node >= 0) {
      if (nodeFieldFor(node).next[at]! < 0) return false;
      claimTile(worker, litter, tile);
      return true;
    }
    const overSand = sandRouteToTile(litter, tile, at);
    if (!overSand) return false;
    claimTile(worker, litter, tile);
    state.legRoute[worker] = overSand;
    return true;
  };

  // Sand tiles other cleaners are sweeping, whose rounds will take in what lies near them. A tile
  // with a leg is a sand one: paving is walked to by the graph.
  const sandRoundsOf = (worker: number): readonly number[] => {
    const rounds: number[] = [];
    for (let other = 0; other < staff.count; other++) {
      const tile = state.tileOf[other]!;
      if (other !== worker && tile >= 0 && state.legRoute[other]) rounds.push(tile);
    }
    return rounds;
  };

  const withinRound = (litter: Litter, tile: number, rounds: readonly number[]): boolean =>
    rounds.some(
      (round) =>
        Math.abs((round % litter.tilesX) - (tile % litter.tilesX)) <= SAND_ROUND_TILES &&
        Math.abs(Math.floor(round / litter.tilesX) - Math.floor(tile / litter.tilesX)) <=
          SAND_ROUND_TILES,
    );

  const pickTile = (worker: number, at: number, litter: Litter): number => {
    const taken = tileClaims(litter);
    const passedOver = new Set<number>();
    const rounds = sandRoundsOf(worker);
    const onTheirSand = (tile: number): boolean =>
      nodeOnTile(litter, tile) < 0 && onTheBeach(litter, tile)
        ? !withinRound(litter, tile, rounds)
        : nodeOnTile(litter, tile) >= 0;
    for (let attempt = 0; attempt < MAX_TILE_TRIES; attempt++) {
      const tile = mostLittered(
        litter,
        (each) => taken[each] === NOBODY && !passedOver.has(each) && onTheirSand(each),
        PIECE,
        parts.litterWindow?.(),
      );
      if (tile < 0) return NOBODY;
      if (claimReachableTile(worker, at, litter, tile)) return tile;
      passedOver.add(tile);
    }
    return NOBODY;
  };

  const sweepableOnSand = (litter: Litter, tile: number): boolean =>
    litter.level[tile]! > 0 &&
    tileClaims(litter)[tile] === NOBODY &&
    nodeOnTile(litter, tile) < 0 &&
    onTheBeach(litter, tile);

  // Only over open sand in a straight line, so the round never needs a route of its own.
  const nextOnSand = (
    litter: Litter,
    swept: number,
    from: SandPoint,
  ): { readonly tile: number; readonly spot: SandPoint } | null => {
    for (const tile of tilesAround(litter, swept, SAND_ROUND_TILES)) {
      if (tile === swept || !sweepableOnSand(litter, tile)) continue;
      const spot = feetOf(tileCentre(litter, tile)).find((foot) =>
        walkableOverSand(network, from, foot),
      );
      if (spot) return { tile, spot };
    }
    return null;
  };

  // Keeps the gate the round began from, which is where the cleaner walks back to at the end.
  const moveOnOverSand = (
    worker: number,
    litter: Litter,
    swept: number,
    route: SandRoute,
  ): boolean => {
    if (!isOnDuty(worker) || state.goingHome[worker] === 1) return false;
    const from = route.waypoints.at(-1)!;
    const next = nextOnSand(litter, swept, from);
    if (!next) return false;
    claimTile(worker, litter, next.tile);
    const hop = Math.hypot(next.spot.x - from.x, next.spot.z - from.z);
    state.legRoute[worker] = {
      gate: route.gate,
      waypoints: [next.spot],
      length: route.length + hop,
    };
    return true;
  };

  // The leg too, or a cleaner called off a sand sweep would walk on to the beach for nothing.
  const giveUpTile = (worker: number): void => {
    const tile = state.tileOf[worker]!;
    if (tile < 0) return;
    if (claims.tileClaimedBy[tile] === worker) claims.tileClaimedBy[tile] = NOBODY;
    state.tileOf[worker] = NOBODY;
    state.legRoute[worker] = null;
  };

  const setToSweep = (worker: number, node: number): void => {
    standAt(worker, node);
    state.doorOf[worker] = node;
    state.until[worker] = now + ticksIn(SWEEP_TICKS);
    state.working[worker] = 1;
    workingCount++;
  };

  const stepToTile = (worker: number, at: number, litter: Litter): number => {
    const node = nodeOnTile(litter, state.tileOf[worker]!);
    const onward = node >= 0 ? (nodeFieldFor(node).next[at] ?? -1) : -1;
    if (onward < 0) {
      giveUpTile(worker);
      return -1;
    }
    if (onward !== at) return onward;
    setToSweep(worker, at);
    return -1;
  };

  // Without stopping, so an errand is not held up; a tile somebody has claimed is left to them,
  // or their walk there would end at nothing.
  const sweepInPassing = (at: number): void => {
    const litter = parts.litter?.();
    const node = network.nodes[at];
    if (!litter || !node || litterAt(litter, node.tileX, node.tileZ) <= 0) return;
    if (tileClaims(litter)[node.tileZ * litter.tilesX + node.tileX] !== NOBODY) return;
    sweep(litter, node.tileX, node.tileZ);
  };

  // Only once no venue wants a cleaner: a dirty venue is worse than a dirty path. A single
  // wrapper is still worth the walk to somebody with nothing else to do.
  const litterStep = (worker: number, at: number): number => {
    const litter = parts.litter?.();
    if (!litter) return -1;
    if (state.tileOf[worker]! < 0 && pickTile(worker, at, litter) < 0) return -1;
    return state.legRoute[worker] ? towardsTheSand(worker, at) : stepToTile(worker, at, litter);
  };

  const feetOf = (spot: SandPoint): readonly SandPoint[] => {
    const sand = network.sand;
    const open = (point: SandPoint): boolean => !sand || !blockedAt(sand, point.x, point.z);
    if (open(spot)) return [{ x: spot.x, z: spot.z }];
    for (const reach of FOOT_REACH) {
      const feet = COMPASS.map(([dx, dz]) => ({ x: spot.x + dx * reach, z: spot.z + dz * reach }));
      const clear = feet.filter(open);
      if (clear.length > 0) return clear;
    }
    return [];
  };

  const towerRoutesFor = (seat: number): readonly SandRoute[] => {
    let overSand = caches.towerRoutes.get(seat);
    if (!overSand) {
      overSand = sandRoutesFor(network, feetOf(network.seats[seat]!), SAND_ROUTE_TILES);
      caches.towerRoutes.set(seat, overSand);
    }
    return overSand;
  };

  const pickTower = (worker: number, at: number): number => {
    for (const seat of network.posts) {
      if (claims.towerBy.has(seat)) continue;
      const route = towerRoutesFor(seat).find((each) => nodeFieldFor(each.gate).next[at]! >= 0);
      if (!route) continue;
      claims.towerBy.set(seat, worker);
      state.towerOf[worker] = seat;
      state.legRoute[worker] = route;
      return seat;
    }
    return NOBODY;
  };

  const giveUpTower = (worker: number): void => {
    const seat = state.towerOf[worker]!;
    if (seat >= 0 && claims.towerBy.get(seat) === worker) claims.towerBy.delete(seat);
    state.towerOf[worker] = NOBODY;
    state.legRoute[worker] = null;
  };

  const climbTower = (worker: number, route: SandRoute): void => {
    if (!holdOnSeat(parts.crowd(), worker, state.towerOf[worker]!)) {
      giveUpTower(worker);
      return;
    }
    state.doorOf[worker] = route.gate;
    state.until[worker] = FOR_EVER;
    state.working[worker] = 1;
    workingCount++;
  };

  // Released to the gate when done, which walks them back off the sand as a lifeguard comes down.
  const workOnSand = (worker: number, route: SandRoute): void => {
    const people = parts.crowd();
    const place = venues[state.assigned[worker]!]!;
    holdAt(people, worker, place.x, BEACH_SURFACE, place.z, people.heading[worker] ?? 0);
    state.doorOf[worker] = route.gate;
    state.until[worker] = spellFor(worker);
    state.working[worker] = 1;
    workingCount++;
  };

  // Where the route ends, which feetOf may have moved off a blocked centre; the tile swept is
  // still the one claimed.
  const sweepOnSand = (worker: number, route: SandRoute): void => {
    const people = parts.crowd();
    const spot = route.waypoints.at(-1)!;
    holdAt(people, worker, spot.x, BEACH_SURFACE, spot.z, people.heading[worker] ?? 0);
    state.doorOf[worker] = route.gate;
    state.until[worker] = now + ticksIn(SWEEP_TICKS);
    state.working[worker] = 1;
    workingCount++;
  };

  const endOfLeg = (worker: number, route: SandRoute): void => {
    if (state.towerOf[worker]! >= 0) climbTower(worker, route);
    else if (state.tileOf[worker]! >= 0) sweepOnSand(worker, route);
    else workOnSand(worker, route);
  };

  // Acts on every call, or the crowd turns the lifeguard into a beach roamer at the end of a leg.
  const alongTheSand = (worker: number): number => {
    const route = state.legRoute[worker];
    if (!route || state.working[worker] === 1 || !isOnDuty(worker)) return -1;
    const leg = state.legOf[worker]! + 1;
    state.legOf[worker] = leg;
    const next = route.waypoints[leg];
    if (next) walkSandTo(parts.crowd(), worker, next.x, next.z);
    else endOfLeg(worker, route);
    return -1;
  };

  const towardsTheSand = (worker: number, at: number): number => {
    const route = state.legRoute[worker]!;
    const onward = nodeFieldFor(route.gate).next[at] ?? -1;
    if (onward < 0) {
      if (state.towerOf[worker]! >= 0) giveUpTower(worker);
      else if (state.tileOf[worker]! >= 0) giveUpTile(worker);
      else giveUp(worker);
      return -1;
    }
    if (onward !== at) return onward;
    state.legOf[worker] = -1;
    return alongTheSand(worker);
  };

  const giveUp = (worker: number): void => {
    const venue = state.assigned[worker]!;
    const held = claimsOf(worker);
    if (venue >= 0 && held[venue] === worker) held[venue] = NOBODY;
    state.assigned[worker] = NOBODY;
    state.legRoute[worker] = null;
  };

  const mend = (venue: number): void => {
    const breakdowns = parts.breakdowns?.();
    if (breakdowns) repair(breakdowns, venue);
  };

  const finishAtVenue = (worker: number): void => {
    const venue = state.assigned[worker]!;
    const role = staff.role[worker];
    if (role === 'cleaner') {
      scrub(parts.upkeep(), venue, SCRUB_PER_SPELL);
      spend(worker);
    }
    if (role === 'animator') state.lastStage[worker] = venue;
    if (role === 'mechanic') mend(venue);
    if (role === 'waiter') finishRound(worker);
    state.sheltering[worker] = 0;
    giveUp(worker);
  };

  const spend = (worker: number): void => {
    state.load[worker] = Math.max(0, state.load[worker]! - 1);
  };

  const finishWork = (worker: number): void => {
    if (state.restocking[worker] === 1) {
      state.restocking[worker] = 0;
      state.load[worker] = SPELLS_PER_LOAD;
      return;
    }
    const room = state.roomOf[worker]!;
    if (room >= 0) {
      parts.beds?.().make(room, BEDS_PER_SPELL);
      spend(worker);
      giveUpRoom(worker);
      return;
    }
    const tile = state.tileOf[worker]!;
    const litter = parts.litter?.();
    if (tile >= 0) {
      const route = state.legRoute[worker];
      if (litter) sweep(litter, tile % litter.tilesX, Math.floor(tile / litter.tilesX));
      giveUpTile(worker);
      if (litter && route) moveOnOverSand(worker, litter, tile, route);
      return;
    }
    if (!finishInTheOpen(worker)) finishAtVenue(worker);
  };

  // A watch from a tower or a bed tended is done where it was; false for anything else.
  const finishInTheOpen = (worker: number): boolean => {
    if (state.towerOf[worker]! >= 0) giveUpTower(worker);
    else if (state.plantingOf[worker]! >= 0) tendWhereStood(worker);
    else return false;
    return true;
  };

  const tendWhereStood = (worker: number): void => {
    const gardens = parts.gardens?.();
    const heldByOthers = (each: number): boolean =>
      (claims.plantingBy[each] ?? NOBODY) !== NOBODY && claims.plantingBy[each] !== worker;
    if (gardens) {
      tendAround(gardens, state.plantingOf[worker]!, state.doorOf[worker]!, heldByOthers);
    }
    giveUpPlanting(worker);
  };

  const finish = (worker: number): void => {
    doneWith(worker);
    finishWork(worker);
    state.working[worker] = 0;
    workingCount--;
    const door = state.doorOf[worker]!;
    state.doorOf[worker] = NOBODY;
    if (state.tileOf[worker]! >= 0 && state.legRoute[worker]) {
      state.legOf[worker] = -1;
      alongTheSand(worker);
      return;
    }
    if (door >= 0 && door < network.nodes.length) releaseTo(parts.crowd(), worker, door);
  };

  // A post on the sand is kept through a storm: nobody is in the water to leave for, and a walk
  // back over the sand every storm is a lot of motion for nothing. A pool is waited out at its door.
  const mindTheWeather = (worker: number, effect: WeatherEffect): void => {
    const venue = state.assigned[worker]!;
    if (state.towerOf[worker]! >= 0 || state.legRoute[worker] || venue < 0) return;
    const open = !isShut(venue) && openNow(venues[venue]!, effect, tickOfDay());
    if (open === (state.sheltering[worker] === 0)) return;
    const door = state.doorOf[worker]!;
    if (open) standInside(worker, venue, door);
    else standAt(worker, door);
    state.sheltering[worker] = open ? 0 : 1;
  };

  // A worker already sent to a tile sees it through before looking at venues again.
  const venueFor = (worker: number, at: number): number => {
    if (state.tileOf[worker]! >= 0) return NOBODY;
    return state.assigned[worker]! >= 0 ? state.assigned[worker]! : pick(worker, at);
  };

  const venueStep = (worker: number, at: number, venue: number): number => {
    const onward = fieldFor(venue).next[at] ?? -1;
    if (onward < 0) {
      giveUp(worker);
      return -1;
    }
    if (onward !== at) return onward;
    setToWork(worker, venue, at);
    return -1;
  };

  // A venue on the sand, chosen or ordered, has no door on the paving: the leg there is the
  // route set when it was claimed.
  const cleanerWork = (worker: number, at: number): number => {
    takeOrder(worker, at);
    if (roomFor(worker, at) >= 0) return roomStep(worker, at);
    const venue = venueFor(worker, at);
    if (venue < 0) return litterStep(worker, at);
    return state.legRoute[worker] ? towardsTheSand(worker, at) : venueStep(worker, at, venue);
  };

  const setToRestock = (worker: number, node: number): void => {
    const depot = caches.depotAtNode.get(node);
    if (depot === undefined) standAt(worker, node);
    else standIn(worker, depots[depot]!, node);
    state.doorOf[worker] = node;
    state.until[worker] = now + ticksIn(RESTOCK_TICKS);
    state.working[worker] = 1;
    state.restocking[worker] = 1;
    workingCount++;
  };

  // Nowhere to fetch from, or cut off from it, the cart is refilled on the spot: a cleaner who
  // cannot restock must not stand idle for ever.
  const restockStep = (worker: number, at: number): number => {
    const onward = supplyField()?.next[at] ?? -1;
    if (onward < 0) {
      state.load[worker] = SPELLS_PER_LOAD;
      return cleanerWork(worker, at);
    }
    if (onward !== at) return onward;
    setToRestock(worker, at);
    return -1;
  };

  // Only between tasks: one already sent somewhere sees it through, and a sweep needs no load.
  const cleanerStep = (worker: number, at: number): number => {
    sweepInPassing(at);
    const empty = state.load[worker] === 0;
    if (
      empty &&
      state.assigned[worker]! < 0 &&
      state.tileOf[worker]! < 0 &&
      state.roomOf[worker]! < 0
    ) {
      return restockStep(worker, at);
    }
    return cleanerWork(worker, at);
  };

  const dropTasks = (worker: number): void => {
    if (state.towerOf[worker]! >= 0) giveUpTower(worker);
    giveUpService(worker);
    giveUpPlanting(worker);
    giveUp(worker);
    giveUpTile(worker);
    giveUpRoom(worker);
  };

  const clockedOff = (worker: number): void => {
    state.goingHome[worker] = 0;
    parts.onClockedOff?.(worker);
  };

  // Tasks are dropped on the way, so a venue is not held for somebody who is not coming.
  const homeStep = (worker: number, at: number): number => {
    dropTasks(worker);
    const onward = supplyField()?.next[at] ?? -1;
    if (onward >= 0 && onward !== at) return onward;
    clockedOff(worker);
    return -1;
  };

  const animatorStep = (worker: number, at: number): number => {
    const hosted = state.assigned[worker]! >= 0 ? state.assigned[worker]! : pickHosted(worker, at);
    const venue = hosted >= 0 ? hosted : pickStage(worker, at);
    return venue < 0 ? -1 : venueStep(worker, at, venue);
  };

  // Nothing broken, a mechanic stands where they are: there is nowhere they are meant to wait yet.
  const mechanicStep = (worker: number, at: number): number => {
    takeOrder(worker, at);
    const venue = state.assigned[worker]! >= 0 ? state.assigned[worker]! : pickRepair(worker, at);
    if (venue < 0) return -1;
    return state.legRoute[worker] ? towardsTheSand(worker, at) : venueStep(worker, at, venue);
  };

  // The water inside the resort first; a tower only for a lifeguard with no pool left to watch.
  const lifeguardStep = (worker: number, at: number): number => {
    if (state.towerOf[worker]! >= 0) return towardsTheSand(worker, at);
    state.keptTower[worker] = 0;
    const venue = state.assigned[worker]! >= 0 ? state.assigned[worker]! : pickWater(worker, at);
    if (venue >= 0)
      return state.legRoute[worker] ? towardsTheSand(worker, at) : venueStep(worker, at, venue);
    return pickTower(worker, at) >= 0 ? towardsTheSand(worker, at) : -1;
  };

  // Null for anybody not on their way home. Taken back on before they got there, they work on
  // from wherever they are; the sand has no node to walk home from, so they leave from it.
  const leavingStep = (worker: number, at: number): number | null => {
    if (state.goingHome[worker] !== 1) return null;
    if (isOnDuty(worker)) {
      state.goingHome[worker] = 0;
      return null;
    }
    if (state.working[worker] === 1) return -1;
    if (at !== ON_SAND) return at < 0 ? -1 : homeStep(worker, at);
    dropTasks(worker);
    clockedOff(worker);
    return -1;
  };

  // The guests' list: the resort's venues and, where there is sand, the beach after them.
  const servedList = (): readonly Venue[] => {
    if (caches.beach === undefined) caches.beach = beachVenueFor(network);
    return caches.beach ? [...venues, caches.beach] : venues;
  };

  const servingField = (venue: number): FlowField => {
    if (venue < venues.length) return fieldFor(venue);
    caches.beachField ??= flowFieldFor(network, [...network.gates]);
    return caches.beachField;
  };

  const servedOpen = (list: readonly Venue[], venue: number): boolean => {
    const place = list[venue];
    if (!place || (venue < venues.length && !isUsable(venue))) return false;
    return openNow(place, weatherEffect(weatherNow()), tickOfDay());
  };

  // The venue with the most thirsty guests and nobody serving it, from a bar this waiter reaches.
  const pickService = (at: number): Service | null => {
    const serving = parts.serving;
    if (!serving) return null;
    const list = servedList();
    const hops = (bar: number, venue: number): number => {
      const key = bar * (list.length + 1) + venue;
      let known = caches.serviceHops.get(key);
      if (known === undefined) {
        known = hopsFrom(fieldFor(bar), servingNodes(list[venue]!, network, routes.index));
        caches.serviceHops.set(key, known);
      }
      return known;
    };
    let best: Service | null = null;
    let most = 0;
    for (const service of servedVenues(list, hops, (venue) => servedOpen(list, venue))) {
      if (claims.servedBy[service.venue] !== NOBODY) continue;
      const thirsty = serving.thirstyAt(service.venue);
      if (thirsty <= most || fieldFor(service.bar).next[at]! < 0) continue;
      best = service;
      most = thirsty;
    }
    return best;
  };

  const takeService = (worker: number, service: Service): void => {
    claims.servedBy[service.venue] = worker;
    state.servedOf[worker] = service.venue;
    state.barOf[worker] = service.bar;
    state.round[worker] = ROUND.fetch;
  };

  const giveUpService = (worker: number): void => {
    const venue = state.servedOf[worker]!;
    if (venue >= 0 && claims.servedBy[venue] === worker) claims.servedBy[venue] = NOBODY;
    state.servedOf[worker] = NOBODY;
    state.barOf[worker] = NOBODY;
    state.round[worker] = ROUND.none;
  };

  const holdFor = (worker: number, door: number, ticks: number): void => {
    standAt(worker, door);
    state.doorOf[worker] = door;
    state.until[worker] = now + ticks;
    state.working[worker] = 1;
    workingCount++;
  };

  // The nearest bar's door, closed or not: a waiter with nothing to carry waits where the
  // drinks come from.
  const nearestBar = (at: number): number => {
    let best = NOBODY;
    let fewest = -1;
    for (let venue = 0; venue < venues.length; venue++) {
      if (venues[venue]!.role !== 'drink') continue;
      const hops = fieldFor(venue).hops[at] ?? -1;
      if (hops >= 0 && (fewest < 0 || hops < fewest)) {
        best = venue;
        fewest = hops;
      }
    }
    return best;
  };

  const waitAtTheBar = (worker: number, at: number): number => {
    const bar = nearestBar(at);
    if (bar < 0) return -1;
    const onward = fieldFor(bar).next[at] ?? -1;
    if (onward >= 0 && onward !== at) return onward;
    state.round[worker] = ROUND.wait;
    holdFor(worker, at, WAIT_TICKS);
    return -1;
  };

  // The served venue shut while the tray was loaded, say for the rain, or the bar on the way.
  const serviceShut = (worker: number): boolean => {
    const list = servedList();
    const fetching = state.round[worker] === ROUND.fetch;
    return (
      !servedOpen(list, state.servedOf[worker]!) ||
      (fetching && !servedOpen(list, state.barOf[worker]!))
    );
  };

  // A round dropped on the way is no round: the waiter looks again from where they stand.
  const towardsService = (worker: number, at: number): number => {
    if (serviceShut(worker)) {
      giveUpService(worker);
      return waiterStep(worker, at);
    }
    const fetching = state.round[worker] === ROUND.fetch;
    const target = fetching ? state.barOf[worker]! : state.servedOf[worker]!;
    const onward = servingField(target).next[at] ?? -1;
    if (onward < 0) {
      giveUpService(worker);
      return -1;
    }
    if (onward !== at) return onward;
    holdFor(worker, at, fetching ? FETCH_TICKS : SERVE_TICKS);
    if (!fetching) parts.serving?.serve(target, state.barOf[worker]!);
    return -1;
  };

  function waiterStep(worker: number, at: number): number {
    if (state.round[worker] === ROUND.fetch || state.round[worker] === ROUND.serve) {
      return towardsService(worker, at);
    }
    const service = pickService(at);
    if (!service) return waitAtTheBar(worker, at);
    takeService(worker, service);
    return towardsService(worker, at);
  }

  // Loaded at the bar, the tray goes out; handed round, the round is over.
  const finishRound = (worker: number): void => {
    const round = state.round[worker];
    if (round === ROUND.fetch) state.round[worker] = ROUND.serve;
    else if (round === ROUND.serve) giveUpService(worker);
    else state.round[worker] = ROUND.none;
  };

  // Sized to the gardens on first use, as the tile claims are to the litter.
  const plantingClaims = (): Int32Array => {
    if (claims.plantingBy.length !== plantingsNow().length) {
      claims.plantingBy = new Int32Array(plantingsNow().length).fill(NOBODY);
    }
    return claims.plantingBy;
  };

  const plantingField = (planting: number): FlowField => {
    let field = caches.plantingFields.get(planting);
    if (!field) {
      if (caches.plantingFields.size >= MAX_NODE_FIELDS) caches.plantingFields.clear();
      field = flowFieldFor(network, plantingsNow()[planting]?.nodes ?? []);
      caches.plantingFields.set(planting, field);
    }
    return field;
  };

  const claimPlanting = (worker: number, planting: number): void => {
    plantingClaims()[planting] = worker;
    state.plantingOf[worker] = planting;
  };

  const claimReachablePlanting = (worker: number, at: number, planting: number): boolean => {
    if (planting >= plantingsNow().length || plantingField(planting).next[at]! < 0) return false;
    claimPlanting(worker, planting);
    return true;
  };

  const giveUpPlanting = (worker: number): void => {
    const planting = state.plantingOf[worker]!;
    if (planting < 0) return;
    if (claims.plantingBy[planting] === worker) claims.plantingBy[planting] = NOBODY;
    state.plantingOf[worker] = NOBODY;
  };

  const pickPlanting = (worker: number, at: number): number => {
    const gardens = parts.gardens?.();
    if (!gardens || gardens.plantings !== plantingsNow()) return NOBODY;
    const taken = plantingClaims();
    const node = network.nodes[at];
    const near = node ? { tileX: node.tileX, tileZ: node.tileZ } : null;
    const passedOver = new Set<number>();
    for (let attempt = 0; attempt < MAX_TILE_TRIES; attempt++) {
      const planting = untidiest(
        gardens,
        (each) => taken[each] === NOBODY && !passedOver.has(each),
        near,
      );
      if (planting < 0) return NOBODY;
      if (claimReachablePlanting(worker, at, planting)) return planting;
      passedOver.add(planting);
    }
    return NOBODY;
  };

  // Facing the bed or the hedge, from the paving beside it.
  const setToTend = (worker: number, node: number): void => {
    const people = parts.crowd();
    const at = network.nodes[node]!;
    const planting = plantingsNow()[state.plantingOf[worker]!]!;
    const dx = (planting.tileX + planting.tilesX / 2) * TILE_VOXELS - at.x;
    const dz = (planting.tileZ + planting.tilesZ / 2) * TILE_VOXELS - at.z;
    holdAt(people, worker, at.x, at.y, at.z, Math.atan2(dx, dz));
    state.doorOf[worker] = node;
    state.until[worker] = now + TEND_TICKS;
    state.working[worker] = 1;
    workingCount++;
  };

  const towardsPlanting = (worker: number, at: number): number => {
    const onward = plantingField(state.plantingOf[worker]!).next[at] ?? -1;
    if (onward < 0) {
      giveUpPlanting(worker);
      return -1;
    }
    if (onward !== at) return onward;
    setToTend(worker, at);
    return -1;
  };

  // Inside the staff house when there is one, out of the heat; held rather than wandering, for the
  // reason a waiter is held at the bar.
  const restInTheShade = (worker: number, at: number): number => {
    const onward = supplyField()?.next[at] ?? -1;
    if (onward >= 0 && onward !== at) return onward;
    const depot = caches.depotAtNode.get(at);
    if (depot === undefined) standAt(worker, at);
    else standIn(worker, depots[depot]!, at);
    state.doorOf[worker] = at;
    state.until[worker] = now + WAIT_TICKS;
    state.working[worker] = 1;
    workingCount++;
    return -1;
  };

  const isResting = (worker: number): boolean =>
    staff.role[worker] === 'gardener' && state.plantingOf[worker]! < 0;

  const orderWaiting = (worker: number): boolean =>
    orders.some(
      (order) =>
        order.role === 'gardener' && !order.taken && (order.worker < 0 || order.worker === worker),
    );

  // Without asking first, a gardener with nothing to do would step out of the staff house only to
  // go straight back in, every rest. The planting is not claimed: the step that follows does that.
  const workWaiting = (worker: number): boolean => {
    if (orderWaiting(worker)) return true;
    const gardens = parts.gardens?.();
    if (!gardens || gardens.plantings !== plantingsNow() || !inGardenHours(tickOfDay())) {
      return false;
    }
    const door = state.doorOf[worker]!;
    const node = network.nodes[door];
    if (!node) return true;
    const taken = plantingClaims();
    const reachable = (each: number): boolean =>
      taken[each] === NOBODY && plantingField(each).next[door]! >= 0;
    return untidiest(gardens, reachable, { tileX: node.tileX, tileZ: node.tileZ }) >= 0;
  };

  // A rest runs on while there is nothing to come out for.
  const restsOn = (worker: number): boolean => {
    if (!isResting(worker) || !isOnDuty(worker) || workWaiting(worker)) return false;
    state.until[worker] = now + WAIT_TICKS;
    return true;
  };

  // Let off duty mid-spell, they finish it: a half-scrubbed venue would keep its claim for ever.
  const tickAtWork = (worker: number, effect: WeatherEffect): void => {
    const due = now >= state.until[worker]!;
    if (due && restsOn(worker)) return;
    if (due || !isOnDuty(worker) || playingToNobody(worker)) finish(worker);
    else if (staff.role[worker] === 'lifeguard') mindTheWeather(worker, effect);
  };

  // An order is seen to whatever the hour: the player asked for it.
  const gardenerStep = (worker: number, at: number): number => {
    takeOrder(worker, at);
    if (state.plantingOf[worker]! >= 0) return towardsPlanting(worker, at);
    if (inGardenHours(tickOfDay()) && pickPlanting(worker, at) >= 0) {
      return towardsPlanting(worker, at);
    }
    return restInTheShade(worker, at);
  };

  const roleStep = (worker: number, at: number): number => {
    const role = staff.role[worker];
    if (role === 'lifeguard') return lifeguardStep(worker, at);
    if (role === 'animator') return animatorStep(worker, at);
    if (role === 'waiter') return waiterStep(worker, at);
    if (role === 'gardener') return gardenerStep(worker, at);
    return role === 'mechanic' ? mechanicStep(worker, at) : cleanerStep(worker, at);
  };

  // Every claim index follows from who is assigned or posted where.
  const reclaim = (): void => {
    const litter = parts.litter?.();
    claims = createStaffClaims(venues.length, lodgings.length, litter?.level.length ?? 0);
    for (let worker = 0; worker < staff.count; worker++) {
      const venue = state.assigned[worker]!;
      if (venue >= 0) claimsOf(worker)[venue] = worker;
      if (state.towerOf[worker]! >= 0) claims.towerBy.set(state.towerOf[worker]!, worker);
      if (state.tileOf[worker]! >= 0) claims.tileClaimedBy[state.tileOf[worker]!] = worker;
      if (state.roomOf[worker]! >= 0) claims.roomBy[state.roomOf[worker]!] = worker;
      if (state.servedOf[worker]! >= 0) claims.servedBy[state.servedOf[worker]!] = worker;
      reclaimPlanting(worker);
    }
    workingCount = state.working.reduce((total, each) => total + each, 0);
  };

  // A save taken on other gardens: the planting is let go, and tended by whoever comes next.
  const reclaimPlanting = (worker: number): void => {
    const planting = state.plantingOf[worker]!;
    if (planting >= plantingsNow().length) state.plantingOf[worker] = NOBODY;
    else if (planting >= 0) plantingClaims()[planting] = worker;
  };

  // An empty cart with nothing on hand is on its way to fetch more.
  const unclaimedKind = (worker: number): StaffTaskKind => {
    if (state.assigned[worker]! >= 0) return 'venue';
    const empty = staff.role[worker] === 'cleaner' && state.load[worker] === 0;
    return empty ? 'restock' : 'idle';
  };

  const claimedKind = (worker: number): StaffTaskKind => {
    if (state.round[worker] === ROUND.fetch) return 'fetch';
    if (state.round[worker] === ROUND.serve) return 'serve';
    if (state.restocking[worker] === 1) return 'restock';
    if (state.roomOf[worker]! >= 0) return 'room';
    if (state.tileOf[worker]! >= 0) return 'sweep';
    if (state.plantingOf[worker]! >= 0) return 'tend';
    return state.towerOf[worker]! >= 0 ? 'tower' : unclaimedKind(worker);
  };

  // Taken back on before reaching the door, a worker is no longer going home, whatever the flag
  // says until their next step.
  const kindOf = (worker: number): StaffTaskKind => {
    if (isOnDuty(worker)) return claimedKind(worker);
    return state.goingHome[worker] === 1 ? 'home' : 'off';
  };

  // The door map is filled lazily, and a restored router may not have filled it yet; the fill
  // is a cache, so it changes nothing the sim does.
  const depotOf = (worker: number): number => {
    if (state.restocking[worker] !== 1) return NOBODY;
    if (caches.depotField === undefined) depotFieldNow();
    return caches.depotAtNode.get(state.doorOf[worker]!) ?? NOBODY;
  };

  let orders: {
    role: OrderRole;
    venue: number;
    tile: number;
    planting: number;
    worker: number;
    taken: boolean;
  }[] = [];
  let published: readonly Order[] = [];
  const publish = (): void => {
    published = orders.map((each) => ({ ...each }));
  };

  type OpenOrder = (typeof orders)[number];

  const wantsTending = (planting: number): boolean =>
    (parts.gardens?.().tidiness[planting] ?? 1) < NEEDS_TENDING;

  const orderApplies = (order: OpenOrder): boolean => {
    if (order.planting >= 0) return wantsTending(order.planting);
    if (order.tile >= 0) {
      const litter = parts.litter?.();
      return litter !== undefined && (litter.level[order.tile] ?? 0) > 0;
    }
    if (order.venue >= venues.length) return false;
    if (order.role === 'mechanic') return isBrokenDown(order.venue);
    return cleanliness(parts.upkeep(), order.venue) < NEEDS_CLEANING;
  };

  // A walk to litter or a planting of their own choosing gives way to an order; a venue or a room
  // does not.
  const isSendable = (worker: number): boolean => {
    const kind = claimedKind(worker);
    const ownWalk = kind === 'sweep' || kind === 'tend';
    return kind === 'idle' || (ownWalk && state.working[worker] === 0 && !orderedTo(worker));
  };

  const isFree = (worker: number): boolean =>
    isOnDuty(worker) &&
    state.goingHome[worker] === 0 &&
    state.working[worker] === 0 &&
    isSendable(worker);

  // A tile on the sand is reached over it from a gate, as a beach building is.
  const tileHops = (tile: number, at: number): number => {
    const litter = parts.litter?.();
    if (!litter) return NOBODY;
    const node = nodeOnTile(litter, tile);
    if (node >= 0) return nodeFieldFor(node).hops[at] ?? NOBODY;
    const route = sandRouteToTile(litter, tile, at);
    return route ? nodeFieldFor(route.gate).hops[at]! + route.waypoints.length : NOBODY;
  };

  // A building with no door on the paving is reached over the sand from a gate, whoever is sent.
  const venueHops = (venue: number, at: number): number => {
    const paved = fieldFor(venue).hops[at] ?? NOBODY;
    if (paved >= 0) return paved;
    const route = sandRouteTo(venue, at);
    return route ? nodeFieldFor(route.gate).hops[at]! + route.waypoints.length : NOBODY;
  };

  const plantingHops = (planting: number, at: number): number =>
    planting < plantingsNow().length ? (plantingField(planting).hops[at] ?? NOBODY) : NOBODY;

  // -1 for a target that cannot be reached from the node.
  const orderHops = (order: OpenOrder, at: number): number => {
    if (order.planting >= 0) return plantingHops(order.planting, at);
    return order.venue >= 0 ? venueHops(order.venue, at) : tileHops(order.tile, at);
  };

  // Hops from where the worker is walking to; -1 for anybody off the paving or cut off from it.
  const hopsTo = (order: OpenOrder, worker: number): number => {
    const at = parts.crowd().node[worker] ?? NOBODY;
    if (at < 0 || at >= network.nodes.length) return NOBODY;
    return orderHops(order, at);
  };

  const nearestFor = (order: OpenOrder): number => {
    let best = NOBODY;
    for (let worker = 0; worker < staff.count; worker++) {
      if (staff.role[worker] !== order.role || !isFree(worker)) continue;
      const hops = hopsTo(order, worker);
      if (hops >= 0 && (best < 0 || hops < hopsTo(order, best))) best = worker;
    }
    return best;
  };

  const holderOf = (order: OpenOrder): number => {
    if (order.planting >= 0) return plantingClaims()[order.planting] ?? NOBODY;
    if (order.tile >= 0) return claims.tileClaimedBy[order.tile] ?? NOBODY;
    return (order.role === 'mechanic' ? claims.repairBy : claims.claimedBy)[order.venue] ?? NOBODY;
  };

  const holds = (worker: number, order: OpenOrder): boolean => {
    if (order.planting >= 0) return state.plantingOf[worker] === order.planting;
    return order.tile >= 0
      ? state.tileOf[worker] === order.tile
      : state.assigned[worker] === order.venue;
  };

  // Somebody already on their way there serves the order; nobody is sent after them.
  const attachOrReserve = (order: OpenOrder): void => {
    const holder = holderOf(order);
    if (holder >= 0 && staff.role[holder] === order.role) {
      order.worker = holder;
      order.taken = true;
      return;
    }
    order.taken = false;
    order.worker = nearestFor(order);
  };

  const claimTileOrder = (worker: number, at: number, tile: number): boolean => {
    const litter = parts.litter?.();
    return litter !== undefined && claimReachableTile(worker, at, litter, tile);
  };

  const claimOrder = (worker: number, at: number, order: OpenOrder): boolean => {
    const holder = holderOf(order);
    if (holder >= 0 && holder !== worker) {
      attachOrReserve(order);
      publish();
      return false;
    }
    const claimed =
      order.planting >= 0
        ? claimReachablePlanting(worker, at, order.planting)
        : order.tile >= 0
          ? claimTileOrder(worker, at, order.tile)
          : claimReachable(worker, order.venue, at);
    order.worker = claimed ? worker : NOBODY;
    order.taken = claimed;
    publish();
    return claimed;
  };

  const mayTake = (worker: number, at: number, order: OpenOrder): boolean => {
    if (order.taken || order.role !== staff.role[worker]) return false;
    if (order.worker >= 0) return order.worker === worker;
    return orderHops(order, at) >= 0;
  };

  // Before any choice of their own, and only by a worker with nothing on hand. With no order open
  // it returns at once, so a resort nobody orders about runs as it always has.
  const takeOrder = (worker: number, at: number): void => {
    if (orders.length === 0 || !isSendable(worker)) return;
    const mine = orders.find((order) => order.worker === worker && !order.taken);
    const order = mine ?? orders.find((each) => mayTake(worker, at, each));
    if (!order) return;
    if (!holds(worker, order)) {
      giveUpTile(worker);
      giveUpPlanting(worker);
    }
    claimOrder(worker, at, order);
  };

  const releaseOrder = (order: OpenOrder): void => {
    if (!order.taken || state.working[order.worker] === 1 || !holds(order.worker, order)) return;
    if (order.planting >= 0) giveUpPlanting(order.worker);
    else if (order.tile >= 0) giveUpTile(order.worker);
    else giveUp(order.worker);
  };

  // A worker who has let go of the target, by a rebuild, a clock-off or a dead end, frees the
  // order for somebody else; one who was only reserved and is busy now is passed over.
  const reconcile = (order: OpenOrder): void => {
    if (order.worker < 0) attachOrReserve(order);
    else if (order.taken ? !holds(order.worker, order) : !isFree(order.worker)) {
      attachOrReserve(order);
    }
  };

  const keepOrders = (): void => {
    if (orders.length === 0) return;
    // Eight small objects at most, and only while an order is open.
    const before = JSON.stringify(orders);
    const ended = orders.filter(
      (order) => !orderApplies(order) && !(order.taken && state.working[order.worker] === 1),
    );
    for (const order of ended) releaseOrder(order);
    orders = orders.filter((order) => !ended.includes(order));
    for (const order of orders) reconcile(order);
    if (JSON.stringify(orders) !== before) publish();
  };

  const doneWith = (worker: number): void => {
    if (orders.length === 0) return;
    const left = orders.filter(
      (order) => !(order.taken && order.worker === worker && holds(worker, order)),
    );
    if (left.length === orders.length) return;
    orders = left;
    publish();
  };

  const orderedTo = (worker: number): boolean =>
    orders.some((order) => order.taken && order.worker === worker);

  const placeOrder = (role: OrderRole, target: OrderTarget): boolean => {
    const order = { role, ...targetOf(target), worker: NOBODY, taken: false };
    const same = (each: OpenOrder): boolean => each.role === role && sameTarget(each, order);
    if (orders.length >= MAX_ORDERS || orders.some(same) || !orderApplies(order)) return false;
    if (order.venue < 0 && order.tile < 0 && order.planting < 0) return false;
    attachOrReserve(order);
    orders = [...orders, order];
    publish();
    return true;
  };

  // By key across an edit, which renumbers venues and plantings; a tile is a tile of the same grid.
  const carryOrders = (was: readonly Venue[], wasPlanted: readonly Planting[]): void => {
    if (orders.length === 0) return;
    const venueAt = carriedBy(was, venues);
    const plantingAt = carriedBy(wasPlanted, plantingsNow());
    orders = orders.flatMap((order) => {
      const venue = venueAt(order.venue);
      const planting = plantingAt(order.planting);
      if (lost(order.venue, venue) || lost(order.planting, planting)) return [];
      return [{ ...order, venue, planting, worker: NOBODY, taken: false }];
    });
    publish();
  };

  // By key, as an order is carried; read before the edit drops who was assigned where.
  const keepWater = (wasStanding: readonly Venue[], was: StaffRouterState): void => {
    const indexOf = new Map(venues.map((venue, at) => [venue.key, at]));
    for (let worker = 0; worker < staff.count; worker++) {
      const venue = was.assigned[worker]!;
      const key = staff.role[worker] === 'lifeguard' ? wasStanding[venue]?.key : undefined;
      state.keptWater[worker] = key === undefined ? NOBODY : (indexOf.get(key) ?? NOBODY);
      state.keptTower[worker] = was.towerOf[worker]! >= 0 ? 1 : 0;
    }
  };

  // A show begun before the stage went quiet runs on into the booked one.
  const stretchHostedShows = (): void => {
    for (const { venue, until: end } of parts.hosting?.() ?? []) {
      const worker = claims.showBy[venue] ?? NOBODY;
      if (worker >= 0 && state.working[worker] === 1 && state.until[worker]! < end)
        state.until[worker] = end;
    }
  };

  // Where a waiter's leg goes, the bar or what is served; the beach is one past the venues.
  const waiterTarget = (worker: number): number | undefined => {
    const round = state.round[worker];
    if (round === ROUND.fetch) return state.barOf[worker];
    return round === ROUND.serve ? state.servedOf[worker] : undefined;
  };

  const claimedAndWorking = (held: Int32Array, venue: number): boolean => {
    const worker = held[venue] ?? NOBODY;
    return worker >= 0 && state.working[worker] === 1;
  };

  return {
    step(worker, at) {
      const leaving = leavingStep(worker, at);
      if (leaving !== null) return leaving;
      if (at === ON_SAND) return alongTheSand(worker);
      // A rebuild can let go of anybody at any moment, hence the guard.
      if (state.working[worker] === 1 || at < 0 || !isOnDuty(worker)) return -1;
      return roleStep(worker, at);
    },

    tick(at) {
      now = at;
      keepOrders();
      if (workingCount === 0) return;
      stretchHostedShows();
      const effect = weatherEffect(weatherNow());
      for (let worker = 0; worker < staff.count; worker++) {
        if (state.working[worker] === 1) tickAtWork(worker, effect);
      }
    },

    rebuild(nextVenues, nextNetwork, nextLodgings = [], nextDepots = []) {
      const wasStanding = venues;
      const wasPlanted = plantingsNow();
      const was = state;
      venues = nextVenues;
      lodgings = nextLodgings;
      depots = nextDepots;
      network = nextNetwork;
      plantingsHeld = parts.gardens?.().plantings ?? [];
      routes = createVenueRoutes(nextNetwork, venues, lodgings);
      // Node and venue indices mean nothing on the new graph, and a stale claim would hold a venue against every cleaner.
      caches = staffCachesFor(venues);
      claims = createStaffClaims(venues.length, lodgings.length, 0);
      state = createStaffRouterState(staff.count, SPELLS_PER_LOAD);
      // Per body rather than per node: an edit must not refill every cart.
      state.load.set(was.load);
      state.goingHome.set(was.goingHome);
      keepWater(wasStanding, was);
      workingCount = 0;
      carryOrders(wasStanding, wasPlanted);
      // Nobody is released: the crowd is relocated onto the new graph in the same step.
    },

    clockOn(worker) {
      state.load[worker] = SPELLS_PER_LOAD;
      state.goingHome[worker] = 0;
    },

    clockOff(worker) {
      state.keptWater[worker] = NOBODY;
      state.keptTower[worker] = 0;
      if (state.goingHome[worker] === 1) return;
      state.goingHome[worker] = 1;
      if (!supplyField()) clockedOff(worker);
    },

    atWork(worker) {
      if (state.working[worker] !== 1) return null;
      return venues[state.assigned[worker]!] ?? null;
    },

    taskOf(worker, into = createStaffTask()) {
      into.kind = kindOf(worker);
      into.venue = waiterTarget(worker) ?? state.assigned[worker] ?? NOBODY;
      into.lodging = state.roomOf[worker] ?? NOBODY;
      into.tile = state.tileOf[worker] ?? NOBODY;
      into.planting = state.plantingOf[worker] ?? NOBODY;
      into.seat = state.towerOf[worker] ?? NOBODY;
      into.depot = depotOf(worker);
      into.working = state.working[worker] === 1;
      into.load = state.load[worker] ?? 0;
      into.ordered = orderedTo(worker);
      return into;
    },

    performingAt(venue) {
      return claimedAndWorking(claims.showBy, venue);
    },

    watching(venue) {
      return claimedAndWorking(claims.watchedBy, venue);
    },

    get watchingBeach() {
      for (const worker of claims.towerBy.values()) if (state.working[worker] === 1) return true;
      return false;
    },

    guarded(venue) {
      return (
        venue >= 0 &&
        ((claims.watchedBy[venue] ?? NOBODY) !== NOBODY || state.keptWater.includes(venue))
      );
    },

    get beachGuarded() {
      return claims.towerBy.size > 0 || state.keptTower.includes(1);
    },

    get workingCount() {
      return workingCount;
    },

    snapshot() {
      return {
        ...snapshotStaffState(state),
        now,
        random: random.state(),
        orders: published.map((order) => ({ ...order })),
      };
    },

    restore(snapshot) {
      if (!staffVenuesMatch(snapshot, venues.length, lodgings.length)) {
        throw new Error(`The save's staff work at venues this plot does not have`);
      }
      state = restoreStaffState(snapshot);
      plantingsHeld = parts.gardens?.().plantings ?? [];
      now = snapshot.now;
      random = resumeRandom(snapshot.random);
      reclaim();
      const known = (worker: number): boolean => worker >= 0 && worker < staff.count;
      orders = (snapshot.orders ?? [])
        .filter((order) => order.planting < plantingsNow().length)
        .map(({ role, venue, tile, planting, worker, taken }) => ({
          role,
          venue,
          tile,
          planting,
          worker: known(worker) ? worker : NOBODY,
          taken: taken && known(worker),
        }));
      publish();
    },

    order: placeOrder,

    ordersOf() {
      return published;
    },
  };
}

type Target = Pick<Order, 'venue' | 'tile' | 'planting'>;

// Every index an order holds, -1 for the ones the target does not name.
const targetOf = (target: OrderTarget): Target => ({
  venue: 'venue' in target ? target.venue : NOBODY,
  tile: 'tile' in target ? target.tile : NOBODY,
  planting: 'planting' in target ? target.planting : NOBODY,
});

const sameTarget = (a: Target, b: Target): boolean =>
  a.venue === b.venue && a.tile === b.tile && a.planting === b.planting;

// An index into the list before an edit, to the same key's index after it, or -1.
function carriedBy(
  was: readonly { readonly key: string }[],
  now: readonly { readonly key: string }[],
): (index: number) => number {
  const indexOf = new Map(now.map((each, at) => [each.key, at]));
  return (index) => (index < 0 ? NOBODY : (indexOf.get(was[index]?.key ?? '') ?? NOBODY));
}

const lost = (was: number, now: number): boolean => was >= 0 && now < 0;

// Everything here follows from the graph and the venue list, so a rebuild starts it afresh.
interface StaffCaches {
  readonly fields: (FlowField | null)[];
  // Tasks are few, so MAX_NODE_FIELDS of these cover them.
  readonly nodeFields: Map<number, FlowField>;
  readonly towerRoutes: Map<number, readonly SandRoute[]>;
  readonly tileSandRoutes: Map<number, readonly SandRoute[]>;
  // Undefined until swept; null when no depot door reaches the paving.
  depotField: FlowField | null | undefined;
  // Undefined until a waiter first asks; null on a plot with no sand.
  beach: Venue | null | undefined;
  beachField: FlowField | undefined;
  // From a bar's door to what it serves, by bar and venue: the graph decides it, not the hour.
  readonly serviceHops: Map<number, number>;
  readonly depotAtNode: Map<number, number>;
  // By planting index, MAX_NODE_FIELDS at most, as the gardeners' targets are few at a time.
  readonly plantingFields: Map<number, FlowField>;
}

function staffCachesFor(venues: readonly Venue[]): StaffCaches {
  return {
    fields: venues.map(() => null),
    nodeFields: new Map(),
    towerRoutes: new Map(),
    tileSandRoutes: new Map(),
    depotField: undefined,
    depotAtNode: new Map(),
    beach: undefined,
    beachField: undefined,
    serviceHops: new Map(),
    plantingFields: new Map(),
  };
}

export function meanCleanliness(upkeep: Upkeep, venues: number): number {
  if (venues <= 0) return 1;
  let total = 0;
  for (let venue = 0; venue < venues; venue++) total += cleanliness(upkeep, venue);
  return total / venues;
}
