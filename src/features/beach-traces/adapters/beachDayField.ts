// The beach's day, drawn: the traces on the sand and the attendants who rake it and see to the
// parasols. Nothing here is saved or read by the sim; a load or an edit plans the day afresh
// and seeds the traces from the hour.

import { Group } from 'three/webgpu';
import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import type { BakedLightVolume } from '../../lighting/adapters/bakedLightVolume';
import type { TileSpan } from '../../land/domain/landRights';
import { beachTilesOf, waterStartZ, type Shore } from '../../layout/domain/shoreline';
import { BEACH_SURFACE, type WalkNetwork } from '../../crowd/domain/walkNetwork';
import {
  createExtras,
  hideExtra,
  showExtra,
  standing,
  type Extras,
} from '../../extras/domain/extras';
import { buildExtrasField, type ExtrasField } from '../../extras/adapters/extrasField';
import type { ModelGeometry } from '../../rendering/adapters/voxelMeshBuilder';
import { CANOPY_HELD, type CanopyHeld } from '../../rendering/domain/canopyFurl';
import type { DetailView } from '../../rendering/domain/levelOfDetail';
import {
  attendantsFor,
  furledBy,
  planBeachDay,
  rakedBetween,
  stepAttendant,
  type BeachDay,
  type Parasol,
} from '../domain/attendants';
import {
  carryTraces,
  createFootsteps,
  createTraces,
  flatSandOf,
  forgetFootsteps,
  rake,
  seedFor,
  trailsOf,
  tread,
  type Footsteps,
  type SandRect,
  type Trail,
  type TraceTile,
  type Traces,
  type Treaders,
} from '../domain/traces';
import { buildTracesField, type TracesField } from './tracesField';

// Five a second: often enough that nobody crosses a tile unseen, rarely enough to cost nothing.
const SAMPLE_SECONDS = 0.2;

// A longer step between samples, or the first, is a jump of the clock, a load or a quiet night sped through,
// and the traces are seeded afresh rather than trodden by people standing still for it.
const JUMP_HOURS = 0.5;

export interface BeachDayPlan {
  readonly shore: Shore | null;
  readonly span: TileSpan;
  // Sand anyone may walk over: not paved, and nothing on it but what stands on the ground.
  readonly isOpenSand: (tileX: number, tileZ: number) => boolean;
  readonly isWater: (tileX: number, tileZ: number) => boolean;
  readonly network: WalkNetwork;
  // Where the attendants set out from and go back to: see BeachDayInput.
  readonly homes: readonly number[];
  readonly parasols: readonly Parasol[];
}

export interface BeachDayWorld {
  // Of the day, 0 to 24.
  readonly hour: number;
  // The off-season's: while the resort is shut, the parasols stay furled by the clock.
  readonly closed: boolean;
  // Asked only when the traces are sampled.
  readonly people: () => readonly Treaders[];
  readonly holdCanopy: (key: string, held: CanopyHeld) => void;
}

export interface BeachDayField {
  readonly group: Group;
  readonly drawCalls: number;
  readonly triangleCount: number;
  // On an edit, which can build on the sand, pave it or move a parasol.
  replan(plan: BeachDayPlan, hour: number, holdCanopy: BeachDayWorld['holdCanopy']): void;
  advance(dt: number, scale: number, seconds: number, world: BeachDayWorld): void;
  setView(view: DetailView | null): void;
  dispose(): void;
}

export interface BeachDayFieldOptions {
  // Left out, the attendants keep their rounds unseen.
  readonly attendant?: ModelGeometry;
  readonly rake?: ModelGeometry;
  readonly lightVolume?: BakedLightVolume | null;
}

interface Planned {
  readonly traces: Traces;
  readonly field: TracesField;
  readonly day: BeachDay;
  readonly parasols: readonly Parasol[];
  readonly held: CanopyHeld[];
  readonly trails: readonly Trail[];
}

function traceTilesOf(plan: BeachDayPlan): TraceTile[] {
  return beachTilesOf(plan.shore)
    .filter(({ x, z }) => x >= plan.span.from && x < plan.span.to && plan.isOpenSand(x, z))
    .map(({ x, z }) => ({ tileX: x, tileZ: z }));
}

function planned(plan: BeachDayPlan, hour: number): Planned {
  const tiles = traceTilesOf(plan);
  const traces = createTraces(tiles);
  const rects = tiles.map((tile): SandRect =>
    flatSandOf(tile.tileX, tile.tileZ, plan.isWater, { x0: 0, z0: 0, x1: 0, z1: 0 }),
  );
  const shore = plan.shore;
  const waterZ = (tileX: number): number => (shore ? waterStartZ(shore, tileX) : 0);
  const { network, parasols, homes } = plan;
  const day = planBeachDay({ tiles, waterZ, network, parasols, homes });
  const trails = trailsOf(
    plan.parasols,
    plan.network.gates.map((gate) => plan.network.nodes[gate]!),
    (x) => waterZ(Math.floor(x / TILE_VOXELS)) * TILE_VOXELS,
  );
  seedFor(traces, hour, day.rakedAt, trails);
  const field = buildTracesField(traces, rects, BEACH_SURFACE);
  const held = plan.parasols.map((): CanopyHeld => CANOPY_HELD.clock);
  return { traces, field, day, parasols: plan.parasols, held, trails };
}

