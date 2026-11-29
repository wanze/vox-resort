import { describe, expect, it } from 'vitest';
import referenceJson from '../../../../fixtures/reference-resort.json';
import { ON_SAND } from '../../crowd/domain/crowd';
import { shoreFor } from '../../layout/domain/shoreline';
import { terrainFor } from '../../layout/domain/terrain';
import { walksDog } from '../../pets/domain/owners';
import { referenceWorldOf } from '../../resort-prep/domain/referenceResort';
import { planOfWorld } from '../../resort-prep/domain/savedWorld';
import type { CatLookup } from '../../wildlife/domain/petting';
import { catPause } from './catSteps';
import { plotFactsOf } from './plotFacts';
import { createSimState, type SimState } from './simState';

const world = referenceWorldOf(referenceJson);
const plan = planOfWorld(world);
const shore = shoreFor(plan);
const plot = { ...world, layout: world };
const facts = plotFactsOf({ plan, shore, terrain: terrainFor(plan) }, world, new Map());

const freshState = (): SimState =>
  createSimState({
    plan,
    plot,
    shore,
    facts,
    population: 400,
    away: false,
    guestVariants: 4,
    childVariant: 1,
    staffVariants: 4,
    clock: { ticks: () => 0, tickOfDay: () => 0, weather: () => 'clear' },
  });

// A tame cat sat beside whichever node is asked about.
const everywhere: CatLookup = {
  sittingNear: (x, z) => ({ cat: 0, x: x + 5, z, bold: 1 }),
  claim: () => {},
};

const freeGuest = (state: SimState): number => {
  for (let person = 0; person < state.guests.count; person++) {
    if (!walksDog(state.guests, person) && state.router.isFree(person)) return person;
  }
  throw new Error('nobody free');
};

describe('catPause', () => {
  it('stops a free guest on the paving now and then, for a cat', () => {
    const state = freshState();
    const person = freeGuest(state);
    const pauses = Array.from({ length: 200 }, (_, tick) =>
      catPause(state, everywhere, person, 0, tick),
    ).filter((pause) => pause !== null);
    expect(pauses.length).toBeGreaterThan(0);
    expect(pauses.length).toBeLessThan(200);
  });

  it('never stops anybody on the sand', () => {
    const state = freshState();
    const person = freeGuest(state);
    for (let tick = 0; tick < 200; tick++) {
      expect(catPause(state, everywhere, person, ON_SAND, tick)).toBeNull();
    }
  });
});
