// A flat, pre-worded value handed to React once per click, so the panel never
// re-renders on a tick. The per-frame activity line goes to the DOM through a ref.

import {
  GUEST_NEEDS,
  TILE_VOXELS,
  type GuestNeed,
  type ModelVenue,
  type VenueRole,
} from '../../../../voxel-gen/voxelgen.ts';
import { venueOf } from '../../catalog/domain/objectTypes';
import { chargeOf, priceOf } from '../../catalog/domain/prices';
import { isRoaming, RESTING, restingOn, sitsDown, type Crowd } from '../../crowd/domain/crowd';
import {
  fullNameOf,
  homeOf,
  partyOf,
  usesWheelchair,
  type Guests,
} from '../../guests/domain/guests';
import type { PartyKind } from '../../guests/domain/parties';
import type { Placement } from '../../layout/domain/resortLayout';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import { chooseVenue } from '../../sim/domain/chooseVenue';
import { bandOf, type ConditionBand, type Works } from '../../sim/domain/condition';
import { expectationWords, type Expectation } from '../../sim/domain/expectations';
import type { Happiness } from '../../sim/domain/happiness';
import { WAGES, type StaffRole } from '../../sim/domain/staff';
import { strongestNeed, type Needs } from '../../sim/domain/needs';
import type { Minded } from '../../sim/domain/nuisance';
import { stayCount, type ThoughtKind, type Thoughts } from '../../sim/domain/thoughts';
import { isNamed, type Venue } from '../../sim/domain/venues';
import { roleTitle, staffName, taskWords, type TaskFacts } from './staffWords';

export type InspectTarget =
  | { readonly person: number }
  | { readonly worker: number }
  | { readonly key: string }
  | null;

export function personOf(target: InspectTarget): number | null {
  return target !== null && 'person' in target ? target.person : null;
}

export function placementKeyOf(target: InspectTarget): string | null {
  return target !== null && 'key' in target ? target.key : null;
}

export function workerOf(target: InspectTarget): number | null {
  return target !== null && 'worker' in target ? target.worker : null;
}

export function namesPlacement(target: InspectTarget, key: string): boolean {
  return target !== null && 'key' in target && target.key === key;
}

export interface PartyMemberView {
  readonly person: number;
  readonly name: string;
  readonly child: boolean;
}

export interface GuestView {
  readonly kind: 'guest';
  readonly person: number;
  readonly name: string;
  readonly child: boolean;
  readonly partyKind: PartyKind;
  readonly family: string;
  readonly members: readonly PartyMemberView[];
  readonly home: { readonly key: string; readonly label: string } | null;
  readonly arrivedOn: number;
  readonly nights: number;
  readonly nightsLeft: number;
  readonly needs: readonly { readonly need: GuestNeed; readonly level: number }[];
  readonly wants: { readonly need: GuestNeed; readonly label: string } | null;
  readonly happiness: number;
  readonly expects: Expectation;
  readonly thought: { readonly kind: ThoughtKind; readonly subject: string | null } | null;
  readonly welcomed: boolean;
  readonly checkedOut: boolean;
  // The tour operator that booked the party; absent for a party that booked itself.
  readonly operator?: string;
}

export interface PlaceView {
  readonly kind: 'place';
  readonly key: string;
  readonly id: string;
  readonly label: string;
  readonly tile: { readonly x: number; readonly z: number };
  // 0 to 1: how pleasant its surroundings are. A bench has a setting as much as a hotel.
  readonly setting: number;
  readonly venue: {
    readonly role: VenueRole;
    readonly capacity: number;
    readonly serves: readonly string[];
    readonly dwell: string;
    readonly beds: number;
    readonly inside: number;
    readonly waiting: number;
    readonly cleanliness: number;
    readonly takings: number;
    // The player's price against the list price, before a lodging's surroundings; null if free.
    readonly price: { readonly list: number; readonly charged: number } | null;
    // Null where nobody swims, so the inspector has nothing to say about a lifeguard.
    readonly lifeguard: LifeguardWatch | null;
    // Broken is closed: guests are turned away until a mechanic has been.
    readonly broken: boolean;
    // The worst smell or noise from a neighbour, by its name; null when hardly anything reaches it.
    readonly nuisance: Minded | null;
  } | null;
  readonly residents: readonly PartyMemberView[];
  // Null for anything that does not age: dressing, paths, and a game that ages nothing.
  readonly condition: ConditionView | null;
  // Who the player may send there; set by the showcase, which knows the roster and the orders.
  readonly send?: SendOffers;
  // Set by the showcase on a bed or a hedge a gardener tends: 1 tidy, 0 overgrown.
  readonly tidiness?: number;
  // Set by the showcase on a venue, which the player may rename; `label` is then its name.
  readonly naming?: VenueNaming;
  // Set by the showcase on a stage: what is on next there this week, or null for nothing.
  readonly programme?: { readonly next: string | null };
  // Set by the showcase while it is still going up.
  readonly building?: Works;
}

