import {
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  type BufferGeometry,
  type InstancedBufferAttribute,
  type MeshStandardNodeMaterial,
} from 'three/webgpu';
import { SHOWN, type DrawnAs } from '../../choreography/domain/casting';
import type { BakedLightVolume } from '../../lighting/adapters/bakedLightVolume';
import {
  figureGeometry,
  figureMaterial,
  GAZE_PITCH,
  GAZE_STRIDE,
  GAZE_YAW,
  POSE_COS,
  POSE_PHASE,
  POSE_RESTING,
  POSE_SIN,
  POSE_STRIDE,
} from '../../rendering/adapters/figureField';
import { DRAWN_POSE, poseWith, STANDING, WALK } from '../../rendering/domain/poses';
import {
  pixelsPerVoxel,
  sameView,
  standsOut,
  type DetailView,
} from '../../rendering/domain/levelOfDetail';
import type { ModelGeometry } from '../../rendering/adapters/voxelMeshBuilder';
import { standTurned } from '../../rendering/adapters/movingField';
import { buildPutField, type PutField } from '../../rendering/adapters/putField';
import { CHAIR_SEAT_VOXELS } from '../../../../voxel-gen/props/wheelchair.ts';
import { WHEELCHAIR_SHARE } from '../../guests/domain/parties';
import { MAX_STEP, reseatCrowd, RESTING, restingOn, stepCrowd, type Crowd } from '../domain/crowd';
import {
  easeTurn,
  facesParty,
  mingleTurns,
  TALK,
  talkGridFor,
  talkSides,
  type TalkGrid,
} from '../domain/conversation';
import {
  POSTURE,
  reactionFor,
  reactionOf,
  strongestSpectacle,
  type Posture,
  type Spectacles,
} from '../domain/spectacle';
import {
  canopyAt,
  gustOf,
  gustTurn,
  rainwearOf,
  UMBRELLA_COLOURS,
  umbrellaColourOf,
  type Gust,
  type Point,
  type Rainwear,
} from '../domain/rainwear';
import type { WalkNetwork } from '../domain/walkNetwork';
import type { CartStand, ParkedCart } from '../../sim/domain/cartStands';
import {
  BACKPACK_COLOURS,
  bagColourOf,
  bagOf,
  besideAt,
  pushedAt,
  SUITCASE_COLOURS,
  tippedTurn,
  trailedAt,
  wornAt,
  type Carrying,
  type Placed,
} from '../../luggage/domain/luggage';
import {
  heldPose,
  toolAt,
  toolboxBeside,
  type Held,
  type Tool,
  type ToolModel,
} from '../../choreography/domain/tools';
import { buildChairField, type ChairField } from './chairField';

// A drawn pose's code, floored, or this for somebody not drawn at all.
export const NOT_DRAWN = 255;

export interface DrawnPeople {
  readonly count: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly heading: Float32Array;
  readonly code: Uint8Array;
}

export interface CrowdField {
  readonly group: Group;
  // A getter, because relocate rebinds it.
  readonly crowd: Crowd;
  readonly count: number;
  readonly drawCalls: number;
  readonly triangleCount: number;
  // One call so the walk cycle and the walk are stepped by the same clamped, scaled dt. A zero dt
  // writes only when something else changed: the view, the rain, a spectacle, or a touch.
  advance(dt: number, scale: number): void;
  // Something the field reads changed in place, as the sim's offPlot or a recast cast.
  touch(): void;
  setView(view: DetailView | null): void;
  // A rebuild renumbers the places, so it hands over a new cast rather than a new field.
  drawAs(next: DrawnAs | null): void;
  readonly drawnCount: number;
  // Left out of the drawing, as a first-person camera's own body is; null draws everybody again.
  hide(person: number | null): void;
  // `holds` names who the sim keeps where they stand; reseatCrowd says how.
  relocate(network: WalkNetwork, holds?: (person: number) => boolean): void;
  // What there is to look at, read on every write from then on; null for nothing.
  watch(spectacles: Spectacles | null): void;
  // Takes a restored crowd as it is, where relocate would re-anchor everybody.
  adopt(crowd: Crowd): void;
  // Read on every write from then on; gusty wobbles the umbrellas, as in a storm.
  rain(on: boolean, gusty?: boolean): void;
  // As of the last write, the hidden first-person body included; rewritten in place each frame.
  readonly drawn: DrawnPeople;
  dispose(): void;
}

export interface CrowdFieldOptions {
  readonly crowd: Crowd;
  // A person's variant indexes this, in people registry order.
  readonly models: readonly ModelGeometry[];
  readonly lightVolume?: BakedLightVolume | null;
  // Drawn over the crowd, never written into it: the sim steers the crowd and must not see this.
  readonly drawnAs?: DrawnAs;
  // Left out, nobody is drawn in a wheelchair.
  readonly chair?: ModelGeometry;
  // False for people at work, who look but neither cheer nor clap.
  readonly joinsIn?: boolean;
  // One per colour, as umbrellaColourOf deals them. Left out, nobody dresses for the rain.
  readonly umbrellas?: readonly ModelGeometry[];
  // Left out, nobody is drawn with luggage.
  readonly luggage?: LuggageModels;
  // Left out, nobody has a tool in hand.
  readonly tools?: ToolModels;
  // Left out, nobody pushes anything but a party's luggage cart.
  readonly pushes?: PushedModels;
}

