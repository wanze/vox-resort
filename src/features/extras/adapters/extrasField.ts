// The crowd field draws them, over a crowd nobody steers: placed every frame from the extras,
// so poses, the walk cycle and what they push come with it, at no second figure shader.

import type { Group } from 'three/webgpu';
import type { BakedLightVolume } from '../../lighting/adapters/bakedLightVolume';
import { SHOWN, type DrawnAs } from '../../choreography/domain/casting';
import {
  buildCrowdField,
  type CrowdField,
  type PushedModels,
  type ToolModels,
} from '../../crowd/adapters/crowdField';
import { createCrowd, holdAt } from '../../crowd/domain/crowd';
import { walkNetworkFor } from '../../crowd/domain/walkNetwork';
import type { DetailView } from '../../rendering/domain/levelOfDetail';
import type { ModelGeometry } from '../../rendering/adapters/voxelMeshBuilder';
import { EXTRA_PROP, type Extras } from '../domain/extras';

export interface ExtrasField {
  readonly group: Group;
  readonly drawCalls: number;
  readonly triangleCount: number;
  readonly drawnCount: number;
  // Writes where the extras are now; dt and scale as the crowd's, for the walk cycle.
  advance(dt: number, scale: number): void;
  setView(view: DetailView | null): void;
  dispose(): void;
}

export interface ExtrasFieldOptions {
  readonly extras: Extras;
  // An extra's model indexes this.
  readonly models: readonly ModelGeometry[];
  readonly lightVolume?: BakedLightVolume | null;
  // Left out, nobody is drawn pushing a rake.
  readonly rake?: ModelGeometry;
  // By EXTRA_PROP: what is drawn for an extra pushing it. Left out, nothing is.
  readonly pushes?: ReadonlyMap<number, ModelGeometry>;
  // What is held rather than pushed, as a waiter's tray; left out, nothing is.
  readonly tools?: ToolModels;
}

// Two paving tiles, so the crowd has an edge and counts its bodies on the plot: nothing reads
// where it walks them, since every one of them is drawn placed or hidden.
const NOWHERE = walkNetworkFor({
  paved: [
    { tileX: 0, tileZ: 0, y: 0 },
    { tileX: 1, tileZ: 0, y: 0 },
  ],
  levelOf: () => 0,
  shore: null,
  tilesX: 2,
});

function drawnAsOf(extras: Extras): DrawnAs {
  const { capacity } = extras;
  return {
    shown: new Uint8Array(capacity).fill(SHOWN.hidden),
    // The extras' own arrays: what they write is what is drawn.
    x: extras.x,
    y: extras.y,
    z: extras.z,
    heading: extras.heading,
    pose: extras.pose,
    chair: new Uint8Array(capacity),
    party: new Int32Array(capacity).fill(-1),
    mingles: new Uint8Array(capacity),
    lastWaiting: new Uint8Array(capacity),
  };
}

function pushesOf(extras: Extras, options: ExtrasFieldOptions): PushedModels {
  const byProp = new Map(options.pushes ?? []);
  if (options.rake) byProp.set(EXTRA_PROP.rake, options.rake);
  const props = [...byProp.keys()];
  // Indexed by the prop's code, which is a byte.
  const modelOf = new Int8Array(256).fill(-1);
  for (const [model, prop] of props.entries()) modelOf[prop] = model;
  return { models: [...byProp.values()], of: (extra) => modelOf[extras.prop[extra]!] ?? -1 };
}

export function buildExtrasField(options: ExtrasFieldOptions): ExtrasField {
  const { extras, models } = options;
  const crowd = createCrowd({
    network: NOWHERE,
    count: extras.capacity,
    variants: Math.max(1, models.length),
    variantOf: (extra) => extras.model[extra] ?? 0,
    seed: 1,
    roamsBeach: false,
  });
  // Held, so stepping them is all but free: a body walking a two-tile graph arrives every frame.
  for (let extra = 0; extra < extras.capacity; extra++) holdAt(crowd, extra, 0, 0, 0, 0);
  const drawnAs = drawnAsOf(extras);
  const field: CrowdField = buildCrowdField({
    crowd,
    models,
    lightVolume: options.lightVolume ?? null,
    drawnAs,
    joinsIn: false,
    pushes: pushesOf(extras, options),
    ...(options.tools ? { tools: options.tools } : {}),
  });
  // Answers whether anybody is shown.
  const show = (): boolean => {
    let any = false;
    for (let extra = 0; extra < extras.capacity; extra++) {
      const shown = extras.shown[extra] === 1;
      drawnAs.shown[extra] = shown ? SHOWN.placed : SHOWN.hidden;
      any ||= shown;
    }
    return any;
  };
  // Most of the day nobody is out, and a field with nobody to draw has nothing to write.
  let drewAny = true;
  return {
    group: field.group,
    get drawCalls() {
      return field.drawCalls;
    },
    get triangleCount() {
      return field.triangleCount;
    },
    get drawnCount() {
      return field.drawnCount;
    },
    advance(dt, scale) {
      const any = show();
      // The extras write the arrays the field draws in place, on any frame.
      if (any || drewAny) {
        field.touch();
        field.advance(dt, scale);
      }
      drewAny = any;
    },
    setView(view) {
      field.setView(view);
    },
    dispose() {
      field.dispose();
    },
  };
}
