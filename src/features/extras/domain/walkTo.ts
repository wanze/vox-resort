import { RESTING } from '../../crowd/domain/crowd';
import { BEACH_SURFACE, type WalkNetwork } from '../../crowd/domain/walkNetwork';
import { WALK_VOXELS_PER_SIM_HOUR } from '../../sim/domain/crowdRate';
import type { FlowField } from '../../sim/domain/flowField';
import { sandFieldFor, walkableOverSand, type SandPoint } from '../../sim/domain/sandRoute';
import { EXTRA_PROP, type Standing } from './extras';

// Timed by the clock, as the crowd is paced against it: where an extra stands is a function of
// the hour alone, so a load, a jump of the clock or a change of speed finds them where they
// would have been.
export const EXTRA_VOXELS_PER_HOUR = WALK_VOXELS_PER_SIM_HOUR;

// Far enough to go round a bar on the sand, short enough that a sweep stays cheap.
const SAND_DETOUR_TILES = 48;

export interface Waypoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

// Each point is reached at its hour and left at the next one's; what is held between two
// points is the first one's.
export interface TimedRoute {
  readonly count: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly hour: Float64Array;
  readonly heading: Float32Array;
  readonly pose: Float32Array;
  readonly prop: Uint8Array;
}

export interface RouteBuilder {
  readonly hour: number;
  readonly at: Waypoint | null;
  // Walks there from the last point; the first call only stands them there.
  walkTo(to: Waypoint, prop?: number): number;
  // Stands still, facing (faceX, faceZ) when given.
  stay(hours: number, pose: number, faceX?: number, faceZ?: number): number;
  build(): TimedRoute;
}

export function routeFrom(startHour: number, prop: number = EXTRA_PROP.none): RouteBuilder {
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  const times: number[] = [];
  const headings: number[] = [];
  const poses: number[] = [];
  const props: number[] = [];
  let hour = startHour;
  let heading = 0;
  const push = (to: Waypoint, held: number, pose: number, carried: number): void => {
    const last = xs.length - 1;
    if (last >= 0) {
      headings[last] = held;
      poses[last] = pose;
      props[last] = carried;
    }
    xs.push(to.x);
    ys.push(to.y);
    zs.push(to.z);
    times.push(hour);
    headings.push(held);
    poses.push(RESTING.standing);
    props.push(carried);
  };
  const lastPoint = (): Waypoint | null =>
    xs.length === 0 ? null : { x: xs.at(-1)!, y: ys.at(-1)!, z: zs.at(-1)! };
  return {
    get hour() {
      return hour;
    },
    get at() {
      return lastPoint();
    },
    walkTo(to, carried = prop) {
      const from = lastPoint();
      if (from) {
        const length = Math.hypot(to.x - from.x, to.z - from.z);
        if (length < 1e-3) return hour;
        heading = Math.atan2(to.x - from.x, to.z - from.z);
        hour += length / EXTRA_VOXELS_PER_HOUR;
      }
      push(to, heading, RESTING.none, carried);
      return hour;
    },
    stay(hours, pose, faceX, faceZ) {
      const from = lastPoint();
      if (!from || hours <= 0) return hour;
      if (faceX !== undefined && faceZ !== undefined) {
        heading = Math.atan2(faceX - from.x, faceZ - from.z);
      }
      hour += hours;
      push(from, heading, pose, props.at(-1) ?? prop);
      return hour;
    },
    build() {
      return {
        count: xs.length,
        x: Float32Array.from(xs),
        y: Float32Array.from(ys),
        z: Float32Array.from(zs),
        hour: Float64Array.from(times),
        heading: Float32Array.from(headings),
        pose: Float32Array.from(poses),
        prop: Uint8Array.from(props),
      };
    },
  };
}

export function hoursAlong(way: readonly Waypoint[]): number {
  let length = 0;
  for (let point = 1; point < way.length; point++) {
    length += Math.hypot(way[point]!.x - way[point - 1]!.x, way[point]!.z - way[point - 1]!.z);
  }
  return length / EXTRA_VOXELS_PER_HOUR;
}

