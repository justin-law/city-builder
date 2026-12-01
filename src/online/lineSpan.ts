import { straight, type V2 } from '../net/geometry';
import { borderCrossings } from '../world/borderCut';
import { cellAt, cellId, type PlaneCell, type PlanePoint } from '../world/plane';

/**
 * A transit line across cell borders. Each cell runs its own traffic, so a line drawn across a border is kept as one piece per
 * stretch of it in a cell (a "run"), all with the same key (BusRoute.span). Every piece runs end to end and back: from the
 * border, through its own stops, to the next border (or the line's end). Where the line crosses a border there is a stop on
 * both sides at the same point of the plane (a street across the border, or for a subway or railway the crossing itself): the
 * vehicles of one side turn back there, and riders change.
 *
 * Worked out on the plane, where both sides of a border agree.
 */

/** A point of a run: a stop, or (`edge`) where the line crosses a border, which coordinate is the border's there. */
export interface SpanPoint { p: PlanePoint; edge?: 'x' | 'y' }
/** A stretch of a line in one cell. */
export interface SpanRun { cell: PlaneCell; pts: SpanPoint[] }

const same = (a: PlaneCell, b: PlaneCell) => a.row === b.row && a.col === b.col;
const at = (a: V2, b: V2, t: number): V2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/**
 * A line through these stops (on the plane) cut into its runs, in order along the line. Its legs are taken as straight, from
 * stop to stop: where one crosses a border, a run ends and the next begins. A loop's last run, back into the first stop's cell,
 * is the first run's beginning. One run: the line is in one cell.
 */
export function spanRuns(stops: PlanePoint[], shuttle: boolean): SpanRun[] {
  const n = stops.length;
  if (n < 2) return n ? [{ cell: cellAt(stops[0]), pts: [{ p: stops[0] }] }] : [];
  const runs: SpanRun[] = [{ cell: cellAt(stops[0]), pts: [{ p: stops[0] }] }];
  const legs = shuttle ? n - 1 : n;
  for (let k = 0; k < legs; k++) {
    const a = stops[k], b = stops[(k + 1) % n];
    for (const t of borderCrossings(straight(a, b), Math.hypot(b.x - a.x, b.y - a.y))) {
      const p = at(a, b, t), last = runs[runs.length - 1], next = cellAt(at(a, b, Math.min(1, t + 1e-6)));
      if (same(next, last.cell)) continue;
      const edge = next.col !== last.cell.col ? 'x' : 'y';
      last.pts.push({ p, edge });
      runs.push({ cell: next, pts: [{ p, edge }] });
    }
    if (k + 1 < n) runs[runs.length - 1].pts.push({ p: b });
  }
  // (a loop: back where it began, the last run and the first are one)
  if (!shuttle && runs.length > 1) {
    const last = runs.pop()!;
    runs[0].pts = [...last.pts, ...runs[0].pts];
  }
  // (a leg that only clips the corner of a cell: nothing there to stop at)
  return runs.filter((r) => r.pts.some((q) => !q.edge) || Math.hypot(r.pts[0].p.x - r.pts[r.pts.length - 1].p.x, r.pts[0].p.y - r.pts[r.pts.length - 1].p.y) > 50);
}

/** The cells a line through these stops touches, by name, in order along it. */
export function spanCells(stops: PlanePoint[], shuttle: boolean): string[] {
  return [...new Set(spanRuns(stops, shuttle).map((r) => cellId(r.cell)))];
}

/** The key that ties a line's pieces in different cells together. */
export const newSpanKey = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
export const SPAN_KEY = /^[a-z0-9]{6,24}$/;
/** A line in one cell, named in an edit that changes it (it may be about to go across a border): the cell, then its number. */
export const LOCAL_KEY = /^(r-?\d+_c\d+)#(\d+)$/;

/**
 * Where a new stop at p goes in a line through these stops: where it lengthens the trip least (World.editStop does the same in
 * one cell), or for a Line (`shuttle`) beyond either end if that is shorter.
 */
export function insertStop(stops: V2[], p: V2, shuttle: boolean): V2[] {
  const n = stops.length, legs = shuttle ? n - 1 : n, d = (a: V2, b: V2) => Math.hypot(a.x - b.x, a.y - b.y);
  let best = 0, bd = Infinity;
  for (let k = 0; k < legs; k++) { const a = stops[k], b = stops[(k + 1) % n], x = d(a, p) + d(p, b) - d(a, b); if (x < bd) { bd = x; best = k; } }
  if (shuttle && d(p, stops[0]) < bd) return [p, ...stops];
  if (shuttle && d(stops[n - 1], p) < bd) return [...stops, p];
  return [...stops.slice(0, best + 1), p, ...stops.slice(best + 1)];
}

/**
 * A line's pieces (in order along it: span.part) joined up again into the stops its vehicles call at, the border stops between
 * them once each. A loop's last piece runs back into its first.
 */
export function joinRuns(runs: V2[][], loop: boolean): V2[] {
  const out: V2[] = [];
  const near = (a: V2, b: V2) => Math.hypot(a.x - b.x, a.y - b.y) < 1;
  for (const run of runs) for (const p of run) if (!out.length || !near(out[out.length - 1], p)) out.push(p);
  if (loop && out.length > 2 && near(out[0], out[out.length - 1])) out.pop();
  return out;
}
