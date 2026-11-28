import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import type { WalkNetwork } from '../../crowd/domain/walkNetwork';
import { BEACH_SURFACE } from '../../crowd/domain/walkNetwork';
import type { TileSpan } from '../../land/domain/landRights';
import type { Standing } from '../../guest-view/domain/sightLine';
import { rotatePoint } from '../../layout/domain/rotation';
import { beachTilesOf, waterStartZ, waterTilesOf, type Shore } from '../../layout/domain/shoreline';
import { SEA_LEVEL } from '../../rendering/domain/terrainSurface';
import type { Venue } from '../../sim/domain/venues';

// Tiles from a food or drink venue's edge that pigeons work.
export const FOOD_REACH = 3;

// Tiles out from the waterline a gull circles over: further out it would be off the screen.
export const SEA_REACH = 6;

export const LITTER_PULL = 2;

// Voxels off a ground spot a bird stands, so a flock on one tile does not stack.
const GROUND_SCATTER = 6;

export interface SpotTile {
  readonly tileX: number;
  readonly tileZ: number;
  readonly y: number;
  // Where on the tile, when not its centre.
  readonly x?: number;
  readonly z?: number;
}

// One a tile, each weighted 1 plus what litter lies on it.
export interface Spots {
  readonly count: number;
  // Voxels round a spot a bird may stand: none on a ridge.
  readonly scatter: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly weight: Float32Array;
  readonly index: ReadonlyMap<number, number>;
  total: number;
}

const tileKey = (tileX: number, tileZ: number): number => tileZ * 65_536 + tileX;

export function spotsOf(tiles: readonly SpotTile[], scatter = GROUND_SCATTER): Spots {
  const count = tiles.length;
  const spots: Spots = {
    count,
    scatter,
    x: new Float32Array(count),
    y: new Float32Array(count),
    z: new Float32Array(count),
    weight: new Float32Array(count).fill(1),
    index: new Map(tiles.map((tile, spot) => [tileKey(tile.tileX, tile.tileZ), spot])),
    total: count,
  };
  tiles.forEach((tile, spot) => {
    spots.x[spot] = tile.x ?? (tile.tileX + 0.5) * TILE_VOXELS;
    spots.y[spot] = tile.y;
    spots.z[spot] = tile.z ?? (tile.tileZ + 0.5) * TILE_VOXELS;
  });
  return spots;
}

export const NO_SPOTS: Spots = spotsOf([]);

export const spotAt = (spots: Spots, x: number, z: number): number =>
  spots.index.get(tileKey(Math.floor(x / TILE_VOXELS), Math.floor(z / TILE_VOXELS))) ?? -1;

const inSpan = (span: TileSpan, tileX: number): boolean => tileX >= span.from && tileX < span.to;

// Free is the caller's: a tile under a building or a boardwalk is no place to stand.
export function beachSpots(
  shore: Shore | null,
  span: TileSpan,
  free: (tileX: number, tileZ: number) => boolean,
): Spots {
  return spotsOf(
    beachTilesOf(shore)
      .filter((tile) => inSpan(span, tile.x) && free(tile.x, tile.z))
      .map((tile) => ({ tileX: tile.x, tileZ: tile.z, y: BEACH_SURFACE })),
  );
}

export function seaSpots(shore: Shore | null, span: TileSpan): Spots {
  if (!shore) return NO_SPOTS;
  return spotsOf(
    waterTilesOf(shore)
      .filter((tile) => inSpan(span, tile.x) && tile.z < waterStartZ(shore, tile.x) + SEA_REACH)
      .map((tile) => ({ tileX: tile.x, tileZ: tile.z, y: SEA_LEVEL })),
  );
}

const feeds = (venue: Venue): boolean =>
  venue.satisfies.some((relief) => relief.need === 'hunger' || relief.need === 'thirst');

// Chebyshev distance to the venue's footprint, so a long café has pigeons along all of it.
function reachOf(venue: Venue, tileX: number, tileZ: number): number {
  const dx = Math.max(venue.tileX - tileX, 0, tileX - (venue.tileX + venue.tilesX - 1));
  const dz = Math.max(venue.tileZ - tileZ, 0, tileZ - (venue.tileZ + venue.tilesZ - 1));
  return Math.max(dx, dz);
}

