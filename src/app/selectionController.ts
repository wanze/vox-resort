import { operatorOf } from '../features/bookings/domain/bookings';
import { namesOf, objectTypeById } from '../features/catalog/domain/objectTypes';
import { buildTicks } from '../features/construction/domain/construction';
import type { Placement } from '../features/layout/domain/resortLayout';
import { cleanliness, NEEDS_CLEANING } from '../features/sim/domain/upkeep';
import { NEEDS_TENDING } from '../features/sim/domain/gardens';
import { isBroken } from '../features/sim/domain/breakdowns';
import { latestOf } from '../features/sim/domain/thoughts';
import { factorOf } from '../features/sim/domain/pricing';
import { sceneryOver } from '../features/sim/domain/scenery';
import { mindedAt, type Minded } from '../features/sim/domain/nuisance';
import type { ResortClock } from '../features/sim/domain/resortClock';
import type { StaffRole } from '../features/sim/domain/staff';
import { takingsOf } from '../features/sim/domain/takings';
import {
  createStaffTask,
  SPELLS_PER_LOAD,
  type Order,
  type OrderRole,
  type StaffRouter,
} from '../features/sim/domain/staffRouter';
import { isNamed, type Venue } from '../features/sim/domain/venues';
import { conditionShown } from '../features/resort-sim/domain/ageing';
import { nuisanceLive, venueIndexOf } from '../features/resort-sim/domain/visits';
import { nextAt } from '../features/events/domain/programmeView';
import { SHOWN } from '../features/choreography/domain/casting';
import {
  activityLine,
  CHECKED_OUT_LINE,
  checkedOutView,
  errandOf,
  guestStillHere,
  guestView,
  isStaying,
  personOf,
  placementKeyOf,
  placeView,
  sendOffers,
  staffLine,
  staffView,
  workerOf,
  type Errand,
  type InspectTarget,
  type LifeguardWatch,
  type PlaceView,
  type SelectionView,
  type SendFacts,
} from '../features/inspect/domain/selection';
import type { OrderSpot } from '../features/hud/domain/markers';
import { taskFactsOf, writeDrawn } from '../features/hud/adapters/staffPinner';
import type { Resort } from './showcase';

function lifeguardAt(router: StaffRouter, venue: number): LifeguardWatch {
  if (router.watching(venue)) return 'watching';
  return router.guarded(venue) ? 'coming' : 'nobody';
}

// A venue goes by its name, which the type's label in the view gives way to.
// A lodging, which is no venue, is minded only asleep, so it shows the night just past.
const nuisanceShown = (resort: Resort, venue: number, key: string): Minded | null =>
  venue >= 0
    ? mindedAt(resort.nuisance, resort.venues, venue, nuisanceLive(resort))
    : (resort.lastNightNoise.get(key) ?? null);

const withSite = (view: PlaceView, constructing: ReadonlyMap<string, number>): PlaceView => {
  const until = constructing.get(view.key);
  if (until === undefined) return view;
  const from = until - buildTicks(objectTypeById(view.id).model);
  return { ...view, building: { kind: 'building', from, until } };
};

const withNaming = (view: PlaceView, venue: Venue | undefined): PlaceView =>
  venue === undefined
    ? view
    : {
        ...view,
        label: venue.label,
        naming: {
          kind: venue.kind ?? venue.label,
          named: isNamed(venue),
          suggested: namesOf(venue.id).length > 0,
        },
      };

// Only a stage has a programme to show.
const withProgramme = (resort: Resort, view: PlaceView, venue: number, now: number): PlaceView =>
  resort.venues[venue]?.stage === true
    ? { ...view, programme: { next: nextAt(resort.events.programme, view.key, now) } }
    : view;

// A venue can be sent a mechanic or a cleaner, and a bed or a hedge a gardener; a lodging or the
// rest of the dressing has nothing for anybody.
function withSends(resort: Resort, view: PlaceView, venue: number): PlaceView {
  if (venue >= 0) return { ...view, send: sendOffers(sendFactsOf(resort, venue)) };
  const planting = resort.gardens.byKey.get(view.key) ?? -1;
  if (planting < 0) return view;
  const tidiness = resort.gardens.tidiness[planting]!;
  const sent = resort.staffRouter
    .ordersOf()
    .some((order) => order.role === 'gardener' && order.planting === planting);
  const send = sendOffers({
    broken: false,
    dirty: false,
    untidy: tidiness < NEEDS_TENDING,
    onDuty: { mechanic: 0, cleaner: 0, gardener: onDutyAs(resort, 'gardener') },
    sent: { mechanic: false, cleaner: false, gardener: sent },
  });
  return { ...view, tidiness, send };
}

