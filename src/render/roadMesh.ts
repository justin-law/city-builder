import * as THREE from 'three';
import { BULB_R, LANE_W } from '../config';
import type { NetSnapshot } from '../net/network';
import { ROAD_TYPES } from '../net/roadTypes';
import { fullCubic, indexNet, sampleShape, segShape, widthOf } from '../net/shape';
import { bez, cubicLength, tangent } from '../net/geometry';
import { MeshBuilder, joinChunks, type Chunk } from './meshBuilder';
import { buildBridge, girderDepth } from './bridgeMesh';
import { PORTAL_H } from '../net/bridges';

const ASPHALT = '#4a4e5c', HIGHWAY = '#424655', WHITE = '#f4f2ea', YELLOW = '#f0dc3a', SIDEWALK = '#d6d0c2', CONCRETE = '#b8b2a6';
const LIFT = 0.06;

type Sample = { x: number; y: number; h: number; tx: number; ty: number };

/** Point offset `o` metres to the right of the centreline sample, at height dy above the road. */
const at = (p: Sample, o: number, dy = 0) => [p.x + p.ty * o, p.h + LIFT + dy, -(p.y - p.tx * o)];

const CURB = '#cfc9bb', MEDIAN = '#5d9e3c';

/** Octahedron tree crown centred at height y. */
function crown(m: MeshBuilder, x: number, y2d: number, y: number, r: number, color: string): void {
  const top = [x, y + r * 0.9, -y2d], bot = [x, y - r * 0.8, -y2d];
  const ring = [[x + r, y, -y2d], [x, y, -y2d - r], [x - r, y, -y2d], [x, y, -y2d + r]];
  for (let i = 0; i < 4; i++) {
    const a = ring[i], c = ring[(i + 1) % 4];
    m.tri(a, c, top, color);
    m.tri(c, a, bot, color);
  }
}

function ribbon(m: MeshBuilder, pts: Sample[], o0: number, o1: number, color: string, dy = 0): void {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    m.quad(at(a, o0, dy), at(a, o1, dy), at(b, o1, dy), at(b, o0, dy), color, [0, 1, 0]);
  }
}

/** A painted line; dashed lines draw 3 m on, 6 m off. */
/**
 * Lane markings go in their own mesh: each vertex sits on the line's centre and
 * its normal holds the sideways offset. The marking shader widens lines to at
 * least about one screen pixel, so thin lines don't flicker in and out as the
 * view moves (they're far thinner than a pixel of the low-resolution image).
 */
class Marks {
  private P: number[] = []; private C: number[] = []; private N: number[] = [];
  vertex(p: number[], n: number[], c: THREE.Color): void {
    this.P.push(p[0], p[1], p[2]); this.N.push(n[0], n[1], n[2]); this.C.push(c.r, c.g, c.b);
  }
  take(): Chunk { return { P: Float32Array.from(this.P), C: Float32Array.from(this.C), N: Float32Array.from(this.N) }; }
}
let marks: Marks | null = null; // the builder for the segment being built
const markColor = new Map<string, THREE.Color>();

function stripe(_m: MeshBuilder, pts: Sample[], o: number, w: number, color: string, dashed: boolean): void {
  const mk = marks;
  if (!mk) return;
  const col = markColor.get(color) ?? markColor.set(color, new THREE.Color(color)).get(color)!;
  let s = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (!dashed || s % 9 < 3) {
      const ca = at(a, o, 0.03), cb = at(b, o, 0.03), h = w / 2;
      const na = [a.ty * h, 0, a.tx * h], nb = [b.ty * h, 0, b.tx * h], ma = [-na[0], 0, -na[2]], mb = [-nb[0], 0, -nb[2]];
      mk.vertex(ca, ma, col); mk.vertex(ca, na, col); mk.vertex(cb, nb, col);
      mk.vertex(ca, ma, col); mk.vertex(cb, nb, col); mk.vertex(cb, mb, col);
    }
    s += seg;
  }
}

/** Material for lane markings: flat colour, widened to a minimum screen width. */
export const markingMaterial = new THREE.ShaderMaterial({
  uniforms: { uMinHalf: { value: 0 } },
  vertexShader: /* glsl */ `
    uniform float uMinHalf;
    varying vec3 vC;
    void main() {
      vC = color;
      vec3 p = position;
      float hw = length(normal.xz);
      if (hw > 0.0) p.xz += normal.xz / hw * max(hw, uMinHalf);
      gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(p, 1.0);
    }`,
  fragmentShader: /* glsl */ `varying vec3 vC; void main() { gl_FragColor = vec4(vC, 1.0); }`,
  vertexColors: true,
  side: THREE.DoubleSide,
  polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
});

