import { CAT_COATS, CAT_FRAME } from '../../../../voxel-gen/props/cat.ts';
import { createRandom, type Random } from '../../layout/domain/random';
import { SUNRISE_TIME, SUNSET_TIME } from '../../lighting/domain/dayNight';
import type { Ground } from '../../pets/domain/heel';
import { unitAt } from '../../random/domain/hash';
import type { Weather } from '../../sim/domain/weather';
import { isGrounded, SPECIES, startle, type Flock } from './flock';
import { clearRun, type Ledges } from './ledges';
import { SHY_EVERY, type Scarer } from './shy';
import { pickSpot, pickSpotWithin, type Spots } from './spots';
import { awayFromGate, nodeOf, towardGate, trailNear, type Trails } from './trails';

export const CATS = 6;

export const CAT_STATE = {
  away: 0,
  sleep: 1,
  sit: 2,
  groom: 3,
  prowl: 4,
  stalk: 5,
  pounce: 6,
  flee: 7,
  hop: 8,
  petted: 9,
  leave: 10,
  enter: 11,
} as const;

// Out an hour before sunset, among the last pigeons, and in again an hour after sunrise.
const DUSK_LEAD = 1 / 24;
const DAWN_LAG = 1 / 24;
const FEWEST_CATS = 3;
const PLAZA_PER_CAT = 6;
// By day one cat sleeps somewhere in the open, and now and then wakes for a pigeon.
const DAY_CATS = 1;

// Voxels from a grown-up at which the shyest and the boldest cat get up and go. A child counts
// from CHILD_REACH times as far, and a dog from this many times.
const SHY_RADIUS = { shyest: 6, boldest: 2 } as const;
export const DOG_REACH = 3;
// Asleep, a cat lets people come nearer before it notices them.
const DOZING = 0.6;

const PROWL_SPEED = 2.2;
const STALK_SPEED = 0.7;
const FLEE_SPEED = 10;
// To and from a gate, at a trot: the way in or out is no place to dawdle.
const TROT_SPEED = 5;
const TURN_RATE = 8;
const PROWL_REACH = 48;
const LEDGE_REACH = 64;
const FLEE_REACH = 48;
const STALK_REACH = 24;
const POUNCE_REACH = 3.5;
const STALK_CHANCE = 0.2;
const TRIES = 6;
// A run that should take seconds and has not arrived has met something; the cat gives up on it.
const MAX_WALK = 25;
const LEDGE_SHARE = { resting: 0.5, fleeing: 0.6 } as const;
// In from a gate at least this many path tiles, then on until a square is near, but no further.
const ENTER_LEGS = { min: 3, max: 30 } as const;
// Wanders tried before a cat that cannot reach a path gives up and slips off where it is.
const LOST_TRIES = 3;

const HOP_TIME = 0.3;
const HOP_PER_VOXEL = 0.03;
const HOP_BUMP = 2;
const POUNCE_TIME = 0.4;
const POUNCE_BUMP = 1.5;

const SIT_SPELL = { min: 3, max: 8 };
const GROOM_SPELL = { min: 2, max: 5 };
const SLEEP_SPELL = { min: 15, max: 40 };
const ARRIVE_STAGGER = 20;
const LEAVE_STAGGER = 8;
// A licked paw, then a look round, then the paw again.
const GROOM_CYCLE = 1.4;
const GROOM_SHARE = 0.7;
// World voxels of its own walk between one stepping frame and the next.
const STRIDE = 0.8;

// Real seconds a guest's claim on a cat holds: the walk to them and the first stroke.
const CLAIM_SECONDS = 4;
// In front of whoever pets it, with room for the reaching hand.
const GREET_FRONT = 2.5;

const SALT = 0xca75;

export interface Colony {
  readonly count: number;
  readonly coat: Uint8Array;
  // 0 for a cat that runs from anybody, 1 for one that only minds a child or a dog.
  readonly bold: Float32Array;
  readonly state: Uint8Array;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly heading: Float32Array;
  readonly timer: Float32Array;
  readonly shy: Float32Array;
  readonly walked: Float32Array;
  readonly moving: Uint8Array;
  readonly targetX: Float32Array;
  readonly targetY: Float32Array;
  readonly targetZ: Float32Array;
  readonly fromX: Float32Array;
  readonly fromY: Float32Array;
  readonly fromZ: Float32Array;
  readonly arc: Float32Array;
  readonly span: Float32Array;
  // The ledge a cat is bound for or sits on, -1 for the ground; up once it is on top.
  readonly ledge: Int16Array;
  readonly up: Uint8Array;
  readonly prey: Int16Array;
  // The clock until which a guest's claim holds, whether it ends in a stroke, and where they stand.
  readonly claim: Float32Array;
  readonly tame: Uint8Array;
  readonly petterX: Float32Array;
  readonly petterZ: Float32Array;
  // The path node a cat walking in or out is bound for, -1 off the paths; legs walked in so far.
  readonly node: Int32Array;
  readonly legs: Uint8Array;
  readonly lost: Uint8Array;
  readonly random: Random;
  clock: number;
}