// Set out early enough to reach the end of `way` by `hour`, however long it is.
export function arrivingBy(way: readonly Waypoint[], hour: number, prop: number): RouteBuilder {
  const route = routeFrom(hour - hoursAlong(way), prop);
  for (const point of way) route.walkTo(point);
  return route;
}

export const routeEnd = (route: TimedRoute): number => route.hour[route.count - 1] ?? Number.NaN;

// False, and `out` left alone, before the first point's hour and from the last one's on.
export function placeOnRoute(route: TimedRoute, hour: number, out: Standing): boolean {
  const last = route.count - 1;
  if (last < 1 || !(hour >= route.hour[0]!) || hour >= route.hour[last]!) return false;
  let low = 0;
  let high = last;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (route.hour[middle]! <= hour) low = middle;
    else high = middle;
  }
  const span = route.hour[high]! - route.hour[low]!;
  const f = span > 0 ? (hour - route.hour[low]!) / span : 0;
  out.x = route.x[low]! + (route.x[high]! - route.x[low]!) * f;
  out.y = route.y[low]! + (route.y[high]! - route.y[low]!) * f;
  out.z = route.z[low]! + (route.z[high]! - route.z[low]!) * f;
  out.heading = route.heading[low]!;
  out.pose = route.pose[low]!;
  out.prop = route.prop[low]!;
  return true;
}

// Node by node down a flow field to whichever of its sources it leads to, both ends included;
// empty when the field does not reach `from`. One field serves every extra bound the same way.
export function pavedWay(network: WalkNetwork, field: FlowField, from: number): Waypoint[] {
  const { nodes } = network;
  if (!nodes[from] || field.next[from] === undefined || field.next[from] === -1) return [];
  const way: Waypoint[] = [];
  for (let at = from; ; at = field.next[at]!) {
    const node = nodes[at]!;
    way.push({ x: node.x, y: node.y, z: node.z });
    if (field.next[at] === at) return way;
  }
}

// The node up to `hops` steps back from `source` that leads down to it, as far back as there
// is one: where an extra bound for that source comes into view. `source` itself at worst.
export function pavingBackFrom(field: FlowField, source: number, hops: number): number {
  let best = source;
  let bestHops = 0;
  for (let node = 0; node < field.hops.length; node++) {
    const away = field.hops[node]!;
    if (away <= bestHops || away > hops || sourceOf(field, node) !== source) continue;
    best = node;
    bestHops = away;
  }
  return best;
}

function sourceOf(field: FlowField, node: number): number {
  let at = node;
  while (field.next[at] !== at) at = field.next[at]!;
  return at;
}

const onSand = (point: SandPoint): Waypoint => ({ x: point.x, y: BEACH_SURFACE, z: point.z });

// Straight when nothing is in the way, else round it by the beach's tiles; straight again when
// even that fails, since an extra steps round nobody and is better late than lost. `to` is
// always the last point, `from` never in it.
export function sandWay(network: WalkNetwork, from: SandPoint, to: SandPoint): Waypoint[] {
  if (walkableOverSand(network, from, to)) return [onSand(to)];
  const detour = sandFieldFor(network, [to], SAND_DETOUR_TILES).routeFrom(from);
  if (!detour) return [onSand(to)];
  const way = detour.map(onSand);
  const last = way.at(-1);
  if (!last || last.x !== to.x || last.z !== to.z) way.push(onSand(to));
  return way;
}

// The gate nearest a point on the sand, by a straight line: -1 when there are none.
export function nearestGate(network: WalkNetwork, x: number, z: number): number {
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const gate of network.gates) {
    const node = network.nodes[gate]!;
    const distance = Math.hypot(node.x - x, node.z - z);
    if (distance < bestDistance) {
      best = gate;
      bestDistance = distance;
    }
  }
  return best;
}
