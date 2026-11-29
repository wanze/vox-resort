import { createRandom, type Random } from '../../layout/domain/random';
import { SUNRISE_TIME, SUNSET_TIME } from '../../lighting/domain/dayNight';
import { unitAt } from '../../random/domain/hash';
import type { Weather } from '../../sim/domain/weather';
import { faceTowards, flyToward, settle, type Flyer } from './flight';
import { SHY_EVERY } from './shy';
import { pickSpotNear, pickSpotWithin, spotAt, type Spots } from './spots';

export const GULLS = 24;
export const PIGEONS = 16;

export const SPECIES = { gull: 0, pigeon: 1 } as const;

// A species' models in this order: gull-glide, gull-flap, gull-stand, then the pigeon's.
export const FRAME = { glide: 0, flap: 1, stand: 2 } as const;
export const FRAMES = 3;

export const STATE = {
  away: 0,
  soar: 1,
  descend: 2,
  stand: 3,
  peck: 4,
  hop: 5,
  flutter: 6,
  flee: 7,
  leave: 8,
} as const;

// Voxels from a grown-up at which a grounded bird takes off, by species.
const SHY_RADIUS: readonly number[] = [6, 4];

// The longest a gull with nothing to scare it stays up before it is on the sand again.
export const MAX_AIRBORNE = 80;

// The longest from dusk, rain or a show to the last bird gone.
export const LEAVE_SECONDS = 30;

// An hour after sunrise the gulls are back; they keep away the half-hour before it.
export const DAWN_DELAY = 0.5 / 24;

const BEACH_PER_GULL = 4;
const FEWEST_GULLS = 3;
const FEWEST_PIGEONS = 4;

const SOAR_SPEED = 8;
const SOAR_LOW = 25;
const SOAR_HIGH = 45;
const SOAR_RADIUS = { min: 18, max: 40 };
const SOAR_SPELL = { min: 6, max: 16 };
// Past this aloft a gull comes down at its next decision, whatever the dice say.
const MAX_SOAR = 40;
const DESCEND_SPEED = 9;
// Feet a gull glides forward for each foot it drops coming in to land.
const GLIDE_SLOPE = 2;
const ARRIVE_FROM = 120;

// Voxels from its circle a gull comes down, and from its spot a pigeon flutters: a beach can be
// a hundred tiles long, and a landing picked off all of it is a minute's glide.
export const LAND_REACH: readonly number[] = [96, 64];
// Voxels from where it is that a gull starts its next circle.
const CIRCLE_REACH = 128;
const ANYWHERE = Number.POSITIVE_INFINITY;
// The share of landings on a roof within reach, by species.
const ROOF_SHARE: readonly number[] = [0.3, 0.4];
// Further for a gull, which circles out over the sea and the sand in front of the buildings.
const ROOF_REACH: readonly number[] = [160, 64];

const FLUTTER_SPEED = 7;
const FLUTTER_RISE = 4;
const HOP_SPEED = 2.5;
const HOP_REACH = 4;

const FLEE_SPEED = 16;
const FLEE_FLIGHT = 6;
const LEAVE_SPEED = 14;
// Long enough to cover the whole way out at LEAVE_SPEED, so a bird vanishes far off, not overhead.
const LEAVE_FLIGHT = 20;
const LEAVE_STAGGER = 8;
const RETURN_STAGGER = 30;

const STAND_SPELL = { min: 2, max: 6 };
const PECK_SPELL = { min: 1, max: 3 };
const PECK_PITCH = 0.7;
const PECK_RATE = 9;
// Facing an onshore wind: the sea is +z everywhere.
const WIND_HEADING = 0;

// Wing beats a second, by species.
const FLAP_RATE: readonly number[] = [3, 7];
// A soaring gull beats a few times every so often and glides the rest.
const SOAR_FLAP_EVERY = 5;
const SOAR_FLAP_SHARE = 0.2;

const TURN: readonly number[] = [2.5, 6];

