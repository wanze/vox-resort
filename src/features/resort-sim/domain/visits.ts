import { TILE_VOXELS } from '../../catalog/domain/objectTypes';
import { chargeOf, priceOf } from '../../catalog/domain/prices';
import { ON_SAND } from '../../crowd/domain/crowd';
import { type EventRun, runOfVisit, visitLitter } from '../../events/domain/eventRuns';
import { heldAt } from '../../events/domain/sites';
import { fullNameOf } from '../../guests/domain/guests';
import { NO_HOME } from '../../guests/domain/homes';
import { isBeach } from '../../layout/domain/shoreline';
import { HEAVY_BAGS_MEMORY, HEAVY_BAGS_UPSET } from '../../luggage/domain/luggage';
import { archetypeOf } from '../../sim/domain/archetypes';
import { isBeach as isTheBeach } from '../../sim/domain/beach';
import { conditionOf, DETOUR_UPSET, isShabby } from '../../sim/domain/condition';
import { valueThought } from '../../sim/domain/expectations';
import { frighten, please, remember, upset } from '../../sim/domain/happiness';
import { DARK_UNEASE, darknessAt, gloomAt } from '../../sim/domain/lamplight';
import { burnTheSunbathers, hurt, mishap, UNWATCHED_UNEASE } from '../../sim/domain/incidents';
import { record } from '../../sim/domain/ledger';
import {
  NOISY_NIGHT_FROM,
  NOISY_NIGHT_MEMORY,
  NOISY_NIGHT_UPSET,
  nightOf,
} from '../../sim/domain/nightNoise';
import {
  HEARD_FROM,
  NUISANCE_UPSET,
  noiseOf,
  SMELL,
  smellOf,
  worstAt,
  type NuisanceLive,
} from '../../sim/domain/nuisance';
import { relieve } from '../../sim/domain/needs';
import { CROWD_UNEASE, crushOf } from '../../sim/domain/pathCrowds';
import { factorOf, overpriced } from '../../sim/domain/pricing';
import {
  BEACH_LITTER,
  LITTER_WEIGHT,
  dropAt,
  litterAt,
  pickUp,
  stepWith,
} from '../../sim/domain/litter';
import { mix } from '../../random/domain/hash';
import { type Review, reviewFor } from '../../sim/domain/reviews';
import { sceneryAt } from '../../sim/domain/scenery';
import { SERVED_BELOW, SERVED_CHEER, serveRound } from '../../sim/domain/service';
import { earn } from '../../sim/domain/takings';
import { TICKS_PER_DAY } from '../../sim/domain/simClock';
import {
  type ThoughtKind,
  crowdedThought,
  gloomThought,
  surroundingsThought,
  tallyInto,
  think,
  visitThought,
} from '../../sim/domain/thoughts';
import { cleanliness } from '../../sim/domain/upkeep';
import type { Venue } from '../../sim/domain/venues';
import { paidShareFor } from './dayClose';
import { TICKS_PER_HOUR, type SimNow } from './simNow';
import type { SimState } from './simState';

// Off the graph, a guest is on the sand, where only the litter counts: scenery there is not
// fielded, so an unlittered beach reads as it always has.
export function surroundingsOf(resort: SimState, person: number): number {
  const { node, network } = resort.crowd.crowd;
  const at = network.nodes[node[person] ?? -1];
  if (at) {
    return mindedAt(resort, at.tileX, at.tileZ, sceneryAt(resort.scenery, at.tileX, at.tileZ));
  }
  const tile = sandTileOf(resort, person);
  const { tilesX } = resort.litter;
  return tile < 0 ? 0 : mindedAt(resort, tile % tilesX, Math.floor(tile / tilesX), 0);
}

const cautionOf = (resort: SimState, person: number): number =>
  archetypeOf(resort.guests, person).caution;

// -1 for anybody not on their feet on the paving: a queue, a bed and a venue are not a crowd.
export function walkingNode(resort: SimState, person: number): number {
  if (resort.guests.present[person] !== 1 || resort.router.holds(person)) return -1;
  const at = resort.crowd.crowd.node[person] ?? -1;
  return at < 0 ? -1 : at;
}

// Once a frame, as the dark: heard only on the hour, a crush would reach just the few in it that
// minute. Reads the density countWalkers left this frame.
export function frightenInTheCrowd(resort: SimState): void {
  const { node } = resort.crowd.crowd;
  for (let person = 0; person < resort.guests.count; person++) {
    const crush = crushOf(resort.pathCrowds, node[person] ?? -1);
    if (crush <= 0 || walkingNode(resort, person) < 0) continue;
    frighten(resort.happiness, person, CROWD_UNEASE * crush * cautionOf(resort, person));
  }
}

