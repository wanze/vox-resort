// Per-vertex and per-instance data are packed into one vec4 attribute each: WebGPU
// allows eight vertex buffers, and past 1024 instances Three.js moves the instance
// matrix into one of its own. crowdField.test.ts counts them.

import {
  BufferAttribute,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  type BufferGeometry,
  type MeshStandardNodeMaterial,
} from 'three/webgpu';
import { attribute, cos, hash, PI, positionLocal, sin, smoothstep, uniform, vec3 } from 'three/tsl';
import {
  ADULT_VOXELS,
  CHEST_HALF_WIDTH,
  handHeight,
  hipHeight,
  shoulderHeight,
} from '../../../../voxel-gen/people/figure.ts';
import { TALK } from '../../crowd/domain/conversation';
import { RESTING } from '../../crowd/domain/crowd';
import { sealFigure } from '../domain/figureLimbs';
import {
  BINOCULARS_ARM,
  BROOM_ARM,
  BROOM_SWING,
  CARRY_SHOULDER_ARM,
  DRAWN_POSE,
  PUSH_ARM,
  REACH_HOP_VOXELS,
  STANDING,
  STRIKE_REACH,
  SUITCASE_ARM,
  UMBRELLA_ARM,
  WALK,
} from '../domain/poses';
import type { BakedLightVolume } from '../../lighting/adapters/bakedLightVolume';
import { litMaterial } from './instancedWorld';
import type { ModelGeometry } from './voxelMeshBuilder';

// One cadence for everyone: per person would need another instanced buffer, and nobody sees it.
const CADENCE = 5.3;

const SWING_VOXELS = 1.2;

const BOB_VOXELS = 0.12;

// Sine and cosine of a thigh swung forward off a seat, chosen so the leg keeps its length.
const SIT_RISE = 0.5;
const SIT_REACH = 0.9;

// Forward onto the lap: hanging straight, a hand below the hip would sink into the seat.
const SIT_ARMS = 1;

// In the crowd's clock, which runs about 11x real time at normal speed: a slot of ~5.6 real
// seconds holds a sip by chance, at a random moment, so a guest sips every ~20 s on average.
const SIP_SLOT = 60;
const SIP_CHANCE = 0.25;
const SIP_SHARE = 0.25;
// Spreads the phase over enough integers that no two guests roll the same slots.
const SIP_SEEDS = 10_000;
// On top of SIT_ARMS, brings a 3-voxel arm's hand level with the mouth.
const SIP_LIFT = 1.1;

// Radians both arms are held up to a shaker at the shoulders, and pumped either way about that.
const SHAKE_ARM = 0.55 * Math.PI;
const SHAKE_PUMP = 0.12 * Math.PI;

// A slot that holds no sip holds a gesture by this chance, for a sitter with somebody to talk to.
const GESTURE_CHANCE = 0.5;
// The other hand, up to the chest and wagged a little about there.
const GESTURE_LIFT = 0.6;
const WAG = 0.25;
const WAG_RATE = 1.5;
// Stood with their party, a slot holds a gesture by this chance; standing never sips.
const STANDING_GESTURE_CHANCE = 0.35;
// From hanging, not from the lap: the same height at the chest as a sitter's gesture.
const STANDING_GESTURE_LIFT = SIT_ARMS + GESTURE_LIFT;

// With time to kill, in line or alone, a slot of ~19 real seconds holds by chance a look at the
// phone, a look round or shifting foot to foot, over a share of it; the rest holds nothing.
const FIDGET_SLOT = 200;
const FIDGET_SHARE = 0.6;
// Of the share, for the phone arm to come up and go down again.
const FIDGET_EASE = 0.1;
const FIDGET_PHONE_SHARE = 0.35;
const FIDGET_LOOK_SHARE = 0.3;
const FIDGET_SHIFT_SHARE = 0.2;
// Off the sip's and the lounge's seeds, so fidgets follow neither.
const FIDGET_SEED = 2_000_003;
// From hanging: the hand comes up in front of the chest, where a phone is read.
const FIDGET_PHONE_LIFT = 1.3;
// Radians the head turns each way looking round, short of HEAD_TURN: a glance, not a stare.
const FIDGET_LOOK_TURN = 0.7;
// Voxels of sideways lean per voxel of height, so the feet stay put and the head sways most;
// and how many times weight goes from one foot to the other and back over the share.
const FIDGET_LEAN = 0.03;
const FIDGET_SHIFTS = 2;
// Sat with nobody to talk to, a slot holds a look round by this chance; the hands are for sipping.
const SEATED_GLANCE_SHARE = 0.3;