// Pushed as a luggage cart is, by its bar at both hands, and nobody pushing one has a hand free
// for a tool: a cleaner's trolley, an extra's rake or hand truck.
export interface PushedModels {
  readonly models: readonly ModelGeometry[];
  // Read on every write: an index into `models`, or -1 for somebody pushing nothing.
  readonly of: (person: number) => number;
  // Read on every write: what is stood where its pusher left it.
  readonly parked?: () => readonly ParkedPush[];
}

export interface ParkedPush {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  // The way its pusher faced, as a cart is parked.
  readonly heading: number;
  readonly model: number;
}

// A model left out is not drawn: an extra's field carries only the tray.
export interface ToolModels {
  readonly models: { readonly [model in ToolModel]?: ModelGeometry };
  // Read on every write: what somebody has with them follows their work, which the cast holds.
  readonly toolOf: (person: number, walking: boolean) => Tool | null;
}

export interface LuggageModels {
  // One per colour, as bagColourOf deals them.
  readonly suitcases: readonly ModelGeometry[];
  readonly backpacks: readonly ModelGeometry[];
  // Left out, a party's cart is drawn as everybody carrying their own.
  readonly cart?: ModelGeometry;
  // Read on every write: the router decides who has their bags in hand, and who a cart.
  readonly carries: (person: number) => Carrying | null;
  // The carts left at the doors, drawn where their pushers stopped until the router lets them go.
  readonly parked?: () => readonly ParkedCart[];
  // The cart with nothing on it, drawn at the doors and in the stands; left out, the loaded one.
  readonly emptyCart?: ModelGeometry;
  // The stands and how many carts each has in, read on every write so they empty as carts go out.
  readonly stands?: () => readonly CartStand[];
  readonly freeAt?: (stand: CartStand) => number;
}

// Parties are a few people each, so this is room for twice the share's worth of users.
const chairsFor = (capacity: number): number => Math.ceil(capacity * WHEELCHAIR_SHARE) + 8;

// Exactly who could ever carry each colour: rainwearOf and the colour are the person's alone.
function umbrellaRoom(capacity: number): number[] {
  const room = Array.from({ length: UMBRELLA_COLOURS }, () => 0);
  for (let person = 0; person < capacity; person++) {
    if (rainwearOf(person, false, false) === 'umbrella') room[umbrellaColourOf(person)]!++;
  }
  return room;
}

interface Rain {
  readonly umbrellas: readonly PutField[];
  on: boolean;
  gusty: boolean;
  // The crowd's, for the gusts to keep step with the walk.
  clock: number;
  // Whether the fields may hold anything, so a dry frame empties them only once. True at first:
  // a mesh starts out drawing every instance it has room for.
  wet: boolean;
}

function buildRain(
  models: readonly ModelGeometry[],
  capacity: number,
  lightVolume: BakedLightVolume | null,
): Rain {
  const room = umbrellaRoom(capacity);
  const umbrellas = models
    .slice(0, UMBRELLA_COLOURS)
    .map((model, colour) =>
      buildPutField({ name: model.id, model, capacity: room[colour]!, lightVolume }),
    );
  return { umbrellas, on: false, gusty: false, clock: 0, wet: true };
}

interface Luggage {
  readonly suitcases: readonly PutField[];
  readonly backpacks: readonly PutField[];
  readonly cart: PutField | null;
  readonly emptyCart: PutField | null;
  readonly carries: (person: number) => Carrying | null;
  readonly parked: () => readonly ParkedCart[];
  readonly stands: () => readonly CartStand[];
  readonly freeAt: (stand: CartStand) => number;
}

// A cart is a whole party's, and only a few are on the plot at once.
const cartsFor = (capacity: number): number => Math.ceil(capacity / 6) + 4;

// Room for a few nine-bay stands an edit may add after the field is built; past it, their bays
// are drawn empty.
const BAYS_ADDED = 4 * 9;

const standRoom = (models: LuggageModels): number =>
  (models.stands?.() ?? []).reduce((total, stand) => total + stand.bays.length, BAYS_ADDED);

// Exactly who could ever carry each bag in each colour: both are the person's alone.
function bagRoom(capacity: number): { suitcases: number[]; backpacks: number[] } {
  const suitcases = Array.from({ length: SUITCASE_COLOURS }, () => 0);
  const backpacks = Array.from({ length: BACKPACK_COLOURS }, () => 0);
  for (let person = 0; person < capacity; person++) {
    const room = bagOf(person) === 'suitcase' ? suitcases : backpacks;
    room[bagColourOf(person)]!++;
  }
  return { suitcases, backpacks };
}

function buildLuggage(
  models: LuggageModels | undefined,
  capacity: number,
  lightVolume: BakedLightVolume | null,
): Luggage | null {
  if (!models) return null;
  const room = bagRoom(capacity);
  const fields = (list: readonly ModelGeometry[], counts: readonly number[]) =>
    list
      .slice(0, counts.length)
      .map((model, colour) =>
        buildPutField({ name: model.id, model, capacity: counts[colour]!, lightVolume }),
      );
  const { cart, emptyCart } = models;
  const parked = cartsFor(capacity);
  const cartField = (model: ModelGeometry | undefined, carts: number) =>
    model ? buildPutField({ name: model.id, model, capacity: carts, lightVolume }) : null;
  return {
    suitcases: fields(models.suitcases, room.suitcases),
    backpacks: fields(models.backpacks, room.backpacks),
    cart: cartField(cart, emptyCart ? parked : parked + standRoom(models)),
    emptyCart: cartField(emptyCart, parked + standRoom(models)),
    carries: models.carries,
    parked: models.parked ?? (() => []),
    stands: models.stands ?? (() => []),
    freeAt: models.freeAt ?? ((stand) => stand.bays.length),
  };
}

