import { cubicLength, type V2 } from '../net/geometry';
import type { RNode, RSeg } from '../net/network';
import type { Building } from './buildings';
import { toLocal } from './geo';
import { MAPS, setMap, type MapRecord } from './maps';
import { NYC_TRUE_HALF, toLonLat } from './nyc';
import { PLOT } from './plots';
import type { SaveData } from './save';
import { addStamp, setTerrain, TERRAIN, waterDepth, waterSpans, type Stamp } from './water';

/**
 * New York's world moved from 40 km of map at 0.8 to the Earth's own scale, keeping neighbourhoods tight (Justin's choice:
 * docs/NYC_SCALE_MIGRATION.md). Each piece of built-up land moves whole to its true place, the new ground opens round it, and
 * the roads between are laid across that ground as curves, with no joint sharper than it was. Same save, same answer.
 * It checks its own work and tries again: whatever a move would twist or run together is kept in one piece. Then the shore: the
 * water is where it truly is, and a lot or a road the shore has reached gets ground under it.
 * `even` stretches instead, every road to its true place and each lot along with its road, for a new world so dense it would be one
 * piece (the full Manhattan, with nobody's work in it to keep tight): its bridges and shores stay right, and its buildings sit further apart.
 * The live world was moved by hand long ago; now only a new New York uses it (region.ts, buildTrueNYC), never loading a world.
 */

export interface ScaleOptions {
  /** Lots closer than this belong together, in metres. */
  gap: number;
  /** The widest a piece may be, in metres: a piece of width W opens W / 4 of new ground at its edge. */
  cap: number;
  /** Roads leave a piece's offset for their true place over at least this far, in metres: the longer, the gentler the curves. */
  taper: number;
  /** Stretch evenly, with no pieces to keep whole (see above). */
  even?: boolean;
  /** A new world: no fill under roads the water reached where a bridge can go instead, and they are named in the report for World.bridgeCrossings. */
  bridges?: boolean;
}
export const SCALE_DEFAULTS: ScaleOptions = { gap: 120, cap: 3000, taper: 2500 };

/** New York's map at the Earth's scale. */
export function trueRecord(): MapRecord {
  const dt = truePlace(MAPS.nyc.downtown);
  return { ...MAPS.nyc, scale: 1, half: NYC_TRUE_HALF, downtown: { x: Math.round(dt.x), y: Math.round(dt.y) }, rings: { core: MAPS.nyc.rings.core, inner: MAPS.nyc.rings.inner * 1.25 }, water: 'nyc-true', shared: 'none', sea: 'nyc-true' };
}

/** Where a point of the 0.8 map truly is, in the 1:1 map's metres. */
export function truePlace(p: V2): V2 {
  const ll = toLonLat(p);
  return toLocal(MAPS.nyc.origin, { lat: ll.lat, lon: ll.lon }, 1);
}

interface Piece { lots: number[]; nodes: number[]; mid: V2; off: V2; width: number; pts: V2[] }

export interface ScaleReport {
  pieces: { lots: number; nodes: number; width: number; moved: number }[];
  /** Pieces too wide that were cut, how many roads the cuts crossed, and the lots on those roads. */
  cuts: number; cutRoads: number; cutLots: number;
  /** How many tries it took, how many things had to be kept together, and pieces left wider than the cap for that reason. */
  tries: number; keptTogether: number; overCap: number;
  /** Ground added under lots and roads the shore reached, and bridges now over no water, which are roads again. */
  groundAdded: number; bridgesDropped: number;
  /** With `bridges`: the roads that want one. */
  toBridge: number[];
  /** Where any other point goes: with the piece it stands in, or else to its true place. (For what is kept outside the save: server/moveRecords.ts.) */
  place: (p: V2) => V2;
  /** Roads moved whole, and laid afresh between pieces. */
  whole: number; links: number;
  warnings: string[];
}

export const lotMiddle = (b: Building): V2 => ({ x: b.ox + (b.vx * b.d) / 2, y: b.oy + (b.vy * b.d) / 2 });
export const isRigid = (s: RSeg) => s.type === 'ramp' || !!s.aux || !!s.port || !!s.deck || !!s.link;
/** Water shallower than this under a road just looks like shore: fill it, bridge or no bridge. */
export const BRIDGE_DEPTH = 5;
/** The longest climb to a bridge's deck, plus a little: a lot's door has to be this far from the water to stay on the road. */
export const BRIDGE_CLEAR = 60;
export const bezier = (p0: V2, p1: V2, p2: V2, p3: V2, t: number): V2 => {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
};

