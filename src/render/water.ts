import * as THREE from 'three';
import { MAP_HALF } from '../config';
import { waterGrid } from '../world/water';
import { MeshBuilder } from './meshBuilder';

/**
 * Rivers, lakes and sea as flat bands by depth (sandy bank, shallows, open
 * water, deep channel), traced with marching squares so shorelines are smooth.
 * Static: built once.
 */
const BANDS: { th: number; y: number; color: string }[] = [
  { th: -7, y: 0.012, color: '#e3d29a' }, // sand and mud banks
  { th: 0, y: 0.022, color: '#6ccbe6' }, // shallows
  { th: 9, y: 0.028, color: '#3fa6dc' },
  { th: 28, y: 0.034, color: '#2c82c6' }, // deep channel and open sea
];
const STEP = 1; // grid cells per marching-squares cell (8 m)

export function buildWaterGeometry(): THREE.BufferGeometry {
  const { f, n, cell } = waterGrid();
  const m = new MeshBuilder();
  const S = cell * STEP, M = Math.floor((n - 1) / STEP);
  const v = (i: number, j: number) => f[j * STEP * n + i * STEP];
  const X = (i: number) => -MAP_HALF + i * S;
  for (const band of BANDS) {
    const { th, y, color } = band;
    const P = (x: number, yy: number) => [x, y, -yy];
    for (let j = 0; j < M; j++) {
      let run = -1; // start of a run of fully-covered cells
      for (let i = 0; i <= M; i++) {
        const c = i < M ? [v(i, j), v(i + 1, j), v(i + 1, j + 1), v(i, j + 1)] : null;
        const full = c !== null && c.every((x) => x > th);
        if (full) { if (run < 0) run = i; continue; }
        if (run >= 0) { m.quad(P(X(run), X(j)), P(X(i), X(j)), P(X(i), X(j + 1)), P(X(run), X(j + 1)), color, [0, 1, 0]); run = -1; }
        if (!c || c.every((x) => x <= th)) continue;
        // Partly covered: the covered part of the cell as a polygon (corners in counter-clockwise order).
        const cx = [X(i), X(i + 1), X(i + 1), X(i)], cy = [X(j), X(j), X(j + 1), X(j + 1)];
        const poly: number[][] = [];
        for (let k = 0; k < 4; k++) {
          const k1 = (k + 1) % 4, a = c[k] > th, b = c[k1] > th;
          if (a) poly.push(P(cx[k], cy[k]));
          if (a !== b) {
            const t = (th - c[k]) / (c[k1] - c[k]);
            poly.push(P(cx[k] + (cx[k1] - cx[k]) * t, cy[k] + (cy[k1] - cy[k]) * t));
          }
        }
        for (let k = 1; k < poly.length - 1; k++) m.tri(poly[0], poly[k], poly[k + 1], color, [0, 1, 0]);
      }
    }
  }
  return m.build();
}