// Once a frame, so every guest who walks a dark stretch feels it, not only those on one as the hour
// turns.
export function frightenInTheDark(resort: SimState, darkness: number): void {
  if (darkness <= 0) return;
  const { guests, happiness } = resort;
  for (let person = 0; person < guests.count; person++) {
    if (guests.present[person] !== 1) continue;
    const gloom = gloomOf(resort, person, darkness);
    if (gloom > 0) frighten(happiness, person, DARK_UNEASE * gloom * cautionOf(resort, person));
  }
}

// On the paths only: on the sand a guest is out for the stars, the fireworks or the sunrise, and
// asleep they are behind a door.
export function gloomOf(resort: SimState, person: number, darkness: number): number {
  if (darkness <= 0 || resort.router.isAsleep(person)) return 0;
  return gloomAt(resort.unlit, resort.crowd.crowd.node[person] ?? -1, darkness);
}

// The litter grid's index of the beach tile under the body, or -1 off the beach.
export function sandTileOf(resort: SimState, person: number): number {
  const { x, z } = resort.crowd.crowd;
  const tileX = Math.floor(x[person]! / TILE_VOXELS);
  const tileZ = Math.floor(z[person]! / TILE_VOXELS);
  return isBeach(resort.shore, tileX, tileZ) ? tileZ * resort.litter.tilesX + tileX : -1;
}

function mindedAt(resort: SimState, tileX: number, tileZ: number, scenery: number): number {
  const around = scenery - LITTER_WEIGHT * litterAt(resort.litter, tileX, tileZ);
  return Math.min(1, Math.max(-1, around));
}

export function hear(
  resort: SimState,
  tick: number,
  person: number,
  kind: ThoughtKind,
  subject: string | null,
): void {
  if (!think(resort.thoughts, person, kind, subject, tick)) return;
  tallyInto(resort.thoughtDay, kind, subject);
  // Only as often as it is heard: a guest who wants the same venue at every node would sink.
  if (kind === 'renovating') upset(resort.happiness, person, DETOUR_UPSET);
  if (kind === 'heavy-bags') {
    upset(resort.happiness, person, HEAVY_BAGS_UPSET);
    remember(resort.happiness, person, -HEAVY_BAGS_MEMORY);
  }
}

// As the night is billed, about the bed it was billed for.
export function judgeTheNight(resort: SimState, tick: number): void {
  const { guests, happiness } = resort;
  for (let person = 0; person < guests.count; person++) {
    const home = guests.home[person]!;
    if (guests.present[person] !== 1 || home === NO_HOME) continue;
    const { key, label } = guests.homes[home]!;
    const name = resort.names.get(key) ?? label;
    // Before the value thought, so a guest kept awake does not call the bed good value.
    judgeTheNoise(resort, tick, person, name);
    const share = paidShareFor(resort, home);
    const kind = valueThought(happiness.level[person]!, happiness.expects[person]!, share);
    if (kind) hear(resort, tick, person, kind, name);
    if (isShabby(conditionOf(resort.condition, key))) hear(resort, tick, person, 'shabby', name);
  }
}

function judgeTheNoise(resort: SimState, tick: number, person: number, lodging: string): void {
  const night = nightOf(resort.nightNoise.heard[person] ?? 0);
  if (night <= NOISY_NIGHT_FROM) return;
  hear(resort, tick, person, 'noisy', lodging);
  upset(resort.happiness, person, NOISY_NIGHT_UPSET * night);
  remember(resort.happiness, person, -NOISY_NIGHT_MEMORY * night);
}

// A key the list lacks is the router's synthetic beach, which reads as spotless at -1.
export const venueIndexOf = (resort: SimState, key: string): number =>
  resort.venueIndex.get(key) ?? -1;

// Read off the state each time, so it outlives an edit that replaces the venues and their dirt.
export function nuisanceNow(resort: SimState, source: number, kind: number): number {
  if (kind === SMELL) return smellOf(cleanliness(resort.upkeep, source));
  const inside = resort.router.occupantsAt(source);
  return noiseOf(inside, resort.venues[source]?.capacity ?? 1, musicAt(resort, source));
}