export interface ColonyWorld {
  readonly plazas: Spots;
  readonly ledges: Ledges;
  readonly time: number;
  readonly weather: Weather;
  readonly fireworks: boolean;
  readonly flock: Flock | null;
  readonly ground: Ground;
  // Null with no gate, and then a cat comes and goes on a square.
  readonly trails: Trails | null;
  scare(x: number, z: number, radius: number, into: Scarer): boolean;
  // Whether somebody stands at (x, z) petting.
  petterAt(x: number, z: number): boolean;
}

const isCatNight = (time: number): boolean =>
  time >= SUNSET_TIME - DUSK_LEAD || time < SUNRISE_TIME + DAWN_LAG;

export function wantedCats(world: ColonyWorld): number {
  if (world.plazas.count === 0 || world.fireworks || world.weather === 'storm') return 0;
  const full = isCatNight(world.time)
    ? Math.min(CATS, Math.max(FEWEST_CATS, Math.ceil(world.plazas.count / PLAZA_PER_CAT)))
    : DAY_CATS;
  return world.weather === 'rain' ? Math.floor(full / 2) : full;
}

const floats = (count: number): Float32Array => new Float32Array(count);

export function createColony(options: { readonly seed: number; readonly cats: number }): Colony {
  const count = options.cats;
  const random = createRandom(options.seed);
  return {
    count,
    coat: Uint8Array.from({ length: count }, (_, cat) =>
      Math.floor(unitAt(SALT + 1, cat + options.seed) * CAT_COATS),
    ),
    bold: Float32Array.from({ length: count }, (_, cat) => unitAt(SALT + 2, cat + options.seed)),
    state: new Uint8Array(count),
    x: floats(count),
    y: floats(count),
    z: floats(count),
    heading: floats(count),
    timer: Float32Array.from({ length: count }, () => random() * ARRIVE_STAGGER),
    shy: Float32Array.from({ length: count }, (_, cat) => SHY_EVERY * unitAt(SALT, cat)),
    walked: floats(count),
    moving: new Uint8Array(count),
    targetX: floats(count),
    targetY: floats(count),
    targetZ: floats(count),
    fromX: floats(count),
    fromY: floats(count),
    fromZ: floats(count),
    arc: floats(count),
    span: floats(count),
    ledge: new Int16Array(count).fill(-1),
    up: new Uint8Array(count),
    prey: new Int16Array(count).fill(-1),
    claim: floats(count),
    tame: new Uint8Array(count),
    petterX: floats(count),
    petterZ: floats(count),
    node: new Int32Array(count).fill(-1),
    legs: new Uint8Array(count),
    lost: new Uint8Array(count),
    random,
    clock: 0,
  };
}

const between = (random: Random, range: { readonly min: number; readonly max: number }): number =>
  range.min + random() * (range.max - range.min);

const wrap = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle));

function turnTo(colony: Colony, cat: number, wanted: number, dt: number): void {
  const now = colony.heading[cat]!;
  colony.heading[cat] = wrap(now + wrap(wanted - now) * Math.min(1, dt * TURN_RATE));
}

const isUp = (colony: Colony, cat: number): boolean => colony.up[cat] === 1;

function rest(colony: Colony, cat: number, state: number, spell: typeof SIT_SPELL): void {
  colony.state[cat] = state;
  colony.timer[cat] = between(colony.random, spell);
  colony.moving[cat] = 0;
}

const sit = (colony: Colony, cat: number): void => rest(colony, cat, CAT_STATE.sit, SIT_SPELL);

function goAway(colony: Colony, cat: number, wait: number): void {
  colony.state[cat] = CAT_STATE.away;
  colony.timer[cat] = wait;
  colony.ledge[cat] = -1;
  colony.up[cat] = 0;
  colony.prey[cat] = -1;
  colony.moving[cat] = 0;
}

// Written into, so a step allocates nothing.
const near = { x: 0, z: 0, reach: 0 };
const scarer: Scarer = { x: 0, z: 0 };

function nearCat(colony: Colony, cat: number, reach: number): typeof near {
  near.x = colony.x[cat]!;
  near.z = colony.z[cat]!;
  near.reach = reach;
  return near;
}