/** Per-segment mesh cache: only segments whose shape changed are rebuilt after an edit. */
const segCache = new Map<string, { chunk: Chunk; a: number[][]; b: number[][]; mask?: Chunk; marks?: Chunk }>();

function segKey(s: NetSnapshot['segs'][number], sh: ReturnType<typeof segShape>): string {
  const f = sh.full;
  return [s.id, s.type, s.lanes, f.p0.x, f.p0.y, f.p1.x, f.p1.y, f.p2.x, f.p2.y, f.p3.x, f.p3.y, sh.t0.toFixed(4), sh.t1.toFixed(4), sh.heightAt(0), sh.heightAt(1), s.bridge ?? '', s.tunnel ? 'T' : ''].join('|');
}

/**
 * Where ramps meet highways: for a ramp, the highway carriageways at its ends
 * (its first metres run inside them and aren't drawn, so it peels off the edge);
 * for a highway, which ends have ramps (the edge line is dashed along the merge).
 */
interface RampCtx {
  clip?: { x: number; y: number; nx: number; ny: number; hw: number }[];
  merge?: [boolean, boolean];
  /** Cul-de-sac bulb centres at this road's dead ends: sidewalks stop at the bulb. */
  bulbs?: { x: number; y: number }[];
}

function rampContext(net: NetSnapshot, idx: ReturnType<typeof indexNet>, s: NetSnapshot['segs'][number]): RampCtx | null {
  if (s.type === 'ramp') {
    const clip: NonNullable<RampCtx['clip']> = [];
    for (const n of [s.a, s.b]) for (const h of idx.segsAt.get(n) ?? []) {
      if (h.type !== 'highway') continue;
      const c = fullCubic(idx, h), t = h.a === n ? 0 : 1, d = tangent(c, t), p = bez(c, t);
      const shift = ((h.lanes - ROAD_TYPES.highway.lanes) * LANE_W) / 2;
      clip.push({ x: p.x + d.y * shift, y: p.y - d.x * shift, nx: d.y, ny: -d.x, hw: widthOf(h) / 2 });
      break;
    }
    return clip.length ? { clip } : null;
  }
  if (s.type === 'street' || s.type === 'avenue') {
    const bulbs = [s.a, s.b].filter((n) => (idx.segsAt.get(n) ?? []).length === 1).map((n) => { const q = idx.nodes.get(n)!; return { x: q.x, y: q.y }; });
    return bulbs.length ? { bulbs } : null;
  }
  if (s.type === 'highway') {
    const has = (n: number) => (idx.segsAt.get(n) ?? []).some((o) => o.type === 'ramp');
    const merge: [boolean, boolean] = [has(s.a), has(s.b)];
    return merge[0] || merge[1] ? { merge } : null;
  }
  return null;
}

