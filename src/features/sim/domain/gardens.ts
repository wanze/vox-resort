import type { ModelTending } from '../../../../voxel-gen/voxelgen.ts';
import type { NodeIndex } from '../../crowd/domain/nearestNode';
import type { Placement } from '../../layout/domain/resortLayout';
import { TICKS_PER_DAY } from './simClock';
import type { Weather } from './weather';

export interface Planting {
  readonly key: string;
  readonly id: string;
  readonly tileX: number;
  readonly tileZ: number;
  readonly tilesX: number;
  readonly tilesZ: number;
  readonly work: ModelTending;
  // Paving a gardener stands on to reach it, sorted for the reason a venue's doors are.
  readonly nodes: readonly number[];
}

export interface Gardens {
  readonly plantings: readonly Planting[];
  // 1 tidy, 0 overgrown, per planting.
  readonly tidiness: Float32Array;
  readonly byKey: ReadonlyMap<string, number>;
}

// Four days untended from tidy to overgrown: a lean resort shows it within the week, and a
// gardener who skips a bed for a day is not noticed.
export const UNTIDY_PER_DAY = 0.25;

// A watering can round a bed or the shears along a length, about twenty minutes.
export const TEND_TICKS = 20;

// Lower, and the gardeners would idle while every bed sat a little shabby; higher, and they
// would walk the plot topping up beds nobody could tell apart.
export const NEEDS_TENDING = 0.8;

// Below this a bed reads as wilted and a hedge as shaggy: the drawing's line, and the advice's.
export const OVERGROWN_BELOW = 0.4;

export const UNTIDY_BELOW = 0.3;

// Tiles from a planting's edge to the paving a gardener works from; one further out than a
// venue's ring, since a bed stands back on the lawn where a door opens onto the path.
const GARDEN_REACH = 2;

// The beds dry out in the heat and drink in the rain; a hedge grows whatever the sky does.
const DRYING: { readonly [weather in Weather]: number } = {
  clear: 1,
  rain: 0.5,
  storm: 0.5,
  heatwave: 2,
};

// Out of the midday heat: watering at noon scorches the leaves, and a gardener rests then.
const GARDEN_HOURS: readonly (readonly [number, number])[] = [
  [6 * 60, 12 * 60],
  [16 * 60, 19 * 60],
];

export function inGardenHours(tickOfDay: number): boolean {
  const tick = ((tickOfDay % TICKS_PER_DAY) + TICKS_PER_DAY) % TICKS_PER_DAY;
  return GARDEN_HOURS.some(([from, to]) => tick >= from && tick < to);
}

// An overgrown bed still counts for something: the flowers are there, only untidy.
export const tendedScenery = (tidiness: number): number => 0.4 + 0.6 * tidiness;

function nodesNear(
  place: Pick<Placement, 'tileX' | 'tileZ' | 'tilesX' | 'tilesZ'>,
  paving: NodeIndex,
): readonly number[] {
  for (let reach = 1; reach <= GARDEN_REACH; reach++) {
    const found = new Set<number>();
    for (let tileX = place.tileX - reach; tileX < place.tileX + place.tilesX + reach; tileX++) {
      for (let tileZ = place.tileZ - reach; tileZ < place.tileZ + place.tilesZ + reach; tileZ++) {
        for (const node of paving.at(tileX, tileZ) ?? []) found.add(node);
      }
    }
    if (found.size > 0) return [...found].toSorted((a, b) => a - b);
  }
  return [];
}

// One out on the lawn, out of reach of the paving, grows as it likes: nobody could tend it, and a
// bed must not wilt for a reason the player cannot see.
export function plantingsOn(
  placements: readonly Placement[],
  tendedOf: (id: string) => ModelTending | null,
  paving: NodeIndex,
): Planting[] {
  const plantings: Planting[] = [];
  for (const placement of placements) {
    const work = tendedOf(placement.id);
    if (work === null) continue;
    const nodes = nodesNear(placement, paving);
    if (nodes.length === 0) continue;
    const { key, id, tileX, tileZ, tilesX, tilesZ } = placement;
    plantings.push({ key, id, tileX, tileZ, tilesX, tilesZ, work, nodes });
  }
  return plantings;
}