export interface ConditionView {
  readonly level: number;
  readonly band: ConditionBand;
  // Null where it is too good to be worth renovating.
  readonly cost: number | null;
  // Null while it is open and nothing is planned.
  readonly works: Works | null;
}

export interface VenueNaming {
  readonly kind: string;
  readonly named: boolean;
  // The model suggests names, so an emptied name draws another rather than going back to `kind`.
  readonly suggested: boolean;
}

// Null where the role has nothing to do there.
export type SendState = 'ready' | 'nobody' | 'sent';

export interface SendOffers {
  readonly mechanic: SendState | null;
  readonly cleaner: SendState | null;
  readonly gardener: SendState | null;
}

type ByRole<T> = { readonly mechanic: T; readonly cleaner: T; readonly gardener?: T };

export interface SendFacts {
  readonly broken: boolean;
  readonly dirty: boolean;
  // Absent for anything a gardener does not tend.
  readonly untidy?: boolean;
  readonly onDuty: ByRole<number>;
  readonly sent: ByRole<boolean>;
}

function sendState(wanted: boolean, onDuty: number, sent: boolean): SendState | null {
  if (!wanted) return null;
  if (sent) return 'sent';
  return onDuty > 0 ? 'ready' : 'nobody';
}

export const sendOffers = (facts: SendFacts): SendOffers => ({
  mechanic: sendState(facts.broken, facts.onDuty.mechanic, facts.sent.mechanic),
  cleaner: sendState(facts.dirty, facts.onDuty.cleaner, facts.sent.cleaner),
  gardener: sendState(
    facts.untidy === true,
    facts.onDuty.gardener ?? 0,
    facts.sent.gardener === true,
  ),
});

// What the task is, worded, goes to the activity line per frame; this is what holds still.
export interface StaffView {
  readonly kind: 'staff';
  readonly worker: number;
  readonly role: StaffRole;
  readonly roleTitle: string;
  readonly name: string;
  readonly onDuty: boolean;
  readonly wage: number;
}

export type SelectionView = GuestView | PlaceView | StaffView;

export function staffView(roles: readonly StaffRole[], worker: number, onDuty: boolean): StaffView {
  const role = roles[worker]!;
  return {
    kind: 'staff',
    worker,
    role,
    roleTitle: roleTitle(role),
    name: staffName(roles, worker),
    onDuty,
    wage: WAGES[role],
  };
}

export const NEED_LABELS: { readonly [need in GuestNeed]: string } = {
  hunger: 'Hunger',
  thirst: 'Thirst',
  energy: 'Energy',
  fun: 'Fun',
  hygiene: 'Hygiene',
  health: 'Health',
};

const MINUTE = 60;
const HOUR = 60 * MINUTE;

export function dwellWording({ min, max }: ModelVenue['dwellSeconds']): string {
  const [unit, suffix] = min >= HOUR ? [HOUR, 'h'] : [MINUTE, 'min'];
  const from = Math.round(min / unit);
  const to = Math.round(max / unit);
  return from === to ? `${from} ${suffix}` : `${from} to ${to} ${suffix}`;
}

function memberOf(guests: Guests, person: number): PartyMemberView {
  return { person, name: fullNameOf(guests, person), child: guests.child[person] === 1 };
}

export interface GuestSpot {
  readonly x: number;
  readonly z: number;
}

function wantsOf(options: {
  guests: Guests;
  needs: Needs;
  venues: readonly Venue[];
  person: number;
  at: GuestSpot;
}): GuestView['wants'] {
  const { guests, needs, venues, person, at } = options;
  const choice = chooseVenue({ needs, guests, person, venues, x: at.x, z: at.z });
  return choice === null ? null : { need: choice.need, label: venues[choice.venue]!.label };
}

// Health only once it is down: a full health bar on every guest says nothing.
function needsShown(needs: Needs, person: number): GuestView['needs'] {
  const shown = GUEST_NEEDS.map((need) => ({ need, level: needs.level[need][person]! }));
  const health = needs.level.health[person]!;
  return health < 1 ? [...shown, { need: 'health', level: health }] : shown;
}

