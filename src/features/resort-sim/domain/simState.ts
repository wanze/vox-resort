import { type BookingsState, createBookings } from '../../bookings/domain/bookings';
import { type Crowd, createCrowd, takeOffPlot } from '../../crowd/domain/crowd';
import {
  type EventsState,
  type PartyRuns,
  createEvents,
  createPartyRuns,
} from '../../events/domain/eventRuns';
import {
  BUILT_INS,
  type EventSite,
  type Occurrence,
  withBuiltIns,
} from '../../events/domain/programme';
import { welcomeSitesOf } from '../../events/domain/sites';
import {
  type Guests,
  bedCount,
  checkOutParty,
  createGuests,
  makeBeds,
  paceOf,
} from '../../guests/domain/guests';
import { type LandRights, rightsOf } from '../../land/domain/landRights';
import { type Random, createRandom } from '../../layout/domain/random';
import type { ResortPlan } from '../../layout/domain/resortPlan';
import type { Shore } from '../../layout/domain/shoreline';
import type { VenueNames } from '../../naming/domain/venueNames';
import { type Footfall, createFootfall } from '../../overlays/domain/overlays';
import type { Plot } from '../../resort-prep/domain/prepareResort';
import { type Breakdowns, createBreakdowns } from '../../sim/domain/breakdowns';
import type { CartStand } from '../../sim/domain/cartStands';
import { conditionOf, type Condition } from '../../sim/domain/condition';
import {
  type DayCounts,
  type DayReport,
  countDeparture,
  countReview,
  startDay,
} from '../../sim/domain/dayReport';
import type { Depot } from '../../sim/domain/depots';
import type { Gateway } from '../../sim/domain/gateways';
import { type Happiness, createHappiness } from '../../sim/domain/happiness';
import { type Ledger, OPENING_BALANCE, createLedger } from '../../sim/domain/ledger';
import { type Carrying, type Litter, createCarrying, createLitter } from '../../sim/domain/litter';
import type { Lodging } from '../../sim/domain/lodgings';
import { type Needs, createNeeds, relieve } from '../../sim/domain/needs';
import { LATE_NIGHT_RELIEF, isBedtime } from '../../sim/domain/night';
import { factorOf, LIST_PRICES, venuePull, type Prices } from '../../sim/domain/pricing';
import { type Rating, ratingFor } from '../../sim/domain/rating';
import { createPrestige, type Prestige } from '../../sim/domain/prestige';
import { type Review, keepReview } from '../../sim/domain/reviews';
import { type Router, createRouter } from '../../sim/domain/router';
import {
  type Season,
  type SeasonReport,
  type SeasonTally,
  firstSeason,
  startTally,
} from '../../sim/domain/season';
import { type Photos, createPhotos, forgetPhotos } from '../../sim/domain/photos';
import { createPathCrowds, type PathCrowds } from '../../sim/domain/pathCrowds';
import { createVenueUse, type VenueUse } from '../../sim/domain/venueUse';
import { feltAt, type Nuisance, type NuisanceLive } from '../../sim/domain/nuisance';
import { createNightNoise, type NightNoise, type NoisyNight } from '../../sim/domain/nightNoise';
import type { SceneryField } from '../../sim/domain/scenery';
import { createGardens, type Gardens } from '../../sim/domain/gardens';
import type { Placement } from '../../layout/domain/resortLayout';
import type { ShadeMap } from '../../sim/domain/shade';
import {
  type Roster,
  type StaffingLevel,
  type Staff,
  onDuty,
  rosterFor,
  rosterOf,
  SEEDED_STAFF,
  staffPool,
  workplacesOf,
} from '../../sim/domain/staff';
import { type StaffRouter, createStaffRouter } from '../../sim/domain/staffRouter';
import type { VenueTakings } from '../../sim/domain/takings';
import {
  type ThoughtTally,
  type Thoughts,
  createDay,
  createThoughts,
} from '../../sim/domain/thoughts';
import { type Upkeep, createUpkeep } from '../../sim/domain/upkeep';
import type { Venue } from '../../sim/domain/venues';
import type { Moment, Views } from '../../sim/domain/views';
import type { Weather } from '../../sim/domain/weather';
import { bookedPartyLeft } from './bookingSteps';
import { NO_HOSTED } from './eventSteps';
import { dogRosterFor } from '../../pets/domain/owners';
import { dogPause } from './dogSteps';
import { catPause } from './catSteps';
import type { CatLookup } from '../../wildlife/domain/petting';
import { NO_MOMENT, photoPause } from './photoSteps';
import type { PlotFacts } from './plotFacts';
import { litterWindowOf, pavingIndexOf } from './staffing';
import { servedPlaces } from '../../sim/domain/service';
import {
  hear,
  nuisanceNow,
  reviewOfParty,
  serveAt,
  stepLitterAt,
  thirstyAt,
  visitMade,
} from './visits';
import { isOutTonight, nightEarsOf, type NightEars } from './nights';
import { dawnStayOf } from './sunrise';

