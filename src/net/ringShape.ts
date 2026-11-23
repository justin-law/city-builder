import { bez, tangent, type V2 } from './geometry';
import type { RSeg } from './network';
import { ROAD_TYPES } from './roadTypes';
import { LANE_W } from '../config';
import { fullCubic, segShape, widthOf, type NetIndex } from './shape';

/**
 * How a roundabout is drawn round one of its nodes (render/roadMesh.ts ringPiece). A roundabout is a ring of one-way
 * 'ring' pieces, each a circular arc about the same centre (World.makeRoundabout), with a node wherever a road
 * comes in and wherever an arc was split. Each such node draws the ring from halfway back to the node before it to
 * halfway on to the next, with the island and the footway beside it, and the mouth of each road coming in there:
 * kerbs that curve out from the ring to the road's edges, a splitter island between the ways in and out, and a
 * give-way line across the way in. Geometry only: the roads, lanes and junction areas cars drive are unchanged.
 *
 * Everything here comes from the segments at the node (and the far ends of its two ring pieces), so a chunk that
 * draws the node is rebuilt whenever any of it changes (see roadParts).
 */
export interface RingNode {
  /** The ring's centre and the radius of its centreline. */
  O: V2;
  R: number;
  /** Half the ring's paved width, and half the width between its edge lines. */
  hw: number;
  paint: number;
  lanes: number;
  /** This node's angle round the centre, and the angles (from < ang < to, going round the way traffic does) its piece runs between. */
  ang: number;
  from: number;
  to: number;
  /** The roads coming in here. */
  mouths: RingMouth[];
}

export interface RingMouth {
  seg: RSeg;
  /** The road's trimmed end (where its own surface stops), the way out along it from there, and its half width. */
  E: V2;
  d: V2;
  hw: number;
  /** Traffic comes in here (gives way to the ring), and goes out. */
  enters: boolean;
  leaves: boolean;
  /** Each side's kerb (side +1: right of d, the side traffic leaves the ring on; -1: left, the way in). */
  sides: RingKerb[];
  /** Splitter island between the ways in and out (two-way roads only), as a closed outline. */
  splitter: V2[] | null;
}

export interface RingKerb {
  side: 1 | -1;
  /** Unit normal from the road's centreline towards this side. */
  n: V2;
  /** Fillet radius (0: a plain corner) and centre. */
  rf: number;
  C: V2;
  /** Where the fillet leaves the road's edge (u metres out along d from E: negative is nearer the ring) and meets the ring's outer edge. */
  Ta: V2;
  u: number;
  Tr: V2;
  /** Its angle round the ring's centre. */
  angTr: number;
  /** Where the road's edge, carried on in, crosses the ring's outer edge and its centreline. */
  X: V2;
  Y: V2;
}

const TAU = Math.PI * 2;
/** Footway width round the ring (the same as along streets). */
export const RING_WALK = 1.8;
/** a - b wrapped to (-pi, pi]. */
const dAng = (a: number, b: number) => { let x = (a - b) % TAU; if (x <= -Math.PI) x += TAU; if (x > Math.PI) x -= TAU; return x; };

/** Centre and radius of the circle a ring arc lies on (null if it isn't a counter-clockwise circular arc). */
function arcCircle(c: ReturnType<typeof fullCubic>): { O: V2; r: number } | null {
  const t0 = tangent(c, 0), l = Math.hypot(t0.x, t0.y) || 1, nl = { x: -t0.y / l, y: t0.x / l };
  const cx = c.p3.x - c.p0.x, cy = c.p3.y - c.p0.y, k = cx * nl.x + cy * nl.y;
  if (k <= 0.01) return null;
  const r = (cx * cx + cy * cy) / (2 * k), O = { x: c.p0.x + nl.x * r, y: c.p0.y + nl.y * r };
  const m = bez(c, 0.5);
  if (Math.abs(Math.hypot(m.x - O.x, m.y - O.y) - r) > 0.3 || Math.abs(Math.hypot(c.p3.x - O.x, c.p3.y - O.y) - r) > 0.3) return null;
  return { O, r };
}

/** Line p + d·u against the circle about O of radius r: the larger u (null if they miss). */
function lineCircle(p: V2, d: V2, O: V2, r: number): number | null {
  const qx = p.x - O.x, qy = p.y - O.y, b = qx * d.x + qy * d.y, c = qx * qx + qy * qy - r * r, disc = b * b - c;
  return disc < 0 ? null : -b + Math.sqrt(disc);
}

