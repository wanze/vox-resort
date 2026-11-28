import { Group } from 'three/webgpu';
import type { BakedLightVolume } from '../../lighting/adapters/bakedLightVolume';
import { buildPutField, type PutField } from '../../rendering/adapters/putField';
import type { ModelGeometry } from '../../rendering/adapters/voxelMeshBuilder';
import type { Weather } from '../../sim/domain/weather';
import { turnMatrix } from '../domain/flight';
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
import { attract, type Spots } from '../domain/spots';

// A backgrounded tab reports its absence as one frame. Same value as the balloons', not shared.
const MAX_STEP = 0.1;

export interface WildlifeSpots {
  readonly beach: Spots;
  readonly sea: Spots;
  readonly plazas: Spots;
  readonly roofs: Spots;
}

export interface WildlifeWorld {
  // The day's fraction, as the clock keeps it.
  readonly time: number;
  readonly weather: Weather;
  readonly fireworks: boolean;
  // Read only every SHY_EVERY, so the caller may work out where people are drawn on demand.
  people(): readonly Walkers[];
}

export interface WildlifeField {
  readonly group: Group;
  readonly drawCalls: number;
  readonly triangleCount: number;
  readonly flock: Readonly<Flock>;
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
  const drawn = fields.filter((field): field is PutField => field !== null);
  const flock = createFlock({ seed: options.seed, gulls: GULLS, pigeons: PIGEONS });
  let spots = options.spots;
  let grid = shyGridFor(0);
  let sinceLook = SHY_EVERY;
  let settled = false;
  let written = false;
  let pieces: readonly { readonly x: number; readonly z: number }[] = [];
  // Written into each frame rather than built.
  const world: Mutable<FlockWorld> = {
    ...spots,
    day: false,
    weather: 'clear',
    fireworks: false,
    scare: (x, z, radius) => isScared(grid, x, z, radius),
  };

  return {
    group,
    get drawCalls() {
      return drawn.reduce((total, field) => total + field.drawCalls, 0);
    },
    get triangleCount() {
      return drawn.reduce((total, field) => total + field.triangleCount, 0);
    },
    flock,
    advance(dt, seen) {
      const step = Math.min(Math.max(dt, 0), MAX_STEP);
      if (step === 0 && written) return;
      world.day = isBirdDay(seen.time);
      world.weather = seen.weather;
      world.fireworks = seen.fireworks;
      sinceLook += step;
      if (sinceLook >= SHY_EVERY) {
        sinceLook %= SHY_EVERY;
        grid = fillShyGrid(grid, seen.people());
      }
      if (!settled) settleFlock(flock, world);
      settled = true;
      stepFlock(flock, step, world);
      draw(flock, fields);
      written = true;
    },
    respot(next) {
      spots = next;
      world.beach = next.beach;
      world.sea = next.sea;
      world.plazas = next.plazas;
      world.roofs = next.roofs;
      attract(spots.beach, pieces);
      attract(spots.plazas, pieces);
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