// What the showcase plays music for. The arrays trail the venue list for a frame after an edit.
const musicAt = (resort: SimState, source: number): boolean =>
  resort.djOn[source] === 1 ||
  resort.eventShowing[source] === 1 ||
  resort.staffRouter.performingAt(source);

export const nuisanceLive =
  (resort: SimState): NuisanceLive =>
  (source, kind) =>
    nuisanceNow(resort, source, kind);

// After the visit wore it, so the last guest out of a dirty bar is the one who notices.
function judgeVisit(resort: SimState, tick: number, person: number, venue: Venue): void {
  const index = venueIndexOf(resort, venue.key);
  const clean = cleanliness(resort.upkeep, index);
  const thought = visitThought(venue.role, clean);
  if (thought) hear(resort, tick, person, thought, venue.label);
  if (isShabby(conditionOf(resort.condition, venue.key))) {
    hear(resort, tick, person, 'shabby', venue.label);
  }
  const worst = worstAt(resort.nuisance, index, nuisanceLive(resort));
  if (!worst || worst.felt <= HEARD_FROM) return;
  hear(resort, tick, person, worst.kind === 'smell' ? 'smelly' : 'noisy', venue.label);
  upset(resort.happiness, person, NUISANCE_UPSET * worst.felt);
}

// A mishap in water somebody is watching is ten times rarer; the beach is watched from a tower.
function riskTheWater(resort: SimState, tick: number, person: number, venue: Venue): void {
  if (venue.bathing !== true) return;
  const index = venueIndexOf(resort, venue.key);
  const { staffRouter } = resort;
  const watched = index >= 0 ? staffRouter.watching(index) : staffRouter.watchingBeach;
  if (!watched) {
    frighten(resort.happiness, person, UNWATCHED_UNEASE * cautionOf(resort, person));
    hear(resort, tick, person, 'unwatched', venue.label);
  }
  if (!mishap(person, tick, watched)) return;
  hurt(resort.needs, person);
  hear(resort, tick, person, 'hurt', venue.label);
}

export function burnOnTheBeach(resort: SimState, clock: SimNow): void {
  if (clock.weather !== 'heatwave') return;
  const { router } = resort;
  burnTheSunbathers(
    resort.needs,
    resort.guests.present,
    (person) => router.isSunbathing(person),
    Math.floor(clock.ticks / TICKS_PER_HOUR),
    (person) => hear(resort, clock.ticks, person, 'hurt', null),
  );
}

export function hearSurroundings(resort: SimState, tick: number): void {
  const darkness = darknessAt(tick % TICKS_PER_DAY);
  for (let person = 0; person < resort.guests.count; person++) {
    const thought = lookAround(resort, person, darkness);
    if (thought) hear(resort, tick, person, thought, null);
  }
}

// Asleep guests are skipped: a bed is not a view. The dark is heard on its own, or an unlit clean
// path would be blamed on litter.
function lookAround(resort: SimState, person: number, darkness: number): ThoughtKind | null {
  if (resort.guests.present[person] !== 1 || resort.router.isAsleep(person)) return null;
  return (
    gloomThought(gloomOf(resort, person, darkness)) ??
    crowdedThought(crushOf(resort.pathCrowds, walkingNode(resort, person))) ??
    surroundingsThought(surroundingsOf(resort, person))
  );
}

// Only members still here and still of this party: a body is reused by later parties.
export function reviewOfParty(resort: SimState, party: number): Review | null {
  const { guests, happiness } = resort;
  const { kind, family, members: listed } = guests.parties[party]!;
  const members = listed.filter(
    (member) => guests.present[member] === 1 && guests.party[member] === party,
  );
  const spokesperson = members.find((member) => guests.child[member] !== 1) ?? members[0];
  if (spokesperson === undefined) return null;
  return reviewFor({
    thoughts: resort.thoughts,
    members,
    spokesperson,
    party,
    family,
    partyKind: kind,
    name: fullNameOf(guests, spokesperson),
    nights: guests.nights[spokesperson]!,
    happiness: (member) => happiness.stay[member] ?? 0,
  });
}

// Runs on every node and every sand leg every guest reaches, so it allocates nothing. At the
// end of a leg the body stands on the waypoint, which is the tile a wrapper falls on.
export function stepLitterAt(resort: SimState, person: number, at: number): void {
  const tile = tileReachedAt(resort, person, at);
  if (tile < 0) return;
  const { litter } = resort;
  const tileX = tile % litter.tilesX;
  const tileZ = Math.floor(tile / litter.tilesX);
  stepWith(litter, resort.carrying, resort.binCover, person, tileX, tileZ);
}

