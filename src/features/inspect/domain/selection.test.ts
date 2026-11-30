import { describe, expect, it } from 'vitest';
import { priceOf } from '../../catalog/domain/prices';
import { GUEST_NEEDS, TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import {
  createCrowd,
  holdAt,
  isRoaming,
  RESTING,
  restingOn,
  stepCrowd,
  type Crowd,
} from '../../crowd/domain/crowd';
import type { SeatSpot } from '../../crowd/domain/seating';
import { walkingSurface, walkNetworkFor, type PavedTile } from '../../crowd/domain/walkNetwork';
import { createGuests, fullNameOf, type Guests } from '../../guests/domain/guests';
import { NO_HOME, type Home } from '../../guests/domain/homes';
import { shoreFor } from '../../layout/domain/shoreline';
import type { Placement } from '../../layout/domain/resortLayout';
import { createHappiness } from '../../sim/domain/happiness';
import { createNeeds, type Needs } from '../../sim/domain/needs';
import { createThoughts, think } from '../../sim/domain/thoughts';
import { venuesOn, type Venue } from '../../sim/domain/venues';
import {
  activityLine,
  checkedOutView,
  errandOf,
  guestStillHere,
  guestView,
  isStaying,
  namesPlacement,
  personOf,
  placeView,
  placeWording,
  sendOffers,
  staffLine,
  staffView,
  workerOf,
  type Errand,
  type GuestSpot,
  type InspectTarget,
} from './selection';

describe('what a selection names', () => {
  const nothing: InspectTarget = null;

  it('reads the person out of a guest, and nobody out of anything else', () => {
    expect(personOf({ person: 0 })).toBe(0);
    expect(personOf({ person: 41 })).toBe(41);
    expect(personOf({ key: 'bungalow#0' })).toBeNull();
    expect(personOf(nothing)).toBeNull();
  });

  it('reads the worker out of a member of staff, and nobody out of a guest', () => {
    expect(workerOf({ worker: 3 })).toBe(3);
    expect(workerOf({ person: 3 })).toBeNull();
    expect(personOf({ worker: 3 })).toBeNull();
  });

  it('matches a placement by its key alone', () => {
    expect(namesPlacement({ key: 'bungalow#0' }, 'bungalow#0')).toBe(true);
    expect(namesPlacement({ key: 'bungalow#0' }, 'bungalow#1')).toBe(false);
    expect(namesPlacement({ person: 0 }, 'bungalow#0')).toBe(false);
    expect(namesPlacement(nothing, 'bungalow#0')).toBe(false);
  });
});

const home = (key: string, id: string, beds: number): Home => ({ key, id, label: id, beds });

const HOMES: readonly Home[] = [home('hotel#0', 'hotel', 40), home('bungalow#0', 'bungalow', 4)];

const guestsOf = (count = 80): Guests =>
  createGuests({ count, homes: HOMES, variants: 4, childVariant: 3, seed: 5 });

const needsOf = (guests: Guests, level: number | null = null, person = 0): Needs => {
  const needs = createNeeds(guests, 7);
  if (level !== null) for (const need of GUEST_NEEDS) needs.level[need][person] = level;
  return needs;
};

const HERE: GuestSpot = { x: 0, z: 0 };

const NO_VENUES: readonly Venue[] = [];

const doorOf = (venue: Venue): GuestSpot => ({ x: venue.x, z: venue.z });

const at = (key: string, id: string, tileX = 3, tileZ = 7): Placement => ({
  key,
  id,
  tileX,
  tileZ,
  tilesX: 1,
  tilesZ: 1,
  rotation: 0,
  x: tileX * TILE_VOXELS,
  z: tileZ * TILE_VOXELS,
  y: 0,
  width: TILE_VOXELS,
  depth: TILE_VOXELS,
});

const moodOf = (guests: Guests) => createHappiness(guests.count);

describe('guestView', () => {
  it('says in words how much the guest expects', () => {
    const guests = guestsOf();
    const happiness = moodOf(guests);
    happiness.expects[0] = 0.6;
    const view = (person: number) =>
      guestView({
        guests,
        needs: needsOf(guests),
        happiness,
        venues: NO_VENUES,
        person,
        day: 0,
        at: HERE,
        thought: null,
      });
    expect(view(0).expects).toBe('demanding');
    expect(view(1).expects).toBe('easy-going');
  });

  it('names the tour operator of a booked party, and none for a party that booked itself', () => {
    const guests = guestsOf();
    const view = (operator: string | null) =>
      guestView({
        guests,
        needs: needsOf(guests),
        happiness: moodOf(guests),
        venues: NO_VENUES,
        person: 0,
        day: 0,
        at: HERE,
        thought: null,
        operator,
      });
    expect(view('Sunshine Tours').operator).toBe('Sunshine Tours');
    expect(view(null)).not.toHaveProperty('operator');
  });

  it('names the guest and lists their whole party, themselves included, in party order', () => {
    const guests = guestsOf();
    const person = Array.from({ length: guests.count }, (_, i) => i).find(
      (i) => guests.parties[guests.party[i]!]!.members.length > 2,
    )!;
    const view = guestView({
      guests,
      needs: needsOf(guests),
      happiness: moodOf(guests),
      venues: NO_VENUES,
      person,
      day: 0,
      at: HERE,
      thought: null,
    });
    const party = guests.parties[guests.party[person]!]!;
    expect(view.kind).toBe('guest');
    expect(view.name).toBe(fullNameOf(guests, person));
    expect(view.family).toBe(party.family);
    expect(view.partyKind).toBe(party.kind);
    expect(view.members.map((member) => member.person)).toEqual(party.members);
    expect(view.members.map((member) => member.person)).toContain(person);
    for (const member of view.members) {
      expect(member.name).toBe(fullNameOf(guests, member.person));
      expect(member.child).toBe(guests.child[member.person] === 1);
    }
  });

  it('gives a guest with nowhere to sleep no home', () => {
    const guests = guestsOf();
    const homeless = guests.home.indexOf(NO_HOME);
    expect(homeless, 'everybody had a bed').toBeGreaterThanOrEqual(0);
    const needs = needsOf(guests);
    expect(
      guestView({
        guests,
        needs,
        happiness: moodOf(guests),
        venues: NO_VENUES,
        person: homeless,
        day: 0,
        at: HERE,
        thought: null,
      }).home,
    ).toBeNull();
    const housed = guests.home.findIndex((index) => index !== NO_HOME);
    const view = guestView({
      guests,
      needs,
      happiness: moodOf(guests),
      venues: NO_VENUES,
      person: housed,
      day: 0,
      at: HERE,
      thought: null,
    });
    expect(view.home).toEqual({
      key: guests.homes[guests.home[housed]!]!.key,
      label: guests.homes[guests.home[housed]!]!.label,
    });
  });

  it('counts the nights left from the day it is, past zero once the stay is over', () => {
    const guests = guestsOf();
    const needs = needsOf(guests);
    const view = (day: number) =>
      guestView({
        guests,
        needs,
        happiness: moodOf(guests),
        venues: NO_VENUES,
        person: 0,
        day,
        at: HERE,
        thought: null,
      });
    const { arrivedOn, nights } = view(0);
    expect(view(0).nightsLeft).toBe(arrivedOn + nights);
    expect(view(4).nightsLeft).toBe(arrivedOn + nights - 4);
    expect(view(arrivedOn + nights + 2).nightsLeft).toBe(-2);
  });

  it('says whether the guest was welcomed this stay', () => {
    const guests = guestsOf();
    const needs = needsOf(guests);
    const thoughts = createThoughts(guests.count);
    think(thoughts, 2, 'welcomed', 'Welcome meeting', 10);
    const view = (person: number) =>
      guestView({
        guests,
        needs,
        happiness: moodOf(guests),
        venues: NO_VENUES,
        person,
        day: 0,
        at: HERE,
        thought: null,
        thoughts,
      });
    expect(view(2).welcomed).toBe(true);
    expect(view(3).welcomed).toBe(false);
    expect(
      guestView({
        guests,
        needs,
        happiness: moodOf(guests),
        venues: NO_VENUES,
        person: 2,
        day: 0,
        at: HERE,
        thought: null,
      }).welcomed,
    ).toBe(false);
  });

  it('carries all five need levels, in the order the HUD lists them', () => {
    const guests = guestsOf();
    const needs = needsOf(guests);
    const view = guestView({
      guests,
      needs,
      happiness: moodOf(guests),
      venues: NO_VENUES,
      person: 3,
      day: 0,
      at: HERE,
      thought: null,
    });
    expect(view.needs.map((entry) => entry.need)).toEqual([...GUEST_NEEDS]);
    for (const entry of view.needs) {
      expect(entry.level).toBeCloseTo(needs.level[entry.need][3]!, 5);
    }
  });

  it('wants nothing from a guest who has everything', () => {
    const guests = guestsOf();
    const bakery = venuesOn([at('bakery#0', 'bakery')]);
    expect(
      guestView({
        guests,
        needs: needsOf(guests, 1, 3),
        happiness: moodOf(guests),
        venues: bakery,
        person: 3,
        day: 0,
        at: HERE,
        thought: null,
      }).wants,
    ).toBeNull();
  });

  it('names the bakery for a hungry guest, and nowhere when none is standing', () => {
    const guests = guestsOf();
    const needs = needsOf(guests, 0, 3);
    const bakery = venuesOn([at('bakery#0', 'bakery')]);
    expect(
      guestView({
        guests,
        needs,
        happiness: moodOf(guests),
        venues: bakery,
        person: 3,
        day: 0,
        at: HERE,
        thought: null,
      }).wants,
    ).toEqual({
      need: 'hunger',
      label: 'Bakery',
    });
    expect(
      guestView({
        guests,
        needs,
        happiness: moodOf(guests),
        venues: NO_VENUES,
        person: 3,
        day: 0,
        at: HERE,
        thought: null,
      }).wants,
    ).toBeNull();
  });

  it('chooses from where the guest is standing, not from the corner of the plot', () => {
    const guests = guestsOf();
    const needs = needsOf(guests, 0, 3);
    const venues = venuesOn([
      at('bakery#0', 'bakery', 1, 1),
      at('restaurant#0', 'restaurant', 90, 1),
    ]);
    expect(
      guestView({
        guests,
        needs,
        happiness: moodOf(guests),
        venues,
        person: 3,
        day: 0,
        at: doorOf(venues[0]!),
        thought: null,
      }).wants?.label,
    ).toBe('Bakery');
    expect(
      guestView({
        guests,
        needs,
        happiness: moodOf(guests),
        venues,
        person: 3,
        day: 0,
        at: doorOf(venues[1]!),
        thought: null,
      }).wants?.label,
    ).toBe('Restaurant');
  });

  it('carries what the guest last thought, and nothing for a guest who has thought nothing', () => {
    const guests = guestsOf();
    const needs = needsOf(guests);
    const thought = { kind: 'queue-too-long', subject: 'Bakery' } as const;
    expect(
      guestView({
        guests,
        needs,
        happiness: moodOf(guests),
        venues: NO_VENUES,
        person: 3,
        day: 0,
        at: HERE,
        thought,
      }).thought,
    ).toEqual(thought);
    expect(
      guestView({
        guests,
        needs,
        happiness: moodOf(guests),
        venues: NO_VENUES,
        person: 3,
        day: 0,
        at: HERE,
        thought: null,
      }).thought,
    ).toBeNull();
  });
});

describe('a guest who checked out', () => {
  const viewOf = (guests: Guests, person: number) =>
    guestView({
      guests,
      needs: needsOf(guests),
      happiness: moodOf(guests),
      venues: NO_VENUES,
      person,
      day: 0,
      at: HERE,
      thought: null,
    });

  it('stays only while present in the party they were picked in', () => {
    const guests = guestsOf();
    const person = guests.present.indexOf(1);
    const party = guests.party[person]!;
    expect(isStaying(guests, person, party)).toBe(true);
    expect(isStaying(guests, person, party + 1)).toBe(false);
    guests.present[person] = 0;
    expect(isStaying(guests, person, party)).toBe(false);
  });

  it('keeps what the panel last showed of them, marked as checked out', () => {
    const guests = guestsOf();
    const last = viewOf(guests, 0);
    expect(last.checkedOut).toBe(false);
    expect(checkedOutView(last, 0)).toEqual({ ...last, checkedOut: true });
    expect(checkedOutView(last, 1)).toBeNull();
    expect(checkedOutView(null, 0)).toBeNull();
    expect(guestStillHere(last)).toBe(true);
    expect(guestStillHere(checkedOutView(last, 0))).toBe(false);
    expect(guestStillHere(null)).toBe(false);
  });
});

describe('placeView', () => {
  it('lists exactly the guests who sleep in a bungalow', () => {
    const guests = guestsOf();
    const view = placeView({
      placement: at('bungalow#0', 'bungalow'),
      label: 'Bungalow',
      guests,
      occupancy: null,
      setting: 0,
    });
    const sleepers = Array.from({ length: guests.count }, (_, i) => i).filter(
      (i) => guests.home[i] === 1,
    );
    expect(sleepers.length).toBeGreaterThan(0);
    expect(view.residents.map((resident) => resident.person)).toEqual(sleepers);
    expect(view.venue?.role).toBe('lodging');
    expect(view.venue?.beds).toBe(4);
    expect(view.venue?.serves).toEqual([]);
    expect(view.tile).toEqual({ x: 3, z: 7 });
  });

  it("shows a venue's price against its list, and none for a free one", () => {
    const priced = (id: string, factor?: number) =>
      placeView({
        placement: at(`${id}#0`, id),
        label: id,
        guests: guestsOf(),
        occupancy: null,
        setting: 0,
        ...(factor === undefined ? {} : { factor }),
      }).venue?.price;
    expect(priced('villa')).toEqual({ list: priceOf('villa'), charged: priceOf('villa') });
    expect(priced('villa', 1.2)).toEqual({
      list: priceOf('villa'),
      charged: Math.round(priceOf('villa') * 1.2),
    });
    expect(priced('restrooms', 2)).toBeNull();
  });

  it("names a building's wear by its band, and says nothing of wear where none is given", () => {
    const worn = placeView({
      placement: at('bungalow#0', 'bungalow'),
      label: 'Bungalow',
      guests: guestsOf(),
      occupancy: null,
      setting: 0,
      condition: { level: 0.62, cost: 240, works: null },
    });
    expect(worn.condition).toEqual({ level: 0.62, band: 'worn', cost: 240, works: null });
    const bench = placeView({
      placement: at('bench#2', 'bench'),
      label: 'Bench',
      guests: guestsOf(),
      occupancy: null,
      setting: 0,
    });
    expect(bench.condition).toBeNull();
  });

  it('has nothing to say about a bench', () => {
    const view = placeView({
      placement: at('bench#2', 'bench'),
      label: 'Bench',
      guests: guestsOf(),
      occupancy: null,
      setting: 0,
    });
    expect(view.venue).toBeNull();
    expect(view.residents).toEqual([]);
  });

  it('carries the setting it is given, dressing as much as a venue', () => {
    expect(
      placeView({
        placement: at('bench#2', 'bench'),
        label: 'Bench',
        guests: guestsOf(),
        occupancy: null,
        setting: 0.3,
      }).setting,
    ).toBe(0.3);
    const hotel = placeView({
      placement: at('bungalow#0', 'bungalow'),
      label: 'Bungalow',
      guests: guestsOf(),
      occupancy: null,
      setting: 0.6,
    });
    expect(hotel.setting).toBe(0.6);
  });

  it('says what a restaurant seats and serves, and houses nobody', () => {
    const view = placeView({
      placement: at('restaurant#0', 'restaurant'),
      label: 'Restaurant',
      guests: guestsOf(),
      occupancy: null,
      setting: 0,
    });
    expect(view.venue?.role).toBe('food');
    expect(view.venue?.capacity).toBe(32);
    expect(view.venue?.serves).toEqual(['Hunger', 'Thirst']);
    expect(view.residents).toEqual([]);
  });

  it('words a short visit in minutes and a night in hours', () => {
    const guests = guestsOf();
    expect(
      placeView({
        placement: at('restaurant#0', 'restaurant'),
        label: 'Restaurant',
        guests,
        occupancy: null,
        setting: 0,
      }).venue?.dwell,
    ).toBe('30 to 60 min');
    expect(
      placeView({
        placement: at('bungalow#0', 'bungalow'),
        label: 'Bungalow',
        guests,
        occupancy: null,
        setting: 0,
      }).venue?.dwell,
    ).toBe('7 to 9 h');
  });
});

const seatedStreet = (pose: SeatSpot['pose']): Crowd => {
  const paved: PavedTile[] = Array.from({ length: 9 }, (_, tileX) => ({ tileX, tileZ: 0, y: 0 }));
  const seat: SeatSpot = {
    x: 4.5 * TILE_VOXELS,
    z: TILE_VOXELS * 1.5,
    y: walkingSurface(0) + 2,
    heading: Math.PI,
    pose,
    tileX: 4,
    tileZ: 1,
  };
  const network = walkNetworkFor({
    paved,
    levelOf: () => 0,
    shore: null,
    tilesX: 20,
    seats: [seat],
  });
  return createCrowd({ network, count: 30, variants: 2, seed: 12 });
};

const until = (crowd: Crowd, matches: (i: number) => boolean): number => {
  for (let elapsed = 0; elapsed < 900; elapsed += 1 / 10) {
    stepCrowd(crowd, 1 / 10);
    for (let i = 0; i < crowd.count; i++) if (matches(i)) return i;
  }
  throw new Error('nobody ever did it');
};

const contentNeeds = (guests: Guests): Needs => {
  const needs = createNeeds(guests, 7);
  for (const need of GUEST_NEEDS) needs.level[need].fill(1);
  return needs;
};

const beachCrowd = (): Crowd => {
  const shore = shoreFor({
    tilesX: 20,
    tilesZ: 20,
    shore: { inset: 1, beach: 6, wave: 0, seed: 1 },
  });
  const paved: PavedTile[] = Array.from({ length: 8 }, (_, index) => ({
    tileX: 10,
    tileZ: 10 + index,
    y: 0,
  }));
  return createCrowd({
    network: walkNetworkFor({ paved, levelOf: () => 0, shore, tilesX: 20 }),
    count: 40,
    variants: 2,
    seed: 21,
  });
};

describe('activityLine', () => {
  const guests = guestsOf();
  const content = contentNeeds(guests);
  const doing = (crowd: Crowd, needs: Needs, person: number, errand: Errand = null): string =>
    activityLine(crowd, needs, guests, person, errand);

  const TO_BAKERY: Errand = { kind: 'walking', to: 'Bakery', home: false };

  it('says somebody on the paving is walking', () => {
    const crowd = seatedStreet('sit');
    const line = doing(crowd, content, 0);
    expect(line).toBe('Walking');
  });

  it('has nowhere to walk for somebody the paving no longer carries', () => {
    const crowd = seatedStreet('sit');
    expect(doing(crowd, content, crowd.count)).toBe('Nowhere to walk');
    expect(doing(crowd, content, crowd.count + 5)).toBe('Nowhere to walk');
  });

  it('puts the loudest need in front of what they are doing', () => {
    const crowd = seatedStreet('sit');
    const hungry = contentNeeds(guests);
    hungry.level.hunger[0] = 0;
    expect(doing(crowd, hungry, 0)).toBe('Hungry · Walking');
  });

  it('words each need as the one thing it is felt as', () => {
    const crowd = seatedStreet('sit');
    const moods = GUEST_NEEDS.map((need) => {
      const needs = contentNeeds(guests);
      needs.level[need][0] = 0;
      return doing(crowd, needs, 0).split(' · ')[0];
    });
    expect(moods).toEqual(['Hungry', 'Thirsty', 'Tired', 'Bored', 'Grubby']);
  });

  it('says where they are heading, once something is routing them', () => {
    const crowd = seatedStreet('sit');
    const hungry = contentNeeds(guests);
    hungry.level.hunger[0] = 0;
    expect(doing(crowd, hungry, 0, TO_BAKERY)).toBe('Hungry · Walking to the Bakery');
  });

  it('says somebody in a wheelchair is rolling, not walking', () => {
    const crowd = seatedStreet('sit');
    const party = guests.party[0]!;
    const present = guests.present.slice();
    present[0] = 1;
    const seated: Guests = {
      ...guests,
      present,
      parties: guests.parties.map((each, index) =>
        index === party ? { ...each, wheelchair: 0 } : each,
      ),
    };
    expect(activityLine(crowd, content, seated, 0, null)).toBe('Rolling');
    expect(activityLine(crowd, content, seated, 0, TO_BAKERY)).toBe('Rolling to the Bakery');
  });

  it('is the line plan 016 wrote, to the byte, for anybody with nowhere to be', () => {
    const crowd = seatedStreet('sit');
    const hungry = contentNeeds(guests);
    hungry.level.hunger[0] = 0;
    expect(doing(crowd, hungry, 0, null)).toBe('Hungry · Walking');
    const sitting = seatedStreet('sit');
    const sitter = until(sitting, (i) => restingOn(sitting, i) === RESTING.sitting);
    expect(doing(sitting, content, sitter, TO_BAKERY).split(' · ')[0]).toBe('Sitting');
  });

  it('tells sitting, lying down and being on the beach apart', () => {
    const sitting = seatedStreet('sit');
    const sitter = until(sitting, (i) => restingOn(sitting, i) === RESTING.sitting);
    const lying = seatedStreet('lie');
    const lier = until(lying, (i) => restingOn(lying, i) === RESTING.lying);

    const beach = beachCrowd();
    const roamer = until(beach, (i) => isRoaming(beach, i));

    const lines = [
      doing(seatedStreet('sit'), content, 0),
      doing(sitting, content, sitter),
      doing(lying, content, lier),
      doing(beach, content, roamer),
    ].map((line) => line.split(' · ')[0]);
    expect(lines).toEqual(['Walking', 'Sitting', 'Lying down', 'On the beach']);
  });
});

describe('a guest the simulation is holding still', () => {
  const guests = guestsOf();
  const content = contentNeeds(guests);
  const doing = (crowd: Crowd, needs: Needs, person: number, errand: Errand): string =>
    activityLine(crowd, needs, guests, person, errand);

  it('says which place in the line they are standing in, and drops the tile', () => {
    const crowd = seatedStreet('sit');
    const hungry = contentNeeds(guests);
    hungry.level.hunger[0] = 0;
    expect(doing(crowd, hungry, 0, { kind: 'waiting', at: 'Bakery', place: 2 })).toBe(
      'Hungry · Third in the line at the Bakery',
    );
  });

  it('says what a guest on a visit to the beach is doing on it, not that they are inside it', () => {
    const beach = beachCrowd();
    const roamer = until(beach, (i) => isRoaming(beach, i));
    const line = doing(beach, content, roamer, { kind: 'inside', at: 'Beach' });
    expect(line).toBe('On the beach');
  });

  it('says they are inside, and drops the tile there too', () => {
    const crowd = seatedStreet('sit');
    expect(doing(crowd, content, 0, { kind: 'inside', at: 'Bakery' })).toBe('Inside the Bakery');
  });

  it('says what they are doing rather than that they are sitting', () => {
    const sitting = seatedStreet('sit');
    const sitter = until(sitting, (i) => restingOn(sitting, i) === RESTING.sitting);
    expect(doing(sitting, content, sitter, { kind: 'inside', at: 'Bakery' })).toBe(
      'Inside the Bakery',
    );
  });
});

describe('placeWording', () => {
  it('words the first few places and numbers the rest', () => {
    expect([0, 1, 2, 3].map(placeWording)).toEqual(['First', 'Second', 'Third', 'Fourth']);
    expect(placeWording(4)).toBe('5th');
    expect(placeWording(11)).toBe('12th');
  });
});

describe('placeView with a venue that is being used', () => {
  it('reports who is inside and who is in the line', () => {
    const view = placeView({
      placement: at('restaurant#0', 'restaurant'),
      label: 'Restaurant',
      guests: guestsOf(),
      occupancy: { inside: 12, waiting: 3 },
      setting: 0,
    });
    expect(view.venue?.inside).toBe(12);
    expect(view.venue?.waiting).toBe(3);
  });

  it('reports a venue nothing has counted yet as empty rather than as unknown', () => {
    const view = placeView({
      placement: at('restaurant#0', 'restaurant'),
      label: 'Restaurant',
      guests: guestsOf(),
      occupancy: null,
      setting: 0,
    });
    expect(view.venue?.inside).toBe(0);
    expect(view.venue?.waiting).toBe(0);
  });

  it('reports how clean it is, and calls a place nobody keeps upkeep for spotless', () => {
    const grubby = placeView({
      placement: at('restaurant#0', 'restaurant'),
      label: 'Restaurant',
      guests: guestsOf(),
      occupancy: null,
      setting: 0,
      cleanliness: 0.42,
    });
    expect(grubby.venue?.cleanliness).toBeCloseTo(0.42);
    const fresh = placeView({
      placement: at('restaurant#0', 'restaurant'),
      label: 'Restaurant',
      guests: guestsOf(),
      occupancy: null,
      setting: 0,
    });
    expect(fresh.venue?.cleanliness).toBe(1);
  });

  it("reports today's takings, and nothing for a place the caller has none for", () => {
    const busy = placeView({
      placement: at('restaurant#0', 'restaurant'),
      label: 'Restaurant',
      guests: guestsOf(),
      occupancy: null,
      setting: 0,
      takings: 96,
    });
    expect(busy.venue?.takings).toBe(96);
    const quiet = placeView({
      placement: at('restaurant#0', 'restaurant'),
      label: 'Restaurant',
      guests: guestsOf(),
      occupancy: null,
      setting: 0,
    });
    expect(quiet.venue?.takings).toBe(0);
  });
});

describe('placeView and the lifeguards', () => {
  it('says whether a pool is watched, and nothing for a place nobody swims in', () => {
    const pool = at('swimming-pool#0', 'swimming-pool');
    const watched = placeView({
      placement: pool,
      label: 'Swimming Pool',
      guests: guestsOf(),
      occupancy: null,
      setting: 0,
      lifeguard: 'watching',
    });
    expect(watched.venue?.lifeguard).toBe('watching');
    const coming = placeView({
      placement: pool,
      label: 'Swimming Pool',
      guests: guestsOf(),
      occupancy: null,
      setting: 0,
      lifeguard: 'coming',
    });
    expect(coming.venue?.lifeguard).toBe('coming');
    expect(
      placeView({
        placement: pool,
        label: 'Swimming Pool',
        guests: guestsOf(),
        occupancy: null,
        setting: 0,
      }).venue?.lifeguard,
    ).toBe('nobody');
    const dry = placeView({
      placement: at('restaurant#0', 'restaurant'),
      label: 'Restaurant',
      guests: guestsOf(),
      occupancy: null,
      setting: 0,
    });
    expect(dry.venue?.lifeguard).toBeNull();
  });
});

describe('a guest at night', () => {
  const guests = guestsOf();
  const content = contentNeeds(guests);

  it('says they are asleep, with no mood and no tile', () => {
    const crowd = seatedStreet('sit');
    const tired = contentNeeds(guests);
    tired.level.energy[0] = 0;
    const line = activityLine(crowd, tired, guests, 0, { kind: 'asleep', at: 'Bungalow' });
    expect(line).toBe('Asleep at the Bungalow');
    expect(line).not.toContain('tile');
  });

  it('says a guest on their balcony is at home', () => {
    const crowd = seatedStreet('sit');
    const unwinding: Errand = { kind: 'home', at: 'Villa' };
    expect(activityLine(crowd, content, guests, 0, unwinding)).toContain('At home at the Villa');
  });

  it('says a guest heading for bed is walking home, not merely walking there', () => {
    const crowd = seatedStreet('sit');
    const bedward: Errand = { kind: 'walking', to: 'Bungalow', home: true };
    expect(activityLine(crowd, content, guests, 0, bedward)).toBe('Walking home to the Bungalow');
  });
});

describe('errandOf', () => {
  const BAKERY = { label: 'Bakery' };
  const BUNGALOW = { label: 'Bungalow' };
  const SPOON = { label: 'The Salty Spoon', kind: 'Restaurant' };
  const none = { visit: null, goal: null, home: null, asleep: false, beach: null };

  it('is nothing for a guest with nowhere to be', () => {
    expect(errandOf(none)).toBeNull();
  });

  it('words a walk to a venue, and a walk home ahead of it', () => {
    expect(errandOf({ ...none, goal: BAKERY })).toEqual({
      kind: 'walking',
      to: 'Bakery',
      home: false,
    });
    expect(errandOf({ ...none, goal: BAKERY, home: BUNGALOW })).toEqual({
      kind: 'walking',
      to: 'Bungalow',
      home: true,
    });
  });

  it('words a named venue by its name alone, and its kind with "the"', () => {
    const guests = guestsOf();
    const line = (errand: Errand) =>
      activityLine(seatedStreet('sit'), contentNeeds(guests), guests, 0, errand);
    const visit = (venue: { label: string; kind: string }) =>
      errandOf({ ...none, visit: { venue, waiting: false, place: 0 } });
    expect(line(visit(SPOON))).toBe('Inside The Salty Spoon');
    expect(line(visit({ ...SPOON, label: 'Restaurant' }))).toBe('Inside the Restaurant');
  });

  it('walks to a named venue by its name', () => {
    const errand = errandOf({ ...none, goal: SPOON });
    expect(errand).toEqual({ kind: 'walking', to: 'The Salty Spoon', home: false, named: true });
    const guests = guestsOf();
    const line = activityLine(seatedStreet('sit'), contentNeeds(guests), guests, 0, errand);
    expect(line).toBe('Walking to The Salty Spoon');
  });

  it('puts a visit ahead of a walk, and sleep ahead of everything', () => {
    const visit = { venue: BAKERY, waiting: true, place: 1 };
    expect(errandOf({ ...none, visit, goal: BAKERY })).toEqual({
      kind: 'waiting',
      at: 'Bakery',
      place: 1,
    });
    expect(errandOf({ ...none, visit: { ...visit, waiting: false } })).toEqual({
      kind: 'inside',
      at: 'Bakery',
    });
    expect(errandOf({ ...none, home: BUNGALOW, asleep: true })).toEqual({
      kind: 'asleep',
      at: 'Bungalow',
    });
  });

  it('words a guest up and about at home as at home, not walking there', () => {
    expect(errandOf({ ...none, home: BUNGALOW, goal: BAKERY, atHome: true })).toEqual({
      kind: 'home',
      at: 'Bungalow',
    });
  });

  it('words the walk to the desk and the line at it as checking in, but not a walk home', () => {
    const RECEPTION = { label: 'Reception' };
    const arriving = { ...none, checkingIn: true };
    expect(errandOf({ ...arriving, goal: RECEPTION })).toEqual({
      kind: 'checking-in',
      at: 'Reception',
    });
    const visit = { venue: RECEPTION, waiting: true, place: 2 };
    expect(errandOf({ ...arriving, visit, goal: RECEPTION })?.kind).toBe('checking-in');
    expect(errandOf({ ...arriving, goal: RECEPTION, home: BUNGALOW })?.kind).toBe('walking');
    expect(errandOf(arriving)).toBeNull();
  });

  it('words the walk to the gate as leaving, after a visit but ahead of a walk home', () => {
    const leaving = { ...none, leaving: true };
    expect(errandOf({ ...leaving, home: BUNGALOW, goal: BAKERY })).toEqual({ kind: 'leaving' });
    const visit = { venue: BAKERY, waiting: false, place: 0 };
    expect(errandOf({ ...leaving, visit })?.kind).toBe('inside');
    const guests = guestsOf();
    const line = activityLine(seatedStreet('sit'), contentNeeds(guests), guests, 0, {
      kind: 'leaving',
    });
    expect(line).toBe('Leaving the resort');
  });

  it('words the bags carried to the room and fetched from it, after a visit', () => {
    expect(errandOf({ ...none, luggage: 'to-room' })).toEqual({ kind: 'bags', stage: 'to-room' });
    const leaving = { ...none, leaving: true, luggage: 'fetching' } as const;
    expect(errandOf(leaving)).toEqual({ kind: 'bags', stage: 'fetching' });
    const visit = { venue: BAKERY, waiting: false, place: 0 };
    expect(errandOf({ ...leaving, visit })?.kind).toBe('inside');
    expect(errandOf({ ...none, leaving: true, luggage: 'to-gate' })).toEqual({ kind: 'leaving' });
    const guests = guestsOf();
    const line = activityLine(seatedStreet('sit'), contentNeeds(guests), guests, 0, {
      kind: 'bags',
      stage: 'fetching',
    });
    expect(line).toBe('Fetching the bags');
  });

  it('words the walk to the desk on the way out, and the line at it, as checking out', () => {
    const RECEPTION = { label: 'Reception' };
    const out = { ...none, leaving: true, luggage: 'checking-out' } as const;
    expect(errandOf({ ...out, goal: RECEPTION })).toEqual({
      kind: 'checking-out',
      at: 'Reception',
    });
    const visit = { venue: RECEPTION, waiting: true, place: 1 };
    expect(errandOf({ ...out, visit, goal: RECEPTION })?.kind).toBe('checking-out');
    expect(errandOf(out)).toEqual({ kind: 'leaving' });
  });

  it('puts a stay on the beach ahead of the visit to the Beach it is counted as', () => {
    const visit = { venue: { label: 'Beach' }, waiting: false, place: -1 };
    expect(errandOf({ ...none, visit, beach: 'resting' })).toEqual({
      kind: 'beach',
      stage: 'resting',
    });
    expect(errandOf({ ...none, beach: 'leaving', goal: BAKERY })).toEqual({
      kind: 'beach',
      stage: 'leaving',
    });
    expect(errandOf({ ...none, home: BUNGALOW, asleep: true, beach: 'arriving' })?.kind).toBe(
      'asleep',
    );
  });
});

describe('a guest staying on the beach', () => {
  const guests = guestsOf();
  const content = contentNeeds(guests);
  const SAND = { x: 6.5 * TILE_VOXELS, z: 14.5 * TILE_VOXELS };

  const lineFor = (pose: number, needs: Needs = content): string => {
    const crowd = beachCrowd();
    holdAt(crowd, 0, SAND.x, 0.3, SAND.z, 0, pose);
    return activityLine(crowd, needs, guests, 0, { kind: 'beach', stage: 'resting' });
  };

  it('says they are lying on the beach, with no tile', () => {
    expect(lineFor(RESTING.lying)).toBe('Lying on the beach');
  });

  it('says a child is sitting on the beach, with their mood in front', () => {
    const bored = contentNeeds(guests);
    bored.level.fun[0] = 0;
    expect(lineFor(RESTING.sitting, bored)).toBe('Bored · Sitting on the beach');
  });

  it('says they are walking to the beach, without naming the tile they are on', () => {
    const crowd = seatedStreet('sit');
    expect(activityLine(crowd, content, guests, 0, { kind: 'beach', stage: 'arriving' })).toBe(
      'Walking to the beach',
    );
  });

  it('says they are walking back from the beach, without naming the tile they are on', () => {
    const crowd = seatedStreet('sit');
    const line = activityLine(crowd, content, guests, 0, { kind: 'beach', stage: 'leaving' });
    expect(line).toBe('Walking back from the beach');
  });
});

describe('breakdowns and injuries', () => {
  it('says a venue is broken only when it is, and that first aid sees to health', () => {
    const guests = guestsOf();
    const aid = at('first-aid#0', 'first-aid');
    expect(
      placeView({ placement: aid, label: 'First Aid', guests, occupancy: null, setting: 0 }).venue
        ?.broken,
    ).toBe(false);
    const broken = placeView({
      placement: aid,
      label: 'First Aid',
      guests,
      occupancy: null,
      setting: 0,
      broken: true,
    });
    expect(broken.venue?.broken).toBe(true);
    expect(broken.venue?.serves).toEqual(['Health']);
  });

  it('shows a health bar only for a guest who has been hurt', () => {
    const guests = guestsOf();
    const needs = createNeeds(guests, 7);
    const shown = (person: number) =>
      guestView({
        guests,
        needs,
        happiness: moodOf(guests),
        venues: NO_VENUES,
        person,
        day: 0,
        at: HERE,
        thought: null,
      }).needs.map((entry) => entry.need);
    expect(shown(3)).toEqual([...GUEST_NEEDS]);
    needs.level.health[3] = 0.35;
    expect(shown(3)).toEqual([...GUEST_NEEDS, 'health']);
  });
});

describe('a member of staff', () => {
  const roles = ['cleaner', 'cleaner', 'mechanic'] as const;

  it('is named within their role', () => {
    expect(staffView(roles, 1, true)).toMatchObject({
      kind: 'staff',
      name: 'Cleaner 2',
      roleTitle: 'Cleaner',
      onDuty: true,
    });
  });

  it("says what they are doing, with a cleaner's cart, and where", () => {
    const facts = { working: true, venue: null, lodging: null } as const;
    const spot = { x: 4.5 * TILE_VOXELS, z: 2.5 * TILE_VOXELS };
    expect(staffLine({ ...facts, kind: 'sweep', role: 'cleaner' }, 3, 4, spot)).toBe(
      'Sweeping a path · cart 3 of 4 · tile 4, 2',
    );
    expect(
      staffLine({ ...facts, kind: 'venue', role: 'mechanic', venue: 'Game Hall' }, 4, 4, spot),
    ).toBe('Mending the Game Hall · tile 4, 2');
  });

  it('keeps saying off duty once they have clocked off', () => {
    expect(staffView(roles, 0, false).onDuty).toBe(false);
    const off = {
      kind: 'off',
      working: false,
      role: 'cleaner',
      venue: null,
      lodging: null,
    } as const;
    expect(staffLine(off, 4, 4, { x: Number.NaN, z: Number.NaN })).toBe('Off duty');
  });
});

describe('sendOffers', () => {
  const none = { mechanic: 0, cleaner: 0 };
  const neither = { mechanic: false, cleaner: false };

  it('offers a role only where it has work, and says why it cannot be sent', () => {
    expect(
      sendOffers({
        broken: true,
        dirty: false,
        onDuty: { mechanic: 1, cleaner: 0 },
        sent: neither,
      }),
    ).toEqual({ mechanic: 'ready', cleaner: null, gardener: null });
    expect(sendOffers({ broken: true, dirty: true, onDuty: none, sent: neither })).toEqual({
      mechanic: 'nobody',
      cleaner: 'nobody',
      gardener: null,
    });
    expect(
      sendOffers({
        broken: false,
        dirty: true,
        onDuty: { mechanic: 0, cleaner: 2 },
        sent: { mechanic: false, cleaner: true },
      }),
    ).toEqual({ mechanic: null, cleaner: 'sent', gardener: null });
  });

  it('offers a gardener to a bed that wants tending', () => {
    const facts = { broken: false, dirty: false, untidy: true };
    expect(sendOffers({ ...facts, onDuty: { ...none, gardener: 1 }, sent: neither }).gardener).toBe(
      'ready',
    );
    expect(sendOffers({ ...facts, onDuty: none, sent: neither }).gardener).toBe('nobody');
    expect(
      sendOffers({
        ...facts,
        onDuty: { ...none, gardener: 1 },
        sent: { ...neither, gardener: true },
      }).gardener,
    ).toBe('sent');
  });
});
