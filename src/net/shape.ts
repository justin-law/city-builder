import { LANE_W, LEVEL_H } from '../config';
import { arcTable, bez, dot, smoothstep, subCurve, tAtLength, tangent, type Cubic } from './geometry';
import type { NetSnapshot, RNode, RSeg } from './network';
import { ROAD_TYPES, roadWidth } from './roadTypes';
import { bridgeLift, tunnelDip } from './bridges';

/**
 * Shared road geometry, used by both the renderer and the simulation so cars
 * drive exactly on the drawn asphalt. Segments are trimmed back at junctions
 * to leave room for the junction area that lane connections cross.
 */
export interface SegShape {
  seg: RSeg;
  /** The full centreline. */
  full: Cubic;
  /** Trimmed parameter range [t0, t1] on the full curve. */
  t0: number;
  t1: number;
  /** The trimmed centreline. */
  curve: Cubic;
  width: number;
  /** Sideways shift of the road surface (metres, to the right of travel): widened highway carriageways grow outward, away from the median. */
  shift: number;
  /** Height in metres at full-curve parameter t. */
  heightAt(t: number): number;
}

export interface NetIndex {
  nodes: Map<number, RNode>;
  segsAt: Map<number, RSeg[]>;
}

export function indexNet(net: NetSnapshot): NetIndex {
  const nodes = new Map(net.nodes.map((n) => [n.id, n]));
  const segsAt = new Map<number, RSeg[]>();
  for (const n of net.nodes) segsAt.set(n.id, []);
  for (const s of net.segs) {
    segsAt.get(s.a)?.push(s);
    segsAt.get(s.b)?.push(s);
  }
  return { nodes, segsAt };
}

export function fullCubic(idx: NetIndex, s: RSeg): Cubic {
  const a = idx.nodes.get(s.a)!, b = idx.nodes.get(s.b)!;
  return { p0: { x: a.x, y: a.y }, p1: s.c1, p2: s.c2, p3: { x: b.x, y: b.y } };
}

export const widthOf = (s: RSeg) => roadWidth(ROAD_TYPES[s.type], s.lanes);

/** Direction leaving node `n` along segment s. */
function outDir(idx: NetIndex, s: RSeg, n: number) {
  const c = fullCubic(idx, s);
  const t = tangent(c, s.a === n ? 0 : 1);
  return s.a === n ? t : { x: -t.x, y: -t.y };
}

/** How far segments are cut back from node n. */
export function junctionRadius(idx: NetIndex, n: number): number {
  const segs = idx.segsAt.get(n) ?? [];
  if (segs.length <= 1) return 2;
  if (segs.length === 2) {
    const d0 = outDir(idx, segs[0], n), d1 = outDir(idx, segs[1], n);
    // The same road carrying on (even round a bend): barely trimmed, so the pieces join seamlessly.
    if (segs[0].type === segs[1].type && segs[0].lanes === segs[1].lanes && dot(d0, d1) < 0.3) return 0.5;
  }
  // A ramp joining or leaving a through highway: the highway carries on almost untrimmed.
  const hw = segs.filter((s) => s.type === 'highway');
  if (hw.length === 2 && segs.length === hw.length + segs.filter((s) => s.type === 'ramp').length && segs.length > 2) {
    if (dot(outDir(idx, hw[0], n), outDir(idx, hw[1], n)) < -0.9) return 3;
  }
  let w = 0;
  for (const s of segs) w = Math.max(w, widthOf(s));
  // Roundabout entries: keep the ring mostly lanes, so its capacity is visible to the sim.
  if (segs.some((s) => s.type === 'ring')) return w / 4 + 4;
  return w / 2 + 3;
}

export function segShape(idx: NetIndex, s: RSeg): SegShape {
  const full = fullCubic(idx, s);
  const table = arcTable(full);
  const total = table[table.length - 1];
  const ra = Math.min(junctionRadius(idx, s.a), total * 0.4);
  const rb = Math.min(junctionRadius(idx, s.b), total * 0.4);
  const t0 = tAtLength(table, ra), t1 = tAtLength(table, total - rb);
  const la = idx.nodes.get(s.a)!.level, lb = idx.nodes.get(s.b)!.level;
  const style = s.bridge;
  return {
    seg: s,
    full,
    t0,
    t1,
    curve: subCurve(full, t0, t1),
    width: widthOf(s),
    shift: s.type === 'highway' ? ((s.lanes - ROAD_TYPES.highway.lanes) * LANE_W) / 2 : 0,
    heightAt: s.tunnel
      ? (t) => (la + (lb - la) * smoothstep(t)) * LEVEL_H + tunnelDip(t, total)
      : style
      ? (t) => { const base = (la + (lb - la) * smoothstep(t)) * LEVEL_H; return base + bridgeLift(style, base, t, total); }
      : (t) => (la + (lb - la) * smoothstep(t)) * LEVEL_H,
  };
}

/** Sample a shape's trimmed centreline roughly every `step` metres. */
export function sampleShape(sh: SegShape, step: number): { x: number; y: number; h: number; tx: number; ty: number }[] {
  const table = arcTable(sh.curve, 64);
  const total = table[table.length - 1];
  const n = Math.max(2, Math.ceil(total / step));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const tl = tAtLength(table, (total * i) / n);
    const p = bez(sh.curve, tl);
    const tg = tangent(sh.curve, tl);
    const tf = sh.t0 + (sh.t1 - sh.t0) * tl;
    out.push({ x: p.x + tg.y * sh.shift, y: p.y - tg.x * sh.shift, h: sh.heightAt(tf), tx: tg.x, ty: tg.y });
  }
  return out;
}
