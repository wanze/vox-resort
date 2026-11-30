import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { blockedAt, clearLine, type SandGrid } from '../../crowd/domain/sandGrid';
import { BEACH_SURFACE, type WalkNetwork } from '../../crowd/domain/walkNetwork';
import { EXTRA_PROP, type Standing } from '../../extras/domain/extras';
import {
  EXTRA_VOXELS_PER_HOUR,
  nearestGate,
  pavedWay,
  pavingBackFrom,
  placeOnRoute,
  routeFrom,
  sandWay,
  type RouteBuilder,
  type TimedRoute,
  type Waypoint,
} from '../../extras/domain/walkTo';
import {
  CANOPY_HELD,
  FURL_HOURS,
  OPEN_HOURS,
  type CanopyHeld,
} from '../../rendering/domain/canopyFurl';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import { flowFieldFor, type FlowField } from '../../sim/domain/flowField';
import type { SandPoint, TraceTile } from './traces';

export const TILES_PER_ATTENDANT = 40;

// Before the first guest is up, so a beach raked at dawn is what breakfast looks out on.
export const RAKE_FROM = 5.5;

// Long enough to read as a hand up to the canopy, short beside the walk between two parasols.
const REACH_HOURS = 0.02;

// Voxels from the pole the attendant stands at, and from it out past the lounger's tile, which
// the sand counts as blocked whole, grown by a body's width.
const STAND_OFF = 3;
const STEP_OUT = TILE_VOXELS / 2 + 2;

// Paving nodes walked down to the gate and back up from it with no staff house or entrance
// to come from.
const PAVED_HOPS = 4;

export const attendantsFor = (tiles: number): number =>
  tiles === 0 ? 0 : Math.ceil(tiles / TILES_PER_ATTENDANT);

export interface Lane {
  readonly attendant: number;
  // Tiles back from the water: 0 is the row along the shore.
  readonly depth: number;
  // Indices into the tiles, west to east.
  readonly tiles: readonly number[];
}

export interface Block {
  readonly from: number;
  readonly to: number;
}

// Whole columns each, as near equal in tiles as the columns allow, west to east.
export function blocksOf(tiles: readonly TraceTile[], attendants: number): Block[] {
  if (attendants === 0 || tiles.length === 0) return [];
  const perColumn = new Map<number, number>();
  for (const tile of tiles) perColumn.set(tile.tileX, (perColumn.get(tile.tileX) ?? 0) + 1);
  const columns = [...perColumn.keys()].toSorted((a, b) => a - b);
  const blocks: Block[] = [];
  let taken = 0;
  let from = columns[0]!;
  for (const [index, column] of columns.entries()) {
    taken += perColumn.get(column)!;
    const share = (tiles.length * (blocks.length + 1)) / attendants;
    const last = index === columns.length - 1;
    if ((taken >= share && blocks.length < attendants - 1) || last) {
      blocks.push({ from, to: column + 1 });
      from = columns[index + 1] ?? column + 1;
    }
  }
  return blocks;
}

const blockOf = (blocks: readonly Block[], tileX: number): number => {
  const index = blocks.findIndex((block) => tileX < block.to);
  return index < 0 ? blocks.length - 1 : index;
};

// Along the shoreline, which meanders: a lane is the tiles the same depth back from the water,
// so it follows the coast rather than a straight row.
export function rakeLanes(
  tiles: readonly TraceTile[],
  waterZ: (tileX: number) => number,
  blocks: readonly Block[],
): Lane[] {
  const byLane = new Map<string, { attendant: number; depth: number; tiles: number[] }>();
  for (const [index, tile] of tiles.entries()) {
    const attendant = blockOf(blocks, tile.tileX);
    const depth = waterZ(tile.tileX) - 1 - tile.tileZ;
    const key = `${attendant}:${depth}`;
    let lane = byLane.get(key);
    if (!lane) {
      lane = { attendant, depth, tiles: [] };
      byLane.set(key, lane);
    }
    lane.tiles.push(index);
  }
  const lanes = [...byLane.values()];
  for (const lane of lanes) lane.tiles.sort((a, b) => tiles[a]!.tileX - tiles[b]!.tileX);
  return lanes.toSorted((a, b) => a.attendant - b.attendant || b.depth - a.depth);
}

