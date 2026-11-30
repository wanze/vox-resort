import { LINEN_LEVELS } from '../../../../voxel-gen/props/linen-trolley.ts';
import type { StaffTask } from '../../sim/domain/staffRouter';

// Where a trolley is left while its cleaner is inside: beside the door, along the front.
export interface DoorSpot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
}

export interface ParkedTrolley {
  x: number;
  y: number;
  z: number;
  heading: number;
  // The stack, which is the linen trolley model drawn.
  model: number;
}

// Per lodging and per depot, null where it has no door on the paving.
export interface TrolleyDoors {
  readonly lodgings: readonly (DoorSpot | null)[];
  readonly depots: readonly (DoorSpot | null)[];
}

const NONE = -1;

const pushes = (task: Readonly<StaffTask>): boolean =>
  task.kind === 'room' || task.kind === 'restock';

// Spells left in the cart, which is the towels stacked on it.
const stackOf = (load: number): number => Math.max(0, Math.min(LINEN_LEVELS, Math.floor(load)));

// The stack a cleaner pushes, or -1: a sweep or a venue is the broom's, and inside, it is parked.
export function trolleyOf(task: Readonly<StaffTask>): number {
  return pushes(task) && !task.working ? stackOf(task.load) : NONE;
}

// Turned along the front, so the trolley stands beside the doorway rather than in it.
export function doorSpotOf(
  door: { readonly x: number; readonly y: number; readonly z: number },
  middle: { readonly x: number; readonly z: number },
): DoorSpot {
  const inwards = Math.atan2(middle.x - door.x, middle.z - door.z);
  return { x: door.x, y: door.y, z: door.z, heading: inwards + Math.PI / 2 };
}

function doorOf(task: Readonly<StaffTask>, doors: TrolleyDoors): DoorSpot | null {
  if (!pushes(task) || !task.working) return null;
  if (task.kind === 'room') return doors.lodgings[task.lodging] ?? null;
  return doors.depots[task.depot] ?? null;
}

// What the staff field reads each frame: who pushes which stack, and what stands at a door.
export interface Trolleys {
  pushed: Int8Array;
  readonly parked: ParkedTrolley[];
  // Kept so a frame reuses the objects it parked last frame.
  readonly pool: ParkedTrolley[];
}

export const createTrolleys = (workers: number): Trolleys => ({
  pushed: new Int8Array(workers).fill(NONE),
  parked: [],
  pool: [],
});

export function clearTrolleys(trolleys: Trolleys, workers: number): void {
  if (trolleys.pushed.length < workers) trolleys.pushed = new Int8Array(workers);
  trolleys.pushed.fill(NONE);
  trolleys.parked.length = 0;
}

export function readTrolley(
  trolleys: Trolleys,
  worker: number,
  task: Readonly<StaffTask>,
  doors: TrolleyDoors,
): void {
  trolleys.pushed[worker] = trolleyOf(task);
  const door = doorOf(task, doors);
  if (!door) return;
  const slot = trolleys.parked.length;
  const parked = trolleys.pool[slot] ?? { x: 0, y: 0, z: 0, heading: 0, model: 0 };
  trolleys.pool[slot] = parked;
  parked.x = door.x;
  parked.y = door.y;
  parked.z = door.z;
  parked.heading = door.heading;
  parked.model = stackOf(task.load);
  trolleys.parked.push(parked);
}

export const pushedBy = (trolleys: Trolleys, worker: number): number =>
  trolleys.pushed[worker] ?? NONE;
