import * as THREE from 'three';
import { toonMaterial } from './toon';
import type { BusRoute } from '../world/world';

/** Bus stop posts and a line joining each route's stops in order (a few draws, rebuilt on edit). */
export function buildTransit(routes: BusRoute[]): THREE.Group {
  const g = new THREE.Group();
  const stops = routes.reduce((m, r) => m + r.stops.length, 0);
  if (!stops) return g;
  const post = new THREE.InstancedMesh(new THREE.BoxGeometry(0.4, 3.2, 0.4).translate(0, 1.6, 0), toonMaterial({ color: '#2f3640' }), stops);
  const sign = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 1.1, 0.2).translate(0, 3.4, 0), new THREE.MeshBasicMaterial(), stops);
  const m = new THREE.Matrix4(), c = new THREE.Color();
  let k = 0;
  for (const r of routes) {
    c.set(r.color);
    const pts: THREE.Vector3[] = [];
    for (const s of r.stops) {
      m.makeTranslation(s.x, 0, -s.y);
      post.setMatrixAt(k, m);
      sign.setMatrixAt(k, m);
      sign.setColorAt(k, c);
      pts.push(new THREE.Vector3(s.x, 1.2, -s.y));
      k++;
    }
    pts.push(pts[0].clone());
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: r.color, dashSize: 8, gapSize: 6, transparent: true, opacity: 0.8 }));
    line.computeLineDistances();
    g.add(line);
  }
  g.add(post, sign);
  return g;
}
