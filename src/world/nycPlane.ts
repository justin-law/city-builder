import { bez, cubicLength, type V2 } from '../net/geometry';
import { RoadNetwork, type RNode, type RSeg } from '../net/network';
import { borderCrossings, cubicOnPlane } from './borderCut';
import { reattach, type Building } from './buildings';
import { fromLocal } from './geo';
import { MAPS, type MapRecord } from './maps';
import { NYC_ORIGIN } from './nyc';
import { truePlace } from './nycScale';
import { cell, cellAt, cellId, cellToCell, cellToPlane, toCell, type PlaneCell } from './plane';
import type { SaveData } from './save';

/**
 * New York moved from the flat frame round its own middle (geo.ts, at the Earth's scale) to its cell of the plane (plane.ts),
 * which is what lets it have neighbours. Each point goes to its true place on Earth and from there to the cell's frame. Nothing
 * moves against anything near it by more than a few parts in a thousand; the most anything moves is about 80 m, at the corners.
 * Whatever comes out beyond the cell's square goes to the next cell over: a road is cut where it crosses, and a building goes with
 * its middle. Same save, same answer.
 *
 * Buildings are shifted whole, not stretched: they keep their shape and their size, and stay against their roads to well
 * under a metre. The live world was moved once (2026-11); now a new New York is built on the plane with it (region.ts, buildPlaneNYC).
 */

/** New York's cell. */
export const nycCell = (): PlaneCell => cell(0, 0);

/** New York's map on the plane. */
export function planeRecord(): MapRecord {
  const c = nycCell(), dt = planePlace(truePlace(MAPS.nyc.downtown));
  return { ...MAPS.nyc, cell: { row: c.row, col: c.col }, scale: 1, half: c.half, downtown: { x: Math.round(dt.x), y: Math.round(dt.y) }, rings: { core: MAPS.nyc.rings.core, inner: MAPS.nyc.rings.inner * 1.25 }, water: 'nyc-plane', shared: 'none', sea: 'nyc-plane' };
}

/** Where a point of the Earth-scale map goes, in the cell's metres. */
export function planePlace(p: V2): V2 {
  return toCell(nycCell(), fromLocal(NYC_ORIGIN, p, 1));
}

/** What goes to a neighbouring cell, in that cell's own metres: the roads and buildings of New York's that came out in it. */
export interface CellPieces { row: number; col: number; nodes: RNode[]; segs: RSeg[]; buildings: Building[] }

export interface PlaneReport {
  /** The most anything moved, and where, in metres. */
  largestShift: number; shiftAt: V2;
  /** The worst any road's length changed by, as a share, among roads over 100 m. */
  worstStretch: number;
  /** Cells' worth of what came out, by the cell's name. */
  out: Map<string, CellPieces>;
  /** Roads cut at the border, buildings moved to a neighbour, and those whose footprint still lies across a border. */
  cut: number; buildingsMoved: number; astride: number;
  /** Lots left with no road in reach by the cut, and line stops, stamps out past the border (kept: they do no harm). */
  noAccess: number; stopsOut: number; stampsOut: number;
  warnings: string[];
}

const lotMiddle = (b: Building): V2 => ({ x: b.ox + (b.vx * b.d) / 2, y: b.oy + (b.vy * b.d) / 2 });
const corners = (b: Building): V2[] => {
  const c = (a: number, e: number): V2 => ({ x: b.ox + b.ux * a + b.vx * e, y: b.oy + b.uy * a + b.vy * e });
  return [c(-b.w / 2, 0), c(b.w / 2, 0), c(b.w / 2, b.d), c(-b.w / 2, b.d)];
};

/** Shift a building whole, by what its front-centre moved. */
function shift(b: Building, to: (p: V2) => V2): void {
  const was = { x: b.ox, y: b.oy }, q = to(was), dx = q.x - was.x, dy = q.y - was.y;
  b.ox = q.x; b.oy = q.y;
  for (const sp of b.spaces ?? []) { sp.x += dx; sp.y += dy; }
  for (const sp of b.queue ?? []) { sp.x += dx; sp.y += dy; }
  if (b.access) { const a = to({ x: b.access.x, y: b.access.y }); b.access.x = a.x; b.access.y = a.y; }
}