const SALT = 0x6b1d;

export interface Flock extends Flyer {
  readonly count: number;
  readonly species: Uint8Array;
  // Within its species: bird r is about while the world wants more than r of them.
  readonly rank: Uint8Array;
  readonly state: Uint8Array;
  readonly timer: Float32Array;
  readonly shy: Float32Array;
  readonly aloft: Float32Array;
  readonly targetX: Float32Array;
  readonly targetY: Float32Array;
  readonly targetZ: Float32Array;
  readonly circleX: Float32Array;
  readonly circleZ: Float32Array;
  readonly radius: Float32Array;
  readonly altitude: Float32Array;
  // Angle round the circle, signed by which way it turns.
  readonly phase: Float32Array;
  readonly spin: Int8Array;
  // The roof spot a bird is bound for or stands on, -1 for the ground.
  readonly perch: Int16Array;
  readonly random: Random;
  clock: number;
}

export interface FlockWorld {
  readonly beach: Spots;
  readonly sea: Spots;
  readonly plazas: Spots;
  readonly roofs: Spots;
  readonly day: boolean;
  readonly weather: Weather;
  readonly fireworks: boolean;
  scare(x: number, z: number, radius: number): boolean;
}

export const isBirdDay = (time: number): boolean =>
  time >= SUNRISE_TIME + DAWN_DELAY && time < SUNSET_TIME;

export function wantedGulls(world: FlockWorld): number {
  if (!world.day || world.fireworks || world.weather === 'storm') return 0;
  if (world.beach.count === 0) return 0;
  const full = Math.min(
    GULLS,
    Math.max(FEWEST_GULLS, Math.ceil(world.beach.count / BEACH_PER_GULL)),
  );
  return world.weather === 'rain' ? Math.floor(full / 2) : full;
}

function wantedPigeons(world: FlockWorld): number {
  if (!world.day || world.fireworks || world.weather === 'storm' || world.weather === 'rain')
    return 0;
  if (world.plazas.count === 0) return 0;
  return Math.min(PIGEONS, Math.max(FEWEST_PIGEONS, Math.ceil(world.plazas.count / 2)));
}

const floats = (count: number): Float32Array => new Float32Array(count);

export function createFlock(options: {
  readonly seed: number;
  readonly gulls: number;
  readonly pigeons: number;
}): Flock {
  const count = options.gulls + options.pigeons;
  const random = createRandom(options.seed);
  const flock: Flock = {
    count,
    species: Uint8Array.from({ length: count }, (_, bird) =>
      bird < options.gulls ? SPECIES.gull : SPECIES.pigeon,
    ),
    rank: Uint8Array.from({ length: count }, (_, bird) =>
      bird < options.gulls ? bird : bird - options.gulls,
    ),
    state: new Uint8Array(count),
    x: floats(count),
    y: floats(count),
    z: floats(count),
    heading: floats(count),
    bank: floats(count),
    pitch: floats(count),
    timer: Float32Array.from({ length: count }, () => random() * RETURN_STAGGER),
    shy: Float32Array.from({ length: count }, (_, bird) => SHY_EVERY * unitAt(SALT, bird)),
    aloft: floats(count),
    targetX: floats(count),
    targetY: floats(count),
    targetZ: floats(count),
    circleX: floats(count),
    circleZ: floats(count),
    radius: floats(count),
    altitude: floats(count),
    phase: floats(count),
    spin: Int8Array.from({ length: count }, () => (random() < 0.5 ? -1 : 1)),
    perch: new Int16Array(count).fill(-1),
    random,
    clock: 0,
  };
  return flock;
}

const between = (random: Random, range: { readonly min: number; readonly max: number }): number =>
  range.min + random() * (range.max - range.min);

const isGull = (flock: Flock, bird: number): boolean => flock.species[bird] === SPECIES.gull;

const landingOf = (flock: Flock, bird: number, world: FlockWorld): Spots =>
  isGull(flock, bird) ? world.beach : world.plazas;

