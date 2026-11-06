import { RAMP_RULES } from './rampRules';
import { LANE_W, LEVEL_H } from '../config';
import { arcTable, bez, cross, dot, smoothstep, subCurve, tAtLength, tangent, type Cubic } from './geometry';
import type { NetSnapshot, RNode, RSeg } from './network';
import { ROAD_TYPES, roadWidth } from './roadTypes';
import { deckEnd, deckRun, runLift, tunnelDip, tunnelPortal, type DeckRun, type DeckWays } from './bridges';
import { endSlopes, hermite } from './grade';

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
  /**
   * Ramps: sideways shift (metres, right of travel) at the start and at the end, fading out over TAPER metres.
   * A ramp's curve begins on the highway's centreline (that is where the node is); it is drawn and driven from
   * the lane it actually leaves or joins.
   */
  taper: [number, number];
  /**
   * Highways: lanes this piece has more of than the highway carrying on from each end (beyond any that ramps
   * take off or bring in there). Those lanes taper away to nothing over LANE_TAPER metres towards that end:
   * the deck narrows and the lanes merge, where the lane count steps down (or up, the other way round).
   */
  grow: [number, number];
  /** Everything about the shape that depends on the roads around it (for caches keyed on a segment's own numbers). */
  sig: string;
}

/** A ramp is back on its own centreline this far from the highway (or by 45% of its length, if shorter). */
const TAPER = 80;
/** Lanes added or dropped on a highway open out or close up over this many metres (or 45% of the piece). */
export const LANE_TAPER = RAMP_RULES.laneTaper;
/** How much of a dropped lane is left d metres from where it ends (1 there, 0 from LANE_TAPER on), on a piece `total` long. */
export const laneFade = (d: number, total: number) => { const T = Math.min(LANE_TAPER, total * 0.45); return d >= T ? 0 : 1 - smoothstep(d / T); };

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
  const a = idx.nodes.get(s.a)!, b = idx.nodes.get(s.b)!, pa = s.port?.a, pb = s.port?.b;
  return { p0: { x: a.x + (pa?.x ?? 0), y: a.y + (pa?.y ?? 0) }, p1: s.c1, p2: s.c2, p3: { x: b.x + (pb?.x ?? 0), y: b.y + (pb?.y ?? 0) } };
}

export const widthOf = (s: RSeg) => roadWidth(ROAD_TYPES[s.type], s.lanes);

/** Direction leaving node `n` along segment s. */
function outDir(idx: NetIndex, s: RSeg, n: number) {
  const c = fullCubic(idx, s);
  const t = tangent(c, s.a === n ? 0 : 1);
  return s.a === n ? t : { x: -t.x, y: -t.y };
}

/**
 * An ordinary road (street, avenue, stroad) carrying straight on through node n, where only ramps join it (an
 * interchange's ramp terminal): its two pieces. It is drawn through without a break, lanes and all, like a real
 * road the ramps meet, and the ramps stop at its edge.
 */
export function throughRoad(idx: NetIndex, n: number): [RSeg, RSeg] | null {
  // (links between a stacked road's decks join it along the way: the road carries straight on through them)
  const all = idx.segsAt.get(n) ?? [], segs = all.filter((s) => !s.link);
  if (segs.length < (segs.length < all.length ? 2 : 3)) return null;
  const road = segs.filter((s) => s.type === 'street' || s.type === 'avenue' || s.type === 'stroad');
  if (road.length !== 2 || segs.some((s) => !road.includes(s) && s.type !== 'ramp')) return null;
  const [p, q] = road;
  if (p.type !== q.type || p.lanes !== q.lanes || !!p.oneWay !== !!q.oneWay) return null;
  return dot(outDir(idx, p, n), outDir(idx, q, n)) < -0.9 ? [p, q] : null;
}

