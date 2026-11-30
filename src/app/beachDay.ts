import { BEACH_RAKE_ID } from '../../voxel-gen/props/beach-rake.ts';
import { OBJECT_TYPES, objectTypeById } from '../features/catalog/domain/objectTypes';
import type { TileOccupancy } from '../features/build/domain/tileOccupancy';
import type { WalkNetwork } from '../features/crowd/domain/walkNetwork';
import type { Parasol } from '../features/beach-traces/domain/attendants';
import {
  buildBeachDayField,
  type BeachDayField,
  type BeachDayPlan,
} from '../features/beach-traces/adapters/beachDayField';
import type { TileSpan } from '../features/land/domain/landRights';
import type { Placement, ResortLayout } from '../features/layout/domain/resortLayout';
import { rotatePoint } from '../features/layout/domain/rotation';
import { isBeach, type Shore } from '../features/layout/domain/shoreline';
import type { Terrain } from '../features/layout/domain/terrain';
import type { BakedLightVolume } from '../features/lighting/adapters/bakedLightVolume';
import type { ModelGeometry } from '../features/rendering/adapters/voxelMeshBuilder';
import { pavingIndexOf } from '../features/resort-sim/domain/staffing';
import type { Depot } from '../features/sim/domain/depots';
import { doorsFor } from '../features/sim/domain/doors';
import { TICKS_PER_DAY } from '../features/sim/domain/simClock';

const BEACH_ATTENDANT_ID = 'beach-attendant';

export const BEACH_DAY_IDS: readonly string[] = [BEACH_ATTENDANT_ID, BEACH_RAKE_ID];

// A lounger or a palm leaves the sand round it to be walked over; a bar on the beach does not.
const ON_THE_GROUND: ReadonlySet<string> = new Set(
  OBJECT_TYPES.filter((type) => type.model.onTerrain).map((type) => type.id),
);

export const hourOfTicks = (ticks: number): number =>
  ((((ticks % TICKS_PER_DAY) + TICKS_PER_DAY) % TICKS_PER_DAY) / TICKS_PER_DAY) * 24;

export interface BeachDayParts {
  readonly shore: Shore | null;
  readonly span: TileSpan;
  readonly layout: ResortLayout;
  readonly occupancy: TileOccupancy;
  readonly terrain: Terrain;
  readonly network: WalkNetwork;
  readonly depots: readonly Depot[];
  // The plot's way in; -1 for none.
  readonly entrance: number;
  // The models meshed with a canopy, which are the parasols an attendant sees to.
  readonly canopied: ReadonlySet<string>;
}

export function beachDayPlanOf(parts: BeachDayParts): BeachDayPlan {
  const { shore, span, layout, occupancy, terrain, network } = parts;
  const paving = pavingIndexOf(network);
  const idOf = new Map(
    [...layout.placements, ...layout.props, ...layout.paths].map((each) => [each.key, each.id]),
  );
  const isOpenSand = (tileX: number, tileZ: number): boolean => {
    if (paving.at(tileX, tileZ)) return false;
    const key = occupancy.keyAt({ x: tileX, z: tileZ });
    return key === undefined || ON_THE_GROUND.has(idOf.get(key) ?? '');
  };
  const parasols: Parasol[] = layout.placements
    .filter((placement) => parts.canopied.has(placement.id))
    .filter(({ tileX }) => tileX >= span.from && tileX < span.to)
    .filter(({ tileX, tileZ }) => isBeach(shore, tileX, tileZ) && isOpenSand(tileX, tileZ))
    .map((placement) => ({
      key: placement.key,
      x: placement.x + placement.width / 2,
      z: placement.z + placement.depth / 2,
      away: awayFromSeat(placement),
    }));
  return {
    shore,
    span,
    isOpenSand,
    isWater: (tileX, tileZ) => terrain.tileAt(tileX, tileZ).surface === 'water',
    network,
    homes: homesOf(network, parts.depots, parts.entrance),
    parasols,
  };
}

// From the lounger's seat through the middle of the tile, as the placement is turned: the side
// of the pole an attendant can stand on without stepping on whoever lies there.
function awayFromSeat(placement: Placement): { readonly x: number; readonly z: number } {
  const model = objectTypeById(placement.id).model;
  const seat = model.seats[0];
  if (!seat) return { x: 0, z: 1 };
  const turn = (x: number, z: number) =>
    rotatePoint({ x, z }, model.width, model.depth, placement.rotation);
  const middle = turn(model.width / 2, model.depth / 2);
  const sat = turn(seat.x + 0.5, seat.z + 0.5);
  const length = Math.hypot(middle.x - sat.x, middle.z - sat.z);
  if (length < 1e-3) return { x: 0, z: 1 };
  return { x: (middle.x - sat.x) / length, z: (middle.z - sat.z) / length };
}

// The staff houses' doors, as the staff clock on at; the entrance with no staff house.
function homesOf(network: WalkNetwork, depots: readonly Depot[], entrance: number): number[] {
  const index = pavingIndexOf(network);
  const doors = depots.map((depot) => doorsFor(depot, index).nodes[0] ?? -1);
  const homes = doors.filter((node) => node >= 0);
  if (homes.length > 0) return homes;
  return entrance >= 0 ? [entrance] : [];
}

export const canopiedOf = (geometries: readonly ModelGeometry[]): ReadonlySet<string> =>
  new Set(geometries.filter((model) => model.canopy !== null).map((model) => model.id));

// Built before the clock is, so the first frame seeds the traces from the hour.
// With the attendant left out of the art, the traces are still drawn and nobody rakes them.
export function buildBeachDay(
  parts: BeachDayParts,
  props: readonly ModelGeometry[],
  lightVolume: BakedLightVolume | null,
): BeachDayField {
  const attendant = props.find((model) => model.id === BEACH_ATTENDANT_ID);
  const rake = props.find((model) => model.id === BEACH_RAKE_ID);
  return buildBeachDayField(beachDayPlanOf(parts), {
    lightVolume,
    ...(attendant ? { attendant } : {}),
    ...(rake ? { rake } : {}),
  });
}