export interface CrowdHolder {
  readonly crowd: Crowd;
}

export interface SimState {
  readonly plot: Plot;
  readonly crowd: CrowdHolder;
  // A second crowd: a guest's variant indexes the guest models, and HUD counts are about guests.
  readonly staff: CrowdHolder;
  // Rebuilt rather than updated on an edit: its flow fields are indexed by node, and an edit
  // renumbers nodes.
  readonly staffRouter: StaffRouter;
  readonly staffPool: Staff;
  staffing: StaffingLevel;
  // A factor per family on the list price, set on the Prices tab.
  prices: Prices;
  recommended: Roster;
  roster: Roster;
  // Who is hired to work; the HUD counts it, and it does not change at night.
  duty: Uint8Array;
  // Per worker, gone home for the night; cleared at STAFF_BACK_AT, and saved.
  staffOff: Uint8Array;
  // The duty less anybody off for the night. Read late by the staff router, so it is swapped
  // rather than written into.
  onShift: Uint8Array;
  // Null on a plot that owns all of itself; bought into in place, and saved from here.
  readonly rights: LandRights | null;
  readonly guests: Guests;
  readonly needs: Needs;
  readonly happiness: Happiness;
  // Per guest, the tick a waiter last brought them a drink, or -1: only drawn, so never saved.
  readonly servedAt: Int32Array;
  // Replaced by a load; an edit keeps it, dropping the bookings of a stage pulled down.
  events: EventsState;
  // Group bookings from tour operators; saved beside the events, never drawn from the arrivals.
  bookings: BookingsState;
  // Per venue, refreshed once a frame, so the staff router's question is an array read.
  eventBooked: Uint8Array;
  eventShowing: Uint8Array;
  // A resident DJ plays while the venue is open: a show with or without an animator. Refreshed
  // with the clock, as the first resort is built before the clock exists.
  djOn: Uint8Array;
  hosted: readonly { readonly venue: number; readonly until: number }[];
  // Per party, the run it is invited to: the router asks per guest per tick.
  invited: PartyRuns;
  // Per party, kept up from noon for tonight's show.
  keen: Uint8Array;
  keenShow: Occurrence | null;
  // Per party, the tick its night out ends, or -1: hashed afresh every hour, so never saved.
  nightOutUntil: Int32Array;
  // Out tonight, but nothing late served them; cleared at check-in.
  readonly homeEarly: Set<number>;
  // Still out at ten, so they wake tired; cleared at check-in.
  readonly nightOwls: Set<number>;
  // Today's runs called off or put off, so nobody is kept up for them; cleared at check-in.
  readonly settled: Set<string>;
  // The lanterns stay on the sand on a fireworks night.
  fireworksNight: boolean;
  // Replaced wholesale on an edit rather than patched, so it cannot drift from what stands.
  venues: readonly Venue[];
  // By key, which a rename keeps, so it is replaced only with the venues on an edit.
  venueIndex: ReadonlyMap<string, number>;
  // The venues as the router lists them, the beach last: where an event can be held.
  siteVenues: readonly Venue[];
  // By key like venueIndex, so the beach, which no venue list holds, is found too.
  siteVenueIndex: ReadonlyMap<string, number>;
  // Only the venues that hire craft out, at their venueIndex, so a hire costs no scan of all.
  rentalVenues: ReadonlyMap<string, number>;
  // Biggest first, sorted once per edit rather than each time the events are asked.
  stages: readonly EventSite[];
  // The owned sand.
  beachTiles: number;
  // Drawn once per venue and carried by key, so building a second bar never renames the first.
  names: VenueNames;
  lodgings: readonly Lodging[];
  // Homes are sorted by beds, lodgings stand in placement order; rebuilt with both on an edit.
  homeOfLodging: Int32Array;
  // The inverse, so a sleeper's lodging is an array read; rebuilt with it.
  lodgingOfHome: Int32Array;
  gateways: readonly Gateway[];
  depots: readonly Depot[];
  // Dirt is carried across by key when venues are replaced, so paving one tile does not scrub the
  // plot.
  upkeep: Upkeep;
  // Carried by key like the dirt, so paving a tile does not mend a broken slide.
  breakdowns: Breakdowns;
  // Off where the resort ages nothing, as the sim report's and the tests' do.
  readonly ageing: boolean;
  condition: Condition;
  // The last check-in's wear by key, which debug mode repeats for a skip; never saved.
  lastWear: ReadonlyMap<string, number>;
  renovating: ReadonlyMap<string, number>;
  closing: ReadonlyMap<string, number>;
  // Placement key to the tick its building is finished; the edit mode raises it then.
  constructing: ReadonlyMap<string, number>;
  // Key to the tick a storm battered it, for a day; never saved, so a load forgets the news only.
  stormHits: ReadonlyMap<string, number>;
  // Set through a storm and spent the first hour after it; never saved, so a load mid-storm leaves
  // the sand clean.
  washUpDue: boolean;
  // Replaced on an edit rather than patched: a moved tree takes its reach with it. Spread again on
  // the hour from the placements below, as the beds wilt and are tended.
  scenery: SceneryField;
  sceneryPlacements: readonly Placement[];
  // Carried by key across an edit, as the upkeep is.
  gardens: Gardens;
  // Per node, so replaced on an edit, which renumbers nodes.
  unlit: Float32Array;
  // Replaced on an edit, as the scenery is.
  views: Views;
  // Replaced on an edit, as the scenery is.
  nuisance: Nuisance;
  // The lodgings as listeners, the venues as sources; replaced on an edit, as the scenery is.
  lodgingNuisance: Nuisance;
  // Per person and per lodging, so rebuilt empty on an edit; never saved.
  nightNoise: NightNoise;
  // By lodging key, settled each morning, so kept across an edit; never saved.
  lastNightNoise: ReadonlyMap<string, NoisyNight>;
  // Built once, so the night's pass each frame allocates nothing.
  readonly nightEars: NightEars;
  // Refreshed once a frame from the clock, so a guest reaching a node reads an object, not the
  // clock.
  moment: Moment;
  // Kept across an edit but for the heat, which is per node.
  readonly photos: Photos;
  // Replaced on an edit, as the scenery is.
  shade: ShadeMap;
  // Kept across an edit, pruned to what is still paved or open sand: planting a hedge does not
  // sweep the plot.
  readonly litter: Litter;
  // Per node, so replaced empty on an edit, which renumbers nodes.
  footfall: Footfall;
  // Per node, so replaced empty on an edit, which renumbers nodes; never saved.
  pathCrowds: PathCrowds;
  // By venue key, so kept across an edit; never saved, as a day's crowds come back within it.
  readonly venueUse: VenueUse;
  // Per guest body, never replaced: a wrapper in hand outlasts an edit.
  readonly carrying: Carrying;
  // Per guest body too, and forgotten at check-in, when the body becomes somebody else.
  readonly thoughts: Thoughts;
  // Cleared each morning with the router's counters, so the panel speaks for today.
  readonly thoughtDay: Map<string, ThoughtTally>;
  reviews: readonly Review[];
  // From one check-in to the next, as the books run.
  today: DayCounts;
  history: readonly DayReport[];
  // Replaced on an edit, as the scenery is.
  binCover: Uint8Array;
  cartStands: readonly CartStand[];
  unreachable: ReadonlySet<string>;
  rating: Rating;
  // Tycoon's building gate; a sandbox keeps it too, and ignores it.
  prestige: Prestige;
  // Gates arrivals only: a closed resort still rates and says goodbye to the guests it has.
  open: boolean;
  // Null where the resort runs no seasons, as the sim report's and the tests' do.
  season: Season | null;
  // The running season's days so far, written up as its report when it ends.
  seasonTally: SeasonTally;
  seasons: readonly SeasonReport[];
  // Sized once a day by the rating and let in over the waves. A wave nobody could come in is
  // counted as admitted, so its share is not carried into the next one.
  arrivalsPlanned: number;
  arrivalsAdmitted: number;
  // The parties checked in since the last 11:00 check-in, so yesterday's until then, for an event
  // that calls latecomers.
  newcomers: number[];
  // Per resort: two plots must not share a sequence.
  arrivals: Random;
  ledger: Ledger;
  readonly takings: VenueTakings;
  beds: { readonly total: number; readonly taken: number };
  // Rebuilt rather than updated on an edit: its flow fields are indexed by node, and an edit
  // renumbers nodes.
  readonly router: Router;
  readonly plan: ResortPlan;
  readonly shore: Shore | null;
}

