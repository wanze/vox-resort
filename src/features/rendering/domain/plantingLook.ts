import { OVERGROWN_IDS } from '../../../../voxel-gen/runs/index.ts';
import { NEEDS_TENDING, OVERGROWN_BELOW, type Gardens } from '../../sim/domain/gardens';

// In eighths, so the hourly wilting rewrites a bed's instance a few times a week, not every hour.
const WILT_STEPS = 8;

// Fresh while a gardener would leave it alone, fully wilted once nothing is left of the tending.
export function wiltOf(tidiness: number): number {
  const wilt = Math.min(1, Math.max(0, (NEEDS_TENDING - tidiness) / NEEDS_TENDING));
  return Math.round(wilt * WILT_STEPS) / WILT_STEPS;
}

// A piece the art draws no wild look for stays as it is, however long it goes untended.
export const drawnIdOf = (id: string, tidiness: number): string =>
  tidiness < OVERGROWN_BELOW ? (OVERGROWN_IDS.get(id) ?? id) : id;

export interface GardenLook {
  // Key and wilt, for every bed.
  readonly wilts: readonly (readonly [string, number])[];
  // Key and the model to draw, for a hedge drawn as another than it is drawn now.
  readonly swaps: readonly (readonly [string, string])[];
}

// `drawnNow` is the model the world draws for a key, undefined for one it does not draw.
export function gardenLookOf(
  gardens: Pick<Gardens, 'plantings' | 'tidiness'>,
  drawnNow: (key: string) => string | undefined,
): GardenLook {
  const wilts: [string, number][] = [];
  const swaps: [string, string][] = [];
  for (const [index, planting] of gardens.plantings.entries()) {
    const tidiness = gardens.tidiness[index]!;
    if (planting.work === 'water') {
      wilts.push([planting.key, wiltOf(tidiness)]);
      continue;
    }
    const drawn = drawnIdOf(planting.id, tidiness);
    const now = drawnNow(planting.key);
    if (now !== undefined && now !== drawn) swaps.push([planting.key, drawn]);
  }
  return { wilts, swaps };
}