function buildSegment(s: NetSnapshot['segs'][number], sh: ReturnType<typeof segShape>, ctx: RampCtx | null = null) {
  const m = new MeshBuilder();
  const mk = (marks = new Marks());
  const t = ROAD_TYPES[s.type];
  let pts = sampleShape(sh, 3);
  const hw = sh.width / 2;
  if (ctx?.clip) {
    // Drop the stretch of ramp lying on the highway itself.
    const inside = (p: Sample) => ctx.clip!.some((c) => Math.abs((p.x - c.x) * c.nx + (p.y - c.y) * c.ny) + hw * 0.5 < c.hw && Math.hypot(p.x - c.x, p.y - c.y) < 160);
    let i0 = 0, i1 = pts.length - 1;
    while (i0 < i1 - 1 && inside(pts[i0])) i0++;
    while (i1 > i0 + 1 && inside(pts[i1])) i1--;
    pts = pts.slice(Math.max(0, i0 - 1), i1 + 2);
  }
  ribbon(m, pts, -hw, hw, s.type === 'highway' || s.type === 'ramp' ? HIGHWAY : ASPHALT);

  // Markings (quiet residential streets have none); they stop at cul-de-sac bulbs too.
  const lines = ctx?.bulbs ? pts.filter((p) => ctx.bulbs!.every((c) => Math.hypot(p.x - c.x, p.y - c.y) > BULB_R)) : pts;
  if (s.type === 'street') { /* plain asphalt */ }
  else if (t.oneWay) {
    const half = (s.lanes * LANE_W) / 2;
    stripe(m, lines, -half, 0.15, s.type === 'highway' ? YELLOW : WHITE, false);
    if (ctx?.merge) {
      // Outer edge line: dashed along the merge or diverge with a ramp (about 80 m), solid elsewhere.
      const n = Math.min(Math.floor(lines.length / 2), 27);
      const a = ctx.merge[0] ? n : 0, b = ctx.merge[1] ? lines.length - 1 - n : lines.length - 1;
      if (a > 0) stripe(m, lines.slice(0, a + 1), half, 0.15, WHITE, true);
      if (b > a) stripe(m, lines.slice(a, b + 1), half, 0.15, WHITE, false);
      if (b < lines.length - 1) stripe(m, lines.slice(b), half, 0.15, WHITE, true);
    } else stripe(m, lines, half, 0.15, WHITE, false);
    for (let k = 1; k < s.lanes; k++) stripe(m, lines, -half + k * LANE_W, 0.12, WHITE, true);
  } else {
    const med = t.median / 2;
    if (t.median > 2) { stripe(m, lines, -med, 0.15, YELLOW, false); stripe(m, lines, med, 0.15, YELLOW, false); }
    else { stripe(m, lines, -0.2, 0.12, YELLOW, false); stripe(m, lines, 0.2, 0.12, YELLOW, false); }
    for (const side of [-1, 1]) {
      for (let k = 1; k < s.lanes; k++) stripe(m, lines, side * (med + k * LANE_W), 0.12, WHITE, true);
      stripe(m, lines, side * (med + s.lanes * LANE_W), 0.15, WHITE, false);
    }
  }

  // Stroads get a raised, planted median with trees, opening up near junctions for turn lanes.
  if (s.type === 'stroad' && pts.length > 20 && !pts.some((p) => p.h > 1)) {
    const med = t.median / 2, mid = pts.slice(8, pts.length - 8);
    ribbon(m, mid, -med + 0.2, med - 0.2, CURB, 0.18);
    ribbon(m, mid, -med + 0.5, med - 0.5, MEDIAN, 0.22);
    for (let i = 4; i < mid.length - 4; i += 5) {
      const p = mid[i];
      m.box(p.x, p.y, 0.4, 0.4, 0.2, 2.2, 1, 0, '#6b4a2e');
      crown(m, p.x, p.y, 4.2, 2.1 + ((i * 7) % 5) * 0.12, i % 3 ? '#3f8a2e' : '#4f9a36');
    }
  }

  const elevated = pts.some((p) => p.h > 1);
  if (t.access && !elevated) {
    // Sidewalks stop where a cul-de-sac bulb begins (the bulb has its own ring of sidewalk).
    const walk = ctx?.bulbs ? pts.filter((p) => ctx.bulbs!.every((c) => Math.hypot(p.x - c.x, p.y - c.y) > BULB_R + 0.5)) : pts;
    if (walk.length > 1) {
      ribbon(m, walk, hw, hw + 1.8, SIDEWALK, 0.12);
      ribbon(m, walk, -hw - 1.8, -hw, SIDEWALK, 0.12);
    }
  }
  // Viaduct: deck sides, underside and pillars where the road is in the air (bridges draw their own supports).
  const girder = s.bridge ? girderDepth(s.bridge) : 1.4;
  for (let i = 0; i < pts.length - 1 && girder > 0; i++) {
    const a = pts[i], b = pts[i + 1];
    if (a.h < 0.5 && b.h < 0.5) continue;
    for (const side of [-1, 1]) {
      const o = side * hw;
      const top0 = at(a, o), top1 = at(b, o), bot0 = at(a, o, -girder), bot1 = at(b, o, -girder);
      if (side > 0) m.quad(top0, bot0, bot1, top1, CONCRETE); else m.quad(top1, bot1, bot0, top0, CONCRETE);
    }
    m.quad(at(a, hw, -girder), at(a, -hw, -girder), at(b, -hw, -girder), at(b, hw, -girder), '#7d7a72', [0, -1, 0]);
  }
  if (s.bridge) buildBridge(m, s.bridge, pts, hw, at);
  let since = 0;
  for (let i = 1; i < pts.length && !s.bridge; i++) {
    since += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (since < 32 || pts[i].h < 3) continue;
    since = 0;
    const p = pts[i];
    m.box(p.x, p.y, 1.6, Math.min(hw * 1.4, 8), -0.1, p.h - 1.3, p.tx, p.ty, CONCRETE);
  }
  const mask = s.tunnel ? tunnelPortals(m, pts, hw) : undefined;
  const first = pts[0], last = pts[pts.length - 1];
  marks = null;
  return { chunk: m.take(), a: [at(first, -hw), at(first, hw)], b: [at(last, -hw), at(last, hw)], mask, marks: mk.take() };
}