// Fixed so a run replays, and one per draw so retuning one never reshuffles another.
const CROWD_SEED = 1;

const GUEST_SEED = 5;

const NEEDS_SEED = 6;

const DWELL_SEED = 7;

const ARRIVALS_SEED = 8;

const STAFF_SEED = 9;

type KeptFacts = Pick<
  SimState,
  | 'names'
  | 'venues'
  | 'siteVenues'
  | 'beachTiles'
  | 'lodgings'
  | 'homeOfLodging'
  | 'lodgingOfHome'
  | 'gateways'
  | 'depots'
  | 'scenery'
  | 'sceneryPlacements'
  | 'unlit'
  | 'views'
  | 'nuisance'
  | 'lodgingNuisance'
  | 'shade'
  | 'binCover'
  | 'cartStands'
  | 'unreachable'
  | 'venueIndex'
  | 'siteVenueIndex'
  | 'rentalVenues'
  | 'stages'
>;

// One list for the first build and every edit, so neither can forget a fact the other keeps.
export const keptFactsOf = (facts: PlotFacts): KeptFacts => ({
  names: facts.names,
  venues: facts.venues,
  siteVenues: facts.siteVenues,
  beachTiles: facts.beachTiles,
  lodgings: facts.lodgings,
  homeOfLodging: facts.homeOfLodging,
  lodgingOfHome: facts.lodgingOfHome,
  gateways: facts.gateways,
  depots: facts.depots,
  scenery: facts.scenery,
  sceneryPlacements: facts.sceneryPlacements,
  unlit: facts.unlit,
  views: facts.views,
  nuisance: facts.nuisance,
  lodgingNuisance: facts.lodgingNuisance,
  shade: facts.shade,
  binCover: facts.binCover,
  cartStands: facts.cartStands,
  unreachable: facts.unreachable,
  venueIndex: facts.venueIndex,
  siteVenueIndex: facts.siteVenueIndex,
  rentalVenues: facts.rentalVenues,
  stages: facts.stages,
});

