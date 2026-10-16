import { MeshBuilder } from './meshBuilder';
import * as THREE from 'three';
import { LEVEL_H } from '../config';
import { tangent, type V2 } from '../net/geometry';
import type { RoadNetwork } from '../net/network';
import { toonMaterial } from './toon';
import type { BusRoute } from '../world/world';
import { stationSite, tramPath, transitRoad } from '../world/trams';
import { railHeight } from './freight';

/** Where a stop's shelter stands: on the kerb, to the right of a bus heading for the route's next stop. */
export function stopPlace(net: RoadNetwork, r: BusRoute, k: number): { x: number; y: number; h: number; yaw: number } {
  const s = r.stops[k], next = r.stops[(k + 1) % r.stops.length];
  const hit = net.nearestSeg(s, 14, transitRoad);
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
  for (const r of routes) if (r.metro) g.add(r.rail ? railway(r) : subway(r, net));
  const stops = routes.reduce((m, r) => m + (r.metro ? 0 : r.stops.length), 0);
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
    if (r.metro) continue;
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
    if (r.tram) { g.add(rails(net, r)); continue; }
    pts.push(pts[0].clone());
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: r.color, dashSize: 8, gapSize: 6, transparent: true, opacity: 0.8 }));
    line.computeLineDistances();
    g.add(line);
  }
  return g;
}

/**
 * A subway line: an entrance at every station (a paved forecourt, stairs going down under a glass canopy in the
 * line's colour, and a tall sign with a disc in that colour), and a dashed line between stations where the tunnel
 * runs. One mesh per line, and the line. The entrance stands beside the road: a station saved where a road now
 * runs (or saved before stations kept off roads) is drawn on the land next to it, not on the carriageway.
 */