const WALL = '#b9b3a7', MOUTH = '#1d1f26';

/**
 * Tunnel cuttings: retaining walls down to the road where it dips below ground,
 * a portal headwall with a dark mouth where the bore begins, and a mask of the
 * cutting's footprint that punches a hole in the ground so it can be seen into.
 */
function tunnelPortals(m: MeshBuilder, pts: Sample[], hw: number): Chunk {
  const mask = new MeshBuilder();
  const W = hw + 0.6, G = 0.9; // wall offset; parapet above ground
  const flat = (p: Sample, o: number, y: number) => [p.x + p.ty * o, y, -(p.y - p.tx * o)];
  for (let i = 0; i < pts.length - 1; i++) {
    let a = pts[i], b = pts[i + 1];
    const cutA = a.h < -0.05 && a.h > -PORTAL_H, cutB = b.h < -0.05 && b.h > -PORTAL_H;
    if (!cutA && !cutB) continue;
    // Clip the piece at the portal so the hole stops exactly at the headwall.
    const lerp = (p: Sample, q: Sample, f: number): Sample => ({ x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, h: p.h + (q.h - p.h) * f, tx: p.tx, ty: p.ty });
    if (a.h <= -PORTAL_H) a = lerp(a, b, (-PORTAL_H - a.h) / (b.h - a.h));
    if (b.h <= -PORTAL_H) b = lerp(a, b, (-PORTAL_H - a.h) / (b.h - a.h));
    mask.quad(flat(a, W + 0.4, 0), flat(a, -W - 0.4, 0), flat(b, -W - 0.4, 0), flat(b, W + 0.4, 0), MOUTH, [0, 1, 0]);
    for (const side of [-1, 1]) {
      const o = side * W;
      const a0 = flat(a, o, a.h + 0.06), b0 = flat(b, o, b.h + 0.06), a1 = flat(a, o, G), b1 = flat(b, o, G);
      m.quad(b1, b0, a0, a1, WALL); m.quad(a1, a0, b0, b1, WALL); // both faces (the far wall is what you see)
      m.quad(flat(a, o + side * 0.5, G), flat(a, o, G), flat(b, o, G), flat(b, o + side * 0.5, G), '#d6d0c2', [0, 1, 0]); // coping
    }
  }
  // Portal headwalls where the road crosses the clearance line.
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    if ((a.h > -PORTAL_H) === (b.h > -PORTAL_H)) continue;
    const f = (-PORTAL_H - a.h) / (b.h - a.h), x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f;
    const toward = a.h > b.h ? -1 : 1; // which way the cutting (daylight) is, along the tangent
    const ux = a.ty, uy = -a.tx; // across the road
    // Headwall above the opening (the road sits PORTAL_H below ground here: 5.5 m clearance plus a 1 m roof).
    m.box(x - a.tx * toward * 0.75, y - a.ty * toward * 0.75, 2 * W + 3, 1.5, -1, G + 1.6, ux, uy, '#cfc8b8');
    // The dark mouth of the bore, just in front of the headwall.
    m.box(x + a.tx * toward * 0.08, y + a.ty * toward * 0.08, 2 * W, 0.1, -PORTAL_H, PORTAL_H - 1, ux, uy, MOUTH);
  }
  return mask.take();
}

/** One segment's mesh as it was in `net` (for the demolition effect). */
export function segmentChunk(net: NetSnapshot, segId: number): Chunk | null {
  const s = net.segs.find((x) => x.id === segId);
  if (!s) return null;
  return buildSegment(s, segShape(indexNet(net), s)).chunk;
}

