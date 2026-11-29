import type { ModelDoor } from '../../../../voxel-gen/voxelgen.ts';
import { depotOf, objectTypeById } from '../../catalog/domain/objectTypes';
import { placedDoors } from '../../layout/domain/doorStep';
import type { Placement } from '../../layout/domain/resortLayout';

export interface Depot {
  readonly key: string;
  readonly tileX: number;
  readonly tileZ: number;
  readonly tilesX: number;
  readonly tilesZ: number;
  readonly x: number;
  readonly z: number;
  readonly doors: readonly ModelDoor[];
}

// Kept apart from venues so a bored guest is never sent in to where the staff keep the mops.
export function depotsOn(placements: readonly Placement[]): readonly Depot[] {
  const depots: Depot[] = [];
  for (const placement of placements) {
    const depot = depotOf(placement.id);
    if (!depot) continue;
    const { model } = objectTypeById(placement.id);
    depots.push({
      key: placement.key,
      tileX: placement.tileX,
      tileZ: placement.tileZ,
      tilesX: placement.tilesX,
      tilesZ: placement.tilesZ,
      x: placement.x + placement.width / 2,
      z: placement.z + placement.depth / 2,
      doors: placedDoors(placement, depot.doors, model.width, model.depth),
    });
  }
  return depots;
}

// Dealt in turn so a shift does not all walk out of one door. -1 with no depot to clock on at.
export function depotForShift(turn: number, depots: number): number {
  return depots > 0 ? turn % depots : -1;
}
