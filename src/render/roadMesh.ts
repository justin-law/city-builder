import * as THREE from 'three';
import { BULB_R, LANE_W, LEVEL_H } from '../config';
import type { NetSnapshot, RoadNetwork, RSeg } from '../net/network';
import { ROAD_TYPES, dirLanes } from '../net/roadTypes';
import { fullCubic, indexNet, laneFade, nextHighway, rampSide, sampleShape, segShape, taperNode, throughHighway, throughRoad, widthOf } from '../net/shape';
import { bez, closest, cubicLength, smoothstep, tangent, type Cubic, type V2 } from '../net/geometry';
import { MeshBuilder, joinChunks, type Chunk } from './meshBuilder';
import { buildBridge, girderDepth } from './bridgeMesh';
import { chunkOf, mix, type ChunkPart } from './chunks';
import { crown } from './foliage';
import { PORTAL_H } from '../net/bridges';
import { ZONE_DEPTH } from '../world/zoning';
import { LOOK, MUTE_GLSL } from './toon';
import { RING_WALK, ringDrawn, ringNode, type RingNode } from '../net/ringShape';

/** A link between decks: a warm surface and pale rails, to tell it from the decks round it. */
const LINK = '#8c5a3c', RAIL = '#e8e2d2';
const ASPHALT = '#4a4e5c', HIGHWAY = '#424655', WHITE = '#f4f2ea', YELLOW = '#f0dc3a', SIDEWALK = '#d6d0c2', CONCRETE = '#b8b2a6';
const LIFT = 0.06;

export type Sample = { x: number; y: number; h: number; tx: number; ty: number };

/** Point offset `o` metres to the right of the centreline sample, at height dy above the road. */
const at = (p: Sample, o: number, dy = 0) => [p.x + p.ty * o, p.h + LIFT + dy, -(p.y - p.tx * o)];

const CURB = '#cfc9bb', MEDIAN = '#5d9e3c';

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
 * view moves (from far away they're much thinner than a pixel).
 */
class Marks {
  private P: number[] = []; private C: number[] = []; private N: number[] = [];
  vertex(p: number[], n: number[], c: THREE.Color): void {
    this.P.push(p[0], p[1], p[2]); this.N.push(n[0], n[1], n[2]); this.C.push(c.r, c.g, c.b);
  }
  take(): Chunk { return { P: Float32Array.from(this.P), C: Float32Array.from(this.C), N: Float32Array.from(this.N) }; }
}
let marks: Marks | null = null; // the builder for the segment being built
/** Trims a strip at offset o for the inside of bends at joints (set while a segment is built). */
let insideTrim: ((pts: Sample[], o: number) => Sample[]) | null = null;
const markColor = new Map<string, THREE.Color>();

/** Painted arrows down each of n lanes, pointing along the samples (dir 1) or back (-1), every 45 m or so. */
function arrows(m: MeshBuilder, pts: Sample[], n: number, dir: 1 | -1): void {
  if (pts.length < 6) return;
  let run = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    run += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (run < 45 && !(i === Math.floor(pts.length / 2) && run > 12)) continue;
    run = 0;
    const p = pts[i];
    // (u along a→b, o to its right; turned half round for traffic b→a, which keeps the winding)
    const P = (u: number, o: number) => [p.x + (p.tx * u + p.ty * o) * dir, p.h + LIFT + 0.03, -(p.y + (p.ty * u - p.tx * o) * dir)];
    for (let k = 0; k < n; k++) {
      const c = (k + 0.5 - n / 2) * LANE_W * dir;
      m.quad(P(-3.5, c - 0.22), P(-3.5, c + 0.22), P(0.8, c + 0.22), P(0.8, c - 0.22), WHITE, [0, 1, 0]);
      m.quad(P(0.8, c - 0.9), P(0.8, c + 0.9), P(3.4, c), P(3.4, c), WHITE, [0, 1, 0]);
    }
  }
}

function stripe(_m: MeshBuilder, pts: Sample[], o: number, w: number, color: string, dashed: boolean): void {
  const mk = marks;
  if (!mk) return;
  if (insideTrim) pts = insideTrim(pts, o);
  if (pts.length < 2) return;
  const col = markColor.get(color) ?? markColor.set(color, new THREE.Color(color)).get(color)!;
  const h = w / 2;
  const quad = (a: Sample, b: Sample) => {
    const ca = at(a, o, 0.03), cb = at(b, o, 0.03);
    const na = [a.ty * h, 0, a.tx * h], nb = [b.ty * h, 0, b.tx * h], ma = [-na[0], 0, -na[2]], mb = [-nb[0], 0, -nb[2]];
    mk.vertex(ca, ma, col); mk.vertex(ca, na, col); mk.vertex(cb, nb, col);
    mk.vertex(ca, ma, col); mk.vertex(cb, nb, col); mk.vertex(cb, mb, col);
  };
  if (!dashed) { for (let i = 0; i < pts.length - 1; i++) quad(pts[i], pts[i + 1]); return; }
  // Dashes, 3 m on and 6 off, fitted to the piece: a whole number of them, each centred in its stretch, so the
  // piece begins and ends half a gap from a dash and the gaps stay even where one piece of road meets the next
  // (they used to restart at every joint, which put two dashes almost end to end wherever a ramp split a highway).
  const lens = [0];
  for (let i = 0; i < pts.length - 1; i++) lens.push(lens[i] + Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y));
  const total = lens[lens.length - 1], P = total / Math.max(1, Math.round(total / 9)), on = Math.min(3, P / 3);
  const lerp = (a: Sample, b: Sample, f: number): Sample => ({ ...a, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, h: a.h + (b.h - a.h) * f });
  for (let k = 0; (k + 0.5) * P - on / 2 < total; k++) {
    const d0 = (k + 0.5) * P - on / 2, d1 = d0 + on;
    for (let i = 0; i < pts.length - 1; i++) {
      const s0 = lens[i], s1 = lens[i + 1];
      if (s1 <= d0 || s0 >= d1 || s1 === s0) continue;
      const a = pts[i], b = pts[i + 1];
      quad(lerp(a, b, Math.max(0, (d0 - s0) / (s1 - s0))), lerp(a, b, Math.min(1, (d1 - s0) / (s1 - s0))));
    }
  }
}

