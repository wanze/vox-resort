import { RESTING } from '../../crowd/domain/crowd';

// What an extra pushes, drawn by the crowd field as a luggage cart is, or a tray held in both hands.
export const EXTRA_PROP = { none: 0, rake: 1, handTruck: 2, handTruckEmpty: 3, tray: 4 } as const;

export const NO_JOB = -1;

// Drawing only: nothing in the sim or a save knows an extra is there, and nobody steps round
// them. Fixed capacity, since the crowd field sizes its meshes once.
export interface Extras {
  readonly capacity: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly heading: Float32Array;
  // A RESTING code or one of rendering's DRAWN_POSE.
  readonly pose: Float32Array;
  // The people model each is drawn as, fixed when the crowd field is built.
  readonly model: Int32Array;
  readonly shown: Uint8Array;
  readonly prop: Uint8Array;
  // Owned by the feature that hired the extra; NO_JOB for a free one.
  readonly job: Int32Array;
}

export function createExtras(models: readonly number[]): Extras {
  const capacity = models.length;
  return {
    capacity,
    x: new Float32Array(capacity),
    y: new Float32Array(capacity),
    z: new Float32Array(capacity),
    heading: new Float32Array(capacity),
    pose: new Float32Array(capacity),
    model: Int32Array.from(models),
    shown: new Uint8Array(capacity),
    prop: new Uint8Array(capacity),
    job: new Int32Array(capacity).fill(NO_JOB),
  };
}

// The first free extra drawn as `model`, or -1 when all of them are taken.
export function hireExtra(extras: Extras, model: number, job: number): number {
  for (let extra = 0; extra < extras.capacity; extra++) {
    if (extras.job[extra] !== NO_JOB || extras.model[extra] !== model) continue;
    extras.job[extra] = job;
    return extra;
  }
  return -1;
}

export function letGo(extras: Extras, extra: number): void {
  extras.job[extra] = NO_JOB;
  hideExtra(extras, extra);
}

export function hideExtra(extras: Extras, extra: number): void {
  extras.shown[extra] = 0;
  extras.prop[extra] = EXTRA_PROP.none;
}

export interface Standing {
  x: number;
  y: number;
  z: number;
  heading: number;
  pose: number;
  prop: number;
}

export const standing = (): Standing => ({
  x: 0,
  y: 0,
  z: 0,
  heading: 0,
  pose: RESTING.none,
  prop: EXTRA_PROP.none,
});

export function showExtra(extras: Extras, extra: number, at: Readonly<Standing>): void {
  extras.x[extra] = at.x;
  extras.y[extra] = at.y;
  extras.z[extra] = at.z;
  extras.heading[extra] = at.heading;
  extras.pose[extra] = at.pose;
  extras.prop[extra] = at.prop;
  extras.shown[extra] = 1;
}
