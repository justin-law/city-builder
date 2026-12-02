import type { V2 } from '../net/geometry';
import { toLocal } from './geo';
import type { MapRecord } from './maps';
import { cell as planeCell, toCell } from './plane';
import { TILE } from './tiles';
import { noise, WATER_CELL, type WaterSource } from './water';

/**
 * A map's water, from outlines in longitude and latitude: land (anything outside it is sea), with water cut out of it,
 * and islands standing in the water. Tiles are worked out on demand, and the coarse grid in one pass.
 */
export type LonLatRing = [lon: number, lat: number][];
export interface Outlines {
  /** Land: each a closed outline. They may overlap where water is cut between them. */
  land: LonLatRing[];
  /** Water cut out of the land: rivers, lakes and bays as closed outlines. */
  water?: LonLatRing[];
  islands?: LonLatRing[];
  /** Water as lines rather than outlines: each a line of longitude, latitude and half width (in the map's metres). */
  channels?: [lon: number, lat: number, halfWidth: number][][];
  /** Round lakes: longitude, latitude and radius (in the map's metres). */
  lakes?: [lon: number, lat: number, radius: number][];
  /** Is a shore here the sea's (a beach, no woods) rather than a river's or a lake's? Every shore is, by default. */
  beach?: (x: number, y: number) => boolean;
  /**
   * How a longitude and latitude lands on the map, if not by the true local projection round the map's origin
   * (geo.ts). Only for New York (nyc.ts), whose coastline and everything built on it were placed with its own.
   */
  project?: (lon: number, lat: number) => V2;
  /**
   * No wobble on shores or rivers' widths. The wobble is worked out in the map's own metres, so it differs from one map to
   * the next: maps that meet along an edge need the same shore from both sides.
   */
  exact?: boolean;
}

/** Distances are worked out this far from a shore; beyond it, land is -60 and open water +64. */
const REACH = 64, FAR = -60, OPEN = REACH;
/** Edges of the outlines are cut into pieces no longer than this, each nudged a little so the shore is not ruled straight. */
const PIECE = 24, WIGGLE = 14;
/** Size of the buckets that index edges and channel samples by place. */
const BUCKET = 256;

interface Edges {
  /** Edges a -> b, the outline they belong to, and whether they lie inside another outline (a seam, not a shore). */
  ax: Float32Array; ay: Float32Array; bx: Float32Array; by: Float32Array; poly: Uint16Array; seam: Uint8Array;
  count: number; polys: number;
}

interface Geometry {
  land: Edges; water: Edges; islands: Edges;
  /** Channel samples: position and half width. */
  cx: Float32Array; cy: Float32Array; chw: Float32Array;
  lakes: { x: number; y: number; r: number }[];
  /** By bucket: shore edges (land, water, islands) and channel samples near it; edges crossing each horizontal band (for inside tests). */
  near: Map<number, Bucket>;
  bandsLand: Map<number, number[]>; bandsWater: Map<number, number[]>; bandsIslands: Map<number, number[]>;
}
interface Bucket { land: number[]; water: number[]; islands: number[]; ch: number[] }

/** Outlines as plain data, as a generated map's are kept in a file and sent to the browser. */
export type OutlinesData = Omit<Outlines, 'beach' | 'project'>;

type Project = NonNullable<Outlines['project']>;

/** A long sum that can stop for breath: it gives way every so often, and whoever runs it decides whether to take the pause. */
type Sum<T> = Generator<void, T, void>;
const run = <T,>(sum: Sum<T>): T => { let s = sum.next(); while (!s.done) s = sum.next(); return s.value; };