/** One merged mesh for every road surface, marking, junction plate, viaduct and pillar. */
export function buildRoadGeometry(net: NetSnapshot, opts: { cache?: boolean; plates?: boolean } = {}): THREE.BufferGeometry {
  const useCache = opts.cache ?? true;
  const idx = indexNet(net);
  const ends = new Map<number, number[][]>(); // node → road edge points at its trimmed ends
  const chunks: Chunk[] = [];
  const used = new Set<string>();
  for (const s of net.segs) {
    const sh = segShape(idx, s);
    const key = segKey(s, sh);
    const ctx = rampContext(net, idx, s);
    const ckey = ctx ? `${key}|${JSON.stringify(ctx)}` : key;
    let built = useCache ? segCache.get(ckey) : undefined;
    if (!built) { built = buildSegment(s, sh, ctx); if (useCache) segCache.set(ckey, built); }
    used.add(ckey);
    chunks.push(built.chunk);
    if (!ends.has(s.a)) ends.set(s.a, []);
    if (!ends.has(s.b)) ends.set(s.b, []);
    // A ramp peeling off a highway doesn't widen the junction plate (its start lies on the highway).
    const onHighway = (n: number) => s.type === 'ramp' && (idx.segsAt.get(n) ?? []).some((o) => o.type === 'highway');
    if (!onHighway(s.a)) ends.get(s.a)!.push(...built.a);
    if (!onHighway(s.b)) ends.get(s.b)!.push(...built.b);
  }
  if (useCache) for (const k of segCache.keys()) if (!used.has(k)) segCache.delete(k);
  const m = new MeshBuilder();
  if (opts.plates === false) { const g = joinChunks(chunks); g.userData.mask = new THREE.BufferGeometry(); return g; }

  // Junction plates: convex hull of the trimmed road ends around each node.
  for (const n of net.nodes) {
    const segs = idx.segsAt.get(n.id) ?? [];
    const pts = ends.get(n.id);
    if (!pts || segs.length < 1) continue;
    const y = pts.reduce((m2, p) => m2 + p[1], 0) / pts.length;
    const hull = convexHull([...pts.map((p) => [p[0], p[2]]), [n.x, -n.y]]);
    if (segs.length === 1) {
      // Dead end: a cul-de-sac bulb on local streets, a small turnaround otherwise.
      const s0 = segs[0], local = s0.type === 'street' || s0.type === 'avenue';
      if (ROAD_TYPES[s0.type].oneWay) continue; // highways and ramps just end (no turnaround circle)
      const r = local ? BULB_R : segShape(idx, s0).width / 2 + 2;
      disk(m, n.x, n.y, y, r + (local ? 0.9 : 0), SIDEWALK, 20);
      disk(m, n.x, n.y, y + 0.005, r, ASPHALT, 20);
      continue;
    }
    const plate = segs.every((o) => o.type === 'highway' || o.type === 'ramp') ? HIGHWAY : ASPHALT;
    for (let k = 1; k < hull.length - 1; k++) {
      m.tri([hull[0][0], y + 0.01, hull[0][1]], [hull[k + 1][0], y + 0.01, hull[k + 1][1]], [hull[k][0], y + 0.01, hull[k][1]], plate, [0, 1, 0]);
    }
  }
  chunks.push(m.take());
  const g = joinChunks(chunks);
  const masks: Chunk[] = [], lines: Chunk[] = [];
  for (const k of used) { const b = segCache.get(k); if (b?.mask) masks.push(b.mask); if (b?.marks) lines.push(b.marks); }
  g.userData.mask = joinChunks(masks);
  g.userData.marks = joinChunks(lines);
  return g;
}


function disk(m: MeshBuilder, x: number, y2d: number, h: number, r: number, color: string, n: number): void {
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * Math.PI * 2, a1 = ((k + 1) / n) * Math.PI * 2;
    m.tri([x, h, -y2d], [x + Math.cos(a0) * r, h, -y2d - Math.sin(a0) * r], [x + Math.cos(a1) * r, h, -y2d - Math.sin(a1) * r], color, [0, 1, 0]);
  }
}

function convexHull(points: number[][]): number[][] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: number[][] = [], up: number[][] = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

const overlayCache = new Map<string, Chunk>();