export interface Parasol {
  readonly key: string;
  // Where the pole stands.
  readonly x: number;
  readonly z: number;
  // One step along it from the pole is clear of the lounger: the side the attendant stands on.
  readonly away: SandPoint;
}

// Each parasol to the attendant whose columns it stands in, each round nearest first from where
// that attendant comes onto the sand.
export function parasolRounds(
  parasols: readonly Parasol[],
  blocks: readonly Block[],
  starts: readonly SandPoint[],
): number[][] {
  const dealt: number[][] = blocks.map(() => []);
  for (const [index, parasol] of parasols.entries()) {
    dealt[blockOf(blocks, Math.floor(parasol.x / TILE_VOXELS))]?.push(index);
  }
  return dealt.map((mine, attendant) => {
    const order: number[] = [];
    const left = new Set(mine);
    let at = starts[attendant] ?? parasols[mine[0] ?? 0] ?? { x: 0, z: 0 };
    while (left.size > 0) {
      let best = -1;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (const index of left) {
        const parasol = parasols[index]!;
        const distance = Math.hypot(parasol.x - at.x, parasol.z - at.z);
        if (distance < bestDistance) {
          best = index;
          bestDistance = distance;
        }
      }
      order.push(best);
      left.delete(best);
      at = parasols[best]!;
    }
    return order;
  });
}

export interface BeachDayInput {
  readonly tiles: readonly TraceTile[];
  readonly waterZ: (tileX: number) => number;
  readonly network: WalkNetwork;
  readonly parasols: readonly Parasol[];
  // Paving nodes the attendants set out from and go back to: the staff houses' doors, or the
  // entrance with none. Left empty, they come down the last of the paving to a gate.
  readonly homes: readonly number[];
}

export interface BeachDay {
  // Per attendant, their trips in the order of the day: the dawn rake, the morning round (on
  // the same trip when there is no time to go home between) and the evening round.
  readonly routes: readonly (readonly TimedRoute[])[];
  // Per tile, the hour the rake passes; NaN for a tile no lane reaches.
  readonly rakedAt: Float32Array;
  // Per parasol, the hour its attendant reaches it on each round; NaN for none.
  readonly openedAt: Float32Array;
  readonly furledAt: Float32Array;
}

const centreOf = (tile: TraceTile): SandPoint => ({
  x: (tile.tileX + 0.5) * TILE_VOXELS,
  z: (tile.tileZ + 0.5) * TILE_VOXELS,
});

export function planBeachDay(input: BeachDayInput): BeachDay {
  const { tiles, network, parasols } = input;
  const blocks = blocksOf(tiles, attendantsFor(tiles.length));
  const lanes = rakeLanes(tiles, input.waterZ, blocks);
  const rakedAt = new Float32Array(tiles.length).fill(Number.NaN);
  const openedAt = new Float32Array(parasols.length).fill(Number.NaN);
  const furledAt = new Float32Array(parasols.length).fill(Number.NaN);
  const starts = blocks.map((_, attendant) => startOf(lanes, attendant, tiles));
  const rounds = parasolRounds(parasols, blocks, starts);
  const walk: Walk = {
    network,
    toHomes: input.homes.length > 0 ? flowFieldFor(network, input.homes) : null,
    toGates: flowFieldFor(network, network.gates),
    waysIn: new Map(),
  };
  const routes = blocks.map((_, attendant) => {
    const mine = lanes.filter((lane) => lane.attendant === attendant);
    const round: Round = { order: rounds[attendant] ?? [], parasols, visitedAt: openedAt };
    const morning = morningTrips(walk, mine, tiles, rakedAt, round);
    const evening = roundTrip(walk, FURL_HOURS.from, { ...round, visitedAt: furledAt });
    return [...morning, evening];
  });
  return { routes, rakedAt, openedAt, furledAt };
}

function startOf(
  lanes: readonly Lane[],
  attendant: number,
  tiles: readonly TraceTile[],
): SandPoint {
  const first = lanes.find((lane) => lane.attendant === attendant);
  const tile = first ? tiles[first.tiles[0]!] : undefined;
  return tile ? centreOf(tile) : { x: 0, z: 0 };
}

