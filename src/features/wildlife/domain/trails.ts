import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { nearestNodeTo, type NodeIndex } from '../../crowd/domain/nearestNode';
import type { WalkNetwork, WalkNode } from '../../crowd/domain/walkNetwork';
import { hopsFrom } from '../../overlays/domain/reach';

export interface Gate {
  readonly x: number;
  readonly z: number;
}

// The paths in and out of the resort as a cat uses them: it comes in and slips out only at a gate,
// so nobody sees one appear on, or vanish from, the middle of a square.
export interface Trails {
  readonly network: WalkNetwork;
  readonly index: NodeIndex;
  // Steps along the paths to the nearest gate, -1 for a node no gate reaches.
  readonly hops: Int32Array;
  readonly gates: readonly number[];
}

// Null with no gate, or none on the paths.
export function trailsTo(
  network: WalkNetwork,
  index: NodeIndex,
  gates: readonly Gate[],
): Trails | null {
  if (gates.length === 0 || network.nodes.length === 0) return null;
  const nodes = new Set<number>();
  for (const gate of gates) {
    const node = nearestNodeTo(network, index, gate.x, gate.z, TILE_VOXELS);
    if (node >= 0) nodes.add(node);
  }
  if (nodes.size === 0) return null;
  const sorted = [...nodes].toSorted((a, b) => a - b);
  const hops = hopsFrom(
    network,
    sorted.map((node) => ({ node, hops: 0 })),
  );
  return { network, index, hops, gates: sorted };
}

export const nodeOf = (trails: Trails, node: number): WalkNode => trails.network.nodes[node]!;

// The path node nearest (x, z) that some gate reaches, -1 for none.
export function trailNear(trails: Trails, x: number, z: number): number {
  const node = nearestNodeTo(trails.network, trails.index, x, z, TILE_VOXELS);
  return node >= 0 && trails.hops[node]! >= 0 ? node : -1;
}

// One step nearer a gate, -1 once at one. `pick` in [0, 1) chooses among equals.
export function towardGate(trails: Trails, node: number, pick: number): number {
  return neighbourBy(trails, node, trails.hops[node]! - 1, pick);
}

// One step further from the gates, -1 at the end of a path.
export function awayFromGate(trails: Trails, node: number, pick: number): number {
  return neighbourBy(trails, node, trails.hops[node]! + 1, pick);
}

function neighbourBy(trails: Trails, node: number, hops: number, pick: number): number {
  if (hops < 0) return -1;
  const { exits } = nodeOf(trails, node);
  let matching = 0;
  for (const edge of exits) if (trails.hops[trails.network.edges[edge]!.to] === hops) matching++;
  let chosen = Math.floor(pick * matching);
  for (const edge of exits) {
    const to = trails.network.edges[edge]!.to;
    if (trails.hops[to] !== hops) continue;
    if (chosen-- === 0) return to;
  }
  return -1;
}