export const isGrounded = (state: number): boolean =>
  state === STATE.stand || state === STATE.peck || state === STATE.hop;

function nearBird(flock: Flock, bird: number, reach: number): typeof near {
  const gull = isGull(flock, bird);
  near.x = gull ? flock.circleX[bird]! : flock.x[bird]!;
  near.z = gull ? flock.circleZ[bird]! : flock.z[bird]!;
  near.reach = reach;
  return near;
}

function aimAt(flock: Flock, bird: number, spots: Spots, spot: number): void {
  const { scatter } = spots;
  flock.targetX[bird] = spots.x[spot]! + (flock.random() * 2 - 1) * scatter;
  flock.targetY[bird] = spots.y[spot]!;
  flock.targetZ[bird] = spots.z[spot]! + (flock.random() * 2 - 1) * scatter;
}

// Off a weighted spot by a scatter, so litter draws a bird and two birds rarely share a voxel.
function aimAtSpot(flock: Flock, bird: number, spots: Spots, reach: number): boolean {
  const spot = pickSpotNear(spots, nearBird(flock, bird, reach), flock.random());
  if (spot < 0) return false;
  aimAt(flock, bird, spots, spot);
  flock.perch[bird] = -1;
  return true;
}

const BOUND = new Set<number>([STATE.descend, STATE.flutter, STATE.stand, STATE.peck]);

// A perch has room for one bird, there being no scatter on a ridge.
function isTaken(flock: Flock, spot: number): boolean {
  for (let bird = 0; bird < flock.count; bird++) {
    if (flock.perch[bird] === spot && BOUND.has(flock.state[bird]!)) return true;
  }
  return false;
}

// Only a roof within reach: a bird does not cross the plot for one.
function aimAtRoof(flock: Flock, bird: number, roofs: Spots, reach: number): boolean {
  if (flock.random() >= ROOF_SHARE[flock.species[bird]!]!) return false;
  const spot = pickSpotWithin(roofs, nearBird(flock, bird, reach), flock.random());
  if (spot < 0 || isTaken(flock, spot)) return false;
  aimAt(flock, bird, roofs, spot);
  flock.perch[bird] = spot;
  return true;
}

// Over the sea or the sand, whichever the dice pick out of both, within reach of where it is.
function newCircle(flock: Flock, bird: number, world: FlockWorld, reach: number): void {
  const { random } = flock;
  const over =
    world.sea.count > 0 && (world.beach.count === 0 || random() < 0.5) ? world.sea : world.beach;
  near.x = flock.x[bird]!;
  near.z = flock.z[bird]!;
  near.reach = reach;
  const spot = pickSpotNear(over, near, random());
  flock.circleX[bird] = over.x[spot] ?? flock.x[bird]!;
  flock.circleZ[bird] = over.z[spot] ?? flock.z[bird]!;
  flock.radius[bird] = between(random, SOAR_RADIUS);
  flock.altitude[bird] = (over.y[spot] ?? 0) + between(random, { min: SOAR_LOW, max: SOAR_HIGH });
  flock.state[bird] = STATE.soar;
  flock.timer[bird] = between(random, SOAR_SPELL);
}

function land(flock: Flock, bird: number): void {
  flock.state[bird] = STATE.stand;
  flock.y[bird] = flock.targetY[bird]!;
  flock.pitch[bird] = 0;
  flock.timer[bird] = between(flock.random, STAND_SPELL);
}

function startDescent(flock: Flock, bird: number, world: FlockWorld): void {
  const reach = LAND_REACH[flock.species[bird]!]!;
  const aimed =
    aimAtRoof(flock, bird, world.roofs, ROOF_REACH[flock.species[bird]!]!) ||
    aimAtSpot(flock, bird, landingOf(flock, bird, world), reach);
  if (!aimed) return newCircle(flock, bird, world, CIRCLE_REACH);
  flock.state[bird] = flock.species[bird] === SPECIES.gull ? STATE.descend : STATE.flutter;
}

