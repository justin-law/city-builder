import { bez, type Cubic, type V2 } from '../net/geometry';
import { cellAt, cellId, wrapX, type PlaneCell, type PlanePoint } from './plane';
import { setNextBuildingId } from './buildings';
import { RoadNetwork } from '../net/network';
import type { CellPieces } from './nycPlane';
import type { World } from './world';

/**
 * Where a road crosses from one cell to the next. Everything here is worked out on the plane, the one frame in which both sides
 * of a border agree. A cell's frame is the plane shifted and scaled, so a curve's control points carry over as they are: the
 * same Bézier, the same t.
 */

/** A curve's control points on the plane, from a cell's or a window's own metres. */
export function cubicOnPlane(c: Cubic, from: { x: number; y: number; k: number }): Cubic {
  const up = (p: V2): V2 => ({ x: from.x + p.x / from.k, y: from.y + p.y / from.k });
  return { p0: up(c.p0), p1: up(c.p1), p2: up(c.p2), p3: up(c.p3) };
}

/** And down into a cell's own metres, the short way round the Earth. */
export function cubicInCell(c: Cubic, to: PlaneCell): Cubic {
  const down = (p: V2): V2 => ({ x: wrapX(p.x - to.x) * to.k, y: (p.y - to.y) * to.k });
  return { p0: down(c.p0), p1: down(c.p1), p2: down(c.p2), p3: down(c.p3) };
}

const SAMPLES_PER_M = 1 / 40;

/**
 * The places along a curve on the plane where it goes from one cell into another, in order. `planeLength` is near enough
 * its length in plane metres (it only decides how finely to look). A road that clips a corner of a cell for less than the
 * sampling step stays with the cell it is drawn in.
 */
export function borderCrossings(c: Cubic, planeLength: number): number[] {
  const n = Math.max(16, Math.ceil(planeLength * SAMPLES_PER_M)), out: number[] = [];
  let before = cellAt(bez(c, 0) as PlanePoint), t0 = 0;
  for (let i = 1; i <= n; i++) {
    const t1 = i / n, now = cellAt(bez(c, t1) as PlanePoint);
    if (now.row !== before.row || now.col !== before.col) {
      let lo = t0, hi = t1;
      for (let k = 0; k < 40; k++) {
        const m = (lo + hi) / 2, at = cellAt(bez(c, m) as PlanePoint);
        if (at.row === before.row && at.col === before.col) lo = m; else hi = m;
      }
      out.push((lo + hi) / 2);
      before = now;
    }
    t0 = t1;
  }
  return out;
}

/** The cell a point on the plane is in, by name. */
export const cellIdAt = (p: PlanePoint): string => cellId(cellAt(p));

/** What came out of a neighbour into this world (nycPlane.ts), taken in with numbers of its own. Returns how many roads and buildings. */
export function adoptPieces(w: World, p: CellPieces): number {
  if (!p.segs.length && !p.buildings.length) return 0;
  const snap = w.net.snapshot();
  const top = Math.max(0, ...snap.nodes.map((n) => n.id), ...snap.segs.map((s) => s.id)) + 1;
  const net = RoadNetwork.fromSnapshot({
    nodes: [...snap.nodes, ...p.nodes.map((n) => ({ ...n, id: n.id + top }))],
    segs: [...snap.segs, ...p.segs.map((s) => ({ ...s, id: s.id + top, a: s.a + top, b: s.b + top }))],
  });
  net.version = w.net.version + 1;
  w.net = net;
  let topB = 0;
  for (const id of w.buildings.keys()) topB = Math.max(topB, id);
  for (const b of p.buildings) {
    topB++;
    w.buildings.set(topB, { ...b, id: topB, ...(b.access ? { access: { ...b.access, seg: b.access.seg + top } } : {}) });
  }
  setNextBuildingId(topB + 1);
  return p.segs.length + p.buildings.length;
}
