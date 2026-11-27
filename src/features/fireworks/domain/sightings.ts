import { claimSpectacle, type Spectacle, type Spectacles } from '../../crowd/domain/spectacle';
import { MAX_RISE } from './shells';
import { firstLaunchedFrom, type Show, type Shell } from './show';

// Seconds of playhead a burst keeps heads turned towards it after it goes off.
export const SKY_HOLD = 2;

// One shell already catches the eye; a dozen at once is as strong as a show gets.
const SKY_BASE = 0.35;
const SKY_PER_SHELL = 0.1;
// A rising trail is a smaller thing to look at than a burst.
const RISING_WEIGHT = 0.5;
// Once the finale has burnt out, the applause it gets.
const AFTER_STRENGTH = 0.6;

interface Tally {
  x: number;
  y: number;
  z: number;
  weight: number;
}

// Written into, so a frame allocates nothing.
const tally: Tally = { x: 0, y: 0, z: 0, weight: 0 };

function burst(shell: Shell): void {
  tally.x += shell.burstX;
  tally.y += shell.burstY;
  tally.z += shell.burstZ;
  tally.weight += 1;
}

function count(shell: Shell, playhead: number): void {
  const burstAt = shell.launchAt + shell.rise;
  if (burstAt <= playhead) {
    if (playhead - burstAt <= SKY_HOLD) burst(shell);
    return;
  }
  // Along the trail, so heads follow it up.
  const through = (playhead - shell.launchAt) / shell.rise;
  const { site } = shell;
  tally.x += (site.x + (shell.burstX - site.x) * through) * RISING_WEIGHT;
  tally.y += (site.y + (shell.burstY - site.y) * through) * RISING_WEIGHT;
  tally.z += (site.z + (shell.burstZ - site.z) * through) * RISING_WEIGHT;
  tally.weight += RISING_WEIGHT;
}

function emptyTally(): void {
  tally.x = 0;
  tally.y = 0;
  tally.z = 0;
  tally.weight = 0;
}

function tallyInAir(shells: readonly Shell[], playhead: number): void {
  emptyTally();
  const from = firstLaunchedFrom(shells, playhead - SKY_HOLD - MAX_RISE);
  for (let index = from; index < shells.length; index++) {
    const shell = shells[index]!;
    if (shell.launchAt > playhead) break;
    count(shell, playhead);
  }
}

function tallyFinale(show: Show): void {
  emptyTally();
  const from = firstLaunchedFrom(show.shells, show.finaleFrom);
  for (let index = from; index < show.shells.length; index++) burst(show.shells[index]!);
}

function placeAt(out: Spectacle, strength: number): void {
  out.x = tally.x / tally.weight;
  out.y = tally.y / tally.weight;
  out.z = tally.z / tally.weight;
  out.strength = Math.min(1, strength);
}

// The whole show as one spectacle: where the shells in the air and lately burst are. After the
// finale has burnt out it lingers where the finale was, for the applause.
export function skySpectacleOf(show: Show, playhead: number, out: Spectacle): boolean {
  const first = show.shells[0];
  if (!first || playhead < first.launchAt || playhead > show.length + SKY_HOLD) return false;
  out.age = playhead - first.launchAt;
  out.clap = playhead >= show.finaleFrom;
  tallyInAir(show.shells, playhead);
  if (tally.weight > 0) {
    placeAt(out, SKY_BASE + SKY_PER_SHELL * tally.weight);
    return true;
  }
  if (!out.clap) return false;
  tallyFinale(show);
  if (tally.weight === 0) return false;
  placeAt(out, AFTER_STRENGTH);
  return true;
}

// The show's spectacle into `out` when it has one; nothing for no show, or a quiet moment of one.
export function skySpectacles(show: Show | null, playhead: number, out: Spectacles): void {
  const slot = show ? claimSpectacle(out, 'sky') : null;
  if (slot && !skySpectacleOf(show!, playhead, slot)) out.count--;
}
