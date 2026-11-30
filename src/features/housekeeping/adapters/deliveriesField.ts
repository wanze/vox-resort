// The morning's couriers, drawn: nothing here is saved or read by the sim, and a load, an edit
// or a new day deals the rounds afresh from the clock.

import type { Group } from 'three/webgpu';
import type { BakedLightVolume } from '../../lighting/adapters/bakedLightVolume';
import {
  createExtras,
  EXTRA_PROP,
  hideExtra,
  showExtra,
  standing,
  type Extras,
  type Standing,
} from '../../extras/domain/extras';
import { buildExtrasField } from '../../extras/adapters/extrasField';
import type { ModelGeometry } from '../../rendering/adapters/voxelMeshBuilder';
import type { DetailView } from '../../rendering/domain/levelOfDetail';
import {
  deliveryRounds,
  stepCourier,
  type DeliveryRound,
  type DeliveryStop,
} from '../domain/deliveries';

export interface DeliveriesWorld {
  // Of the day, 0 to 24.
  readonly hour: number;
  readonly day: number;
  // The off-season's: nobody orders for a shut resort.
  readonly closed: boolean;
}

export interface DeliveriesField {
  readonly group: Group;
  readonly drawCalls: number;
  readonly triangleCount: number;
  // On an edit, which can build a shop, pull one down or move the paving to it.
  replan(stops: readonly DeliveryStop[]): void;
  advance(dt: number, scale: number, world: DeliveriesWorld): void;
  setView(view: DetailView | null): void;
  dispose(): void;
}

export interface DeliveriesFieldOptions {
  // Left out, the rounds are kept unseen.
  readonly courier?: ModelGeometry;
  readonly loaded?: ModelGeometry;
  readonly empty?: ModelGeometry;
  readonly lightVolume?: BakedLightVolume | null;
}

// Room for a few shops an edit may add after the field is built; past it, their couriers are
// not drawn.
const SPARE_COURIERS = 4;

function courierModelsOf(options: DeliveriesFieldOptions) {
  const pushes = new Map<number, ModelGeometry>();
  if (options.loaded) pushes.set(EXTRA_PROP.handTruck, options.loaded);
  if (options.empty) pushes.set(EXTRA_PROP.handTruckEmpty, options.empty);
  const models = options.courier ? [options.courier] : [];
  return { models, lightVolume: options.lightVolume ?? null, pushes };
}

function placeCouriers(
  extras: Extras,
  rounds: readonly DeliveryRound[],
  hour: number,
  at: Standing,
): void {
  for (let extra = 0; extra < extras.capacity; extra++) {
    const round = rounds[extra];
    if (round && stepCourier(round, hour, at)) showExtra(extras, extra, at);
    else hideExtra(extras, extra);
  }
}

export function buildDeliveriesField(
  first: readonly DeliveryStop[],
  options: DeliveriesFieldOptions,
): DeliveriesField {
  const extras = createExtras(Array.from({ length: first.length + SPARE_COURIERS }, () => 0));
  const people = buildExtrasField({ extras, ...courierModelsOf(options) });
  let stops = first;
  let rounds: readonly DeliveryRound[] = [];
  // NaN until the first frame, which deals the day it finds.
  let dealtFor = Number.NaN;
  const at = standing();

  return {
    group: people.group,
    get drawCalls() {
      return people.drawCalls;
    },
    get triangleCount() {
      return people.triangleCount;
    },
    replan(next) {
      stops = next;
      dealtFor = Number.NaN;
    },
    advance(dt, scale, world) {
      if (world.day !== dealtFor) {
        rounds = deliveryRounds(stops, world.day);
        dealtFor = world.day;
      }
      placeCouriers(extras, world.closed ? [] : rounds, world.hour, at);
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