// A party no lodging could take starts away, but createCrowd deals every body onto the paving.
function keepAwayOffThePlot(guests: Guests, crowd: Crowd): void {
  for (let person = 0; person < crowd.count; person++) {
    if (guests.present[person] === 1) continue;
    takeOffPlot(crowd, person, crowd.x[person]!, crowd.y[person]!, crowd.z[person]!);
  }
}

const liveRightsOf = (plan: ResortPlan): LandRights | null =>
  plan.land ? rightsOf(plan.land) : null;

export interface SimParts {
  readonly plan: ResortPlan;
  readonly plot: Plot;
  readonly shore: Shore | null;
  readonly facts: PlotFacts;
  readonly population: number;
  readonly away: boolean;
  readonly guestVariants: number;
  readonly childVariant: number;
  readonly staffVariants: number;
  // Late-bound: the first resort is built before the clock is.
  readonly clock: {
    readonly ticks: () => number;
    readonly tickOfDay: () => number;
    readonly weather: () => Weather;
    // Off while the clock is paused, which is how a bench runs, so its scenes replay unchanged;
    // absent, nobody stops for a photo, a dog or a cat.
    readonly photosOn?: () => boolean;
  };
  // The drawn cats, which a guest may stop to stroke; absent, there are none to stop for.
  readonly cats?: CatLookup;
  // Off by default, so a report or a test replays as it did before seasons.
  readonly seasons?: boolean;
  // Off by default for the same reason: nothing wears, and nothing is ever shut for it.
  readonly ageing?: boolean;
}