const onDutyAs = (resort: Resort, role: StaffRole): number =>
  resort.staffPool.role.filter((each, worker) => each === role && resort.duty[worker] === 1).length;

function sendFactsOf(resort: Resort, venue: number): SendFacts {
  const sent = (role: OrderRole): boolean =>
    resort.staffRouter.ordersOf().some((order) => order.role === role && order.venue === venue);
  return {
    broken: isBroken(resort.breakdowns, venue),
    dirty: cleanliness(resort.upkeep, venue) < NEEDS_CLEANING,
    onDuty: { mechanic: onDutyAs(resort, 'mechanic'), cleaner: onDutyAs(resort, 'cleaner') },
    sent: { mechanic: sent('mechanic'), cleaner: sent('cleaner') },
  };
}

// Where advice and markers name it: a venue or a planting by its origin tile.
function orderSpotsOf(resort: Resort, orders: readonly Order[]): readonly OrderSpot[] {
  const { tilesX } = resort.litter;
  return orders.flatMap((order) => {
    const venue = resort.venues[order.venue] ?? resort.gardens.plantings[order.planting];
    if (venue) return [{ role: order.role, tileX: venue.tileX, tileZ: venue.tileZ }];
    if (order.tile < 0) return [];
    return [
      { role: order.role, tileX: order.tile % tilesX, tileZ: Math.floor(order.tile / tilesX) },
    ];
  });
}

const shiftChanged = (view: SelectionView | null, working: boolean): boolean =>
  view?.kind === 'staff' && view.onDuty !== working;

interface SelectionParts {
  readonly resort: () => Resort;
  readonly clock: Pick<ResortClock, 'day' | 'ticks'>;
  readonly placementOf: (key: string) => Placement | undefined;
  readonly onSelectionChange: (view: SelectionView | null) => void;
  readonly onOrdersChange: (orders: readonly OrderSpot[]) => void;
}

export interface SelectionController {
  select(target: InspectTarget): void;
  // Words the open panel again, for a day, an edit or an order that changed it under the player.
  reword(): void;
  target(): InspectTarget;
  inspectLine(): string | null;
  tellOrders(): void;
}