/** Things a try found have to move together: a lot by its index, or a node by its id. */
type Together = [{ lot?: number; node?: number }, { lot?: number; node?: number }];

/** Split one group of lots and nodes to the cap: along whichever line crosses the fewest lots' roads, never a ramp or a deck, nor between things that must stay together. */
function cutToCap(lots: number[], nodes: number[], ctx: { lotAt: V2[]; nodeAt: Map<number, V2>; segs: RSeg[]; lotsOn: Map<number, number>; cap: number; report: ScaleReport; together: [V2, V2][] }): { lots: number[]; nodes: number[] }[] {
  const at = [...lots.map((i) => ctx.lotAt[i]), ...nodes.map((n) => ctx.nodeAt.get(n)!)];
  const xs = at.map((p) => p.x), ys = at.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), wide = x1 - x0 >= y1 - y0, extent = Math.max(x1 - x0, y1 - y0);
  if (extent <= ctx.cap) return [{ lots, nodes }];
  const along = (p: V2) => (wide ? p.x : p.y), lo = wide ? x0 : y0, inHere = new Set(nodes);
  const inRange = (p: V2) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
  const mine = ctx.segs.filter((s) => inHere.has(s.a) && inHere.has(s.b));
  let best = lo + extent / 2, bestCost = Infinity;
  for (let c = lo + extent * 0.25; c <= lo + extent * 0.75; c += 25) {
    let cost = (Math.abs(c - (lo + extent / 2)) / extent) * 8;
    for (const s of mine) {
      if ((along(ctx.nodeAt.get(s.a)!) < c) === (along(ctx.nodeAt.get(s.b)!) < c)) continue;
      cost += isRigid(s) ? 1000 : 0.2 + (ctx.lotsOn.get(s.id) ?? 0) * 3;
    }
    if (cost < bestCost) for (const [p, q] of ctx.together) if ((along(p) < c) !== (along(q) < c) && inRange(p) && inRange(q)) { cost += 1000; break; }
    if (cost < bestCost) { bestCost = cost; best = c; }
  }
  // (nowhere to cut without breaking something: it stays whole, wider than the cap)
  if (bestCost >= 1000) { ctx.report.overCap++; return [{ lots, nodes }]; }
  const side = <T,>(l: T[], where: (v: T) => V2, low: boolean) => l.filter((v) => (along(where(v)) < best) === low);
  const a = { lots: side(lots, (i) => ctx.lotAt[i], true), nodes: side(nodes, (n) => ctx.nodeAt.get(n)!, true) };
  const b = { lots: side(lots, (i) => ctx.lotAt[i], false), nodes: side(nodes, (n) => ctx.nodeAt.get(n)!, false) };
  if (!(a.lots.length + a.nodes.length) || !(b.lots.length + b.nodes.length)) return [{ lots, nodes }];
  ctx.report.cuts++;
  return [...cutToCap(a.lots, a.nodes, ctx), ...cutToCap(b.lots, b.nodes, ctx)];
}

