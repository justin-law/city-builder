import type { WaterSource } from '../world/water';

/**
 * A cell's water before its survey has come in: how much of each pixel of a square is water, from the low-resolution world (lowres/worker.ts),
 * as the same field as a survey's. Roads, trees and the water's bands all read it as they read any other, and it goes when the survey lands.
 */
const FAR = -60, OPEN = 64;

/** How much of a pixel is water (0 to 255), as metres inside the water or out of it. */
export const depthOf = (m: number): number => (m >= 128 ? ((m - 127.5) / 127.5) * OPEN : ((127.5 - m) / 127.5) * FAR);

/** `half`: half the side of the square the mask covers, in the cell's metres; y runs north in metres and south in the mask's rows. */
export function maskWater(mask: Uint8Array, size: number, half: number): WaterSource {
  const at = (x: number, y: number): number => {
    const gx = Math.max(0, Math.min(size - 1.001, ((x + half) / (2 * half)) * size - 0.5)), gy = Math.max(0, Math.min(size - 1.001, ((half - y) / (2 * half)) * size - 0.5));
    const i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j, k = j * size + i;
    return (mask[k] * (1 - fx) + mask[k + 1] * fx) * (1 - fy) + (mask[k + size] * (1 - fx) + mask[k + size + 1] * fx) * fy;
  };
  const patch = (x0: number, y0: number, step: number, nx: number, ny: number): Float32Array | number => {
    const out = new Float32Array(nx * ny);
    let same = true;
    const first = at(x0, y0);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const m = at(x0 + i * step, y0 + j * step);
      if (m !== first) same = false;
      out[j * nx + i] = depthOf(m);
    }
    return same ? depthOf(first) : out;
  };
  return {
    patch,
    tile: () => { throw new Error('A cell\'s low-resolution water is only ever asked for by patches (online/windowWater.ts).'); },
    grid(x0, y0, step, nx, ny) { const g = patch(x0, y0, step, nx, ny); return typeof g === 'number' ? new Float32Array(nx * ny).fill(g) : g; },
    beach: () => false,
  };
}
