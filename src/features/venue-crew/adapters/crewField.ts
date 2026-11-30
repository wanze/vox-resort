// The venues' crew, drawn: nothing here is saved or read by the sim. Who stands where follows
// from the places and which venues are open, so a load or an edit finds them at their posts.

import type { Group } from 'three/webgpu';
import type { VenuePlaces } from '../../choreography/domain/places';
import { buildExtrasField } from '../../extras/adapters/extrasField';
import { createExtras, EXTRA_PROP, standing } from '../../extras/domain/extras';
import type { BakedLightVolume } from '../../lighting/adapters/bakedLightVolume';
import type { DetailView } from '../../rendering/domain/levelOfDetail';
import type { ModelGeometry } from '../../rendering/adapters/voxelMeshBuilder';
import { crewOf, performCrew, type CrewPost } from '../domain/crew';

export interface CrewWorld {
  // The act clock, in seconds, as the guests' acts are timed.
  readonly clock: number;
  // A venue opens and shuts on the tick, so it is asked again only when the tick moves on.
  readonly ticks: number;
  readonly open: (venue: number) => boolean;
  // Guests inside, so the crew have somebody to work for.
  readonly busy: (venue: number) => boolean;
}

export interface CrewField {
  readonly group: Group;
  readonly drawCalls: number;
  readonly triangleCount: number;
  // On an edit, which builds and pulls down bars and renumbers the venues.
  replan(places: readonly VenuePlaces[]): void;
  advance(dt: number, scale: number, world: CrewWorld): void;
  setView(view: DetailView | null): void;
  dispose(): void;
}

export interface CrewFieldOptions {
  // In turn, bar crew and kitchen crew; left out, the posts are kept unseen.
  readonly models: readonly ModelGeometry[];
  readonly tray?: ModelGeometry;
  readonly lightVolume?: BakedLightVolume | null;
}

// Room for the bars an edit may add after the field is built; past it, their crew are not drawn.
const SPARE_CREW = 8;

const postsIn = (places: readonly VenuePlaces[]): number =>
  places.reduce((sum, venue) => sum + (venue.crew?.length ?? 0), 0);

// The posts change only when a venue opens or shuts, so a frame mostly compares a few bytes.
function openMask(
  places: readonly VenuePlaces[],
  open: (venue: number) => boolean,
  into: number[],
) {
  let changed = into.length !== places.length;
  into.length = places.length;
  for (let venue = 0; venue < places.length; venue++) {
    const now = places[venue]!.crew ? Number(open(venue)) : 0;
    if (into[venue] !== now) changed = true;
    into[venue] = now;
  }
  return changed;
}

export function buildCrewField(
  first: readonly VenuePlaces[],
  options: CrewFieldOptions,
): CrewField {
  const kinds = Math.max(1, options.models.length);
  const extras = createExtras(
    Array.from({ length: postsIn(first) + SPARE_CREW }, (_, extra) => extra % kinds),
  );
  const people = buildExtrasField({
    extras,
    models: options.models,
    lightVolume: options.lightVolume ?? null,
    ...(options.tray
      ? {
          tools: {
            models: { trayLoaded: options.tray },
            toolOf: (extra) => (extras.prop[extra] === EXTRA_PROP.tray ? 'trayLoaded' : null),
          },
        }
      : {}),
  });
  let places = first;
  let posts: readonly CrewPost[] = [];
  const mask: number[] = [];
  let stale = true;
  let askedAt = Number.NaN;
  const at = standing();
  const drawn = options.models.length > 0;

  // True when the open venues moved since they were last asked, which is once a tick.
  const reopened = (world: CrewWorld): boolean => {
    if (!stale && world.ticks === askedAt) return false;
    askedAt = world.ticks;
    const moved = openMask(places, world.open, mask) || stale;
    stale = false;
    return moved;
  };

  return {
    group: people.group,
    get drawCalls() {
      return people.drawCalls;
    },
    get triangleCount() {
      return people.triangleCount;
    },
    replan(next) {
      places = next;
      stale = true;
    },
    advance(dt, scale, world) {
      if (reopened(world) && drawn) posts = crewOf(places, (venue) => mask[venue] === 1);
      performCrew(extras, posts, world.clock, at, world.busy);
      people.advance(dt, scale);
    },
    setView(view) {
      people.setView(view);
    },
    dispose() {
      people.dispose();
    },
  };
}
