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
} from '../../../../voxel-gen/props/tools.ts';
import { RESTING } from '../../crowd/domain/crowd';
import {
  BINOCULARS_ARM,
  broomArm,
  CARRY_SHOULDER_ARM,
  DRAWN_POSE,
  poseWith,
  strikeArm,
  SUITCASE_ARM,
} from '../../rendering/domain/poses';
import type { StaffRole } from '../../sim/domain/staff';
import { WORK } from './casting';

// Kneeling is a standing figure sunk by an adult's legs, so whatever stands beside sits this
// much higher than the figure's feet.
export const KNEEL = 1.5;

// What a staff member has with them: at work, or between jobs, which `toolOf` tells apart.
export type Tool = 'broom' | 'broomCarried' | 'hammer' | 'toolbox' | 'binoculars';

export type ToolModel = 'broom' | 'hammer' | 'toolbox' | 'binoculars';

// An animator's hands are the act, and a lifeguard walks to the water with nothing in them.
export function toolOf(work: number, walking: boolean, role: StaffRole): Tool | null {
  if (role === 'cleaner') return work === WORK.sweep ? 'broom' : walking ? 'broomCarried' : null;
  if (role === 'mechanic') return work === WORK.mend ? 'hammer' : walking ? 'toolbox' : null;
  if (role === 'lifeguard' && !walking) return 'binoculars';
  return null;
}

// The pose a figure is drawn in with the tool: a walk becomes a carry, anything else stays.
export function heldPose(tool: Tool | null, pose: number): number {
  const code = Math.floor(pose);
  if (code !== RESTING.none) return pose;
  if (tool === 'broomCarried') return poseWith(DRAWN_POSE.shoulder, pose - code);
  return tool === 'toolbox' ? poseWith(DRAWN_POSE.haul, pose - code) : pose;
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
  const progress = pose - code;
  let model: ToolModel | null = null;
  if (tool === 'broom' && code === DRAWN_POSE.sweep) {
    sweptBroom(at.height, progress, out);
    model = 'broom';
  } else if (tool === 'broomCarried' && code === DRAWN_POSE.shoulder) {
    shoulderedBroom(at.height, out);
    model = 'broom';
  } else if (tool === 'hammer') {
    hammerIn(at.height, code, progress, out);
    model = 'hammer';
  } else if (tool === 'toolbox' && code === DRAWN_POSE.haul) {
    carriedToolbox(at.height, out);
    model = 'toolbox';
  } else if (tool === 'binoculars') {
    binocularsOn(at.height, code, out);
    model = 'binoculars';
  }
  if (!model) return null;
  yaw.cos = yawCos;
  yaw.sin = yawSin;
  place(at, local, yaw, out);
  return model;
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