function arrive(flock: Flock, bird: number, world: FlockWorld): void {
  flock.aloft[bird] = 0;
  if (isGull(flock, bird)) {
    newCircle(flock, bird, world, ANYWHERE);
    flock.x[bird] = flock.circleX[bird]!;
    flock.y[bird] = flock.altitude[bird]!;
    flock.z[bird] = flock.circleZ[bird]! + ARRIVE_FROM;
    flock.heading[bird] = Math.PI;
    return;
  }
  if (!aimAtSpot(flock, bird, world.plazas, ANYWHERE)) return;
  const from = flock.random() * Math.PI * 2;
  flock.x[bird] = flock.targetX[bird]! + (Math.sin(from) * ARRIVE_FROM) / 2;
  flock.y[bird] = flock.targetY[bird]! + SOAR_LOW;
  flock.z[bird] = flock.targetZ[bird]! + (Math.cos(from) * ARRIVE_FROM) / 2;
  flock.heading[bird] = from + Math.PI;
  flock.state[bird] = STATE.flutter;
}

function goAway(flock: Flock, bird: number, wait: number): void {
  flock.state[bird] = STATE.away;
  flock.timer[bird] = wait;
}

// Gulls out to sea, pigeons off over the roofs in any direction.
function leave(flock: Flock, bird: number): void {
  const towards = isGull(flock, bird) ? 0 : flock.random() * Math.PI * 2;
  const reach = ARRIVE_FROM * 2;
  flock.targetX[bird] = flock.x[bird]! + Math.sin(towards) * reach;
  flock.targetY[bird] = flock.y[bird]! + SOAR_HIGH;
  flock.targetZ[bird] = flock.z[bird]! + Math.cos(towards) * reach;
  flock.state[bird] = STATE.leave;
  flock.timer[bird] = LEAVE_FLIGHT;
}

// Steeply up and away; nothing says where the scare came from, so a gull makes for the sea.
function flee(flock: Flock, bird: number): void {
  const gull = isGull(flock, bird);
  const towards = gull ? flock.random() * 2 - 1 : flock.random() * Math.PI * 2;
  const reach = gull ? 30 : 40;
  flock.targetX[bird] = flock.x[bird]! + Math.sin(towards) * reach;
  flock.targetY[bird] = flock.y[bird]! + (gull ? SOAR_LOW : 18);
  flock.targetZ[bird] = flock.z[bird]! + Math.cos(towards) * reach;
  flock.state[bird] = STATE.flee;
  flock.timer[bird] = FLEE_FLIGHT;
  flock.aloft[bird] = 0;
}

// Put up by something the people grid does not hold: a cat's pounce.
export function startle(flock: Flock, bird: number): void {
  if (isGrounded(flock.state[bird]!)) flee(flock, bird);
}

function takeOff(flock: Flock, bird: number, world: FlockWorld, wanted: boolean): void {
  if (!wanted) return leave(flock, bird);
  flock.aloft[bird] = 0;
  if (isGull(flock, bird)) return newCircle(flock, bird, world, CIRCLE_REACH);
  startDescent(flock, bird, world);
}

// Written into, so a step allocates nothing.
const motion = { speed: 0, turnRate: 0 };
const point = { x: 0, y: 0, z: 0 };
const near = { x: 0, z: 0, reach: 0 };

function motionOf(flock: Flock, bird: number, speed: number): typeof motion {
  motion.speed = speed;
  motion.turnRate = TURN[flock.species[bird]!]!;
  return motion;
}

const at = (x: number, y: number, z: number): typeof point => {
  point.x = x;
  point.y = y;
  point.z = z;
  return point;
};

function decideAloft(flock: Flock, bird: number, world: FlockWorld, wanted: boolean): void {
  if (!wanted) return leave(flock, bird);
  const due = flock.aloft[bird]! + SOAR_SPELL.max > MAX_SOAR;
  if (world.weather === 'rain' || due || flock.random() < 0.5)
    return startDescent(flock, bird, world);
  newCircle(flock, bird, world, CIRCLE_REACH);
}

