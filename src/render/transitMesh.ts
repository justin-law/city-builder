import * as THREE from 'three';
import { LEVEL_H } from '../config';
import { tangent } from '../net/geometry';
import type { RoadNetwork } from '../net/network';
import { toonMaterial } from './toon';
import type { BusRoute } from '../world/world';

/** Where a stop's shelter stands: on the kerb, to the right of a bus heading for the route's next stop. */
export function stopPlace(net: RoadNetwork, r: BusRoute, k: number): { x: number; y: number; h: number; yaw: number } {
  const s = r.stops[k], next = r.stops[(k + 1) % r.stops.length];
  const hit = net.nearestSeg(s, 14, (o) => o.type !== 'highway' && o.type !== 'ramp');
  if (!hit) return { x: s.x, y: s.y, h: 0, yaw: 0 };
  let t = tangent(net.cubic(hit.seg), hit.t);
  if (t.x * (next.x - s.x) + t.y * (next.y - s.y) < 0) t = { x: -t.x, y: -t.y };
  const out = net.halfWidth(hit.seg) + 2.4;
  return { x: hit.pt.x + t.y * out, y: hit.pt.y - t.x * out, h: net.levelAt(hit.seg, hit.t) * LEVEL_H, yaw: Math.atan2(t.y, t.x) };
}

/**
 * Bus stops: a shelter on the kerb at every stop (roof in the route's colour,
 * glass back, bench, a flag on a pole), and a dashed line joining each route's
 * stops in order. A few draws, rebuilt on edit.
 */
export function buildTransit(routes: BusRoute[], net: RoadNetwork): THREE.Group {
  const g = new THREE.Group();
  const stops = routes.reduce((m, r) => m + r.stops.length, 0);
  if (!stops) return g;
  // Local frame: x along the road, z away from it (the shelter opens towards the road).
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const part = (geo: THREE.BufferGeometry, mat: THREE.Material) => { const m = new THREE.InstancedMesh(geo, mat, stops); g.add(m); return m; };
  const pad = part(box(5.2, 0.16, 2.6, 0, 0.08, 0.2), toonMaterial({ color: '#c9c6bd' }));
  const roof = part(box(4.6, 0.18, 2.1, 0, 2.62, 0.25), new THREE.MeshBasicMaterial());
  const glass = part(box(4.2, 2.1, 0.1, 0, 1.3, 1.1), toonMaterial({ color: '#bfe3f2', opacity: 0.6 }));
  const posts = part(mergeBoxes([[-2.1, -0.6], [2.1, -0.6], [-2.1, 1.1], [2.1, 1.1]]), toonMaterial({ color: '#3c4654' }));
  const bench = part(box(2.6, 0.12, 0.5, 0, 0.62, 0.75), toonMaterial({ color: '#8a5a36' }));
  const pole = part(box(0.14, 3.3, 0.14, 3.1, 1.65, -0.7), toonMaterial({ color: '#3c4654' }));
  const flag = part(box(0.9, 0.9, 0.12, 3.1, 3.0, -0.7), new THREE.MeshBasicMaterial());
  const m = new THREE.Matrix4(), c = new THREE.Color(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
  let k = 0;
  for (const r of routes) {
    c.set(r.color);
    const pts: THREE.Vector3[] = [];
    r.stops.forEach((s, i) => {
      const at = stopPlace(net, r, i);
      m.compose(new THREE.Vector3(at.x, at.h, -at.y), q.setFromAxisAngle(up, at.yaw), one);
      for (const p of [pad, roof, glass, posts, bench, pole, flag]) p.setMatrixAt(k, m);
      roof.setColorAt(k, c);
      flag.setColorAt(k, c);
      pts.push(new THREE.Vector3(s.x, at.h + 1.2, -s.y));
      k++;
    });
    pts.push(pts[0].clone());
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: r.color, dashSize: 8, gapSize: 6, transparent: true, opacity: 0.8 }));
    line.computeLineDistances();
    g.add(line);
  }
  return g;
}

/** Four corner posts as one geometry. */
function mergeBoxes(at: [number, number][]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  at.forEach(([x, z], n) => {
    const b = new THREE.BoxGeometry(0.14, 2.5, 0.14).translate(x, 1.3, z);
    pos.push(...b.getAttribute('position').array);
    nor.push(...b.getAttribute('normal').array);
    idx.push(...Array.from(b.getIndex()!.array, (i) => i + n * 24));
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}
