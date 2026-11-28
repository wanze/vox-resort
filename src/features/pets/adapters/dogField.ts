import { Group } from 'three/webgpu';
import { ADULT_VOXELS } from '../../../../voxel-gen/people/figure.ts';
import {
  DOG_COATS,
  DOG_COLLARS,
  DOG_FRAMES,
  LEAD_VOXELS,
} from '../../../../voxel-gen/props/dog.ts';
import { NOT_DRAWN, type DrawnPeople } from '../../crowd/adapters/crowdField';
import { nodeIndexFor, type NodeIndex } from '../../crowd/domain/nearestNode';
import type { WalkNetwork } from '../../crowd/domain/walkNetwork';
import type { Guests } from '../../guests/domain/guests';
import type { BakedLightVolume } from '../../lighting/adapters/bakedLightVolume';
import { buildPutField, totalOf, type PutField } from '../../rendering/adapters/putField';
import type { ModelGeometry } from '../../rendering/adapters/voxelMeshBuilder';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import { pathHeightAt } from '../domain/ground';
import {
  DOG,
  dogFrame,
  dogsFor,
  LEAD_REACH,
  onLead,
  OWNER,
  ownerPostureOf,
  stepDog,
  type Owner,
  type Petter,
} from '../domain/heel';
import { handOf, LEAD_SEGMENTS, leadPoints, stretchMatrix, type Point } from '../domain/lead';
import { coatOf, DOG_SHARE, dogRosterFor, refreshDogRoster } from '../domain/owners';
import { PET_REACH } from '../domain/stops';

export interface DogField {
  readonly group: Group;
  readonly drawCalls: number;
  readonly triangleCount: number;
  // dt in crowd seconds, after the crowd has written where everybody is drawn.
  advance(dt: number, people: DrawnPeople, guests: Guests, world: DogWorld): void;
  // Where the dogs were drawn, for the birds: every one counts as far as a child does.
  readonly walkers: {
    readonly count: number;
    readonly x: Float32Array;
    readonly z: Float32Array;
    readonly child: Uint8Array;
  };
  dispose(): void;
}

export interface DogWorld {
  readonly network: WalkNetwork;
  // In a venue or its line, drawn or not: a swimmer in the pool is in one too.
  inVenue(person: number): boolean;
}

export interface DogFieldOptions {
  // Coat by coat, each coat's frames in DOG_FRAME's order, as dog.ts lists them.
  readonly models: readonly ModelGeometry[];
  readonly lead: ModelGeometry | null;
  // The crowd's: a dog is kept per body that might walk one.
  readonly capacity: number;
  readonly lightVolume?: BakedLightVolume | null;
}

// Parties are a few people each, so this is room for twice the share's worth of dogs per coat.
const dogsPerField = (capacity: number): number => Math.ceil((capacity * DOG_SHARE) / 2) + 8;

// Frames, not ticks: who walks a dog only changes at check-in and check-out.
const RECOUNT_FRAMES = 30;
// A petted dog wriggles from side to side, its tail going; radians and radians a crowd second.
const WIGGLE = 0.25;
const WIGGLE_RATE = 1.6;
const LEAD_THICK = LEAD_VOXELS / 2;
// A petter is looked for a little past where a stop sends them, as the hand reaches out.
const PETTER_REACH = PET_REACH + 2;

interface Petters {
  count: number;
  readonly x: Float32Array;
  readonly z: Float32Array;
  readonly heading: Float32Array;
}

const pettersFor = (capacity: number): Petters => ({
  count: 0,
  x: new Float32Array(capacity),
  z: new Float32Array(capacity),
  heading: new Float32Array(capacity),
});

function findPetters(people: DrawnPeople, into: Petters): void {
  into.count = 0;
  for (let person = 0; person < people.count; person++) {
    if (people.code[person] !== DRAWN_POSE.pet || into.count >= into.x.length) continue;
    into.x[into.count] = people.x[person]!;
    into.z[into.count] = people.z[person]!;
    into.heading[into.count] = people.heading[person]!;
    into.count++;
  }
}