function soar(flock: Flock, bird: number, dt: number, world: FlockWorld, wanted: boolean): void {
  const radius = flock.radius[bird]!;
  flock.phase[bird]! += (flock.spin[bird]! * SOAR_SPEED * dt) / radius;
  const phase = flock.phase[bird]!;
  const to = at(
    flock.circleX[bird]! + Math.sin(phase) * radius,
    flock.altitude[bird]!,
    flock.circleZ[bird]! + Math.cos(phase) * radius,
  );
  flyToward(flock, bird, to, motionOf(flock, bird, SOAR_SPEED * 1.5), dt);
  flock.aloft[bird]! += dt;
  if (!wanted) flock.timer[bird] = Math.min(flock.timer[bird]!, staggerOf(bird));
  flock.timer[bird]! -= dt;
  if (flock.timer[bird]! <= 0) decideAloft(flock, bird, world, wanted);
}

const staggerOf = (bird: number): number => LEAVE_STAGGER * unitAt(SALT, bird);

// The glide slope for a gull, a low hump for a pigeon: both aim lower the nearer they get.
function comeDown(
  flock: Flock,
  bird: number,
  dt: number,
  _world: FlockWorld,
  wanted: boolean,
): void {
  if (!wanted) return leave(flock, bird);
  const tx = flock.targetX[bird]!;
  const tz = flock.targetZ[bird]!;
  const ground = flock.targetY[bird]!;
  const across = Math.hypot(tx - flock.x[bird]!, tz - flock.z[bird]!);
  const gull = isGull(flock, bird);
  const above = gull
    ? Math.min(flock.y[bird]! - ground, across / GLIDE_SLOPE)
    : Math.min(FLUTTER_RISE, across * 0.4);
  const speed = gull ? DESCEND_SPEED : FLUTTER_SPEED;
  flock.aloft[bird]! += dt;
  if (
    flyToward(
      flock,
      bird,
      at(tx, ground + Math.max(0, above), tz),
      motionOf(flock, bird, speed),
      dt,
    )
  ) {
    if (Math.abs(flock.y[bird]! - ground) < 0.01) land(flock, bird);
  }
}

function flyOff(flock: Flock, bird: number, dt: number, world: FlockWorld, wanted: boolean): void {
  const fleeing = flock.state[bird] === STATE.flee;
  const speed = fleeing ? FLEE_SPEED : LEAVE_SPEED;
  const to = at(flock.targetX[bird]!, flock.targetY[bird]!, flock.targetZ[bird]!);
  const arrived = flyToward(flock, bird, to, motionOf(flock, bird, speed), dt);
  flock.timer[bird]! -= dt;
  if (!arrived && flock.timer[bird]! > 0) return;
  if (!fleeing) return goAway(flock, bird, flock.random() * RETURN_STAGGER);
  if (!wanted) return leave(flock, bird);
  // Gone from where it was put up, not from sight: a pigeon settles on another square or roof.
  if (!isGull(flock, bird)) return startDescent(flock, bird, world);
  flock.circleX[bird] = flock.x[bird]!;
  flock.circleZ[bird] = flock.z[bird]!;
  flock.radius[bird] = between(flock.random, SOAR_RADIUS);
  flock.altitude[bird] = flock.y[bird]!;
  flock.state[bird] = STATE.soar;
  flock.timer[bird] = between(flock.random, SOAR_SPELL);
}

function hop(flock: Flock, bird: number, dt: number): boolean {
  const to = at(flock.targetX[bird]!, flock.targetY[bird]!, flock.targetZ[bird]!);
  return flyToward(flock, bird, to, motionOf(flock, bird, HOP_SPEED), dt);
}