const parkedAt: Placed = { x: 0, y: 0, z: 0, tilt: 0 };

function putParked(luggage: Luggage | null): void {
  const field = luggage?.emptyCart ?? luggage?.cart;
  if (!luggage || !field) return;
  for (const cart of luggage.parked()) {
    const cos = Math.cos(cart.heading);
    const sin = Math.sin(cart.heading);
    pushedAt(cart, cos, sin, parkedAt);
    field.put(parkedAt.x, parkedAt.y, parkedAt.z, cos, sin);
  }
  for (const stand of luggage.stands()) {
    // The first bays are taken first, so the carts still in are the last ones.
    const out = stand.bays.length - luggage.freeAt(stand);
    for (let each = Math.max(0, out); each < stand.bays.length; each++) {
      const bay = stand.bays[each]!;
      field.put(bay.x, bay.y, bay.z, Math.cos(bay.heading), Math.sin(bay.heading));
    }
  }
}

const luggageFields = (luggage: Luggage | null): readonly PutField[] =>
  luggage
    ? [
        ...luggage.suitcases,
        ...luggage.backpacks,
        ...[luggage.cart, luggage.emptyCart].filter((field) => field !== null),
      ]
    : [];

interface Tools {
  readonly fields: { readonly [model in ToolModel]?: PutField };
  readonly toolOf: (person: number, walking: boolean) => Tool | null;
}

// Room for everybody in each: nobody holds two of one model, and a staff crowd is small.
function buildTools(
  models: ToolModels | undefined,
  capacity: number,
  lightVolume: BakedLightVolume | null,
): Tools | null {
  if (!models) return null;
  const fields: { [model in ToolModel]?: PutField } = {};
  for (const [name, model] of Object.entries(models.models) as [ToolModel, ModelGeometry][]) {
    fields[name] = buildPutField({ name: model.id, model, capacity, lightVolume });
  }
  return { fields, toolOf: models.toolOf };
}

const toolFields = (tools: Tools | null): readonly PutField[] =>
  tools ? Object.values(tools.fields).filter((field) => field !== undefined) : [];

interface Pushes {
  readonly fields: readonly PutField[];
  readonly of: (person: number) => number;
  readonly parked: () => readonly ParkedPush[];
}

// Room for everybody in each: somebody either pushes theirs or has left it parked, never both.
function buildPushes(
  models: PushedModels | undefined,
  capacity: number,
  lightVolume: BakedLightVolume | null,
): Pushes | null {
  if (!models || models.models.length === 0) return null;
  return {
    fields: models.models.map((model) =>
      buildPutField({ name: model.id, model, capacity, lightVolume }),
    ),
    of: models.of,
    parked: models.parked ?? (() => []),
  };
}

function putParkedPushes(pushes: Pushes | null): void {
  if (!pushes) return;
  for (const each of pushes.parked()) {
    const field = pushes.fields[each.model];
    if (!field) continue;
    const cos = Math.cos(each.heading);
    const sin = Math.sin(each.heading);
    pushedAt(each, cos, sin, parkedAt);
    field.put(parkedAt.x, parkedAt.y, parkedAt.z, cos, sin);
  }
}

interface PersonMesh {
  readonly mesh: InstancedMesh;
  readonly geometry: BufferGeometry;
  readonly people: Int32Array;
  readonly triangles: number;
  readonly height: number;
  readonly pose: InstancedBufferAttribute;
  readonly gaze: InstancedBufferAttribute;
  // Whether the last upload held any gaze, so a crowd that looks at nothing uploads none.
  gazed: boolean;
}

function buildPersonMesh(
  model: ModelGeometry,
  material: MeshStandardNodeMaterial,
  crowd: Crowd,
  variant: number,
): PersonMesh | null {
  const people: number[] = [];
  // Capacity, not count: the mesh is sized once, for every body the crowd will ever hold.
  for (let i = 0; i < crowd.capacity; i++) if (crowd.variant[i] === variant) people.push(i);
  if (people.length === 0) return null;

  const geometry = figureGeometry(model, people.length);
  const mesh = new InstancedMesh(geometry, material, people.length);
  mesh.name = `crowd-${model.id}`;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  // Every instance moves every frame, so culling would need a per-frame bounding sphere recompute.
  mesh.frustumCulled = false;

  const matrices = mesh.instanceMatrix.array;
  for (let slot = 0; slot < people.length; slot++) {
    // The buffer is zero-filled, so the constant entries are written once and a frame writes seven numbers per person.
    matrices[slot * 16 + 5] = 1;
    matrices[slot * 16 + 15] = 1;
  }
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  return {
    mesh,
    geometry,
    people: Int32Array.from(people),
    triangles: (geometry.getIndex()?.count ?? 0) / 3,
    height: box.max.y - box.min.y,
    pose: geometry.getAttribute('pose') as InstancedBufferAttribute,
    gaze: geometry.getAttribute('gaze') as InstancedBufferAttribute,
    gazed: false,
  };
}

const tooSmall = (
  view: DetailView | null,
  x: number,
  y: number,
  z: number,
  height: number,
): boolean => {
  if (!view) return false;
  const dx = x - view.x;
  const dy = y + height / 2 - view.y;
  const dz = z - view.z;
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  return !standsOut(pixelsPerVoxel(view.lens, distance), height);
};

