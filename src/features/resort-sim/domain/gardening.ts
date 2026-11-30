import { sceneryOf } from '../../catalog/domain/objectTypes';
import { decay, tidinessOf } from '../../sim/domain/gardens';
import { sceneryFieldFor, sceneryItemsOf } from '../../sim/domain/scenery';
import type { Weather } from '../../sim/domain/weather';
import { TICKS_PER_HOUR } from './simNow';
import type { SimState } from './simState';

type Gardened = Pick<SimState, 'gardens' | 'scenery' | 'sceneryPlacements' | 'plan'>;

// The whole field, not the tiles around a bed: a spread over the plot's dressing is cheap next to
// an hour of the sim, and a patched field could drift from the one an edit builds.
export function spreadScenery(resort: Gardened): void {
  const { gardens } = resort;
  resort.scenery = sceneryFieldFor(
    sceneryItemsOf(resort.sceneryPlacements, sceneryOf, (key) => tidinessOf(gardens, key)),
    resort.plan.tilesX,
    resort.plan.tilesZ,
  );
}

// On the hour: the beds wilt by the hour's weather, and the guests see it as they pass.
export function growTheGardens(resort: Gardened, weather: Weather): void {
  if (resort.gardens.plantings.length === 0) return;
  decay(resort.gardens, TICKS_PER_HOUR, weather);
  spreadScenery(resort);
}