export function guestView(parts: {
  readonly guests: Guests;
  readonly needs: Needs;
  readonly happiness: Happiness;
  readonly venues: readonly Venue[];
  readonly person: number;
  readonly day: number;
  readonly at: GuestSpot;
  readonly thought: GuestView['thought'];
  readonly thoughts?: Thoughts;
  readonly operator?: string | null;
}): GuestView {
  const { guests, needs, happiness, venues, person, day, at, thought, thoughts } = parts;
  const party = guests.parties[guests.party[person]!]!;
  const home = homeOf(guests, person);
  const arrivedOn = guests.arrivedOn[person]!;
  const nights = guests.nights[person]!;
  return {
    kind: 'guest',
    ...memberOf(guests, person),
    partyKind: party.kind,
    family: party.family,
    members: partyOf(guests, person).map((member) => memberOf(guests, member)),
    home: home ? { key: home.key, label: home.label } : null,
    arrivedOn,
    nights,
    nightsLeft: arrivedOn + nights - day,
    needs: needsShown(needs, person),
    wants: wantsOf({ guests, needs, venues, person, at }),
    happiness: happiness.level[person] ?? 0,
    expects: expectationWords(happiness.expects[person] ?? 0),
    thought,
    welcomed: thoughts !== undefined && stayCount(thoughts, person, 'welcomed') > 0,
    checkedOut: false,
    ...(parts.operator ? { operator: parts.operator } : {}),
  };
}

export const CHECKED_OUT_LINE = 'Checked out and left the resort';

// By party too: a body checked out is handed to the next party to arrive.
export const isStaying = (
  guests: Pick<Guests, 'present' | 'party'>,
  person: number,
  party: number,
): boolean => guests.present[person] === 1 && guests.party[person] === party;

export const guestStillHere = (view: SelectionView | null): view is GuestView =>
  view?.kind === 'guest' && !view.checkedOut;

// What the panel last knew of them is kept, as the body now belongs to somebody else.
export const checkedOutView = (last: SelectionView | null, person: number): GuestView | null =>
  last?.kind === 'guest' && last.person === person ? { ...last, checkedOut: true } : null;

// Coming is a lifeguard on the way, who does not yet make the water any safer.
export type LifeguardWatch = 'watching' | 'coming' | 'nobody';

export interface PlaceOccupancy {
  readonly inside: number;
  readonly waiting: number;
}

function priceShown(id: string, factor = 1): NonNullable<PlaceView['venue']>['price'] {
  const list = priceOf(id);
  return list > 0 ? { list, charged: chargeOf(id, factor) } : null;
}

// A whiff nobody would mention: below it the row would name a neighbour for nothing.
const NUISANCE_SHOWN_FROM = 0.05;

const shownNuisance = (nuisance: Minded | null | undefined): Minded | null =>
  nuisance && nuisance.felt >= NUISANCE_SHOWN_FROM ? nuisance : null;

export function placeView(parts: {
  readonly placement: Placement;
  readonly label: string;
  readonly guests: Guests;
  readonly occupancy: PlaceOccupancy | null;
  readonly setting: number;
  // Null means spotless: a fixture, or a venue so new the router has not seen it.
  readonly cleanliness?: number | null;
  readonly takings?: number;
  readonly lifeguard?: LifeguardWatch;
  readonly broken?: boolean;
  // The factor the player set on its family; omitted, list price.
  readonly factor?: number;
  readonly condition?: Omit<ConditionView, 'band'> | null;
  readonly nuisance?: Minded | null;
}): PlaceView {
  const {
    placement,
    label,
    guests,
    occupancy,
    setting,
    cleanliness = null,
    takings = 0,
    lifeguard = 'nobody',
    broken = false,
  } = parts;
  const venue = venueOf(placement.id);
  const home = guests.homes.findIndex((candidate) => candidate.key === placement.key);
  const residents: PartyMemberView[] = [];
  if (home !== -1) {
    for (let i = 0; i < guests.count; i++) {
      if (guests.home[i] === home) residents.push(memberOf(guests, i));
    }
  }
  return {
    kind: 'place',
    key: placement.key,
    id: placement.id,
    label,
    tile: { x: placement.tileX, z: placement.tileZ },
    setting,
    venue: venue
      ? {
          role: venue.role,
          capacity: venue.capacity,
          serves: (venue.satisfies ?? []).map((relief) => NEED_LABELS[relief.need]),
          dwell: dwellWording(venue.dwellSeconds),
          beds: venue.beds ?? 0,
          inside: occupancy?.inside ?? 0,
          waiting: occupancy?.waiting ?? 0,
          cleanliness: cleanliness ?? 1,
          takings,
          price: priceShown(placement.id, parts.factor),
          lifeguard: venue.bathing === true ? lifeguard : null,
          broken,
          nuisance: shownNuisance(parts.nuisance),
        }
      : null,
    residents,
    condition: parts.condition ? { ...parts.condition, band: bandOf(parts.condition.level) } : null,
  };
}

