import { Group } from 'three/webgpu';
import { CAT_COATS, CAT_FRAMES } from '../../../../voxel-gen/props/cat.ts';
import { nodeIndexFor } from '../../crowd/domain/nearestNode';
import type { WalkNetwork } from '../../crowd/domain/walkNetwork';
import type { Shore } from '../../layout/domain/shoreline';
import type { BakedLightVolume } from '../../lighting/adapters/bakedLightVolume';
import { buildPutField, totalOf, type PutField } from '../../rendering/adapters/putField';
import type { ModelGeometry } from '../../rendering/adapters/voxelMeshBuilder';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import type { Weather } from '../../sim/domain/weather';
import { catGroundOf } from '../domain/catGround';
import {
  catFrame,
  CATS,
  claimCat,
  createColony,
  DOG_REACH,
  settleColony,
  sittingNear,
  CAT_STATE as CAT,
  stepColony,
  strandAway,
  wantedCats,
  type Colony,
  type ColonyWorld,
  type Sighting,
} from '../domain/colony';
import { turnMatrix } from '../domain/flight';
import { ledgesOn } from '../domain/ledges';
import { trailsTo, type Gate } from '../domain/trails';
import type { CatLookup } from '../domain/petting';
import {
  createFlock,
  FRAMES,
  frameOf,
  GULLS,
  isBirdDay,
  PIGEONS,
  settleFlock,
  stepFlock,
  type Flock,
  type FlockWorld,
} from '../domain/flock';
import { fillShyGrid, isScared, SHY_EVERY, shyGridFor, type Walkers } from '../domain/shy';
import { attract, NO_SPOTS, type Spots } from '../domain/spots';

// A backgrounded tab reports its absence as one frame. Same value as the balloons', not shared.
const MAX_STEP = 0.1;

export interface WildlifeSpots {
  readonly beach: Spots;
  readonly sea: Spots;
  readonly plazas: Spots;
  readonly roofs: Spots;
  // Where a cat may sit up off the ground, before the ground says which it can reach.
  readonly ledges?: Spots;
  // The resort's gates, where a cat comes in and goes out.
  readonly gates?: readonly Gate[];
}

// Who is drawn doing what, read for the guests bowed to stroke a cat.
export interface Posers {
  readonly count: number;
  readonly x: ArrayLike<number>;
  readonly z: ArrayLike<number>;
  readonly code: ArrayLike<number>;
}

export interface WildlifeWorld {
  // The day's fraction, as the clock keeps it.
  readonly time: number;
  readonly weather: Weather;
  readonly fireworks: boolean;
  // Read only every SHY_EVERY, so the caller may work out where people are drawn on demand.
  people(): readonly Walkers[];
  // Apart from the people: a bird counts a dog as a child, a cat as worse.
  dogs?(): Walkers;
  // The paths the cats walk; without them no cat comes out.
  readonly network?: WalkNetwork;
  readonly posers?: Posers;
}

export interface WildlifeField {
  readonly group: Group;
  readonly drawCalls: number;
  readonly triangleCount: number;
  readonly flock: Readonly<Flock>;
  readonly colony: Readonly<Colony>;
  // For the sim, which stops a guest for a sitting cat and tells the cat how it went.
  readonly cats: CatLookup;
  advance(dt: number, world: WildlifeWorld): void;
  // Birds on a spot no longer offered take off at their next decision.
  respot(spots: WildlifeSpots): void;
  // Drawn litter, read for where it lies: only on a change, never per frame.
  attract(pieces: readonly { readonly x: number; readonly z: number }[]): void;
  dispose(): void;
}

export interface WildlifeFieldOptions {
  // gull-glide, gull-flap, gull-stand, pigeon-glide, pigeon-flap, pigeon-stand.
  readonly models: readonly ModelGeometry[];
  readonly spots: WildlifeSpots;
  readonly seed: number;
  readonly lightVolume?: BakedLightVolume | null;
  // Coat by coat, each coat's frames in CAT_FRAME's order, as cat.ts lists them.
  readonly cats?: readonly ModelGeometry[];
  readonly shore?: Shore | null;
}