// Away from a scare means into the half beyond the cat, as seen from whoever scared it.
function isAway(colony: Colony, cat: number, x: number, z: number, from: Scarer | null) {
  if (!from) return true;
  const cx = colony.x[cat]!;
  const cz = colony.z[cat]!;
  return (x - cx) * (cx - from.x) + (z - cz) * (cz - from.z) > 0;
}

function walkTo(colony: Colony, cat: number, state: number, x: number, y: number, z: number) {
  colony.targetX[cat] = x;
  colony.targetY[cat] = y;
  colony.targetZ[cat] = z;
  colony.state[cat] = state;
  colony.timer[cat] = MAX_WALK;
}

function aimAtGround(
  colony: Colony,
  cat: number,
  world: ColonyWorld,
  reach: number,
  from: Scarer | null,
): boolean {
  const { plazas, ground } = world;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const spot = pickSpotWithin(plazas, nearCat(colony, cat, reach), colony.random());
    if (spot < 0) return false;
    const x = plazas.x[spot]! + (colony.random() * 2 - 1) * plazas.scatter;
    const z = plazas.z[spot]! + (colony.random() * 2 - 1) * plazas.scatter;
    if (!isAway(colony, cat, x, z, from)) continue;
    if (!clearRun(ground, colony.x[cat]!, colony.z[cat]!, x, z)) continue;
    colony.ledge[cat] = -1;
    walkTo(colony, cat, CAT_STATE.prowl, x, ground(x, z), z);
    return true;
  }
  return false;
}

function isTaken(colony: Colony, ledge: number): boolean {
  for (let cat = 0; cat < colony.count; cat++) {
    if (colony.ledge[cat] === ledge && colony.state[cat] !== CAT_STATE.away) return true;
  }
  return false;
}

function aimAtLedge(
  colony: Colony,
  cat: number,
  world: ColonyWorld,
  reach: number,
  from: Scarer | null,
): boolean {
  const { ledges, ground } = world;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const spot = pickSpotWithin(ledges.spots, nearCat(colony, cat, reach), colony.random());
    if (spot < 0) return false;
    if (ledges.spots.weight[spot] === 0 || isTaken(colony, spot)) continue;
    const x = ledges.footX[spot]!;
    const z = ledges.footZ[spot]!;
    if (!isAway(colony, cat, x, z, from)) continue;
    if (!clearRun(ground, colony.x[cat]!, colony.z[cat]!, x, z)) continue;
    colony.ledge[cat] = spot;
    colony.up[cat] = 0;
    walkTo(colony, cat, CAT_STATE.prowl, x, ledges.footY[spot]!, z);
    return true;
  }
  return false;
}

function startArc(colony: Colony, cat: number, state: number, to: typeof point, time: number) {
  colony.fromX[cat] = colony.x[cat]!;
  colony.fromY[cat] = colony.y[cat]!;
  colony.fromZ[cat] = colony.z[cat]!;
  colony.targetX[cat] = to.x;
  colony.targetY[cat] = to.y;
  colony.targetZ[cat] = to.z;
  colony.arc[cat] = 0;
  colony.span[cat] = time;
  colony.state[cat] = state;
  colony.moving[cat] = 0;
  colony.heading[cat] = Math.atan2(to.x - colony.x[cat]!, to.z - colony.z[cat]!);
}

const point = { x: 0, y: 0, z: 0 };

const at = (x: number, y: number, z: number): typeof point => {
  point.x = x;
  point.y = y;
  point.z = z;
  return point;
};

function hop(colony: Colony, cat: number, to: typeof point): void {
  const across = Math.hypot(to.x - colony.x[cat]!, to.z - colony.z[cat]!);
  const time = HOP_TIME + HOP_PER_VOXEL * (across + Math.abs(to.y - colony.y[cat]!));
  startArc(colony, cat, CAT_STATE.hop, to, time);
}

function hopUp(colony: Colony, cat: number, ledges: Ledges): void {
  const ledge = colony.ledge[cat]!;
  const { spots } = ledges;
  hop(colony, cat, at(spots.x[ledge]!, spots.y[ledge]!, spots.z[ledge]!));
}

function hopDown(colony: Colony, cat: number, ledges: Ledges): void {
  const ledge = colony.ledge[cat]!;
  colony.up[cat] = 0;
  hop(colony, cat, at(ledges.footX[ledge]!, ledges.footY[ledge]!, ledges.footZ[ledge]!));
}

function walkToNode(colony: Colony, cat: number, state: number, world: ColonyWorld, node: number) {
  const { x, y, z } = nodeOf(world.trails!, node);
  const height = world.ground(x, z);
  colony.node[cat] = node;
  walkTo(colony, cat, state, x, Number.isNaN(height) ? y : height, z);
}