function startHop(flock: Flock, bird: number): void {
  const towards = flock.random() * Math.PI * 2;
  const spotted = flock.random() * HOP_REACH;
  flock.targetX[bird] = flock.x[bird]! + Math.sin(towards) * spotted;
  flock.targetY[bird] = flock.y[bird]!;
  flock.targetZ[bird] = flock.z[bird]! + Math.cos(towards) * spotted;
  flock.state[bird] = STATE.hop;
}

function startPeck(flock: Flock, bird: number, littered: boolean): void {
  flock.state[bird] = STATE.peck;
  flock.timer[bird] = between(flock.random, PECK_SPELL) * (littered ? 2 : 1);
}

const isPerched = (flock: Flock, bird: number): boolean => flock.perch[bird]! >= 0;

// Where it stands, -1 for a spot gone from under it since: a building pulled down, sand built on.
function standingSpot(flock: Flock, bird: number, spots: Spots): number {
  const spot = spotAt(spots, flock.x[bird]!, flock.z[bird]!);
  return spot >= 0 && Math.abs(spots.y[spot]! - flock.y[bird]!) < 0.5 ? spot : -1;
}

function decideGrounded(flock: Flock, bird: number, world: FlockWorld, wanted: boolean): void {
  const spots = isPerched(flock, bird) ? world.roofs : landingOf(flock, bird, world);
  const spot = standingSpot(flock, bird, spots);
  if (!wanted || spot < 0) return takeOff(flock, bird, world, wanted);
  if (isGull(flock, bird) && world.weather === 'rain') return land(flock, bird);
  pickPastime(flock, bird, world, spots.weight[spot]! > 1);
}

// A littered spot keeps a bird pecking twice as often and twice as long. A hop off a ridge
// would be into thin air.
function pickPastime(flock: Flock, bird: number, world: FlockWorld, littered: boolean): void {
  const gull = isGull(flock, bird);
  const roll = flock.random();
  if (roll < (littered ? 0.6 : 0.3)) return startPeck(flock, bird, littered);
  if (roll > (gull ? 0.85 : 0.92)) return takeOff(flock, bird, world, true);
  if (!gull && roll > 0.6 && !isPerched(flock, bird)) return startHop(flock, bird);
  land(flock, bird);
}

// Staggered by bird, so the flock's looks round spread over the frames.
function looksRound(flock: Flock, bird: number, dt: number): boolean {
  flock.shy[bird]! -= dt;
  if (flock.shy[bird]! > 0) return false;
  flock.shy[bird]! += SHY_EVERY;
  return true;
}

const shyOf = (flock: Flock, bird: number): number => SHY_RADIUS[flock.species[bird]!]!;

function poseStill(flock: Flock, bird: number, dt: number, world: FlockWorld): void {
  if (flock.state[bird] === STATE.peck) {
    flock.pitch[bird] = PECK_PITCH * Math.max(0, Math.sin(flock.clock * PECK_RATE + bird));
    return;
  }
  flock.pitch[bird] = 0;
  if (isGull(flock, bird) && world.weather === 'rain') faceTowards(flock, bird, WIND_HEADING, dt);
}

function grounded(
  flock: Flock,
  bird: number,
  dt: number,
  world: FlockWorld,
  wanted: boolean,
): void {
  // Nobody walks on a roof, and the people below are far enough off.
  if (
    looksRound(flock, bird, dt) &&
    !isPerched(flock, bird) &&
    world.scare(flock.x[bird]!, flock.z[bird]!, shyOf(flock, bird))
  ) {
    return flee(flock, bird);
  }
  settle(flock, bird, dt);
  if (flock.state[bird] === STATE.hop) {
    if (wanted && !hop(flock, bird, dt)) return;
    flock.pitch[bird] = 0;
    return land(flock, bird);
  }
  poseStill(flock, bird, dt, world);
  if (!wanted) flock.timer[bird] = Math.min(flock.timer[bird]!, staggerOf(bird));
  flock.timer[bird]! -= dt;
  if (flock.timer[bird]! <= 0) decideGrounded(flock, bird, world, wanted);
}

