import { MAP_HALF } from '../config';
import type { V2 } from '../net/geometry';
import { terrainVersion, waterDepth } from './water';

/**
 * The world beyond the edge of the map: where ships come in from the sea, freight trains from the rest of the
 * country, and planes from wherever they fly. Each is an outside link, a point just inside the map's edge.
 *
 * Links are data. A map can name its own (setOutsideLinks: a harbour mouth, the rail line to the next city);
 * otherwise they are worked out from the map itself: wherever open water meets the edge of the map there is a
 * sea link, and the middle of every dry edge has a rail link and an air corridor. Nothing here knows the shape
 * of any particular map, so a new one (a coastline drawn from real geography, say) brings its links with it,
 * or gets them from its water.
 */
export type OutsideMode = 'sea' | 'rail' | 'air' | 'road';
export interface OutsideLink { mode: OutsideMode; x: number; y: number; name?: string }

/** How far inside the edge a link sits (m), and the least open water along the edge that makes a sea lane. */
const INSET = 60, SEA_MIN = 300, SEA_DEPTH = 8;

let custom: OutsideLink[] | null = null;
let derived: { at: number; links: OutsideLink[] } | null = null;

/** The links this map names for itself (null: work them out from the map). Saved with the world. */
export function setOutsideLinks(list: OutsideLink[] | null): void {
  custom = list && list.length ? list.map((l) => ({ ...l })) : null;
  routes.clear();
}
export const customOutsideLinks = (): OutsideLink[] | null => custom;

/** Every way in and out of the map. */
export function outsideLinks(): OutsideLink[] {
  if (custom) return custom;
  if (derived?.at !== terrainVersion) derived = { at: terrainVersion, links: derive() };
  return derived.links;
}

export const linksOf = (mode: OutsideMode) => outsideLinks().filter((l) => l.mode === mode);

/** The edges of the map, walked anticlockwise: [start, step direction, inward normal, name]. */
const EDGES: [V2, V2, V2, string][] = [
  [{ x: -MAP_HALF, y: -MAP_HALF }, { x: 1, y: 0 }, { x: 0, y: 1 }, 'south'],
  [{ x: MAP_HALF, y: -MAP_HALF }, { x: 0, y: 1 }, { x: -1, y: 0 }, 'east'],
  [{ x: MAP_HALF, y: MAP_HALF }, { x: -1, y: 0 }, { x: 0, y: -1 }, 'north'],
  [{ x: -MAP_HALF, y: MAP_HALF }, { x: 0, y: -1 }, { x: 1, y: 0 }, 'west'],
];

function derive(): OutsideLink[] {
  const out: OutsideLink[] = [], step = 50, n = Math.round((MAP_HALF * 2) / step);
  for (const [o, d, inward, name] of EDGES) {
    const at = (k: number): V2 => ({ x: o.x + d.x * k * step + inward.x * INSET, y: o.y + d.y * k * step + inward.y * INSET });
    const wet = (k: number) => { const p = at(k); return waterDepth(p.x, p.y) > SEA_DEPTH; };
    // Sea lanes: the middle of every long enough stretch of open water along the edge.
    let run = -1;
    for (let k = 0; k <= n; k++) {
      if (wet(k) && k < n) { if (run < 0) run = k; continue; }
      if (run >= 0 && (k - run) * step >= SEA_MIN) out.push({ mode: 'sea', ...at(Math.round((run + k - 1) / 2)), name: `the ${name} sea lane` });
      run = -1;
    }
    // Rail and air: the dry point nearest the middle of the edge, if it has one.
    for (let j = 0; j <= n / 2; j++) {
      const k = [n / 2 + j, n / 2 - j].find((q) => q >= 0 && q <= n && waterDepth(at(q).x, at(q).y) < -10);
      if (k === undefined) continue;
      const p = at(k);
      out.push({ mode: 'rail', ...p, name: `the main line ${name}` }, { mode: 'air', ...p, name: `the ${name} air corridor` });
      break;
    }
  }
  return out;
}

/** The link of a mode nearest p (within `within` metres), or null. */
export function nearestLink(mode: OutsideMode, p: V2, within = Infinity): OutsideLink | null {
  let best: OutsideLink | null = null, bd = within;
  for (const l of linksOf(mode)) {
    const d = Math.hypot(l.x - p.x, l.y - p.y);
    if (d < bd) { bd = d; best = l; }
  }
  return best;
}