export function createSelectionController(parts: SelectionParts): SelectionController {
  const { resort: current, clock, placementOf, onSelectionChange, onOrdersChange } = parts;

  // The index, not the view: the view is rebuilt on a new day or an edit, and the live line needs
  // the index.
  let selected: InspectTarget = null;
  let selectedOn = clock.day;
  // Kept to tell when a worker's shift has changed under their open panel, and to keep a guest's
  // once they check out.
  let selectedView: SelectionView | null = null;
  // The party the inspected guest was picked in.
  let selectedParty = -1;

  const checkedOut = (person: number): boolean =>
    !isStaying(current().guests, person, selectedParty);

  const guestAt = (person: number): SelectionView | null =>
    checkedOut(person) ? checkedOutView(selectedView, person) : guestHere(person);

  const guestHere = (person: number): SelectionView => {
    const { guests, needs, happiness, venues, crowd, thoughts, cast, bookings } = current();
    // Where they are drawn; somebody hidden indoors is where the crowd holds them, in the venue.
    const drawn = cast.shown[person] === SHOWN.placed ? cast : crowd.crowd;
    const at = { x: drawn.x[person] ?? 0, z: drawn.z[person] ?? 0 };
    const thought = latestOf(thoughts, person);
    return guestView({
      guests,
      needs,
      happiness,
      venues,
      person,
      day: clock.day,
      at,
      thought,
      thoughts,
      operator: operatorOf(bookings, guests.party[person]!),
    });
  };

  const workerAt = (worker: number): SelectionView | null => {
    const { staffPool: pool, duty } = current();
    if (worker < 0 || worker >= pool.count) return null;
    return staffView(pool.role, worker, duty[worker] === 1);
  };

  const somebodyAt = (target: { readonly person: number } | { readonly worker: number }) =>
    'person' in target ? guestAt(target.person) : workerAt(target.worker);

  const viewOf = (target: InspectTarget): SelectionView | null => {
    if (!target) return null;
    if (!('key' in target)) return somebodyAt(target);
    const placement = placementOf(target.key);
    if (!placement) return null;
    const resort = current();
    const { guests, router } = resort;
    // By key: the venue list is the router's numbering; -1 reads as spotless.
    const venue = venueIndexOf(resort, placement.key);
    const view = placeView({
      placement,
      label: objectTypeById(placement.id).label,
      guests,
      occupancy: router.occupancyOf(placement.key),
      setting: sceneryOver(resort.scenery, placement),
      cleanliness: cleanliness(resort.upkeep, venue),
      takings: takingsOf(resort.takings, placement.key),
      lifeguard: lifeguardAt(resort.staffRouter, venue),
      broken: isBroken(resort.breakdowns, venue),
      factor: factorOf(resort.prices, placement.id),
      condition: conditionShown(resort, placement.key, clock.ticks),
      nuisance: nuisanceShown(resort, venue, placement.key),
    });
    const offered = withProgramme(resort, withSends(resort, view, venue), venue, clock.ticks);
    return withSite(withNaming(offered, resort.venues[venue]), resort.constructing);
  };

  const show = (target: InspectTarget): void => {
    const view = viewOf(target);
    selected = view ? target : null;
    selectedView = view;
    selectedOn = clock.day;
    onSelectionChange(view);
  };

  const select = (target: InspectTarget): void => {
    const person = personOf(target);
    selectedParty = person === null ? -1 : (current().guests.party[person] ?? -1);
    show(target);
  };

  // The one place selection wording and router facts meet, so neither imports the other.
  const errandFor = (person: number): Errand => {
    const { router } = current();
    return errandOf({
      visit: router.visitOf(person),
      goal: router.goalOf(person),
      home: router.homewardTo(person),
      asleep: router.isAsleep(person),
      atHome: router.awakeAtHome(person) >= 0,
      beach: router.stayOf(person),
      checkingIn: router.isArriving(person),
      leaving: router.isLeaving(person),
      luggage: router.luggageOf(person),
    });
  };

  let toldOrders: readonly Order[] | null = null;

  // The panel of a building an order names says who is on the way, so it is worded again.
  const tellOrders = (): void => {
    const resort = current();
    const orders = resort.staffRouter.ordersOf();
    if (orders === toldOrders) return;
    toldOrders = orders;
    onOrdersChange(orderSpotsOf(resort, orders));
    rewordPlace();
  };

  const rewordPlace = (): void => {
    if (placementKeyOf(selected) !== null) show(selected);
  };

  const workerTask = createStaffTask();
  const workerAtNow = { x: 0, y: 0, z: 0 };

  const workerLine = (worker: number): string => {
    const resort = current();
    if (shiftChanged(selectedView, resort.duty[worker] === 1)) show(selected);
    const task = resort.staffRouter.taskOf(worker, workerTask);
    const at = writeDrawn(resort, worker, workerAtNow);
    return staffLine(taskFactsOf(resort, worker, task), task.load, SPELLS_PER_LOAD, at);
  };

  const inspectLine = (): string | null => {
    if (selected !== null && clock.day !== selectedOn) show(selected);
    const worker = workerOf(selected);
    return worker === null ? guestLine() : workerLine(worker);
  };

  const guestLine = (): string | null => {
    const person = personOf(selected);
    if (person === null) return null;
    if (checkedOut(person)) return leftLine();
    const { crowd, needs, guests } = current();
    return activityLine(crowd.crowd, needs, guests, person, errandFor(person));
  };

  // The panel is worded once more, as checked out, the first frame they are gone.
  const leftLine = (): string => {
    if (guestStillHere(selectedView)) show(selected);
    return CHECKED_OUT_LINE;
  };

  return {
    select,
    reword: () => show(selected),
    target: () => selected,
    inspectLine,
    tellOrders,
  };
}
