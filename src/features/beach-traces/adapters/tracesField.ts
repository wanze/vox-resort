// One mesh of flat quads over the open sand, written once: what changes is a texture of how
// walked over each cell is, sampled where the fragment lies, so the prints run on across tile
// edges and never show the tiles they are drawn on.

import {
  ClampToEdgeWrapping,
  DataTexture,
  Group,
  InstancedMesh,
  LinearFilter,
  Matrix4,
  MeshBasicNodeMaterial,
  NoColorSpace,
  PlaneGeometry,
  RedFormat,
  RepeatWrapping,
  RGFormat,
  UnsignedByteType,
} from 'three/webgpu';
import {
  float,
  fract,
  max,
  oneMinus,
  positionWorld,
  select,
  smoothstep,
  step,
  texture,
  vec2,
  vec3,
} from 'three/tsl';
import { TILE_VOXELS } from '../../../../voxel-gen/voxelgen.ts';
import { CELL_VOXELS, packTraces, type SandRect, type Traces } from '../domain/traces';
import { paintFootprints, PRINT_TEXELS, PRINT_VOXELS } from '../domain/tracesAtlas';

// A hair over the sand and under every path slab, so paving laid on the beach hides them.
const TRACE_LIFT = 0.04;

// Black, as the blob shadows are: a darker sand by day, and by night darker still rather than
// a colour lighter than the moonlit sand round it.
const PRINT_ALPHA = 0.16;
const STRIPE_ALPHA = 0.3;

// Voxels between the tines' grooves, which run along x, the way the lanes go along the shore.
const STRIPE_PERIOD = 2;

// A second pass over the pattern, larger and offset, so its repeat does not read as a grid.
const SECOND_SCALE = 1.37;
const SECOND_SHIFT = 0.31;

export interface TracesField {
  readonly group: Group;
  readonly drawCalls: number;
  readonly triangleCount: number;
  write(traces: Traces): void;
  dispose(): void;
}

function dataTexture(
  data: Uint8Array,
  width: number,
  height: number,
  format: typeof RedFormat | typeof RGFormat,
): DataTexture {
  const tex = new DataTexture(data, width, height);
  tex.format = format;
  tex.type = UnsignedByteType;
  tex.colorSpace = NoColorSpace;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = false;
  // One or two bytes a texel: WebGL2's default of four would shear rows of other widths.
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

function traceMaterial(traces: Traces, wear: DataTexture, prints: DataTexture) {
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const x = positionWorld.x;
  const z = positionWorld.z;
  const cells = vec2(
    x.sub(traces.firstX * TILE_VOXELS).div(Math.max(1, traces.width) * CELL_VOXELS),
    z.sub(traces.firstZ * TILE_VOXELS).div(Math.max(1, traces.height) * CELL_VOXELS),
  );
  const cell = texture(wear, cells);
  const walked = cell.r;
  const raked = cell.g;
  const ground = vec2(x, z).div(PRINT_VOXELS);
  const rank = max(
    texture(prints, ground).r,
    texture(
      prints,
      vec2(z, x.negate())
        .div(PRINT_VOXELS * SECOND_SCALE)
        .add(SECOND_SHIFT),
    ).r,
  );
  // A step shows once the wear reaches its rank, so more appear as the sand is walked over.
  const threshold = oneMinus(walked);
  const shown = smoothstep(threshold, threshold.add(0.04), rank).mul(step(0.002, rank));
  const along = fract(z.div(STRIPE_PERIOD));
  const groove = select(
    along.lessThan(0.25),
    float(0.6),
    select(along.lessThan(0.5), float(0.25), float(0)),
  );
  const stripes = groove.mul(raked).mul(oneMinus(smoothstep(0, 0.5, walked)));
  material.colorNode = vec3(0, 0, 0);
  material.opacityNode = max(shown.mul(PRINT_ALPHA), stripes.mul(STRIPE_ALPHA));
  return material;
}

const scratch = new Matrix4();

export function buildTracesField(
  traces: Traces,
  rects: readonly SandRect[],
  y: number,
): TracesField {
  const group = new Group();
  group.name = 'beach-traces';
  const data = new Uint8Array(Math.max(1, traces.trodden.length) * 2);
  packTraces(traces, data);
  const wear = dataTexture(data, Math.max(1, traces.width), Math.max(1, traces.height), RGFormat);
  wear.wrapS = ClampToEdgeWrapping;
  wear.wrapT = ClampToEdgeWrapping;
  const prints = dataTexture(paintFootprints(), PRINT_TEXELS, PRINT_TEXELS, RedFormat);
  prints.wrapS = RepeatWrapping;
  prints.wrapT = RepeatWrapping;
  const geometry = new PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);
  const material = traceMaterial(traces, wear, prints);
  const count = traces.tiles.length;
  const mesh = new InstancedMesh(geometry, material, Math.max(1, count));
  mesh.name = 'beach-traces';
  // One mesh along the whole beach, which a frustum test would only ever find in view.
  mesh.frustumCulled = false;
  // Flat on the ground under the blob shadows, which darken it further where something stands.
  mesh.renderOrder = 1;
  for (const [slot, rect] of rects.entries()) {
    scratch
      .makeScale(rect.x1 - rect.x0, 1, rect.z1 - rect.z0)
      .setPosition((rect.x0 + rect.x1) / 2, y + TRACE_LIFT, (rect.z0 + rect.z1) / 2);
    mesh.setMatrixAt(slot, scratch);
  }
  mesh.count = count;
  mesh.visible = count > 0;
  group.add(mesh);

  return {
    group,
    get drawCalls() {
      return count > 0 ? 1 : 0;
    },
    get triangleCount() {
      return count * 2;
    },
    write(next) {
      packTraces(next, data);
      wear.needsUpdate = true;
    },
    dispose() {
      mesh.dispose();
      geometry.dispose();
      material.dispose();
      wear.dispose();
      prints.dispose();
      group.clear();
    },
  };
}