/** Material for lane markings: flat colour, widened to a minimum screen width. */
export const markingMaterial = new THREE.ShaderMaterial({
  uniforms: { uMinHalf: { value: 0 }, uToneTop: LOOK.uToneTop, uMute: LOOK.uMute, uWhiteLines: { value: 0 } },
  vertexShader: /* glsl */ `
    uniform float uMinHalf, uWhiteLines;
    uniform vec3 uToneTop;
    ${MUTE_GLSL}
    varying vec3 vC;
    void main() {
      // (outside the Americas the yellow paint is white: uWhiteLines, from the world's region, regions.ts yellowLines)
      vec3 c = uWhiteLines > 0.5 && color.r > 0.8 && color.g > 0.55 && color.b < 0.45 ? vec3(0.957, 0.949, 0.918) : color;
      vC = mute(c * uToneTop / vec3(1.0, 0.99, 0.95)); // as drawn by day; dimmer at night (see daylight.ts)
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
type EndMeta = { p: Sample; d: { x: number; y: number }; hw: number; walk: boolean };
const segCache = new Map<string, { chunk: Chunk; a: number[][]; b: number[][]; mask?: Chunk; marks?: Chunk; meta?: { a: EndMeta; b: EndMeta } }>();

function segKey(s: NetSnapshot['segs'][number], sh: ReturnType<typeof segShape>): string {
  const f = sh.full;
  return [s.id, s.type, s.lanes, s.oneWay ?? 0, f.p0.x, f.p0.y, f.p1.x, f.p1.y, f.p2.x, f.p2.y, f.p3.x, f.p3.y, sh.t0.toFixed(4), sh.t1.toFixed(4), sh.heightAt(0), sh.heightAt(1), s.bridge ?? '', s.tunnel ? 'T' : '', sh.sig].join('|');
}

/**
 * Where ramps meet highways: for a ramp, the highway carriageways at its ends
 * (its first metres run inside them and aren't drawn, so it peels off the edge);
 * for a highway, which ends have ramps (the edge line is dashed along the merge).
 */
interface RampCtx {
  clip?: { end: 0 | 1; side: number; edge: number; along: Cubic[] }[];
  merge?: [boolean, boolean];
  /** Highway ends where a ramp leaves or joins (beside it, at a gore, or on it, the old way). */
  rampAt?: [boolean, boolean];
  /** Highway ends at a gore where this piece carries the ramp's lane (see net/auxLanes): its edge meets the ramp's. */
  gore?: [boolean, boolean];
  /** Cul-de-sac bulb centres at this road's dead ends: sidewalks stop at the bulb. */
  bulbs?: { x: number; y: number }[];
  /** Where a ramp meets this road from the side (see throughRoad): no sidewalk on that side within r of the point. */
  mouths?: { x: number; y: number; r: number; side: 1 | -1 }[];
  /** Ends where the same road simply carries on into another piece: draw right up to the node. */
  join?: [boolean, boolean];
  /** At a joint that bends: turn angle (radians) and which side is the inside (+1 right of travel, -1 left), per end. */
  bend?: [number, number, number, number];
  /** A roundabout's ring piece drawn by the nodes at its ends instead (see ringPiece). */
  ringDrawn?: true;
  /**
   * A road coming into a roundabout: how far from each end its sidewalks stop, right and left of a→b (end a right, end a
   * left, end b right, end b left), where the kerb curves away to the ring (ringPiece draws the footway on from there).
   */
  ringWalk?: [number, number, number, number];
}

/** A node whose roundabout is drawn whole by ringPiece: both its ring pieces are drawn that way. */
function ringFull(idx: ReturnType<typeof indexNet>, n: number): RingNode | null {
  const r = ringNode(idx, n);
  return r && ringHalves(idx, n).every(Boolean) ? r : null;
}

/** Which of a ring node's two halves (back towards the node before, on towards the next) ringPiece draws. */
function ringHalves(idx: ReturnType<typeof indexNet>, n: number): [boolean, boolean] {
  const segs = idx.segsAt.get(n) ?? [];
  const into = segs.find((s) => s.type === 'ring' && s.b === n), out = segs.find((s) => s.type === 'ring' && s.a === n);
  return [!!into && ringDrawn(idx, into), !!out && ringDrawn(idx, out)];
}

/** Where a road coming into a roundabout stops its sidewalks (see RampCtx.ringWalk). */
function ringWalk(idx: ReturnType<typeof indexNet>, s: RSeg): [number, number, number, number] | null {
  const out: [number, number, number, number] = [0, 0, 0, 0];
  let any = false;
  ([s.a, s.b] as const).forEach((n, end) => {
    const m = ringFull(idx, n)?.mouths.find((q) => q.seg.id === s.id);
    for (const k of m?.sides ?? []) {
      if (k.rf <= 0 || k.u <= 0) continue;
      // (side +1 is right of the way out, d: a→b at end a, b→a at end b)
      const right = end === 0 ? k.side === 1 : k.side === -1;
      out[end * 2 + (right ? 0 : 1)] = Math.round(k.u * 100) / 100;
      any = true;
    }
  });
  return any ? out : null;
}

/**
 * The stretches of pts at or above height `floor` (a tunnel's samples out in the open, in its cuttings), each cut exactly where
 * it crosses that height. Kept apart: a strip drawn through them all would bridge the bore from one cutting to the other.
 */
export function openRuns(pts: Sample[], floor: number): Sample[][] {
  const out: Sample[][] = [];
  let run: Sample[] = [];
  const cross = (a: Sample, b: Sample): Sample => { const f = (floor - a.h) / (b.h - a.h); return { ...a, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, h: floor }; };
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], up = p.h >= floor, prev = pts[i - 1];
    if (prev && up !== prev.h >= floor) {
      const c = cross(prev, p);
      if (up) run = [c]; else { run.push(c); if (run.length > 1) out.push(run); run = []; }
    }
    if (up) run.push(p);
  }
  if (run.length > 1) out.push(run);
  return out;
}

/** pts cut back d0 metres from its start and d1 from its end (exactly, between samples). */
function trimEnds(pts: Sample[], d0: number, d1: number): Sample[] {
  const cut = (q: Sample[], d: number) => {
    if (d <= 0) return q;
    let acc = 0;
    for (let i = 0; i < q.length - 1; i++) {
      const L = Math.hypot(q[i + 1].x - q[i].x, q[i + 1].y - q[i].y);
      if (acc + L > d) {
        const f = (d - acc) / Math.max(1e-6, L), a = q[i], b = q[i + 1];
        return [{ ...a, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, h: a.h + (b.h - a.h) * f }, ...q.slice(i + 1)];
      }
      acc += L;
    }
    return [];
  };
  return cut(cut(pts, d0).reverse(), d1).reverse();
}

/**
 * The next piece of the same road at node n, where the road simply carries on
 * (straight or round a bend): the only other road there, or, for a highway,
 * its other piece where ramps leave and join it.
 */
function nextPiece(idx: ReturnType<typeof indexNet>, s: NetSnapshot['segs'][number], n: number): NetSnapshot['segs'][number] | null {
  const at = idx.segsAt.get(n) ?? [];
  if (at.length === 2) {
    const o = at[0].id === s.id ? at[1] : at[0];
    return o.type === s.type && (o.lanes === s.lanes || s.type === 'highway') ? o : null;
  }
  const hw = s.type === 'highway' ? throughHighway(idx, n) : null;
  return hw ? (hw[0].id === s.id ? hw[1] : hw[0]) : null;
}

/** `rings`: roundabouts drawn whole round their nodes (false for a preview that draws no junctions). */
function segContext(net: NetSnapshot, idx: ReturnType<typeof indexNet>, s: NetSnapshot['segs'][number], rings = true): RampCtx | null {
  if (!rings) return roadContext(net, idx, s);
  if (s.type === 'ring' && ringDrawn(idx, s)) return { ringDrawn: true };
  const ctx = roadContext(net, idx, s), walk = s.type === 'ring' ? null : ringWalk(idx, s);
  return walk ? { ...(ctx ?? {}), ringWalk: walk } : ctx;
}

function roadContext(net: NetSnapshot, idx: ReturnType<typeof indexNet>, s: NetSnapshot['segs'][number]): RampCtx | null {
  const ctx = rampContext(net, idx, s);
  const join: [boolean, boolean] = [!!nextPiece(idx, s, s.a), !!nextPiece(idx, s, s.b)];
  if (!join[0] && !join[1]) return ctx;
  // Bend at each joined end: angle between this piece (heading into the node) and the next (heading out).
  const bend: [number, number, number, number] = [0, 0, 0, 0];
  const c = fullCubic(idx, s);
  [s.a, s.b].forEach((n, k) => {
    if (!join[k]) return;
    const o = nextPiece(idx, s, n)!;
    const din = k === 0 ? (() => { const t = tangent(c, 0); return { x: -t.x, y: -t.y }; })() : tangent(c, 1);
    const oc = fullCubic(idx, o), to = tangent(oc, o.a === n ? 0 : 1), dout = o.a === n ? to : { x: -to.x, y: -to.y };
    const cos = Math.max(-1, Math.min(1, din.x * dout.x + din.y * dout.y)), cr = din.x * dout.y - din.y * dout.x;
    if (cos > 0.995) return;
    // Turning left (cr > 0) puts the inside on the left of travel along this piece; travel along piece a→b, so flip at end a.
    const insideOfTravel = cr > 0 ? -1 : 1;
    bend[k * 2] = Math.round(Math.acos(cos) * 1000) / 1000;
    bend[k * 2 + 1] = k === 0 ? -insideOfTravel : insideOfTravel;
  });
  return { ...(ctx ?? {}), join, bend };
}

function rampContext(net: NetSnapshot, idx: ReturnType<typeof indexNet>, s: NetSnapshot['segs'][number]): RampCtx | null {
  if (s.type === 'ramp') {
    // The carriageway each end runs beside (and its next piece, in case the first is short): the ramp is drawn
    // only where it has come out from under that carriageway's edge.
    const clip: NonNullable<RampCtx['clip']> = [];
    ([s.a, s.b] as const).forEach((n, end) => {
      const r = rampSide(idx, s, n);
      if (!r || !r.side) return; // (straight on from a highway's end: nothing to come out from under)
      const far = r.h.a === n ? r.h.b : r.h.a, more = throughHighway(idx, far)?.find((o) => o.id !== r.h.id) ?? (idx.segsAt.get(far)!.length === 2 ? idx.segsAt.get(far)!.find((o) => o.id !== r.h.id && o.type === 'highway') : undefined);
      const shift = ((r.h.lanes - ROAD_TYPES.highway.lanes) * LANE_W) / 2;
      clip.push({ end: end as 0 | 1, side: r.side, edge: r.side * (widthOf(r.h) / 2) + shift, along: [fullCubic(idx, r.h), ...(more ? [fullCubic(idx, more)] : [])] });
    });
    return clip.length ? { clip } : null;
  }
  if (s.type === 'street' || s.type === 'avenue' || s.type === 'stroad') {
    const bulbs = s.type === 'stroad' ? [] : [s.a, s.b].filter((n) => (idx.segsAt.get(n) ?? []).length === 1).map((n) => { const q = idx.nodes.get(n)!; return { x: q.x, y: q.y }; });
    // Ramps meeting it from the side at an interchange: the sidewalk on that side stops for the ramp's mouth.
    const mouths: NonNullable<RampCtx['mouths']> = [];
    const c = fullCubic(idx, s);
    for (const n of [s.a, s.b]) {
      if (!throughRoad(idx, n)?.includes(s)) continue;
      const q = idx.nodes.get(n)!, tg = tangent(c, n === s.a ? 0 : 1);
      for (const r of idx.segsAt.get(n) ?? []) {
        if (r.type !== 'ramp' || r.link) continue; // (a link between decks leaves from inside the road, not its side)
        const rc = fullCubic(idx, r), rt = tangent(rc, r.a === n ? 0 : 1), out = r.a === n ? rt : { x: -rt.x, y: -rt.y };
        const sin = tg.x * out.y - tg.y * out.x; // > 0: the ramp is on the left of this road's a→b
        mouths.push({ x: Math.round(q.x * 10) / 10, y: Math.round(q.y * 10) / 10, r: Math.round((widthOf(r) / 2 / Math.max(0.35, Math.abs(sin)) + 6) * 10) / 10, side: sin > 0 ? -1 : 1 });
      }
    }
    return bulbs.length || mouths.length ? { ...(bulbs.length ? { bulbs } : {}), ...(mouths.length ? { mouths } : {}) } : null;
  }
  if (s.type === 'highway') {
    const has = (n: number) => (idx.segsAt.get(n) ?? []).some((o) => o.type === 'ramp');
    const rampAt: [boolean, boolean] = [has(s.a), has(s.b)];
    // The dashed edge line along a merge belongs to an old-style ramp end, lying on the highway; at a gore the
    // ramp's lane is its own (the speed-change lane), and the edge stays solid.
    const old = (n: number) => { const o = nextHighway(idx, s, n); return !o || o.lanes === s.lanes; };
    const merge: [boolean, boolean] = [rampAt[0] && old(s.a), rampAt[1] && old(s.b)];
    const atGore = (n: number) => { const o = nextHighway(idx, s, n); return !!o && o.lanes < s.lanes && (idx.segsAt.get(n) ?? []).some((r) => r.type === 'ramp' && !!r.port?.[r.a === n ? 'a' : 'b']); };
    const gore: [boolean, boolean] = [atGore(s.a), atGore(s.b)];
    return rampAt[0] || rampAt[1] ? { ...(merge[0] || merge[1] ? { merge } : {}), rampAt, ...(gore[0] || gore[1] ? { gore } : {}) } : null;
  }
  return null;
}

const EMPTY: Chunk = { P: new Float32Array(0), C: new Float32Array(0), N: new Float32Array(0) };

function buildSegment(s: NetSnapshot['segs'][number], sh: ReturnType<typeof segShape>, ctx: RampCtx | null = null) {
  if (ctx?.ringDrawn) {
    // (a roundabout's ring: drawn round its nodes, see ringPiece; the ends are kept for anything that looks at them)
    const pts = sampleShape(sh, 3), hw = sh.width / 2, first = pts[0], last = pts[pts.length - 1];
    return { chunk: EMPTY, a: [at(first, -hw), at(first, hw)], b: [at(last, -hw), at(last, hw)], marks: EMPTY };
  }
  const m = new MeshBuilder();
  const mk = (marks = new Marks());
  const t = ROAD_TYPES[s.type];
  let pts = sampleShape(sh, 3);
  const hw = sh.width / 2;
  // On the inside of a bend, strips at offset o meet the next piece |o|·tan(angle/2) before the node: stop them there.
  insideTrim = null;
  if (ctx?.bend && (ctx.bend[0] || ctx.bend[2])) {
    const b = ctx.bend;
    insideTrim = (q: Sample[], o: number) => {
      let out = q;
      for (const end of [0, 1] as const) {
        const ang = b[end * 2], side = b[end * 2 + 1];
        if (!ang || Math.sign(o) !== side) continue;
        const cut = Math.abs(o) * Math.tan(Math.min(1.9, ang) / 2); // joints bend up to ~107 deg (sharper is a junction)
        const arr = end ? [...out].reverse() : [...out];
        let i = 0, acc = 0;
        while (i < arr.length - 1) {
          const L = Math.hypot(arr[i + 1].x - arr[i].x, arr[i + 1].y - arr[i].y);
          if (acc + L >= cut) {
            // Cut exactly at the right distance, between samples i and i+1.
            const f = (cut - acc) / Math.max(1e-6, L), a0 = arr[i], a1 = arr[i + 1];
            arr[i] = { ...a0, x: a0.x + (a1.x - a0.x) * f, y: a0.y + (a1.y - a0.y) * f, h: a0.h + (a1.h - a0.h) * f };
            break;
          }
          acc += L; i++;
        }
        const kept = arr.slice(i);
        out = end ? kept.reverse() : kept;
      }
      return out;
    };
  }
  if (ctx?.join) {
    // Run right up to the node where the road carries on into its next piece (no gap in sidewalks or lines).
    const node = (end: 0 | 1) => { const p = end ? sh.full.p3 : sh.full.p0, q = end ? pts[pts.length - 1] : pts[0]; return { ...q, x: p.x + q.ty * sh.shift, y: p.y - q.tx * sh.shift, h: sh.heightAt(end) }; };
    if (ctx.join[0]) pts = [node(0), ...pts];
    if (ctx.join[1]) pts = [...pts, node(1)];
  }
  // A ramp beside its highway: at each point, how much of its width has come out from under the carriageway's
  // edge (lo..hi, across the ramp). It is drawn only there, so it grows out of the highway as a wedge.
  let lo: Float32Array | null = null, hi: Float32Array | null = null;
  if (ctx?.clip) {
    lo = new Float32Array(pts.length).fill(-hw); hi = new Float32Array(pts.length).fill(hw);
    for (const c of ctx.clip) {
      let gone = 0;
      for (let k = 0; k < pts.length && gone < 140; k++) {
        const i = c.end ? pts.length - 1 - k : k, p = pts[i];
        if (k) { const q = pts[c.end ? i + 1 : i - 1]; gone += Math.hypot(p.x - q.x, p.y - q.y); }
        const hit = c.along.map((cu) => ({ cu, h: closest(cu, p) })).reduce((a, b) => (a.h.d <= b.h.d ? a : b));
        const hd = tangent(hit.cu, hit.h.t), d = (p.x - hit.h.pt.x) * hd.y - (p.y - hit.h.pt.y) * hd.x; // how far right of the carriageway's centre
        if (c.side > 0) lo[i] = Math.max(lo[i], c.edge - d - 0.2); else hi[i] = Math.min(hi[i], c.edge - d + 0.2);
      }
    }
  }
  // A highway losing lanes towards an end (see SegShape.grow): its outer edge closes in over the taper.
  // At a gore its edge eases in to meet the ramp's (a ramp's shoulder is narrower than a highway's).
  const narrows = s.type === 'highway' && (sh.grow[0] > 0 || sh.grow[1] > 0 || !!ctx?.gore);
  if (narrows) {
    lo ??= new Float32Array(pts.length).fill(-hw); hi ??= new Float32Array(pts.length).fill(hw);
    const along = [0];
    for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    const total = along[along.length - 1], step = t.shoulder - ROAD_TYPES.ramp.shoulder, ease = (d: number) => (d >= 25 ? 0 : 1 - smoothstep(d / 25));
    for (let i = 0; i < pts.length; i++) {
      const g = (ctx?.gore?.[0] ? step * ease(along[i]) : 0) + (ctx?.gore?.[1] ? step * ease(total - along[i]) : 0);
      hi[i] = Math.min(hi[i], hw - g - LANE_W * (sh.grow[0] * laneFade(along[i], total) + sh.grow[1] * laneFade(total - along[i], total)));
    }
  }
  const cut = lo && hi ? { lo, hi } : null;
  const surface = s.link ? LINK : s.type === 'highway' || s.type === 'ramp' ? HIGHWAY : ASPHALT;
  if (!cut) ribbon(m, pts, -hw, hw, surface);
  else {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      if (cut.lo[i] >= cut.hi[i] && cut.lo[i + 1] >= cut.hi[i + 1]) continue;
      // (a hair lower where it is partly under the carriageway, so the two surfaces never fight)
      const da = ctx?.clip && (cut.lo[i] > -hw || cut.hi[i] < hw) ? -0.02 : 0, db = ctx?.clip && (cut.lo[i + 1] > -hw || cut.hi[i + 1] < hw) ? -0.02 : 0;
      m.quad(at(a, Math.min(cut.lo[i], cut.hi[i]), da), at(a, cut.hi[i], da), at(b, cut.hi[i + 1], db), at(b, Math.min(cut.lo[i + 1], cut.hi[i + 1]), db), surface, [0, 1, 0]);
    }
  }
  /** The stretch along which a strip at offset o can be seen (all of it, except on a ramp still under its highway). */
  if (s.link) linkDressing(m, pts, hw);
  const seen = (all: Sample[], o: number) => (cut && all === pts ? pts.filter((_, i) => o > cut.lo[i] + 0.3 && o < cut.hi[i] - 0.3) : all);

  // Markings (quiet residential streets have none); they stop at cul-de-sac bulbs too.
  const lines = ctx?.bulbs ? pts.filter((p) => ctx.bulbs!.every((c) => Math.hypot(p.x - c.x, p.y - c.y) > BULB_R)) : pts;
  if (s.oneWay) {
    // Made one-way: lane lines across the whole width (no centre line), arrows down every lane.
    const n = dirLanes(s), half = (n * LANE_W) / 2;
    if (s.type !== 'street') {
      for (const side of [-1, 1]) stripe(m, lines, side * half, 0.15, WHITE, false);
      for (let k = 1; k < n; k++) stripe(m, lines, -half + k * LANE_W, 0.12, WHITE, true);
    }
    arrows(m, lines, n, s.oneWay);
  } else if (s.type === 'street') { /* plain asphalt */ }
  else if (t.oneWay) {
    const half = (s.lanes * LANE_W) / 2;
    stripe(m, seen(lines, -half), -half, 0.15, s.type === 'highway' ? YELLOW : WHITE, false);
    if (narrows && cut && lines === pts) {
      // The outer edge line follows the closing edge (moved out to each point's edge, then drawn at the paint's edge).
      const edge = pts.map((p, i) => { const o = Math.min(half, cut.hi[i] - t.shoulder) - half; return { ...p, x: p.x + p.ty * o, y: p.y - p.tx * o }; });
      stripe(m, edge, half, 0.15, WHITE, false);
    } else if (ctx?.merge) {
      // Outer edge line: dashed along the merge or diverge with a ramp (about 80 m), solid elsewhere.
      const n = Math.min(Math.floor(lines.length / 2), 27);
      const a = ctx.merge[0] ? n : 0, b = ctx.merge[1] ? lines.length - 1 - n : lines.length - 1;
      if (a > 0) stripe(m, lines.slice(0, a + 1), half, 0.15, WHITE, true);
      if (b > a) stripe(m, lines.slice(a, b + 1), half, 0.15, WHITE, false);
      if (b < lines.length - 1) stripe(m, lines.slice(b), half, 0.15, WHITE, true);
    } else stripe(m, seen(lines, half), half, 0.15, WHITE, false);
    for (let k = 1; k < s.lanes; k++) stripe(m, seen(lines, -half + k * LANE_W), -half + k * LANE_W, 0.12, WHITE, true);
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
  if (s.type === 'stroad' && !s.oneWay && pts.length > 20 && !pts.some((p) => p.h > 1)) {
    // (in a tunnel, only out in the open: the median stops at the portal, and its trees stand on it, down in the cutting)
    const med = t.median / 2, mid = pts.slice(8, pts.length - 8);
    for (const run of openRuns(mid, s.tunnel ? -PORTAL_H + 0.3 : -Infinity)) {
      ribbon(m, run, -med + 0.2, med - 0.2, CURB, 0.18);
      ribbon(m, run, -med + 0.5, med - 0.5, MEDIAN, 0.22);
    }
    for (let i = 4; i < mid.length - 4; i += 5) {
      const p = mid[i];
      if (s.tunnel && p.h < -PORTAL_H + 3) continue; // (not in the bore, nor brushing the headwall)
      m.box(p.x, p.y, 0.4, 0.4, p.h + 0.2, 2.2, 1, 0, '#6b4a2e');
      crown(m, p.x, p.y, p.h + 4.2, 2.1 + ((i * 7) % 5) * 0.12, i % 3 ? '#3f8a2e' : '#4f9a36');
    }
  }

  const elevated = pts.some((p) => p.h > 1);
  if (t.access && !elevated) {
    // Sidewalks stop where a cul-de-sac bulb begins (the bulb has its own ring of sidewalk).
    const walk = ctx?.bulbs ? pts.filter((p) => ctx.bulbs!.every((c) => Math.hypot(p.x - c.x, p.y - c.y) > BULB_R + 0.5)) : pts;
    // (and where the kerb curves away into a roundabout)
    const rw = ctx?.ringWalk, walkR = rw ? trimEnds(walk, rw[0], rw[2]) : walk, walkL = rw ? trimEnds(walk, rw[1], rw[3]) : walk;
    const wr = insideTrim ? insideTrim(walkR, hw) : walkR, wl = insideTrim ? insideTrim(walkL, -hw) : walkL; // trimmed at the road edge: sidewalks may overlap each other, never the road
    // (and stop for a ramp's mouth on their side)
    const open = (pts: Sample[], side: 1 | -1) => (ctx?.mouths ? pts.filter((p) => ctx.mouths!.every((g) => g.side !== side || Math.hypot(p.x - g.x, p.y - g.y) > g.r)) : pts);
    // (and a tunnel's stop where its cutting begins: the walls stand at the road's edge, and there is no walking in the bore)
    const daylight = (q: Sample[]) => (s.tunnel ? openRuns(q, -0.05) : [q]);
    for (const run of daylight(open(wr, 1))) if (run.length > 1) ribbon(m, run, hw, hw + 1.8, SIDEWALK, 0.12);
    for (const run of daylight(open(wl, -1))) if (run.length > 1) ribbon(m, run, -hw - 1.8, -hw, SIDEWALK, 0.12);
  }
  // Viaduct: deck sides, underside and pillars where the road is in the air (bridges draw their own supports).
  // (a link between decks runs inside its stacked road: no sides or supports of its own)
  const girder = s.link ? 0 : s.bridge ? girderDepth(s.bridge) : 1.4;
  // Along a merge or diverge, a ramp's deck runs flush beside the highway's, a hair lower where the two overlap:
  // there the highway's side starts just below the ramp's surface, or its top edge shows through as a thin line.
  const nm = Math.min(Math.floor(pts.length / 2), 27);
  const sideTop = (i: number) => (ctx?.rampAt && ((ctx.rampAt[0] && i <= nm) || (ctx.rampAt[1] && i >= pts.length - 1 - nm)) ? -0.05 : 0);
  for (let i = 0; i < pts.length - 1 && girder > 0; i++) {
    const a = pts[i], b = pts[i + 1];
    if (a.h < 0.5 && b.h < 0.5) continue;
    // (a ramp still under its highway's edge has no side of its own there yet)
    const la = cut ? cut.lo[i] : -hw, lb = cut ? cut.lo[i + 1] : -hw, ha = cut ? cut.hi[i] : hw, hb = cut ? cut.hi[i + 1] : hw;
    if (la >= ha && lb >= hb) continue;
    for (const side of [-1, 1]) {
      const along = side > 0 && narrows && !ctx?.clip; // (the edge of a highway closing in over a lane taper)
      if (!along && (side < 0 ? la > -hw || lb > -hw : ha < hw || hb < hw)) continue;
      const o0 = along ? ha : side * hw, o1 = along ? hb : side * hw;
      const top0 = at(a, o0, sideTop(i)), top1 = at(b, o1, sideTop(i + 1)), bot0 = at(a, o0, -girder), bot1 = at(b, o1, -girder);
      if (side > 0) m.quad(top0, bot0, bot1, top1, CONCRETE); else m.quad(top1, bot1, bot0, top0, CONCRETE);
    }
    m.quad(at(a, ha, -girder), at(a, Math.min(la, ha), -girder), at(b, Math.min(lb, hb), -girder), at(b, hb, -girder), '#7d7a72', [0, -1, 0]);
  }
  // (a stacked road's upper deck: the bridge under it is the bottom deck's, and it stands on bents astride that deck)
  if (s.bridge && !s.deck) buildBridge(m, s.bridge, pts, hw, at);
  let since = 0;
  for (let i = 1; i < pts.length && (!s.bridge || s.deck) && !s.link; i++) {
    since += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (since < 32 || pts[i].h < 3) continue;
    if (cut && ctx?.clip && (cut.lo[i] > -hw || cut.hi[i] < hw)) continue; // (no pier of its own while it shares the highway's deck)
    since = 0;
    const p = pts[i];
    if (s.deck) stackBent(m, p, hw, girder, s.deck);
    else m.box(p.x, p.y, 1.6, Math.min(hw * 1.4, 8), -0.1, p.h - 1.3, p.tx, p.ty, CONCRETE);
  }
  const mask = s.tunnel ? tunnelPortals(m, pts, hw) : undefined;
  const first = pts[0], last = pts[pts.length - 1];
  marks = null;
  insideTrim = null;
  // Ends: position, direction into the node, half width, sidewalk? (for mitring bends between pieces of the same road)
  const walk = t.access && !elevated;
  const meta = { a: { p: first, d: { x: -first.tx, y: -first.ty }, hw, walk }, b: { p: last, d: { x: last.tx, y: last.ty }, hw, walk } };
  return { chunk: m.take(), a: [at(first, -hw), at(first, hw)], b: [at(last, -hw), at(last, hw)], mask, marks: mk.take(), meta };
}

/**
 * A bent under a stacked road's upper deck: a column in each shoulder of the deck below and a crossbeam under
 * this one, all within the road's own width (adding decks takes no land beside it). Each deck's columns are a
 * little thicker than the ones below, so the bents of a triple-decker nest rather than share faces (which would
 * flicker).
 */
function stackBent(m: MeshBuilder, p: Sample, hw: number, girder: number, deck: number): void {
  const thick = 0.8 + deck * 0.2, off = hw - 0.2 - (0.8 + MAX_DECK_BENT * 0.2) / 2, top = p.h - Math.max(0.5, girder) - 0.9;
  const ux = p.ty, uy = -p.tx; // across the road
  for (const side of [-1, 1]) m.box(p.x + ux * side * off, p.y + uy * side * off, thick, thick, -0.1, top + 0.9, p.tx, p.ty, CONCRETE);
  m.box(p.x, p.y, thick, (off + thick / 2) * 2, top, 0.9, p.tx, p.ty, CONCRETE);
}

/**
 * A link between a stacked road's decks, dressed to stand out from the decks it runs along: a guard rail down
 * each side, and chevrons on it pointing the way it goes (a link is one-way, a to b).
 */
function linkDressing(m: MeshBuilder, pts: Sample[], hw: number): void {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    for (const side of [-1, 1]) {
      const o = side * (hw - 0.15), a0 = at(a, o), b0 = at(b, o), a1 = at(a, o, 1), b1 = at(b, o, 1);
      m.quad(a0, b0, b1, a1, RAIL);
      m.quad(a1, b1, b0, a0, RAIL); // (both faces: seen from the deck and from beside it)
    }
  }
  // The lane it takes over on the deck above is painted to match, so it shows from above too (the link itself is
  // mostly under that deck).
  const top = Math.round(Math.max(...pts.map((p) => p.h)) / LEVEL_H) * LEVEL_H + 0.06, above = pts.map((p) => ({ ...p, h: top })); // (its top end is trimmed short of that deck: at the deck's own height)
  ribbon(m, above, -hw + 0.3, hw - 0.3, LINK, 0.03);
  const shift = (p: Sample, d: number): Sample => ({ ...p, x: p.x + p.tx * d, y: p.y + p.ty * d });
  for (const line of [pts, above]) {
    let since = 0;
    for (let i = 1; i < line.length - 1; i++) {
      since += Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y);
      if (since < 9) continue;
      since = 0;
      const p = line[i], tip = at(shift(p, 1.8), 0, 0.12), l = at(shift(p, -0.8), -hw * 0.6, 0.12), r = at(shift(p, -0.8), hw * 0.6, 0.12);
      m.tri(tip, l, r, YELLOW, [0, 1, 0]);
      m.tri(tip, r, l, YELLOW, [0, 1, 0]);
    }
  }
}

/** (the thickest bent's deck: every deck's columns share a centre, inside the edge by half the thickest) */
const MAX_DECK_BENT = 2;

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
  const joinEnds = new Map<number, EndMeta[]>();
  const m0 = new MeshBuilder();
  const chunks: Chunk[] = [], ghostMarks: Chunk[] = [];
  const used = new Set<string>();
  for (const s of net.segs) {
    const sh = segShape(idx, s);
    const key = segKey(s, sh);
    const ctx = segContext(net, idx, s, opts.plates !== false);
    const ckey = ctx ? `${key}|${JSON.stringify(ctx)}` : key;
    let built = useCache ? segCache.get(ckey) : undefined;
    if (!built) { built = buildSegment(s, sh, ctx); if (useCache) segCache.set(ckey, built); }
    used.add(ckey);
    chunks.push(built.chunk);
    if (built.marks) ghostMarks.push(built.marks);
    if (!ends.has(s.a)) ends.set(s.a, []);
    if (!ends.has(s.b)) ends.set(s.b, []);
    // A ramp peeling off a highway that carries on doesn't make a junction plate (its start lies on the highway).
    // Where the highway ends and ramps take over, the plate is the taper between them.
    const onHighway = (n: number) => s.type === 'ramp' && !!throughHighway(idx, n);
    if (!onHighway(s.a)) ends.get(s.a)!.push(...built.a);
    if (!onHighway(s.b)) ends.get(s.b)!.push(...built.b);
    if (built.meta && ctx?.join) {
      if (ctx.join[0]) (joinEnds.get(s.a) ?? joinEnds.set(s.a, []).get(s.a)!).push(built.meta.a);
      if (ctx.join[1]) (joinEnds.get(s.b) ?? joinEnds.set(s.b, []).get(s.b)!).push(built.meta.b);
    }
  }
  // Bends where a road carries on into its next piece: fill the outside corner (asphalt and sidewalk), mitred.
  // (a roundabout's nodes are drawn whole below)
  for (const [n, pair] of joinEnds) if (pair.length === 2 && (opts.plates === false || !ringFull(idx, n))) mitre(m0, pair[0], pair[1]);
  chunks.push(m0.take());
  if (useCache) for (const k of segCache.keys()) if (!used.has(k)) segCache.delete(k);
  const m = new MeshBuilder();
  if (opts.plates === false) { const g = joinChunks(chunks); g.userData.mask = new THREE.BufferGeometry(); g.userData.marks = joinChunks(ghostMarks); return g; }

  const plateLines = (marks = new Marks());
  for (const n of net.nodes) {
    const r = ringNode(idx, n.id), halves = r ? ringHalves(idx, n.id) : null;
    if (r) ringPiece(m, r, halves!);
    if (!r || !halves!.every(Boolean)) junctionPlate(m, idx, n, ends.get(n.id));
  }
  marks = null;
  chunks.push(m.take());
  const g = joinChunks(chunks);
  const masks: Chunk[] = [], lines: Chunk[] = [plateLines.take()];
  for (const k of used) { const b = segCache.get(k); if (b?.mask) masks.push(b.mask); if (b?.marks) lines.push(b.marks); }
  g.userData.mask = joinChunks(masks);
  g.userData.marks = joinChunks(lines);
  return g;
}

/** Junction plate: the convex hull of the trimmed road ends around a node (or a turning circle at a dead end). */
function junctionPlate(m: MeshBuilder, idx: ReturnType<typeof indexNet>, n: NetSnapshot['nodes'][number], pts: number[][] | undefined): void {
  const segs = idx.segsAt.get(n.id) ?? [];
  if (!pts || !pts.length || segs.length < 1) return;
  if (segs.every((s) => s.tunnel)) return; // (below ground, out of sight: a plate here would lie on the grass)
  if (throughHighway(idx, n.id)) return; // (the highway is drawn straight through: its ramps grow out of its edge)
  const y = pts.reduce((m2, p) => m2 + p[1], 0) / pts.length;
  const road = throughRoad(idx, n.id);
  if (road) {
    // An interchange's ramp terminal: the road is drawn straight through, lanes and all, and each ramp's mouth is
    // paved from its end out to the road's near edge, flared a little either side.
    const tg = (() => { const t = tangent(fullCubic(idx, road[0]), road[0].a === n.id ? 0 : 1); return road[0].a === n.id ? t : { x: -t.x, y: -t.y }; })();
    const H = widthOf(road[0]) / 2, P = (x: number, z: number) => [x, y + 0.01, -z];
    for (const r of segs) {
      // (a link between decks runs along the road, inside it: it has no mouth to pave, and one along the road
      // would never meet the road's edge, so the paving ran off the map)
      if (r.type !== 'ramp' || r.link) continue;
      const sh = segShape(idx, r), atA = r.a === n.id, t = atA ? sh.t0 : sh.t1;
      const e = bez(sh.full, t), rt = tangent(sh.full, t), l = Math.hypot(rt.x, rt.y) || 1;
      const out = atA ? { x: rt.x / l, y: rt.y / l } : { x: -rt.x / l, y: -rt.y / l }; // (away from the node)
      const side = Math.sign(tg.x * out.y - tg.y * out.x) || 1, nx = -tg.y * side, ny = tg.x * side; // toward the ramp
      const hw = sh.width / 2, px = -out.y, py = out.x;
      const corner = (k: number) => ({ x: e.x + px * hw * k, y: e.y + py * hw * k });
      // Where a corner, followed back toward the road, meets its near edge (then 2.5 m further out along it).
      const onEdge = (c: { x: number; y: number }, k: number) => {
        const ex = n.x + nx * (H - 0.3), ey = n.y + ny * (H - 0.3);
        const den = -out.x * tg.y + out.y * tg.x || 1e-6;
        const s = ((ex - c.x) * tg.y - (ey - c.y) * tg.x) / den;
        const q = { x: c.x - out.x * s, y: c.y - out.y * s };
        const away = Math.sign((q.x - e.x) * tg.x + (q.y - e.y) * tg.y) || k;
        return { x: q.x + tg.x * 2.5 * away, y: q.y + tg.y * 2.5 * away };
      };
      const a = corner(1), b = corner(-1), qa = onEdge(a, 1), qb = onEdge(b, -1);
      for (const [p, q, s2] of [[a, b, qb], [a, qb, qa]] as const) {
        m.tri(P(p.x, p.y), P(q.x, q.y), P(s2.x, s2.y), ASPHALT, [0, 1, 0]);
        m.tri(P(p.x, p.y), P(s2.x, s2.y), P(q.x, q.y), ASPHALT, [0, 1, 0]);
      }
    }
    return;
  }
  const hull = convexHull([...pts.map((p) => [p[0], p[2]]), [n.x, -n.y]]);
  if (segs.length === 1) {
    // Dead end: a cul-de-sac bulb on local streets, a small turnaround otherwise.
    const s0 = segs[0], local = s0.type === 'street' || s0.type === 'avenue';
    if (ROAD_TYPES[s0.type].oneWay) return; // highways and ramps just end (no turnaround circle)
    const r = local ? BULB_R : segShape(idx, s0).width / 2 + 2;
    disk(m, n.x, n.y, y, r + (local ? 0.9 : 0), SIDEWALK, 20);
    disk(m, n.x, n.y, y + 0.005, r, ASPHALT, 20);
    return;
  }
  const plate = segs.every((o) => o.type === 'highway' || o.type === 'ramp') ? HIGHWAY : ASPHALT;
  const star = cornerPlate(idx, n, segs);
  if (star) {
    for (let k = 0; k < star.length; k++) {
      const p = star[k], q = star[(k + 1) % star.length];
      m.tri([n.x, y + 0.01, -n.y], [p[0], y + 0.01, p[1]], [q[0], y + 0.01, q[1]], plate, [0, 1, 0]); // (clockwise in x, -y: the hull's winding)
    }
    return;
  }
  for (let k = 1; k < hull.length - 1; k++) {
    m.tri([hull[0][0], y + 0.01, hull[0][1]], [hull[k + 1][0], y + 0.01, hull[k + 1][1]], [hull[k][0], y + 0.01, hull[k][1]], plate, [0, 1, 0]);
  }
}

type Seg = { s: NetSnapshot['segs'][number]; sh: ReturnType<typeof segShape>; ctx: ReturnType<typeof segContext>; ckey: string; hash: number };
/** Each road as roadParts last worked it out, for the network and revision it was. */
const partsMemo = { log: null as RoadNetwork | null, at: -1, rows: new Map<number, Seg>() };

/**
 * The roads cut into chunks (see chunks.ts): each chunk holds the segments whose
 * middle lies in it and the junctions at the nodes in it. A chunk's signature
 * changes only when one of those does, so an edit rebuilds a chunk or two.
 * Each chunk builds three geometries: the road surface, the lane markings and
 * the tunnel-cutting mask.
 *
 * Segments are only built when a chunk that needs them is (their own, or one
 * with a junction at their end): a phone builds the chunks round its view, not
 * every road on a 40 km map (see ChunkLayer.frame).
 */
export function roadParts(net: NetSnapshot, log?: RoadNetwork): Map<number, ChunkPart> {
  const idx = indexNet(net);
  // What was worked out for each road last time holds for those an edit from the server can't have reached (see changedSince).
  const reached = log && partsMemo.log === log ? log.changedSince(partsMemo.at) : null;
  if (!reached) partsMemo.rows.clear();
  else for (const id of reached) partsMemo.rows.delete(id);
  partsMemo.log = log ?? null;
  partsMemo.at = log?.version ?? -1;
  type Built = NonNullable<ReturnType<typeof segCache.get>>;
  const get = (r: Seg): Built => { let b = segCache.get(r.ckey); if (!b) { b = buildSegment(r.s, r.sh, r.ctx); segCache.set(r.ckey, b); } return b; };
  const per = new Map<number, { sig: number; segs: Seg[]; nodes: NetSnapshot['nodes'] }>();
  const slot = (k: number) => per.get(k) ?? per.set(k, { sig: 17, segs: [], nodes: [] }).get(k)!;
  // The segment ends at each node, in the order of the network's segments (the order the junction plates are built from).
  const atNode = new Map<number, { r: Seg; end: 'a' | 'b' }[]>(), nodeSig = new Map<number, number>();
  const used = new Set<string>();
  for (const s of net.segs) {
    let r = partsMemo.rows.get(s.id);
    if (!r) {
      const sh = segShape(idx, s);
      const key = segKey(s, sh);
      const ctx = segContext(net, idx, s);
      const ckey = ctx ? `${key}|${JSON.stringify(ctx)}` : key;
      r = { s, sh, ctx, ckey, hash: mix(17, ckey) };
      if (log) partsMemo.rows.set(s.id, r);
    }
    const { ckey, hash } = r;
    used.add(ckey);
    const a = idx.nodes.get(s.a)!, b = idx.nodes.get(s.b)!;
    const c = slot(chunkOf((a.x + s.c1.x + s.c2.x + b.x) / 4, (a.y + s.c1.y + s.c2.y + b.y) / 4));
    c.segs.push(r);
    c.sig = mix(c.sig, hash);
    for (const n of [s.a, s.b]) nodeSig.set(n, mix(nodeSig.get(n) ?? 17, hash));
    (atNode.get(s.a) ?? atNode.set(s.a, []).get(s.a)!).push({ r, end: 'a' });
    (atNode.get(s.b) ?? atNode.set(s.b, []).get(s.b)!).push({ r, end: 'b' });
  }
  for (const k of segCache.keys()) if (!used.has(k)) segCache.delete(k);
  for (const n of net.nodes) {
    const sig = nodeSig.get(n.id);
    if (sig === undefined) continue;
    const c = slot(chunkOf(n.x, n.y));
    c.nodes.push(n);
    c.sig = mix(mix(c.sig, n.id), sig);
  }
  const out = new Map<number, ChunkPart>();
  for (const [k, c] of per) {
    out.set(k, {
      sig: c.sig,
      build: () => {
        const segs = c.segs.map(get);
        // What each junction here is built from: the trimmed ends of the roads meeting at it (built first: building a
        // segment uses the markings builder that the plates below share).
        const plates = c.nodes.map((n) => {
          const ends: number[][] = [], joins: EndMeta[] = [], tapers: TaperEnd[] = [];
          for (const { r, end } of atNode.get(n.id) ?? []) {
            const b = get(r), s = r.s;
            // A ramp peeling off a highway that carries on doesn't make a junction plate (its start lies on the highway).
            // Where the highway ends and ramps take over, the plate is the taper between them.
            if (!(s.type === 'ramp' && throughHighway(idx, n.id))) ends.push(...b[end]);
            if (b.meta && r.ctx?.join?.[end === 'a' ? 0 : 1]) joins.push(b.meta[end]);
            if (b.meta && (s.type === 'highway' || s.type === 'ramp') && taperNode(idx, n.id)) tapers.push({ end: b.meta[end], lanes: s.lanes, arrives: s.b === n.id });
          }
          return { n, ends, joins, tapers };
        });
        const m = new MeshBuilder(), lines = (marks = new Marks());
        for (const { n, ends, joins, tapers } of plates) {
          // A roundabout: its ring, island, footway and the mouths of the roads coming in, round this node.
          const ring = ringNode(idx, n.id);
          if (ring) {
            const halves = ringHalves(idx, n.id);
            ringPiece(m, ring, halves);
            if (halves.every(Boolean)) continue;
          }
          // Bends where a road carries on into its next piece: fill the outside corner (asphalt and sidewalk), mitred.
          if (joins.length === 2) mitre(m, joins[0], joins[1]);
          if (tapers.length === 2) taper(m, tapers[0], tapers[1]); else junctionPlate(m, idx, n, ends);
        }
        marks = null;
        return [
          joinChunks([...segs.map((b) => b.chunk), m.take()]),
          joinChunks([...segs.flatMap((b) => (b.marks ? [b.marks] : [])), lines.take()]),
          joinChunks(segs.flatMap((b) => (b.mask ? [b.mask] : []))),
        ];
      },
      // Out of range (a phone's view moved on): let go of the segments' meshes too, not only the chunk's.
      forget: () => {
        for (const r of c.segs) segCache.delete(r.ckey);
        for (const n of c.nodes) for (const { r } of atNode.get(n.id) ?? []) segCache.delete(r.ckey);
      },
    });
  }
  return out;
}

interface TaperEnd { end: EndMeta; lanes: number; arrives: boolean }

/**
 * Where a highway narrows into a ramp (or widens out of one): the road surface
 * drawn straight from one to the other, its edge lines closing in, and each
 * lane line carrying on until the edge reaches it, so the lanes can be seen to
 * end and merge. On a viaduct it has the deck's sides and underside too.
 */
function taper(m: MeshBuilder, A: TaperEnd, B: TaperEnd): void {
  const [from, to] = A.arrives ? [A, B] : [B, A]; // in the direction of travel
  const p0 = from.end.p, p1 = to.end.p, len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  if (len < 1) return;
  const N = Math.max(4, Math.ceil(len / 4));
  // Square across to each road at its own end (the way it is heading there), turning from one to the other along
  // the way: square to the straight line between the ends instead, the taper met a road that leaves at an angle
  // in a thin wedge of a crack.
  const d0 = from.end.d, d1 = { x: -to.end.d.x, y: -to.end.d.y }; // (an end's d points out of its road)
  const mid = (f: number): Sample => {
    const dx = d0.x + (d1.x - d0.x) * f, dy = d0.y + (d1.y - d0.y) * f, l = Math.hypot(dx, dy) || 1;
    return { x: p0.x + (p1.x - p0.x) * f, y: p0.y + (p1.y - p0.y) * f, h: p0.h + (p1.h - p0.h) * f, tx: dx / l, ty: dy / l };
  };
  const pts = Array.from({ length: N + 1 }, (_, k) => mid(k / N));
  const ease = (f: number) => f * f * (3 - 2 * f);
  const half = (f: number) => from.end.hw + (to.end.hw - from.end.hw) * ease(f);
  const paint = (f: number) => ((from.lanes + (to.lanes - from.lanes) * ease(f)) * LANE_W) / 2; // half the width between the edge lines
  for (let k = 0; k < N; k++) {
    const a = pts[k], b = pts[k + 1], ha = half(k / N), hb = half((k + 1) / N);
    m.quad(at(a, -ha), at(a, ha), at(b, hb), at(b, -hb), HIGHWAY, [0, 1, 0]);
    if (a.h < 0.5 && b.h < 0.5) continue;
    m.quad(at(a, ha), at(a, ha, -1.4), at(b, hb, -1.4), at(b, hb), CONCRETE);
    m.quad(at(b, -hb), at(b, -hb, -1.4), at(a, -ha, -1.4), at(a, -ha), CONCRETE);
    m.quad(at(a, ha, -1.4), at(a, -ha, -1.4), at(b, -hb, -1.4), at(b, hb, -1.4), '#7d7a72', [0, -1, 0]);
  }
  // A line at a sideways offset that changes along the way.
  const line = (off: (f: number) => number, color: string, dashed: boolean, f0 = 0, f1 = 1) => {
    const q = pts.map((p, k) => ({ p, f: k / N })).filter((o) => o.f >= f0 - 1e-6 && o.f <= f1 + 1e-6).map(({ p, f }) => ({ ...p, x: p.x + p.ty * off(f), y: p.y - p.tx * off(f) }));
    if (q.length > 1) stripe(m, q, 0, dashed ? 0.12 : 0.15, color, dashed);
  };
  line((f) => -paint(f), YELLOW, false);
  line((f) => paint(f), WHITE, false);
  // Lane lines keep to their lanes at the wide end, and stop where the closing edge line gets within a car's width of them.
  const wide = from.lanes >= to.lanes ? from : to, w0 = (wide.lanes * LANE_W) / 2;
  for (let j = 1; j < wide.lanes; j++) {
    const o = -w0 + j * LANE_W;
    const open = (f: number) => paint(f) - Math.abs(o) > 2.4;
    const fs = pts.map((_, k) => k / N).filter(open);
    if (fs.length > 1) line(() => o, WHITE, true, fs[0], fs[fs.length - 1]);
  }
}

const APRON = '#a3968a', SPLITTER = '#d9d3c5', ISLAND = '#5f9f3f', SHRUB = '#4c8f35', TRUNK = '#6b4a2e';
const UP = [0, 1, 0];

/** A triangle facing `nrm` whichever way round its corners come (they are wound to suit). */
function face(m: MeshBuilder, a: number[], b: number[], c: number[], color: string, nrm: number[] = UP): void {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const k = (uy * vz - uz * vy) * nrm[0] + (uz * vx - ux * vz) * nrm[1] + (ux * vy - uy * vx) * nrm[2];
  if (k < 0) m.tri(a, c, b, color, nrm); else m.tri(a, b, c, color, nrm);
}

/**
 * One node's piece of a roundabout (see net/ringShape): the ring's asphalt from halfway back to the node before to
 * halfway on to the next (each half only where `halves` says the ring piece that way is drawn like this), the island
 * inside it (a cobbled apron trucks can ride over, a kerb, grass and planting), and, where the whole ring is, the
 * footway round the outside and the mouth of each road coming in: kerbs curving out from the ring into the road's
 * edges, a splitter island between the ways in and out, and a give-way line across the way in. The edge lines are
 * drawn round the ring here too, broken where roads come in.
 */
function ringPiece(m: MeshBuilder, r: RingNode, halves: [boolean, boolean]): void {
  const { O, R, hw, paint } = r, Ri = R - hw, Ro = R + hw, y = LIFT, full = halves[0] && halves[1];
  const ranges: [number, number][] = [];
  if (full) ranges.push([r.from, r.to]);
  else { if (halves[0]) ranges.push([r.from, r.ang]); if (halves[1]) ranges.push([r.ang, r.to]); }
  if (!ranges.length) return;
  const P = (q: V2, h: number) => [q.x, h, -q.y];
  const polar = (rad: number, a: number): V2 => ({ x: O.x + Math.cos(a) * rad, y: O.y + Math.sin(a) * rad });
  // (as few pieces round as keep the outer edge within 5 cm of a true circle: what a phone draws is counted in triangles)
  const step = Math.min(0.2, 2 * Math.acos(1 - 0.05 / (Ro + RING_WALK)));
  const steps = (a0: number, a1: number) => Math.max(1, Math.ceil(Math.abs(a1 - a0) / step));
  const band = (r0: number, r1: number, a0: number, a1: number, h: number, color: string) => {
    if (a1 <= a0 + 1e-4) return;
    const n = steps(a0, a1);
    for (let k = 0; k < n; k++) {
      const b0 = a0 + ((a1 - a0) * k) / n, b1 = a0 + ((a1 - a0) * (k + 1)) / n;
      const p = [P(polar(r0, b0), h), P(polar(r1, b0), h), P(polar(r1, b1), h), P(polar(r0, b1), h)];
      face(m, p[0], p[1], p[2], color); face(m, p[0], p[2], p[3], color);
    }
  };
  /** A kerb's face round radius rad, from h0 up to h1, facing out (or in). */
  const wall = (rad: number, a0: number, a1: number, h0: number, h1: number, color: string, out: 1 | -1) => {
    const n = steps(a0, a1);
    for (let k = 0; k < n; k++) {
      const b0 = a0 + ((a1 - a0) * k) / n, b1 = a0 + ((a1 - a0) * (k + 1)) / n, bm = (b0 + b1) / 2;
      const nrm = [Math.cos(bm) * out, 0, -Math.sin(bm) * out];
      const p = polar(rad, b0), q = polar(rad, b1);
      face(m, P(p, h0), P(q, h0), P(q, h1), color, nrm); face(m, P(p, h0), P(q, h1), P(p, h1), color, nrm);
    }
  };
  // The ring, and the island inside it.
  const apron = r.lanes === 2 ? 2.6 : 2.0, kerb = Ri - apron, grass = kerb - 0.3;
  for (const [a0, a1] of ranges) {
    band(Ri, Ro, a0, a1, y, ASPHALT);
    band(kerb, Ri, a0, a1, y + 0.05, APRON);
    band(grass, kerb, a0, a1, y + 0.2, CURB);
    wall(kerb, a0, a1, y + 0.05, y + 0.2, CURB, 1);
    const n = steps(a0, a1);
    for (let k = 0; k < n; k++) {
      const b0 = a0 + ((a1 - a0) * k) / n, b1 = a0 + ((a1 - a0) * (k + 1)) / n;
      face(m, P(O, y + 0.17), P(polar(grass, b0), y + 0.17), P(polar(grass, b1), y + 0.17), ISLAND);
    }
  }
  if (full) {
    // Planting: a tree in each node's part of the island, and low shrubs along its kerb.
    const mid = (r.from + r.to) / 2, span = r.to - r.from;
    if (grass > 7 && span > 0.35) {
      const t = polar(grass * 0.52, mid);
      const cr = Math.min(3.2, 1.6 + grass * 0.08);
      m.box(t.x, t.y, 0.4, 0.4, y + 0.17, 2.2, 1, 0, TRUNK);
      crown(m, t.x, t.y, y + 2.3 + cr * 0.85, cr, (Math.round(t.x * 7 + t.y * 3) & 1) ? '#3f8a2e' : '#4f9a36');
    }
    if (grass > 3.5) for (const f of [0.3, 0.7]) {
      const b = polar(grass - 1.1, r.from + span * f);
      crown(m, b.x, b.y, y + 0.55, 0.85, SHRUB, 0.7);
    }
  }
  // Markings round the ring: the inner edge line, the line between two lanes, the outer edge line (broken where roads come in).
  const arc = (rad: number, a0: number, a1: number): Sample[] => {
    const n = steps(a0, a1), out: Sample[] = [];
    for (let k = 0; k <= n; k++) { const a = a0 + ((a1 - a0) * k) / n, q = polar(rad, a); out.push({ x: q.x, y: q.y, h: 0, tx: -Math.sin(a), ty: Math.cos(a) }); }
    return out;
  };
  for (const [a0, a1] of ranges) {
    stripe(m, arc(R - paint, a0, a1), 0, 0.15, WHITE, false);
    if (r.lanes > 1) stripe(m, arc(R - paint + LANE_W, a0, a1), 0, 0.12, WHITE, true);
  }
  if (!full) { for (const [a0, a1] of ranges) stripe(m, arc(R + paint, a0, a1), 0, 0.15, WHITE, false); return; }
  const gaps = r.mouths.map((q) => { const [a, b] = q.sides.map((k) => k.angTr); return [Math.min(a, b), Math.max(a, b)] as [number, number]; }).sort((p, q) => p[0] - q[0]);
  let start = r.from;
  for (const [g0, g1] of gaps) {
    if (g0 > start) { stripe(m, arc(R + paint, start, g0), 0, 0.15, WHITE, false); band(Ro, Ro + RING_WALK, start, g0, y + 0.12, SIDEWALK); }
    start = Math.max(start, g1);
  }
  if (r.to > start) { stripe(m, arc(R + paint, start, r.to), 0, 0.15, WHITE, false); band(Ro, Ro + RING_WALK, start, r.to, y + 0.12, SIDEWALK); }

  for (const q of r.mouths) {
    const edge = (side: number, u: number, o = 0) => ({ x: q.E.x + q.d.x * u + q.d.y * side * (q.hw + o), y: q.E.y + q.d.y * u - q.d.x * side * (q.hw + o) });
    // The road carried on in to the ring's centreline, and each side's curve out from the ring into its edge.
    const [kr, kl] = q.sides;
    const strip = [P(edge(1, 0), y + 0.004), P(kr.Y, y + 0.004), P(kl.Y, y + 0.004), P(edge(-1, 0), y + 0.004)];
    face(m, strip[0], strip[1], strip[2], ASPHALT); face(m, strip[0], strip[2], strip[3], ASPHALT);
    for (const k of q.sides) {
      if (k.u < 0) {
        // (the kerb leaves the road's edge nearer the ring than the road's own sidewalk ends, or there is no room for a
        // curve and the edge simply meets the ring's: the sidewalk carries on along the edge to there)
        const s = [P(edge(k.side, k.u), y + 0.12), P(edge(k.side, k.u, RING_WALK), y + 0.12), P(edge(k.side, 0, RING_WALK), y + 0.12), P(edge(k.side, 0), y + 0.12)];
        face(m, s[0], s[1], s[2], SIDEWALK); face(m, s[0], s[2], s[3], SIDEWALK);
      }
      if (k.rf <= 0) continue;
      const aa = Math.atan2(k.Ta.y - k.C.y, k.Ta.x - k.C.x);
      let ab = Math.atan2(k.Tr.y - k.C.y, k.Tr.x - k.C.x);
      while (ab - aa > Math.PI) ab -= Math.PI * 2;
      while (ab - aa < -Math.PI) ab += Math.PI * 2;
      const n = Math.max(2, Math.ceil(Math.abs(ab - aa) / 0.17));
      const on = (rad: number, f: number) => ({ x: k.C.x + Math.cos(aa + (ab - aa) * f) * rad, y: k.C.y + Math.sin(aa + (ab - aa) * f) * rad });
      const w = Math.min(RING_WALK, k.rf - 0.3);
      for (let i = 0; i < n; i++) {
        const f0 = i / n, f1 = (i + 1) / n;
        face(m, P(k.X, y + 0.004), P(on(k.rf, f0), y + 0.004), P(on(k.rf, f1), y + 0.004), ASPHALT);
        if (w > 0.3) {
          const s = [P(on(k.rf, f0), y + 0.12), P(on(k.rf - w, f0), y + 0.12), P(on(k.rf - w, f1), y + 0.12), P(on(k.rf, f1), y + 0.12)];
          face(m, s[0], s[1], s[2], SIDEWALK); face(m, s[0], s[2], s[3], SIDEWALK);
        }
      }
    }
    // The splitter island: kerbed, a little raised.
    if (q.splitter) {
      const pts = q.splitter, c = pts.reduce((o, p) => ({ x: o.x + p.x / pts.length, y: o.y + p.y / pts.length }), { x: 0, y: 0 }), top = y + 0.15;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        face(m, P(c, top), P(a, top), P(b, top), SPLITTER);
        const ex = b.x - a.x, ey = b.y - a.y, l = Math.hypot(ex, ey) || 1, ox = ey / l, oy = -ex / l, sgn = (a.x - c.x) * ox + (a.y - c.y) * oy > 0 ? 1 : -1;
        const nrm = [ox * sgn, 0, -oy * sgn];
        face(m, P(a, y), P(b, y), P(b, top), CURB, nrm); face(m, P(a, y), P(b, top), P(a, top), CURB, nrm);
      }
    }
    // Give way: a broken line along the ring's edge across the way in (from the kerb on that side to the splitter, or
    // all the way across a one-way road in).
    if (q.enters) {
      const k = kl, a1 = k.angTr, axis = (() => {
        if (!q.leaves) return kr.angTr;
        const u = (() => { const qx = q.E.x - O.x, qy = q.E.y - O.y, b = qx * q.d.x + qy * q.d.y, c2 = qx * qx + qy * qy - (R + paint) ** 2, disc = b * b - c2; return disc < 0 ? 0 : -b + Math.sqrt(disc); })();
        const p = { x: q.E.x + q.d.x * u, y: q.E.y + q.d.y * u };
        const w = q.splitter ? 0.9 : 0;
        let a = Math.atan2(p.y - O.y, p.x - O.x) - r.ang;
        a -= Math.round(a / (Math.PI * 2)) * Math.PI * 2;
        return r.ang + a + (a1 > r.ang ? 1 : -1) * (w / (R + paint));
      })();
      const lo = Math.min(a1, axis), hi = Math.max(a1, axis);
      const len = (hi - lo) * (R + paint), n = Math.max(1, Math.round(len / 1.1));
      for (let i = 0; i < n; i++) {
        const b0 = lo + ((hi - lo) * (i + 0.2)) / n, b1 = lo + ((hi - lo) * (i + 0.75)) / n;
        stripe(m, arc(R + paint + 0.2, b0, b1), 0, 0.3, WHITE, false);
      }
    }
  }
}

function disk(m: MeshBuilder, x: number, y2d: number, h: number, r: number, color: string, n: number): void {
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * Math.PI * 2, a1 = ((k + 1) / n) * Math.PI * 2;
    m.tri([x, h, -y2d], [x + Math.cos(a0) * r, h, -y2d - Math.sin(a0) * r], [x + Math.cos(a1) * r, h, -y2d - Math.sin(a1) * r], color, [0, 1, 0]);
  }
}

/**
 * The plate where ordinary roads meet, as the road ends' corners in order round the node, with the true corner
 * (where two neighbouring roads' edges cross) put in across a wide gap between them. A convex hull spans that gap
 * with a straight edge, which paves a wedge of the verge once a road is cut back a long way (as it is where it
 * leaves another at a narrow angle). Null where the hull will do: other kinds of road, or a gap of half a turn or
 * more between two roads' corners (the node has to be inside the plate). Points are (x, -y), in order round the node.
 */
function cornerPlate(idx: ReturnType<typeof indexNet>, n: NetSnapshot['nodes'][number], segs: NetSnapshot['segs']): number[][] | null {
  if (segs.length < 3 || !segs.every((s) => s.type === 'street' || s.type === 'avenue' || s.type === 'stroad')) return null;
  const arms = segs.map((s) => {
    const sh = segShape(idx, s), atA = s.a === n.id, t = atA ? sh.t0 : sh.t1;
    const e = bez(sh.full, t), tg = tangent(sh.full, t), d = atA ? tg : { x: -tg.x, y: -tg.y }; // (away from the node)
    const hw = sh.width / 2, len = Math.hypot(e.x - n.x, e.y - n.y);
    // left and right of d (anticlockwise, then clockwise)
    return { e, d, hw, len, ang: Math.atan2(d.y, d.x), l: { x: e.x - d.y * hw, y: e.y + d.x * hw }, r: { x: e.x + d.y * hw, y: e.y - d.x * hw } };
  }).sort((a, b) => a.ang - b.ang);
  const out: number[][] = [];
  for (let k = 0; k < arms.length; k++) {
    const a = arms[k], b = arms[(k + 1) % arms.length];
    let gap = b.ang - a.ang;
    if (gap <= 0) gap += Math.PI * 2;
    if (gap - Math.atan2(a.hw, a.len) - Math.atan2(b.hw, b.len) >= Math.PI - 0.01) return null; // (between their corners)
    out.push([a.r.x, -a.r.y], [a.l.x, -a.l.y]);
    if (gap < (100 * Math.PI) / 180) continue;
    // a's left edge, b's right edge: n + d·u ± normal·hw; where they cross
    const pa = { x: n.x - a.d.y * a.hw, y: n.y + a.d.x * a.hw }, pb = { x: n.x + b.d.y * b.hw, y: n.y - b.d.x * b.hw };
    const den = a.d.x * b.d.y - a.d.y * b.d.x;
    if (Math.abs(den) < 1e-6) continue;
    const u = ((pb.x - pa.x) * b.d.y - (pb.y - pa.y) * b.d.x) / den, v = ((pb.x - pa.x) * a.d.y - (pb.y - pa.y) * a.d.x) / den;
    if (u < 0 || v < 0 || u > a.len || v > b.len) continue;
    out.push([pa.x + a.d.x * u, -(pa.y + a.d.y * u)]);
  }
  return out;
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
          if (t.oneWay || s.oneWay) ribbon(m, pts, -half + 0.5, half - 0.5, '#ffffff', 0.25);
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

  /**
   * Colour each direction by whose cars are on it: `who` is a group per
   * direction (255 = no cars), `palette` a colour per group. Roads with little
   * on them are drawn pale, so the busy ones stand out.
   */
  updateWho(who: Uint8Array, palette: string[], vol?: Float32Array): void {
    const c = new THREE.Color(), pale = new THREE.Color('#ffffff'), arr = this.colors.array as Float32Array;
    this.ranges.forEach(([a, b], e) => {
      const g = who[e] ?? 255;
      if (g === 255) c.set('#ffffff');
      else c.set(palette[g] ?? palette[0]).lerp(pale, 0.55 * (1 - Math.min(1, (vol?.[e] ?? 0) / Math.max(1, this.jam[e] * 0.12))));
      for (let v = a; v < b; v++) { arr[v * 3] = c.r; arr[v * 3 + 1] = c.g; arr[v * 3 + 2] = c.b; }
    });
    this.colors.needsUpdate = true;
  }
}

/**
 * Zoning overlay: a coloured band along each zoned side of a road, from just
 * past the sidewalk back about a lot's depth, drawn translucent over everything.
 */
export function buildZoneGeometry(net: NetSnapshot, colors: Record<string, string>): THREE.BufferGeometry {
  const idx = indexNet(net);
  const m = new MeshBuilder();
  for (const s of net.segs) {
    if (!s.zones) continue;
    const sh = segShape(idx, s);
    zoneBands(m, sampleShape(sh, 4), sh.width / 2, s.zones, colors);
  }
  return m.build();
}

/** The band (and its dark edge) along each zoned side of one road. */
function zoneBands(m: MeshBuilder, pts: Sample[], hw: number, zones: { l?: string; r?: string }, colors: Record<string, string>): void {
  for (const [side, z] of [[1, zones.r], [-1, zones.l]] as const) {
    if (!z || !colors[z]) continue;
    const o0 = side * (hw + 2.2), o1 = side * (hw + 2.2 + ZONE_DEPTH), o2 = side * (hw + 3 + ZONE_DEPTH);
    ribbon(m, pts, Math.min(o0, o1), Math.max(o0, o1), colors[z], 0.3);
    // A dark edge so the strip reads even on grass of a similar colour.
    const dark = '#' + new THREE.Color(colors[z]).multiplyScalar(0.35).getHexString();
    ribbon(m, pts, Math.min(o1, o2), Math.max(o1, o2), dark, 0.3);
  }
}

/** Each zoned road's band, worked out once: kept while an edit from the server can't have reached it (see changedSince) and its zoning is the same. */
const zoneMemo = { log: null as RoadNetwork | null, at: -1, rows: new Map<number, { zones: RSeg['zones']; pts: Sample[]; hw: number; chunk: number; hash: number }>() };

/**
 * The zoning overlay by chunk (render/chunks.ts): a zone painted, or a road changed, rebuilds only the chunks it is in.
 * One merged mesh of every zoned street took over a hundred milliseconds to make again on New York, at every edit.
 */
export function zoneParts(net: RoadNetwork, colors: Record<string, string>): Map<number, ChunkPart> {
  const reached = zoneMemo.log === net ? net.changedSince(zoneMemo.at) : null, rows = zoneMemo.rows;
  if (!reached) rows.clear();
  else for (const id of reached) rows.delete(id);
  zoneMemo.log = net;
  zoneMemo.at = net.version;
  let idx: ReturnType<typeof indexNet> | null = null;
  const per = new Map<number, { sig: number; ids: number[] }>(), seen = new Set<number>();
  for (const s of net.segs.values()) {
    if (!s.zones) continue;
    let r = rows.get(s.id);
    // (zoning alone, painted here, changes no version: it shows as a new zones object, see setZone)
    if (!r || r.zones !== s.zones) {
      idx ??= indexNet(net.snapshot());
      const sh = segShape(idx, s), pts = sampleShape(sh, 4), mid = pts[pts.length >> 1];
      r = { zones: s.zones, pts, hw: sh.width / 2, chunk: chunkOf(mid.x, mid.y), hash: mix(mix(17, segKey(s, sh)), JSON.stringify(s.zones)) };
      rows.set(s.id, r);
    }
    seen.add(s.id);
    const c = per.get(r.chunk) ?? per.set(r.chunk, { sig: 17, ids: [] }).get(r.chunk)!;
    c.sig = mix(c.sig, r.hash);
    c.ids.push(s.id);
  }
  for (const id of rows.keys()) if (!seen.has(id)) rows.delete(id);
  const out = new Map<number, ChunkPart>();
  for (const [k, c] of per) {
    const list = c.ids.map((id) => rows.get(id)!);
    out.set(k, { sig: c.sig, build: () => { const m = new MeshBuilder(); for (const r of list) zoneBands(m, r.pts, r.hw, r.zones!, colors); return [m.build()]; } });
  }
  return out;
}

/** A stretch of road zoned (or cleared) online and not yet back from the server: drawn at once, so the stroke shows as it is painted. */
export interface ZonePreview { seg: number; span: [number, number]; side: 1 | -1 | 0; zone: string | null }

/** Bands for the stretches in `list`, along each road's centreline (no junction trimming: they stand in for a second or so). */
export function buildZonePreview(net: RoadNetwork, list: readonly ZonePreview[], colors: Record<string, string>, clear: string): THREE.BufferGeometry {
  const m = new MeshBuilder();
  for (const p of list) {
    const s = net.segs.get(p.seg);
    if (!s) continue;
    const c = net.cubic(s), [t0, t1] = p.span, n = Math.max(2, Math.ceil((cubicLength(c) * (t1 - t0)) / 4)), pts: Sample[] = [];
    for (let i = 0; i <= n; i++) {
      const t = t0 + ((t1 - t0) * i) / n, q = bez(c, t), tg = tangent(c, t);
      pts.push({ x: q.x, y: q.y, h: net.levelAt(s, t) * LEVEL_H, tx: tg.x, ty: tg.y });
    }
    const z = p.zone ?? 'clear', both = { l: z, r: z };
    zoneBands(m, pts, net.halfWidth(s), p.side === 0 ? both : p.side === 1 ? { r: z } : { l: z }, { ...colors, clear });
  }
  return m.build();
}

/**
 * The "Player builds" view (online/builders.ts): each road painted over in its builder's colour, and each zoned
 * side of a street, a lot's depth back, in the colour of whoever zoned it. A colour of null leaves it out.
 */
export function buildOwnerGeometry(net: NetSnapshot, road: (s: RSeg) => string | null, zone: (s: RSeg, side: 'l' | 'r') => string | null): THREE.BufferGeometry {
  const idx = indexNet(net);
  const m = new MeshBuilder();
  for (const s of net.segs) {
    const c = road(s), l = s.zones?.l ? zone(s, 'l') : null, r = s.zones?.r ? zone(s, 'r') : null;
    if (!c && !l && !r) continue;
    const sh = segShape(idx, s);
    const pts = sampleShape(sh, 4), hw = sh.width / 2;
    if (c) ribbon(m, pts, -hw, hw, c, 0.12);
    for (const [side, z] of [[1, r], [-1, l]] as const) {
      if (!z) continue;
      const o0 = side * (hw + 2.2), o1 = side * (hw + 2.2 + ZONE_DEPTH);
      ribbon(m, pts, Math.min(o0, o1), Math.max(o0, o1), z, 0.3);
    }
  }
  return m.build();
}

/**
 * Outside corner of a bend between two pieces of the same road: the gap
 * between their outer edges (and sidewalks), filled up to where the edges meet.
 */
function mitre(m: MeshBuilder, A: EndMeta, B: EndMeta): void {
  const cross = A.d.x * B.d.y - A.d.y * B.d.x;
  if (Math.abs(cross) < 0.05) return; // straight on: nothing to fill
  const y = (A.p.h + B.p.h) / 2 + LIFT;
  // Edge point of each end at offset o (positive = right of its direction of travel along the piece).
  const edge = (E: EndMeta, o: number) => {
    const nx = E.d.y, ny = -E.d.x; // right of the direction into the node
    return { x: E.p.x + nx * o, y: E.p.y + ny * o };
  };
  // Lines along each end's direction; the outer corner is where they meet beyond the node.
  const meet = (p: { x: number; y: number }, d: { x: number; y: number }, q: { x: number; y: number }, e: { x: number; y: number }) => {
    const den = d.x * e.y - d.y * e.x;
    if (Math.abs(den) < 1e-6) return null;
    const t = ((q.x - p.x) * e.y - (q.y - p.y) * e.x) / den, u = ((q.x - p.x) * d.y - (q.y - p.y) * d.x) / den;
    return { x: p.x + d.x * t, y: p.y + d.y * t, t, u };
  };
  for (const side of [1, -1]) {
    // A's right side meets B's left side (B runs the other way into the node).
    const a0 = edge(A, side * A.hw), b0 = edge(B, -side * B.hw);
    const c = meet(a0, A.d, b0, B.d);
    if (!c || c.t <= 0 || c.u <= 0 || c.t > A.hw * 4) continue; // inner side (or a hairpin): no corner to fill
    const P = (q: { x: number; y: number }, h = y) => [q.x, h, -q.y];
    const node = { x: (A.p.x + B.p.x) / 2, y: (A.p.y + B.p.y) / 2 };
    m.tri(P(node), P(a0), P(c), ASPHALT, [0, 1, 0]);
    m.tri(P(node), P(c), P(b0), ASPHALT, [0, 1, 0]);
    m.tri(P(node), P(c), P(a0), ASPHALT, [0, 1, 0]);
    m.tri(P(node), P(b0), P(c), ASPHALT, [0, 1, 0]);
    if (A.walk && B.walk) {
      const a1 = edge(A, side * (A.hw + 1.8)), b1 = edge(B, -side * (B.hw + 1.8));
      const c1 = meet(a1, A.d, b1, B.d);
      if (c1) {
        const h = y + 0.12;
        for (const [p, q, r, s2] of [[a0, a1, c1, c], [b0, b1, c1, c]]) {
          m.quad(P(p, h), P(q, h), P(r, h), P(s2, h), SIDEWALK, [0, 1, 0]);
          m.quad(P(s2, h), P(r, h), P(q, h), P(p, h), SIDEWALK, [0, 1, 0]);
        }
      }
    }
  }
}