// continue, not break, for whoever is not drawn: slot 7 being empty says nothing about slot 8.
const isDrawn = (
  crowd: Crowd,
  drawnAs: DrawnAs | null,
  person: number,
  hidden: number | null,
): boolean =>
  person !== hidden && crowd.offPlot[person] !== 1 && drawnAs?.shown[person] !== SHOWN.hidden;

const placedIn = (drawnAs: DrawnAs | null, person: number): DrawnAs | null =>
  drawnAs?.shown[person] === SHOWN.placed ? drawnAs : null;

const restingOf = (crowd: Crowd, placed: DrawnAs | null, person: number): number =>
  placed ? placed.pose[person]! : restingOn(crowd, person);

// Sat in the chair wherever they are drawn: the hips stay where a sitting pose put them, and go a
// seat's height above wherever anything else stood them. Answers the height the figure is drawn at.
function seatInChair(
  chairs: ChairField | null,
  at: { readonly x: number; readonly y: number; readonly z: number },
  resting: number,
  yaw: { readonly cos: number; readonly sin: number },
): number {
  const hip = resting === RESTING.sitting ? at.y : at.y + CHAIR_SEAT_VOXELS;
  chairs?.put(at.x, hip - CHAIR_SEAT_VOXELS, at.z, yaw.cos, yaw.sin);
  return hip;
}

// A wheelchair user rolling along rides, so their hands stay on the wheels rather than sipping.
function drawnPose(resting: number, seated: boolean): number {
  if (!seated) return resting;
  return resting === RESTING.none ? DRAWN_POSE.ride : RESTING.sitting;
}

// Radians a real second, not the crowd's: at rush speed the crowd's clock would snap them round.
// A quarter turn to the party takes ~1.5 s; back to the place, on walking off or cheering, a
// quarter of a second, or they would set off sideways.
const MINGLE_TURN_RATE = 1;
const MINGLE_RELEASE_RATE = 6;
// Faster than to the party: a burst overhead is a reason to look round, a friend is not.
const REACT_TURN_RATE = 3;
const GAZE_RATE = 2.5;

const CHEERS = { none: 0, cheer: 1, clap: 2 } as const;

interface Talk {
  count: number;
  readonly grid: TalkGrid;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly heading: Float32Array;
  readonly sitting: Uint8Array;
  readonly code: Uint8Array;
  readonly side: Uint8Array;
  readonly waiting: Uint8Array;
  readonly party: Int32Array;
  readonly turn: Float32Array;
  readonly talks: Uint8Array;
  // Eased towards `turn` frame by frame, and what the figure is drawn turned by.
  readonly turned: Float32Array;
  readonly posture: Uint8Array;
  // 1 while a spectacle holds the turn, which then wins over the party's.
  readonly reacts: Uint8Array;
  readonly cheers: Uint8Array;
  readonly yaw: Float32Array;
  readonly pitch: Float32Array;
  // Eased towards yaw and pitch, and what the head is drawn turned and tipped by.
  readonly gazeYaw: Float32Array;
  readonly gazePitch: Float32Array;
}

const talkFor = (capacity: number): Talk => ({
  count: 0,
  grid: talkGridFor(capacity),
  x: new Float32Array(capacity),
  y: new Float32Array(capacity),
  z: new Float32Array(capacity),
  heading: new Float32Array(capacity),
  sitting: new Uint8Array(capacity),
  code: new Uint8Array(capacity).fill(NOT_DRAWN),
  side: new Uint8Array(capacity),
  waiting: new Uint8Array(capacity),
  party: new Int32Array(capacity),
  turn: new Float32Array(capacity),
  talks: new Uint8Array(capacity),
  turned: new Float32Array(capacity),
  posture: new Uint8Array(capacity),
  reacts: new Uint8Array(capacity),
  cheers: new Uint8Array(capacity),
  yaw: new Float32Array(capacity),
  pitch: new Float32Array(capacity),
  gazeYaw: new Float32Array(capacity),
  gazePitch: new Float32Array(capacity),
});

// Placed by the cast, so never in a queue's lane; a show's audience cheers rather than stands.
// The cast's pose, not the drawn one: a wheelchair user stood about is drawn sitting, and turns
// their chair to the party.
const partyOf = (drawnAs: DrawnAs | null, person: number, resting: number): number =>
  drawnAs?.shown[person] === SHOWN.placed &&
  drawnAs.mingles[person] === 1 &&
  resting === RESTING.standing
    ? drawnAs.party[person]! + 1
    : 0;

function easeMinglers(talk: Talk, seconds: number, clock: number): void {
  for (let person = 0; person < talk.count; person++) {
    const party = talk.party[person]!;
    const reacts = talk.reacts[person] === 1;
    const faces = reacts || (party > 0 && facesParty(clock, party));
    const target = faces ? talk.turn[person]! : 0;
    const rate = reacts ? REACT_TURN_RATE : party > 0 ? MINGLE_TURN_RATE : MINGLE_RELEASE_RATE;
    talk.turned[person] = easeTurn(talk.turned[person]!, target, seconds * rate);
    talk.gazeYaw[person] = easeTurn(talk.gazeYaw[person]!, talk.yaw[person]!, seconds * GAZE_RATE);
    talk.gazePitch[person] = easeTurn(
      talk.gazePitch[person]!,
      talk.pitch[person]!,
      seconds * GAZE_RATE,
    );
  }
}

// A wheelchair rolling along, a slide or a boat moves on regardless: a walker's head turn only.
function postureOf(pose: number): Posture {
  if (pose === RESTING.none || pose === DRAWN_POSE.ride) return POSTURE.walking;
  if (pose === RESTING.standing) return POSTURE.standing;
  if (pose === RESTING.sitting || pose === DRAWN_POSE.sitFlat) return POSTURE.seated;
  return pose === RESTING.lying ? POSTURE.lying : POSTURE.none;
}