const memo = new WeakMap<NetIndex, Map<number, RingNode | null>>();

/** The roundabout drawn round node n, or null where n isn't on a whole ring drawn this way (it is then drawn as any junction). */
export function ringNode(idx: NetIndex, n: number): RingNode | null {
  let m = memo.get(idx);
  if (!m) memo.set(idx, (m = new Map()));
  if (m.has(n)) return m.get(n)!;
  const r = makeRingNode(idx, n);
  m.set(n, r);
  return r;
}

/** Is ring piece s drawn by the nodes at its ends (both are ring nodes drawn as roundabouts)? */
export const ringDrawn = (idx: NetIndex, s: RSeg) => s.type === 'ring' && !!ringNode(idx, s.a) && !!ringNode(idx, s.b);

function makeRingNode(idx: NetIndex, n: number): RingNode | null {
  const node = idx.nodes.get(n), segs = idx.segsAt.get(n) ?? [];
  if (!node || node.level !== 0) return null;
  const ring = segs.filter((s) => s.type === 'ring');
  const into = ring.find((s) => s.b === n), outOf = ring.find((s) => s.a === n);
  if (ring.length !== 2 || !into || !outOf || into.lanes !== outOf.lanes) return null;
  if (ring.some((s) => s.bridge || s.tunnel || s.deck || s.port)) return null;
  const c1 = arcCircle(fullCubic(idx, into)), c2 = arcCircle(fullCubic(idx, outOf));
  if (!c1 || !c2 || Math.hypot(c1.O.x - c2.O.x, c1.O.y - c2.O.y) > 0.5 || Math.abs(c1.r - c2.r) > 0.5 || c1.r < 6 || c1.r > 400) return null;
  const O = { x: (c1.O.x + c2.O.x) / 2, y: (c1.O.y + c2.O.y) / 2 }, R = (c1.r + c2.r) / 2;
  const ang = Math.atan2(node.y - O.y, node.x - O.x);
  const pa = idx.nodes.get(into.a)!, pb = idx.nodes.get(outOf.b)!;
  const back = (ang - Math.atan2(pa.y - O.y, pa.x - O.x) + TAU * 2) % TAU || TAU, on = (Math.atan2(pb.y - O.y, pb.x - O.x) - ang + TAU * 2) % TAU || TAU;
  const from = ang - back / 2, to = ang + on / 2;
  const lanes = into.lanes, hw = widthOf(into) / 2, paint = (lanes * LANE_W) / 2, Ro = R + hw;
  const others = segs.filter((s) => s.type !== 'ring');
  if (others.some((s) => s.bridge || s.tunnel || s.deck || s.link || !(s.type === 'street' || s.type === 'avenue' || s.type === 'stroad' || s.type === 'ramp'))) return null;
  const mouths: RingMouth[] = [];
  for (const s of others) {
    const sh = segShape(idx, s), atA = s.a === n, t = atA ? sh.t0 : sh.t1;
    const E = bez(sh.full, t), tg = tangent(sh.full, t), l = Math.hypot(tg.x, tg.y) || 1;
    const d = atA ? { x: tg.x / l, y: tg.y / l } : { x: -tg.x / l, y: -tg.y / l };
    const ahw = sh.width / 2;
    if (Math.hypot(E.x - O.x, E.y - O.y) < Ro + 0.5) return null; // (cut back inside the ring: not a road coming in from outside)
    // Which way traffic goes on it: one-way roads (and ramps) a to b, or the way they were made one-way.
    const dir = ROAD_TYPES[s.type].oneWay ? 1 : s.oneWay ?? 0;
    const enters = dir === 0 || (dir === 1) === !atA, leaves = dir === 0 || (dir === 1) === atA;
    // How far along the road the kerb may begin curving out: not past the middle of a short road.
    const len = Math.abs(sh.t1 - sh.t0) > 0 ? lengthOf(sh) : 0, maxU = Math.min(22, len * 0.45);
    const sides: RingKerb[] = [];
    for (const side of [1, -1] as const) {
      const nv = { x: side * d.y, y: -side * d.x }, edge = { x: E.x + nv.x * ahw, y: E.y + nv.y * ahw };
      const uX = lineCircle(edge, d, O, Ro), uY = lineCircle(edge, d, O, R);
      if (uX === null || uY === null) return null;
      const X = { x: edge.x + d.x * uX, y: edge.y + d.y * uX }, Y = { x: edge.x + d.x * uY, y: edge.y + d.y * uY };
      // The largest fillet that fits: its kerb meets the ring inside this node's piece (leaving room for the footway),
      // and leaves the road's edge within maxU of its end.
      let kerb: RingKerb | null = null;
      for (let rf = Math.min(14, Math.max(6, 4 + ahw * 0.8)); rf >= 2.4 && !kerb; rf *= 0.85) {
        const Q = { x: E.x + nv.x * (ahw + rf), y: E.y + nv.y * (ahw + rf) }, u = lineCircle(Q, d, O, Ro + rf);
        if (u === null || u > maxU) continue;
        const C = { x: Q.x + d.x * u, y: Q.y + d.y * u }, cl = Math.hypot(C.x - O.x, C.y - O.y);
        const Tr = { x: O.x + ((C.x - O.x) / cl) * Ro, y: O.y + ((C.y - O.y) / cl) * Ro }, angTr = Math.atan2(Tr.y - O.y, Tr.x - O.x);
        const off = dAng(angTr, ang), offX = dAng(Math.atan2(X.y - O.y, X.x - O.x), ang), room = 1 / Ro;
        // (out past where the road's own edge meets the ring, on its side, and short of this node's piece's ends)
        if (ang + off <= from + room || ang + off >= to - room || Math.sign(off) !== Math.sign(offX) || Math.abs(off) <= Math.abs(offX)) continue;
        kerb = { side, n: nv, rf, C, Ta: { x: edge.x + d.x * u, y: edge.y + d.y * u }, u, Tr, angTr: ang + off, X, Y };
      }
      // (no room for a curve: a plain corner where the road's edge meets the ring's)
      kerb ??= { side, n: nv, rf: 0, C: X, Ta: X, u: uX, Tr: X, angTr: ang + dAng(Math.atan2(X.y - O.y, X.x - O.x), ang), X, Y };
      sides.push(kerb);
    }
    mouths.push({ seg: s, E, d, hw: ahw, enters, leaves, sides, splitter: enters && leaves ? splitter(E, d, s, O, Ro, sides) : null });
  }
  return { O, R, hw, paint, lanes, ang, from, to, mouths };
}

