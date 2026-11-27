import { unitAt } from '../../random/domain/hash';

export type SpectacleKind = 'sky' | 'stage';

export interface Spectacle {
  x: number;
  y: number;
  z: number;
  // At the source, 0..1; it falls off linearly to nothing at the edge of the reach.
  strength: number;
  reach: number;
  kind: SpectacleKind;
  // Real seconds since it began, not a start time: the sources keep different clocks.
  age: number;
  clap: boolean;
}

export interface Spectacles {
  count: number;
  readonly items: readonly Spectacle[];
}

// A beach-wide show is seen across the resort; a stage only by whoever is near it.
export const REACH: { readonly [kind in SpectacleKind]: number } = { sky: 160, stage: 40 };

export const NOTICED = 0.15;

// Voxels a real second the turn ripples out at, and how far a person may lag their neighbours.
const WAVE_SPEED = 25;
const WAVE_JITTER = 0.6;
const WAVE_SEED = 0x2f6b_1d93;

// A figure on a bench must not end up sitting sideways across it.
export const SEATED_TURN_LIMIT = 0.25 * Math.PI;
// Short of a right angle, as the figure's own head turn is: further reads as the back of a head.
export const GAZE_TURN = 0.9;
const MAX_PITCH = 0.7;
// Lying on the back, a head tipped further back would sink into the towel.
const LYING_PITCH = 0.35;
// The eyes, above the feet, that a sky spectacle is looked up at from.
const EYE_VOXELS = 6;

const CHEER_SHARE = 0.25;
const CHEER_STRENGTH = 0.6;
const CHEER_SEED = 0x6c1b_4e27;

export const POSTURE = { none: 0, standing: 1, seated: 2, lying: 3, walking: 4 } as const;
export type Posture = (typeof POSTURE)[keyof typeof POSTURE];

export interface Onlooker {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
  readonly posture: Posture;
}

export interface Reaction {
  turn: number;
  yaw: number;
  pitch: number;
  cheer: boolean;
  clap: boolean;
}

export const reactionFor = (): Reaction => ({
  turn: 0,
  yaw: 0,
  pitch: 0,
  cheer: false,
  clap: false,
});

export function spectaclesFor(capacity: number): Spectacles {
  const items = Array.from({ length: capacity }, (): Spectacle => ({
    x: 0,
    y: 0,
    z: 0,
    strength: 0,
    reach: 0,
    kind: 'sky',
    age: 0,
    clap: false,
  }));
  return { count: 0, items };
}

// Emptied for a new frame, and replaced only when it has too few slots.
export function emptiedFor(held: Spectacles, capacity: number): Spectacles {
  const spectacles = held.items.length >= capacity ? held : spectaclesFor(capacity);
  spectacles.count = 0;
  return spectacles;
}

// The next free slot, its reach set by the kind; null once the buffer is full.
export function claimSpectacle(into: Spectacles, kind: SpectacleKind): Spectacle | null {
  const slot = into.items[into.count];
  if (!slot) return null;
  into.count++;
  slot.kind = kind;
  slot.reach = REACH[kind];
  slot.clap = false;
  return slot;
}

// Across the ground only: a burst 200 voxels up is still overhead.
const groundDistance = (spectacle: Spectacle, x: number, z: number): number =>
  Math.hypot(spectacle.x - x, spectacle.z - z);

const feltAt = (spectacle: Spectacle, distance: number): number =>
  spectacle.strength * Math.max(0, 1 - distance / spectacle.reach);

// The index of the spectacle felt most at (x, z), or -1 if none is noticed there.
export function strongestSpectacle(
  spectacles: Spectacles,
  x: number,
  z: number,
  felt: { strength: number },
): number {
  let best = -1;
  felt.strength = 0;
  for (let index = 0; index < spectacles.count; index++) {
    const spectacle = spectacles.items[index]!;
    const dx = spectacle.x - x;
    const dz = spectacle.z - z;
    if (dx * dx + dz * dz >= spectacle.reach * spectacle.reach) continue;
    const strength = feltAt(spectacle, Math.sqrt(dx * dx + dz * dz));
    if (strength < NOTICED || strength <= felt.strength) continue;
    felt.strength = strength;
    best = index;
  }
  return best;
}

export const reactsAfter = (distance: number, person: number): number =>
  distance / WAVE_SPEED + unitAt(WAVE_SEED, person) * WAVE_JITTER;

const wrap = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle));
const clamp = (value: number, limit: number): number => Math.min(Math.max(value, -limit), limit);

function pitchTo(spectacle: Spectacle, at: Onlooker, distance: number): number {
  if (spectacle.kind !== 'sky') return 0;
  const up = Math.atan2(spectacle.y - (at.y + EYE_VOXELS), distance);
  return Math.min(Math.max(up, 0), at.posture === POSTURE.lying ? LYING_PITCH : MAX_PITCH);
}

function clear(out: Reaction): false {
  out.turn = 0;
  out.yaw = 0;
  out.pitch = 0;
  out.cheer = false;
  out.clap = false;
  return false;
}

// False, with `out` cleared, for somebody the wave has not reached yet or who has no way to react.
export function reactionOf(
  spectacle: Spectacle,
  strength: number,
  person: number,
  at: Onlooker,
  out: Reaction,
): boolean {
  clear(out);
  if (at.posture === POSTURE.none || strength < NOTICED) return false;
  if (at.posture === POSTURE.lying && spectacle.kind !== 'sky') return false;
  const distance = groundDistance(spectacle, at.x, at.z);
  if (spectacle.age < reactsAfter(distance, person)) return false;
  const off = wrap(Math.atan2(spectacle.x - at.x, spectacle.z - at.z) - at.heading);
  if (at.posture === POSTURE.walking) {
    out.yaw = clamp(off, GAZE_TURN);
    return true;
  }
  out.pitch = pitchTo(spectacle, at, distance);
  if (at.posture === POSTURE.lying) return true;
  if (at.posture === POSTURE.seated) {
    out.turn = clamp(off, SEATED_TURN_LIMIT);
    out.yaw = clamp(off - out.turn, GAZE_TURN);
    return true;
  }
  out.turn = off;
  out.clap = spectacle.clap;
  out.cheer =
    !spectacle.clap &&
    spectacle.kind === 'sky' &&
    strength >= CHEER_STRENGTH &&
    unitAt(CHEER_SEED, person) < CHEER_SHARE;
  return true;
}
