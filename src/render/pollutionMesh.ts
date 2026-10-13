import * as THREE from 'three';
import { MAP_HALF } from '../config';
import { POLL_CELL, type Living } from '../world/living';

/**
 * Pollution view: a haze over every cell of the pollution field that has any, thicker where it is worse.
 * With a `palette` (a colour per group) and a survey that apportioned blame, each cell takes the colour of
 * whoever most of its pollution comes from.
 */
export function buildPollutionOverlay(living: Living, palette?: string[]): THREE.Mesh {
  const whose = palette ? living.whose : null, tint = new THREE.Color();
  const f = living.pollution, n = Math.round(Math.sqrt(f.length));
  const pos: number[] = [], col: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const v = f[j * n + i];
    if (v < 0.04) continue;
    const x0 = -MAP_HALF + i * POLL_CELL, y0 = -MAP_HALF + j * POLL_CELL, x1 = x0 + POLL_CELL, y1 = y0 + POLL_CELL, h = 0.7;
    pos.push(x0, h, -y0, x1, h, -y0, x1, h, -y1, x0, h, -y0, x1, h, -y1, x0, h, -y1);
    // From a thin yellow-brown haze to a thick purple-brown smog.
    const t = Math.min(1, v), a = Math.min(0.78, 0.12 + t * 0.7);
    if (whose && palette) {
      tint.set(palette[whose[j * n + i]] ?? palette[0]);
      for (let k = 0; k < 6; k++) col.push(tint.r, tint.g, tint.b, Math.min(0.82, 0.22 + t * 0.6));
    } else for (let k = 0; k < 6; k++) col.push(0.62 - 0.3 * t, 0.42 - 0.25 * t, 0.2 + 0.18 * t, a);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  return mesh;
}
