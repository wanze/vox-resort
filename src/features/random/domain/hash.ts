// Mixed rather than taken modulo, so neighbouring inputs do not get neighbouring hashes.
export function mix(value: number): number {
  let hash = Math.imul(value ^ (value >>> 16), 0x85eb_ca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2_ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

// A grid cell's slot in a hash table of a power-of-two size. Cells share a slot now and then.
export const cellSlot = (cellX: number, cellZ: number, size: number): number =>
  (Math.imul(cellX, 73_856_093) ^ Math.imul(cellZ, 19_349_663)) & (size - 1);

export const unitOf = (hash: number): number => hash / 4_294_967_296;

// The index is spread by the golden ratio before the seed goes in, so neighbouring
// indices of one seed land far apart.
export const unitAt = (seed: number, index: number): number =>
  unitOf(mix(Math.imul(index + 1, 0x9e37_79b1) ^ seed));

// A crowd stop's dice: who, at which node, on which tick, so a replay rolls them the same.
export const unitOfStop = (salt: number, person: number, node: number, tick: number): number =>
  unitOf(mix(Math.imul(person + 1, salt) ^ mix(Math.imul(node + 1, 0x9e37_79b1) ^ tick)));

// Signed, as both callers always had it: an unsigned salt would reroll every style and taste.
export function fnv(text: string): number {
  let hash = 2166136261;
  for (let at = 0; at < text.length; at++) hash = Math.imul(hash ^ text.charCodeAt(at), 16777619);
  return hash | 0;
}
