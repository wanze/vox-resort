import {
  ARM_VOXELS,
  CHEST_HALF_WIDTH,
  FIGURE_SCALE,
  hipHeight,
  shoulderHeight,
} from '../../../../voxel-gen/people/figure.ts';
import {
  BINOCULARS_GRIP_VOXELS,
  BINOCULARS_HALF_DEPTH,
  BROOM_GRIP_VOXELS,
  HAMMER_GRIP_VOXELS,
  TOOLBOX_GRIP_VOXELS,
  TOOLBOX_WIDTH_VOXELS,
  SHEARS_GRIP_VOXELS,
  TRAY_GRIP_VOXELS,
  WATERING_CAN_GRIP_VOXELS,
} from '../../../../voxel-gen/props/tools.ts';
import { RESTING } from '../../crowd/domain/crowd';
import {
  BINOCULARS_ARM,
  broomArm,
  CARRY_SHOULDER_ARM,
  DRAWN_POSE,
  poseWith,
  PUSH_ARM,
  REACH_HOP_VOXELS,
  shakeArm,
  strikeArm,
  SUITCASE_ARM,
} from '../../rendering/domain/poses';
import type { ModelTending } from '../../../../voxel-gen/voxelgen.ts';
import type { StaffRole } from '../../sim/domain/staff';
import type { StaffTaskKind } from '../../sim/domain/staffRouter';
import { WORK } from './casting';

// Kneeling is a standing figure sunk by an adult's legs, so whatever stands beside sits this
// much higher than the figure's feet.
export const KNEEL = 1.5;

// What a staff member has with them: at work, or between jobs, which `toolOf` tells apart.
export type Tool =
  | 'broom'
  | 'broomCarried'
  | 'hammer'
  | 'toolbox'
  | 'binoculars'
  | 'tray'
  | 'trayLoaded'
  | 'wateringCan'
  | 'wateringCanCarried'
  | 'shears';

export type ToolModel =
  | 'broom'
  | 'hammer'
  | 'toolbox'
  | 'binoculars'
  | 'tray'
  | 'trayLoaded'
  | 'wateringCan'
  | 'shears';

// An animator's hands are the act, and a lifeguard walks to the water with nothing in them. A
// waiter carries the drinks out from the bar and the empty tray back to it. `loaded` is a full
// tray for a waiter, and for a gardener a hedge to trim rather than a bed to water.
export const toolOf = (work: number, walking: boolean, role: StaffRole, loaded = false) =>
  KITS[role](work, walking, loaded);

function gardenToolOf(work: number, walking: boolean, trimming: boolean): Tool | null {
  if (work === WORK.water) return 'wateringCan';
  if (work === WORK.trim) return 'shears';
  if (!walking) return null;
  return trimming ? 'shears' : 'wateringCanCarried';
}

function trayOf(work: number, walking: boolean, loaded: boolean): Tool | null {
  if (work === WORK.serve) return 'trayLoaded';
  if (!walking) return null;
  return loaded ? 'trayLoaded' : 'tray';
}

// A waiter's tray is full on the way out to the guests; a gardener has the shears for a hedge.
export function loadedOf(
  role: StaffRole,
  task: { readonly kind: StaffTaskKind },
  tending: ModelTending | null,
): boolean {
  if (role === 'waiter') return task.kind === 'serve';
  return role === 'gardener' && tending === 'trim';
}

type Kit = (work: number, walking: boolean, loaded: boolean) => Tool | null;

const KITS: { readonly [role in StaffRole]: Kit } = {
  cleaner: (work, walking) => (work === WORK.sweep ? 'broom' : walking ? 'broomCarried' : null),
  mechanic: (work, walking) => (work === WORK.mend ? 'hammer' : walking ? 'toolbox' : null),
  lifeguard: (_work, walking) => (walking ? null : 'binoculars'),
  animator: () => null,
  waiter: trayOf,
  gardener: gardenToolOf,
};

const isTray = (tool: Tool | null): boolean => tool === 'tray' || tool === 'trayLoaded';

// The pose a figure is drawn in with the tool: a walk becomes a carry, anything else stays.
export function heldPose(tool: Tool | null, pose: number): number {
  const code = Math.floor(pose);
  if (code !== RESTING.none) return pose;
  if (tool === 'broomCarried') return poseWith(DRAWN_POSE.shoulder, pose - code);
  if (isTray(tool)) return poseWith(DRAWN_POSE.push, pose - code);
  const hauled = tool === 'toolbox' || tool === 'wateringCanCarried';
  return hauled ? poseWith(DRAWN_POSE.haul, pose - code) : pose;
}

