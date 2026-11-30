import { COURIER_ID } from '../../voxel-gen/people/courier.ts';
import { HAND_TRUCK_EMPTY_ID, HAND_TRUCK_LOADED_ID } from '../../voxel-gen/props/hand-truck.ts';
import { LINEN_TROLLEY_IDS } from '../../voxel-gen/props/linen-trolley.ts';
import { familyOf, venueOf } from '../features/catalog/domain/objectTypes';
import type { PushedModels } from '../features/crowd/adapters/crowdField';
import type { WalkNetwork } from '../features/crowd/domain/walkNetwork';
import {
  buildDeliveriesField,
  type DeliveriesField,
} from '../features/housekeeping/adapters/deliveriesField';
import { wayFromGate, type DeliveryStop } from '../features/housekeeping/domain/deliveries';
import {
  clearTrolleys,
  doorSpotOf,
  pushedBy,
  readTrolley,
  type DoorSpot,
  type TrolleyDoors,
  type Trolleys,
} from '../features/housekeeping/domain/trolley';
import type { BakedLightVolume } from '../features/lighting/adapters/bakedLightVolume';
import type { ModelGeometry } from '../features/rendering/adapters/voxelMeshBuilder';
import { pavingIndexOf } from '../features/resort-sim/domain/staffing';
import type { Depot } from '../features/sim/domain/depots';
import { doorsFor } from '../features/sim/domain/doors';
import type { Gateway } from '../features/sim/domain/gateways';
import type { Lodging } from '../features/sim/domain/lodgings';
import type { StaffRole } from '../features/sim/domain/staff';
import { createStaffTask, type StaffRouter } from '../features/sim/domain/staffRouter';
import type { Venue } from '../features/sim/domain/venues';

export const HOUSEKEEPING_IDS: readonly string[] = [
  ...LINEN_TROLLEY_IDS,
  COURIER_ID,
  HAND_TRUCK_LOADED_ID,
  HAND_TRUCK_EMPTY_ID,
];

type Doorway = Pick<Venue, 'tileX' | 'tileZ' | 'tilesX' | 'tilesZ' | 'doors' | 'x' | 'z'>;

function doorSpotsOf(places: readonly Doorway[], network: WalkNetwork): (DoorSpot | null)[] {
  const index = pavingIndexOf(network);
  return places.map((place) => {
    const node = network.nodes[doorsFor(place, index).nodes[0] ?? -1];
    return node ? doorSpotOf(node, place) : null;
  });
}

export const trolleyDoorsOf = (
  lodgings: readonly Lodging[],
  depots: readonly Depot[],
  network: WalkNetwork,
): TrolleyDoors => ({
  lodgings: doorSpotsOf(lodgings, network),
  depots: doorSpotsOf(depots, network),
});

// All five stacks or none: a trolley that jumps from half full to bare reads as a mistake.
export function trolleyModelsOf(
  props: readonly ModelGeometry[],
  trolleys: () => Trolleys,
): { pushes?: PushedModels } {
  const models = LINEN_TROLLEY_IDS.map((id) => props.find((model) => model.id === id));
  if (models.some((model) => model === undefined)) return {};
  return {
    pushes: {
      models: models as ModelGeometry[],
      of: (person) => pushedBy(trolleys(), person),
      parked: () => trolleys().parked,
    },
  };
}

// Shared by every frame: a task read per cleaner per frame must not allocate.
const trolleyTask = createStaffTask();

export function readTrolleys(
  trolleys: Trolleys,
  router: Pick<StaffRouter, 'taskOf'>,
  roles: ArrayLike<StaffRole>,
  doors: TrolleyDoors,
): void {
  clearTrolleys(trolleys, roles.length);
  for (let worker = 0; worker < roles.length; worker++) {
    if (roles[worker] !== 'cleaner') continue;
    readTrolley(trolleys, worker, router.taskOf(worker, trolleyTask), doors);
  }
}

const delivered = (venue: Venue): boolean =>
  (venue.role === 'food' || venue.role === 'drink') &&
  venueOf(familyOf(venue.id))?.deliveries === true;

// A shop no gate reaches gets a stop with no way, which is dealt no round.
export function deliveryStopsOf(
  venues: readonly Venue[],
  gateways: readonly Gateway[],
  network: WalkNetwork,
): DeliveryStop[] {
  const index = pavingIndexOf(network);
  const gates = gateways.map((gateway) => doorsFor(gateway, index).nodes);
  return venues.filter(delivered).map((venue) => ({
    key: venue.key,
    way: wayFromGate(network, doorsFor(venue, index).nodes, gates),
    faceX: venue.x,
    faceZ: venue.z,
  }));
}

export function buildDeliveries(
  stops: readonly DeliveryStop[],
  props: readonly ModelGeometry[],
  lightVolume: BakedLightVolume | null,
): DeliveriesField {
  const find = (id: string) => props.find((model) => model.id === id);
  const courier = find(COURIER_ID);
  const loaded = find(HAND_TRUCK_LOADED_ID);
  const empty = find(HAND_TRUCK_EMPTY_ID);
  return buildDeliveriesField(stops, {
    lightVolume,
    ...(courier ? { courier } : {}),
    ...(loaded ? { loaded } : {}),
    ...(empty ? { empty } : {}),
  });
}