// By key, as dirt is carried: what stands on keeps its state, and a new planting starts tidy.
export function createGardens(
  plantings: readonly Planting[],
  previous?: ReadonlyMap<string, number>,
): Gardens {
  const tidiness = new Float32Array(plantings.length).fill(1);
  const byKey = new Map<string, number>();
  for (const [index, planting] of plantings.entries()) {
    byKey.set(planting.key, index);
    tidiness[index] = previous?.get(planting.key) ?? 1;
  }
  return { plantings, tidiness, byKey };
}

export function tidinessByKey(gardens: Gardens): ReadonlyMap<string, number> {
  return new Map(
    gardens.plantings.map((planting, index) => [planting.key, gardens.tidiness[index]!]),
  );
}

export function decay(gardens: Gardens, ticks: number, weather: Weather): void {
  const day = (UNTIDY_PER_DAY * ticks) / TICKS_PER_DAY;
  for (const [index, planting] of gardens.plantings.entries()) {
    const pace = planting.work === 'water' ? DRYING[weather] : 1;
    gardens.tidiness[index] = Math.max(0, gardens.tidiness[index]! - day * pace);
  }
}

export function tend(gardens: Gardens, index: number): void {
  if (index >= 0 && index < gardens.tidiness.length) gardens.tidiness[index] = 1;
}

// A gardener at the paving does the whole stretch in reach with the one tool: hedges are laid a
// tile at a time, and a length of them is one trim. One somebody else is on the way to is theirs.
export function tendAround(
  gardens: Gardens,
  index: number,
  node: number,
  others: (index: number) => boolean,
): void {
  const work = gardens.plantings[index]?.work;
  if (work === undefined) return;
  tend(gardens, index);
  for (const [each, planting] of gardens.plantings.entries()) {
    if (each === index || planting.work !== work || !planting.nodes.includes(node)) continue;
    if (!others(each)) tend(gardens, each);
  }
}

// Anything that is not a planting, or one out of reach, is as tidy as it gets.
export const tidinessOf = (gardens: Gardens, key: string): number =>
  gardens.tidiness[gardens.byKey.get(key) ?? -1] ?? 1;

const tilesApart = (planting: Planting, near: { readonly tileX: number; readonly tileZ: number }) =>
  Math.max(Math.abs(planting.tileX - near.tileX), Math.abs(planting.tileZ - near.tileZ));

// A tile's walk is worth this much tidiness: a bed thirty tiles off must be a third less tidy than
// the one beside a gardener to draw them over, so nobody crosses the plot for a little, and a
// corner nobody is near still comes up once it is neglected enough.
const TIDINESS_PER_TILE = 0.01;

// A gardener waters while it is cool, so a bed comes before a hedge that is about as untidy.
const WATER_FIRST = 0.05;

// Ties go to the lower index, so two runs agree.
export function untidiest(
  gardens: Gardens,
  eligible: (index: number) => boolean,
  near: { readonly tileX: number; readonly tileZ: number } | null,
): number {
  let worst = -1;
  let worstScore = Infinity;
  for (const [index, planting] of gardens.plantings.entries()) {
    const level = gardens.tidiness[index]!;
    if (level >= NEEDS_TENDING) continue;
    const walk = near ? tilesApart(planting, near) * TIDINESS_PER_TILE : 0;
    const score = level + walk - (planting.work === 'water' ? WATER_FIRST : 0);
    if (score >= worstScore || !eligible(index)) continue;
    worst = index;
    worstScore = score;
  }
  return worst;
}

export function meanTidiness(gardens: Gardens): number {
  if (gardens.tidiness.length === 0) return 1;
  return gardens.tidiness.reduce((sum, level) => sum + level, 0) / gardens.tidiness.length;
}

// The worst first, for the advice; -1 when nothing is that untidy.
export function untidiestBelow(gardens: Gardens, below: number): number {
  let worst = -1;
  let worstLevel = below;
  for (let index = 0; index < gardens.tidiness.length; index++) {
    if (gardens.tidiness[index]! >= worstLevel) continue;
    worst = index;
    worstLevel = gardens.tidiness[index]!;
  }
  return worst;
}