const petter: Petter = { x: 0, z: 0, heading: 0 };

function petterNear(petters: Petters, owner: Owner): Petter | null {
  if (owner.posture !== OWNER.standing) return null;
  let nearest = PETTER_REACH;
  let found = -1;
  for (let at = 0; at < petters.count; at++) {
    const apart = Math.hypot(petters.x[at]! - owner.x, petters.z[at]! - owner.z);
    if (apart < nearest) {
      nearest = apart;
      found = at;
    }
  }
  if (found < 0) return null;
  petter.x = petters.x[found]!;
  petter.z = petters.z[found]!;
  petter.heading = petters.heading[found]!;
  return petter;
}

const owner: Owner = { x: 0, y: 0, z: 0, heading: 0, posture: OWNER.away };

function readOwner(people: DrawnPeople, person: number, world: DogWorld): Owner {
  const code = person < people.count ? people.code[person]! : NOT_DRAWN;
  owner.posture = code === NOT_DRAWN ? OWNER.away : ownerPostureOf(code);
  if (owner.posture === OWNER.away && world.inVenue(person)) owner.posture = OWNER.inside;
  owner.x = people.x[person]!;
  owner.y = people.y[person]!;
  owner.z = people.z[person]!;
  owner.heading = people.heading[person]!;
  return owner;
}

const hand: Point = { x: 0, y: 0, z: 0 };
const collar: Point = { x: 0, y: 0, z: 0 };
const points = new Float32Array((LEAD_SEGMENTS + 1) * 3);
const stretch = new Float32Array(9);

function putLead(lead: PutField, frame: number, x: number, y: number, z: number, heading: number) {
  const [up, ahead] = DOG_COLLARS[frame]!;
  handOf(owner, ADULT_VOXELS, owner.heading, hand);
  collar.x = x + ahead * Math.sin(heading);
  collar.y = y + up;
  collar.z = z + ahead * Math.cos(heading);
  if (Math.hypot(collar.x - hand.x, collar.z - hand.z) > LEAD_REACH + 4) return;
  leadPoints(hand, collar, points);
  for (let at = 0; at < LEAD_SEGMENTS; at++) {
    const from = at * 3;
    const dx = points[from + 3]! - points[from]!;
    const dy = points[from + 4]! - points[from + 1]!;
    const dz = points[from + 5]! - points[from + 2]!;
    stretchMatrix(dx, dy, dz, LEAD_THICK, LEAD_VOXELS, stretch);
    lead.putTurned(
      points[from]! + dx / 2,
      points[from + 1]! + dy / 2,
      points[from + 2]! + dz / 2,
      stretch,
    );
  }
}

interface Drawing {
  readonly dogs: ReturnType<typeof dogsFor>;
  readonly roster: ReturnType<typeof dogRosterFor>;
  readonly before: Int32Array;
  readonly listed: Uint8Array;
  readonly petters: Petters;
  readonly walkers: DogField['walkers'] & { count: number };
  readonly fields: readonly (PutField | null)[];
  readonly lead: PutField | null;
  frames: number;
  clock: number;
}

// A body that stopped walking a dog may walk the next party's: it must not bring this one along.
function recount(drawing: Drawing, guests: Guests): void {
  const { roster, before, listed, dogs } = drawing;
  const was = Math.min(roster.count, before.length);
  before.set(roster.walkers.subarray(0, was));
  refreshDogRoster(roster, guests, Math.floor(drawing.frames / RECOUNT_FRAMES));
  for (let at = 0; at < roster.count; at++) listed[roster.walkers[at]!] = 1;
  for (let at = 0; at < was; at++) {
    if (listed[before[at]!] !== 1) dogs.state[before[at]!] = DOG.hidden;
  }
  for (let at = 0; at < roster.count; at++) listed[roster.walkers[at]!] = 0;
}