export interface Figure {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly height: number;
}

// Where a tool's foot goes, and how far its own +y is tipped towards the figure's front.
export interface Held {
  x: number;
  y: number;
  z: number;
  tilt: number;
}

// The arm's middle a fine voxel out past the chest, and the hand at its own voxel, as the
// luggage has them.
const ARM_ACROSS = CHEST_HALF_WIDTH + FIGURE_SCALE / 2;
const GRIP_REACH = ARM_VOXELS - FIGURE_SCALE;
// The chest is as deep as it is wide.
const CHEST_FRONT = CHEST_HALF_WIDTH;
const BINOCULARS_BELOW_SHOULDER = 1;
const BESIDE = ARM_ACROSS + TOOLBOX_WIDTH_VOXELS / 2 + FIGURE_SCALE;
const CARRIED_ACROSS = CHEST_HALF_WIDTH + TOOLBOX_WIDTH_VOXELS / 2;
// Half the tray's two and a half voxels past the hands, which hold its near edge.
const TRAY_AHEAD = 1.25;
// Radians a watering can is tipped forward from hanging level, the spout down to the soil.
const POUR_TILT = 0.5;

// The figure's own +x lies at (cos, -sin) of its heading and its front at (sin, cos), as the
// shader has it.
function place(
  at: Figure,
  local: { readonly across: number; readonly up: number; readonly along: number },
  yaw: { readonly cos: number; readonly sin: number },
  out: Held,
): Held {
  out.x = at.x + local.across * yaw.cos + local.along * yaw.sin;
  out.y = at.y + local.up;
  out.z = at.z - local.across * yaw.sin + local.along * yaw.cos;
  return out;
}

// Written into, so a frame allocates nothing.
const local = { across: 0, up: 0, along: 0 };
const yaw = { cos: 1, sin: 0 };

// The hand of an arm turned `angle` forward from hanging, as the shader turns it.
function handAt(across: number, angle: number, height: number): void {
  local.across = across;
  local.up = shoulderHeight(height) - GRIP_REACH * Math.cos(angle);
  local.along = GRIP_REACH * Math.sin(angle);
}

// From the hand down the tool's own +y to its foot, tipped by `tilt`.
function fromGrip(grip: number, tilt: number, out: Held): void {
  local.up -= grip * Math.cos(tilt);
  local.along -= grip * Math.sin(tilt);
  out.tilt = tilt;
}

// The bristles on the ground ahead, the handle up and back to the hands, so the head slides out
// and in as the arms swing; a hand higher than the handle is long lifts it.
function sweptBroom(height: number, progress: number, out: Held): void {
  handAt(0, broomArm(progress), height);
  const lean = Math.min(1, local.up / BROOM_GRIP_VOXELS);
  fromGrip(BROOM_GRIP_VOXELS, -Math.acos(lean), out);
}

// Laid from the hand back over the top of the shoulder, the bristles up behind.
function shoulderedBroom(height: number, out: Held): void {
  handAt(ARM_ACROSS, CARRY_SHOULDER_ARM, height);
  const rise = local.up - (shoulderHeight(height) + FIGURE_SCALE / 2);
  fromGrip(BROOM_GRIP_VOXELS, Math.atan2(local.along, rise), out);
}

// Square to the forearm, so the head points ahead when the arm hangs and back over it raised.
function hammerIn(height: number, code: number, progress: number, out: Held): void {
  const angle = code === DRAWN_POSE.strike ? strikeArm(progress) : 0;
  handAt(ARM_ACROSS, angle, height);
  fromGrip(HAMMER_GRIP_VOXELS, Math.PI / 2 - angle, out);
}

function carriedToolbox(height: number, out: Held): void {
  handAt(ARM_ACROSS, SUITCASE_ARM, height);
  local.across = CARRIED_ACROSS;
  fromGrip(TOOLBOX_GRIP_VOXELS, 0, out);
}

function carriedCan(height: number, out: Held): void {
  handAt(ARM_ACROSS, SUITCASE_ARM, height);
  local.across = CARRIED_ACROSS;
  fromGrip(WATERING_CAN_GRIP_VOXELS, 0, out);
}

// Hung from the hand held out low, the spout tipped down over the bed.
function pouringCan(height: number, progress: number, out: Held): void {
  handAt(ARM_ACROSS, strikeArm(progress), height);
  fromGrip(WATERING_CAN_GRIP_VOXELS, -POUR_TILT, out);
}

