import { unitAt } from '../../random/domain/hash';

// Texels across the footprint pattern, and the voxels it spans before it repeats: eight texels
// to a voxel, so a foot is a few texels long.
export const PRINT_TEXELS = 64;
export const PRINT_VOXELS = 8;

const PRINT_SEED = 0x5a1d_7e43;

// Steps in one repeat: at the most walked, the sand is covered in them.
const STEPS = 44;

// Each step's texels hold its rank, 1 to 255, and the rest 0: the shader shows the steps
// whose rank the sand's wear reaches, so more appear, one by one, as it is walked over. Wraps,
// so a step at the edge carries on across it and the pattern tiles.
export function paintFootprints(): Uint8Array {
  const texels = new Uint8Array(PRINT_TEXELS * PRINT_TEXELS);
  const put = (x: number, y: number, rank: number): void => {
    const u = ((Math.round(x) % PRINT_TEXELS) + PRINT_TEXELS) % PRINT_TEXELS;
    const v = ((Math.round(y) % PRINT_TEXELS) + PRINT_TEXELS) % PRINT_TEXELS;
    texels[v * PRINT_TEXELS + u] = Math.max(texels[v * PRINT_TEXELS + u]!, rank);
  };
  for (let step = 0; step < STEPS; step++) {
    const draw = (k: number): number => unitAt(PRINT_SEED + k, step);
    const rank = 1 + Math.floor(draw(3) * 254);
    footstep(put, draw(0) * PRINT_TEXELS, draw(1) * PRINT_TEXELS, draw(2) * Math.PI * 2, rank);
  }
  return texels;
}

// A left and a right foot a little apart, each a short oval along the way walked.
function footstep(
  put: (x: number, y: number, rank: number) => void,
  x: number,
  y: number,
  heading: number,
  rank: number,
): void {
  const along = { x: Math.sin(heading), y: Math.cos(heading) };
  const across = { x: along.y, y: -along.x };
  for (const [ahead, side] of [
    [-2, -1.5],
    [2, 1.5],
  ] as const) {
    const cx = x + along.x * ahead + across.x * side;
    const cy = y + along.y * ahead + across.y * side;
    for (let t = -2; t <= 2; t++) {
      for (const w of [-0.5, 0.5])
        put(cx + along.x * t + across.x * w, cy + along.y * t + across.y * w, rank);
    }
  }
}