function findPieces(d: SaveData, o: ScaleOptions, report: ScaleReport, together: Together[]): { pieces: Piece[]; lotPiece: number[]; nodePiece: Map<number, number> } {
  const lots = d.buildings, lotAt = lots.map(lotMiddle), nodeAt = new Map(d.net.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
  if (o.even) {
    // (each lot its own piece, and every node free: the lot slides along its road, and nothing leans towards anything)
    const pieces = lots.map((_, i): Piece => { const mid = lotAt[i], t = truePlace(mid); return { lots: [i], nodes: [], mid, off: { x: t.x - mid.x, y: t.y - mid.y }, width: 0, pts: [mid] }; });
    report.pieces = [];
    return { pieces, lotPiece: lots.map((_, i) => i), nodePiece: new Map() };
  }
  const nodeIndex = new Map(d.net.nodes.map((n, k) => [n.id, lots.length + k]));
  const parent = Array.from({ length: lots.length + d.net.nodes.length }, (_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const join = (a: number, b: number) => { parent[find(a)] = find(b); };
  const segs = new Map(d.net.segs.map((s) => [s.id, s]));

  // Close lots, unless water lies between.
  const grid = new Map<string, number[]>(), key = (x: number, y: number) => `${Math.floor(x / o.gap)},${Math.floor(y / o.gap)}`;
  lotAt.forEach((p, i) => { const k = key(p.x, p.y); (grid.get(k) ?? grid.set(k, []).get(k)!).push(i); });
  const dry = (a: V2, b: V2) => { for (let k = 1; k < 6; k++) if (waterDepth(a.x + ((b.x - a.x) * k) / 6, a.y + ((b.y - a.y) * k) / 6) > 0) return false; return true; };
  lotAt.forEach((p, i) => {
    const gi = Math.floor(p.x / o.gap), gj = Math.floor(p.y / o.gap);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const j of grid.get(`${gi + a},${gj + b}`) ?? []) {
      if (j <= i) continue;
      const q = lotAt[j], apart = Math.hypot(p.x - q.x, p.y - q.y) - (Math.max(lots[i].w, lots[i].d) + Math.max(lots[j].w, lots[j].d)) / 2;
      if (apart < o.gap && dry(p, q)) join(i, j);
    }
  });
  // A lot and the ends of the road it fronts, unless that road is a bridge or a tunnel.
  const lotsOn = new Map<number, number>();
  lots.forEach((b, i) => {
    const s = b.access ? segs.get(b.access.seg) : undefined;
    if (!s) return;
    lotsOn.set(s.id, (lotsOn.get(s.id) ?? 0) + 1);
    if (s.bridge || s.tunnel) return;
    join(i, nodeIndex.get(s.a)!); join(i, nodeIndex.get(s.b)!);
  });
  // Ramps, speed-change lanes and stacked decks keep their shape: their geometry is made to fit.
  for (const s of d.net.segs) if (isRigid(s)) join(nodeIndex.get(s.a)!, nodeIndex.get(s.b)!);
  // Short dead ends go with what they hang from.
  const degree = new Map<number, number>();
  for (const s of d.net.segs) for (const n of [s.a, s.b]) degree.set(n, (degree.get(n) ?? 0) + 1);
  for (const s of d.net.segs) {
    if (degree.get(s.a)! !== 1 && degree.get(s.b)! !== 1) continue;
    const a = nodeAt.get(s.a)!, b = nodeAt.get(s.b)!;
    if (Math.hypot(a.x - b.x, a.y - b.y) < 200 && !s.bridge && !s.tunnel) join(nodeIndex.get(s.a)!, nodeIndex.get(s.b)!);
  }

  // What an earlier try found has to stay together.
  const indexOf = (t: Together[number]) => (t.lot !== undefined ? t.lot : nodeIndex.get(t.node!)!), placeOf = (t: Together[number]) => (t.lot !== undefined ? lotAt[t.lot] : nodeAt.get(t.node!)!);
  for (const [a, b] of together) join(indexOf(a), indexOf(b));

  const groups = new Map<number, { lots: number[]; nodes: number[] }>();
  const group = (r: number) => groups.get(r) ?? groups.set(r, { lots: [], nodes: [] }).get(r)!;
  lots.forEach((_, i) => group(find(i)).lots.push(i));
  for (const n of d.net.nodes) group(find(nodeIndex.get(n.id)!)).nodes.push(n.id);

  const ctx = { lotAt, nodeAt, segs: d.net.segs, lotsOn, cap: o.cap, report, together: together.map(([a, b]): [V2, V2] => [placeOf(a), placeOf(b)]) };
  const pieces: Piece[] = [], lotPiece: number[] = [], nodePiece = new Map<number, number>();
  for (const g of groups.values()) {
    if (!g.lots.length && g.nodes.length < 2) continue; // (a node by itself is just a place on a road)
    for (const part of cutToCap(g.lots, g.nodes, ctx)) {
      const pts = [...part.lots.map((i) => lotAt[i]), ...part.nodes.map((n) => nodeAt.get(n)!)];
      const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
      const mid = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }, t = truePlace(mid);
      const k = pieces.length;
      pieces.push({ lots: part.lots, nodes: part.nodes, mid, off: { x: t.x - mid.x, y: t.y - mid.y }, width: Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), pts });
      for (const i of part.lots) lotPiece[i] = k;
      for (const n of part.nodes) nodePiece.set(n, k);
    }
  }
  report.pieces = pieces.map((p) => ({ lots: p.lots.length, nodes: p.nodes.length, width: Math.round(p.width), moved: Math.round(Math.hypot(p.off.x, p.off.y)) }));
  return { pieces, lotPiece, nodePiece };
}