interface Watching {
  readonly spectacles: Spectacles | null;
  readonly joinsIn: boolean;
}

// Written into, so a frame allocates nothing.
const felt = { strength: 0 };
const reaction = reactionFor();
const onlooker = { x: 0, y: 0, z: 0, heading: 0, posture: POSTURE.none as Posture };

function cheersOf(watching: Watching): number {
  if (!watching.joinsIn) return CHEERS.none;
  if (reaction.clap) return CHEERS.clap;
  return reaction.cheer ? CHEERS.cheer : CHEERS.none;
}

function react(talk: Talk, person: number, watching: Watching): void {
  const spectacles = watching.spectacles!;
  const index = strongestSpectacle(spectacles, talk.x[person]!, talk.z[person]!, felt);
  if (index < 0) return;
  onlooker.x = talk.x[person]!;
  onlooker.y = talk.y[person]!;
  onlooker.z = talk.z[person]!;
  onlooker.heading = talk.heading[person]!;
  onlooker.posture = talk.posture[person] as Posture;
  if (!reactionOf(spectacles.items[index]!, felt.strength, person, onlooker, reaction)) return;
  talk.yaw[person] = reaction.yaw;
  talk.pitch[person] = reaction.pitch;
  const turns = onlooker.posture === POSTURE.standing || onlooker.posture === POSTURE.seated;
  if (!turns) return;
  talk.reacts[person] = 1;
  talk.turn[person] = reaction.turn;
  talk.talks[person] = 0;
  talk.cheers[person] = cheersOf(watching);
}

// After mingling, so a reaction overrides the turn to the party for as long as it lasts.
function reactAll(talk: Talk, watching: Watching): void {
  const watched = (watching.spectacles?.count ?? 0) > 0;
  for (let person = 0; person < talk.count; person++) {
    talk.reacts[person] = 0;
    talk.cheers[person] = CHEERS.none;
    talk.yaw[person] = 0;
    talk.pitch[person] = 0;
    if (watched && talk.posture[person] !== POSTURE.none) react(talk, person, watching);
  }
}

interface Moment {
  // Real seconds this frame, 0 while paused, and where the crowd's clock stands.
  readonly seconds: number;
  readonly clock: number;
  readonly watching: Watching;
}

// Over everybody drawn, the hidden first-person body too: the people beside it still turn to it.
function findTalkers(talk: Talk, crowd: Crowd, drawnAs: DrawnAs | null, moment: Moment): void {
  for (let person = 0; person < crowd.count; person++) {
    talk.sitting[person] = 0;
    talk.party[person] = 0;
    talk.waiting[person] = 0;
    talk.posture[person] = POSTURE.none;
    talk.code[person] = NOT_DRAWN;
    if (!isDrawn(crowd, drawnAs, person, null)) continue;
    const placed = placedIn(drawnAs, person);
    const from = placed ?? crowd;
    const resting = restingOf(crowd, placed, person);
    const pose = drawnPose(resting, drawnAs?.chair[person] === 1);
    talk.x[person] = from.x[person]!;
    talk.y[person] = from.y[person]!;
    talk.z[person] = from.z[person]!;
    talk.heading[person] = from.heading[person]!;
    talk.sitting[person] = pose === RESTING.sitting ? 1 : 0;
    talk.party[person] = partyOf(drawnAs, person, resting);
    talk.waiting[person] = drawnAs?.lastWaiting[person] ?? 0;
    // Floored: a placed pose may carry poseWith's progress.
    talk.code[person] = Math.floor(pose);
    talk.posture[person] = postureOf(talk.code[person]!);
  }
  talk.count = crowd.count;
  talkSides(talk, talk.grid, talk.side);
  mingleTurns(talk, talk.grid, talk);
  reactAll(talk, moment.watching);
  easeMinglers(talk, moment.seconds, moment.clock);
}

// Sitting and standing have no progress of their own, so it carries which way to talk, and
// standing whether they have time to kill: in line, or stood about with nobody of their party
// near. With the party, they are turned to them: a sitter in a wheelchair talks ahead.
function packedPose(drawn: number, talk: Talk, person: number): number {
  const talks = talk.talks[person] === 1;
  // Watching, a sitter talks ahead so no glance round pulls the head away, and nobody fidgets.
  const reacts = talk.reacts[person] === 1;
  if (drawn === RESTING.sitting) {
    return poseWith(drawn, (talks || reacts ? TALK.ahead : talk.side[person]!) / 4);
  }
  return drawn === RESTING.standing ? standingPose(talk, person) : drawn;
}

function standingPose(talk: Talk, person: number): number {
  const cheers = talk.cheers[person]!;
  if (cheers !== CHEERS.none) return cheers === CHEERS.clap ? DRAWN_POSE.clap : DRAWN_POSE.cheer;
  if (talk.reacts[person] === 1) return RESTING.standing;
  if (talk.talks[person] === 1) return poseWith(RESTING.standing, STANDING.talking / 4);
  const idle = talk.waiting[person] === 1 || talk.party[person]! > 0;
  return idle ? poseWith(RESTING.standing, STANDING.idle / 4) : RESTING.standing;
}

