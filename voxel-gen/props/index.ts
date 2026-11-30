// Kept out of OBJECT_TYPES, as the litter is: a ball, a wheelchair, an umbrella, a bag, a bird, a
// dog, a cat, a staff member's tool or an extra and what they push has no footprint and must never
// be offered on the palette or placed by the generator.

import type { VoxelModelSource } from '../voxelgen.ts';
import beach_attendant from '../people/attendant.ts';
import courier from '../people/courier.ts';
import { CREW_SOURCES } from '../people/crew.ts';
import ball_basket from './ball-basket.ts';
import ball_golf from './ball-golf.ts';
import ball_tennis from './ball-tennis.ts';
import ball_volley from './ball-volley.ts';
import { BACKPACK_SOURCES } from './backpack.ts';
import beach_rake from './beach-rake.ts';
import { CAT_SOURCES } from './cat.ts';
import { DOG_SOURCES, LEAD_SOURCE } from './dog.ts';
import { GULL_SOURCES } from './gull.ts';
import { HAND_TRUCK_SOURCES } from './hand-truck.ts';
import { LINEN_TROLLEY_SOURCES } from './linen-trolley.ts';
import { LUGGAGE_CART_SOURCES } from './luggage-cart.ts';
import { PIGEON_SOURCES } from './pigeon.ts';
import { SANDCASTLE_SOURCES } from './sandcastle.ts';
import { SUITCASE_SOURCES } from './suitcase.ts';
import { TOOL_SOURCES } from './tools.ts';
import { UMBRELLA_SOURCES } from './umbrella.ts';
import wheelchair from './wheelchair.ts';

export const PROP_SOURCES: readonly VoxelModelSource[] = [
  ball_tennis,
  ball_volley,
  ball_basket,
  ball_golf,
  wheelchair,
  ...SANDCASTLE_SOURCES,
  ...UMBRELLA_SOURCES,
  ...SUITCASE_SOURCES,
  ...BACKPACK_SOURCES,
  ...LUGGAGE_CART_SOURCES,
  ...GULL_SOURCES,
  ...PIGEON_SOURCES,
  ...DOG_SOURCES,
  LEAD_SOURCE,
  ...CAT_SOURCES,
  ...TOOL_SOURCES,
  beach_rake,
  beach_attendant,
  ...LINEN_TROLLEY_SOURCES,
  ...HAND_TRUCK_SOURCES,
  courier,
  ...CREW_SOURCES,
];
