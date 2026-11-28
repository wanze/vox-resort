import { describe, expect, it } from 'vitest';
import {
  createCrowd,
  isPausing,
  MAX_STEP,
  RESTING,
  stepCrowd,
  type Crowd,
  type Pause,
} from '../../crowd/domain/crowd';
import { walkNetworkFor } from '../../crowd/domain/walkNetwork';
import { createGuests, type Guests } from '../../guests/domain/guests';
import type { Home } from '../../guests/domain/homes';
import { DRAWN_POSE } from '../../rendering/domain/poses';
import { dogRosterFor, refreshDogRoster, walksDog } from './owners';
import {
  DOG_STOP_CHANCE,
  DOG_STOP_SECONDS,
  dogStop,
  PET_REACH,
  PET_SECONDS,
  petStop,
  type StopAsk,
} from './stops';

const HOMES: readonly Home[] = [{ key: 'hotel#0', id: 'hotel', label: 'Hotel', beds: 1000 }];
const guests: Guests = createGuests({
  count: 300,
  homes: HOMES,
  variants: 4,
  childVariant: 3,
  seed: 4,
});

const first = (test: (person: number) => boolean): number => {
  const person = Array.from({ length: guests.count }, (_, at) => at).find(test);
  if (person === undefined) throw new Error('nobody fits');
  return person;
};

const walker = first((person) => walksDog(guests, person));
const grownUp = (person: number): boolean =>
  guests.child[person] === 0 &&
  !walksDog(guests, person) &&
  guests.parties[guests.party[person]!]!.wheelchair !== person;
const passerBy = first(grownUp);
const roster = refreshDogRoster(dogRosterFor(guests.count), guests, 0);

const network = walkNetworkFor({
  paved: Array.from({ length: 12 }, (_, tileX) => ({ tileX, tileZ: 0, y: 0 })),
  levelOf: () => 0,
  shore: null,
  tilesX: 20,
});

// The walker stopped for their dog on whichever node they reach first.
function stoppedCrowd(): Crowd {
  let stopped = false;
  const crowd: Crowd = createCrowd({
    network,
    count: guests.count,
    variants: 1,
    seed: 3,
    pausesAt: (person): Pause | null => {
      if (person !== walker || stopped) return null;
      stopped = true;
      return { seconds: DOG_STOP_SECONDS, heading: 0, pose: RESTING.standing };
    },
  });
  for (let step = 0; step < 10_000; step++) {
    stepCrowd(crowd, MAX_STEP);
    if (stopped) break;
  }
  return crowd;
}

const askOf = (crowd: Crowd, person: number, tick: number): StopAsk => ({
  crowd,
  guests,
  roster,
  person,
  node: 0,
  tick,
});

// The first tick whose draw lets this person stop, up to a limit.
function firstStop(ask: (tick: number) => Pause | null): Pause | null {
  for (let tick = 0; tick < 500; tick++) {
    const pause = ask(tick);
    if (pause) return pause;
  }
  return null;
}

describe('an owner stopping for the dog', () => {
  it('stands about the chance of nodes, and nobody without a dog does', () => {
    const crowd = createCrowd({ network, count: guests.count, variants: 1, seed: 3 });
    let stops = 0;
    for (let tick = 0; tick < 2000; tick++) {
      const pause = dogStop(askOf(crowd, walker, tick));
      if (!pause) continue;
      stops++;
      expect(pause.pose).toBe(RESTING.standing);
      expect(pause.seconds).toBe(DOG_STOP_SECONDS);
      expect(dogStop(askOf(crowd, passerBy, tick))).toBeNull();
    }
    expect(stops / 2000).toBeGreaterThan(DOG_STOP_CHANCE * 0.7);
    expect(stops / 2000).toBeLessThan(DOG_STOP_CHANCE * 1.3);
  });
});

describe('a passer-by petting a stopped dog', () => {
  it('kneels a node away, facing the owner, for no longer than the owner stays', () => {
    const crowd = stoppedCrowd();
    expect(isPausing(crowd, walker)).toBe(true);
    const x = crowd.x[walker]! + 16;
    const z = crowd.z[walker]!;
    const pause = firstStop((tick) => petStop(askOf(crowd, passerBy, tick), x, z));
    expect(pause).not.toBeNull();
    expect(pause!.pose).toBe(DRAWN_POSE.pet);
    expect(pause!.heading).toBeCloseTo(-Math.PI / 2);
    expect(pause!.seconds).toBeLessThanOrEqual(PET_SECONDS);
  });

  it('leaves alone a dog on their own node, out of reach, or still walking', () => {
    const crowd = stoppedCrowd();
    const x = crowd.x[walker]!;
    const z = crowd.z[walker]!;
    const near = (tick: number) => petStop(askOf(crowd, passerBy, tick), x, z);
    expect(firstStop(near)).toBeNull();
    const far = (tick: number) => petStop(askOf(crowd, passerBy, tick), x + PET_REACH + 2, z);
    expect(firstStop(far)).toBeNull();
    const walking = createCrowd({ network, count: guests.count, variants: 1, seed: 3 });
    const at = (tick: number) =>
      petStop(askOf(walking, passerBy, tick), walking.x[walker]! + 16, walking.z[walker]!);
    expect(firstStop(at)).toBeNull();
  });

  it('is never the owner petting their own dog', () => {
    const crowd = stoppedCrowd();
    const ask = (tick: number) =>
      petStop(askOf(crowd, walker, tick), crowd.x[walker]! + 16, crowd.z[walker]!);
    expect(firstStop(ask)).toBeNull();
  });
});