/** How far segments are cut back from node n (`s`: the segment asking, where that makes a difference). */
export function junctionRadius(idx: NetIndex, n: number, s?: RSeg): number {
  const segs = idx.segsAt.get(n) ?? [];
  if (segs.length <= 1) return 2;
  const through = throughRoad(idx, n);
  if (through) {
    if (!s || through.includes(s)) return 0; // (its two pieces meet at the node: nothing is drawn between them)
    // A ramp stops just past the road's edge: further back the shallower the angle it meets it at.
    const sin = Math.abs(cross(outDir(idx, s, n), outDir(idx, through[0], n)));
    return widthOf(through[0]) / 2 / Math.max(0.35, sin) + 1.5;
  }
  if (segs.length === 2) {
    const d0 = outDir(idx, segs[0], n), d1 = outDir(idx, segs[1], n);
    // A highway that ends by narrowing into a ramp (or begins from one): a long taper, not a step.
    if (taperNode(idx, n)) return TAPER_TRIM;
    // The same road carrying on (even round a bend): barely trimmed, so the pieces join seamlessly. (A highway
    // that gains or loses lanes there carries on too: the extra lanes taper, see grow.)
    if (segs[0].type === segs[1].type && (segs[0].lanes === segs[1].lanes || segs[0].type === 'highway') && dot(d0, d1) < 0.3) return 0.5;
  }
  // A ramp joining or leaving a through highway: the highway carries on untrimmed (it is one road, drawn and driven
  // without a break), or almost so where its lane count changes there.
  if (throughHighway(idx, n)) return 0.5;
  const hw = segs.filter((s) => s.type === 'highway');
  if (hw.length === 2 && segs.length === hw.length + segs.filter((s) => s.type === 'ramp').length && segs.length > 2) {
    if (dot(outDir(idx, hw[0], n), outDir(idx, hw[1], n)) < -0.9) return 3;
  }
  let w = 0;
  for (const s of segs) w = Math.max(w, widthOf(s));
  // Roundabout entries: keep the ring mostly lanes, so its capacity is visible to the sim.
  if (segs.some((s) => s.type === 'ring')) return w / 4 + 4;
  return Math.max(w / 2 + 3, s ? narrowTrim(idx, n, s) : 0);
}

const surface = (s: RSeg) => s.type === 'street' || s.type === 'avenue' || s.type === 'stroad';

/**
 * Two ordinary roads leaving a node at a narrow angle overlap well past the usual cut-back: s is cut back to where
 * its edge meets the edge of the nearest such road beside it (plus a little), so its lines don't run across the
 * other's asphalt.
 */
function narrowTrim(idx: NetIndex, n: number, s: RSeg): number {
  if (!surface(s)) return 0;
  const d = outDir(idx, s, n), a = widthOf(s) / 2;
  let r = 0;
  for (const o of idx.segsAt.get(n) ?? []) {
    if (o.id === s.id || !surface(o)) continue;
    const cos = dot(d, outDir(idx, o, n));
    if (cos <= 0) continue;
    const sin = Math.max(0.2, Math.sqrt(Math.max(0, 1 - cos * cos)));
    r = Math.max(r, (widthOf(o) / 2 + a * cos) / sin + 1.5);
  }
  return r;
}

/** Each road is cut back this far from a node where a highway narrows into a ramp (the taper is drawn between). */
const TAPER_TRIM = 30;

/** A highway that ends at node n by narrowing into one ramp, or begins there from one: the two of them. */
export function taperNode(idx: NetIndex, n: number): { highway: RSeg; ramp: RSeg } | null {
  const segs = idx.segsAt.get(n) ?? [];
  if (segs.length !== 2) return null;
  const highway = segs.find((s) => s.type === 'highway'), ramp = segs.find((s) => s.type === 'ramp');
  if (!highway || !ramp || (highway.b === n) !== (ramp.a === n)) return null; // (one has to arrive and the other leave)
  return dot(outDir(idx, highway, n), outDir(idx, ramp, n)) < -0.9 ? { highway, ramp } : null;
}

/** A highway carrying straight on through node n, past the ramps that leave and join it there: its two pieces. */
export function throughHighway(idx: NetIndex, n: number): [RSeg, RSeg] | null {
  const segs = idx.segsAt.get(n) ?? [];
  if (segs.length < 3) return null;
  const hw = segs.filter((s) => s.type === 'highway');
  if (hw.length !== 2 || segs.some((s) => s.type !== 'highway' && s.type !== 'ramp')) return null;
  return dot(outDir(idx, hw[0], n), outDir(idx, hw[1], n)) < -0.9 ? [hw[0], hw[1]] : null;
}

