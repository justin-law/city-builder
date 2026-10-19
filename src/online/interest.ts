import { MAP_HALF } from '../config';
import type { NetSnapshot, RNode, RSeg } from '../net/network';

/**
 * What each player is sent of one big shared world (see docs/ONLINE.md, "Scale"): the server keeps the
 * whole world, and each browser holds the part round where its camera is.
 *
 *  - **Chunks**: the map is cut into 1 km squares. A player is sent the buildings, the road speeds and the
 *    vehicles of the chunks near what they are looking at, and told to forget chunks once they are well
 *    out of sight (a margin either side, so panning back and forth does not resend anything).
 *  - **Road network deltas**: the roads are sent whole once, then as the segments and junctions that
 *    changed, so an edit costs bytes in proportion to the edit, not to the size of the network.
 *  - **Vehicles** are bucketed by place once a tick (VehicleGrid), so finding the ones in a player's view
 *    costs the vehicles there, not every vehicle in the world.
 */
export const CHUNK = 1000;
/** Chunks along each side of the map. */
export const chunkCols = () => Math.ceil((MAP_HALF * 2) / CHUNK);
/** The chunk a point is in (clamped to the map). */
export function chunkOf(x: number, y: number): number {
  const n = chunkCols(), i = Math.max(0, Math.min(n - 1, Math.floor((x + MAP_HALF) / CHUNK))), j = Math.max(0, Math.min(n - 1, Math.floor((y + MAP_HALF) / CHUNK)));
  return j * n + i;
}

export interface Box { x0: number; x1: number; y0: number; y1: number }
/** A rectangle of chunks, inclusive. */
export interface ChunkRect { i0: number; i1: number; j0: number; j1: number }

/** Interest round a view: chunks to send (`want`: the view and a margin) and to keep once sent (`keep`: a wider margin). */
export const INTEREST = {
  /** Margin round the view, at least this many metres or half the view's size. */
  margin: 1500,
  /** Chunks beyond the view by more than this are forgotten. */
  keep: 3500,
  /** No player is sent more than this many metres a side of the world at once (zoomed right out over a big map). */
  cap: 24000,
};

function rect(cx: number, cy: number, hw: number, hh: number): ChunkRect {
  const n = chunkCols(), c = (v: number) => Math.max(0, Math.min(n - 1, Math.floor((v + MAP_HALF) / CHUNK)));
  return { i0: c(cx - hw), i1: c(cx + hw), j0: c(cy - hh), j1: c(cy + hh) };
}

export function interest(view: Box): { want: ChunkRect; keep: ChunkRect } {
  const cx = (view.x0 + view.x1) / 2, cy = (view.y0 + view.y1) / 2;
  const hw = Math.min(INTEREST.cap / 2, (view.x1 - view.x0) / 2), hh = Math.min(INTEREST.cap / 2, (view.y1 - view.y0) / 2);
  const m = Math.max(INTEREST.margin, Math.max(hw, hh) / 2);
  return { want: rect(cx, cy, Math.min(INTEREST.cap / 2, hw + m), Math.min(INTEREST.cap / 2, hh + m)), keep: rect(cx, cy, Math.min(INTEREST.cap / 2 + INTEREST.keep, hw + m + INTEREST.keep), Math.min(INTEREST.cap / 2 + INTEREST.keep, hh + m + INTEREST.keep)) };
}

/** The chunks within `margin` of a box. */
export const chunksNear = (b: Box, margin: number): ChunkRect => rect((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.x1 - b.x0) / 2 + margin, (b.y1 - b.y0) / 2 + margin);
/** The ground a rectangle of chunks covers. */
export const boxOf = (r: ChunkRect): Box => ({ x0: r.i0 * CHUNK - MAP_HALF, x1: (r.i1 + 1) * CHUNK - MAP_HALF, y0: r.j0 * CHUNK - MAP_HALF, y1: (r.j1 + 1) * CHUNK - MAP_HALF });
/** How far a point is from a box (0 inside it). */
export const boxDist = (b: Box, x: number, y: number) => Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y0 - y, 0, y - b.y1));

export const inRect = (r: ChunkRect, chunk: number) => { const n = chunkCols(), i = chunk % n, j = Math.floor(chunk / n); return i >= r.i0 && i <= r.i1 && j >= r.j0 && j <= r.j1; };
export function* chunksIn(r: ChunkRect): Iterable<number> {
  const n = chunkCols();
  for (let j = r.j0; j <= r.j1; j++) for (let i = r.i0; i <= r.i1; i++) yield j * n + i;
}

// ------------------------------------------------------------------ road network deltas

/** What changed in the road network between two revisions: segments and junctions added or changed, and the ids of those gone. */
export interface NetDelta { nodes: RNode[]; segs: RSeg[]; nodesGone: number[]; segsGone: number[] }