function* edges(src: LonLatRing[], seams: boolean, project: Project, exact = false): Sum<Edges> {
  const ax: number[] = [], ay: number[] = [], bx: number[] = [], by: number[] = [], poly: number[] = [];
  const rings: V2[][] = [];
  src.forEach((ll, k) => {
    const pts = ll.map(([lon, lat]) => project(lon, lat));
    const ring: V2[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / PIECE));
      for (let s = 0; s < n; s++) {
        const x = a.x + ((b.x - a.x) * s) / n, y = a.y + ((b.y - a.y) * s) / n;
        // (a smooth wobble, the same for every outline that passes the same spot, so neighbours stay apart)
        if (exact) ring.push({ x, y });
        else ring.push({ x: x + WIGGLE * (noise(x / 170, y / 170) + 0.5 * noise(x / 60 + 31, y / 60) - 0.75), y: y + WIGGLE * (noise(x / 170 + 57, y / 170) + 0.5 * noise(x / 60, y / 60 + 19) - 0.75) });
      }
    }
    rings.push(ring);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      ax.push(a.x); ay.push(a.y); bx.push(b.x); by.push(b.y); poly.push(k);
    }
  });
  yield;
  const seam = new Uint8Array(ax.length);
  if (seams && rings.length > 1) {
    // An edge inside another outline is where two pieces of land overlap, not a shore.
    // (each ring's edges by band of height: a real coast has tens of thousands, and every edge of every ring asks this)
    const bandsOf = rings.map((ring) => {
      const m = new Map<number, number[]>();
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        for (let k = Math.floor(Math.min(a.y, b.y) / BUCKET); k <= Math.floor(Math.max(a.y, b.y) / BUCKET); k++) (m.get(k) ?? m.set(k, []).get(k)!).push(i);
      }
      return m;
    });
    const inside = (p: V2, k: number) => {
      const ring = rings[k];
      let c = false;
      for (const i of bandsOf[k].get(Math.floor(p.y / BUCKET)) ?? []) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
      }
      return c;
    };
    const boxes = rings.map((r) => ({ x0: Math.min(...r.map((p) => p.x)), x1: Math.max(...r.map((p) => p.x)), y0: Math.min(...r.map((p) => p.y)), y1: Math.max(...r.map((p) => p.y)) }));
    yield;
    for (let e = 0; e < ax.length; e++) {
      if (e % 2000 === 1999) yield;
      const m = { x: (ax[e] + bx[e]) / 2, y: (ay[e] + by[e]) / 2 };
      for (let k = 0; k < rings.length; k++) {
        if (k === poly[e]) continue;
        const b = boxes[k];
        if (m.x < b.x0 || m.x > b.x1 || m.y < b.y0 || m.y > b.y1) continue;
        if (inside(m, k)) { seam[e] = 1; break; }
      }
    }
  }
  return { ax: Float32Array.from(ax), ay: Float32Array.from(ay), bx: Float32Array.from(bx), by: Float32Array.from(by), poly: Uint16Array.from(poly), seam, count: ax.length, polys: rings.length };
}

function channelSamples(channels: NonNullable<Outlines['channels']>, project: Project, exact = false): { x: number[]; y: number[]; hw: number[] } {
  const xs: number[] = [], ys: number[] = [], hws: number[] = [];
  for (const raw of channels) {
    const P = raw.map(([lon, lat, hw]) => { const p = project(lon, lat); return [p.x, p.y, hw] as const; });
    for (let i = 0; i < P.length - 1; i++) {
      const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
      const n = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 6));
      for (let k = 0; k <= n; k++) {
        const t = k / n, t2 = t * t, t3 = t2 * t;
        const cr = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        const x = cr(p0[0], p1[0], p2[0], p3[0]), y = cr(p0[1], p1[1], p2[1], p3[1]);
        xs.push(x); ys.push(y); hws.push((p1[2] + (p2[2] - p1[2]) * t) * (exact ? 1 : 0.9 + 0.2 * noise(x / 90, y / 90)));
      }
    }
  }
  return { x: xs, y: ys, hw: hws };
}

