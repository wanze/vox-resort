import { RESTING } from '../../crowd/domain/crowd';
import { EXTRA_PROP, type Standing } from '../../extras/domain/extras';
import type { WalkNetwork } from '../../crowd/domain/walkNetwork';
import {
  arrivingBy,
  pavedWay,
  placeOnRoute,
  type TimedRoute,
  type Waypoint,
} from '../../extras/domain/walkTo';
import { flowFieldFor } from '../../sim/domain/flowField';
import { fnv, mix, unitAt } from '../../random/domain/hash';

// The crates are at the door before the first breakfast is served. A walk across the plot takes
// longer than the window, so it bounds the drops, and a courier sets off early enough to make one.
export const DELIVERY_HOURS = { from: 5.5, to: 7.5 } as const;

// So they do not reach the plot in a convoy.
export const DELIVERY_APART_HOURS = 4 / 60;

// Long enough to be seen stood there at play speed, where a sim minute is a blink.
const UNLOAD_HOURS = 5 / 60;

const ORDER_SEED = 0x51c3_8e27;
const JITTER_SEED = 0x2d74_a9f1;

export interface DeliveryStop {
  readonly key: string;
  // From the gate to the paving at the venue's door, both included.
  readonly way: readonly Waypoint[];
  // Where the courier faces while the crates go in: the venue's middle.
  readonly faceX: number;
  readonly faceZ: number;
}

export interface DeliveryRound {
  readonly stop: number;
  readonly leaveAt: number;
  readonly dropAt: number;
  readonly route: TimedRoute;
}

function routeOf(stop: DeliveryStop, dropAt: number): TimedRoute {
  const route = arrivingBy(stop.way, dropAt, EXTRA_PROP.handTruck);
  route.stay(UNLOAD_HOURS, RESTING.standing, stop.faceX, stop.faceZ);
  for (const point of stop.way.toReversed().slice(1))
    route.walkTo(point, EXTRA_PROP.handTruckEmpty);
  return route.build();
}

// One a stop, dealt by the day in a hashed order into equal slots of the window and jittered
// inside each, so neighbours keep their distance; a resort with more stops than the window
// has room for gets the first of them.
export function deliveryRounds(stops: readonly DeliveryStop[], day: number): DeliveryRound[] {
  const salt = mix(day);
  const hashOf = (seed: number, stop: number): number => unitAt(seed ^ salt, fnv(stops[stop]!.key));
  const order = stops
    .map((_, stop) => stop)
    .filter((stop) => stops[stop]!.way.length > 0)
    .toSorted((a, b) => hashOf(ORDER_SEED, a) - hashOf(ORDER_SEED, b) || a - b);
  const span = DELIVERY_HOURS.to - UNLOAD_HOURS - DELIVERY_HOURS.from;
  const count = Math.min(order.length, Math.floor(span / DELIVERY_APART_HOURS));
  const slot = span / Math.max(1, count);
  return order.slice(0, count).map((stop, index) => {
    const dropAt =
      DELIVERY_HOURS.from +
      index * slot +
      hashOf(JITTER_SEED, stop) * (slot - DELIVERY_APART_HOURS);
    const route = routeOf(stops[stop]!, dropAt);
    return { stop, leaveAt: route.hour[0]!, dropAt, route };
  });
}

// False while the courier is off the plot.
export const stepCourier = (round: DeliveryRound, hour: number, out: Standing): boolean =>
  placeOnRoute(round.route, hour, out);

export const droppedBy = (round: DeliveryRound): number => round.dropAt + UNLOAD_HOURS;

// Per gateway, the paving round it, as `doorsFor` finds a gate's: the nearest gateway by steps,
// walked from its far side, so the courier comes in through the gate rather than out of it.
export function wayFromGate(
  network: WalkNetwork,
  doors: readonly number[],
  gateways: readonly (readonly number[])[],
): Waypoint[] {
  if (doors.length === 0) return [];
  const field = flowFieldFor(network, doors);
  const reached = (nodes: readonly number[]) =>
    nodes.filter((node) => (field.hops[node] ?? -1) >= 0);
  const hopsTo = (nodes: readonly number[]) => Math.min(...nodes.map((node) => field.hops[node]!));
  const gate = gateways
    .map(reached)
    .filter((nodes) => nodes.length > 0)
    .toSorted((a, b) => hopsTo(a) - hopsTo(b))[0];
  if (!gate) return [];
  const outer = gate.reduce((best, node) => (field.hops[node]! > field.hops[best]! ? node : best));
  return pavedWay(network, field, outer);
}
