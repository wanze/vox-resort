import type { SmokeKind } from '../../../../voxel-gen/voxelgen.ts';
import { linearRgbOf } from '../../lighting/domain/lightGrid';
import { mix, unitAt } from '../../random/domain/hash';
import { atMealtime } from '../../sim/domain/mealtimes';
import { TICKS_PER_DAY } from '../../sim/domain/simClock';
import type { Weather } from '../../sim/domain/weather';
import { DOWNWIND } from '../../weather/domain/beachFlags';

export interface Flue {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly kind: SmokeKind;
}

export interface SmokeDay {
  readonly tickOfDay: number;
  readonly weather: Weather;
  // 0 in high summer, 1 deep in the off-season's autumn look.
  readonly cold: number;
}

// A thin wisp rather than a column: at full strength every puff is out, at the faintest the first.
export const PUFFS = 10;
const FAINTEST = 6;
// Seconds a puff lives, and voxels a second it rises: about thirteen voxels, a storey above the roof.
export const LIFE = 6;
const RISE = 2.2;
const EDGE = { from: 0.5, to: 2 } as const;
// The last part of a life a puff spends shrinking away: the cubes are opaque, as the flames are.
const FADE = 0.35;
const WOBBLE = 1.2;
// Seconds for a plume to come up from nothing or die back, so a strength fed in steps never pops.
const SETTLE = LIFE / 2;

const HEARTH_HOURS: readonly (readonly [number, number])[] = [
  [6, 9],
  [18, 23],
];
const OVEN_HOURS = [5, 11] as const;
const HEARTH = 0.45;
const BETWEEN_MEALS = 0.35;
const OVEN = 0.9;
const DAMP = { clear: 0, heatwave: 0, rain: 0.25, storm: 0.35 } as const;
const CHILL = 0.4;

// Voxels a second downwind at the top of a puff's life; a still clear morning leaves it upright.
const WIND = { clear: 0.8, heatwave: 0.5, rain: 1.6, storm: 4 } as const;
const STILL = 0.15;
const STILL_UNTIL_HOUR = 10;

// Pale by day, and a dull blue-grey against the night sky: the cubes are unlit, so a day grey
// would glow after dark.
const DAY = linearRgbOf(0xd9d6d0);
const AGED = linearRgbOf(0xeeece8);
const NIGHT = linearRgbOf(0x3a3f4a);

const hourOf = (tickOfDay: number): number =>
  ((((tickOfDay % TICKS_PER_DAY) + TICKS_PER_DAY) % TICKS_PER_DAY) / TICKS_PER_DAY) * 24;

const within = (hour: number, [from, to]: readonly [number, number]): boolean =>
  hour >= from && hour < to;

// `burning` is the fire's own reason: somebody up at home for a hearth, the venue open otherwise.
export function strengthOf(kind: SmokeKind, burning: boolean, day: SmokeDay): number {
  if (!burning) return 0;
  const hour = hourOf(day.tickOfDay);
  if (kind === 'kitchen') return atMealtime(day.tickOfDay) ? 1 : BETWEEN_MEALS;
  if (kind === 'oven') return within(hour, OVEN_HOURS) ? OVEN : 0;
  if (day.weather === 'heatwave') return 0;
  if (!HEARTH_HOURS.some((hours) => within(hour, hours))) return 0;
  return Math.min(1, HEARTH + DAMP[day.weather] + CHILL * day.cold);
}

export function windOf(day: Pick<SmokeDay, 'tickOfDay' | 'weather'>): number {
  if (day.weather === 'clear' && hourOf(day.tickOfDay) < STILL_UNTIL_HOUR) return STILL;
  return WIND[day.weather];
}

export function settle(drawn: number, wanted: number, seconds: number): number {
  const step = Math.max(seconds, 0) / SETTLE;
  return wanted > drawn ? Math.min(wanted, drawn + step) : Math.max(wanted, drawn - step);
}

export interface PuffBuffer {
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly scale: Float32Array;
  readonly r: Float32Array;
  readonly g: Float32Array;
  readonly b: Float32Array;
}

export function createPuffBuffer(flues: number): PuffBuffer {
  const column = (): Float32Array => new Float32Array(flues * PUFFS);
  return {
    x: column(),
    y: column(),
    z: column(),
    scale: column(),
    r: column(),
    g: column(),
    b: column(),
  };
}

const seedOf = (flue: Pick<Flue, 'x' | 'z'>): number =>
  mix(
    Math.imul(Math.round(flue.x * 2), 73_856_093) ^ Math.imul(Math.round(flue.z * 2), 19_349_663),
  );

// How much of a puff is out at this strength: the first FAINTEST come up together, then one by one.
function presenceOf(index: number, strength: number): number {
  if (strength <= 0) return 0;
  const out = FAINTEST + (PUFFS - FAINTEST) * strength;
  const share = Math.min(1, Math.max(0, out - index));
  return share * Math.min(1, strength * 4);
}

// A pure function of the time, as the flames are: the puffs are spaced evenly through a life,
// each jittered by the flue so neighbouring chimneys do not breathe together.
export function writePuffs(
  flue: Flue,
  strength: number,
  wind: number,
  night: number,
  seconds: number,
  out: PuffBuffer,
  first: number,
): void {
  const seed = seedOf(flue);
  for (let index = 0; index < PUFFS; index++) {
    const at = first + index;
    const through = seconds / LIFE + (index + 0.6 * unitAt(seed, index)) / PUFFS;
    const cycle = Math.floor(through);
    const age = through - cycle;
    const fresh = mix(seed ^ Math.imul(cycle + 1, 0x2545_f491));
    const angle = unitAt(fresh, index) * 2 * Math.PI;
    const lived = age * LIFE;
    const along = wind * lived * (0.3 + 0.7 * age);
    const wobble = WOBBLE * age;
    out.x[at] = flue.x + DOWNWIND.x * along + Math.cos(angle) * wobble;
    out.z[at] = flue.z + DOWNWIND.z * along + Math.sin(angle) * wobble;
    out.y[at] = flue.y + RISE * lived;
    const fading = age > 1 - FADE ? (1 - age) / FADE : 1;
    const edge = EDGE.from + (EDGE.to - EDGE.from) * age;
    out.scale[at] = edge * fading * presenceOf(index, strength);
    out.r[at] = shadeOf(0, age, night);
    out.g[at] = shadeOf(1, age, night);
    out.b[at] = shadeOf(2, age, night);
  }
}

function shadeOf(channel: 0 | 1 | 2, age: number, night: number): number {
  const day = DAY[channel] + (AGED[channel] - DAY[channel]) * age;
  return day + (NIGHT[channel] - day) * night;
}

export interface Plumes {
  readonly wind: number;
  readonly night: number;
  readonly seconds: number;
}

// Settles each drawn strength towards the wanted one, then packs the plumes still burning from the
// front of `out`; returns how many puffs it wrote.
export function writePlumes(
  flues: readonly Flue[],
  drawn: Float32Array,
  wanted: ArrayLike<number>,
  step: number,
  plumes: Plumes,
  out: PuffBuffer,
): number {
  let count = 0;
  for (let index = 0; index < flues.length; index++) {
    drawn[index] = settle(drawn[index]!, wanted[index] ?? 0, step);
    if (drawn[index]! <= 0) continue;
    const { wind, night, seconds } = plumes;
    writePuffs(flues[index]!, drawn[index]!, wind, night, seconds, out, count);
    count += PUFFS;
  }
  return count;
}