// Spells of ~8 real seconds looking at the neighbour, then ~8 looking ahead, eased between.
const LOOK_RATE = 0.037;
const LOOK_EASE = 0.3;
// Spreads the look away from the walk phase, so looking and sipping do not keep step.
const LOOK_SPREAD = 3;
// Short of a right angle: a voxel head turned fully sideways reads as a head seen from behind.
const HEAD_TURN = 0.9;

// Spells of ~28 real seconds on a lounger or towel, each read, on the phone, face down or
// dozing by chance; the arms ease up and down over the first and last of a spell.
const LOUNGE_SLOT = 300;
const LOUNGE_EASE = 0.06;
const READ_SHARE = 0.3;
const PHONE_SHARE = 0.25;
const PRONE_SHARE = 0.2;
// Off the sip's seeds, so a guest's spells do not follow their sips.
const LOUNGE_SEED = 1_000_003;
// Lying on the back the figure's forward is the sky: a book held over the face, a phone in one hand.
const READ_ARMS = 2;
const PHONE_ARMS = 2.2;
// Face down, arms stretched past the head along the mattress.
const PRONE_ARMS = 0.9 * Math.PI;

// Head vertices carry their x as weight, never 0 as the head is two half-voxels across;
// anything under this is the chest's top, which meets the head at the shoulder.
const HEAD_WEIGHT = 0.25;

// Half a leg's depth: the backs of legs held out flat rest on the ground, not in it.
const FLAT_LEG_HALF = 0.5;

// Between a leg's half depth and the chest's: at the hip only the chest's vertices lie past it.
const PAST_LEG = 0.75;

// Zero would bury the back in the mattress: a voxel at y fills [y, y+1].
const LIE_CLEAR = 1;

// The same for a child: only the legs are shorter.
const SHOULDER_ABOVE_HIP = shoulderHeight(ADULT_VOXELS) - hipHeight(ADULT_VOXELS);

// Radians of arm swing either way; the hand travels about as far as the foot does.
const ARM_SWING = 0.5;

const JOG_CADENCE = 8.5;

const KICK = 11;
const KICK_VOXELS = 0.35;

const STROKE = 3.2;

// The CPU puts a swimmer on the water surface; this leaves a quarter voxel of back above it.
const SWIM_DEPTH = 0.75;

const FLOAT_RATE = 1.7;
const FLOAT_VOXELS = 0.1;

// Held a little forward, hands on the water, and sculled either way about that.
const WADE_REACH = 0.5;
const SCULL = 0.35;
const SCULL_RATE = 2.2;

const HOP_RATE = 7;
const HOP_VOXELS = 1.5;
const HOP_ARMS = 2.6;

// Kept short of a right angle: the legs bend by shearing, which would turn them inside out.
const TUCK = 0.9;

const CHEER_RATE = 6;
const CHEER_SWAY = 0.35;
const CHEER_BOUNCE_VOXELS = 0.25;

// One arm up and forward, holding the stick towards a camera in front.
const SELFIE_REACH = 2.4;

// Both arms forward, a little above level: a phone held out at eye height, as the arm has no elbow.
const PHOTO_ARMS = 0.55 * Math.PI;

// Both arms a little short of level, and the hands swung in to meet before the chest, twice a cycle.
const CLAP_REACH = 0.45 * Math.PI;
const CLAP_RATE = 5;
// Voxels across per voxel down the arm, so the hands travel the chest's half width to meet.
const CLAP_IN = CHEST_HALF_WIDTH / (shoulderHeight(ADULT_VOXELS) - handHeight(ADULT_VOXELS));

