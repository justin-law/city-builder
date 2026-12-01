import { cubicLength, split, type Cubic, type V2 } from '../net/geometry';
import { borderCrossings, cubicInCell, cubicOnPlane } from '../world/borderCut';
import { cellAt, cellId, cellNamed, planeToCell, windowToPlane, type PlaneCell, type PlaneWindow } from '../world/plane';
import type { Command, RouteAcross } from './commands';
import { LOCAL_KEY, newSpanKey, SPAN_KEY, spanRuns } from './lineSpan';
import type { RoadNetwork, RSeg } from '../net/network';
import { hasAccess } from '../net/roadTypes';
import { centreOf, type Building } from '../world/buildings';
import { zoneable } from '../world/zoning';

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

/**
 * The commands that name a road or building by a tap near it (zoning goes to the road within 30 m): sent with the cell of what was tapped
 * (tapCell), they go to that cell even when the tap itself is just over its border. They used to go to the cell under the pointer, which
 * found the road nearest there instead, often someone else's, and refused it: docs/permissions-audit.md 8.
 */
export const TAP_SLACK_CMDS: ReadonlySet<Command['t']> = new Set(['zone', 'bulldoze', 'lanes', 'oneway', 'subdivide', 'rename']);
/** How far (a cell's metres) over its border such a tap may be. */
export const TAP_SLACK = 40;
const nearCell = (c: PlaneCell, p: V2, m: number) => m > 0 && Math.abs(p.x) <= c.half + m && Math.abs(p.y) <= c.half + m;

/**
 * The cell (its name) of what a tap command is about, if it isn't the cell under the tap: the road or building the server will pick, worked
 * out the same way in the browser's window (in its metres). Undefined where they are the same cell, or nothing is there.
 */
export function tapCell(w: { net: RoadNetwork; buildingAt(p: V2): Building | null }, cmd: Command, cellNameAt: (p: V2) => string): string | undefined {
  if (!TAP_SLACK_CMDS.has(cmd.t) || !('p' in cmd) || !finiteP(cmd.p)) return undefined;
  if (cmd.t === 'bulldoze' && (cmd.under || Array.isArray(cmd.area))) return undefined;
  const p = cmd.p, net = w.net, mid = (s: RSeg | undefined) => (s ? net.pointAt(s, 0.5) : null);
  let at: V2 | null = null;
  switch (cmd.t) {
    case 'zone': at = mid(net.nearestSeg(p, 30, zoneable)?.seg); break;
    case 'lanes': case 'oneway': at = mid(net.nearestSeg(p, 6)?.seg); break;
    case 'subdivide': at = mid(net.nearestSeg(p, 6, hasAccess)?.seg); break;
    case 'rename': { const b = w.buildingAt(p); at = b ? centreOf(b) : null; break; }
    case 'bulldoze': { const b = w.buildingAt(p); at = b ? centreOf(b) : mid(net.nearestSeg(p, 4, (s) => !s.tunnel)?.seg); break; }
  }
  if (!at) return undefined;
  const there = cellNameAt(at);
  return there !== cellNameAt(p) ? there : undefined;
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
  if (cmd.t === 'route') return routeLine(cmd, w);
  const pts = pointsOf(cmd);
  if (!pts.every(finiteP)) return { error: 'Nowhere to do that.' };
  const cell = named ?? (pts.length ? cellOfPoint(pts[0]) : null);
  if (!cell) return { error: 'Which part of the world is that for?' };
  // (a tap on a road or building near a border may land a few metres over it: the browser names the cell of what was tapped, see tapCell)
  const slack = named && TAP_SLACK_CMDS.has(cmd.t) ? TAP_SLACK : 0;
  if (pts.some((p) => cellId(cellOfPoint(p)) !== cellId(cell) && !nearCell(cell, inCell(cell)(p), slack))) return { error: 'That goes across a border: do it on one side at a time.' };
  return { edits: [{ cell, ends: [], cmd: mapPoints(cmd, inCell(cell)) }], atomic: false };
}

type RouteCmd = Extract<Command, { t: 'route' }>;

/**
 * A line, cut up by cell (lineSpan.ts). In one cell, and new, it goes there as it is. Across a border, each cell it goes through is
 * given its runs, all under one key; an edit of a line (`relink`) goes to the cells it was in too, which drop their pieces of it.
 * Every piece or none. What a browser sends of the front's own fields (runs, span, drop) is never passed on.
 */