function subway(r: BusRoute, net: RoadNetwork): THREE.Group {
  const g = new THREE.Group(), m = new MeshBuilder();
  const color = new THREE.Color(r.color).getStyle();
  const seen = new Set<string>();
  for (const at of r.stops) {
    // (a line that runs out and back stops at each station twice: one entrance each)
    const key = `${Math.round(at.x)},${Math.round(at.y)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entrance(m, stationSite(net, at) ?? at, color);
  }
  g.add(new THREE.Mesh(m.build(), toonMaterial()));
  const pts = r.stops.map((s) => new THREE.Vector3(s.x, 0.5, -s.y));
  pts.push(pts[0].clone());
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: r.color, dashSize: 14, gapSize: 10, transparent: true, opacity: 0.55 }));
  line.computeLineDistances();
  g.add(line);
  return g;
}

/** A subway entrance at s: a paved forecourt, stairs going down under a canopy in the line's colour, and a sign. */
function entrance(m: MeshBuilder, s: V2, color: string): void {
  m.box(s.x, s.y, 12, 9, 0, 0.18, 1, 0, '#c9c6bd'); // forecourt
  m.box(s.x, s.y, 3.2, 6, 0.18, 0.04, 1, 0, '#2a2d33'); // the stairs going down
  for (const side of [-1, 1]) m.box(s.x + side * 1.8, s.y, 0.4, 6.4, 0.18, 1.1, 1, 0, '#8e939b'); // side walls
  m.box(s.x, s.y + 0.6, 4.4, 5, 2.6, 0.2, 1, 0, color); // canopy
  for (const [dx, dy] of [[-2, -1.8], [2, -1.8], [-2, 3], [2, 3]]) m.box(s.x + dx, s.y + dy, 0.16, 0.16, 0.18, 2.5, 1, 0, '#3c4654');
  m.box(s.x + 4.6, s.y - 3.2, 0.25, 0.25, 0.18, 5.2, 1, 0, '#3c4654'); // sign pole
  m.box(s.x + 4.6, s.y - 3.2, 1.6, 0.3, 5.0, 1.6, 1, 0, color); // the sign
}

/**
 * A railway: track on a ballast bed straight from each station to the next (on a causeway over water: see
 * render/freight.ts, which runs the trains along it), and at every station a platform with a canopy in the
 * line's colour and a sign. One mesh per line.
 */
function railway(r: BusRoute): THREE.Group {
  const g = new THREE.Group(), m = new MeshBuilder();
  const color = new THREE.Color(r.color).getStyle();
  const under = new Set(r.under ?? []), count = r.stops.length;
  r.stops.forEach((a, k) => {
    const b = r.stops[(k + 1) % r.stops.length], len = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    // A station between two legs in tunnel is underground: an entrance, as a subway's (and a leg in tunnel has no track).
    if (under.has(k) && under.has((k - 1 + count) % count)) { entrance(m, a, color); return; }
    if (under.has(k)) return;
    // In pieces, so the track can rise onto its causeway where it crosses water.
    const n = Math.max(1, Math.ceil(len / 40));
    for (let j = 0; j < n; j++) {
      const x = a.x + ux * len * (j + 0.5) / n, y = a.y + uy * len * (j + 0.5) / n, h = railHeight(x, y), piece = len / n + 0.4;
      if (h > 1) { m.box(x, y, piece, 5, h - 1.2, 1.2, ux, uy, '#b9b3a7'); if (j % 2 === 0) m.box(x, y, 2, 3, 0, h - 1.2, ux, uy, '#9a968c'); } // deck and piers
      m.box(x, y, piece, BED, h - 0.1, 0.1, ux, uy, '#8f877a');
      for (const s of [-1, 1]) m.box(x + uy * s * GAUGE / 2, y - ux * s * GAUGE / 2, piece, RAIL, h, 0.14, ux, uy, '#3b3e44');
    }
    // The station: a platform beside the track, a canopy, a sign.
    const px = a.x + uy * 4.5, py = a.y - ux * 4.5;
    m.box(px, py, 60, 4, 0, 0.9, ux, uy, '#c9c6bd');
    m.box(px, py, 40, 3.4, 3.6, 0.3, ux, uy, color);
    for (const d of [-16, 0, 16]) m.box(px + ux * d, py + uy * d, 0.3, 0.3, 0.9, 2.7, ux, uy, '#3c4654');
    m.box(px + ux * 24, py + uy * 24, 0.3, 0.3, 0, 4.6, ux, uy, '#3c4654');
    m.box(px + ux * 24, py + uy * 24, 1.6, 0.3, 4.4, 1.4, ux, uy, color);
  });
  g.add(new THREE.Mesh(m.build(), toonMaterial()));
  return g;
}

/** Gauge of the track (m), how wide each rail is drawn, and the paved track bed under them. */
const GAUGE = 1.435, RAIL = 0.24, BED = 2.6;
const BED_COLOR = new THREE.Color('#a39d90'), RAIL_COLOR = new THREE.Color('#3b3e44');

/**
 * A tram line's track: a paved bed with two steel rails on it, in the lane a
 * tram runs in (the outside one, on the right of the way it goes), along the
 * road from each stop to the next. One mesh per line.
 */
function rails(net: RoadNetwork, r: BusRoute): THREE.Mesh {
  const pos: number[] = [], col: number[] = [];
  for (const pc of tramPath(net, r.stops)) {
    const seg = net.segs.get(pc.seg);
    const lane = Math.min(1.8, pc.half / 2), off = Math.max(0, pc.half - lane); // (centre of the outside lane)
    const n = pc.pts.length;
    for (let k = 0; k + 1 < n; k++) {
      const a = pc.pts[k], b = pc.pts[k + 1], l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const rx = (b.y - a.y) / l, ry = -(b.x - a.x) / l; // to the right of travel
      const ha = seg ? net.levelAt(seg, k / (n - 1)) * LEVEL_H : 0, hb = seg ? net.levelAt(seg, (k + 1) / (n - 1)) * LEVEL_H : 0;
      const strip = (o: number, w: number, lift: number, c: THREE.Color) => {
        const p = (q: V2, d: number, h: number) => [q.x + rx * d, h + lift, -(q.y + ry * d)];
        const a0 = p(a, o - w / 2, ha), a1 = p(a, o + w / 2, ha), b0 = p(b, o - w / 2, hb), b1 = p(b, o + w / 2, hb);
        pos.push(...a0, ...b0, ...b1, ...a0, ...b1, ...a1);
        for (let v = 0; v < 6; v++) col.push(c.r, c.g, c.b);
      };
      strip(off, BED, 0.06, BED_COLOR);
      for (const side of [-1, 1]) strip(off + (side * GAUGE) / 2, RAIL, 0.09, RAIL_COLOR);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  return new THREE.Mesh(geo, mat);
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