/**
 * The carriageway a ramp runs beside at node n (the piece going the ramp's way
 * from there, or the one that ends there), and which side of it the ramp is on
 * (+1 right, -1 left, 0 straight on from its end).
 */
export function rampSide(idx: NetIndex, s: RSeg, n: number): { h: RSeg; side: number } | null {
  if (s.type !== 'ramp' || taperNode(idx, n)) return null; // (where the highway narrows into the ramp, the ramp is simply what is left of it)
  const hws = (idx.segsAt.get(n) ?? []).filter((o) => o.type === 'highway');
  if (!hws.length) return null;
  const leaving = s.a === n, h = hws.find((o) => (leaving ? o.a === n : o.b === n)) ?? hws[0];
  const hd = tangent(fullCubic(idx, h), h.a === n ? 0 : 1), rd = tangent(fullCubic(idx, s), leaving ? 0 : 1);
  const turn = cross(hd, rd); // > 0: the ramp heads left of the highway's direction
  return { h, side: Math.abs(turn) < 0.03 ? 0 : (turn > 0) === leaving ? -1 : 1 };
}

/** The highway carrying straight on from highway piece s at node n, if there is one. */
export function nextHighway(idx: NetIndex, s: RSeg, n: number): RSeg | null {
  if (s.type !== 'highway') return null;
  const d = outDir(idx, s, n);
  return (idx.segsAt.get(n) ?? []).find((o) => o.id !== s.id && o.type === 'highway' && (s.b === n) === (o.a === n) && dot(d, outDir(idx, o, n)) < -0.9) ?? null;
}

/** Lanes of highway piece s that end (or begin) at node n without a ramp to go to (or come from): see SegShape.grow. */
function lanesEnding(idx: NetIndex, s: RSeg, n: number): number {
  const o = nextHighway(idx, s, n);
  if (!o) return 0;
  const arriving = s.b === n;
  const ramps = (idx.segsAt.get(n) ?? []).filter((r) => r.type === 'ramp' && (arriving ? r.a === n : r.b === n)).reduce((m, r) => m + r.lanes, 0);
  return Math.max(0, s.lanes - o.lanes - ramps);
}

/** Where a ramp's lane really is at node n: on the outermost lane(s) of the carriageway, on its side. */
function rampTaper(idx: NetIndex, s: RSeg, n: number): number {
  if (s.port?.[s.a === n ? 'a' : 'b']) return 0; // (it already starts where its lane is)
  const r = rampSide(idx, s, n);
  if (!r) return 0;
  // At a gore (see net/auxLanes) the ramp's lanes are the outer lanes of the wider piece, the one with the
  // speed-change lane: beside the narrower one, not on it. Elsewhere, an old-style ramp end lies on the highway.
  const o = nextHighway(idx, r.h, n), h = o && o.lanes > r.h.lanes ? o : r.h;
  return r.side * ((h.lanes - s.lanes) / 2) * LANE_W + ((h.lanes - ROAD_TYPES.highway.lanes) * LANE_W) / 2;
}