// The owned beach's and a few more for land bought later; past that, the extra attendants keep
// their rounds unseen, which the rake still does.
const SPARE_ATTENDANTS = 4;

const attendantRoom = (plan: BeachDayPlan): number =>
  attendantsFor(traceTilesOf(plan).length) + SPARE_ATTENDANTS;

export function buildBeachDayField(
  plan: BeachDayPlan,
  options: BeachDayFieldOptions,
): BeachDayField {
  const group = new Group();
  group.name = 'beach-day';
  const extras: Extras = createExtras(Array.from({ length: attendantRoom(plan) }, () => 0));
  const people: ExtrasField = buildExtrasField({
    extras,
    models: options.attendant ? [options.attendant] : [],
    lightVolume: options.lightVolume ?? null,
    ...(options.rake ? { rake: options.rake } : {}),
  });
  group.add(people.group);
  // NaN until the first sample, which seeds the traces from whatever hour it finds.
  let now = planned(plan, Number.NaN);
  group.add(now.field.group);
  let lastHour = Number.NaN;
  let sampleDue = 0;
  const at = standing();

  const placeAttendants = (hour: number): void => {
    for (let extra = 0; extra < extras.capacity; extra++) {
      if (stepAttendant(now.day, extra, hour, at)) showExtra(extras, extra, at);
      else hideExtra(extras, extra);
    }
  };

  const holdParasols = (hour: number, world: BeachDayWorld): void => {
    for (let parasol = 0; parasol < now.parasols.length; parasol++) {
      const held = world.closed ? CANOPY_HELD.clock : furledBy(now.day, parasol, hour);
      if (held === now.held[parasol]) continue;
      now.held[parasol] = held;
      world.holdCanopy(now.parasols[parasol]!.key, held);
    }
  };

  const rakeBetween = (from: number, to: number): void => {
    rakedBetween(now.day, from, to, (tile) => rake(now.traces, tile));
  };

  // Per group of people, as the world hands them over: the crowd, then the staff.
  const footsteps: Footsteps[] = [];
  const footstepsOf = (crowd: number, count: number): Footsteps => {
    let kept = footsteps[crowd];
    if (!kept || kept.x.length < count) {
      kept = createFootsteps(count);
      footsteps[crowd] = kept;
    }
    return kept;
  };

  const reseed = (hour: number): void => {
    seedFor(now.traces, hour, now.day.rakedAt, now.trails);
    for (const kept of footsteps) forgetFootsteps(kept);
  };

  // Midnight splits the rake's span in two, each within one day's hours.
  const walkOn = (hour: number, world: BeachDayWorld): void => {
    for (const [crowd, treaders] of world.people().entries()) {
      tread(now.traces, treaders, footstepsOf(crowd, treaders.count));
    }
    const wrapped = hour < lastHour;
    rakeBetween(lastHour, wrapped ? 24 : hour);
    if (wrapped) rakeBetween(-1, hour);
  };

  const sample = (hour: number, world: BeachDayWorld): void => {
    const hours = (hour - lastHour + 24) % 24;
    // Paused, nothing moved and the texture is left as it was.
    if (hours === 0) return;
    if (!(hours <= JUMP_HOURS)) reseed(hour);
    else walkOn(hour, world);
    lastHour = hour;
    now.field.write(now.traces);
  };

  return {
    group,
    get drawCalls() {
      return people.drawCalls + now.field.drawCalls;
    },
    get triangleCount() {
      return people.triangleCount + now.field.triangleCount;
    },
    replan(next, hour, holdCanopy) {
      for (const parasol of now.parasols) holdCanopy(parasol.key, CANOPY_HELD.clock);
      group.remove(now.field.group);
      now.field.dispose();
      const was = now.traces;
      now = planned(next, hour);
      carryTraces(was, now.traces);
      now.field.write(now.traces);
      group.add(now.field.group);
      lastHour = hour;
    },
    advance(dt, scale, seconds, world) {
      const { hour } = world;
      placeAttendants(hour);
      holdParasols(hour, world);
      sampleDue -= seconds;
      if (sampleDue <= 0) {
        sampleDue = SAMPLE_SECONDS;
        sample(hour, world);
      }
      people.advance(dt, scale);
    },
    setView(view) {
      people.setView(view);
    },
    dispose() {
      people.dispose();
      now.field.dispose();
      group.clear();
    },
  };
}