function routeLine(cmd: RouteCmd, w: PlaneWindow, newKey = newSpanKey): Routed {
  const stops = Array.isArray(cmd.stops) ? cmd.stops : null;
  if (!stops || stops.length > 24 || !stops.every(finiteP)) return { error: 'A line has 24 stops at most.' };
  const relink = typeof cmd.relink === 'string' && (SPAN_KEY.test(cmd.relink) || LOCAL_KEY.test(cmd.relink)) ? cmd.relink : undefined;
  const rail = !!cmd.rail, shuttle = !!cmd.shuttle && !rail;
  const base: RouteCmd = { t: 'route', stops: [], ...(rail ? { rail: true, metro: true } : cmd.metro ? { metro: true } : cmd.tram ? { tram: true } : {}), ...(shuttle ? { shuttle: true } : {}) };
  const label = relink && cmd.label && typeof cmd.label.name === 'string' && typeof cmd.label.color === 'string' ? { label: { name: cmd.label.name.slice(0, 40), color: cmd.label.color.slice(0, 16) } } : {};
  const toPlane = (p: V2) => windowToPlane(w, p), inCell = (c: PlaneCell) => (p: V2) => planeToCell(c, toPlane(p));
  if (!relink && stops.length < 2) return { edits: [{ cell: cellAt(toPlane(stops[0] ?? { x: 0, y: 0 })), ends: [], cmd: { ...base, stops } }], atomic: false };
  const runs = stops.length >= 2 ? spanRuns(stops.map(toPlane), shuttle) : [];
  if (!relink && runs.length <= 1) { const c = cellAt(toPlane(stops[0])); return { edits: [{ cell: c, ends: [], cmd: { ...base, stops: stops.map(inCell(c)) } }], atomic: false }; }
  // (the cells the line was in: a line of one cell says which; a line across borders, from where its stops were)
  const local = relink ? LOCAL_KEY.exec(relink) : null;
  const was = relink && !local && Array.isArray(cmd.was) && cmd.was.length >= 2 && cmd.was.length <= 24 && cmd.was.every(finiteP) ? cmd.was : [];
  const old: PlaneCell[] = local ? [cellNamed(local[1])].filter((c): c is PlaneCell => !!c) : spanRuns(was.map(toPlane), !!cmd.wasShuttle && !rail).map((r) => r.cell);
  const drop = (c: PlaneCell): RouteAcross['drop'] | undefined => (!relink ? undefined : local ? (local[1] === cellId(c) ? { id: Number(local[2]) } : undefined) : { key: relink });
  const by = new Map<string, CellEdit>();
  const edit = (c: PlaneCell): CellEdit => {
    const id = cellId(c), had = by.get(id);
    if (had) return had;
    const d = drop(c), e: CellEdit = { cell: c, ends: [], cmd: { ...base, ...label, ...(d ? { drop: d } : {}) } };
    by.set(id, e);
    return e;
  };
  if (runs.length === 1) {
    // (back in one cell: an ordinary line there)
    const c = runs[0].cell, e = edit(c);
    e.cmd = { ...e.cmd, stops: stops.map(inCell(c)) } as RouteCmd;
  } else if (runs.length > 1) {
    const key = relink && !local ? relink : newKey();
    // (the cell of the first stop first: it names the line, and the others take its name)
    edit(cellAt(toPlane(stops[0])));
    runs.forEach((r, part) => {
      const e = edit(r.cell), c = e.cmd as RouteCmd, put = inCell(r.cell);
      const run = { stops: r.pts.map((q) => planeToCell(r.cell, q.p)), edges: r.pts.map((q) => q.edge ?? null), part };
      e.cmd = { ...c, runs: [...(c.runs ?? []), run], span: { key, parts: runs.length, ...(shuttle ? { shuttle: true } : {}), stops: stops.map(put) } };
    });
  }
  for (const c of old) edit(c);
  const edits = [...by.values()].filter((e) => (e.cmd as RouteCmd).runs?.length || (e.cmd as RouteCmd).stops.length || (e.cmd as RouteCmd).drop);
  if (!edits.length) return { error: 'That line is not there any more.' };
  return { edits, atomic: edits.length > 1 };
}
