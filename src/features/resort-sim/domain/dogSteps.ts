import { ON_SAND, type Pause } from '../../crowd/domain/crowd';
import { refreshDogRoster, type DogRoster } from '../../pets/domain/owners';
import { dogStop, petStop } from '../../pets/domain/stops';
import type { SimState } from './simState';

// Only on the paving: on the sand there is no node a passer-by could be a node away from.
export function dogPause(
  resort: SimState,
  roster: DogRoster,
  person: number,
  node: number,
  tick: number,
): Pause | null {
  if (node === ON_SAND || !resort.router.isFree(person)) return null;
  const { crowd } = resort.crowd;
  const at = crowd.network.nodes[node];
  if (!at) return null;
  const ask = {
    crowd,
    guests: resort.guests,
    roster: refreshDogRoster(roster, resort.guests, tick),
    person,
    node,
    tick,
  };
  return dogStop(ask) ?? petStop(ask, at.x, at.z);
}