const NEED_MOODS: { readonly [need in GuestNeed]: string } = {
  hunger: 'Hungry',
  thirst: 'Thirsty',
  energy: 'Tired',
  fun: 'Bored',
  hygiene: 'Grubby',
  health: 'Hurt',
};

const PLACES: readonly string[] = ['First', 'Second', 'Third', 'Fourth'];

export function placeWording(slot: number): string {
  return PLACES[slot] ?? `${slot + 1}th`;
}

// `named` only on a venue with a name of its own, which reads without "the".
export type Errand =
  | { readonly kind: 'walking'; readonly to: string; readonly home: boolean; readonly named?: true }
  | { readonly kind: 'waiting'; readonly at: string; readonly place: number; readonly named?: true }
  | { readonly kind: 'inside'; readonly at: string; readonly named?: true }
  | { readonly kind: 'asleep'; readonly at: string }
  | { readonly kind: 'home'; readonly at: string }
  | { readonly kind: 'beach'; readonly stage: BeachStage }
  | { readonly kind: 'checking-in'; readonly at: string; readonly named?: true }
  | { readonly kind: 'checking-out'; readonly at: string; readonly named?: true }
  | { readonly kind: 'bags'; readonly stage: BagsStage }
  | { readonly kind: 'leaving' }
  | null;

type BeachStage = 'arriving' | 'resting' | 'leaving';

type BagsStage = 'to-room' | 'fetching';

// As the router's LuggageStage, which this module does not import.
type LuggageStage = BagsStage | 'checking-out' | 'to-gate';

const BAGS_WALKS: { readonly [stage in BagsStage]: string } = {
  'to-room': 'Taking the bags to the room',
  fetching: 'Fetching the bags',
};

const BEACH_WALKS: { readonly [stage in BeachStage]: string } = {
  arriving: 'Walking to the beach',
  resting: 'On the beach',
  leaving: 'Walking back from the beach',
};

interface Named {
  readonly label: string;
  readonly kind?: string;
}

const namedIf = (place: Named): { readonly named?: true } =>
  isNamed(place) ? { named: true } : {};

const refer = (label: string, named: true | undefined): string => (named ? label : `the ${label}`);

// Typed structurally so this module never imports the router.
export interface ErrandFacts {
  readonly visit: {
    readonly venue: Named;
    readonly waiting: boolean;
    readonly place: number;
  } | null;
  readonly goal: Named | null;
  readonly home: Named | null;
  readonly asleep: boolean;
  // Home and up, before bed or after waking.
  readonly atHome?: boolean;
  readonly beach: BeachStage | null;
  readonly checkingIn?: boolean;
  readonly leaving?: boolean;
  readonly luggage?: LuggageStage | null;
}

// Beach before a visit, because the router counts a beach stay as inside the Beach.
// Home before a goal, because a guest turned for bed keeps their party's stale goal.
export function errandOf(facts: ErrandFacts): Errand {
  return restingErrand(facts) ?? deskErrand(facts) ?? visitErrand(facts) ?? walkErrand(facts);
}

function restingErrand({ asleep, atHome, home, beach }: ErrandFacts): Errand {
  if (asleep && home) return { kind: 'asleep', at: home.label };
  if (atHome && home) return { kind: 'home', at: home.label };
  return beach ? { kind: 'beach', stage: beach } : null;
}

// The desk may be the goal or the visit; a walk home at night goes first either way.
function deskErrand({ visit, goal, home, checkingIn, luggage }: ErrandFacts): Errand {
  const desk = visit?.venue ?? goal;
  if (!desk) return null;
  if (checkingIn && !home) return { kind: 'checking-in', at: desk.label, ...namedIf(desk) };
  return luggage === 'checking-out'
    ? { kind: 'checking-out', at: desk.label, ...namedIf(desk) }
    : null;
}