interface Walk {
  readonly network: WalkNetwork;
  // Down to whichever home is fewest steps away; null with no home to go to.
  readonly toHomes: FlowField | null;
  readonly toGates: FlowField;
  // Per gate, the paving node an attendant with no home comes into view at.
  readonly waysIn: Map<number, number>;
}

// From the home nearest the gate down to it, or the last of the paving with no home the gate
// leads to; empty with no paving to come by, and they appear on the sand.
function wayInTo(walk: Walk, towards: SandPoint): Waypoint[] {
  const gate = nearestGate(walk.network, towards.x, towards.z);
  if (gate < 0) return [];
  const home = walk.toHomes ? pavedWay(walk.network, walk.toHomes, gate) : [];
  if (home.length > 0) return home.toReversed();
  let start = walk.waysIn.get(gate);
  if (start === undefined) {
    start = pavingBackFrom(walk.toGates, gate, PAVED_HOPS);
    walk.waysIn.set(gate, start);
  }
  return pavedWay(walk.network, walk.toGates, start);
}

function hoursAlong(way: readonly Waypoint[]): number {
  let length = 0;
  for (let point = 1; point < way.length; point++) {
    length += Math.hypot(way[point]!.x - way[point - 1]!.x, way[point]!.z - way[point - 1]!.z);
  }
  return length / EXTRA_VOXELS_PER_HOUR;
}

// Set out early enough to be at the gate by `hour`, however far home is.
function setOut(way: readonly Waypoint[], hour: number, prop: number): RouteBuilder {
  const route = routeFrom(hour - hoursAlong(way), prop);
  for (const point of way) route.walkTo(point);
  return route;
}

function goHome(walk: Walk, route: RouteBuilder): void {
  const at = route.at;
  if (at) for (const point of wayInTo(walk, at).toReversed()) route.walkTo(point);
}

const isBlocked = (network: WalkNetwork, at: SandPoint): boolean =>
  network.sand !== null && blockedAt(network.sand, at.x, at.z);

// Straight when the sand between is clear, which is most steps along a lane and costs one line;
// round whatever is in the way otherwise.
function overSandTo(network: WalkNetwork, route: RouteBuilder, to: SandPoint): number {
  const at = route.at;
  const sand = network.sand;
  if (!at || !sand || clearLine(sand, at.x, at.z, to.x, to.z)) return onSandTo(route, to);
  const corner = cornerBetween(sand, at, to);
  if (corner) {
    onSandTo(route, corner);
    return onSandTo(route, to);
  }
  for (const point of sandWay(network, at, to)) route.walkTo(point);
  return route.hour;
}

const onSandTo = (route: RouteBuilder, to: SandPoint): number =>
  route.walkTo({ x: to.x, y: BEACH_SURFACE, z: to.z });

// Round a single lounger by one corner, two lines for the sweep a whole detour costs.
function cornerBetween(sand: SandGrid, at: SandPoint, to: SandPoint): SandPoint | null {
  for (const corner of [
    { x: at.x, z: to.z },
    { x: to.x, z: at.z },
  ]) {
    const first = clearLine(sand, at.x, at.z, corner.x, corner.z);
    if (first && clearLine(sand, corner.x, corner.z, to.x, to.z)) return corner;
  }
  return null;
}

interface Round {
  readonly order: readonly number[];
  readonly parasols: readonly Parasol[];
  readonly visitedAt: Float32Array;
}