function drawDog(drawing: Drawing, person: number, frame: number, guests: Guests): void {
  const { dogs, walkers, lead } = drawing;
  const x = dogs.x[person]!;
  const y = dogs.y[person]!;
  const z = dogs.z[person]!;
  const wiggles = dogs.state[person] === DOG.greet && dogs.moving[person] === 0;
  const wiggle = wiggles ? WIGGLE * Math.sin(drawing.clock * WIGGLE_RATE) : 0;
  const heading = dogs.heading[person]! + wiggle;
  const field = drawing.fields[coatOf(guests, person) * DOG_FRAMES + frame];
  field?.put(x, y, z, Math.cos(heading), Math.sin(heading));
  walkers.x[walkers.count] = x;
  walkers.z[walkers.count] = z;
  walkers.count++;
  if (lead && onLead(dogs, person)) {
    putLead(lead, frame, x, y, z, heading);
  }
}

function fieldsFor(options: DogFieldOptions, group: Group): (PutField | null)[] {
  const capacity = dogsPerField(Math.max(0, options.capacity));
  const lightVolume = options.lightVolume ?? null;
  return Array.from({ length: DOG_COATS * DOG_FRAMES }, (_, at) => {
    const model = options.models[at];
    if (!model) return null;
    const field = buildPutField({ name: model.id, model, capacity, lightVolume });
    group.add(field.group);
    return field;
  });
}

function leadFor(options: DogFieldOptions, group: Group): PutField | null {
  if (!options.lead) return null;
  const lead = buildPutField({
    name: options.lead.id,
    model: options.lead,
    capacity: dogsPerField(Math.max(0, options.capacity)) * LEAD_SEGMENTS,
    lightVolume: options.lightVolume ?? null,
  });
  group.add(lead.group);
  return lead;
}

export function buildDogField(options: DogFieldOptions): DogField {
  const group = new Group();
  group.name = 'dogs';
  const capacity = Math.max(0, options.capacity);
  const fields = fieldsFor(options, group);
  const lead = leadFor(options, group);
  const drawn = [...fields, lead].filter((field): field is PutField => field !== null);
  const drawing: Drawing = {
    dogs: dogsFor(capacity),
    roster: dogRosterFor(capacity),
    before: new Int32Array(capacity),
    listed: new Uint8Array(capacity),
    petters: pettersFor(capacity),
    walkers: {
      count: 0,
      x: new Float32Array(capacity),
      z: new Float32Array(capacity),
      child: new Uint8Array(capacity).fill(1),
    },
    fields,
    lead,
    frames: 0,
    clock: 0,
  };
  const { dogs, roster, petters, walkers } = drawing;
  // Rebuilt only when an edit or a load hands over another network.
  let paths: { readonly network: WalkNetwork; readonly index: NodeIndex } | null = null;
  const ground = (x: number, z: number): number =>
    paths ? pathHeightAt(paths.network, paths.index, x, z) : Number.NaN;

  return {
    group,
    get drawCalls() {
      return totalOf(drawn, 'drawCalls');
    },
    get triangleCount() {
      return totalOf(drawn, 'triangleCount');
    },
    walkers,
    advance(dt, people, guests, world) {
      const { network } = world;
      if (paths?.network !== network) paths = { network, index: nodeIndexFor(network) };
      const step = Math.max(0, dt);
      recount(drawing, guests);
      drawing.frames++;
      drawing.clock += step;
      findPetters(people, petters);
      for (const field of drawn) field.begin();
      walkers.count = 0;
      for (let at = 0; at < roster.count; at++) {
        const person = roster.walkers[at]!;
        if (person >= capacity) continue;
        readOwner(people, person, world);
        stepDog(dogs, person, owner, petterNear(petters, owner), step, ground);
        const frame = dogFrame(dogs, person);
        if (frame >= 0) drawDog(drawing, person, frame, guests);
      }
      for (const field of drawn) field.end();
    },
    dispose() {
      for (const field of drawn) field.dispose();
      group.clear();
    },
  };
}