// In both hands at the shoulders, the blades out ahead over the hedge; walking, hung closed from
// the hand.
function shearsIn(height: number, code: number, progress: number, out: Held): void {
  if (code === DRAWN_POSE.shake) {
    handAt(0, shakeArm(progress), height);
    fromGrip(SHEARS_GRIP_VOXELS, Math.PI / 2, out);
    return;
  }
  handAt(ARM_ACROSS, 0, height);
  fromGrip(SHEARS_GRIP_VOXELS, 0, out);
}

// Up at the eyes, or hung on the chest; sat, the chest is a hip's height lower than the feet say.
function binocularsOn(height: number, code: number, out: Held): void {
  if (code === DRAWN_POSE.binoculars) {
    handAt(0, BINOCULARS_ARM, height);
  } else {
    const sat = code === RESTING.sitting || code === DRAWN_POSE.ride;
    local.across = 0;
    local.up = shoulderHeight(height) - BINOCULARS_BELOW_SHOULDER - (sat ? hipHeight(height) : 0);
    local.along = CHEST_FRONT + BINOCULARS_HALF_DEPTH;
  }
  fromGrip(BINOCULARS_GRIP_VOXELS, 0, out);
}

// Which model is in the hand, and where, for a figure drawn in `pose` (after heldPose); null
// when the pose leaves nothing to draw there.
export function toolAt(
  tool: Tool,
  at: Figure,
  yawCos: number,
  yawSin: number,
  pose: number,
  out: Held,
): ToolModel | null {
  const code = Math.floor(pose);
  const model = HOLDINGS[tool](at.height, code, pose - code, out);
  if (!model) return null;
  yaw.cos = yawCos;
  yaw.sin = yawSin;
  place(at, local, yaw, out);
  return model;
}

// Where the tool goes for the pose, written into `local` and `out`; null when it is not drawn.
type Holding = (height: number, code: number, progress: number, out: Held) => ToolModel | null;

// Drawn only in the one pose, which is the work or the carry the tool is held for.
const inPose =
  (pose: number, model: ToolModel, hold: (height: number, progress: number, out: Held) => void) =>
  (height: number, code: number, progress: number, out: Held): ToolModel | null => {
    if (code !== pose) return null;
    hold(height, progress, out);
    return model;
  };

const always =
  (model: ToolModel, hold: (height: number, code: number, progress: number, out: Held) => void) =>
  (height: number, code: number, progress: number, out: Held): ToolModel => {
    hold(height, code, progress, out);
    return model;
  };

const HOLDINGS: { readonly [tool in Tool]: Holding } = {
  broom: inPose(DRAWN_POSE.sweep, 'broom', sweptBroom),
  broomCarried: inPose(DRAWN_POSE.shoulder, 'broom', (height, _, out) =>
    shoulderedBroom(height, out),
  ),
  hammer: always('hammer', hammerIn),
  toolbox: inPose(DRAWN_POSE.haul, 'toolbox', (height, _, out) => carriedToolbox(height, out)),
  binoculars: always('binoculars', (height, code, _, out) => binocularsOn(height, code, out)),
  tray: (height, code, progress, out) => (trayOn(height, code, progress, out) ? 'tray' : null),
  trayLoaded: (height, code, progress, out) =>
    trayOn(height, code, progress, out) ? 'trayLoaded' : null,
  wateringCan: inPose(DRAWN_POSE.strike, 'wateringCan', pouringCan),
  wateringCanCarried: inPose(DRAWN_POSE.haul, 'wateringCan', (height, _, out) =>
    carriedCan(height, out),
  ),
  shears: always('shears', shearsIn),
};

// Level on both hands held out, a walk's or a reach's, and a little ahead of them; a reach lifts
// the whole figure, so the tray with it. Hung at the side it would be a bag, so it is not drawn.
function trayOn(height: number, code: number, progress: number, out: Held): boolean {
  if (code !== DRAWN_POSE.push && code !== DRAWN_POSE.reach) return false;
  const reach = code === DRAWN_POSE.reach;
  handAt(0, reach ? progress * Math.PI : PUSH_ARM, height);
  local.along += TRAY_AHEAD;
  if (reach) local.up += Math.sin(progress * Math.PI) * REACH_HOP_VOXELS;
  fromGrip(TRAY_GRIP_VOXELS, 0, out);
  return true;
}

// A mechanic at work has the box open on the ground by the free hand.
export function toolboxBeside(at: Figure, yawCos: number, yawSin: number, out: Held): Held {
  local.across = -BESIDE;
  local.up = KNEEL;
  local.along = 0;
  out.tilt = 0;
  yaw.cos = yawCos;
  yaw.sin = yawSin;
  return place(at, local, yaw, out);
}
