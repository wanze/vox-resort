import type { SmokeSite } from '../../catalog/domain/placementFacts';
import { openNow, type Hours } from '../../sim/domain/hours';
import type { WeatherEffect } from '../../sim/domain/weather';
import type { Shelter } from '../../../../voxel-gen/voxelgen.ts';
import { strengthOf, type SmokeDay } from './plume';

export interface Chimneys {
  readonly flues: readonly SmokeSite[];
  // Per flue, its lodging's index for a hearth and its venue's otherwise; -1 for neither.
  readonly fires: Int32Array;
  readonly wanted: Float32Array;
  // Per lodging, who is up at home there; kept so a feed allocates nothing.
  readonly awake: Int32Array;
}

export function chimneysOf(
  flues: readonly SmokeSite[],
  lodgings: readonly { readonly key: string }[],
  venues: readonly { readonly key: string }[],
): Chimneys {
  const lodging = new Map(lodgings.map((each, index) => [each.key, index]));
  const venue = new Map(venues.map((each, index) => [each.key, index]));
  const fires = Int32Array.from(
    flues,
    (flue) => (flue.kind === 'hearth' ? lodging : venue).get(flue.key) ?? -1,
  );
  return {
    flues,
    fires,
    wanted: new Float32Array(flues.length),
    awake: new Int32Array(lodgings.length),
  };
}

export interface Hosts {
  readonly people: number;
  // The lodging somebody is home and awake in, -1 for anybody asleep or out: the router's.
  awakeAtHome(person: number): number;
  readonly venues: readonly { readonly shelter?: Shelter; readonly hours?: Hours }[];
  readonly effect: WeatherEffect;
  // Between seasons the kitchens are cold with the resort shut.
  readonly between: boolean;
}

function burningAt(chimneys: Chimneys, hosts: Hosts, index: number, tickOfDay: number): boolean {
  const fire = chimneys.fires[index]!;
  if (fire < 0) return false;
  if (chimneys.flues[index]!.kind === 'hearth') return chimneys.awake[fire]! > 0;
  const venue = hosts.venues[fire];
  return !hosts.between && venue !== undefined && openNow(venue, hosts.effect, tickOfDay);
}

export function feedChimneys(chimneys: Chimneys, hosts: Hosts, day: SmokeDay): Float32Array {
  const { flues, wanted, awake } = chimneys;
  awake.fill(0);
  for (let person = 0; person < hosts.people; person++) {
    const home = hosts.awakeAtHome(person);
    if (home >= 0 && home < awake.length) awake[home]!++;
  }
  for (let index = 0; index < flues.length; index++) {
    const burning = burningAt(chimneys, hosts, index, day.tickOfDay);
    wanted[index] = strengthOf(flues[index]!.kind, burning, day);
  }
  return wanted;
}