// Caught in the rain without an umbrella: the far arm up over the brow and drawn in towards the
// head as a clap draws it, and the body leant into the rain from the feet, as a fidget leans.
const SHIELD_ARM = 0.85 * Math.PI;
const SHIELD_IN = CLAP_IN;
const HUNCH = 0.08;

// Goodbye: the far arm nearly straight up, the hand swung across and back as a clap draws it in.
const WAVE_ARM = 0.9 * Math.PI;
const WAVE_RATE = 7;
const WAVE_IN = 0.35;

// Bowed over a dog from the hip, legs straight: the shader has no knee, and legs swung back read
// as sitting. The near arm turns back by the bow to hang, then on to reach low in front, stroking.
const PET_BOW = 0.6;
const PET_ARM = PET_BOW + 0.5;
const PET_STROKE = 0.15;
const PET_STROKE_RATE = 1.2;

// Past any leg's taper, so the shader tells an arm from a leg by the weight alone: the hands
// hang below the hip.
export const ARM_WEIGHT = 2;

// Every vertex in `order`, so an added one repeats its template's colour and the rest.
function grown(from: BufferGeometry['attributes'][string], order: readonly number[]): Float32Array {
  const size = from.itemSize;
  const values = new Float32Array(order.length * size);
  for (const [at, vertex] of order.entries()) {
    for (let item = 0; item < size; item++)
      values[at * size + item] = from.getComponent(vertex, item);
  }
  return values;
}

// Per triangle, as the mesher gives every quad its own vertices: the chest's top shares the
// shoulder line with the head's sides but none of their vertices.
function headVertices(geometry: BufferGeometry, shoulder: number): Uint8Array {
  const positions = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const head = new Uint8Array(positions.count);
  if (!index) return head;
  for (let first = 0; first + 2 < index.count; first += 3) {
    const corners = [index.getX(first), index.getX(first + 1), index.getX(first + 2)];
    const y = corners.reduce((sum, vertex) => sum + positions.getY(vertex), 0) / 3;
    if (y > shoulder) for (const vertex of corners) head[vertex] = 1;
  }
  return head;
}

function sealed(geometry: BufferGeometry, hip: number, height: number): Uint8Array {
  const positions = geometry.getAttribute('position');
  const index = geometry.getIndex();
  if (!index) return new Uint8Array(positions.count);
  const seams = sealFigure(
    { positions: positions.array, indices: index.array },
    {
      hip,
      shoulder: shoulderHeight(height),
      hand: handHeight(height),
      chestHalfWidth: CHEST_HALF_WIDTH,
    },
  );
  const order = [
    ...Array.from({ length: positions.count }, (_, vertex) => vertex),
    ...seams.templates,
  ];
  const placed: Readonly<Record<string, Float32Array>> = {
    position: seams.positions,
    normal: seams.normals,
  };
  for (const [name, from] of Object.entries(geometry.attributes)) {
    const values = grown(from, order);
    if (name in placed) values.set(placed[name]!, positions.count * 3);
    geometry.setAttribute(name, new BufferAttribute(values, from.itemSize));
  }
  geometry.setIndex(new BufferAttribute(seams.indices, 1));
  return seams.onArm;
}

