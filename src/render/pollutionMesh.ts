import * as THREE from 'three';
import { MAP_HALF } from '../config';
import { POLL_CELL, type Living } from '../world/living';

/** Each field's colours: from a light tint where there is a little to a heavy one where there is a lot (r, g, b at none and at full). */
const TINTS = {
  air: [[0.62, 0.42, 0.2], [0.32, 0.17, 0.38]], // a thin yellow-brown haze to a thick purple-brown smog
  ground: [[0.66, 0.6, 0.3], [0.36, 0.24, 0.1]], // tainted straw to poisoned brown
  noise: [[0.8, 0.3, 0.6], [0.55, 0.05, 0.4]], // pink to loud magenta
} as const;

/**
 * Pollution view: a haze over every cell of the pollution field (or the ground or noise field) that has any,
 * thicker where it is worse. With a `palette` (a colour per group) and a survey that apportioned blame, each
 * cell of the air takes the colour of whoever most of its pollution comes from.
 */
export function buildPollutionOverlay(living: Living, palette?: string[], field: keyof typeof TINTS = 'air'): THREE.Mesh {
  const whose = palette && field === 'air' ? living.whose : null, tint = new THREE.Color();
  const f = field === 'air' ? living.pollution : field === 'ground' ? living.ground : living.noise, n = Math.round(Math.sqrt(f.length));
  const [lo, hi] = TINTS[field];
  const pos: number[] = [], col: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const v = f[j * n + i];
    if (v < 0.04) continue;
    const x0 = -MAP_HALF + i * POLL_CELL, y0 = -MAP_HALF + j * POLL_CELL, x1 = x0 + POLL_CELL, y1 = y0 + POLL_CELL, h = 0.7;
    pos.push(x0, h, -y0, x1, h, -y0, x1, h, -y1, x0, h, -y0, x1, h, -y1, x0, h, -y1);
    const t = Math.min(1, v), a = Math.min(0.78, 0.12 + t * 0.7);
    if (whose && palette) {
      tint.set(palette[whose[j * n + i]] ?? palette[0]);
      for (let k = 0; k < 6; k++) col.push(tint.r, tint.g, tint.b, Math.min(0.82, 0.22 + t * 0.6));
    } else for (let k = 0; k < 6; k++) col.push(lo[0] + (hi[0] - lo[0]) * t, lo[1] + (hi[1] - lo[1]) * t, lo[2] + (hi[2] - lo[2]) * t, a);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  return mesh;
}