function leave(colony: Colony, cat: number, world: ColonyWorld): void {
  if (isUp(colony, cat)) return hopDown(colony, cat, world.ledges);
  colony.lost[cat] = 0;
  if (world.trails) return headForGate(colony, cat, world, world.trails);
  if (!aimAtGround(colony, cat, world, PROWL_REACH, null)) return goAway(colony, cat, 0);
  colony.state[cat] = CAT_STATE.leave;
}

// Onto the nearest path, then along it to a gate. One that cannot get onto a path from where it
// is wanders a little and tries again.
function headForGate(colony: Colony, cat: number, world: ColonyWorld, trails: Trails): void {
  const x = colony.x[cat]!;
  const z = colony.z[cat]!;
  const node = trailNear(trails, x, z);
  if (node >= 0 && clearRun(world.ground, x, z, nodeOf(trails, node).x, nodeOf(trails, node).z))
    return walkToNode(colony, cat, CAT_STATE.leave, world, node);
  colony.node[cat] = -1;
  if (colony.lost[cat]! >= LOST_TRIES) return goAway(colony, cat, 0);
  colony.lost[cat]!++;
  if (!aimAtGround(colony, cat, world, PROWL_REACH, null)) return goAway(colony, cat, 0);
  colony.state[cat] = CAT_STATE.leave;
}

function onwardOut(colony: Colony, cat: number, world: ColonyWorld): void {
  const { trails } = world;
  const node = colony.node[cat]!;
  if (!trails) return goAway(colony, cat, LEAVE_STAGGER * colony.random());
  if (node < 0) return headForGate(colony, cat, world, trails);
  const next = towardGate(trails, node, colony.random());
  if (next < 0) return goAway(colony, cat, LEAVE_STAGGER * colony.random());
  walkToNode(colony, cat, CAT_STATE.leave, world, next);
}

function onwardIn(colony: Colony, cat: number, world: ColonyWorld): void {
  const { trails } = world;
  const node = colony.node[cat]!;
  const legs = colony.legs[cat]!;
  const nearSquare =
    legs >= ENTER_LEGS.min &&
    pickSpotWithin(world.plazas, nearCat(colony, cat, PROWL_REACH), 0) >= 0;
  const next =
    trails && node >= 0 && legs < ENTER_LEGS.max && !nearSquare
      ? awayFromGate(trails, node, colony.random())
      : -1;
  if (next < 0) {
    colony.node[cat] = -1;
    return prowl(colony, cat, world);
  }
  colony.legs[cat] = legs + 1;
  walkToNode(colony, cat, CAT_STATE.enter, world, next);
}

function flee(colony: Colony, cat: number, world: ColonyWorld, from: Scarer): void {
  colony.prey[cat] = -1;
  const ledged =
    colony.random() < LEDGE_SHARE.fleeing && aimAtLedge(colony, cat, world, FLEE_REACH, from);
  if (!ledged && !aimAtGround(colony, cat, world, FLEE_REACH, from))
    return leave(colony, cat, world);
  colony.state[cat] = CAT_STATE.flee;
}

function prowl(colony: Colony, cat: number, world: ColonyWorld): void {
  const ledged =
    colony.random() < LEDGE_SHARE.resting && aimAtLedge(colony, cat, world, LEDGE_REACH, null);
  if (!ledged && !aimAtGround(colony, cat, world, PROWL_REACH, null)) sit(colony, cat);
}

// Up on a ledge a cat mostly stays, dozing.
function pickOnLedge(
  colony: Colony,
  cat: number,
  world: ColonyWorld,
  roll: number,
  sleepy: number,
) {
  if (roll < 0.3 - sleepy / 2) return hopDown(colony, cat, world.ledges);
  if (roll < 0.6) return rest(colony, cat, CAT_STATE.sleep, SLEEP_SPELL);
  rest(colony, cat, roll < 0.8 ? CAT_STATE.groom : CAT_STATE.sit, GROOM_SPELL);
}

// A sleepy one by day sleeps the most.
function pickPastime(colony: Colony, cat: number, world: ColonyWorld, wanted: boolean): void {
  if (!wanted) return leave(colony, cat, world);
  const roll = colony.random();
  const sleepy = isCatNight(world.time) ? 0 : 0.5;
  if (isUp(colony, cat)) return pickOnLedge(colony, cat, world, roll, sleepy);
  if (roll < sleepy) return rest(colony, cat, CAT_STATE.sleep, SLEEP_SPELL);
  if (roll < sleepy + (1 - sleepy) * 0.5) return prowl(colony, cat, world);
  if (roll < sleepy + (1 - sleepy) * 0.7) return sit(colony, cat);
  if (roll < sleepy + (1 - sleepy) * 0.85) return rest(colony, cat, CAT_STATE.groom, GROOM_SPELL);
  rest(colony, cat, CAT_STATE.sleep, SLEEP_SPELL);
}