// Cloned: the catalogue geometry outlives every resort, and a rebuilt field
// would translate it twice.
export function figureGeometry(model: ModelGeometry, capacity: number): BufferGeometry {
  if (!model.lit) throw new Error(`Nothing was meshed for the person model "${model.id}"`);
  const geometry = model.lit.clone();
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const height = box.max.y - box.min.y;
  geometry.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);

  const hip = hipHeight(height);
  const onArm = sealed(geometry, hip, height);
  const onHead = headVertices(geometry, shoulderHeight(height));
  const positions = geometry.getAttribute('position');
  const figure = new Float32Array(positions.count * 4);
  for (let vertex = 0; vertex < positions.count; vertex++) {
    const y = positions.getY(vertex);
    // An arm turns whole about the shoulder, so it carries only its side; the shader measures
    // it from the shoulder by the axis.
    const reach = onArm[vertex] ? ARM_WEIGHT : hip > 0 ? Math.max(0, (hip - y) / hip) : 0;
    // A limb swings against its twin on the other side, which after the centring is the sign of x.
    // The head turns about its middle, and past the instance matrix only this keeps its x.
    figure[vertex * 4] =
      onHead[vertex] && !onArm[vertex]
        ? positions.getX(vertex)
        : Math.sign(positions.getX(vertex)) * reach;
    // Baked per vertex: past the instance matrix the figure's own axes are gone, and a
    // per-model uniform cannot live on a material every model shares.
    figure[vertex * 4 + 1] = y - hip;
    figure[vertex * 4 + 2] = positions.getZ(vertex);
    figure[vertex * 4 + 3] = hip;
  }
  geometry.setAttribute('figure', new BufferAttribute(figure, 4));
  geometry.computeBoundingSphere();
  const pose = new InstancedBufferAttribute(new Float32Array(capacity * POSE_STRIDE), POSE_STRIDE);
  pose.setUsage(DynamicDrawUsage);
  geometry.setAttribute('pose', pose);
  const gaze = new InstancedBufferAttribute(new Float32Array(capacity * GAZE_STRIDE), GAZE_STRIDE);
  gaze.setUsage(DynamicDrawUsage);
  geometry.setAttribute('gaze', gaze);
  return geometry;
}

// (sin, cos) of the heading, the pose (a RESTING or DRAWN_POSE code, plus poseWith's progress),
// walk phase.
export const POSE_STRIDE = 4;
export const POSE_SIN = 0;
export const POSE_COS = 1;
export const POSE_RESTING = 2;
export const POSE_PHASE = 3;

// Its own attribute, as `pose` is full: the head's turn on top of the pose's, and its tilt up.
export const GAZE_STRIDE = 2;
export const GAZE_YAW = 0;
export const GAZE_PITCH = 1;

export interface FigureMaterial {
  readonly material: MeshStandardNodeMaterial;
  setClock(seconds: number): void;
}