function stepAway(
  flock: Flock,
  bird: number,
  dt: number,
  world: FlockWorld,
  wanted: boolean,
): void {
  if (!wanted) return;
  flock.timer[bird]! -= dt;
  if (flock.timer[bird]! <= 0) arrive(flock, bird, world);
}

type Step = (flock: Flock, bird: number, dt: number, world: FlockWorld, wanted: boolean) => void;

// By STATE, in its order.
const STEPS: readonly Step[] = [
  stepAway,
  soar,
  comeDown,
  grounded,
  grounded,
  grounded,
  comeDown,
  flyOff,
  flyOff,
];

// Already off or on the way: a show has nothing more to scatter.
const GONE: ReadonlySet<number> = new Set([STATE.away, STATE.flee, STATE.leave]);

function stepBird(
  flock: Flock,
  bird: number,
  dt: number,
  world: FlockWorld,
  wanted: boolean,
): void {
  const state = flock.state[bird]!;
  if (world.fireworks && !GONE.has(state)) return flee(flock, bird);
  STEPS[state]!(flock, bird, dt, world, wanted);
}

const isWanted = (flock: Flock, bird: number, gulls: number, pigeons: number): boolean =>
  flock.rank[bird]! < (isGull(flock, bird) ? gulls : pigeons);

export function stepFlock(flock: Flock, dt: number, world: FlockWorld): void {
  flock.clock += dt;
  const gulls = wantedGulls(world);
  const pigeons = wantedPigeons(world);
  for (let bird = 0; bird < flock.count; bird++) {
    stepBird(flock, bird, dt, world, isWanted(flock, bird, gulls, pigeons));
  }
}

// For a resort opened in daylight: the birds already there rather than all flying in.
export function settleFlock(flock: Flock, world: FlockWorld): void {
  const gulls = wantedGulls(world);
  const pigeons = wantedPigeons(world);
  for (let bird = 0; bird < flock.count; bird++) {
    if (flock.state[bird] !== STATE.away || !isWanted(flock, bird, gulls, pigeons)) continue;
    const gull = isGull(flock, bird);
    if (gull && flock.random() < 0.5) {
      newCircle(flock, bird, world, ANYWHERE);
      flock.phase[bird] = flock.random() * Math.PI * 2;
      flock.x[bird] = flock.circleX[bird]! + Math.sin(flock.phase[bird]!) * flock.radius[bird]!;
      flock.y[bird] = flock.altitude[bird]!;
      flock.z[bird] = flock.circleZ[bird]! + Math.cos(flock.phase[bird]!) * flock.radius[bird]!;
      continue;
    }
    if (!aimAtSpot(flock, bird, gull ? world.beach : world.plazas, ANYWHERE)) continue;
    flock.x[bird] = flock.targetX[bird]!;
    flock.z[bird] = flock.targetZ[bird]!;
    flock.heading[bird] = flock.random() * Math.PI * 2;
    land(flock, bird);
  }
}

function flapping(flock: Flock, bird: number): boolean {
  const state = flock.state[bird]!;
  if (state === STATE.descend) return false;
  if (state !== STATE.soar) return true;
  const beat = (flock.clock + bird * 1.7) / SOAR_FLAP_EVERY;
  return beat - Math.floor(beat) < SOAR_FLAP_SHARE || flock.pitch[bird]! < -0.2;
}

// -1 for a bird not drawn.
export function frameOf(flock: Flock, bird: number): number {
  const state = flock.state[bird]!;
  if (state === STATE.away) return -1;
  if (isGrounded(state)) return FRAME.stand;
  if (!flapping(flock, bird)) return FRAME.glide;
  const beat = (flock.clock + bird * 0.37) * FLAP_RATE[flock.species[bird]!]! * 2;
  return Math.floor(beat) % 2 === 0 ? FRAME.flap : FRAME.glide;
}
