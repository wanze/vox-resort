import { describe, expect, it } from 'vitest';
import referenceJson from '../../../../fixtures/reference-resort.json';
import { ON_SAND, RESTING } from '../../crowd/domain/crowd';
import { shoreFor } from '../../layout/domain/shoreline';
import { terrainFor } from '../../layout/domain/terrain';
import { dogRosterFor, walksDog } from '../../pets/domain/owners';
import { referenceWorldOf } from '../../resort-prep/domain/referenceResort';
import { planOfWorld } from '../../resort-prep/domain/savedWorld';
import { dogPause } from './dogSteps';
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

const freeWalker = (state: SimState): number => {
  for (let person = 0; person < state.guests.count; person++) {
    if (walksDog(state.guests, person) && state.router.isFree(person)) return person;
  }
  throw new Error('nobody free is walking a dog');
};

describe('dogPause', () => {
  it('stops a free owner on the paving now and then, for the dog', () => {
    const state = freshState();
    const roster = dogRosterFor(state.guests.count);
    const walker = freeWalker(state);
    const pauses = Array.from({ length: 200 }, (_, tick) =>
      dogPause(state, roster, walker, 0, tick),
    ).filter((pause) => pause !== null);
    expect(pauses.length).toBeGreaterThan(0);
    expect(pauses.length).toBeLessThan(100);
    for (const pause of pauses) expect(pause.pose).toBe(RESTING.standing);
    expect(roster.count).toBeGreaterThan(0);
  });

  it('never stops anybody on the sand, where there is no node to be a node away from', () => {
    const state = freshState();
    const roster = dogRosterFor(state.guests.count);
    const walker = freeWalker(state);
    for (let tick = 0; tick < 200; tick++) {
      expect(dogPause(state, roster, walker, ON_SAND, tick)).toBeNull();
    }
  });
});
