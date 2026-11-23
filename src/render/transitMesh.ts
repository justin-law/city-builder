import { MeshBuilder } from './meshBuilder';
import * as THREE from 'three';
import { BULB_R, LEVEL_H } from '../config';
import { bez, cubicLength, tangent, type V2 } from '../net/geometry';
import type { RoadNetwork, RSeg } from '../net/network';
import { toonMaterial } from './toon';
import type { BusRoute } from '../world/world';
import { lineTrack, outAndBack, stationSite, tramTrack, transitRoad } from '../world/trams';
import { railHeight } from './freight';

/** The corners of a shelter's pad and flag pole, along the road and away from it (see buildTransit's local frame). */
const SHELTER_CORNERS = [[-2.6, -1.1], [3.2, -1.1], [-2.6, 1.5], [3.2, 1.5]];
/** How far along its road a shelter moves to find a clear spot. */
const SHELTER_SLIDE = 40;

/**
 * Where a stop's shelter stands: on the kerb, to the right of a bus heading for the route's next stop. The stop
 * itself is on the road's centre line, so one at a crossing or a dead end would put its shelter on the cross street
 * or the turning circle: it moves along its road to the nearest spot clear of the asphalt, the other side of the
 * road if the bus's side has none. Saved stops are drawn at this place too.
 */
export function stopPlace(net: RoadNetwork, r: BusRoute, k: number): { x: number; y: number; h: number; yaw: number } {
  // (a Line's last stop: its buses arrive there from the one before and turn back)
  const s = r.stops[k], next = r.shuttle && k === r.stops.length - 1 && k > 0 ? { x: 2 * s.x - r.stops[k - 1].x, y: 2 * s.y - r.stops[k - 1].y } : r.stops[(k + 1) % r.stops.length];
  // (a road since made a highway: still beside the carriageway, not on it)
  const hit = net.nearestSeg(s, 14, transitRoad) ?? net.nearestSeg(s, 14);
  if (!hit) return { x: s.x, y: s.y, h: 0, yaw: 0 };
  const seg = hit.seg, c = net.cubic(seg), len = cubicLength(c) || 1, half = net.halfWidth(seg), out = half + 2.4;
  const at = tangent(c, hit.t), heading = at.x * (next.x - s.x) + at.y * (next.y - s.y) < 0 ? -1 : 1;
  const level = net.levelAt(seg, hit.t, false);
  // (a road passing over or under leaves the ground here free)
  const here = (o: RSeg) => !o.tunnel === !seg.tunnel && level >= Math.min(net.nodes.get(o.a)!.level, net.nodes.get(o.b)!.level) - 0.4 && level <= Math.max(net.nodes.get(o.a)!.level, net.nodes.get(o.b)!.level) + 0.4;
  // A dead end's turning circle is wider than its road (see roadMesh's dead ends).
  const bulb = seg.type === 'street' || seg.type === 'avenue' ? BULB_R : half + 2;
  const ends = [seg.a, seg.b].filter((n) => net.segsAt(n).length === 1).map((n) => net.nodes.get(n)!);
  let best = { x: s.x, y: s.y, h: 0, yaw: 0 }, most = -1;
  for (const side of [1, -1]) for (let d = 0; d <= SHELTER_SLIDE; d += 2) for (const along of d ? [-d, d] : [0]) {
    const t = hit.t + along / len;
    if (t < 0 || t > 1) continue;
    const u = tangent(c, t), dx = u.x * heading * side, dy = u.y * heading * side, pt = bez(c, t);
    const x = pt.x + dy * out, y = pt.y - dx * out;
    let clear = 0;
    for (const [a, b] of SHELTER_CORNERS) {
      const q = { x: x + dx * a + dy * b, y: y + dy * a - dx * b };
      if (!net.nearestSeg(q, 1, here) && ends.every((n) => Math.hypot(q.x - n.x, q.y - n.y) > bulb + 1)) clear++;
    }
    if (clear > most) { most = clear; best = { x, y, h: net.levelAt(seg, t) * LEVEL_H, yaw: Math.atan2(dy, dx) }; }
    if (clear === SHELTER_CORNERS.length) return best;
  }
  return best;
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
    if (!r.shuttle) pts.push(pts[0].clone()); // (a Line ends at its last stop)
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
  // (a Line ends at its last station: no tunnel back to the first)
  const pts = lineTrack(r.stops, r.shuttle).map((s) => new THREE.Vector3(s.x, 0.5, -s.y));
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

/** The rails of a tram line (as sim and renderer share it, world/trams.ts tramTrack): the line its trams follow is midway between the two. */
export const tramLines = (net: RoadNetwork, r: BusRoute) => tramTrack(net, r.shuttle ? outAndBack(r.stops) : r.stops);
/** How high the top of the rails stands above the road (the trams' wheels stand on it: render/carMesh.ts TramMesh). */
export const RAIL_TOP = 0.09;

/**
 * A tram line's track: a paved bed with two steel rails on it, down the middle of the lane its trams drive in, along
 * the road from each stop to the next and through the junctions on the curve the trams take. One mesh per line.
 */
function rails(net: RoadNetwork, r: BusRoute): THREE.Mesh {
  const pos: number[] = [], col: number[] = [];
  // (a Line's trams come back the same way, on the rails on the other side of the road)
  for (const L of tramLines(net, r)) {
    const n = L.x.length;
    if (n < 2) continue;
    // Each point's right, square to the track there (half way round a bend between the stretches either side of it).
    const rx: number[] = [], ry: number[] = [];
    for (let k = 0; k < n; k++) {
      const a = k > 0 ? k - 1 : L.closed ? n - 1 : 0, b = k < n - 1 ? k + 1 : L.closed ? 0 : n - 1;
      const dx = L.x[b] - L.x[a], dy = L.y[b] - L.y[a], l = Math.hypot(dx, dy) || 1;
      rx.push(dy / l); ry.push(-dx / l);
    }
    const strip = (o: number, w: number, lift: number, c: THREE.Color) => {
      const p = (k: number, d: number) => [L.x[k] + rx[k] * d, L.h[k] + lift, -(L.y[k] + ry[k] * d)];
      for (let k = 0; k < (L.closed ? n : n - 1); k++) {
        const j = (k + 1) % n, a0 = p(k, o - w / 2), a1 = p(k, o + w / 2), b0 = p(j, o - w / 2), b1 = p(j, o + w / 2);
        pos.push(...a0, ...b0, ...b1, ...a0, ...b1, ...a1);
        for (let v = 0; v < 6; v++) col.push(c.r, c.g, c.b);
      }
    };
    strip(0, BED, RAIL_TOP - 0.03, BED_COLOR);
    for (const side of [-1, 1]) strip((side * GAUGE) / 2, RAIL, RAIL_TOP, RAIL_COLOR);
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