export const corners = (b: Building): V2[] => { const c = (a: number, e: number): V2 => ({ x: b.ox + b.ux * a + b.vx * e, y: b.oy + b.uy * a + b.vy * e }); return [c(-b.w / 2, 0), c(b.w / 2, 0), c(b.w / 2, b.d), c(-b.w / 2, b.d)]; };
const overlap = (P: V2[], Q: V2[]): boolean => {
  for (const q of [P, Q]) for (let i = 0; i < 4; i++) {
    const p0 = q[i], p1 = q[(i + 1) % 4], L = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1, nx = (p1.y - p0.y) / L, ny = (p0.x - p1.x) / L, pa = P.map((p) => p.x * nx + p.y * ny), pb = Q.map((p) => p.x * nx + p.y * ny);
    // (a quarter of a metre doesn't count: lots standing wall to wall stay that way)
    if (Math.max(...pa) <= Math.min(...pb) + 0.25 || Math.max(...pb) <= Math.min(...pa) + 0.25) return false;
  }
  return true;
};
const CELL_SIDE = 150;
/** A road turned further than this, in degrees, is twisted, and its ends go in one piece. */
const TWISTED = 30;
/** Lots by the squares they touch. */
function lotGrid(lots: Building[]): Map<string, number[]> {
  const grid = new Map<string, number[]>();
  lots.forEach((b, i) => { for (const k of new Set(corners(b).map((p) => `${Math.floor(p.x / CELL_SIDE)},${Math.floor(p.y / CELL_SIDE)}`))) (grid.get(k) ?? grid.set(k, []).get(k)!).push(i); });
  return grid;
}
const overlaps = (lots: Building[]): Set<string> => {
  const out = new Set<string>();
  for (const l of lotGrid(lots).values()) for (let a = 0; a < l.length; a++) for (let b = a + 1; b < l.length; b++) {
    const k = `${Math.min(l[a], l[b])},${Math.max(l[a], l[b])}`;
    if (!out.has(k) && overlap(corners(lots[l[a]]), corners(lots[l[b]]))) out.add(k);
  }
  return out;
};
/** Ground-level roads that run through a lot, as road id and lot index. */
function roadsThrough(d: SaveData): Set<string> {
  const out = new Set<string>(), grid = lotGrid(d.buildings), nodes = new Map(d.net.nodes.map((n) => [n.id, n]));
  for (const s of d.net.segs) {
    const a = nodes.get(s.a)!, b = nodes.get(s.b)!;
    if (a.level !== 0 || b.level !== 0 || s.tunnel) continue;
    for (let k = 0; k <= 24; k++) {
      const p = bezier(a, s.c1, s.c2, b, k / 24);
      for (const i of grid.get(`${Math.floor(p.x / CELL_SIDE)},${Math.floor(p.y / CELL_SIDE)}`) ?? []) {
        const l = d.buildings[i], dx = p.x - l.ox, dy = p.y - l.oy, u = dx * l.ux + dy * l.uy, v = dx * l.vx + dy * l.vy;
        if (Math.abs(u) < l.w / 2 && v > 0 && v < l.d) out.add(`${s.id},${i}`);
      }
    }
  }
  return out;
}
/** What this try did wrong, compared with how things were: each pair to keep together next time. */
function whatWentWrong(was: SaveData, now: SaveData): Together[] {
  const out: Together[] = [], n0 = new Map(was.net.nodes.map((n) => [n.id, n])), n1 = new Map(now.net.nodes.map((n) => [n.id, n]));
  for (const s of was.net.segs) {
    const a = n0.get(s.a)!, b = n0.get(s.b)!, a1 = n1.get(s.a)!, b1 = n1.get(s.b)!, L0 = Math.hypot(b.x - a.x, b.y - a.y), L1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
    let turn = Math.abs(Math.atan2(b1.y - a1.y, b1.x - a1.x) - Math.atan2(b.y - a.y, b.x - a.x));
    if (turn > Math.PI) turn = 2 * Math.PI - turn;
    // (a road is twisted if it turns far, or a short one is pulled out of all proportion)
    if ((turn * 180) / Math.PI > TWISTED || L1 < L0 * 0.7 || (L0 < 100 && L1 > L0 * 4)) out.push([{ node: s.a }, { node: s.b }]);
  }
  const old = overlaps(was.buildings);
  for (const k of overlaps(now.buildings)) if (!old.has(k)) { const [a, b] = k.split(',').map(Number); out.push([{ lot: a }, { lot: b }]); }
  const oldRoads = roadsThrough(was), segs = new Map(was.net.segs.map((s) => [s.id, s]));
  for (const k of roadsThrough(now)) if (!oldRoads.has(k)) { const [id, i] = k.split(',').map(Number), s = segs.get(id)!; out.push([{ lot: i }, { node: s.a }], [{ lot: i }, { node: s.b }]); }
  return out;
}

