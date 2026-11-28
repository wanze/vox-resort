// What flying needs of a flock, so the turning and the matrix are testable on their own.
export interface Flyer {
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly heading: Float32Array;
  readonly bank: Float32Array;
  readonly pitch: Float32Array;
}

const MAX_BANK = 0.6;

// Bank per radian a second of turn: a gull circling at its usual speed leans about 0.3.
const BANK_GAIN = 0.9;

const MAX_PITCH = 0.5;

const clamp = (value: number, limit: number): number => Math.max(-limit, Math.min(limit, value));

// Eased rather than set, so a frame swap or a landing does not snap the lean.
const ease = (from: number, to: number, dt: number, rate: number): number =>
  from + (to - from) * Math.min(1, dt * rate);

const wrap = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle));

// The heading follows the travel at most turnRate a second, and the lean follows the turn:
// the inner wing dips.
function turnTowards(flyer: Flyer, bird: number, wanted: number, turnRate: number, dt: number) {
  const turn = clamp(wrap(wanted - flyer.heading[bird]!), turnRate * dt);
  flyer.heading[bird] = wrap(flyer.heading[bird]! + turn);
  const lean = dt > 0 ? clamp((-turn / dt) * BANK_GAIN, MAX_BANK) : 0;
  flyer.bank[bird] = ease(flyer.bank[bird]!, lean, dt, 4);
}

// Straight at the point, so a bird always gets there; only how it is turned lags behind.
// True once it has arrived, where it is then put exactly.
export function flyToward(
  flyer: Flyer,
  bird: number,
  to: { readonly x: number; readonly y: number; readonly z: number },
  motion: { readonly speed: number; readonly turnRate: number },
  dt: number,
): boolean {
  const dx = to.x - flyer.x[bird]!;
  const dy = to.y - flyer.y[bird]!;
  const dz = to.z - flyer.z[bird]!;
  const across = Math.hypot(dx, dz);
  const distance = Math.hypot(across, dy);
  if (across > 0.01) turnTowards(flyer, bird, Math.atan2(dx, dz), motion.turnRate, dt);
  flyer.pitch[bird] = ease(flyer.pitch[bird]!, clamp(-Math.atan2(dy, across), MAX_PITCH), dt, 3);
  const step = motion.speed * dt;
  if (distance <= step) {
    flyer.x[bird] = to.x;
    flyer.y[bird] = to.y;
    flyer.z[bird] = to.z;
    return true;
  }
  const share = step / distance;
  flyer.x[bird]! += dx * share;
  flyer.y[bird]! += dy * share;
  flyer.z[bird]! += dz * share;
  return false;
}

export function settle(flyer: Flyer, bird: number, dt: number): void {
  flyer.bank[bird] = ease(flyer.bank[bird]!, 0, dt, 6);
}

export function faceTowards(flyer: Flyer, bird: number, wanted: number, dt: number): void {
  flyer.heading[bird] = wrap(
    flyer.heading[bird]! + wrap(wanted - flyer.heading[bird]!) * Math.min(1, dt * 2),
  );
}

// Column-major, as three's Matrix3: the heading about y, then pitch about x (positive tips the
// beak down), then the bank about the body. Models face +z, as the crowd's do.
export function turnMatrix(
  heading: number,
  pitch: number,
  bank: number,
  into: Float32Array,
): Float32Array {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cb = Math.cos(bank);
  const sb = Math.sin(bank);
  into[0] = c * cb + s * sp * sb;
  into[1] = cp * sb;
  into[2] = -s * cb + c * sp * sb;
  into[3] = -c * sb + s * sp * cb;
  into[4] = cp * cb;
  into[5] = s * sb + c * sp * cb;
  into[6] = s * cp;
  into[7] = -sp;
  into[8] = c * cp;
  return into;
}
