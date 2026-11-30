import { OBJECT_TYPES } from '../../catalog/domain/objectTypes';
import type { WalkNetwork } from '../../crowd/domain/walkNetwork';
import { mix } from '../../random/domain/hash';
import { beachVenueFor, isBeach } from './beach';
import { doorsFor } from './doors';
import { flowFieldFor, type FlowField } from './flowField';
import type { NodeIndex } from '../../crowd/domain/nearestNode';
import type { Venue } from './venues';

// Tiles of walk from a bar's door: further, and the ice is water before the tray arrives.
export const WAITER_REACH = 12;

// Ticks at the bar loading the tray, and at the loungers handing it round.
export const FETCH_TICKS = 3;
export const SERVE_TICKS = 10;

// Glasses on a tray: a round serves this many at most.
export const TRAY = 4;

// Thirstier than this, and a guest waves the waiter over; above it they are fine as they are.
export const SERVED_BELOW = 0.6;

// Onto the mood: a drink at the lounger is a small luxury, felt and soon taken for granted.
export const SERVED_CHEER = 0.03;

// Once, as the catalogue is fixed: a waiter asks per venue at every node they walk past. The
// beach and a hand-made venue have no model, and so no loungers.
const SEATED: ReadonlySet<string> = new Set(
  OBJECT_TYPES.filter((type) => type.model.seats.length > 0).map((type) => type.id),
);

const hasSeats = (venue: Venue): boolean => SEATED.has(venue.id);

// The beach and the bathing water with loungers: a restaurant's meals stay a walk to the
// restaurant, or it would lose its trade to the trays.
export const isServed = (venue: Venue): boolean =>
  isBeach(venue) || (venue.bathing === true && hasSeats(venue));

export const isBar = (venue: Venue): boolean => venue.role === 'drink';

export interface Service {
  readonly venue: number;
  readonly bar: number;
}

// Per served venue, the nearest bar open now within reach; one with none is left out. `hops` is
// the walk from a bar's door to the venue, -1 where it is cut off.
export function servedVenues(
  venues: readonly Venue[],
  hops: (bar: number, venue: number) => number,
  open: (venue: number) => boolean,
): Service[] {
  const bars = venues.flatMap((venue, at) => (isBar(venue) ? [at] : []));
  const services: Service[] = [];
  for (const [venue, place] of venues.entries()) {
    if (!isServed(place) || !open(venue)) continue;
    let best = -1;
    let nearest = WAITER_REACH + 1;
    for (const bar of bars) {
      const walk = hops(bar, venue);
      if (walk < 0 || walk >= nearest || !open(bar)) continue;
      best = bar;
      nearest = walk;
    }
    if (best >= 0) services.push({ venue, bar: best });
  }
  return services;
}

// The nodes a waiter walks to: the doors, or for the beach its gates onto the sand.
export function servingNodes(
  venue: Venue,
  network: WalkNetwork,
  index: NodeIndex,
): readonly number[] {
  return isBeach(venue) ? [...network.gates] : doorsFor(venue, index).nodes;
}

// Hops from a bar's door, the fewest over the venue's nodes; -1 where none is reached.
export function hopsFrom(field: FlowField, nodes: readonly number[]): number {
  let fewest = -1;
  for (const node of nodes) {
    const hops = field.hops[node] ?? -1;
    if (hops >= 0 && (fewest < 0 || hops < fewest)) fewest = hops;
  }
  return fewest;
}

// One waiter per venue a bar is in reach of, open or not: the roster is kept for the plot, and
// hours and weather only decide when there is work.
export function servedPlaces(
  venues: readonly Venue[],
  network: WalkNetwork,
  index: NodeIndex,
): number {
  const beach = beachVenueFor(network);
  const all = beach ? [...venues, beach] : venues;
  const fields = new Map<number, FlowField>();
  const hops = (bar: number, venue: number): number => {
    let field = fields.get(bar);
    if (!field) {
      field = flowFieldFor(network, doorsFor(all[bar]!, index).nodes);
      fields.set(bar, field);
    }
    return hopsFrom(field, servingNodes(all[venue]!, network, index));
  };
  return servedVenues(all, hops, () => true).length;
}

export interface ServeRound {
  readonly served: readonly number[];
  readonly earned: number;
}

// Hashed per guest and tick rather than drawn from a stream, so a resort without waiters draws
// exactly what it always did. Thirstiest first would be fairer but less like a waiter's eye.
export function serveRound(
  staying: readonly number[],
  thirst: ArrayLike<number>,
  tick: number,
  price: number,
): ServeRound {
  const thirsty = staying.filter((person) => (thirst[person] ?? 1) < SERVED_BELOW);
  const order = (person: number): number => mix(person * 2_246_822_519 + tick);
  const served = thirsty.toSorted((a, b) => order(a) - order(b) || a - b).slice(0, TRAY);
  return { served, earned: served.length * price };
}
