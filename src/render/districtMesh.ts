import * as THREE from 'three';
import { DISTRICT_CELL, Districts } from '../world/districts';

/**
 * Districts as a wash of colour over the ground, with a darker rim where a
 * district ends, shown while districts are being painted or one is selected.
 * One mesh, rebuilt when a district changes.
 */
export function buildDistricts(ds: Districts): THREE.Group {
  const g = new THREE.Group();
  const pos: number[] = [], col: number[] = [], rim: number[] = [], rimCol: number[] = [];
  const c = new THREE.Color(), H = 0.4, half = DISTRICT_CELL / 2, W = 3;
  for (const d of ds.list) {
    c.set(d.color);
    const cells = ds.cellsOf(d.id), mine = new Set(cells);
    for (const cell of cells) {
      const m = Districts.centre(cell);
      const x0 = m.x - half, x1 = m.x + half, y0 = m.y - half, y1 = m.y + half;
      const quad = (out: number[], cs: number[], a: number[], b: number[]) => {
        out.push(a[0], H, -a[1], b[0], H, -a[1], b[0], H, -b[1], a[0], H, -a[1], b[0], H, -b[1], a[0], H, -b[1]);
        for (let k = 0; k < 6; k++) cs.push(c.r, c.g, c.b);
      };
      quad(pos, col, [x0, y0], [x1, y1]);
      // A rim along each side that borders another district or none.
      const other = (dx: number, dy: number) => !mine.has(Districts.cellOf(m.x + dx * DISTRICT_CELL, m.y + dy * DISTRICT_CELL));
      if (other(-1, 0)) quad(rim, rimCol, [x0, y0], [x0 + W, y1]);
      if (other(1, 0)) quad(rim, rimCol, [x1 - W, y0], [x1, y1]);
      if (other(0, -1)) quad(rim, rimCol, [x0, y0], [x1, y0 + W]);
      if (other(0, 1)) quad(rim, rimCol, [x0, y1 - W], [x1, y1]);
    }
  }
  const mesh = (p: number[], cs: number[], opacity: number) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cs, 3));
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }));
    m.renderOrder = 5;
    return m;
  };
  if (pos.length) g.add(mesh(pos, col, 0.22), mesh(rim, rimCol, 0.75));
  return g;
}