// Walks straight on, as a cat crossing a square does, its feet on whatever the ground is there.
function step(colony: Colony, cat: number, speed: number, dt: number, ground: Ground): boolean {
  const dx = colony.targetX[cat]! - colony.x[cat]!;
  const dz = colony.targetZ[cat]! - colony.z[cat]!;
  const distance = Math.hypot(dx, dz);
  const moved = Math.min(distance, speed * dt);
  if (distance > 0) {
    colony.x[cat]! += (dx / distance) * moved;
    colony.z[cat]! += (dz / distance) * moved;
    turnTo(colony, cat, Math.atan2(dx, dz), dt);
  }
  const height = ground(colony.x[cat]!, colony.z[cat]!);
  colony.y[cat] = Number.isNaN(height) ? colony.targetY[cat]! : height;
  colony.walked[cat]! += moved;
  colony.moving[cat] = moved > 0 ? 1 : 0;
  return distance - moved < 0.01;
}

function arrive(colony: Colony, cat: number, world: ColonyWorld, wanted: boolean): void {
  const state = colony.state[cat]!;
  if (state === CAT_STATE.leave) return onwardOut(colony, cat, world);
  if (state === CAT_STATE.enter)
    return wanted ? onwardIn(colony, cat, world) : leave(colony, cat, world);
  if (colony.ledge[cat]! >= 0) return hopUp(colony, cat, world.ledges);
  if (!wanted) return leave(colony, cat, world);
  sit(colony, cat);
}

const SPEEDS: Partial<Record<number, number>> = {
  [CAT_STATE.prowl]: PROWL_SPEED,
  [CAT_STATE.leave]: TROT_SPEED,
  [CAT_STATE.enter]: TROT_SPEED,
  [CAT_STATE.flee]: FLEE_SPEED,
  [CAT_STATE.petted]: PROWL_SPEED,
};

function walking(colony: Colony, cat: number, dt: number, world: ColonyWorld, wanted: boolean) {
  const state = colony.state[cat]!;
  const speed = world.fireworks ? FLEE_SPEED : SPEEDS[state]!;
  const arrived = step(colony, cat, speed, dt, world.ground);
  colony.timer[cat]! -= dt;
  if (state === CAT_STATE.petted) return petted(colony, cat, dt, world, arrived);
  if (arrived) return arrive(colony, cat, world, wanted);
  if (colony.timer[cat]! <= 0) {
    colony.ledge[cat] = -1;
    if (state === CAT_STATE.leave) return goAway(colony, cat, 0);
    sit(colony, cat);
  }
}

function petted(colony: Colony, cat: number, dt: number, world: ColonyWorld, arrived: boolean) {
  if (!arrived) return;
  colony.moving[cat] = 0;
  const toPetter = Math.atan2(
    colony.petterX[cat]! - colony.x[cat]!,
    colony.petterZ[cat]! - colony.z[cat]!,
  );
  turnTo(colony, cat, toPetter, dt);
  if (colony.claim[cat]! > colony.clock) return;
  if (!world.petterAt(colony.petterX[cat]!, colony.petterZ[cat]!)) sit(colony, cat);
}

function comeToPetter(colony: Colony, cat: number, world: ColonyWorld): void {
  const px = colony.petterX[cat]!;
  const pz = colony.petterZ[cat]!;
  const apart = Math.hypot(colony.x[cat]! - px, colony.z[cat]! - pz) || 1;
  const x = px + ((colony.x[cat]! - px) / apart) * GREET_FRONT;
  const z = pz + ((colony.z[cat]! - pz) / apart) * GREET_FRONT;
  if (!clearRun(world.ground, colony.x[cat]!, colony.z[cat]!, x, z)) return;
  walkTo(colony, cat, CAT_STATE.petted, x, world.ground(x, z), z);
}

function walkOff(colony: Colony, cat: number, world: ColonyWorld): void {
  scarer.x = colony.petterX[cat]!;
  scarer.z = colony.petterZ[cat]!;
  if (!aimAtGround(colony, cat, world, PROWL_REACH, scarer)) leave(colony, cat, world);
}

