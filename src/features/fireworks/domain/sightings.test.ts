import { describe, expect, it } from 'vitest';
import { spectaclesFor, claimSpectacle, type Spectacle } from '../../crowd/domain/spectacle';
import type { LaunchSite } from './launch';
import { planShow, type Show } from './show';
import { SKY_HOLD, skySpectacleOf, skySpectacles } from './sightings';

const SITES: readonly LaunchSite[] = Array.from({ length: 5 }, (_, index) => ({
  x: 200 + index * 100,
  y: 0.1,
  z: 900,
}));

const slot = (): Spectacle => claimSpectacle(spectaclesFor(1), 'sky')!;

const show = planShow({ tier: 'medium', seed: 11, sites: SITES });

const burstAt = (shell: Show['shells'][number]): number => shell.launchAt + shell.rise;

describe('skySpectacleOf', () => {
  it('sees nothing before the first launch', () => {
    expect(skySpectacleOf(show, show.shells[0]!.launchAt - 0.01, slot())).toBe(false);
  });

  it('follows the first shell up its trail, and sits where it burst', () => {
    const first = show.shells[0]!;
    const out = slot();
    expect(skySpectacleOf(show, first.launchAt + first.rise / 2, out)).toBe(true);
    expect(out.y).toBeGreaterThan(first.site.y);
    expect(out.y).toBeLessThan(first.burstY);
    expect(skySpectacleOf(show, burstAt(first) + 0.01, out)).toBe(true);
    expect(out.age).toBeCloseTo(burstAt(first) + 0.01 - first.launchAt, 5);
    expect(out.clap).toBe(false);
  });

  it('sits at the middle of the shells that burst lately, stronger the more of them', () => {
    const at = show.finaleFrom + 3;
    const recent = show.shells.filter(
      (shell) => burstAt(shell) <= at && at - burstAt(shell) <= SKY_HOLD,
    );
    const rising = show.shells.filter((shell) => shell.launchAt <= at && burstAt(shell) > at);
    expect(recent.length).toBeGreaterThan(1);
    const out = slot();
    expect(skySpectacleOf(show, at, out)).toBe(true);
    if (rising.length === 0) {
      const middle = recent.reduce((sum, shell) => sum + shell.burstX, 0) / recent.length;
      expect(out.x).toBeCloseTo(middle, 3);
    }
    const lone = slot();
    skySpectacleOf(show, burstAt(show.shells[0]!) + 0.01, lone);
    expect(out.strength).toBeGreaterThan(lone.strength);
  });

  it('asks for applause from the finale on, until the burnt-out show is past its hold', () => {
    const out = slot();
    skySpectacleOf(show, show.finaleFrom - 0.01, out);
    expect(out.clap).toBe(false);
    expect(skySpectacleOf(show, show.finaleFrom + 0.5, out)).toBe(true);
    expect(out.clap).toBe(true);
    expect(skySpectacleOf(show, show.length + SKY_HOLD - 0.01, out)).toBe(true);
    expect(out.clap).toBe(true);
    expect(skySpectacleOf(show, show.length + SKY_HOLD + 0.01, out)).toBe(false);
  });

  it('sees nothing of a show with no shells', () => {
    const empty = planShow({ tier: 'small', seed: 1, sites: [] });
    expect(skySpectacleOf(empty, 5, slot())).toBe(false);
  });
});

describe('skySpectacles', () => {
  it('adds the show’s spectacle, and takes no slot for no show or a moment with none', () => {
    const spectacles = spectaclesFor(2);
    skySpectacles(null, 5, spectacles);
    expect(spectacles.count).toBe(0);
    skySpectacles(show, show.shells[0]!.launchAt - 0.01, spectacles);
    expect(spectacles.count).toBe(0);
    skySpectacles(show, show.finaleFrom, spectacles);
    expect(spectacles.count).toBe(1);
    expect(spectacles.items[0]!.kind).toBe('sky');
  });
});