// positionNode runs last and assigns rather than adds, so this builds on positionLocal
// (already instanced); the raw attribute would stand the whole crowd on the origin.
// The clock is our own uniform, not TSL time, so it is the field's clamped clock.
export function figureMaterial(volume: BakedLightVolume | null): FigureMaterial {
  const clock = uniform(0);
  const material = litMaterial(volume);
  const pose = attribute<'vec4'>('pose', 'vec4');
  const gaze = attribute<'vec2'>('gaze', 'vec2');
  const facing = pose.xy;
  const figure = attribute<'vec4'>('figure', 'vec4');
  const weight = figure.x;
  const axis = figure.y;
  const thick = figure.z;
  const hip = figure.w;

  // One weight per code, not a branch: a vertex shader pays for every pose either way.
  const code = pose.z.floor();
  const progress = pose.z.fract();
  const is = (k: number) => code.sub(k).abs().step(0.5).oneMinus();
  // A haul is a walk with the near arm on a suitcase, and takes the walk's quarters with it; a
  // push is a walk with both arms on a cart.
  const hauling = is(DRAWN_POSE.haul);
  const pushing = is(DRAWN_POSE.push);
  const shouldering = is(DRAWN_POSE.shoulder);
  const walking = is(RESTING.none).add(hauling).add(pushing).add(shouldering);
  const standing = is(RESTING.standing);
  const sitting = is(RESTING.sitting);
  const riding = is(DRAWN_POSE.ride);
  const seated = sitting.add(riding);
  const lying = is(RESTING.lying);
  const swimming = is(DRAWN_POSE.swim);
  const wading = is(DRAWN_POSE.wade);
  const hopping = is(DRAWN_POSE.hop);
  const cheering = is(DRAWN_POSE.cheer);
  const jogging = is(DRAWN_POSE.jog);
  const striking = is(DRAWN_POSE.strike);
  const reaching = is(DRAWN_POSE.reach);
  const selfie = is(DRAWN_POSE.selfie);
  const photographing = is(DRAWN_POSE.photo);
  const servedSip = is(DRAWN_POSE.sip);
  const sittingFlat = is(DRAWN_POSE.sitFlat).add(servedSip);
  const clapping = is(DRAWN_POSE.clap);
  const petting = is(DRAWN_POSE.pet);
  const waving = is(DRAWN_POSE.wave);
  const binoculars = is(DRAWN_POSE.binoculars);
  const sweeping = is(DRAWN_POSE.sweep);
  const shaking = is(DRAWN_POSE.shake);

  const phase = pose.w;
  const cycle = (rate: number) => clock.mul(rate).add(phase);
  const onArm = weight.abs().step((1 + ARM_WEIGHT) / 2);
  const offArm = onArm.oneMinus();
  const side = weight.sign().mul(onArm);
  // Only below the hip: above it the weight is the head's x.
  const legW = weight.mul(offArm).mul(axis.step(0).oneMinus());
  // How far below the hip, for bending a leg; a hand hangs below it too, but is not bent.
  const leg = axis.negate().max(0).mul(offArm);

  const sipClock = clock.div(SIP_SLOT).add(phase.div(2 * Math.PI));
  const sipSeed = sipClock.floor().add(phase.mul(SIP_SEEDS).floor()).mul(2);
  const sipping = hash(sipSeed).step(SIP_CHANCE).oneMinus();
  const sipStart = hash(sipSeed.add(1)).mul(1 - SIP_SHARE);
  const sipAt = sipClock.fract().sub(sipStart).div(SIP_SHARE).saturate();
  const sipBump = sin(sipAt.mul(PI));
  const sip = sitting.mul(sipping).mul(sipBump);

  const quarter = progress.mul(4).add(0.5).floor();
  const quarterIs = (k: number) => quarter.sub(k).abs().step(0.5).oneMinus();
  const talksTo = (k: number) => sitting.mul(quarterIs(k));
  const chatting = sitting.mul(quarter.step(0.5)).add(standing.mul(quarterIs(STANDING.talking)));
  const idle = standing.mul(quarterIs(STANDING.idle));
  const umbrella = walking
    .mul(quarterIs(WALK.umbrella))
    .add(standing.mul(quarterIs(STANDING.umbrella)));
  const shielding = walking.mul(quarterIs(WALK.shielding));
  const alone = sitting.mul(quarterIs(TALK.none));
  const sipRoll = hash(sipSeed);
  const gestureFrom = sitting.mul(SIP_CHANCE);
  const gestureTo = gestureFrom
    .add(sitting.mul(GESTURE_CHANCE))
    .add(standing.mul(STANDING_GESTURE_CHANCE));
  const gesturing = chatting.mul(sipRoll.step(gestureFrom)).mul(sipRoll.step(gestureTo).oneMinus());
  const gesture = gesturing.mul(sipBump);
  const look = smoothstep(
    -LOOK_EASE,
    LOOK_EASE,
    sin(clock.mul(LOOK_RATE).add(phase.mul(LOOK_SPREAD))),
  );

  const fidgetClock = clock.div(FIDGET_SLOT).add(phase.div(2 * Math.PI));
  const fidgetSeed = fidgetClock.floor().add(phase.mul(SIP_SEEDS).floor()).mul(2).add(FIDGET_SEED);
  const fidgetRoll = hash(fidgetSeed);
  const fidgetStart = hash(fidgetSeed.add(1)).mul(1 - FIDGET_SHARE);
  const fidgetAt = fidgetClock.fract().sub(fidgetStart).div(FIDGET_SHARE).saturate();
  const fidgetHold = smoothstep(0, FIDGET_EASE, fidgetAt).mul(
    smoothstep(0, FIDGET_EASE, fidgetAt.oneMinus()),
  );
  const fidget = (from: number, to: number) =>
    idle.mul(fidgetRoll.step(from)).mul(fidgetRoll.step(to).oneMinus());
  const LOOK_FROM = FIDGET_PHONE_SHARE;
  const SHIFT_FROM = LOOK_FROM + FIDGET_LOOK_SHARE;
  const onPhone = fidget(0, LOOK_FROM).mul(fidgetHold);
  const glance = alone.mul(fidgetRoll.step(SEATED_GLANCE_SHARE).oneMinus());
  const lookRound = fidget(LOOK_FROM, SHIFT_FROM)
    .add(glance)
    .mul(sin(fidgetAt.mul(2 * Math.PI)));
  const shift = fidget(SHIFT_FROM, SHIFT_FROM + FIDGET_SHIFT_SHARE).mul(
    sin(fidgetAt.mul(2 * Math.PI * FIDGET_SHIFTS)),
  );

  const headAngle = talksTo(TALK.plusX)
    .sub(talksTo(TALK.minusX))
    .mul(look)
    .mul(HEAD_TURN)
    .add(lookRound.mul(FIDGET_LOOK_TURN))
    .add(gaze.x);

  const loungeClock = clock.div(LOUNGE_SLOT).add(phase.div(2 * Math.PI));
  const loungeRoll = hash(
    loungeClock.floor().add(phase.mul(SIP_SEEDS).floor()).mul(2).add(LOUNGE_SEED),
  );
  const rolled = (from: number, to: number) =>
    lying.mul(loungeRoll.step(from)).mul(loungeRoll.step(to).oneMinus());
  const reading = rolled(0, READ_SHARE);
  const phoning = rolled(READ_SHARE, READ_SHARE + PHONE_SHARE);
  const prone = rolled(READ_SHARE + PHONE_SHARE, READ_SHARE + PHONE_SHARE + PRONE_SHARE);
  const supine = lying.sub(prone);
  const loungeAt = loungeClock.fract();
  const loungeEase = smoothstep(0, LOUNGE_EASE, loungeAt).mul(
    smoothstep(0, LOUNGE_EASE, loungeAt.oneMinus()),
  );

  const gait = walking.mul(sin(cycle(CADENCE))).add(jogging.mul(sin(cycle(JOG_CADENCE))));
  const hopLift = sin(cycle(HOP_RATE)).max(0);
  const kick = swimming.mul(sin(cycle(KICK))).mul(KICK_VOXELS);
  const legAlong = legW.mul(gait.mul(SWING_VOXELS).add(kick));
  const tuck = hopping.mul(hopLift).mul(TUCK);
  const tuckAlong = leg.mul(sin(tuck));
  const tuckUp = leg.mul(cos(tuck).oneMinus());

  // Half a stroke apart, and turned backwards: from overhead the pull runs under the body and
  // the recovery over the back.
  const crawl = cycle(STROKE)
    .negate()
    .add(side.oneMinus().mul(PI.div(2)));
  const nearArm = side.max(0);
  const farArm = side.negate().max(0);
  // Held still: an umbrella swung with the stride would beat about the head.
  const held = umbrella
    .add(hauling)
    .add(shouldering)
    .mul(nearArm)
    .add(shielding.mul(farArm))
    .add(pushing);
  const armAngle = gait
    .mul(side.negate())
    .mul(ARM_SWING)
    .mul(held.oneMinus())
    .add(umbrella.mul(nearArm).mul(UMBRELLA_ARM))
    .add(shielding.mul(farArm).mul(SHIELD_ARM))
    .add(hauling.mul(nearArm).mul(SUITCASE_ARM))
    .add(pushing.mul(PUSH_ARM))
    .add(shouldering.mul(nearArm).mul(CARRY_SHOULDER_ARM))
    .add(binoculars.mul(BINOCULARS_ARM))
    .add(
      sweeping.mul(
        sin(progress.mul(2 * Math.PI))
          .mul(BROOM_SWING)
          .add(BROOM_ARM),
      ),
    )
    .add(waving.mul(farArm).mul(WAVE_ARM))
    .add(swimming.mul(crawl))
    .add(
      wading.mul(
        side
          .mul(sin(cycle(SCULL_RATE)))
          .mul(SCULL)
          .add(WADE_REACH),
      ),
    )
    .add(hopping.mul(hopLift).mul(HOP_ARMS))
    .add(
      cheering.mul(
        side
          .mul(sin(cycle(CHEER_RATE)))
          .mul(CHEER_SWAY)
          .add(PI),
      ),
    )
    .add(
      striking
        .mul(side.max(0))
        .mul(sin(progress.mul(PI)))
        .mul(STRIKE_REACH),
    )
    .add(reaching.mul(progress).mul(PI))
    .add(selfie.mul(side.max(0)).mul(SELFIE_REACH))
    .add(photographing.mul(PHOTO_ARMS))
    .add(clapping.mul(CLAP_REACH))
    .add(petting.mul(nearArm).mul(sin(cycle(PET_STROKE_RATE)).mul(PET_STROKE).add(PET_ARM)))
    .add(seated.add(sittingFlat).mul(SIT_ARMS))
    .add(sip.mul(side.max(0)).mul(SIP_LIFT))
    .add(
      servedSip
        .mul(side.max(0))
        .mul(sin(progress.mul(PI)))
        .mul(SIP_LIFT),
    )
    .add(
      shaking.mul(
        sin(progress.mul(2 * Math.PI))
          .mul(SHAKE_PUMP)
          .add(SHAKE_ARM),
      ),
    )
    .add(
      gesture
        .mul(side.negate().max(0))
        .mul(
          sin(cycle(WAG_RATE))
            .mul(WAG)
            .add(sitting.mul(GESTURE_LIFT))
            .add(standing.mul(STANDING_GESTURE_LIFT)),
        ),
    )
    .add(
      reading
        .mul(READ_ARMS)
        .add(phoning.mul(side.max(0)).mul(PHONE_ARMS))
        .mul(loungeEase),
    )
    .add(prone.mul(PRONE_ARMS))
    .add(onPhone.mul(side.max(0)).mul(FIDGET_PHONE_LIFT));
  // A true turn about the shoulder, thickness and all: a shear, as the legs bend, would turn a
  // raised arm inside out and the back faces would be culled.
  const fromShoulder = axis.sub(SHOULDER_ABOVE_HIP);
  const armCos = cos(armAngle).sub(1);
  const armSin = sin(armAngle);
  const armAlong = thick.mul(armCos).sub(fromShoulder.mul(armSin)).mul(onArm);
  const armUp = thick.mul(armSin).add(fromShoulder.mul(armCos)).mul(onArm);

  const head = offArm.mul(axis.step(0)).mul(weight.abs().step(HEAD_WEIGHT));
  // Tipped up about the neck first, then turned about its middle as the arm turns about the shoulder.
  const pitchCos = cos(gaze.y).sub(1);
  const pitchSin = sin(gaze.y);
  const tippedAlong = thick.mul(pitchCos).sub(fromShoulder.mul(pitchSin)).mul(head);
  const tippedUp = thick.mul(pitchSin).add(fromShoulder.mul(pitchCos)).mul(head);
  const headThick = thick.add(tippedAlong);
  const headCos = cos(headAngle).sub(1);
  const headSin = sin(headAngle);
  const headAcross = weight.mul(headCos).add(headThick.mul(headSin)).mul(head);
  const headAlong = tippedAlong.add(headThick.mul(headCos).sub(weight.mul(headSin)).mul(head));
  const clapIn = clapping
    .mul(onArm)
    .mul(sin(cycle(CLAP_RATE)).abs())
    .mul(CLAP_IN);
  // A broom's handle, a pair of binoculars and a shaker take both hands together, where a clap
  // meets.
  const bothHands = binoculars.add(sweeping).add(shaking).mul(onArm).mul(CLAP_IN);
  const drawnIn = clapIn
    .add(bothHands)
    .add(shielding.mul(farArm).mul(SHIELD_IN))
    .add(
      waving
        .mul(farArm)
        .mul(sin(cycle(WAVE_RATE)))
        .mul(WAVE_IN),
    );
  const across = headAcross
    .add(shift.mul(FIDGET_LEAN).mul(axis.add(hip)))
    .sub(drawnIn.mul(side).mul(fromShoulder.negate().max(0)));

  const limbAlong = legAlong.add(tuckAlong).add(armAlong).add(headAlong);
  const limbUp = tuckUp.add(armUp).add(tippedUp);
  const bodyThick = thick.add(limbAlong);
  const bodyAxis = axis.add(limbUp);

  const bob = walking.add(jogging).mul(gait.abs().oneMinus()).mul(BOB_VOXELS);
  const lift = bob
    .add(hopping.mul(hopLift).mul(HOP_VOXELS))
    .add(cheering.mul(sin(cycle(CHEER_RATE)).abs()).mul(CHEER_BOUNCE_VOXELS))
    .add(
      swimming
        .add(wading)
        .mul(sin(cycle(FLOAT_RATE)))
        .mul(FLOAT_VOXELS),
    )
    .add(reaching.mul(sin(progress.mul(PI))).mul(REACH_HOP_VOXELS));

  const sitAlong = leg.mul(SIT_REACH);
  const sitUp = leg.mul(SIT_RISE).sub(hip);

  // A quarter turn about the hip, as an arm turns: a shear that far would flatten the leg to
  // nothing. The hip's own row turns too, or the top of the leg would stay hanging.
  const thigh = offArm.mul(axis.negate().step(0)).mul(thick.abs().step(PAST_LEG).oneMinus());
  const flatAlong = thigh.mul(axis.add(thick).negate());
  const flatUp = thigh.mul(thick.sub(axis)).sub(hip).add(FLAT_LEG_HALF);

  // Turned about the hips, on the back to lie and face down to swim, taking out what the
  // instance matrix already added along those axes.
  const lieAlong = bodyAxis.add(bodyThick).negate();
  const lieUp = bodyThick.add(LIE_CLEAR).sub(bodyAxis).sub(hip);
  const swimAlong = bodyAxis.sub(bodyThick);
  const swimUp = bodyThick.add(SWIM_DEPTH).add(bodyAxis).add(hip).negate();
  // Face down turns the way a swimmer does, head to the other end: rolling over in place would
  // mirror the figure across x, which past the instance matrix only the head still knows.
  const proneUp = bodyThick.negate().add(LIE_CLEAR).sub(bodyAxis).sub(hip);

  // Everything above the hip turns about it, the arms already turned about the shoulder with it.
  const bowed = petting.mul(onArm.max(axis.step(0)));
  const bowAlong = bodyThick
    .mul(Math.cos(PET_BOW) - 1)
    .add(bodyAxis.mul(Math.sin(PET_BOW)))
    .mul(bowed);
  const bowUp = bodyAxis
    .mul(Math.cos(PET_BOW) - 1)
    .sub(bodyThick.mul(Math.sin(PET_BOW)))
    .mul(bowed);

  const along = limbAlong
    .add(bowAlong)
    .add(shielding.mul(HUNCH).mul(axis.add(hip)))
    .add(sitAlong.mul(seated))
    .add(flatAlong.mul(sittingFlat))
    .add(lieAlong.mul(supine))
    .add(swimAlong.mul(swimming.add(prone)));
  const up = limbUp
    .add(lift)
    .add(bowUp)
    .add(sitUp.mul(seated))
    .add(flatUp.mul(sittingFlat))
    .add(lieUp.mul(supine))
    .add(proneUp.mul(prone))
    .add(swimUp.mul(swimming));
  // The figure's own +x lies at (cos, -sin) of its heading, and facing holds (sin, cos).
  material.positionNode = positionLocal.add(
    vec3(
      along.mul(facing.x).add(across.mul(facing.y)),
      up,
      along.mul(facing.y).sub(across.mul(facing.x)),
    ),
  );
  return {
    material,
    setClock(seconds) {
      clock.value = seconds;
    },
  };
}