function guestsOf(parts: SimParts) {
  const { population, facts } = parts;
  const guests = createGuests({
    count: population,
    homes: facts.homes,
    variants: parts.guestVariants,
    childVariant: parts.childVariant,
    seed: GUEST_SEED,
    away: parts.away,
  });
  return {
    guests,
    needs: createNeeds(guests, NEEDS_SEED),
    happiness: createHappiness(population),
    arrivals: createRandom(ARRIVALS_SEED),
    carrying: createCarrying(population),
  };
}

function staffOf(facts: PlotFacts) {
  const { venues, network, lodgings } = facts;
  // The pool is meshed once per resort; the roster follows the plot, putting bodies on and off it.
  const employed = staffPool();
  const served = servedPlaces(venues, network, pavingIndexOf(network));
  const tended = facts.plantings.length;
  const recommended = rosterFor(workplacesOf(venues, network.posts, lodgings, served, tended));
  const roster = rosterOf('normal', recommended);
  return { employed, recommended, roster, duty: onDuty(employed, roster) };
}

// Built once, as ageingParts is: the edit mode replaces the map as sites open and finish.
function siteParts(resort: () => SimState, ticks: () => number) {
  return {
    unbuilt: (venue: number): boolean => {
      const { constructing, venues } = resort();
      return constructing.size > 0 && (constructing.get(venues[venue]?.key ?? '') ?? -1) > ticks();
    },
  };
}

// Built once: the maps are read through the resort, which a renovation and an edit replace.
function ageingParts(resort: () => SimState, ticks: () => number) {
  const keyOf = (venue: number): string => resort().venues[venue]?.key ?? '';
  return {
    conditionOf: (venue: number): number => {
      const { condition } = resort();
      return condition.size === 0 ? 1 : conditionOf(condition, keyOf(venue));
    },
    shut: (venue: number): boolean => {
      const { renovating } = resort();
      return renovating.size > 0 && (renovating.get(keyOf(venue)) ?? -1) > ticks();
    },
  };
}

function eventsOf(population: number, venues: readonly Venue[]): EventsState {
  const events = createEvents(population);
  events.programme = withBuiltIns(events.programme, BUILT_INS, welcomeSitesOf(venues));
  return events;
}

// What the router does with a party that reached the gate; the season's end runs it for anybody
// who never got there.
export function seeOff(resort: SimState, party: number): void {
  const { guests, router } = resort;
  // Before check-out, which clears who was here.
  const review = reviewOfParty(resort, party);
  if (review) {
    resort.reviews = keepReview(resort.reviews, review);
    resort.today = countReview(resort.today, review.stars);
  }
  bookedPartyLeft(resort, party, review?.stars ?? null, resort.today.from);
  const left = checkOutParty(guests, party, true);
  resort.today = countDeparture(resort.today, left.length);
  const people = resort.crowd.crowd;
  for (const member of left) {
    // Every member: a visit left standing would walk an empty body out of the door.
    router.forget(member);
    forgetPhotos(resort.photos, member);
    takeOffPlot(people, member, people.x[member]!, people.y[member]!, people.z[member]!);
  }
}

