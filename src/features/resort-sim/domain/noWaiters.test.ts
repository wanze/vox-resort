import { describe, expect, it, vi } from 'vitest';
import referenceJson from '../../../../fixtures/reference-resort.json';
import { crowdSizeForOwned } from '../../crowd/domain/crowdSize';
import { ownedArea } from '../../land/domain/landRights';
import { referenceWorldOf } from '../../resort-prep/domain/referenceResort';
import { planOfWorld } from '../../resort-prep/domain/savedWorld';
import { CHECK_IN_TICK } from '../../sim/domain/checkIn';
import { netOf } from '../../sim/domain/ledger';
import { TICKS_PER_DAY } from '../../sim/domain/simClock';
import type * as Gardens from '../../sim/domain/gardens';
import type * as Service from '../../sim/domain/service';
import { createHeadlessGame, framesPerTickAt } from './headless';

// Nothing in reach to serve or to tend, so nobody is hired to serve or tend it.
vi.mock('../../sim/domain/service', async (original) => ({
  ...(await original<typeof Service>()),
  servedPlaces: () => 0,
}));

vi.mock('../../sim/domain/gardens', async (original) => ({
  ...(await original<typeof Gardens>()),
  plantingsOn: () => [],
}));

const quiet = { morning: () => {}, hourly: () => {}, heard: () => {} };

// The days headless.test.ts played before there were waiters or gardeners: their bodies, and every
// draw they make, must leave a resort that hires none exactly as it was, its beds all tidy.
describe('the reference resort with no waiters and no gardeners', () => {
  it('plays the days it played before waiters and gardeners were hired', () => {
    const world = referenceWorldOf(referenceJson);
    const plan = planOfWorld(world);
    const { placements, props, paths, rails, tilesX, tilesZ } = world;
    const game = createHeadlessGame({
      plan,
      plot: {
        layout: { placements, props, paths, rails, tilesX, tilesZ },
        placements: [...placements],
        props: [...props],
        paths: [...paths],
        rails: [...rails],
      },
      population: crowdSizeForOwned(ownedArea(plan.land ?? null, plan)),
      startTick: 8 * 60,
      forcedWeather: null,
    });
    game.play(3 * TICKS_PER_DAY + CHECK_IN_TICK, {
      framesPerTick: framesPerTickAt('normal'),
      hooks: quiet,
    });
    expect(game.state.roster.waiter).toBe(0);
    expect(game.state.roster.gardener).toBe(0);
    const days = game.state.history.map((day) => [day.present, netOf(day.money), day.balance]);
    expect(days).toEqual([
      [282, 12262, 18609],
      [282, 11808, 30409],
      [247, 11162, 40620],
    ]);
  });
});