function tileReachedAt(resort: SimState, person: number, at: number): number {
  if (at === ON_SAND) return sandTileOf(resort, person);
  const node = resort.crowd.crowd.network.nodes[at];
  return node ? node.tileZ * resort.litter.tilesX + node.tileX : -1;
}

// A hash with its own multiplier, so it is not the wrapper's draw for the same visit, and never
// the router's stream, whose draws would move every seeded scene after it.
function leaveOnTheBeach(resort: SimState, person: number, tick: number): void {
  if ((mix(person * 40_503 + tick) % 1024) / 1024 >= BEACH_LITTER) return;
  const tile = sandTileOf(resort, person);
  if (tile < 0) return;
  const { litter } = resort;
  dropAt(litter, resort.binCover, tile % litter.tilesX, Math.floor(tile / litter.tilesX));
}

export const runVenueOf = (resort: SimState, run: EventRun): number =>
  heldAt(run.occurrence.site, run.occurrence.kind, resort.siteVenues);

// The event a visit was made to: the party was invited to it there, or the person watched it.
const eventVisitOf = (resort: SimState, person: number, venue: Venue): EventRun | null =>
  runOfVisit(
    resort.events,
    resort.guests.party[person]!,
    person,
    resort.siteVenueIndex.get(venue.key) ?? -1,
    (run) => runVenueOf(resort, run),
  );

// A hash, not the router's stream: a draw from it would move every seeded scene after it.
export function visitMade(resort: SimState, person: number, venue: Venue, tick: number): void {
  const show = eventVisitOf(resort, person, venue);
  const draw = (mix(person * 2_654_435_761 + tick) % 1024) / 1024;
  pickUp(resort.carrying, person, visitLitter(show, venue.litter ?? 0), draw);
  if (isTheBeach(venue)) leaveOnTheBeach(resort, person, tick);
  judgeVisit(resort, tick, person, venue);
  riskTheWater(resort, tick, person, venue);
  // An event is free to see.
  if (!show) payForVisit(resort, tick, person, venue);
}

function payForVisit(resort: SimState, tick: number, person: number, venue: Venue): void {
  const factor = factorOf(resort.prices, venue.id);
  const earned = chargeOf(venue.id, factor);
  resort.ledger = record(resort.ledger, 'visit', earned);
  earn(resort.takings, venue.key, earned);
  if (priceOf(venue.id) > 0 && overpriced(factor, resort.rating.stars)) {
    hear(resort, tick, person, 'not-worth-it', venue.label);
  }
}

// Settled in: at the beach resting on the pitch, not on an errand off it, and inside a pool
// rather than in its line. `venue` is the guests' router's, the beach one past the venues.
function stayingAt(resort: SimState, venue: number): number[] {
  const { guests, router } = resort;
  const beach = venue >= resort.venues.length;
  const staying: number[] = [];
  for (let person = 0; person < guests.count; person++) {
    if (guests.present[person] !== 1 || router.venueIndexOf(person) !== venue) continue;
    if (beach ? router.stayOf(person) !== 'resting' : router.isWaitingAt(person)) continue;
    staying.push(person);
  }
  return staying;
}

export function thirstyAt(resort: SimState, venue: number): number {
  const thirst = resort.needs.level.thirst;
  let thirsty = 0;
  for (const person of stayingAt(resort, venue)) if (thirst[person]! < SERVED_BELOW) thirsty++;
  return thirsty;
}

// A tray handed round where the guests are staying: the bar's thirst relief and price, without
// the walk to its counter. Only thirst: the bar's fun is the bar's, not the tray's.
export function serveAt(resort: SimState, venue: number, bar: number, tick: number): void {
  const from = resort.venues[bar];
  if (!from) return;
  const price = chargeOf(from.id, factorOf(resort.prices, from.id));
  const { needs } = resort;
  const { served, earned } = serveRound(stayingAt(resort, venue), needs.level.thirst, tick, price);
  if (served.length === 0) return;
  const relief = from.satisfies.filter((each) => each.need === 'thirst');
  for (const person of served) {
    relieve(needs, person, relief);
    please(resort.happiness, person, SERVED_CHEER);
    hear(resort, tick, person, 'served', null);
    resort.servedAt[person] = tick;
  }
  resort.ledger = record(resort.ledger, 'visit', earned);
  earn(resort.takings, from.key, earned);
}