function placeRoads(d: SaveData, to: (p: V2) => V2): void {
  for (const n of d.net.nodes) Object.assign(n, to(n));
  for (const s of d.net.segs) {
    s.c1 = to(s.c1); s.c2 = to(s.c2);
    if (s.whole) s.whole.c = { p0: to(s.whole.c.p0), p1: to(s.whole.c.p1), p2: to(s.whole.c.p2), p3: to(s.whole.c.p3) };
  }
}

/**
 * Cut every road at the cell's square, and take what lies outside it out of the save. Works on the save in the cell's own
 * metres. New junctions at a border are marked as border ends, on both sides.
 */
export function cutAtBorders(d: SaveData, c: PlaneCell, report: Pick<PlaneReport, 'out' | 'cut' | 'buildingsMoved' | 'astride' | 'noAccess' | 'warnings'>): void {
  const net = RoadNetwork.fromSnapshot(d.net), edge = c.half - 1000;
  const here = (p: V2) => { const at = cellAt(cellToPlane(c, p)); return at.row === c.row && at.col === c.col; };
  const pieces = (at: PlaneCell): CellPieces => {
    const id = cellId(at);
    return report.out.get(id) ?? report.out.set(id, { row: at.row, col: at.col, nodes: [], segs: [], buildings: [] }).get(id)!;
  };

  // Cut. (Only roads near the edge can reach it: all four control points inside a square keep the curve inside it.)
  const cutEnds = new Set<number>();
  for (const s of [...net.segs.values()]) {
    const k = net.cubic(s);
    if ([k.p0, k.p1, k.p2, k.p3].every((p) => Math.abs(p.x) < edge && Math.abs(p.y) < edge)) continue;
    const ts = borderCrossings(cubicOnPlane(k, c), cubicLength(k) / c.k);
    if (!ts.length) continue;
    report.cut++;
    // (in order along the road: each cut leaves the rest a curve of its own, with t a share of what is left)
    let id = s.id, from = 0;
    for (const t of ts) {
      const pair = net.splitAt(id, (t - from) / (1 - from));
      if (!pair) { // (right at one of its ends: that node is the border end)
        const q = net.segs.get(id)!, m = (t - from) / (1 - from);
        cutEnds.add(m < 0.5 ? q.a : q.b);
        continue;
      }
      const mid = net.segs.get(pair[0])!.b;
      cutEnds.add(mid);
      id = pair[1];
      from = t;
    }
  }
  // Exactly on the border, and marked. Both sides keep a node there.
  for (const id of cutEnds) { const n = net.nodes.get(id); if (n) n.border = true; }

  // What lies outside goes.
  const nodeCells = new Map<number, Map<string, RNode>>();
  const nodeIn = (id: number, at: PlaneCell): number => {
    const key = cellId(at), m = nodeCells.get(id) ?? nodeCells.set(id, new Map()).get(id)!;
    if (!m.has(key)) {
      const n = net.nodes.get(id)!, q = cellToCell(n, c, at), copy: RNode = { ...n, x: q.x, y: q.y };
      m.set(key, copy);
      pieces(at).nodes.push(copy);
    }
    return id;
  };
  for (const s of [...net.segs.values()]) {
    const k = net.cubic(s), m = bez(k, 0.5);
    if (here(m)) continue;
    const at = cellAt(cellToPlane(c, m));
    nodeIn(s.a, at); nodeIn(s.b, at);
    const carry = (p: V2) => cellToCell(p, c, at);
    pieces(at).segs.push({ ...s, c1: carry(s.c1), c2: carry(s.c2), ...(s.whole ? { whole: { ...s.whole, c: { p0: carry(s.whole.c.p0), p1: carry(s.whole.c.p1), p2: carry(s.whole.c.p2), p3: carry(s.whole.c.p3) } } } : {}) });
    net.removeSeg(s.id);
  }

  // Buildings go with their middles. A lot on a road that was cut hangs on whichever piece it is next to.
  const stay: Building[] = [];
  for (const b of d.buildings) {
    if (here(lotMiddle(b))) { stay.push(b); if (!corners(b).every(here)) report.astride++; continue; }
    const at = cellAt(cellToPlane(c, lotMiddle(b)));
    if (!corners(b).every((p) => { const q = cellAt(cellToPlane(c, p)); return q.row === at.row && q.col === at.col; })) report.astride++;
    shift(b, (p) => cellToCell(p, c, at));
    pieces(at).buildings.push(b);
    report.buildingsMoved++;
  }
  reattach(net, stay);
  report.noAccess += stay.filter((b) => !b.access && b.jobs + b.households > 0).length;
  d.buildings = stay;
  d.net = net.snapshot();
}

