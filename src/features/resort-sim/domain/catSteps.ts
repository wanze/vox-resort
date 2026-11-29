import { ON_SAND, type Pause } from '../../crowd/domain/crowd';
import { catStop, type CatLookup } from '../../wildlife/domain/petting';
import type { SimState } from './simState';

// Only on the paving, as a dog stop is: the cats keep to it.
export function catPause(
  resort: SimState,
  cats: CatLookup,
  person: number,
  node: number,
  tick: number,
): Pause | null {
  if (node === ON_SAND || !resort.router.isFree(person)) return null;
  const at = resort.crowd.crowd.network.nodes[node];
  if (!at) return null;
  return catStop({ guests: resort.guests, person, node, tick }, at.x, at.z, cats);
}
