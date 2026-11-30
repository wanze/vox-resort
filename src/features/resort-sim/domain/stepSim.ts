import type { EventStep } from '../../events/domain/eventRuns';
import { fadeFootfall, sampleFootfall } from '../../overlays/domain/overlays';
import { checkInDue } from '../../sim/domain/checkIn';
import { ageHappiness } from '../../sim/domain/happiness';
import { darknessAt } from '../../sim/domain/lamplight';
import { decayNeeds } from '../../sim/domain/needs';
import { countWalkers, fadePathCrowds, sampleCrush } from '../../sim/domain/pathCrowds';
import { restartNight } from '../../sim/domain/nightNoise';
import { fadePhotoHeat } from '../../sim/domain/photos';
import { cheerTheAudience } from '../../sim/domain/staff';
import { noteUse } from '../../sim/domain/venueUse';
import { weatherEffect } from '../../sim/domain/weather';
import { TICKS_PER_HOUR, type SimNow } from './simNow';
import type { SimState } from './simState';
import {
  burnOnTheBeach,
  frightenInTheCrowd,
  frightenInTheDark,
  hearSurroundings,
  judgeTheNight,
  surroundingsOf,
} from './visits';
import { ageBuildings, stepRenovations } from './ageing';
import { closeTheDay, payTheBills, rateTheDay } from './dayClose';
import { admitLaterWaves, runDay } from './arrivals';
import { offerTheDay } from './bookingSteps';
import {
  listenInTheNight,
  markNightOwls,
  refreshDj,
  refreshNightOut,
  settleTheNight,
} from './nights';
import { refreshKeen, runEvents } from './eventSteps';
import { refreshMoment } from './photoSteps';
import { keepStaffHours } from './staffing';
import { growTheGardens } from './gardening';
import { sendToTheSunrise } from './sunrise';
import { endSeason, seasonDueToEnd } from './seasonSteps';
import { batterTheShore, washUpAfterStorm } from './stormSteps';

// The checkInDue arithmetic over an hour: twelve ticks in a frame must not step over one.
const hourTurned = (from: number, to: number): boolean =>
  Math.floor(to / TICKS_PER_HOUR) > Math.floor((from - 1) / TICKS_PER_HOUR);

export interface SimHooks {
  readonly morning: () => void;
  readonly hourly: () => void;
  readonly heard: (steps: readonly EventStep[]) => void;
  // After the hour that ended a season, once its report is written and the gates are shut.
  readonly seasonEnded?: () => void;
}

export function stepSim(resort: SimState, clock: SimNow, ticks: number, hooks: SimHooks): void {
  // Home and up is as restful as asleep: an evening on the balcony must not send them out hungry.
  decayNeeds(
    resort.needs,
    resort.guests,
    ticks,
    weatherEffect(clock.weather),
    (person) => resort.router.isAsleep(person) || resort.router.awakeAtHome(person) >= 0,
  );
  // One tick at a time: a place freed on the first tick must let somebody in on the first.
  for (let tick = ticks; tick > 0; tick--) {
    resort.router.tick(clock.ticks - tick + 1);
    // Same tick as the guests', so a venue cleaned on the first tick is clean for whoever decides
    // next.
    resort.staffRouter.tick(clock.ticks - tick + 1);
  }
  keepStaffHours(resort, clock);
  // Once a frame, not once a tick: the inner loop is the router's, and a frame's sample is plenty.
  sampleFootfall(
    resort.footfall,
    resort.crowd.crowd.node,
    resort.guests.present,
    resort.happiness.level,
  );
  countWalkers(resort.pathCrowds, resort.crowd.crowd.node, resort.guests.present, (person) =>
    resort.router.holds(person),
  );
  sampleCrush(resort.pathCrowds);
  const { router } = resort;
  noteUse(
    resort.venueUse,
    resort.venues,
    (venue) => router.occupantsAt(venue) + router.queuedAt(venue),
    clock.ticks,
  );
  runEvents(resort, clock, ticks, hooks.heard);
  // After the events, so the fireworks starting this frame are in it.
  refreshMoment(resort, clock);
  // After the ticks, so a guest is charged for the line they were actually in.
  const { glow } = resort.events;
  frightenInTheDark(resort, darknessAt(clock.tickOfDay));
  frightenInTheCrowd(resort);
  listenInTheNight(resort, ticks / TICKS_PER_HOUR);
  ageHappiness(
    resort.happiness,
    resort.needs,
    resort.guests,
    (person) => resort.router.isWaitingAt(person),
    ticks,
    (person) => surroundingsOf(resort, person),
    (person) => glow[person]!,
  );
  // Over the whole run of ticks: twelve ticks in a frame must not step over the check-in hour.
  if (checkInDue(clock.ticks - ticks + 1, clock.ticks)) {
    // Before the bill, which charges for the wear.
    ageBuildings(resort, clock.day);
    // Before the bill, which it discounts.
    settleTheNight(resort);
    payTheBills(resort);
    // Before the day closes, so the night's verdicts count towards the day that earned them.
    judgeTheNight(resort, clock.ticks);
    restartNight(resort.nightNoise);
    rateTheDay(resort);
    closeTheDay(resort, clock.day);
    runDay(resort, clock.day);
    offerTheDay(resort, clock.day);
    resort.settled.clear();
    refreshKeen(resort, clock);
    refreshNightOut(resort, clock);
    // After the coaches and before the counters are wiped, which the advice reads.
    hooks.morning();
    resort.router.forgetTheDay();
    resort.thoughtDay.clear();
    fadeFootfall(resort.footfall);
    fadePathCrowds(resort.pathCrowds);
    fadePhotoHeat(resort.photos);
  }
  // After the morning's wipe, so the first hour of a day is heard in that day.
  if (hourTurned(clock.ticks - ticks + 1, clock.ticks)) {
    // Before the guests hear their surroundings, so the hour's wilting is what they see.
    growTheGardens(resort, clock.weather);
    hearSurroundings(resort, clock.ticks);
    burnOnTheBeach(resort, clock);
    batterTheShore(resort, clock);
    washUpAfterStorm(resort, clock);
    refreshKeen(resort, clock);
    refreshNightOut(resort, clock);
    markNightOwls(resort, clock);
    stepRenovations(resort, clock.ticks);
    if (seasonDueToEnd(resort, clock)) {
      endSeason(resort);
      hooks.seasonEnded?.();
    }
    hooks.hourly();
  }
  admitLaterWaves(resort, clock, ticks);
  sendToTheSunrise(resort, clock);
  refreshDj(resort, clock);
  // A booked event cheers its own audience, so a show on the same stage does not cheer them twice.
  cheerTheAudience(resort.needs, resort.guests.present, {
    performing: (venue) =>
      (resort.staffRouter.performingAt(venue) || resort.djOn[venue] === 1) &&
      resort.eventShowing[venue] !== 1,
    venueOf: (person) => resort.router.venueIndexOf(person),
    waiting: (person) => resort.router.isWaitingAt(person),
    venues: resort.venues.length,
    hours: ticks / TICKS_PER_HOUR,
  });
}