/** The water is where it truly is now: ground under whatever the shore reached, and roads again where a bridge crosses nothing. */
function settleOnShore(d: SaveData, report: ScaleReport, bridges: boolean): void {
  setMap(d.mapRecord);
  const terrain = (d.world.terrain ??= []) as Stamp[], fill = (p: V2, r: number) => { const st: Stamp = { x: p.x, y: p.y, r, fill: true }; terrain.push(st); addStamp(st); report.groundAdded++; };
  setTerrain(terrain);
  const nodes = new Map(d.net.nodes.map((n) => [n.id, n]));
  for (const b of d.buildings) {
    for (const p of [lotMiddle(b), ...corners(b)]) if (waterDepth(p.x, p.y) > 0) fill(p, 24);
  }
  const doors = new Map<number, number[]>();
  for (const b of d.buildings) if (b.access) doors.set(b.access.seg, [...(doors.get(b.access.seg) ?? []), b.access.t]);
  for (const s of d.net.segs) {
    const a = nodes.get(s.a)!, b = nodes.get(s.b)!, c = { p0: { x: a.x, y: a.y }, p1: s.c1, p2: s.c2, p3: { x: b.x, y: b.y } };
    if (s.bridge) {
      if (!waterSpans(c).length) { delete s.bridge; report.bridgesDropped++; }
      continue;
    }
    if (s.tunnel) continue;
    if (bridges && !isRigid(s) && s.type !== 'ring') {
      const spans = waterSpans(c), clear = BRIDGE_CLEAR / cubicLength(c);
      let deep = false;
      for (let k = 0; k <= 24 && !deep; k++) { const p = bezier(a, s.c1, s.c2, b, k / 24); deep = waterDepth(p.x, p.y) >= BRIDGE_DEPTH; }
      if (deep && !(doors.get(s.id) ?? []).some((t) => spans.some((w) => t > w.ta - clear && t < w.tb + clear))) { report.toBridge.push(s.id); continue; }
    }
    for (let k = 0; k <= 24; k++) { const p = bezier(a, s.c1, s.c2, b, k / 24); if (waterDepth(p.x, p.y) > 0) fill(p, 30); }
  }
  if (terrain.length > TERRAIN.maxStamps) report.warnings.push(`${terrain.length} ground stamps: over the ${TERRAIN.maxStamps} players can make, so no one could terraform.`);
}

/**
 * Move a New York save to the Earth's scale, in place. It keeps everything it doesn't know about. Only the positions change:
 * ids, owners, dates, lanes, zoning, levels and everything inside a lot stay as they were.
 */
export function moveToTrueScale(d: SaveData, options: Partial<ScaleOptions> = {}): ScaleReport {
  if (d.map !== 'nyc') throw new Error(`This is for New York, and this world is on ${d.map}.`);
  if (d.mapRecord && d.mapRecord.scale === 1) throw new Error('This world is at the Earth\'s scale already.');
  const o = { ...SCALE_DEFAULTS, ...options }, together: Together[] = [];
  let report!: ScaleReport, moved!: SaveData, tries = 0;
  for (; tries < 20; tries++) {
    moved = structuredClone(d);
    report = applyMove(moved, o, together);
    const wrong = o.even ? [] : whatWentWrong(d, moved);
    if (!wrong.length) break;
    if (tries === 19) report.warnings.push(`${wrong.length} things still twisted or running together after ${tries + 1} tries.`);
    together.push(...wrong);
  }
  report.tries = tries + 1;
  report.keptTogether = together.length;
  Object.assign(d, moved);
  settleOnShore(d, report, !!o.bridges);
  return report;
}