// True if the person's head is turned or tipped at all.
function writeGaze(
  gaze: InstancedBufferAttribute['array'],
  slot: number,
  talk: Talk,
  person: number,
): boolean {
  const yaw = talk.gazeYaw[person]!;
  const pitch = talk.gazePitch[person]!;
  gaze[slot * GAZE_STRIDE + GAZE_YAW] = yaw;
  gaze[slot * GAZE_STRIDE + GAZE_PITCH] = pitch;
  return yaw !== 0 || pitch !== 0;
}

// Once more after the last gaze, to upload the zeros it eased back to.
function uploadGaze(part: PersonMesh, slots: number, gazing: boolean): void {
  if (gazing || part.gazed) {
    part.gaze.clearUpdateRanges();
    part.gaze.addUpdateRange(0, slots * GAZE_STRIDE);
    part.gaze.needsUpdate = true;
  }
  part.gazed = gazing;
}

interface Figure extends Point {
  height: number;
  cos: number;
  sin: number;
}

// Written into, so a frame allocates nothing.
const figure: Figure = { x: 0, y: 0, z: 0, height: 0, cos: 1, sin: 0 };
const canopy: Point = { x: 0, y: 0, z: 0 };
const gust: Gust = { roll: 0, pitch: 0 };
const gustMatrix = new Float32Array(9);

function putUmbrella(rain: Rain, person: number): boolean {
  const field = rain.umbrellas[umbrellaColourOf(person)];
  if (!field) return false;
  canopyAt(figure, figure.height, figure.cos, figure.sin, canopy);
  if (!rain.gusty) return field.put(canopy.x, canopy.y, canopy.z, figure.cos, figure.sin);
  gustTurn(figure.cos, figure.sin, gustOf(rain.clock, person, gust), gustMatrix);
  return field.putTurned(canopy.x, canopy.y, canopy.z, gustMatrix);
}

// Only the plain walk and plain standing: a cheer or a clap takes both hands. Stood without an
// umbrella, they stand as they would; there is no code for shielding still. A hand on a
// suitcase leaves only the other for the rain, which goes over the head.
function rainPose(
  rain: Rain | null,
  pose: number,
  person: number,
  chair: boolean,
  hauls: boolean,
): number {
  if (!rain) return pose;
  const standing = Math.floor(pose) === RESTING.standing;
  const wear = rainwearFor(person, pose, chair, hauls);
  if (wear === 'none') return pose;
  const sheltered = wear === 'umbrella' && putUmbrella(rain, person);
  if (standing) return sheltered ? poseWith(RESTING.standing, STANDING.umbrella / 4) : pose;
  return poseWith(RESTING.none, (sheltered ? WALK.umbrella : WALK.shielding) / 4);
}

function rainwearFor(person: number, pose: number, chair: boolean, hauls: boolean): Rainwear {
  const code = Math.floor(pose);
  const worn = rainwearOf(person, code !== RESTING.none && code !== RESTING.standing, chair);
  return hauls && worn === 'umbrella' ? 'shielding' : worn;
}

const bag: Placed = { x: 0, y: 0, z: 0, tilt: 0 };
const tipMatrix = new Float32Array(9);

// A hand on a suitcase or both on a cart: either way none is free for an umbrella.
function handsFull(luggage: Luggage | null, person: number, chair: boolean): boolean {
  if (!luggage || chair) return false;
  const carrying = luggage.carries(person);
  return carrying === 'cart' || (carrying === 'bags' && bagOf(person) === 'suitcase');
}

// Pushed in front on a walk, and stood there otherwise; over capacity, they carry their own.
function putCart(luggage: Luggage, pose: number, code: number): number | null {
  if (!luggage.cart) return null;
  const { cos, sin } = figure;
  pushedAt(figure, cos, sin, bag);
  if (!luggage.cart.put(bag.x, bag.y, bag.z, cos, sin)) return null;
  return code === RESTING.none ? DRAWN_POSE.push : pose;
}

// Pulled along on a walk, worn on the back while walking or standing, and otherwise set down
// beside them. Answers the pose, a walk turned into a haul for a suitcase.
function putBag(luggage: Luggage | null, pose: number, person: number, chair: boolean): number {
  const carrying = luggage && !chair ? luggage.carries(person) : null;
  if (!luggage || carrying === null) return pose;
  const code = Math.floor(pose);
  const pushed = carrying === 'cart' ? putCart(luggage, pose, code) : null;
  return pushed ?? putOwnBag(luggage, pose, code, person);
}

function putOwnBag(luggage: Luggage, pose: number, code: number, person: number): number {
  const kind = bagOf(person);
  const field = (kind === 'suitcase' ? luggage.suitcases : luggage.backpacks)[bagColourOf(person)];
  if (!field) return pose;
  const { cos, sin } = figure;
  if (kind === 'suitcase' && code === RESTING.none) {
    trailedAt(figure, figure.height, cos, sin, bag);
    tippedTurn(cos, sin, bag.tilt, tipMatrix);
    field.putTurned(bag.x, bag.y, bag.z, tipMatrix);
    return poseWith(DRAWN_POSE.haul, pose - code);
  }
  const worn = kind === 'backpack' && (code === RESTING.none || code === RESTING.standing);
  if (worn) wornAt(figure, figure.height, cos, sin, bag);
  else besideAt(figure, cos, sin, bag);
  field.put(bag.x, bag.y, bag.z, cos, sin);
  return pose;
}

const held: Held = { x: 0, y: 0, z: 0, tilt: 0 };

function putHeld(field: PutField): void {
  if (held.tilt === 0) {
    field.put(held.x, held.y, held.z, figure.cos, figure.sin);
    return;
  }
  tippedTurn(figure.cos, figure.sin, held.tilt, tipMatrix);
  field.putTurned(held.x, held.y, held.z, tipMatrix);
}