export function segShape(idx: NetIndex, s: RSeg): SegShape {
  const full = fullCubic(idx, s);
  const table = arcTable(full);
  const total = table[table.length - 1];
  const ra = Math.min(junctionRadius(idx, s.a, s), total * 0.4);
  const rb = Math.min(junctionRadius(idx, s.b, s), total * 0.4);
  const t0 = tAtLength(table, ra), t1 = tAtLength(table, total - rb);
  const ways: DeckWays<RSeg> = { node: (id) => idx.nodes.get(id)!, segsAt: (id) => idx.segsAt.get(id) ?? [] };
  const na = idx.nodes.get(s.a)!, nb = idx.nodes.get(s.b)!, la = deckEnd(s, s.a, ways), lb = deckEnd(s, s.b, ways);
  // (the same height profile as RoadNetwork.levelAt: see grade.ts)
  const [ma, mb] = la === lb ? [0, 0] : endSlopes(s, (id) => { const q = idx.nodes.get(id)!, l = id === s.a ? la : id === s.b ? lb : q.level; return l === q.level ? q : { ...q, level: l }; }, ways.segsAt, ROAD_TYPES[s.type].oneWay);
  const run = s.bridge ? deckRun(s, ways) : null;
  const taper: [number, number] = [rampTaper(idx, s, s.a), rampTaper(idx, s, s.b)];
  const grow: [number, number] = [lanesEnding(idx, s, s.a), lanesEnding(idx, s, s.b)];
  // (a tunnel comes up to a portal only where it meets a road in daylight)
  const pa = !!s.tunnel && tunnelPortal(idx.segsAt.get(s.a) ?? []), pb = !!s.tunnel && tunnelPortal(idx.segsAt.get(s.b) ?? []);
  return {
    seg: s,
    taper,
    grow,
    sig: `${ma.toFixed(5)},${mb.toFixed(5)},${taper[0]},${taper[1]},${grow[0]},${grow[1]}${s.tunnel ? `,${+pa}${+pb}` : ''}${s.deck ? `,d${s.deck}` : ''}${run ? `,${run.style},${run.before.toFixed(1)},${run.after.toFixed(1)}` : ''}${la !== na.level || lb !== nb.level ? `,${la.toFixed(3)},${lb.toFixed(3)}` : ''}`,
    full,
    t0,
    t1,
    curve: subCurve(full, t0, t1),
    width: widthOf(s),
    shift: s.type === 'highway' ? ((s.lanes - ROAD_TYPES.highway.lanes) * LANE_W) / 2 : 0,
    heightAt: heightProfile(la, lb, ma, mb, s.tunnel ? { total, pa, pb } : null, run, s.deck ?? 0, !!s.link),
  };
}

/**
 * A segment's height along its full curve. Made out here, from numbers only: a closure made inside segShape would keep
 * that function's whole scope, `idx` with it (an index of every road and junction), and shapes are kept from one build of
 * the lane graph to the next while their road is unchanged, so each one kept the index of the network it was made in:
 * a server kept a copy of the whole road network for every edit, for as long as it ran.
 */
function heightProfile(la: number, lb: number, ma: number, mb: number, tunnel: { total: number; pa: boolean; pb: boolean } | null, run: DeckRun | null, deck: number, link: boolean): (t: number) => number {
  const base = (t: number) => (la === lb ? la : hermite(la, lb, ma, mb, t)) * LEVEL_H;
  if (tunnel) return (t) => base(t) + tunnelDip(t, tunnel.total, tunnel.pa, tunnel.pb);
  if (run) return (t) => { const h = base(t); return h + runLift(run, h - deck * LEVEL_H, t); }; // (a stacked road's upper decks rise with the one under them)
  if (link) return (t) => base(t) + 0.06; // (a hair above the decks it leaves and joins, where it lies on them)
  return base;
}

/** Sample a shape's trimmed centreline roughly every `step` metres. */
export function sampleShape(sh: SegShape, step: number): { x: number; y: number; h: number; tx: number; ty: number }[] {
  const table = arcTable(sh.curve, 64);
  const total = table[table.length - 1];
  const n = Math.max(2, Math.ceil(total / step));
  const out = [];
  const [ta, tb] = sh.taper, T = Math.min(TAPER, total * 0.45), fade = (d: number) => (d >= T ? 0 : 1 - smoothstep(d / T));
  for (let i = 0; i <= n; i++) {
    const d = (total * i) / n, tl = tAtLength(table, d);
    const p = bez(sh.curve, tl);
    const tg = tangent(sh.curve, tl);
    const tf = sh.t0 + (sh.t1 - sh.t0) * tl;
    const shift = sh.shift + (ta ? ta * fade(d) : 0) + (tb ? tb * fade(total - d) : 0);
    out.push({ x: p.x + tg.y * shift, y: p.y - tg.x * shift, h: sh.heightAt(tf), tx: tg.x, ty: tg.y });
  }
  return out;
}