function lengthOf(sh: ReturnType<typeof segShape>): number {
  let L = 0, p = bez(sh.curve, 0);
  for (let k = 1; k <= 16; k++) { const q = bez(sh.curve, k / 16); L += Math.hypot(q.x - p.x, q.y - p.y); p = q; }
  return L;
}

/**
 * A splitter island on a two-way road's centreline, between where traffic turns in and where it comes out: a long
 * tapered tip out on the road, then the island at full width, ending in a rounded nose a little short of the ring.
 * Its width keeps a car's half width and some room clear of the innermost lane each way (cars drive the lane
 * centrelines straight on into the ring: see net/lanes), so it is slim on a street and broad on a stroad.
 */
function splitter(E: V2, d: V2, s: RSeg, O: V2, Ro: number, sides: RingKerb[]): V2[] | null {
  const t = ROAD_TYPES[s.type], w = Math.min(2.2, t.median / 2 + LANE_W / 2 - 1.05);
  const uNose = lineCircle(E, d, O, Ro + 1.2);
  if (w < 0.3 || uNose === null || uNose > -w) return null; // (no room for one between the road's end and the ring)
  const tip = Math.min(10, Math.max(5, Math.min(...sides.map((k) => Math.max(0, k.u))) + 5));
  const nv = { x: d.y, y: -d.x };
  const P = (u: number, o: number) => ({ x: E.x + d.x * u + nv.x * o, y: E.y + d.y * u + nv.y * o });
  // tip, the right flank in, the round nose (a half circle), the left flank back out
  const out: V2[] = [P(tip, 0), P(tip * 0.45, w * 0.8), P(0, w), P(uNose + w, w)];
  for (let k = 1; k < 8; k++) { const a = (k / 8) * Math.PI; out.push(P(uNose + w - Math.sin(a) * w, Math.cos(a) * w)); }
  out.push(P(uNose + w, -w), P(0, -w), P(tip * 0.45, -w * 0.8));
  return out;
}