function* geometry(src: Outlines, project: Project, cell: (v: number) => number): Sum<Geometry> {
  const land = yield* edges(src.land, true, project, src.exact), water = yield* edges(src.water ?? [], false, project, src.exact), islands = yield* edges(src.islands ?? [], false, project, src.exact), ch = channelSamples(src.channels ?? [], project, src.exact);
  yield;
  const near = new Map<number, Bucket>();
  const key = (i: number, j: number) => j * 4096 + i;
  const add = (x0: number, y0: number, x1: number, y1: number, put: (b: Bucket) => void) => {
    for (let j = cell(y0); j <= cell(y1); j++) for (let i = cell(x0); i <= cell(x1); i++) {
      const k = key(i, j);
      let b = near.get(k);
      if (!b) near.set(k, (b = { land: [], water: [], islands: [], ch: [] }));
      put(b);
    }
  };
  for (let e = 0; e < land.count; e++) if (!land.seam[e]) add(Math.min(land.ax[e], land.bx[e]) - REACH, Math.min(land.ay[e], land.by[e]) - REACH, Math.max(land.ax[e], land.bx[e]) + REACH, Math.max(land.ay[e], land.by[e]) + REACH, (b) => b.land.push(e));
  yield;
  for (let e = 0; e < water.count; e++) add(Math.min(water.ax[e], water.bx[e]) - REACH, Math.min(water.ay[e], water.by[e]) - REACH, Math.max(water.ax[e], water.bx[e]) + REACH, Math.max(water.ay[e], water.by[e]) + REACH, (b) => b.water.push(e));
  yield;
  for (let e = 0; e < islands.count; e++) add(Math.min(islands.ax[e], islands.bx[e]) - REACH, Math.min(islands.ay[e], islands.by[e]) - REACH, Math.max(islands.ax[e], islands.bx[e]) + REACH, Math.max(islands.ay[e], islands.by[e]) + REACH, (b) => b.islands.push(e));
  yield;
  for (let s = 0; s < ch.x.length; s++) { const r = ch.hw[s] + REACH; add(ch.x[s] - r, ch.y[s] - r, ch.x[s] + r, ch.y[s] + r, (b) => b.ch.push(s)); }
  const bands = (o: Edges) => {
    const m = new Map<number, number[]>();
    for (let e = 0; e < o.count; e++) for (let j = cell(Math.min(o.ay[e], o.by[e])); j <= cell(Math.max(o.ay[e], o.by[e])); j++) (m.get(j) ?? m.set(j, []).get(j)!).push(e);
    return m;
  };
  const lakes = (src.lakes ?? []).map(([lon, lat, r]) => ({ ...project(lon, lat), r }));
  yield;
  const bandsLand = bands(land);
  yield;
  const bandsWater = bands(water);
  yield;
  const bandsIslands = bands(islands);
  yield;
  return { land, water, islands, cx: Float32Array.from(ch.x), cy: Float32Array.from(ch.y), chw: Float32Array.from(ch.hw), lakes, near, bandsLand, bandsWater, bandsIslands };
}

/** Where along a row at height y each outline is crossed: x positions and the outline crossed, sorted by x. */
function crossings(o: Edges, band: number[] | undefined, y: number): { x: number[]; poly: number[] } {
  const hits: [number, number][] = [];
  for (const e of band ?? []) {
    const ay = o.ay[e], by = o.by[e];
    if ((ay <= y) === (by <= y)) continue;
    hits.push([o.ax[e] + ((y - ay) * (o.bx[e] - o.ax[e])) / (by - ay), o.poly[e]]);
  }
  hits.sort((a, b) => a[0] - b[0]);
  return { x: hits.map((h) => h[0]), poly: hits.map((h) => h[1]) };
}