function preyNear(flock: Flock | null, x: number, z: number): number {
  if (!flock) return -1;
  let best = STALK_REACH;
  let found = -1;
  for (let bird = 0; bird < flock.count; bird++) {
    if (!isPrey(flock, bird)) continue;
    const apart = Math.hypot(flock.x[bird]! - x, flock.z[bird]! - z);
    if (apart < best) {
      best = apart;
      found = bird;
    }
  }
  return found;
}

// A pigeon on a roof is out of reach; one on the paving is fair game.
const isPrey = (flock: Flock, bird: number): boolean =>
  flock.species[bird] === SPECIES.pigeon &&
  isGrounded(flock.state[bird]!) &&
  flock.perch[bird]! < 0;

function stalkFrom(colony: Colony, cat: number, world: ColonyWorld): boolean {
  const { flock } = world;
  if (!flock || colony.random() >= STALK_CHANCE) return false;
  const bird = preyNear(flock, colony.x[cat]!, colony.z[cat]!);
  if (bird < 0) return false;
  if (!clearRun(world.ground, colony.x[cat]!, colony.z[cat]!, flock.x[bird]!, flock.z[bird]!)) {
    return false;
  }
  colony.prey[cat] = bird;
  colony.ledge[cat] = -1;
  colony.state[cat] = CAT_STATE.stalk;
  colony.timer[cat] = MAX_WALK;
  return true;
}

// The pounce is what puts the pigeon up: it always gets away.
function stalk(colony: Colony, cat: number, dt: number, world: ColonyWorld): void {
  const { flock, ground } = world;
  const bird = colony.prey[cat]!;
  colony.timer[cat]! -= dt;
  if (!flock || bird < 0 || !isPrey(flock, bird) || colony.timer[cat]! <= 0) {
    colony.prey[cat] = -1;
    return sit(colony, cat);
  }
  colony.targetX[cat] = flock.x[bird]!;
  colony.targetZ[cat] = flock.z[bird]!;
  colony.targetY[cat] = colony.y[cat]!;
  const apart = Math.hypot(flock.x[bird]! - colony.x[cat]!, flock.z[bird]! - colony.z[cat]!);
  if (apart <= POUNCE_REACH) {
    startle(flock, bird);
    colony.prey[cat] = -1;
    const landing = ground(flock.x[bird]!, flock.z[bird]!);
    const y = Number.isNaN(landing) ? colony.y[cat]! : landing;
    return startArc(
      colony,
      cat,
      CAT_STATE.pounce,
      at(flock.x[bird]!, y, flock.z[bird]!),
      POUNCE_TIME,
    );
  }
  step(colony, cat, STALK_SPEED, dt, ground);
  colony.moving[cat] = 0;
}

function arcing(colony: Colony, cat: number, dt: number, world: ColonyWorld, wanted: boolean) {
  colony.arc[cat] = Math.min(1, colony.arc[cat]! + dt / colony.span[cat]!);
  const along = colony.arc[cat]!;
  const pounce = colony.state[cat] === CAT_STATE.pounce;
  const bump = (pounce ? POUNCE_BUMP : HOP_BUMP) * 4 * along * (1 - along);
  colony.x[cat] = colony.fromX[cat]! + (colony.targetX[cat]! - colony.fromX[cat]!) * along;
  colony.y[cat] = colony.fromY[cat]! + (colony.targetY[cat]! - colony.fromY[cat]!) * along + bump;
  colony.z[cat] = colony.fromZ[cat]! + (colony.targetZ[cat]! - colony.fromZ[cat]!) * along;
  if (along < 1) return;
  if (pounce) return rest(colony, cat, CAT_STATE.groom, GROOM_SPELL);
  if (colony.up[cat] === 0 && colony.ledge[cat]! >= 0 && isOnLedge(colony, cat, world.ledges)) {
    colony.up[cat] = 1;
    return pickPastime(colony, cat, world, wanted);
  }
  colony.ledge[cat] = -1;
  colony.up[cat] = 0;
  if (!wanted) return leave(colony, cat, world);
  prowl(colony, cat, world);
}

function isOnLedge(colony: Colony, cat: number, ledges: Ledges): boolean {
  const ledge = colony.ledge[cat]!;
  return Math.abs(ledges.spots.y[ledge]! - colony.y[cat]!) < 0.5;
}

function looksRound(colony: Colony, cat: number, dt: number): boolean {
  colony.shy[cat]! -= dt;
  if (colony.shy[cat]! > 0) return false;
  colony.shy[cat]! += SHY_EVERY;
  return true;
}

export const shyRadiusOf = (colony: Colony, cat: number): number =>
  SHY_RADIUS.shyest + (SHY_RADIUS.boldest - SHY_RADIUS.shyest) * colony.bold[cat]!;