const pushing = (pushes: Pushes | null, person: number): boolean =>
  pushes !== null && pushes.of(person) >= 0;

// In front on a walk and stood there otherwise, as a luggage cart is. Null for somebody pushing
// nothing, or when the field is full, and they are drawn as if they were not.
function putPushed(
  pushes: Pushes | null,
  pose: number,
  person: number,
  chair: boolean,
): number | null {
  const model = pushes && !chair ? pushes.of(person) : -1;
  const field = model >= 0 ? pushes?.fields[model] : undefined;
  if (!field) return null;
  const { cos, sin } = figure;
  pushedAt(figure, cos, sin, bag);
  if (!field.put(bag.x, bag.y, bag.z, cos, sin)) return null;
  const code = Math.floor(pose);
  return code === RESTING.none ? poseWith(DRAWN_POSE.push, pose - code) : pose;
}

// After the bags, which staff never carry. Answers the pose, a walk turned into a carry.
function putTool(tools: Tools | null, pose: number, person: number): number {
  const tool = tools?.toolOf(person, Math.floor(pose) === RESTING.none) ?? null;
  if (!tools || tool === null) return pose;
  const drawn = heldPose(tool, pose);
  const model = toolAt(tool, figure, figure.cos, figure.sin, drawn, held);
  const field = model ? tools.fields[model] : undefined;
  if (field) putHeld(field);
  if (tool === 'hammer' && tools.fields.toolbox) {
    toolboxBeside(figure, figure.cos, figure.sin, held);
    putHeld(tools.fields.toolbox);
  }
  return drawn;
}

// The umbrella, then the bags, then what is pushed or else held. Answers the pose drawn.
function putCarried(carried: Carried, plain: number, person: number, seated: boolean): number {
  const hauls = handsFull(carried.luggage, person, seated) || pushing(carried.pushes, person);
  const wet = rainPose(carried.rain, plain, person, seated, hauls);
  const bagged = putBag(carried.luggage, wet, person, seated);
  const pushed = putPushed(carried.pushes, bagged, person, seated);
  return pushed ?? putTool(carried.tools, bagged, person);
}

// What a frame draws besides the people, each null when it draws nothing.
interface Carried {
  readonly chairs: ChairField | null;
  readonly rain: Rain | null;
  readonly luggage: Luggage | null;
  readonly tools: Tools | null;
  readonly pushes: Pushes | null;
}

// Column-major, and the figure faces +z, so the yaw matches crowd.ts's atan2(dx, dz).
function writeInstances(
  part: PersonMesh,
  crowd: Crowd,
  view: DetailView | null,
  drawnAs: DrawnAs | null,
  carried: Carried,
  hidden: number | null,
  talk: Talk,
): number {
  const matrices = part.mesh.instanceMatrix.array;
  const pose = part.pose.array;
  const gaze = part.gaze.array;
  let gazing = false;
  let slot = 0;
  for (let index = 0; index < part.people.length; index++) {
    const person = part.people[index]!;
    if (person >= crowd.count) break;
    if (!isDrawn(crowd, drawnAs, person, hidden)) continue;
    const placed = placedIn(drawnAs, person);
    const from = placed ?? crowd;
    const x = from.x[person]!;
    const y = from.y[person]!;
    const z = from.z[person]!;
    if (tooSmall(view, x, y, z, part.height)) continue;
    const heading = from.heading[person]! + talk.turned[person]!;
    const yawCos = Math.cos(heading);
    const yawSin = Math.sin(heading);
    const resting = restingOf(crowd, placed, person);
    const seated = drawnAs?.chair[person] === 1;
    figure.x = x;
    figure.y = y;
    figure.z = z;
    figure.height = part.height;
    figure.cos = yawCos;
    figure.sin = yawSin;
    if (seated) figure.y = seatInChair(carried.chairs, figure, resting, figure);
    standTurned(matrices as Float32Array, slot, figure, yawCos, yawSin);
    const packed = slot * POSE_STRIDE;
    pose[packed + POSE_SIN] = yawSin;
    pose[packed + POSE_COS] = yawCos;
    const plain = packedPose(drawnPose(resting, seated), talk, person);
    pose[packed + POSE_RESTING] = putCarried(carried, plain, person, seated);
    // The person's own, placed or not, so the walk cycle does not jump when they are let go.
    pose[packed + POSE_PHASE] = crowd.phase[person]!;
    gazing = writeGaze(gaze, slot, talk, person) || gazing;
    slot++;
  }
  part.mesh.count = slot;
  // Cleared first: three copies these ranges into a big mesh's own buffer without clearing them.
  part.mesh.instanceMatrix.clearUpdateRanges();
  part.mesh.instanceMatrix.addUpdateRange(0, slot * 16);
  part.mesh.instanceMatrix.needsUpdate = true;
  part.pose.clearUpdateRanges();
  part.pose.addUpdateRange(0, slot * POSE_STRIDE);
  part.pose.needsUpdate = true;
  uploadGaze(part, slot, gazing);
  return slot;
}