function visitErrand({ visit }: ErrandFacts): Errand {
  if (!visit) return null;
  const { venue } = visit;
  return visit.waiting
    ? { kind: 'waiting', at: venue.label, place: visit.place, ...namedIf(venue) }
    : { kind: 'inside', at: venue.label, ...namedIf(venue) };
}

function walkErrand({ goal, home, leaving, luggage }: ErrandFacts): Errand {
  if (luggage === 'to-room' || luggage === 'fetching') return { kind: 'bags', stage: luggage };
  if (leaving) return { kind: 'leaving' };
  if (home) return { kind: 'walking', to: home.label, home: true };
  return goal ? { kind: 'walking', to: goal.label, home: false, ...namedIf(goal) } : null;
}

type Moving = 'Walking' | 'Rolling';

type Kinded<K> = Extract<NonNullable<Errand>, { readonly kind: K }>;

const WORDINGS: {
  readonly [K in NonNullable<Errand>['kind']]: (errand: Kinded<K>, moving: Moving) => string;
} = {
  walking: (errand, moving) =>
    `${moving} ${errand.home ? 'home ' : ''}to ${refer(errand.to, errand.named)}`,
  inside: (errand) => `Inside ${refer(errand.at, errand.named)}`,
  asleep: (errand) => `Asleep at the ${errand.at}`,
  home: (errand) => `At home at the ${errand.at}`,
  beach: (errand) => BEACH_WALKS[errand.stage],
  'checking-in': (errand) => `Checking in at ${refer(errand.at, errand.named)}`,
  'checking-out': (errand) => `Checking out at ${refer(errand.at, errand.named)}`,
  bags: (errand) => BAGS_WALKS[errand.stage],
  leaving: () => 'Leaving the resort',
  waiting: (errand) =>
    `${placeWording(errand.place)} in the line at ${refer(errand.at, errand.named)}`,
};

function errandWording(errand: NonNullable<Errand>, moving: Moving = 'Walking'): string {
  const words = WORDINGS[errand.kind] as (errand: NonNullable<Errand>, moving: Moving) => string;
  return words(errand, moving);
}

function stillWording(
  crowd: Crowd,
  person: number,
  resting: number,
  errand: Errand,
): string | null {
  if (errand === null || errand.kind === 'walking') return null;
  if (errand.kind === 'beach') {
    if (errand.stage !== 'resting') return null;
    return `${sitsDown(resting) ? 'Sitting' : 'Lying'} on the beach`;
  }
  if (isRoaming(crowd, person) || resting === RESTING.lying) return null;
  return errandWording(errand);
}

function doingNow(
  crowd: Crowd,
  person: number,
  resting: number,
  errand: Errand,
  moving: Moving,
): string {
  if (sitsDown(resting)) return 'Sitting';
  if (resting === RESTING.lying) return 'Lying down';
  if (resting === DRAWN_POSE.photo) return 'Taking a photo';
  if (resting === DRAWN_POSE.pet) return 'Petting an animal';
  if (isRoaming(crowd, person)) return 'On the beach';
  return errand === null ? moving : errandWording(errand, moving);
}

// Allocates a short string per frame on purpose: only for the selected guest, and
// the overlay skips unchanged DOM writes.
export function activityLine(
  crowd: Crowd,
  needs: Needs,
  guests: Guests,
  person: number,
  errand: Errand,
): string {
  if (person >= crowd.count) return 'Nowhere to walk';
  if (errand?.kind === 'asleep') return errandWording(errand);
  const wanted = strongestNeed(needs, guests, person);
  const mood = wanted === null ? '' : `${NEED_MOODS[wanted.need]} · `;
  const resting = restingOn(crowd, person);
  const still = stillWording(crowd, person, resting, errand);
  if (still !== null) return `${mood}${still}`;

  const moving = usesWheelchair(guests, person) ? 'Rolling' : 'Walking';
  return `${mood}${doingNow(crowd, person, resting, errand, moving)}`;
}

// Per frame for the inspected worker, as activityLine is for a guest. The cart is a cleaner's
// alone, and nobody off duty has a tile worth naming.
export function staffLine(
  facts: TaskFacts,
  load: number,
  spellsPerLoad: number,
  at: { readonly x: number; readonly z: number },
): string {
  const words = taskWords(facts);
  if (facts.kind === 'off') return words;
  const cart = facts.role === 'cleaner' ? ` · cart ${load} of ${spellsPerLoad}` : '';
  const tileX = Math.floor(at.x / TILE_VOXELS);
  const tileZ = Math.floor(at.z / TILE_VOXELS);
  return `${words}${cart} · tile ${tileX}, ${tileZ}`;
}