const hasClaim = (colony: Colony, cat: number): boolean => colony.claim[cat]! > colony.clock;

// The guest is still on the way until they are drawn bowing at the spot the claim gave.
function answerClaim(colony: Colony, cat: number, world: ColonyWorld): boolean {
  if (colony.tame[cat] === 0) {
    colony.claim[cat] = 0;
    walkOff(colony, cat, world);
    return true;
  }
  if (!world.petterAt(colony.petterX[cat]!, colony.petterZ[cat]!)) return false;
  comeToPetter(colony, cat, world);
  return colony.state[cat] === CAT_STATE.petted;
}

// On the ground, a cat looks round: for anybody too near, for a guest come to it, for a pigeon.
function look(colony: Colony, cat: number, world: ColonyWorld): boolean {
  const state = colony.state[cat]!;
  const dozing = state === CAT_STATE.sleep ? DOZING : 1;
  const radius = shyRadiusOf(colony, cat) * dozing;
  if (!hasClaim(colony, cat) && world.scare(colony.x[cat]!, colony.z[cat]!, radius, scarer)) {
    flee(colony, cat, world, scarer);
    return true;
  }
  if (hasClaim(colony, cat)) return answerClaim(colony, cat, world);
  if (state === CAT_STATE.prowl || state === CAT_STATE.sit) return stalkFrom(colony, cat, world);
  return false;
}

function resting(colony: Colony, cat: number, dt: number, world: ColonyWorld, wanted: boolean) {
  const grounded = !isUp(colony, cat) && colony.state[cat] !== CAT_STATE.hop;
  if (grounded && looksRound(colony, cat, dt) && look(colony, cat, world)) return;
  if (colony.state[cat] === CAT_STATE.prowl) return walking(colony, cat, dt, world, wanted);
  if (!wanted) colony.timer[cat] = Math.min(colony.timer[cat]!, staggerOf(cat));
  colony.timer[cat]! -= dt;
  if (colony.timer[cat]! <= 0) pickPastime(colony, cat, world, wanted);
}

const staggerOf = (cat: number): number => LEAVE_STAGGER * unitAt(SALT + 3, cat);

// False, to try again in a second, where there is no ground or somebody is about.
function appearAt(colony: Colony, cat: number, world: ColonyWorld, x: number, z: number) {
  const height = world.ground(x, z);
  if (Number.isNaN(height) || world.scare(x, z, PROWL_REACH / 4, scarer)) {
    colony.timer[cat] = 1;
    return false;
  }
  colony.x[cat] = x;
  colony.y[cat] = height;
  colony.z[cat] = z;
  colony.heading[cat] = colony.random() * Math.PI * 2;
  return true;
}

function enterAtGate(colony: Colony, cat: number, world: ColonyWorld, trails: Trails): void {
  const gate = trails.gates[Math.floor(colony.random() * trails.gates.length)]!;
  const { x, z } = nodeOf(trails, gate);
  if (!appearAt(colony, cat, world, x, z)) return;
  colony.legs[cat] = 0;
  colony.node[cat] = gate;
  onwardIn(colony, cat, world);
}

function arriveOnSquare(colony: Colony, cat: number, world: ColonyWorld): void {
  const spot = pickSpot(world.plazas, colony.random());
  if (spot < 0) return;
  if (appearAt(colony, cat, world, world.plazas.x[spot]!, world.plazas.z[spot]!))
    prowl(colony, cat, world);
}

function stepAway(colony: Colony, cat: number, dt: number, world: ColonyWorld, wanted: boolean) {
  if (!wanted) return;
  colony.timer[cat]! -= dt;
  if (colony.timer[cat]! > 0) return;
  if (world.trails) enterAtGate(colony, cat, world, world.trails);
  else arriveOnSquare(colony, cat, world);
}

type Step = (colony: Colony, cat: number, dt: number, world: ColonyWorld, wanted: boolean) => void;

// By CAT_STATE, in its order.
const STEPS: readonly Step[] = [
  stepAway,
  resting,
  resting,
  resting,
  resting,
  (colony, cat, dt, world) => {
    if (looksRound(colony, cat, dt) && look(colony, cat, world)) return;
    stalk(colony, cat, dt, world);
  },
  arcing,
  walking,
  arcing,
  walking,
  walking,
  walking,
];

export function stepColony(colony: Colony, dt: number, world: ColonyWorld): void {
  colony.clock += dt;
  const wanted = wantedCats(world);
  for (let cat = 0; cat < colony.count; cat++) {
    const state = colony.state[cat]!;
    if (world.fireworks && state !== CAT_STATE.away && state !== CAT_STATE.leave && !isArc(state)) {
      leave(colony, cat, world);
      continue;
    }
    STEPS[state]!(colony, cat, dt, world, cat < wanted);
  }
}