type Mutable<T> = { -readonly [key in keyof T]: T[key] };

const capacityOf = (field: number): number => (field < FRAMES ? GULLS : PIGEONS);

const matrix = new Float32Array(9);

function draw(flock: Flock, fields: readonly (PutField | null)[]): void {
  for (const field of fields) field?.begin();
  for (let bird = 0; bird < flock.count; bird++) {
    const frame = frameOf(flock, bird);
    if (frame < 0) continue;
    const field = fields[flock.species[bird]! * FRAMES + frame];
    if (!field) continue;
    turnMatrix(flock.heading[bird]!, flock.pitch[bird]!, flock.bank[bird]!, matrix);
    field.putTurned(flock.x[bird]!, flock.y[bird]!, flock.z[bird]!, matrix);
  }
  for (const field of fields) field?.end();
}

// A stroked cat leans into the hand from side to side; radians, and radians a real second.
const RUB = 0.2;
const RUB_RATE = 5;
// Voxels off the spot the claim gave that the drawn petter may stand, bowed over the cat.
const PETTER_NEAR = 1.5;

function catFieldsFor(options: WildlifeFieldOptions, group: Group): (PutField | null)[] {
  return Array.from({ length: CAT_COATS * CAT_FRAMES }, (_, at) => {
    const model = options.cats?.[at];
    if (!model) return null;
    const field = buildPutField({
      name: model.id,
      model,
      capacity: CATS,
      lightVolume: options.lightVolume ?? null,
    });
    group.add(field.group);
    return field;
  });
}

function drawCats(colony: Colony, fields: readonly (PutField | null)[]): void {
  for (const field of fields) field?.begin();
  for (let cat = 0; cat < colony.count; cat++) {
    const frame = catFrame(colony, cat);
    if (frame < 0) continue;
    const field = fields[colony.coat[cat]! * CAT_FRAMES + frame];
    const rubbing = colony.state[cat] === CAT.petted && colony.moving[cat] === 0;
    const heading = colony.heading[cat]! + (rubbing ? RUB * Math.sin(colony.clock * RUB_RATE) : 0);
    field?.put(
      colony.x[cat]!,
      colony.y[cat]!,
      colony.z[cat]!,
      Math.cos(heading),
      Math.sin(heading),
    );
  }
  for (const field of fields) field?.end();
}

function petterAt(posers: Posers | undefined, x: number, z: number): boolean {
  if (!posers) return false;
  for (let person = 0; person < posers.count; person++) {
    if (posers.code[person] !== DRAWN_POSE.pet) continue;
    if (Math.hypot(posers.x[person]! - x, posers.z[person]! - z) <= PETTER_NEAR) return true;
  }
  return false;
}

const anyCatOut = (colony: Colony): boolean => colony.state.some((state) => state !== CAT.away);

