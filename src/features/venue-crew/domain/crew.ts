import type { CrewPlace, VenuePlaces } from '../../choreography/domain/places';
import { RESTING, WALK_SPEED } from '../../crowd/domain/crowd';
import {
  EXTRA_PROP,
  hideExtra,
  showExtra,
  type Extras,
  type Standing,
} from '../../extras/domain/extras';
import { mix, unitOf } from '../../random/domain/hash';
import { DRAWN_POSE, poseWith } from '../../rendering/domain/poses';

export interface CrewPost {
  readonly venue: number;
  readonly place: CrewPlace;
  // Hashed from where the spot is, so two bartenders side by side do not keep time.
  readonly salt: number;
}

// Seconds, in the act clock: a few shakes, then a pause to pour.
const SHAKE_BEAT = 0.45;
const SHAKE_EVERY = 7;
const SHAKE_FOR = 4;
// A slow stir, the arm kept low over the pot: strike's progress past this lifts it to the chin.
const STIR_BEAT = 1.3;
const STIR_REACH = 0.15;
// Something handed over the counter in about half of these slots, over the middle of one.
const SERVE_SLOT = 6;
const SERVE_CHANCE = 0.5;
const SERVE_FOR = 2;
const SERVE_REACH = 0.4;
// A table server stops at each stop to set a glass down, and walks the round there and back.
const TABLE_PAUSE = 3;
const TABLE_SPEED = WALK_SPEED * 0.8;

const saltOf = (place: CrewPlace): number =>
  mix(mix(Math.round(place.x * 2)) + Math.round(place.z * 2) * 1024);

// Every crew place of the venues open now, in venue order; a shut bar is stood empty.
export function crewOf(
  places: readonly VenuePlaces[],
  open: (venue: number) => boolean,
): CrewPost[] {
  const posts: CrewPost[] = [];
  for (const [venue, venuePlaces] of places.entries()) {
    if (!venuePlaces.crew || !open(venue)) continue;
    for (const place of venuePlaces.crew) posts.push({ venue, place, salt: saltOf(place) });
  }
  return posts;
}

const turnsOf = (clock: number, period: number, salt: number): number =>
  clock / period + unitOf(mix(salt + 1));

const shareOf = (clock: number, period: number, salt: number): number => {
  const turns = turnsOf(clock, period, salt);
  return turns - Math.floor(turns);
};

function standAt(place: CrewPlace, pose: number, out: Standing): void {
  out.x = place.x;
  out.y = place.y;
  out.z = place.z;
  out.heading = place.heading;
  out.pose = pose;
  out.prop = EXTRA_PROP.none;
}

function shakePose(post: CrewPost, clock: number): number {
  const into = shareOf(clock, SHAKE_EVERY, post.salt) * SHAKE_EVERY;
  if (into >= SHAKE_FOR) return RESTING.standing;
  return poseWith(DRAWN_POSE.shake, shareOf(clock, SHAKE_BEAT, post.salt));
}

function stirPose(post: CrewPost, clock: number): number {
  const stroke = Math.sin(shareOf(clock, STIR_BEAT, post.salt) * 2 * Math.PI);
  return poseWith(DRAWN_POSE.strike, ((1 + stroke) / 2) * STIR_REACH);
}

// Up to SERVE_REACH and back down over the window, so the arms ease out and in.
function servePose(post: CrewPost, clock: number): number {
  const turns = turnsOf(clock, SERVE_SLOT, post.salt);
  const slot = Math.floor(turns);
  if (unitOf(mix(post.salt + mix(slot))) >= SERVE_CHANCE) return RESTING.standing;
  const into = (turns - slot) * SERVE_SLOT;
  const start = (SERVE_SLOT - SERVE_FOR) / 2;
  if (into < start || into >= start + SERVE_FOR) return RESTING.standing;
  return poseWith(DRAWN_POSE.reach, Math.sin(((into - start) / SERVE_FOR) * Math.PI) * SERVE_REACH);
}

const legSeconds = (stops: CrewPlace['stops'], from: number, to: number): number =>
  Math.hypot(stops[to]!.x - stops[from]!.x, stops[to]!.z - stops[from]!.z) / TABLE_SPEED;

// Out along the stops and back the same way, pausing at each to set a glass down; the spot is
// the first stop, where they pick up the next tray.
function walkTables(post: CrewPost, clock: number, out: Standing): void {
  const { place } = post;
  const { stops } = place;
  const legs = stops.length - 1;
  let round = 0;
  for (let leg = 0; leg < legs; leg++) round += 2 * (TABLE_PAUSE + legSeconds(stops, leg, leg + 1));
  let left = shareOf(clock, round, post.salt) * round;
  standAt(place, RESTING.standing, out);
  out.prop = EXTRA_PROP.tray;
  for (let step = 0; step < 2 * legs; step++) {
    const from = step < legs ? step : 2 * legs - step;
    const to = step < legs ? step + 1 : from - 1;
    const at = stops[from]!;
    if (left < TABLE_PAUSE) {
      out.x = at.x;
      out.z = at.z;
      if (from > 0) out.pose = poseWith(DRAWN_POSE.reach, SERVE_REACH);
      return;
    }
    left -= TABLE_PAUSE;
    const walk = legSeconds(stops, from, to);
    if (left < walk) {
      const next = stops[to]!;
      const share = left / walk;
      out.x = at.x + (next.x - at.x) * share;
      out.z = at.z + (next.z - at.z) * share;
      out.heading = Math.atan2(next.x - at.x, next.z - at.z);
      out.pose = RESTING.none;
      return;
    }
    left -= walk;
  }
}

// With nobody in, the crew wait at their spot: a shaker going for an empty bar looks like a bug.
export function performPost(post: CrewPost, clock: number, out: Standing, busy = true): void {
  const { place } = post;
  if (!busy) standAt(place, RESTING.standing, out);
  else if (place.act === 'tables' && place.stops.length > 1) walkTables(post, clock, out);
  else if (place.act === 'shake') standAt(place, shakePose(post, clock), out);
  else if (place.act === 'cook') standAt(place, stirPose(post, clock), out);
  else standAt(place, servePose(post, clock), out);
}

// One extra per post, in order; past the posts, nobody is shown.
export function performCrew(
  extras: Extras,
  posts: readonly CrewPost[],
  clock: number,
  at: Standing,
  busy: (venue: number) => boolean = () => true,
): void {
  for (let extra = 0; extra < extras.capacity; extra++) {
    const post = posts[extra];
    if (!post) {
      hideExtra(extras, extra);
      continue;
    }
    performPost(post, clock, at, busy(post.venue));
    showExtra(extras, extra, at);
  }
}
