import { MAP_HALF } from '../config';
import type { NetEdit, NetSnapshot } from '../net/network';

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
  /** A view wider than this (metres) is sent only the plain margin round it. */
  wide: 6000,
};

function rect(cx: number, cy: number, hw: number, hh: number): ChunkRect {
  const n = chunkCols(), c = (v: number) => Math.max(0, Math.min(n - 1, Math.floor((v + MAP_HALF) / CHUNK)));
  return { i0: c(cx - hw), i1: c(cx + hw), j0: c(cy - hh), j1: c(cy + hh) };
}

/**
 * Zoomed out past where parking stalls, drive-through lanes, yard trees and the like are drawn (buildingLevel in detail.ts
 * leaves full detail behind by 900 m of half height even at the highest detail setting), a browser asks for its buildings
 * light (view.lite): without those, about a third less to send. Coming back in, the server fills in those near the view.
 * A browser goes light past `from` and back to whole inside `to`, so a camera resting near the line doesn't flip.
 */
export const LIGHT = { from: 1100, to: 900, /** Light buildings this near the view are sent whole again once it is close. */ pad: 300 };

/** A building without what isn't drawn from far off (see LIGHT): its blocks, paving and road access stay, so it looks the same from there. */
export function lighten<B extends { spaces: unknown[]; queue?: unknown[]; trees?: unknown[]; clear?: unknown[] }>(b: B): B & { lite: true } {
  const { queue: _q, trees: _t, clear: _c, ...rest } = b;
  return { ...(rest as B), spaces: [], lite: true };
}

export function interest(view: Box): { want: ChunkRect; keep: ChunkRect } {
  const cx = (view.x0 + view.x1) / 2, cy = (view.y0 + view.y1) / 2;
  const hw = Math.min(INTEREST.cap / 2, (view.x1 - view.x0) / 2), hh = Math.min(INTEREST.cap / 2, (view.y1 - view.y0) / 2);
  // (a view wider than `wide` gets the plain margin, not half its size again: zoomed out, every building in that ring is
  // too small to see, and over New York it was thousands more for nothing)
  const m = Math.max(hw, hh) * 2 > INTEREST.wide ? INTEREST.margin : Math.max(INTEREST.margin, Math.max(hw, hh) / 2);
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
export interface NetDelta extends NetEdit {
  /** Their junction layouts, where those changed (a junction a new road comes to can get signals, or lose them). */
  junctions?: JunctionDelta;
}

/**
 * Every junction's layout as the simulation resolved it, for drawing: node ids, control codes, and x, y, height, angle per
 * signal head. `counts` is the heads of each junction, which a delta needs to find its place in `heads`.
 */
export interface Junctions { nodes: number[]; control: number[]; heads: number[]; counts?: number[] }
/** The junctions changed (each with its heads), in the order of the list, and those gone. New ones go on the end, as the nodes do. */
export interface JunctionDelta { set: { node: number; control: number; heads: number[] }[]; gone: number[] }

/** The changes from one list of junctions to the next, or null if there are none. */
export function junctionDelta(before: Junctions, after: Junctions): JunctionDelta | null {
  const was = new Map<number, number>(), starts: number[] = [], bc = before.counts ?? [], ac = after.counts ?? [];
  let at = 0;
  before.nodes.forEach((n, k) => { was.set(n, k); starts.push(at); at += bc[k]; });
  const d: JunctionDelta = { set: [], gone: [] }, here = new Set<number>();
  at = 0;
  after.nodes.forEach((n, k) => {
    const c = ac[k], o = was.get(n);
    here.add(n);
    let same = o !== undefined && before.control[o] === after.control[k] && bc[o] === c;
    for (let h = 0; same && h < c * 4; h++) same = before.heads[starts[o!] * 4 + h] === after.heads[at * 4 + h];
    if (!same) d.set.push({ node: n, control: after.control[k], heads: after.heads.slice(at * 4, (at + c) * 4) });
    at += c;
  });
  for (const n of before.nodes) if (!here.has(n)) d.gone.push(n);
  return d.set.length || d.gone.length ? d : null;
}

/** The list after a delta: a changed junction keeps its place, a new one goes on the end. */
export function applyJunctionDelta(j: Junctions, d: JunctionDelta): Junctions {
  const gone = new Set(d.gone), set = new Map(d.set.map((r) => [r.node, r]));
  const out: Junctions & { counts: number[] } = { nodes: [], control: [], heads: [], counts: [] };
  const put = (node: number, control: number, heads: ArrayLike<number>, from: number, to: number) => {
    out.nodes.push(node); out.control.push(control); out.counts.push((to - from) / 4);
    for (let h = from; h < to; h++) out.heads.push(heads[h]);
  };
  let at = 0;
  j.nodes.forEach((n, k) => {
    const c = j.counts?.[k] ?? 0, r = set.get(n);
    if (r) { put(n, r.control, r.heads, 0, r.heads.length); set.delete(n); }
    else if (!gone.has(n)) put(n, j.control[k], j.heads, at * 4, (at + c) * 4);
    at += c;
  });
  for (const r of set.values()) put(r.node, r.control, r.heads, 0, r.heads.length);
  return out;
}

/** A check on the junctions, so a browser can tell it has the server's list: their order, their control and how many heads each has. */
export function junctionCheck(j: Junctions): number {
  let h = j.nodes.length;
  j.nodes.forEach((n, k) => { h = (Math.imul(h, 31) + n + j.control[k] * 7 + (j.counts?.[k] ?? 0) * 131) | 0; });
  return h;
}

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
  return segOrderCheck(s.segs.map((g) => g.id), s.segs.length);
}
/** The same check, from the ids of the segments in order. */
export function segOrderCheck(ids: Iterable<number>, count: number): number {
  let h = count;
  for (const id of ids) h = (Math.imul(h, 31) + id) | 0;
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