const isArc = (state: number): boolean => state === CAT_STATE.hop || state === CAT_STATE.pounce;

// For a resort opened at night: the cats already about, some of them up on a wall.
export function settleColony(colony: Colony, world: ColonyWorld): void {
  const wanted = wantedCats(world);
  for (let cat = 0; cat < Math.min(wanted, colony.count); cat++) {
    if (colony.state[cat] !== CAT_STATE.away) continue;
    arriveOnSquare(colony, cat, world);
    if (colony.state[cat] !== CAT_STATE.prowl) continue;
    if (colony.ledge[cat]! >= 0) {
      const ledge = colony.ledge[cat]!;
      const { spots } = world.ledges;
      colony.x[cat] = spots.x[ledge]!;
      colony.y[cat] = spots.y[ledge]!;
      colony.z[cat] = spots.z[ledge]!;
      colony.up[cat] = 1;
    } else {
      colony.x[cat] = colony.targetX[cat]!;
      colony.y[cat] = colony.targetY[cat]!;
      colony.z[cat] = colony.targetZ[cat]!;
    }
    if (isCatNight(world.time)) sit(colony, cat);
    else rest(colony, cat, CAT_STATE.sleep, SLEEP_SPELL);
  }
}

// Ledges and paving change with an edit: a cat on or bound for a ledge, or stood where a building
// now is, slips off and comes back. The path nodes are another graph's now, so none is kept.
export function strandAway(colony: Colony, ground: Ground): void {
  for (let cat = 0; cat < colony.count; cat++) {
    colony.node[cat] = -1;
    if (colony.state[cat] === CAT_STATE.away) continue;
    const grounded = !Number.isNaN(ground(colony.x[cat]!, colony.z[cat]!));
    if (colony.ledge[cat]! >= 0 || !grounded) goAway(colony, cat, ARRIVE_STAGGER * colony.random());
  }
}

export interface Sighting {
  cat: number;
  x: number;
  z: number;
  bold: number;
}

// A cat sat or grooming on the ground, nobody's claim on it, within reach.
export function sittingNear(
  colony: Colony,
  x: number,
  z: number,
  reach: number,
  into: Sighting,
): Sighting | null {
  let best = reach;
  let found = -1;
  for (let cat = 0; cat < colony.count; cat++) {
    const state = colony.state[cat]!;
    if ((state !== CAT_STATE.sit && state !== CAT_STATE.groom) || isUp(colony, cat)) continue;
    if (hasClaim(colony, cat)) continue;
    const apart = Math.hypot(colony.x[cat]! - x, colony.z[cat]! - z);
    if (apart < best) {
      best = apart;
      found = cat;
    }
  }
  if (found < 0) return null;
  into.cat = found;
  into.x = colony.x[found]!;
  into.z = colony.z[found]!;
  into.bold = colony.bold[found]!;
  return into;
}

// Told by the sim that a guest stopped for this cat, standing at (x, z), and how it ends.
export function claimCat(colony: Colony, cat: number, x: number, z: number, tame: boolean): void {
  colony.claim[cat] = colony.clock + CLAIM_SECONDS;
  colony.tame[cat] = tame ? 1 : 0;
  colony.petterX[cat] = x;
  colony.petterZ[cat] = z;
}

function walkFrame(colony: Colony, cat: number): number {
  if (colony.moving[cat] === 0) return CAT_FRAME.sit;
  return Math.floor(colony.walked[cat]! / STRIDE) % 2 === 0 ? CAT_FRAME.walkA : CAT_FRAME.walkB;
}

function groomFrame(colony: Colony, cat: number): number {
  const cycle = ((colony.clock + cat * 0.53) / GROOM_CYCLE) % 1;
  return cycle < GROOM_SHARE ? CAT_FRAME.groom : CAT_FRAME.sit;
}

// -1 for a cat not drawn.
export function catFrame(colony: Colony, cat: number): number {
  switch (colony.state[cat]) {
    case CAT_STATE.away:
      return -1;
    case CAT_STATE.sleep:
      return CAT_FRAME.loaf;
    case CAT_STATE.sit:
      return CAT_FRAME.sit;
    case CAT_STATE.groom:
      return groomFrame(colony, cat);
    case CAT_STATE.stalk:
      return CAT_FRAME.crouch;
    case CAT_STATE.pounce:
    case CAT_STATE.hop:
      return CAT_FRAME.pounce;
    default:
      return walkFrame(colony, cat);
  }
}