/** Traffic data view: a translucent ribbon per direction, recoloured from live speeds. */
export class TrafficOverlay {
  readonly mesh: THREE.Mesh;
  private ranges: [number, number][] = [];
  /** Cars each direction holds when jammed (lanes × length ÷ 7 m). */
  private jam: number[] = [];
  private colors: THREE.BufferAttribute;

  constructor(net: NetSnapshot, edgeOrder: { seg: number; dir: number }[]) {
    const idx = indexNet(net);
    const segById = new Map(net.segs.map((s) => [s.id, s]));
    const chunks: Chunk[] = [];
    const used = new Set<string>();
    let verts = 0;
    for (const e of edgeOrder) {
      const s = segById.get(e.seg);
      let chunk: Chunk | null = null;
      if (s) {
        const sh = segShape(idx, s);
        const key = `${segKey(s, sh)}|${e.dir}`;
        chunk = overlayCache.get(key) ?? null;
        if (!chunk) {
          const m = new MeshBuilder();
          const t = ROAD_TYPES[s.type];
          const pts = sampleShape(sh, 4);
          const half = sh.width / 2;
          if (t.oneWay) ribbon(m, pts, -half + 0.5, half - 0.5, '#ffffff', 0.25);
          else if (e.dir === 0) ribbon(m, pts, t.median / 2 + 0.3, half - 0.5, '#ffffff', 0.25);
          else ribbon(m, pts, -half + 0.5, -t.median / 2 - 0.3, '#ffffff', 0.25);
          chunk = m.take();
          overlayCache.set(key, chunk);
        }
        used.add(key);
        chunks.push(chunk);
      }
      const n = chunk ? chunk.P.length / 3 : 0;
      this.ranges.push([verts, verts + n]);
      this.jam.push(s ? Math.max(1, (s.lanes * cubicLength(fullCubic(idx, s))) / 7) : 1);
      verts += n;
    }
    for (const k of overlayCache.keys()) if (!used.has(k)) overlayCache.delete(k);
    const geo = joinChunks(chunks);
    this.colors = geo.getAttribute('color') as THREE.BufferAttribute;
    this.mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false }));
    this.mesh.renderOrder = 2;
  }

  /**
   * Colour each direction by congestion: current speed ÷ speed limit, weighted by
   * how full the road is, so a road with one car waiting at a light stays green
   * and only roads that are both slow and crowded turn red.
   */
  update(ratio: Float32Array, vol?: Float32Array): void {
    const c = new THREE.Color(), arr = this.colors.array as Float32Array;
    this.ranges.forEach(([a, b], e) => {
      const speed = Math.max(0, Math.min(1, ratio[e] ?? 1));
      const full = vol ? Math.min(1, (vol[e] ?? 0) / (this.jam[e] * 0.25)) : 1;
      const r = 1 - (1 - speed) * full;
      if (r > 0.85) c.set('#3fbf5a'); else if (r > 0.6) c.set('#e8d23a'); else if (r > 0.35) c.set('#e8842a'); else c.set('#d6312a');
      for (let v = a; v < b; v++) { arr[v * 3] = c.r; arr[v * 3 + 1] = c.g; arr[v * 3 + 2] = c.b; }
    });
    this.colors.needsUpdate = true;
  }
}

/**
 * Zoning overlay: a coloured strip along each zoned side of a road, just past
 * the sidewalk (where the lots start), drawn translucent over everything.
 */
export function buildZoneGeometry(net: NetSnapshot, colors: Record<string, string>): THREE.BufferGeometry {
  const idx = indexNet(net);
  const m = new MeshBuilder();
  for (const s of net.segs) {
    if (!s.zones) continue;
    const sh = segShape(idx, s);
    const pts = sampleShape(sh, 4), hw = sh.width / 2;
    for (const [side, z] of [[1, s.zones.r], [-1, s.zones.l]] as const) {
      if (!z || !colors[z]) continue;
      const o0 = side * (hw + 2.2), o1 = side * (hw + 9), o2 = side * (hw + 9.8);
      ribbon(m, pts, Math.min(o0, o1), Math.max(o0, o1), colors[z], 0.3);
      // A dark edge so the strip reads even on grass of a similar colour.
      const dark = '#' + new THREE.Color(colors[z]).multiplyScalar(0.35).getHexString();
      ribbon(m, pts, Math.min(o1, o2), Math.max(o1, o2), dark, 0.3);
    }
  }
  return m.build();
}
