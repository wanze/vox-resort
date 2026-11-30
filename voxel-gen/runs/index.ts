import type { VoxelModelSource } from '../voxelgen.ts';
import { runPieceIds, runSources, type RunStyle } from './pieces.ts';
import { hedge, overgrownHedge } from './styles/hedge.ts';
import { stoneWall } from './styles/stone-wall.ts';

export const RUN_STYLES: readonly RunStyle[] = [hedge, stoneWall];

// A style and what it is drawn as once it has run wild; the wild one is never placed.
const WILD_STYLES: readonly (readonly [RunStyle, RunStyle])[] = [[hedge, overgrownHedge]];

export const RUN_MODELS: readonly VoxelModelSource[] = [
  ...RUN_STYLES,
  ...WILD_STYLES.map(([, wild]) => wild),
].flatMap(runSources);

export const RUN_IDS: readonly string[] = RUN_MODELS.map((source) => source.id);

// Piece by piece, so a corner gone wild is still a corner.
export const OVERGROWN_IDS: ReadonlyMap<string, string> = new Map(
  WILD_STYLES.flatMap(([tame, wild]) => {
    const wildIds = runPieceIds(wild);
    return runPieceIds(tame).map((id, index) => [id, wildIds[index]!] as const);
  }),
);