export function buildWildlifeField(options: WildlifeFieldOptions): WildlifeField {
  const group = new Group();
  group.name = 'wildlife';
  const fields = Array.from({ length: 2 * FRAMES }, (_, at) => {
    const model = options.models[at];
    if (!model) return null;
    const field = buildPutField({
      name: model.id,
      model,
      capacity: capacityOf(at),
      lightVolume: options.lightVolume ?? null,
    });
    group.add(field.group);
    return field;
  });
  const catFields = catFieldsFor(options, group);
  const drawn = [...fields, ...catFields].filter((field): field is PutField => field !== null);
  const flock = createFlock({ seed: options.seed, gulls: GULLS, pigeons: PIGEONS });
  const colony = createColony({ seed: options.seed, cats: catFields.some(Boolean) ? CATS : 0 });
  const shore = options.shore ?? null;
  let spots = options.spots;
  let grid = shyGridFor(0);
  let catGrid = shyGridFor(0);
  let sinceLook = SHY_EVERY;
  let settled = false;
  let written = false;
  let pieces: readonly { readonly x: number; readonly z: number }[] = [];
  // Rebuilt only when an edit or a load hands over another network, or other ledges.
  let paths: WalkNetwork | null = null;
  let posers: Posers | undefined;
  // Written into each frame rather than built.
  const world: Mutable<FlockWorld> = {
    ...spots,
    day: false,
    weather: 'clear',
    fireworks: false,
    scare: (x, z, radius) => isScared(grid, x, z, radius),
  };
  const catWorld: Mutable<ColonyWorld> = {
    plazas: spots.plazas,
    ledges: ledgesOn(NO_SPOTS, () => Number.NaN),
    time: 0,
    weather: 'clear',
    fireworks: false,
    flock,
    ground: () => Number.NaN,
    trails: null,
    scare: (x, z, radius, into) => isScared(catGrid, x, z, radius, into),
    petterAt: (x, z) => petterAt(posers, x, z),
  };

  function reground(network: WalkNetwork): void {
    paths = network;
    const index = nodeIndexFor(network);
    catWorld.ground = catGroundOf(network, index, shore);
    catWorld.trails = trailsTo(network, index, spots.gates ?? []);
    catWorld.ledges = ledgesOn(spots.ledges ?? NO_SPOTS, catWorld.ground);
    strandAway(colony, catWorld.ground);
  }

  function look(seen: WildlifeWorld): void {
    const people = seen.people();
    const dogs = seen.dogs?.();
    grid = fillShyGrid(grid, dogs ? [...people, dogs] : people);
    if (colony.count === 0 || (wantedCats(catWorld) === 0 && !anyCatOut(colony))) return;
    catGrid = fillShyGrid(catGrid, dogs ? [...people, { ...dogs, reach: DOG_REACH }] : people);
  }

  const sighting: Sighting = { cat: -1, x: 0, z: 0, bold: 0 };
  const cats: CatLookup = {
    sittingNear: (x, z, reach) => sittingNear(colony, x, z, reach, sighting),
    claim: (cat, x, z, tame) => claimCat(colony, cat, x, z, tame),
  };

  return {
    group,
    get drawCalls() {
      return totalOf(drawn, 'drawCalls');
    },
    get triangleCount() {
      return totalOf(drawn, 'triangleCount');
    },
    flock,
    colony,
    cats,
    advance(dt, seen) {
      const step = Math.min(Math.max(dt, 0), MAX_STEP);
      if (step === 0 && written) return;
      world.day = isBirdDay(seen.time);
      world.weather = seen.weather;
      world.fireworks = seen.fireworks;
      catWorld.time = seen.time;
      catWorld.weather = seen.weather;
      catWorld.fireworks = seen.fireworks;
      posers = seen.posers;
      if (seen.network && seen.network !== paths) reground(seen.network);
      sinceLook += step;
      if (sinceLook >= SHY_EVERY) {
        sinceLook %= SHY_EVERY;
        look(seen);
      }
      if (!settled) {
        settleFlock(flock, world);
        if (paths) settleColony(colony, catWorld);
      }
      settled = true;
      stepFlock(flock, step, world);
      if (paths) stepColony(colony, step, catWorld);
      draw(flock, fields);
      drawCats(colony, catFields);
      written = true;
    },
    respot(next) {
      spots = next;
      world.beach = next.beach;
      world.sea = next.sea;
      world.plazas = next.plazas;
      world.roofs = next.roofs;
      catWorld.plazas = next.plazas;
      attract(spots.beach, pieces);
      attract(spots.plazas, pieces);
      paths = null;
    },
    attract(drawnLitter) {
      pieces = drawnLitter;
      attract(spots.beach, pieces);
      attract(spots.plazas, pieces);
    },
    dispose() {
      for (const field of drawn) field.dispose();
      group.clear();
    },
  };
}