/** Each node's and segment's JSON, by id: what a delta is worked out against. */
export interface NetIndex { nodes: Map<number, string>; segs: Map<number, string> }
export function indexSnapshot(s: NetSnapshot): NetIndex {
  return { nodes: new Map(s.nodes.map((n) => [n.id, JSON.stringify(n)])), segs: new Map(s.segs.map((g) => [g.id, JSON.stringify(g)])) };
}

/** The delta from `before` to the snapshot `after` (whose index is `next`). */
export function netDelta(before: NetIndex, after: NetSnapshot, next: NetIndex): NetDelta {
  const d: NetDelta = { nodes: [], segs: [], nodesGone: [], segsGone: [] };
  for (const n of after.nodes) if (before.nodes.get(n.id) !== next.nodes.get(n.id)) d.nodes.push(n);
  for (const s of after.segs) if (before.segs.get(s.id) !== next.segs.get(s.id)) d.segs.push(s);
  for (const id of before.nodes.keys()) if (!next.nodes.has(id)) d.nodesGone.push(id);
  for (const id of before.segs.keys()) if (!next.segs.has(id)) d.segsGone.push(id);
  return d;
}

/**
 * Apply deltas to a snapshot. Order matters (the lane graph, and so the order of the road speeds the
 * server sends, follows the order of the segments): a changed item keeps its place, a new one goes on
 * the end, as in the server's own maps.
 */
export function applyNetDelta(s: NetSnapshot, deltas: NetDelta[]): NetSnapshot {
  const nodes = new Map(s.nodes.map((n) => [n.id, n])), segs = new Map(s.segs.map((g) => [g.id, g]));
  for (const d of deltas) {
    for (const id of d.nodesGone) nodes.delete(id);
    for (const id of d.segsGone) segs.delete(id);
    for (const n of d.nodes) nodes.set(n.id, n);
    for (const g of d.segs) segs.set(g.id, g);
  }
  return { nodes: [...nodes.values()], segs: [...segs.values()] };
}

/** A check on the order and number of segments, so a browser can tell it has the server's network exactly. */
export function netCheck(s: NetSnapshot): number {
  let h = s.segs.length;
  for (const g of s.segs) h = (Math.imul(h, 31) + g.id) | 0;
  return h;
}

// ------------------------------------------------------------------ vehicles by place

/**
 * Every vehicle, bucketed into square cells by where it is, rebuilt once a tick in one pass (a counting
 * sort). Finding the vehicles in a box then touches only the cells over the box.
 */
export class VehicleGrid {
  static readonly CELL = 500;
  private n = 0;
  private cols = 0;
  private start = new Int32Array(0);
  private order = new Int32Array(0);
  private cellOf = new Int32Array(0);

  /** `pos`: four floats a vehicle (x, height, z = -y, heading); a height below -100 means not on the map (parked away). */
  build(pos: Float32Array, n: number): void {
    const C = VehicleGrid.CELL, cols = (this.cols = Math.ceil((MAP_HALF * 2) / C)), cells = cols * cols;
    if (this.start.length !== cells + 1) this.start = new Int32Array(cells + 1);
    if (this.order.length < n) { this.order = new Int32Array(n); this.cellOf = new Int32Array(n); }
    this.n = n;
    const start = this.start.fill(0), cellOf = this.cellOf;
    for (let v = 0; v < n; v++) {
      if (pos[v * 4 + 1] < -100) { cellOf[v] = -1; continue; }
      const i = Math.max(0, Math.min(cols - 1, Math.floor((pos[v * 4] + MAP_HALF) / C))), j = Math.max(0, Math.min(cols - 1, Math.floor((-pos[v * 4 + 2] + MAP_HALF) / C)));
      const c = j * cols + i;
      cellOf[v] = c;
      start[c + 1]++;
    }
    for (let c = 0; c < cells; c++) start[c + 1] += start[c];
    const fill = start.slice(0, cells);
    for (let v = 0; v < n; v++) if (cellOf[v] >= 0) this.order[fill[cellOf[v]]++] = v;
  }

  /** Call fn with the index of every vehicle in the cells over a box. */
  forEachIn(b: Box, fn: (v: number) => void): void {
    const C = VehicleGrid.CELL, cols = this.cols, c = (v: number) => Math.max(0, Math.min(cols - 1, Math.floor((v + MAP_HALF) / C)));
    for (let j = c(b.y0); j <= c(b.y1); j++) {
      const row = j * cols;
      for (let i = c(b.x0); i <= c(b.x1); i++) {
        const k = row + i;
        for (let s = this.start[k], e = this.start[k + 1]; s < e; s++) fn(this.order[s]);
      }
    }
  }

  get size(): number { return this.n; }
}