function applyMove(d: SaveData, o: ScaleOptions, together: Together[]): ScaleReport {
  const report: ScaleReport = { pieces: [], cuts: 0, cutRoads: 0, cutLots: 0, tries: 0, keptTogether: 0, overCap: 0, groundAdded: 0, bridgesDropped: 0, toBridge: [], place: (p) => p, whole: 0, links: 0, warnings: [] };
  const { pieces, lotPiece, nodePiece } = findPieces(d, o, report, together);

  /** How far a point not in a piece moves: to its true place, leaning near a piece to that piece's offset, with no kink where it starts. */
  const offsetAt = (p: V2): V2 => {
    const tp = truePlace(p), own = { x: tp.x - p.x, y: tp.y - p.y };
    let sum = 0, wx = 0, wy = 0, a = 0;
    if (o.even) return own;
    for (const c of pieces) {
      const R = Math.max(o.taper, c.width);
      if (Math.hypot(p.x - c.mid.x, p.y - c.mid.y) > R + c.width) continue;
      let dist = Infinity;
      for (const q of c.pts) dist = Math.min(dist, Math.hypot(p.x - q.x, p.y - q.y));
      if (dist >= R) continue;
      const s = 1 - dist / R, close = s * s * (3 - 2 * s), w = close / Math.max(1, dist * dist);
      a = Math.max(a, close); sum += w; wx += w * c.off.x; wy += w * c.off.y;
    }
    if (!sum) return own;
    return { x: a * (wx / sum) + (1 - a) * own.x, y: a * (wy / sum) + (1 - a) * own.y };
  };
  /** A stamp or a stop goes with a piece it stands among. */
  const pieceNear = (p: V2): Piece | null => {
    let best: Piece | null = null, bd = 60;
    for (const c of pieces) {
      if (Math.hypot(p.x - c.mid.x, p.y - c.mid.y) > c.width + 100) continue;
      for (const q of c.pts) { const dd = Math.hypot(p.x - q.x, p.y - q.y); if (dd < bd) { bd = dd; best = c; } }
    }
    return best;
  };
  const moved = (p: V2): V2 => { const c = pieceNear(p), off = c ? c.off : offsetAt(p); return { x: p.x + off.x, y: p.y + off.y }; };

  // ---- nodes
  const was = new Map<number, V2>(d.net.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
  const nodes = new Map<number, RNode>(d.net.nodes.map((n) => [n.id, n]));
  const atNode = new Map<number, { s: RSeg; end: 'a' | 'b' }[]>();
  for (const s of d.net.segs) for (const end of ['a', 'b'] as const) { const n = s[end]; (atNode.get(n) ?? atNode.set(n, []).get(n)!).push({ s, end }); }
  const offs = new Map<number, V2>();
  for (const n of d.net.nodes) { const k = nodePiece.get(n.id); offs.set(n.id, k !== undefined ? pieces[k].off : offsetAt(n)); }
  // A road between junctions takes up the difference between its two ends along its whole length, so no one stretch has to turn.
  const inChain = (id: number) => !nodePiece.has(id) && atNode.get(id)?.length === 2;
  const walked = new Set<number>();
  for (const n of d.net.nodes) {
    if (!inChain(n.id) || walked.has(n.id)) continue;
    const walk = (from: number): { line: number[]; end: number | null } => {
      const line: number[] = [];
      let at = n.id, prev = from;
      for (;;) {
        const next = atNode.get(at)!.map((e) => (e.end === 'a' ? e.s.b : e.s.a)).find((m) => m !== prev);
        if (next === undefined) return { line, end: prev };
        if (next === n.id) return { line, end: null };
        if (!inChain(next)) return { line, end: next };
        line.push(next); prev = at; at = next;
      }
    };
    const ends = atNode.get(n.id)!.map((e) => (e.end === 'a' ? e.s.b : e.s.a));
    if (ends[0] === ends[1]) { walked.add(n.id); continue; }
    const back = walk(ends[1] === ends[0] ? -1 : ends[1]), on = walk(ends[0]);
    // (walking away from one neighbour goes on through the other)
    walked.add(n.id);
    for (const m of [...back.line, ...on.line]) walked.add(m);
    if (back.end === null || on.end === null) continue; // (a loop has no ends to go between)
    const line = [...[...on.line].reverse(), n.id, ...back.line], chainFrom = on.end, chainTo = back.end;
    const at = (id: number) => was.get(id)!;
    let total = 0;
    const along = [chainFrom, ...line, chainTo].map((id, k, all) => { if (k) total += Math.hypot(at(id).x - at(all[k - 1]).x, at(id).y - at(all[k - 1]).y); return total; });
    if (!total) continue;
    const a = offs.get(chainFrom)!, b = offs.get(chainTo)!;
    line.forEach((id, k) => { const t = along[k + 1] / total, s = t * t * (3 - 2 * t); offs.set(id, { x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s }); });
  }
  for (const n of d.net.nodes) { const off = offs.get(n.id)!; n.x += off.x; n.y += off.y; }

  // ---- roads. Each end's handle: where the road leaves its node, and at what length.
  const handleOf = (s: RSeg, end: 'a' | 'b'): V2 => { const n = was.get(s[end])!, c = end === 'a' ? s.c1 : s.c2; return { x: c.x - n.x, y: c.y - n.y }; };
  const chord = (s: RSeg, end: 'a' | 'b'): V2 => { const p = nodes.get(s[end])!, q = nodes.get(end === 'a' ? s.b : s.a)!; const L = Math.hypot(q.x - p.x, q.y - p.y) || 1; return { x: (q.x - p.x) / L, y: (q.y - p.y) / L }; };
  /** Roads running straight through a free node are given one direction there, so the joint is a curve and not a corner. */
  const through = new Map<string, V2>();
  for (const [id, list] of atNode) {
    if (list.length !== 2 || nodePiece.has(id)) continue;
    const h0 = handleOf(list[0].s, list[0].end), h1 = handleOf(list[1].s, list[1].end), L0 = Math.hypot(h0.x, h0.y), L1 = Math.hypot(h1.x, h1.y);
    if (!L0 || !L1 || (h0.x * h1.x + h0.y * h1.y) / (L0 * L1) > -Math.cos((8 * Math.PI) / 180)) continue; // (a corner stays a corner)
    const c0 = chord(list[0].s, list[0].end), c1 = chord(list[1].s, list[1].end);
    const dx = c0.x - c1.x, dy = c0.y - c1.y, L = Math.hypot(dx, dy) || 1;
    through.set(`${list[0].s.id}${list[0].end}`, { x: dx / L, y: dy / L });
    through.set(`${list[1].s.id}${list[1].end}`, { x: -dx / L, y: -dy / L });
  }
  const cutRoads = new Set<number>();
  const newHandles = new Map<number, { c1: V2; c2: V2 }>();
  for (const s of d.net.segs) {
    const ka = nodePiece.get(s.a), kb = nodePiece.get(s.b), a0 = was.get(s.a)!, b0 = was.get(s.b)!, a1 = nodes.get(s.a)!, b1 = nodes.get(s.b)!;
    if (ka !== undefined && ka === kb) {
      const off = pieces[ka].off;
      newHandles.set(s.id, { c1: { x: s.c1.x + off.x, y: s.c1.y + off.y }, c2: { x: s.c2.x + off.x, y: s.c2.y + off.y } });
      report.whole++;
      continue;
    }
    report.links++;
    if (ka !== undefined && kb !== undefined && !s.bridge && !s.tunnel) cutRoads.add(s.id);
    const L0 = Math.hypot(b0.x - a0.x, b0.y - a0.y) || 1, L1 = Math.hypot(b1.x - a1.x, b1.y - a1.y) || 1, k = L1 / L0;
    const turn = Math.atan2(b1.y - a1.y, b1.x - a1.x) - Math.atan2(b0.y - a0.y, b0.x - a0.x), co = Math.cos(turn), si = Math.sin(turn);
    const place = (end: 'a' | 'b', inPiece: boolean): V2 => {
      const h = handleOf(s, end), n = nodes.get(s[end])!, dir = through.get(`${s.id}${end}`), len = Math.hypot(h.x, h.y) * k;
      if (dir) return { x: n.x + dir.x * len, y: n.y + dir.y * len };
      // (at a piece, the road leaves as it always did; elsewhere, it turns with its own line)
      return inPiece ? { x: n.x + h.x * k, y: n.y + h.y * k } : { x: n.x + (h.x * co - h.y * si) * k, y: n.y + (h.x * si + h.y * co) * k };
    };
    newHandles.set(s.id, { c1: place('a', ka !== undefined), c2: place('b', kb !== undefined) });
  }
  for (const s of d.net.segs) {
    const h = newHandles.get(s.id)!;
    s.c1 = h.c1; s.c2 = h.c2;
    if (s.whole) s.whole.c = { p0: moved(s.whole.c.p0), p1: moved(s.whole.c.p1), p2: moved(s.whole.c.p2), p3: moved(s.whole.c.p3) };
  }
  report.cutRoads = cutRoads.size;

  // ---- lots: with their piece. On a road that was laid afresh (a cut one, a bridge), each slides onto it at the same setback.
  const segs = new Map(d.net.segs.map((s) => [s.id, s]));
  d.buildings.forEach((b, i) => {
    const off = { ...pieces[lotPiece[i]].off }, s = b.access ? segs.get(b.access.seg) : undefined;
    if (b.access && s) {
      const same = nodePiece.get(s.a) === lotPiece[i] && nodePiece.get(s.b) === lotPiece[i];
      if (same) { b.access.x += off.x; b.access.y += off.y; } else {
        report.cutLots++;
        const a = nodes.get(s.a)!, e = nodes.get(s.b)!, p0 = { x: a.x + (s.port?.a?.x ?? 0), y: a.y + (s.port?.a?.y ?? 0) }, p3 = { x: e.x + (s.port?.b?.x ?? 0), y: e.y + (s.port?.b?.y ?? 0) };
        const want = { x: b.access.x + off.x, y: b.access.y + off.y };
        let t = b.access.t, bd = Infinity;
        for (let k = 0; k <= 400; k++) { const q = bezier(p0, s.c1, s.c2, p3, k / 400), dd = Math.hypot(q.x - want.x, q.y - want.y); if (dd < bd) { bd = dd; t = k / 400; } }
        const q = bezier(p0, s.c1, s.c2, p3, t);
        off.x += q.x - want.x; off.y += q.y - want.y;
        b.access.t = t; b.access.x = q.x; b.access.y = q.y;
      }
    }
    b.ox += off.x; b.oy += off.y;
    for (const sp of b.spaces ?? []) { sp.x += off.x; sp.y += off.y; }
    for (const sp of b.queue ?? []) { sp.x += off.x; sp.y += off.y; }
  });

  // ---- what stands among them
  for (const r of d.routes) r.stops = r.stops.map(moved);
  const w = d.world;
  for (const list of [w.terrain, w.hills, w.foliage] as ({ x: number; y: number; r: number }[] | undefined)[]) {
    for (const st of list ?? []) {
      const c = pieceNear(st);
      if (c) { st.x += c.off.x; st.y += c.off.y; continue; }
      const off = offsetAt(st);
      st.x += off.x; st.y += off.y; st.r *= 1.25;
    }
  }
  for (const l of (w.outside ?? [])) Object.assign(l, moved(l));
  for (const deal of d.growth.deals ?? []) if (deal.at) deal.at = moved(deal.at);
  if (w.districts?.list?.length) report.warnings.push(`${w.districts.list.length} districts were left where they were: they are on a grid of the old map.`);
  if (w.plots) {
    // (only the old plot rules read these: every plot of the new grid on what its player held)
    const oldN = Math.round((MAPS.nyc.half * 2) / PLOT), n = Math.round((NYC_TRUE_HALF * 2) / PLOT), held = new Map(w.plots.owner as [number, string][]), out = new Map<number, string>();
    for (const [k, who] of held) {
      const cx = -MAPS.nyc.half + (k % oldN) * PLOT, cy = -MAPS.nyc.half + Math.floor(k / oldN) * PLOT;
      for (let a = 0; a < 5; a++) for (let e = 0; e < 5; e++) {
        const q = truePlace({ x: cx + ((a + 0.5) * PLOT) / 5, y: cy + ((e + 0.5) * PLOT) / 5 });
        const i = Math.floor((q.x + NYC_TRUE_HALF) / PLOT), j = Math.floor((q.y + NYC_TRUE_HALF) / PLOT);
        if (i >= 0 && j >= 0 && i < n && j < n) out.set(j * n + i, who);
      }
    }
    w.plots.owner = [...out];
  }

  d.mapRecord = trueRecord();
  report.place = moved;
  return report;
}