// Back row first, nearest the paving they come down from, and each lane back the other way.
function rakeAll(
  walk: Walk,
  lanes: readonly Lane[],
  tiles: readonly TraceTile[],
  rakedAt: Float32Array,
): RouteBuilder {
  const first = lanes[0]!;
  const ends = [tiles[first.tiles[0]!]!, tiles[first.tiles.at(-1)!]!].map(centreOf);
  const gate = nearestGate(walk.network, ends[0]!.x, ends[0]!.z);
  const gateX = gate >= 0 ? walk.network.nodes[gate]!.x : ends[0]!.x;
  let eastwards = Math.abs(ends[0]!.x - gateX) <= Math.abs(ends[1]!.x - gateX);
  const route = setOut(wayInTo(walk, ends[eastwards ? 0 : 1]!), RAKE_FROM, EXTRA_PROP.rake);
  for (const lane of lanes) {
    const order = eastwards ? lane.tiles : lane.tiles.toReversed();
    for (const tile of order) {
      const centre = centreOf(tiles[tile]!);
      // A lounger or a shower's tile is raked round, from the tiles beside it.
      rakedAt[tile] = isBlocked(walk.network, centre)
        ? route.hour
        : overSandTo(walk.network, route, centre);
    }
    eastwards = !eastwards;
  }
  return route;
}

// Straight on from the rake to the parasols, whatever the hour: a parasol opened early stays
// open, and nobody stands about waiting for the clock.
function morningTrips(
  walk: Walk,
  lanes: readonly Lane[],
  tiles: readonly TraceTile[],
  rakedAt: Float32Array,
  round: Round,
): TimedRoute[] {
  if (lanes.length === 0) return [roundTrip(walk, OPEN_HOURS.from, round)];
  const route = rakeAll(walk, lanes, tiles, rakedAt);
  visitAll(walk, route, round);
  goHome(walk, route);
  return [route.build()];
}

function roundTrip(walk: Walk, hour: number, round: Round): TimedRoute {
  const first = round.order[0];
  if (first === undefined) return routeFrom(hour).build();
  const route = setOut(wayInTo(walk, round.parasols[first]!), hour, EXTRA_PROP.none);
  visitAll(walk, route, round);
  goHome(walk, route);
  return route.build();
}

function visitAll(walk: Walk, route: RouteBuilder, round: Round): void {
  for (const index of round.order) {
    const parasol = round.parasols[index]!;
    const { x, z } = parasol;
    const outside = { x: x + parasol.away.x * STEP_OUT, z: z + parasol.away.z * STEP_OUT };
    overSandTo(walk.network, route, outside);
    route.walkTo({
      x: x + parasol.away.x * STAND_OFF,
      y: BEACH_SURFACE,
      z: z + parasol.away.z * STAND_OFF,
    });
    round.visitedAt[index] = route.hour + REACH_HOURS / 2;
    route.stay(REACH_HOURS, DRAWN_POSE.reach, x, z);
    route.walkTo({ x: outside.x, y: BEACH_SURFACE, z: outside.z });
  }
}

// Whichever of their routes the hour falls in; false while they are off the plot.
export function stepAttendant(
  day: BeachDay,
  attendant: number,
  hour: number,
  out: Standing,
): boolean {
  for (const route of day.routes[attendant] ?? []) {
    if (placeOnRoute(route, hour, out)) return true;
  }
  return false;
}

// Held as its attendant left it while a round is on; the clock's own state otherwise, which at
// the end of the window is where every parasol nobody reached snaps to.
export function furledBy(day: BeachDay, parasol: number, hour: number): CanopyHeld {
  const opened = day.openedAt[parasol]!;
  // From the visit on, which may come before the window when the raking was done early.
  if (hour >= opened && hour < OPEN_HOURS.to) return CANOPY_HELD.open;
  if (hour >= OPEN_HOURS.from && hour < OPEN_HOURS.to) {
    return Number.isNaN(opened) ? CANOPY_HELD.clock : CANOPY_HELD.furled;
  }
  if (hour >= FURL_HOURS.from && hour < FURL_HOURS.to) {
    const at = day.furledAt[parasol]!;
    if (Number.isNaN(at)) return CANOPY_HELD.clock;
    return hour >= at ? CANOPY_HELD.furled : CANOPY_HELD.open;
  }
  return CANOPY_HELD.clock;
}

// Every tile the rake passes after `from` and by `to`, both hours of one day.
export function rakedBetween(
  day: BeachDay,
  from: number,
  to: number,
  visit: (tile: number) => void,
): void {
  const { rakedAt } = day;
  for (let tile = 0; tile < rakedAt.length; tile++) {
    const at = rakedAt[tile]!;
    if (at > from && at <= to) visit(tile);
  }
}