export function buildCrowdField(options: CrowdFieldOptions): CrowdField {
  // Rebound by relocate, so closures must read this binding rather than hold a crowd of their own.
  let crowd = options.crowd;
  const { models } = options;
  let drawnAs = options.drawnAs ?? null;
  const group = new Group();
  group.name = 'crowd';

  const lightVolume = options.lightVolume ?? null;
  const walk = figureMaterial(lightVolume);
  const parts: PersonMesh[] = [];
  for (const [variant, model] of models.entries()) {
    const part = buildPersonMesh(model, walk.material, crowd, variant);
    if (!part) continue;
    parts.push(part);
    group.add(part.mesh);
  }

  const chairs = options.chair
    ? buildChairField({
        model: options.chair,
        capacity: chairsFor(crowd.capacity),
        lightVolume,
      })
    : null;
  if (chairs) group.add(chairs.group);
  const rain = buildRain(options.umbrellas ?? [], crowd.capacity, lightVolume);
  for (const field of rain.umbrellas) group.add(field.group);
  const luggage = buildLuggage(options.luggage, crowd.capacity, lightVolume);
  const bags = luggageFields(luggage);
  for (const field of bags) group.add(field.group);
  const tools = buildTools(options.tools, crowd.capacity, lightVolume);
  const kit = toolFields(tools);
  for (const field of kit) group.add(field.group);
  const pushes = buildPushes(options.pushes, crowd.capacity, lightVolume);
  const pushed = pushes?.fields ?? [];
  for (const field of pushed) group.add(field.group);
  // Filled every frame, rain or shine; the umbrellas until a dry frame has emptied them.
  const always: readonly ChairField[] = [...(chairs ? [chairs] : []), ...bags, ...kit, ...pushed];
  const withUmbrellas: readonly ChairField[] = [...always, ...rain.umbrellas];
  const putFields = withUmbrellas;
  const dry: Carried = { chairs, rain: null, luggage, tools, pushes };
  const wet: Carried = { chairs, rain, luggage, tools, pushes };

  const triangles = parts.reduce((total, part) => total + part.triangles * part.people.length, 0);
  let clock = 0;
  let view: DetailView | null = null;
  let drawnCount = 0;
  let hidden: number | null = null;
  let talk = talkFor(crowd.capacity);
  let watching: Watching = { spectacles: null, joinsIn: options.joinsIn ?? true };
  // Spectacles are filled in place, so whatever is watched may have changed: kept stale while
  // anything is, and written once more when nothing is, to let the cheering stop.
  const watchesAny = (): boolean => (watching.spectacles?.count ?? 0) > 0;
  let stale = true;
  const writeAll = (seconds = 0): void => {
    stale = watchesAny();
    drawnCount = 0;
    if (talk.side.length < crowd.capacity) talk = talkFor(crowd.capacity);
    findTalkers(talk, crowd, drawnAs, { seconds, clock, watching });
    const wears = rain.on && rain.umbrellas.length > 0;
    const filled = wears || rain.wet ? withUmbrellas : always;
    rain.clock = clock;
    for (const field of filled) field.begin();
    const carried = wears ? wet : dry;
    for (const part of parts) {
      drawnCount += writeInstances(part, crowd, view, drawnAs, carried, hidden, talk);
    }
    putParked(luggage);
    putParkedPushes(pushes);
    for (const field of filled) field.end();
    rain.wet = wears;
  };
  writeAll();

  return {
    group,
    get crowd() {
      return crowd;
    },
    get count() {
      return crowd.count;
    },
    get drawnCount() {
      return drawnCount;
    },
    get drawn(): DrawnPeople {
      return talk;
    },
    setView(next) {
      if (!sameView(view, next)) stale = true;
      view = next;
    },
    touch() {
      stale = true;
    },
    drawAs(next) {
      drawnAs = next;
      writeAll();
    },
    hide(person) {
      if (person === hidden) return;
      hidden = person;
      writeAll();
    },
    // Empty meshes are skipped by the renderer, so the HUD must not count them either.
    get drawCalls() {
      return putFields.reduce(
        (total, field) => total + field.drawCalls,
        drawnCount === 0 ? 0 : parts.length,
      );
    },
    get triangleCount() {
      return putFields.reduce(
        (total, field) => total + field.triangleCount,
        drawnCount === 0 ? 0 : triangles,
      );
    },
    advance(dt, scale) {
      // Clamped so a backgrounded tab neither teleports the crowd nor spins its legs; legs swing at the same
      // scale or a hurrying guest would glide on a stroll's stride.
      const step = Math.min(Math.max(dt, 0), MAX_STEP) * scale;
      // `> 0` so a NaN from either factor is refused along with a paused frame.
      if (step > 0) {
        stepCrowd(crowd, step);
        clock += step;
        walk.setClock(clock);
        stale = true;
      }
      if (stale || watchesAny()) writeAll(step > 0 ? step / scale : 0);
    },
    watch(spectacles) {
      if (spectacles === watching.spectacles) return;
      watching = { ...watching, spectacles };
      stale = true;
    },
    relocate(network, holds) {
      crowd = reseatCrowd(crowd, network, holds);
      // Now rather than next frame, so nobody is drawn where the old graph had them.
      writeAll();
    },
    adopt(next) {
      crowd = next;
      writeAll();
    },
    rain(on, gusty = false) {
      if (on !== rain.on || gusty !== rain.gusty) stale = true;
      rain.on = on;
      rain.gusty = gusty;
    },
    dispose() {
      for (const part of parts) {
        part.mesh.dispose();
        // This field's own clone; the model geometry belongs to the meshed catalogue and outlives every resort.
        part.geometry.dispose();
      }
      chairs?.dispose();
      for (const field of rain.umbrellas) field.dispose();
      for (const field of bags) field.dispose();
      for (const field of kit) field.dispose();
      for (const field of pushed) field.dispose();
      group.clear();
      walk.material.dispose();
    },
  };
}