// The routers' callbacks read the state, never a crowd or a list of their own: a relocate, a load
// and an edit replace those on it.
export function createSimState(parts: SimParts): SimState {
  const { plan, plot, facts, population, clock } = parts;
  const { network, venues, lodgings } = facts;
  const { guests, needs, happiness, arrivals, carrying } = guestsOf(parts);
  const upkeep = createUpkeep(venues.length);
  // Before the staff router, which reads its plantings as it is built.
  const gardens = createGardens(facts.plantings);
  const breakdowns = createBreakdowns(venues.length);
  const litter = createLitter(plan.tilesX, plan.tilesZ);
  const beds = bedCount(guests);
  const ageing = parts.ageing === true ? ageingParts(() => resort, clock.ticks) : null;
  const { unbuilt } = siteParts(() => resort, clock.ticks);
  const dogWalkers = dogRosterFor(population);
  const live: NuisanceLive = (source, kind) => nuisanceNow(resort, source, kind);
  const router = createRouter({
    guests,
    needs,
    venues,
    lodgings,
    gateways: facts.gateways,
    network,
    onLeave: (person) => seeOff(resort, guests.party[person]!),
    tickOfDay: clock.tickOfDay,
    weather: clock.weather,
    // Safe: the crowd is built on the next statement, and nothing calls the router before a frame.
    crowd: () => resort.crowd.crowd,
    // Late-bound: an edit replaces the upkeep, and a stale one would soil venues that no longer
    // stand.
    upkeep: () => resort.upkeep,
    breakdowns: () => resort.breakdowns,
    shade: () => resort.shade,
    // The synthetic beach is past the venue list, and an unknown id is at list price.
    priceAppeal: (venue) => venuePull(factorOf(resort.prices, resort.venues[venue]?.id ?? '')),
    // The beach is past the venue list, so it is new and never shut.
    ...ageing,
    unbuilt,
    // Late-bound like the upkeep: an edit replaces who stands beside whom.
    nuisanceOf: (venue) => feltAt(resort.nuisance, venue, live),
    // A hash, not the router's stream: a draw from it would move every seeded scene after it.
    onVisited: (person, venue) => visitMade(resort, person, venue, clock.ticks()),
    onThought: (person, kind, subject) => hear(resort, clock.ticks(), person, kind, subject),
    upLate: (party) =>
      resort.invited.end[party]! >= 0 ||
      resort.keen[party] === 1 ||
      isOutTonight(resort, party, clock.ticks()),
    // An invited or keen party is the event's, and chooses as it always did.
    outLate: (party) =>
      isOutTonight(resort, party, clock.ticks()) &&
      isBedtime(party, clock.tickOfDay()) &&
      resort.invited.end[party]! < 0 &&
      resort.keen[party] !== 1,
    onNightOver: (party) => resort.homeEarly.add(party),
    hostsEvent: (venue) => resort.eventBooked[venue] === 1,
    cartStands: () => resort.cartStands,
    eventStay: (person, venue) => {
      const party = guests.party[person]!;
      if (resort.invited.venue[party] === venue) return resort.invited.end[party]!;
      return dawnStayOf(resort, party, venue, clock.ticks());
    },
    onWoke: (person) => {
      const party = guests.party[person]!;
      if (resort.events.tired.has(party) || resort.nightOwls.has(party)) {
        relieve(needs, person, LATE_NIGHT_RELIEF);
      }
    },
    seed: DWELL_SEED,
  });
  const crowd = createCrowd({
    network,
    count: population,
    variants: parts.guestVariants,
    variantOf: (i) => guests.variant[i] ?? 0,
    routeOf: (person, at) => {
      stepLitterAt(resort, person, at);
      return router.step(person, at);
    },
    offTheSand: (person) => router.offTheSand(person),
    paceOf: (i) => paceOf(guests, i),
    // The router's stops come first and are not photos: they move a stay on, so they always run.
    pausesAt: (person, node) =>
      router.pauseAt(person, node) ??
      (clock.photosOn?.() === true
        ? (photoPause(resort, person, node, clock.ticks()) ??
          dogPause(resort, dogWalkers, person, node, clock.ticks()) ??
          (parts.cats ? catPause(resort, parts.cats, person, node, clock.ticks()) : null))
        : null),
    staysOnFoot: (person) => router.luggageOf(person) !== null,
    roamsBeach: false,
    seed: CROWD_SEED,
  });
  keepAwayOffThePlot(guests, crowd);
  const { employed, recommended, roster, duty } = staffOf(facts);
  // Built once: the guests and the lodging map are read through the resort, which a load and an
  // edit replace.
  const housekeeping = {
    unmadeAt: (lodging: number) => resort.guests.unmade[resort.homeOfLodging[lodging] ?? -1] ?? 0,
    make: (lodging: number, most: number) => {
      makeBeds(resort.guests, resort.homeOfLodging[lodging] ?? -1, most);
    },
  };
  const staffRouter = createStaffRouter({
    staff: employed,
    venues,
    network,
    upkeep: () => resort.upkeep,
    breakdowns: () => resort.breakdowns,
    crowd: () => resort.staff.crowd,
    weather: clock.weather,
    tickOfDay: clock.tickOfDay,
    duty: () => resort.onShift,
    litter: () => resort.litter,
    litterWindow: () => litterWindowOf(resort),
    // Asked only when a show or a watch is picked, so the lookup by key costs nothing per tick.
    occupants: (venue) => resort.router.occupancyOf(resort.venues[venue]!.key)?.inside ?? 0,
    lodgings,
    beds: () => housekeeping,
    depots: facts.depots,
    supplyNode: () => resort.router.arrivalNode,
    onClockedOff: (worker) => {
      const workers = resort.staff.crowd;
      takeOffPlot(workers, worker, workers.x[worker]!, workers.y[worker]!, workers.z[worker]!);
    },
    booked: (venue) => resort.eventBooked[venue] === 1,
    hosting: () => resort.hosted,
    shut: ageing ? (venue) => ageing.shut(venue) || unbuilt(venue) : unbuilt,
    serving: {
      thirstyAt: (venue) => thirstyAt(resort, venue),
      serve: (venue, bar) => serveAt(resort, venue, bar, clock.ticks()),
    },
    gardens: () => resort.gardens,
    seed: STAFF_SEED,
  });
  const workers = createCrowd({
    network,
    count: employed.count,
    variants: parts.staffVariants,
    variantOf: (worker) => employed.variant[worker] ?? 0,
    routeOf: (worker, at) => staffRouter.step(worker, at),
    roamsBeach: false,
    seed: STAFF_SEED,
    seededCount: SEEDED_STAFF,
  });
  for (let worker = 0; worker < employed.count; worker++) {
    if (duty[worker] === 1) continue;
    takeOffPlot(workers, worker, workers.x[worker]!, workers.y[worker]!, workers.z[worker]!);
  }
  // A plot with no paving is a building site; a generated one is a resort already running,
  // and the benchmark must see it running.
  const building = plot.layout.paths.length === 0;

  const resort: SimState = {
    plan,
    plot,
    crowd: { crowd },
    staff: { crowd: workers },
    staffRouter,
    staffPool: employed,
    staffing: 'normal',
    prices: LIST_PRICES,
    recommended,
    roster,
    duty,
    staffOff: new Uint8Array(employed.count),
    onShift: duty,
    rights: liveRightsOf(plan),
    guests,
    needs,
    happiness,
    servedAt: new Int32Array(population).fill(-1),
    events: eventsOf(population, venues),
    bookings: createBookings(),
    eventBooked: new Uint8Array(venues.length),
    eventShowing: new Uint8Array(venues.length),
    djOn: new Uint8Array(venues.length),
    hosted: NO_HOSTED,
    invited: createPartyRuns(guests.parties.length),
    keen: new Uint8Array(guests.parties.length),
    keenShow: null,
    nightOutUntil: new Int32Array(guests.parties.length).fill(-1),
    homeEarly: new Set(),
    nightOwls: new Set(),
    settled: new Set(),
    fireworksNight: false,
    ...keptFactsOf(facts),
    gardens,
    upkeep,
    breakdowns,
    ageing: parts.ageing === true,
    condition: new Map(),
    lastWear: new Map(),
    renovating: new Map(),
    closing: new Map(),
    constructing: new Map(),
    stormHits: new Map(),
    washUpDue: false,
    litter,
    footfall: createFootfall(network.nodes.length),
    pathCrowds: createPathCrowds(network),
    venueUse: createVenueUse(),
    nightNoise: createNightNoise(population, lodgings.length),
    lastNightNoise: new Map(),
    nightEars: nightEarsOf(() => resort, live),
    moment: NO_MOMENT,
    photos: createPhotos(population, network.nodes.length),
    carrying,
    thoughts: createThoughts(population),
    thoughtDay: createDay(),
    reviews: [],
    // Every resort is built on a clock restarted at day 0, and a load restores its own counts.
    today: startDay(0),
    history: [],
    rating: ratingFor({ happiness: null, present: 0, housed: 0 }),
    prestige: createPrestige(),
    open: !building,
    // A building site's first check-in is tomorrow's; a generated resort is already in season.
    season: parts.seasons === true ? firstSeason(building ? 1 : 0) : null,
    seasonTally: startTally(),
    seasons: [],
    arrivalsPlanned: 0,
    arrivalsAdmitted: 0,
    newcomers: [],
    beds: { total: beds.beds, taken: beds.taken },
    router,
    arrivals,
    ledger: createLedger('sandbox', OPENING_BALANCE.sandbox),
    takings: new Map(),
    shore: parts.shore,
  };
  return resort;
}