// ------------------------------------------------------------ sea routes

/** Grid the sea routes are found on (m), and how deep water has to be for a ship. */
const CELL = 25, SHIP_DEPTH = 3;
const GN = Math.ceil((MAP_HALF * 2) / CELL);
let wetGrid: { at: number; cells: Uint8Array } | null = null;
const routes = new Map<string, V2[] | null>();
let routesAt = -1;

function grid(): Uint8Array {
  if (wetGrid?.at === terrainVersion) return wetGrid.cells;
  const cells = new Uint8Array(GN * GN);
  for (let j = 0; j < GN; j++) for (let i = 0; i < GN; i++) cells[j * GN + i] = waterDepth(-MAP_HALF + (i + 0.5) * CELL, -MAP_HALF + (j + 0.5) * CELL) > SHIP_DEPTH ? 1 : 0;
  wetGrid = { at: terrainVersion, cells };
  return cells;
}

const cellOf = (p: V2) => [Math.max(0, Math.min(GN - 1, Math.floor((p.x + MAP_HALF) / CELL))), Math.max(0, Math.min(GN - 1, Math.floor((p.y + MAP_HALF) / CELL)))];
const centre = (i: number, j: number): V2 => ({ x: -MAP_HALF + (i + 0.5) * CELL, y: -MAP_HALF + (j + 0.5) * CELL });

/**
 * The way a ship sails from the open sea (the nearest sea link it can reach) to a berth at p, as a few points
 * from the link to the berth; null when the water at p doesn't reach the sea (a lake), or there is no water
 * by p at all. Found over a 25 m grid and pulled straight wherever the water allows.
 */
export function seaRoute(p: V2): V2[] | null {
  if (routesAt !== terrainVersion) { routes.clear(); routesAt = terrainVersion; }
  const key = `${Math.round(p.x / 10)},${Math.round(p.y / 10)}`;
  if (routes.has(key)) return routes.get(key)!;
  const r = findRoute(p);
  routes.set(key, r);
  return r;
}

function findRoute(p: V2): V2[] | null {
  const seas = linksOf('sea');
  if (!seas.length) return null;
  const wet = grid();
  // Start from the nearest open water within 90 m of the berth.
  const [ci, cj] = cellOf(p);
  let start = -1, sd = Infinity;
  const R = Math.ceil(90 / CELL);
  for (let j = cj - R; j <= cj + R; j++) for (let i = ci - R; i <= ci + R; i++) {
    if (i < 0 || j < 0 || i >= GN || j >= GN || !wet[j * GN + i]) continue;
    const c = centre(i, j), d = Math.hypot(c.x - p.x, c.y - p.y);
    if (d < sd && d <= 90) { sd = d; start = j * GN + i; }
  }
  if (start < 0) return null;
  const goal = new Uint8Array(GN * GN);
  for (const l of seas) {
    const [li, lj] = cellOf(l), r = 3;
    for (let j = lj - r; j <= lj + r; j++) for (let i = li - r; i <= li + r; i++) if (i >= 0 && j >= 0 && i < GN && j < GN) goal[j * GN + i] = 1;
  }
  // Breadth first over the water.
  const parent = new Int32Array(GN * GN).fill(-1), queue = new Int32Array(GN * GN);
  let head = 0, tail = 0, found = -1;
  parent[start] = start;
  queue[tail++] = start;
  while (head < tail) {
    const c = queue[head++];
    if (goal[c]) { found = c; break; }
    const i = c % GN, j = (c / GN) | 0;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= GN || nj >= GN) continue;
      const k = nj * GN + ni;
      if (!wet[k] || parent[k] >= 0) continue;
      parent[k] = c;
      queue[tail++] = k;
    }
  }
  if (found < 0) return null;
  const path: V2[] = [];
  for (let c = found; ; c = parent[c]) { path.push(centre(c % GN, (c / GN) | 0)); if (c === start) break; }
  // Pull it straight: from each point, the furthest one still in sight over open water.
  const clear = (a: V2, b: V2) => {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 10);
    for (let k = 1; k < n; k++) if (waterDepth(a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n) <= SHIP_DEPTH) return false;
    return true;
  };
  const out = [path[0]];
  for (let k = 0; k < path.length - 1;) {
    let far = k + 1;
    for (let q = path.length - 1; q > k + 1; q--) if (clear(path[k], path[q])) { far = q; break; }
    out.push(path[far]);
    k = far;
  }
  return out;
}