// One spot per paved tile: a tile's several nodes would only weight it more.
export function plazaSpots(network: WalkNetwork, venues: readonly Venue[]): Spots {
  const feeding = venues.filter(feeds);
  const seen = new Set<number>();
  const tiles: SpotTile[] = [];
  for (const node of network.nodes) {
    const key = tileKey(node.tileX, node.tileZ);
    if (seen.has(key)) continue;
    if (!feeding.some((venue) => reachOf(venue, node.tileX, node.tileZ) <= FOOD_REACH)) continue;
    seen.add(key);
    tiles.push({ tileX: node.tileX, tileZ: node.tileZ, y: node.y });
  }
  return spotsOf(tiles);
}

function perchTiles(placed: Standing, perches: readonly number[]): SpotTile[] {
  const turned = placed.rotation % 2 === 1;
  const width = turned ? placed.depth : placed.width;
  const depth = turned ? placed.width : placed.depth;
  const tiles: SpotTile[] = [];
  for (let at = 0; at < perches.length; at += 3) {
    const point = { x: perches[at]!, z: perches[at + 2]! };
    const off = rotatePoint(point, width, depth, placed.rotation);
    const x = placed.x + off.x;
    const z = placed.z + off.z;
    const tileX = Math.floor(x / TILE_VOXELS);
    const tileZ = Math.floor(z / TILE_VOXELS);
    tiles.push({ tileX, tileZ, y: placed.y + perches[at + 1]!, x, z });
  }
  return tiles;
}

// `perchesOf` answers a model's perches by id, undefined for a model birds keep off.
export function roofSpots(
  standing: readonly Standing[],
  perchesOf: (id: string) => readonly number[] | undefined,
): Spots {
  const tiles = standing.flatMap((placed) => {
    const perches = perchesOf(placed.id);
    return perches ? perchTiles(placed, perches) : [];
  });
  return spotsOf(tiles, 0);
}

export function attract(
  spots: Spots,
  pieces: readonly { readonly x: number; readonly z: number }[],
): void {
  spots.weight.fill(1);
  spots.total = spots.count;
  for (const piece of pieces) {
    const spot = spotAt(spots, piece.x, piece.z);
    if (spot < 0) continue;
    spots.weight[spot]! += LITTER_PULL;
    spots.total += LITTER_PULL;
  }
}

const isNear = (spots: Spots, spot: number, x: number, z: number, reach: number): boolean =>
  (spots.x[spot]! - x) ** 2 + (spots.z[spot]! - z) ** 2 <= reach * reach;

export interface Near {
  readonly x: number;
  readonly z: number;
  readonly reach: number;
}

// Weighted among the spots within reach of x, z, or among all of them if none is: a bird
// lands where it already is, not across the plot.
export function pickSpotNear(spots: Spots, near: Near, unit: number): number {
  const spot = pickSpotWithin(spots, near, unit);
  return spot < 0 ? pickSpot(spots, unit) : spot;
}

// -1 when no spot is within reach.
export function pickSpotWithin(spots: Spots, near: Near, unit: number): number {
  const { x, z, reach } = near;
  let total = 0;
  for (let spot = 0; spot < spots.count; spot++) {
    if (isNear(spots, spot, x, z, reach)) total += spots.weight[spot]!;
  }
  if (total === 0) return -1;
  let left = unit * total;
  let last = -1;
  for (let spot = 0; spot < spots.count; spot++) {
    if (!isNear(spots, spot, x, z, reach)) continue;
    last = spot;
    left -= spots.weight[spot]!;
    if (left < 0) return spot;
  }
  return last;
}

// Unit in [0, 1); linear, since a bird picks a spot only every few seconds.
export function pickSpot(spots: Spots, unit: number): number {
  if (spots.count === 0) return -1;
  let left = unit * spots.total;
  for (let spot = 0; spot < spots.count; spot++) {
    left -= spots.weight[spot]!;
    if (left < 0) return spot;
  }
  return spots.count - 1;
}
