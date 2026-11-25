import { cubicLength, split, type Cubic, type V2 } from '../net/geometry';
import { borderCrossings, cubicInCell, cubicOnPlane } from '../world/borderCut';
import { cellAt, cellId, planeToCell, windowToPlane, type PlaneCell, type PlaneWindow } from '../world/plane';
import type { Command } from './commands';

/**
 * An edit as a browser sends it, in its window's metres, turned into what each cell has to do, in that cell's own metres
 * (server/front.ts). Worked out on the plane, where the two sides of a border agree.
 */

/** A command with every place in it passed through `f`. */
export function mapPoints(cmd: Command, f: (p: V2) => V2): Command {
  const cubic = (c: Cubic): Cubic => ({ p0: f(c.p0), p1: f(c.p1), p2: f(c.p2), p3: f(c.p3) });
  switch (cmd.t) {
    case 'road': return { ...cmd, c: cubic(cmd.c), ...(Array.isArray(cmd.then) ? { then: cmd.then.map(cubic) } : {}) };
    case 'connect': return { ...cmd, picks: cmd.picks.map(f) };
    case 'route': return { ...cmd, stops: cmd.stops.map(f) };
    case 'sculpt': case 'plants': return { ...cmd, pts: cmd.pts.map(f) };
    case 'blueprint': return { ...cmd, items: cmd.items.map((c) => mapPoints(c, f)) };
    case 'move': { const p = f(cmd.p), q = f({ x: cmd.p.x + cmd.d.x, y: cmd.p.y + cmd.d.y }); return { ...cmd, p, d: { x: q.x - p.x, y: q.y - p.y } }; }
    case 'bulldoze': return { ...cmd, p: f(cmd.p), ...(Array.isArray(cmd.area) ? { area: cmd.area.map(f) } : {}), ...(cmd.whole && typeof cmd.whole === 'object' && cmd.whole.a && cmd.whole.b ? { whole: { ...cmd.whole, a: f(cmd.whole.a), b: f(cmd.whole.b) } } : {}) };
    default: return 'p' in cmd && cmd.p ? { ...cmd, p: f(cmd.p) } : cmd;
  }
}

/** The places in a command, whichever kind it is. */
export function pointsOf(cmd: Command): V2[] {
  switch (cmd.t) {
    case 'road': return [cmd.c, ...(cmd.then ?? [])].flatMap((c) => [c.p0, c.p3]);
    case 'connect': return cmd.picks;
    case 'route': return cmd.stops;
    case 'sculpt': case 'plants': return cmd.pts;
    case 'blueprint': return cmd.items.flatMap(pointsOf);
    case 'bulldoze': return [cmd.p, ...(Array.isArray(cmd.area) ? cmd.area : [])];
    case 'move': return cmd.d && Number.isFinite(cmd.d.x) && Number.isFinite(cmd.d.y) ? [cmd.p, { x: cmd.p.x + cmd.d.x, y: cmd.p.y + cmd.d.y }] : [cmd.p, { x: NaN, y: NaN }];
    default: return 'p' in cmd && cmd.p ? [cmd.p] : [];
  }
}

/** One cell's share of an edit: the command in its metres, and the ends of road on its border. */
export interface CellEdit { cell: PlaneCell; cmd: Command; ends: V2[] }
export type Routed = { edits: CellEdit[]; atomic: boolean } | { error: string };

/** Shorter than this (the shortest road there is), a piece of a road can't be built by itself on its side of a border. */
const MIN_PIECE = 8;

const finiteP = (p: V2 | undefined): p is V2 => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
const finiteC = (c: Cubic | undefined): c is Cubic => !!c && finiteP(c.p0) && finiteP(c.p1) && finiteP(c.p2) && finiteP(c.p3);

