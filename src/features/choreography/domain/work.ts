import { RESTING } from '../../crowd/domain/crowd';
import { DRAWN_POSE, poseWith } from '../../rendering/domain/poses';
import { mix, unitOf } from '../../random/domain/hash';
import { WORK, type Cast } from './casting';
import { KNEEL } from './tools';
import { facingCalled, isBlowing, whistlePose, type Whistles } from './whistle';

// An animator's phrase: a few seconds of one move, then another, hashed.
const PHRASE = 2.4;
const SHOW_MOVES = [DRAWN_POSE.cheer, DRAWN_POSE.hop, DRAWN_POSE.strike] as const;
const STRIKE_BEAT = 0.6;
// A lifeguard looks this far either side of the water, once in about eighteen seconds, and in
// about half of the spells raises the binoculars for a while.
const SWEEP = 0.7;
const SWEEP_RATE = 0.35;
const LOOK_OUT_EVERY = 16;
const LOOK_OUT_FOR = 5;
// A broom's slow stroke, and the step either way a sweeper shuffles while at it.
const BROOM_BEAT = 1.6;
const SHUFFLE = 0.6;
const SHUFFLE_RATE = 0.9;
// The hammer goes in bursts.
const BURST_EVERY = 2;
const BURST_FOR = 0.8;
const HAMMER_BEAT = 0.25;
// The can held low and tipped a little further now and then; the shears snip at about a beat a
// second, with a pause to step along.
const POUR = { from: 0.1, to: 0.16 } as const;
const POUR_RATE = 0.5;
const SNIP_BEAT = 0.9;
const SNIP_EVERY = 6;
const SNIP_FOR = 4.5;

const phaseOf = (worker: number): number => unitOf(mix(mix(worker) + 1));

const share = (time: number, period: number): number => {
  const turns = time / period;
  return turns - Math.floor(turns);
};

function stand(cast: Cast, worker: number): void {
  cast.x[worker] = cast.workX[worker]!;
  cast.y[worker] = cast.workY[worker]!;
  cast.z[worker] = cast.workZ[worker]!;
  cast.heading[worker] = cast.workHeading[worker]!;
}

// Facing the mean of the venue's visitors where any are drawn, the way the art faces them if not.
function faceAudience(staff: Cast, worker: number, guests: Cast | null): void {
  const venue = staff.lastVenue[worker]!;
  const visitors = guests?.venues[venue]?.visitors;
  if (!guests || !visitors) return;
  let x = 0;
  let z = 0;
  let count = 0;
  for (let index = visitors.start; index < visitors.start + visitors.count; index++) {
    const person = guests.heldBy[index]!;
    if (person < 0) continue;
    x += guests.x[person]!;
    z += guests.z[person]!;
    count++;
  }
  if (count === 0) return;
  staff.heading[worker] = Math.atan2(x / count - staff.x[worker]!, z / count - staff.z[worker]!);
}

function show(staff: Cast, worker: number, guests: Cast | null, clock: number): void {
  stand(staff, worker);
  faceAudience(staff, worker, guests);
  const phrase = Math.floor(clock / PHRASE + phaseOf(worker));
  const move = SHOW_MOVES[mix(mix(worker) + phrase) % SHOW_MOVES.length]!;
  staff.pose[worker] =
    move === DRAWN_POSE.strike ? poseWith(move, share(clock, STRIKE_BEAT)) : move;
}

// The whistle only when somebody is called: see whistle.ts.
function watch(staff: Cast, worker: number, clock: number, whistles: Whistles | null): void {
  stand(staff, worker);
  if (whistles && isBlowing(whistles, worker, clock)) {
    staff.heading[worker] = facingCalled(staff, whistles, worker);
    staff.pose[worker] = whistlePose();
    return;
  }
  const phase = phaseOf(worker);
  staff.heading[worker]! += SWEEP * Math.sin(clock * SWEEP_RATE + phase * 2 * Math.PI);
  const time = clock + phase * LOOK_OUT_EVERY;
  const spell = Math.floor(time / LOOK_OUT_EVERY);
  const lookingOut = mix(mix(worker) + spell) % 2 === 0;
  const place = staff.places[staff.placeOf[worker]!];
  staff.pose[worker] =
    lookingOut && share(time, LOOK_OUT_EVERY) * LOOK_OUT_EVERY < LOOK_OUT_FOR
      ? DRAWN_POSE.binoculars
      : (place?.pose ?? RESTING.standing);
}

function sweep(staff: Cast, worker: number, clock: number): void {
  stand(staff, worker);
  const heading = staff.workHeading[worker]!;
  const step = SHUFFLE * Math.sin(clock * SHUFFLE_RATE + phaseOf(worker) * 2 * Math.PI);
  staff.x[worker]! += Math.cos(heading) * step;
  staff.z[worker]! -= Math.sin(heading) * step;
  staff.pose[worker] = poseWith(
    DRAWN_POSE.sweep,
    share(clock + phaseOf(worker) * BROOM_BEAT, BROOM_BEAT),
  );
}

function mend(staff: Cast, worker: number, clock: number): void {
  stand(staff, worker);
  staff.y[worker]! -= KNEEL;
  const time = clock + phaseOf(worker) * BURST_EVERY;
  const hammering = share(time, BURST_EVERY) * BURST_EVERY < BURST_FOR;
  staff.pose[worker] = hammering
    ? poseWith(DRAWN_POSE.strike, share(time, HAMMER_BEAT))
    : RESTING.standing;
}

// Down on a knee beside the bed, the can held out over it.
function water(staff: Cast, worker: number, clock: number): void {
  stand(staff, worker);
  staff.y[worker]! -= KNEEL;
  const tip = 0.5 + 0.5 * Math.sin(clock * POUR_RATE + phaseOf(worker) * 2 * Math.PI);
  staff.pose[worker] = poseWith(DRAWN_POSE.strike, POUR.from + (POUR.to - POUR.from) * tip);
}

function trim(staff: Cast, worker: number, clock: number): void {
  stand(staff, worker);
  const time = clock + phaseOf(worker) * SNIP_EVERY;
  const snipping = share(time, SNIP_EVERY) * SNIP_EVERY < SNIP_FOR;
  staff.pose[worker] = poseWith(DRAWN_POSE.shake, snipping ? share(time, SNIP_BEAT) : 0);
}

// Every frame: the staff at work at a venue, drawn at it working; the guests' cast says who the
// animator plays to, and the whistles who a lifeguard has just called.
export function performWork(
  staff: Cast,
  guests: Cast | null,
  clock: number,
  whistles: Whistles | null = null,
): void {
  for (let worker = 0; worker < staff.work.length; worker++) {
    const work = staff.work[worker];
    if (work === WORK.show) show(staff, worker, guests, clock);
    else if (work === WORK.watch) watch(staff, worker, clock, whistles);
    else if (work === WORK.sweep) sweep(staff, worker, clock);
    else if (work === WORK.mend) mend(staff, worker, clock);
    else if (work === WORK.water) water(staff, worker, clock);
    else if (work === WORK.trim) trim(staff, worker, clock);
  }
}