/** Move a New York save at the Earth's scale to its cell of the plane, in place. */
export function moveToPlane(d: SaveData): PlaneReport {
  if (d.map !== 'nyc') throw new Error(`This is for New York, and this world is on ${d.map}.`);
  if (d.mapRecord?.scale !== 1) throw new Error('Move New York to the Earth\'s scale first (world/nycScale.ts).');
  if (d.mapRecord.cell) throw new Error('This world is on the plane already.');
  const c = nycCell();
  const report: PlaneReport = { largestShift: 0, shiftAt: { x: 0, y: 0 }, worstStretch: 0, out: new Map(), cut: 0, buildingsMoved: 0, astride: 0, noAccess: 0, stopsOut: 0, stampsOut: 0, warnings: [] };
  const note = (p: V2, q: V2) => { const s = Math.hypot(q.x - p.x, q.y - p.y); if (s > report.largestShift) { report.largestShift = s; report.shiftAt = { x: p.x, y: p.y }; } };
  const to = (p: V2): V2 => { const q = planePlace(p); note(p, q); return q; };

  // How much the roads stretch, as they were and as they are.
  const before = new Map(d.net.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
  placeRoads(d, to);
  const nodes = new Map(d.net.nodes.map((n) => [n.id, n]));
  for (const s of d.net.segs) {
    const a0 = before.get(s.a)!, b0 = before.get(s.b)!, a1 = nodes.get(s.a)!, b1 = nodes.get(s.b)!, L0 = Math.hypot(b0.x - a0.x, b0.y - a0.y);
    if (L0 >= 100) report.worstStretch = Math.max(report.worstStretch, Math.abs(Math.hypot(b1.x - a1.x, b1.y - a1.y) / L0 - 1));
  }
  for (const b of d.buildings) shift(b, to);
  for (const r of d.routes) r.stops = r.stops.map(to);
  const w = d.world;
  for (const list of [w.terrain, w.hills, w.foliage] as (V2[] | undefined)[]) for (const st of list ?? []) Object.assign(st, to(st));
  for (const l of w.outside ?? []) Object.assign(l, to(l));
  for (const deal of d.growth.deals ?? []) if (deal.at) deal.at = to(deal.at);
  if (w.districts?.list?.length) report.warnings.push(`${w.districts.list.length} districts were left where they were: they are on a grid of the old map.`);
  d.mapRecord = planeRecord();

  cutAtBorders(d, c, report);

  // What can't be cut stays with New York, where it does no harm.
  const outside = (p: V2) => Math.abs(p.x) >= c.half || Math.abs(p.y) >= c.half;
  for (const r of d.routes) for (const s of r.stops) if (outside(s)) report.stopsOut++;
  for (const list of [w.terrain, w.hills, w.foliage] as (V2[] | undefined)[]) for (const st of list ?? []) if (outside(st)) report.stampsOut++;
  return report;
}