/** How far (px, py) is from the nearest of these edges, REACH at most. (Asked at every point of a shore's tile for every edge near it, so in squares.) */
function nearest(o: Edges, list: number[], px: number, py: number): number {
  let best = REACH * REACH;
  for (let k = 0; k < list.length; k++) {
    const e = list[k], ax = o.ax[e], ay = o.ay[e], dx = o.bx[e] - ax, dy = o.by[e] - ay, qx = px - ax, qy = py - ay, L = dx * dx + dy * dy;
    let t = L > 0 ? (qx * dx + qy * dy) / L : 0;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    const ex = qx - t * dx, ey = qy - t * dy, d = ex * ex + ey * ey;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/** A map's water from its outlines. The outlines are worked out once, here; keep what comes back. */
export function waterFromOutlines(map: Pick<MapRecord, 'half' | 'origin' | 'scale' | 'cell'>, src: Outlines): WaterSource {
  return run(waterSum(map, src));
}

/** The same, a few milliseconds at a time between frames: a real coast takes a good part of a second, more on a phone. */
export function waterFromOutlinesLater(map: Pick<MapRecord, 'half' | 'origin' | 'scale' | 'cell'>, src: Outlines, budgetMs = 6): Promise<WaterSource> {
  const sum = waterSum(map, src);
  return new Promise((resolve) => {
    const go = () => {
      const t0 = performance.now();
      for (;;) {
        const s = sum.next();
        if (s.done) { resolve(s.value); return; }
        if (performance.now() - t0 > budgetMs) break;
      }
      setTimeout(go, 16);
    };
    go();
  });
}

function* waterSum(map: Pick<MapRecord, 'half' | 'origin' | 'scale' | 'cell'>, src: Outlines): Sum<WaterSource> {
  const on = map.cell && planeCell(map.cell.row, map.cell.col);
  const project = src.project ?? (on ? (lon, lat) => toCell(on, { lat, lon }) : (lon, lat) => toLocal(map.origin, { lat, lon }, map.scale));
  const half = map.half;
  const cell = (v: number) => Math.floor((v + half * 2) / BUCKET); // (offset so cells off the map's edge stay positive)
  const g = yield* geometry(src, project, cell);

  /**
   * The water field over nx by ny points from (x0, y0), `step` metres apart, row by row: the depth below
   * the open sea, the channels and the lakes, with the islands standing in them.
   */
  function sample(x0: number, y0: number, step: number, nx: number, ny: number, out: Float32Array): void {
    const parityL = new Uint8Array(g.land.polys), parityW = new Uint8Array(g.water.polys), parityI = new Uint8Array(g.islands.polys);
    for (let r = 0; r < ny; r++) {
      const y = y0 + r * step, band = cell(y);
      const cl = crossings(g.land, g.bandsLand.get(band), y), cw = crossings(g.water, g.bandsWater.get(band), y), ci = crossings(g.islands, g.bandsIslands.get(band), y);
      parityL.fill(0); parityW.fill(0); parityI.fill(0);
      let inL = 0, inW = 0, inI = 0, kl = 0, kw = 0, ki = 0;
      for (let c = 0; c < nx; c++) {
        const x = x0 + c * step;
        while (kl < cl.x.length && cl.x[kl] < x) { const p = cl.poly[kl++]; parityL[p] ^= 1; inL += parityL[p] ? 1 : -1; }
        while (kw < cw.x.length && cw.x[kw] < x) { const p = cw.poly[kw++]; parityW[p] ^= 1; inW += parityW[p] ? 1 : -1; }
        while (ki < ci.x.length && ci.x[ki] < x) { const p = ci.poly[ki++]; parityI[p] ^= 1; inI += parityI[p] ? 1 : -1; }
        const b = g.near.get(band * 4096 + cell(x));
        // The sea: how far from the nearest shore, on the land side or the water side.
        const d = b ? nearest(g.land, b.land, x, y) : REACH;
        let v = inL > 0 ? -d : d;
        // Outlines of water, cut out of the land.
        if (g.water.count) {
          const dw = b ? nearest(g.water, b.water, x, y) : REACH;
          v = Math.max(v, inW > 0 ? dw : -dw);
        }
        // Channels and lakes: water wherever they reach, whatever the land.
        if (b) for (const s of b.ch) {
          const more = g.chw[s] - v, dx = x - g.cx[s], dy = y - g.cy[s];
          if (more > 0 && dx * dx + dy * dy < more * more) v = g.chw[s] - Math.sqrt(dx * dx + dy * dy); // (only where it reaches further than what is there)
        }
        for (const l of g.lakes) {
          const dl = Math.hypot(x - l.x, y - l.y);
          if (dl < l.r + REACH * 2) v = Math.max(v, l.r * (0.8 + 0.35 * noise(x / 70 + l.x, y / 70)) - dl);
        }
        // Islands stand in whatever water there is.
        if (b && b.islands.length) {
          const di = nearest(g.islands, b.islands, x, y);
          v = Math.min(v, inI > 0 ? -di : di);
        } else if (inI > 0) v = Math.min(v, -REACH);
        out[r * nx + c] = Math.max(FAR, Math.min(OPEN, v));
      }
    }
  }

  /** A square patch, or one number if it has no shore, channel, island or lake near it: then it is all land or all open water. */
  function patch(x0: number, y0: number, step: number, nx: number, ny: number): Float32Array | number {
    const w = nx * step, h = ny * step;
    let busy = g.lakes.some((l) => l.x + l.r + REACH * 2 > x0 && l.x - l.r - REACH * 2 < x0 + w && l.y + l.r + REACH * 2 > y0 && l.y - l.r - REACH * 2 < y0 + h);
    for (let j = cell(y0); j <= cell(y0 + h) && !busy; j++) for (let i = cell(x0); i <= cell(x0 + w) && !busy; i++) {
      const b = g.near.get(j * 4096 + i);
      if (b && (b.land.length || b.water.length || b.islands.length || b.ch.length)) busy = true;
    }
    if (!busy) {
      const one = new Float32Array(1);
      sample(x0 + w / 2, y0 + h / 2, 1, 1, 1, one);
      return one[0];
    }
    const out = new Float32Array(nx * ny);
    sample(x0, y0, step, nx, ny, out);
    return out;
  }

  return {
    patch,
    tile: (tx, ty) => patch(-half + tx * TILE * WATER_CELL, -half + ty * TILE * WATER_CELL, WATER_CELL, TILE, TILE),
    grid(x0, y0, step, nx, ny) {
      const out = new Float32Array(nx * ny);
      sample(x0, y0, step, nx, ny, out);
      return out;
    },
    beach: src.beach ?? (() => true),
  };
}