/** A road's stroke, cut at every border into runs lying in one cell each, in order. */
function cutRoad(cmd: Extract<Command, { t: 'road' }>, w: PlaneWindow): CellEdit[] | string {
  const runs: { cell: PlaneCell; curves: Cubic[]; ends: V2[] }[] = [];
  const add = (cell: PlaneCell, c: Cubic) => {
    const last = runs[runs.length - 1];
    if (last && last.cell.row === cell.row && last.cell.col === cell.col) last.curves.push(c); else runs.push({ cell, curves: [c], ends: [] });
  };
  for (const c of [cmd.c, ...(cmd.then ?? [])]) {
    const on = cubicOnPlane(c, w), ts = borderCrossings(on, cubicLength(c) / w.k);
    let rest = on, from = 0;
    for (const t of ts) {
      const [left, right] = split(rest, (t - from) / (1 - from));
      add(cellAt(midOf(left)), left);
      rest = right; from = t;
    }
    add(cellAt(midOf(rest)), rest);
  }
  // Into each cell's own metres, and each run's ends on a border noted: both sides of a border end at the same point of the plane.
  const out: CellEdit[] = [];
  for (let k = 0; k < runs.length; k++) {
    const r = runs[k], curves = r.curves.map((c) => cubicInCell(c, r.cell));
    if (k > 0) r.ends.push(curves[0].p0);
    if (k < runs.length - 1) r.ends.push(curves[curves.length - 1].p3);
    if (runs.length > 1 && curves.reduce((m, c) => m + cubicLength(c), 0) < MIN_PIECE) return 'That road only just crosses a border there: end it a little further on, or a little short of it.';
    const { then: _, ...one } = cmd;
    out.push({ cell: r.cell, ends: r.ends, cmd: { ...one, c: curves[0], ...(curves.length > 1 ? { then: curves.slice(1) } : {}) } });
  }
  return out;
}
const midOf = (c: Cubic): V2 => ({ x: (c.p0.x + 3 * c.p1.x + 3 * c.p2.x + c.p3.x) / 8, y: (c.p0.y + 3 * c.p1.y + 3 * c.p2.y + c.p3.y) / 8 });

/**
 * What each cell has to do for an edit. `named`: the cell a command that names something by its number (a line, a bridge) is
 * about; it says so itself, as a number means nothing without its cell. `atomic`: every piece or none (the sides of a road).
 */
export function routeEdit(cmd: Command, w: PlaneWindow, named: PlaneCell | null): Routed {
  if (!cmd || typeof cmd !== 'object') return { error: 'That did not work.' };
  const inCell = (c: PlaneCell) => (p: V2) => planeToCell(c, windowToPlane(w, p));
  const cellOfPoint = (p: V2) => cellAt(windowToPlane(w, p));
  if (cmd.t === 'road') {
    if (!finiteC(cmd.c) || (cmd.then !== undefined && (!Array.isArray(cmd.then) || !cmd.then.every(finiteC)))) return { error: 'That road could not be built there.' };
    const edits = cutRoad(cmd, w);
    return typeof edits === 'string' ? { error: edits } : { edits, atomic: edits.length > 1 };
  }
  if (cmd.t === 'sculpt' || cmd.t === 'plants') {
    // (a brush's dabs fall each in its own cell: there is no road to keep whole)
    if (!Array.isArray(cmd.pts) || !cmd.pts.every(finiteP)) return { error: 'Nowhere to do that.' };
    const by = new Map<string, { cell: PlaneCell; pts: V2[] }>();
    for (const p of cmd.pts) {
      const c = cellOfPoint(p), e = by.get(cellId(c)) ?? by.set(cellId(c), { cell: c, pts: [] }).get(cellId(c))!;
      e.pts.push(inCell(c)(p));
    }
    return { edits: [...by.values()].map(({ cell, pts }) => ({ cell, ends: [], cmd: { ...cmd, pts } })), atomic: false };
  }
  const pts = pointsOf(cmd);
  if (!pts.every(finiteP)) return { error: 'Nowhere to do that.' };
  const cell = named ?? (pts.length ? cellOfPoint(pts[0]) : null);
  if (!cell) return { error: 'Which part of the world is that for?' };
  if (pts.some((p) => cellId(cellOfPoint(p)) !== cellId(cell))) return { error: cmd.t === 'route' ? 'A line stays on one side of a border for now.' : 'That goes across a border: do it on one side at a time.' };
  return { edits: [{ cell, ends: [], cmd: mapPoints(cmd, inCell(cell)) }], atomic: false };
}
