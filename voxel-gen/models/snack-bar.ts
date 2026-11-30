// The isometric preview camera sits in the +z/-x octant, so detail lives on those faces.
import { defineModel, type VoxelBuilder } from '../voxelgen.ts';

const ON_BASE = 3;
const COUNTER = { x: 4, x1: 27, y1: 8, z: 10, z1: 12 } as const;
const QUEUE = [0, 1, 2, 3].map((place) => COUNTER.x + 3 + place * 6);
// The fryer's pipe, through the flat roof behind the sign.
const ROOF = 16;
const FLUE = { x: 24, z: 4, side: 2, cap: ROOF + 4 } as const;

export default defineModel({
  id: 'snack-bar',
  label: 'Snack Bar',
  category: 'amenities',
  sound: 'snack',
  tiles: { x: 2, z: 1 },
  smoke: [
    { x: FLUE.x + FLUE.side / 2, y: FLUE.cap + 1, z: FLUE.z + FLUE.side / 2, kind: 'kitchen' },
  ],
  venue: {
    role: 'food',
    sign: 'snack',
    names: [
      'The Hungry Gull',
      'Snack Shack',
      'Beach Bites',
      'The Salty Snack',
      'Panino Point',
      'Crispy Cove',
      'The Little Bite',
      'Pita Pier',
      'The Sun Snack',
      'Souvlaki Stop',
      'Fritto Misto',
      'The Lunch Box',
    ],
    satisfies: [{ need: 'hunger', amount: 0.6 }],
    capacity: 10,
    dwellSeconds: { min: 300, max: 720 },
    price: 3,
    spots: [
      ...QUEUE.map((x) => ({ x, y: ON_BASE, z: COUNTER.z1 + 2, facing: 2 as const })),
      { x: COUNTER.x1 + 2, y: ON_BASE, z: COUNTER.z + 1, facing: 0, for: 'crew', act: 'serve' },
    ],
    doors: [{ x: 15, z: 12, facing: 0 }],
    litter: 0.05,
  },
  build: (b: VoxelBuilder) => {
    const set = b.set.bind(b);
    const box = b.box.bind(b);

    const C = {
      base: 0xcdb98f,
      baseDark: 0xb5a274,
      wall: 0xf0ead9,
      wallShade: 0xdcd4c0,
      roof: 0x7c5236,
      counter: 0x8a5a34,
      counterTop: 0xa9743f,
      awningA: 0xe0473f,
      awningB: 0xf0ead9,
      crate: 0xcaa25a,
      bottle: 0x4bbcd6,
      window: 0x9fd0dc,
      sign: 0xe8e2d2,
      signFrame: 0x5a3f26,
      flue: 0x474d57,
      flueCap: 0x31363d,
    };

    const NX = 31;
    const NZ = 15;

    box(0, NX, 0, ON_BASE - 1, 0, NZ, C.base);
    for (let x = 0; x <= NX; x++) {
      set(x, 2, 0, C.baseDark);
      set(x, 2, NZ, C.baseDark);
    }
    for (let z = 0; z <= NZ; z++) {
      set(0, 2, z, C.baseDark);
      set(NX, 2, z, C.baseDark);
    }

    box(3, 28, 3, 14, 2, 9, C.wall);
    for (let x = 3; x <= 28; x++) box(x, x, 3, 14, 2, 2, C.wallShade);
    box(7, 24, 8, 12, 9, 9, C.wallShade);
    box(3, 3, 8, 11, 4, 7, C.window);

    box(2, 29, 15, ROOF, 1, 11, C.roof);
    const flue = FLUE.side - 1;
    box(FLUE.x, FLUE.x + flue, ROOF + 1, FLUE.cap - 1, FLUE.z, FLUE.z + flue, C.flue);
    box(FLUE.x, FLUE.x + flue, FLUE.cap, FLUE.cap, FLUE.z, FLUE.z + flue, C.flueCap);

    box(COUNTER.x, COUNTER.x1, ON_BASE, COUNTER.y1 - 1, COUNTER.z, COUNTER.z1, C.counter);
    box(COUNTER.x, COUNTER.x1, COUNTER.y1, COUNTER.y1, COUNTER.z, COUNTER.z1, C.counterTop);

    // Hung high so the serving side stays open.
    for (let x = 2; x <= 29; x++) box(x, x, 15, 15, 10, 14, x % 2 === 0 ? C.awningA : C.awningB);
    for (let x = 2; x <= 29; x++) set(x, 14, 14, x % 2 === 0 ? C.awningA : C.awningB);

    box(5, 9, 9, 11, 10, 11, C.crate);
    for (const x of [5, 7, 9]) set(x, 12, 11, C.bottle);
    box(22, 26, 9, 10, 10, 11, C.crate);

    box(12, 19, 15, 18, 9, 9, C.signFrame);
    box(13, 18, 16, 17, 9, 9, C.sign);
  },
});
