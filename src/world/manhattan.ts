import { cubicLength, straight, tangent, type Cubic, type V2 } from '../net/geometry';
import type { RSeg } from '../net/network';
import type { RoadTypeId } from '../net/roadTypes';
import { indexNet } from '../net/shape';
import { APARTMENT_FORMS, blocked, centreOf, forceNextStyle, planBuilding, TOWER_FORMS, type Building, type BuildingKind } from './buildings';
import { addFoliage } from './foliage';
import { deepLot, frontageOf, GAP_EDGE, widestFit } from './infill';
import { fromLonLat, LAND } from './nyc';
import { setStyleKeepOut, worldRegion } from './regions';
import { buildNycTransit } from './nycTransit';
import { waterDepth } from './water';
import type { World } from './world';
import { setZone, zoneable, type ZoneId } from './zoning';

/**
 * Manhattan, on the New York map: the island's streets as they are, laid out on the map's 0.8 scale.
 *
 * Most of the island is the Commissioners' grid of 1811: numbered streets 80 m apart (64 m in the game) running
 * across the island, and avenues 150 to 300 m apart running up it, the whole grid turned 29 degrees east of true
 * north as the island is. Everything here is placed in the grid's own frame (see `at`): `v`, real metres across
 * from Fifth Avenue towards the East River, and `n`, the street number (Houston Street is about -0.5, Chambers
 * -19, the Battery -34; 220th Street is the top of the island).
 *
 * Below 14th Street the grid gives way: Greenwich Village has its own, square to true north; SoHo, Tribeca,
 * Chinatown and the Lower East Side a finer grid between Houston and Chambers; the Financial District a finer
 * one still. Broadway runs the length of the island on its old line, crossing the grid at the squares (Union,
 * Madison, Herald, Times, Columbus Circle, Lincoln, Sherman). Along the shore a ring road (West Street, Riverside
 * Drive, the East Side's York and East End Avenues and South Street) takes every street's end, and outside it the
 * highways (the FDR Drive and Harlem River Drive, the Henry Hudson Parkway) run along the water. Central Park
 * fills 59th to 110th Street between Fifth Avenue and Central Park West, crossed by its four transverse roads.
 */

/**
 * World.manhattanDesign of a New York built with this Manhattan (buildNYC with fullManhattan, see region.ts). Not
 * 1: that was this Manhattan when it was every New York's (2026-10-16 to 10-18), and a world saved with it then
 * gets the first Manhattan back (restoreFirstManhattan); one built with it on purpose keeps it.
 */
export const MANHATTAN_FULL = 3;

// ------------------------------------------------------------------ the grid's frame

/** The map's scale (game metres per real metre: see nyc.ts). */
const R = 0.8;
const BEARING = (29 * Math.PI) / 180;
/** Up the avenues, and across the streets towards the East River (unit vectors in the game's x east, y north). */
const UP = { x: Math.sin(BEARING), y: Math.cos(BEARING) }, ACROSS = { x: Math.cos(BEARING), y: -Math.sin(BEARING) };
/** Fifth Avenue and 59th Street (Grand Army Plaza), and real metres from one numbered street to the next. */
const ORIGIN = fromLonLat(-73.9733, 40.7645);
const STREET = 80.3;

/** The point `v` real metres across from Fifth Avenue (east positive) on street number `n` (fractions between). */
export function at(v: number, n: number): V2 {
  const u = (n - 59) * STREET;
  return { x: ORIGIN.x + R * (u * UP.x + v * ACROSS.x), y: ORIGIN.y + R * (u * UP.y + v * ACROSS.y) };
}
/** And back: where p is in the grid's frame. */
export function frameOf(p: V2): { v: number; n: number } {
  const dx = (p.x - ORIGIN.x) / R, dy = (p.y - ORIGIN.y) / R;
  return { v: dx * ACROSS.x + dy * ACROSS.y, n: 59 + (dx * UP.x + dy * UP.y) / STREET };
}
const ll = (lon: number, lat: number): V2 => fromLonLat(lon, lat);

// ------------------------------------------------------------------ the island

let island: V2[] | null = null;
/** Manhattan's outline as nyc.ts draws it (before the shore's wobble), in game metres. */
export const islandOutline = (): V2[] => (island ??= LAND.manhattan.map(([lon, lat]) => fromLonLat(lon, lat)));

export function inside(p: V2, ring: V2[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
/** Is p on Manhattan (its outline as drawn)? */
export const onManhattan = (p: V2): boolean => inside(p, islandOutline());
// (in New York State, Manhattan keeps the styles it was designed with: the US Northeast's later ones keep off it, see regions.ts)
setStyleKeepOut((p) => worldRegion().division === 'US-NY' && onManhattan(p));

/**
 * A ring inside the island's shore, `inset(n, west)` metres in from the water all the way round (n the street
 * number there, west for the Hudson side): found by stepping in from the outline until the water is that far
 * away, then smoothed. Points about 25 m apart.
 */
function insetRing(inset: (n: number, west: boolean) => number): V2[] {
  const out = islandOutline(), raw: V2[] = [], west: boolean[] = [];
  // (the outline runs up the Hudson side first: its first twenty points; then down the Harlem and East Rivers)
  out.forEach((a, i) => {
    const b = out[(i + 1) % out.length], k = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 25));
    for (let s = 0; s < k; s++) { raw.push({ x: a.x + ((b.x - a.x) * s) / k, y: a.y + ((b.y - a.y) * s) / k }); west.push(i < 19); }
  });
  let area = 0;
  for (let i = 0; i < out.length; i++) { const a = out[i], b = out[(i + 1) % out.length]; area += a.x * b.y - b.x * a.y; }
  const turn = area > 0 ? 1 : -1, N = raw.length;
  // The direction inland at each point, smoothed over its neighbours.
  const normals = raw.map((_, i) => {
    let tx = 0, ty = 0;
    for (let k = -6; k <= 6; k++) { const a = raw[(i + k - 1 + 2 * N) % N], b = raw[(i + k + 1 + 2 * N) % N]; tx += b.x - a.x; ty += b.y - a.y; }
    const l = Math.hypot(tx, ty) || 1;
    return { x: (-ty / l) * turn, y: (tx / l) * turn };
  });
  let pts = raw.map((p, i) => {
    const d = inset(frameOf(p).n, west[i]), nm = normals[i], near = Math.min(d, 54);
    let s = 0;
    while (s < 600 && waterDepth(p.x + nm.x * s, p.y + nm.y * s) > -near) s += 3;
    s += Math.max(0, d - near);
    return { x: p.x + nm.x * s, y: p.y + nm.y * s };
  });
  for (let pass = 0; pass < 6; pass++) pts = pts.map((p, i) => { const a = pts[(i - 1 + N) % N], b = pts[(i + 1) % N]; return { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 }; });
  return pts;
}

/** How far in from the water the shore road runs: West Street at the Hudson's edge, Riverside Drive behind its park, York and East End Avenues and South Street on the east. */
const SHORE_ROAD = (n: number, west: boolean) => (n < -32 ? 90 : !west ? 56 : n < 57 ? 44 : n < 74 ? 44 + ((n - 57) / 17) * 66 : 110);
/** ...and the highways, between it and the water (none along the west side below 60th Street, where West Street is the road). */
const HIGHWAY = 21;

let rings: { road: V2[]; west: boolean[] } | null = null;
function shoreRing(): { road: V2[]; west: boolean[] } {
  if (rings) return rings;
  const road = insetRing(SHORE_ROAD);
  // Which side each point is on, for the road's name and kind (west: the Hudson side, above the Battery and below Inwood's tip).
  const west = road.map((p) => { const f = frameOf(p), c = frameOf(at(0, f.n)); return f.v < c.v + westLine(f.n); });
  return (rings = { road, west });
}
/** Roughly the middle of the island at street n (in v): which side of it is the Hudson's. */
const westLine = (n: number) => (n < 0 ? 300 : n < 110 ? -200 : n < 150 ? -900 : -1700);

// ------------------------------------------------------------------ cutting lines to the island

/** Where the line a-b crosses the closed ring, as fractions along a-b, in order. */
function crossings(a: V2, b: V2, ring: V2[]): number[] {
  const ts: number[] = [], dx = b.x - a.x, dy = b.y - a.y;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length], ex = q.x - p.x, ey = q.y - p.y, den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((p.x - a.x) * ey - (p.y - a.y) * ex) / den, s = ((p.x - a.x) * dy - (p.y - a.y) * dx) / den;
    if (t >= 0 && t <= 1 && s >= 0 && s < 1) ts.push(t);
  }
  return ts.sort((x, y) => x - y);
}

/** The pieces of the line a-b inside the ring (as [t0, t1] fractions), at least `min` metres long. */
function insideRing(a: V2, b: V2, ring: V2[], min = 30): [number, number][] {
  const ts = [0, ...crossings(a, b, ring), 1], L = Math.hypot(b.x - a.x, b.y - a.y), out: [number, number][] = [];
  for (let k = 0; k < ts.length - 1; k++) {
    const m = (ts[k] + ts[k + 1]) / 2;
    if ((ts[k + 1] - ts[k]) * L >= min && inside({ x: a.x + (b.x - a.x) * m, y: a.y + (b.y - a.y) * m }, ring)) out.push([ts[k], ts[k + 1]]);
  }
  return out;
}

/** Cut [t0, t1] pieces further where `keep` (tested along the line) says no, so roads stop at the edge of a park or another grid. */
function keepWhere(a: V2, b: V2, pieces: [number, number][], keep: (p: V2) => boolean, min = 30): [number, number][] {
  const L = Math.hypot(b.x - a.x, b.y - a.y), out: [number, number][] = [];
  for (const [t0, t1] of pieces) {
    const n = Math.max(1, Math.ceil(((t1 - t0) * L) / 2));
    let s: number | null = null, last = t0;
    for (let k = 0; k <= n; k++) {
      const t = t0 + ((t1 - t0) * k) / n, ok = keep({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      if (ok && s === null) s = t;
      if (!ok && s !== null) { if ((last - s) * L >= min) out.push([s, last]); s = null; }
      if (ok) last = t;
    }
    if (s !== null && (t1 - s) * L >= min) out.push([s, t1]);
  }
  return out;
}

// ------------------------------------------------------------------ what goes where

/** Parks, as rectangles in the grid's frame [v0, v1, n0, n1]: no streets cross them (except as listed) and nothing is built on them. */
export const PARKS: { name: string; v0: number; v1: number; n0: number; n1: number }[] = [
  { name: 'Central Park', v0: -850, v1: 0, n0: 59, n1: 110 },
  { name: 'Washington Square Park', v0: -200, v1: 40, n0: 4.6, n1: 6.6 },
  { name: 'Union Square', v0: 205, v1: 300, n0: 14, n1: 17 },
  { name: 'Madison Square Park', v0: 0, v1: 150, n0: 23, n1: 26 },
  { name: 'Bryant Park', v0: -300, v1: 0, n0: 40, n1: 42 },
  { name: 'Tompkins Square Park', v0: 1250, v1: 1450, n0: 7, n1: 10 },
  { name: 'Stuyvesant Square', v0: 620, v1: 830, n0: 15, n1: 17 },
  { name: 'Gramercy Park', v0: 300, v1: 450, n0: 20, n1: 21 },
  { name: 'Morningside Park', v0: -1300, v1: -1050, n0: 110, n1: 123 },
  { name: 'Marcus Garvey Park', v0: 0, v1: 150, n0: 120, n1: 124 },
  { name: 'Highbridge Park', v0: -1350, v1: -1000, n0: 155, n1: 200 },
  { name: 'Fort Tryon Park', v0: -2700, v1: -2050, n0: 190, n1: 200 },
  { name: 'Inwood Hill Park', v0: -2700, v1: -2050, n0: 203, n1: 225 },
  { name: 'City Hall Park', v0: 262, v1: 420, n0: -21.5, n1: -19 },
];
export const parkAt = (p: V2) => parkIn(frameOf(p));
/** The park at a point given in the grid's frame. */
const parkIn = (f: { v: number; n: number }) => PARKS.find((k) => f.v > k.v0 && f.v < k.v1 && f.n > k.n0 && f.n < k.n1) ?? null;

/**
 * School campuses: superblocks where a side street (two, for a high school) is left out between two avenues, so
 * a school has room (a city block is only 64 m deep). Laid out over the residential neighbourhoods: the Upper
 * East and West Sides, Harlem, Chelsea, Murray Hill and the East Village. [v0, v1] the avenues either side,
 * n the street the school faces, and the streets after it that are left out.
 */
export interface Campus { v0: number; v1: number; n: number; skip: number; kind: 'primary' | 'school' }
let campusList: Campus[] | null = null;
export function campuses(): Campus[] {
  if (campusList) return campusList;
  const bands: { n0: number; n1: number; gaps: [number, number][] }[] = [
    { n0: 62, n1: 106, gaps: [[150, 300], [450, 620], [620, 830], [830, 1040], [1040, 1250]] },
    { n0: 62, n1: 106, gaps: [[-1350, -1100], [-1100, -850]] },
    { n0: 112, n1: 150, gaps: [[-850, -590], [-590, -300], [-300, 0], [450, 620], [620, 830], [830, 1040]] },
    { n0: 15, n1: 29, gaps: [[-1350, -1100], [-1100, -850], [450, 620], [620, 830], [830, 1040]] },
    { n0: 2, n1: 13, gaps: [[620, 830], [830, 1040]] },
  ];
  const out: Campus[] = [];
  let g = 0;
  for (const b of bands) {
    for (let n = b.n0; n + 3 <= b.n1; n += 4) {
      const [v0, v1] = b.gaps[g++ % b.gaps.length], kind = out.length % 2 === 0 ? 'primary' : 'school', skip = kind === 'school' ? 2 : 1;
      // (not where a wide street, a park or Broadway would be cut)
      let clear = true;
      for (let k = 1; k <= skip; k++) if (CROSSTOWN.has(n + k)) clear = false;
      for (let k = 0; k <= skip + 1; k++) for (const v of [v0 + 20, (v0 + v1) / 2, v1 - 20]) if (parkAt(at(v, n + k))) clear = false;
      const bv = broadwayAt(n + 1);
      if (bv > v0 - 30 && bv < v1 + 30) clear = false;
      if (clear) out.push({ v0, v1, n, skip, kind });
    }
  }
  return (campusList = out);
}
/** Is the point (in the grid's frame) on a street a campus leaves out? */
const inCampus = (f: { v: number; n: number }) => campuses().some((c) => f.v > c.v0 + 3 && f.v < c.v1 - 3 && f.n > c.n + 0.5 && f.n < c.n + c.skip + 0.5);
/** Where Broadway is across (v) at street n. */
export function broadwayAt(n: number): number {
  const pts = BROADWAY_POINTS;
  for (let i = 0; i < pts.length - 1; i++) { const [va, na] = pts[i], [vb, nb] = pts[i + 1]; if (n >= na && n <= nb) return va + ((vb - va) * (n - na)) / (nb - na); }
  return 1e9;
}

interface Avenue { name: string; v: number; n0: number; n1: number; dir: -1 | 0 | 1; lanes: number; type?: RoadTypeId }
/**
 * The avenues, west to east: where each runs across (v), from which street to which, and which way (1 uptown,
 * -1 downtown, 0 both). Several change name where they pass a park or cross 59th or 110th Street; each name is
 * its own piece here.
 */
export const AVENUES: Avenue[] = [
  { name: 'Twelfth Avenue', v: -1950, n0: 14, n1: 59, dir: 0, lanes: 2 },
  { name: 'Eleventh Avenue', v: -1650, n0: 14, n1: 59, dir: 0, lanes: 2 },
  { name: 'West End Avenue', v: -1650, n0: 59, n1: 107, dir: 0, lanes: 1 },
  { name: 'Tenth Avenue', v: -1350, n0: 14, n1: 59, dir: 1, lanes: 2 },
  { name: 'Amsterdam Avenue', v: -1350, n0: 59, n1: 193, dir: 1, lanes: 2 },
  { name: 'Ninth Avenue', v: -1100, n0: 14, n1: 59, dir: -1, lanes: 2 },
  { name: 'Columbus Avenue', v: -1100, n0: 59, n1: 110, dir: -1, lanes: 2 },
  { name: 'Eighth Avenue', v: -850, n0: 14, n1: 59, dir: 1, lanes: 2 },
  { name: 'Central Park West', v: -850, n0: 59, n1: 110, dir: 0, lanes: 1 },
  { name: 'Frederick Douglass Boulevard', v: -850, n0: 110, n1: 155, dir: 0, lanes: 2 },
  { name: 'Seventh Avenue', v: -590, n0: 8, n1: 59, dir: -1, lanes: 2 },
  { name: 'Adam Clayton Powell Jr. Boulevard', v: -590, n0: 110, n1: 155, dir: 0, lanes: 2 },
  { name: 'Sixth Avenue', v: -300, n0: -12.38, n1: 59, dir: 1, lanes: 2 },
  { name: 'Lenox Avenue', v: -300, n0: 110, n1: 147, dir: 0, lanes: 2 },
  { name: 'Fifth Avenue', v: 0, n0: 6.6, n1: 143, dir: -1, lanes: 2 },
  { name: 'University Place', v: 120, n0: 6.6, n1: 14, dir: 0, lanes: 1, type: 'street' },
  { name: 'Madison Avenue', v: 150, n0: 23, n1: 142, dir: 1, lanes: 2 },
  { name: 'Park Avenue', v: 300, n0: 8, n1: 132, dir: 0, lanes: 2 },
  { name: 'Lexington Avenue', v: 450, n0: 21, n1: 131, dir: -1, lanes: 2 },
  { name: 'Third Avenue', v: 620, n0: 6, n1: 128, dir: 1, lanes: 2 },
  { name: 'Second Avenue', v: 830, n0: -0.5, n1: 128, dir: -1, lanes: 2 },
  { name: 'First Avenue', v: 1040, n0: -0.5, n1: 127, dir: 1, lanes: 2 },
  { name: 'Avenue A', v: 1250, n0: -0.5, n1: 14, dir: 0, lanes: 1 },
  { name: 'York Avenue', v: 1250, n0: 59, n1: 92, dir: 0, lanes: 2 },
  { name: 'Pleasant Avenue', v: 1250, n0: 114, n1: 120, dir: 0, lanes: 1 },
  { name: 'Avenue B', v: 1450, n0: -0.5, n1: 14, dir: 0, lanes: 1 },
  { name: 'East End Avenue', v: 1450, n0: 79, n1: 90, dir: 0, lanes: 1 },
  { name: 'Avenue C', v: 1650, n0: -0.5, n1: 14, dir: 0, lanes: 1 },
  { name: 'Avenue D', v: 1850, n0: -0.5, n1: 14, dir: 0, lanes: 1 },
  { name: 'Manhattan Avenue', v: -980, n0: 100, n1: 110, dir: 0, lanes: 1, type: 'street' },
  { name: 'Morningside Drive', v: -1300, n0: 110, n1: 123, dir: 0, lanes: 1, type: 'street' },
  { name: 'Morningside Avenue', v: -1050, n0: 110, n1: 127, dir: 0, lanes: 1 },
  { name: 'MacDougal Street', v: -200, n0: 1, n1: 8, dir: -1, lanes: 1, type: 'street' },
  { name: 'Washington Square East', v: 40, n0: 1, n1: 6.6, dir: 1, lanes: 1, type: 'street' },
  { name: 'Convent Avenue', v: -1180, n0: 127, n1: 152, dir: 0, lanes: 1, type: 'street' },
  { name: 'Fort Washington Avenue', v: -2050, n0: 158, n1: 190, dir: 0, lanes: 1 },
  { name: 'Seaman Avenue', v: -2250, n0: 200, n1: 215, dir: 0, lanes: 1 },
  { name: 'Tenth Avenue', v: -1500, n0: 200, n1: 215, dir: 0, lanes: 1 },
];

/** The wide two-way crosstown streets (the rest are one-way: even numbers east, odd west). */
export const CROSSTOWN = new Set([14, 23, 34, 42, 57, 59, 72, 79, 86, 96, 106, 110, 116, 125, 135, 145, 155, 165, 181, 207]);
/** Central Park's transverse roads (sunken, two-way), and the streets the park interrupts. */
const TRANSVERSE = [65.5, 79.5, 85.5, 97];

/** Broadway, from Bowling Green to the Broadway Bridge, as grid points [v, n]; it meets the avenues at the squares. */
export const BROADWAY_POINTS: [number, number][] = [
  [197, -33.8], [264, -19.2], [303, -10], [324, -0.6], [389, 10.75], [205, 14], [205, 17], [0, 23], [-300, 34], [-590, 45], [-850, 59],
  [-1100, 65], [-1350, 72], [-1500, 78], [-1500, 107], [-1520, 122], [-1610, 128.4], [-1595, 146], [-1585, 158], [-1630, 168],
  [-1900, 179.4], [-1850, 200], [-1372, 216], [-1295, 222.7],
];
/** Where Broadway carries on into the Bronx (a waypoint of its shared road there: see nyc.ts). */
export const BROADWAY_BRONX = ll(-73.905, 40.885);

/** The lower grids: E-W street spacing and N-S spacing (real m), the streets bounding them, and a N-S line to line up on. */
const LOWER = { n0: -19, n1: -0.5, dn: 1.32, dv: 105, v0: 300 };
const FIDI = { n1: -19, dn: 1.3, dv: 110, v0: 300 };

/** Which grid a point belongs to: the 1811 grid, the Village's, the lower grid (Houston to Chambers), or the Financial District's. */
type Grid = 'main' | 'village' | 'lower' | 'fidi';
function gridOf(f: { v: number; n: number }): Grid {
  if (f.n >= 14) return 'main';
  if (f.n >= 8) return f.v >= -590 ? 'main' : 'village';
  if (f.n >= LOWER.n1) return f.v >= (f.n >= 1 ? -300 : 300) ? (f.n >= 1 ? 'main' : 'lower') : 'village';
  return f.n >= LOWER.n0 ? 'lower' : 'fidi';
}

// ------------------------------------------------------------------ building the roads

/** Lay a polyline road: each piece straight, the whole drawn one way if `oneWay`. Returns the new segment ids. */
function lay(w: World, pts: V2[], type: RoadTypeId, lanes: number, oneWay = false, level = 0): number[] {
  const ids: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    if (Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y) < 1) continue;
    for (const id of w.addRoad(straight(pts[i], pts[i + 1]), type, level, 'auto', oneWay)) {
      const s = w.net.segs.get(id);
      if (s && s.type === type && s.lanes !== lanes) w.net.setLanes(id, lanes);
      ids.push(id);
    }
  }
  return ids;
}

/** A smooth curve through points (Catmull-Rom), as cubic pieces. */
function smooth(pts: V2[]): Cubic[] {
  const out: Cubic[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    out.push({ p0: p1, p1: { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 }, p2: { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 }, p3: p2 });
  }
  return out;
}

/** Every `step` metres along a polyline (the first point, then evenly to the last). */
function resample(pts: V2[], step: number): V2[] {
  const out = [pts[0]];
  let left = step;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], L = Math.hypot(b.x - a.x, b.y - a.y);
    let d = 0;
    while (L - d >= left) { d += left; out.push({ x: a.x + ((b.x - a.x) * d) / L, y: a.y + ((b.y - a.y) * d) / L }); left = step; }
    left -= L - d;
  }
  if (Math.hypot(out[out.length - 1].x - pts[pts.length - 1].x, out[out.length - 1].y - pts[pts.length - 1].y) > step / 3) out.push(pts[pts.length - 1]);
  return out;
}

export interface ManhattanReport { segments: number; buildings: number; ms: number }

/**
 * Lay Manhattan's roads into `w`: the shore road, the avenues, the streets of each grid, Broadway, and the
 * highways along the water. Nothing is built where `keep` says no (land a player holds).
 */
export function buildManhattanRoads(w: World, keep: (p: V2) => boolean = () => true): void {
  const { road } = shoreRing();
  const ok = (p: V2) => keep(p);
  // The shore road: one ring round the island, every street's end. West Street (a stroad) along the Hudson below
  // 74th Street, Riverside Drive above it, an avenue round the rest.
  const ringPts = resample([...road, road[0]], 70);
  for (let i = 0; i < ringPts.length - 1; i++) {
    const a = ringPts[i], b = ringPts[i + 1], m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, f = frameOf(m);
    if (!ok(a) || !ok(b)) continue;
    const west = f.v < frameOf(at(0, f.n)).v + westLine(f.n);
    const [type, lanes]: [RoadTypeId, number] = west && f.n < 74 && f.n > -32 ? ['stroad', 3] : west && f.n >= 74 ? ['avenue', 1] : ['avenue', 2];
    lay(w, [a, b], type, lanes);
  }
  const ring = road;

  // The avenues.
  for (const av of AVENUES) {
    const a = at(av.v, av.dir < 0 ? av.n1 : av.n0), b = at(av.v, av.dir < 0 ? av.n0 : av.n1);
    // (an avenue beside a park runs along its edge: it is not cut by it)
    // (judged on the avenue's own line, not the point worked back from it: a street on a park's edge is on it, not in it)
    const pieces = keepWhere(a, b, insideRing(a, b, ring), (p) => { const f = { v: av.v, n: frameOf(p).n }; return ok(p) && (!parkIn(f) || edgeOfPark(p, av.v)); });
    for (const [t0, t1] of pieces) lay(w, [lerp(a, b, t0), lerp(a, b, t1)], av.type ?? 'avenue', av.lanes, av.dir !== 0);
  }

  // The numbered streets: from the shore road (or the edge of their grid) to the shore road.
  for (let n = 1; n <= 220; n++) {
    const a = at(-3600, n), b = at(3200, n), wide = CROSSTOWN.has(n), east = n % 2 === 0;
    const line = (p: V2) => ({ v: frameOf(p).v, n });
    const pieces = keepWhere(a, b, insideRing(a, b, ring), (p) => ok(p) && gridOf(line(p)) === 'main' && (!parkIn(line(p)) || n === 59 || n === 110) && !inCampus(line(p)));
    for (const [t0, t1] of pieces) {
      const p0 = lerp(a, b, t0), p1 = lerp(a, b, t1);
      if (wide) lay(w, [p0, p1], 'avenue', n >= 155 ? 1 : 2);
      else lay(w, east ? [p0, p1] : [p1, p0], 'street', 1, true);
    }
  }
  // Central Park's transverse roads: straight across, under the park.
  for (const n of TRANSVERSE) lay(w, [at(-850, n), at(0, n)], 'street', 1);
  // Washington Square North, where Fifth Avenue begins.
  lay(w, [at(-200, 6.6), at(120, 6.6)], 'street', 1);

  // Greenwich Village: a grid square to true north, between the 1811 grid and the Hudson, Houston to 14th Street.
  regionGrid(w, ring, (f) => gridOf(f) === 'village', { x: 0, y: 1 }, 120 * R, 78 * R, at(-590, 8), ok);
  // SoHo, Tribeca, Chinatown and the Lower East Side: Houston to Chambers, the grid's way up, finer.
  regionGridFrame(w, ring, 'lower', LOWER.n0, LOWER.n1, LOWER.dn, LOWER.dv, LOWER.v0, ok, [-19, -9.74, -4.46, -0.5]);
  // The Financial District, below Chambers: finer again.
  regionGridFrame(w, ring, 'fidi', -40, FIDI.n1, FIDI.dn, FIDI.dv, FIDI.v0, ok, []);

  // Broadway: one way downtown below Columbus Circle, both ways above it.
  const bway = BROADWAY_POINTS.map(([v, n]) => at(v, n));
  const cc = BROADWAY_POINTS.findIndex(([v, n]) => v === -850 && n === 59);
  lay(w, bway.slice(0, cc + 1).reverse().filter(ok), 'avenue', 2, true);
  lay(w, [...bway.slice(cc), BROADWAY_BRONX].filter(ok), 'avenue', 2);
}

const lerp = (a: V2, b: V2, t: number): V2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
/** An avenue at v running along the edge of the park at p (Fifth Avenue and Central Park West beside Central Park). */
function edgeOfPark(p: V2, v: number): boolean {
  const k = parkAt(p);
  return !!k && (Math.abs(k.v0 - v) < 5 || Math.abs(k.v1 - v) < 5);
}

/**
 * A grid of its own in a part of the island: lines `along` (a unit vector) every `da` metres and across it
 * every `ds`, through `origin`, cut to the shore ring and to where `mine` holds (in the grid's frame).
 */
function regionGrid(w: World, ring: V2[], mine: (f: { v: number; n: number }) => boolean, along: V2, da: number, ds: number, origin: V2, ok: (p: V2) => boolean): void {
  const cross = { x: along.y, y: -along.x }, span = 5000;
  const keep = (p: V2) => ok(p) && mine(frameOf(p)) && !parkAt(p);
  for (const [dir, gap, step] of [[along, cross, da], [cross, along, ds]] as const) {
    for (let k = -Math.ceil(span / step); k <= Math.ceil(span / step); k++) {
      const c = { x: origin.x + gap.x * k * step, y: origin.y + gap.y * k * step };
      const a = { x: c.x - dir.x * span, y: c.y - dir.y * span }, b = { x: c.x + dir.x * span, y: c.y + dir.y * span };
      if (!insideRing(a, b, ring).length) continue;
      for (const [t0, t1] of keepWhere(a, b, insideRing(a, b, ring), keep, 40)) {
        const p0 = lerp(a, b, t0), p1 = lerp(a, b, t1);
        lay(w, (k & 1) ? [p0, p1] : [p1, p0], 'street', 1, true);
      }
    }
  }
}

/** A finer grid the 1811 grid's way up, between street numbers n0 and n1: cross streets every dn, N-S streets every dv (lined up on v0). */
function regionGridFrame(w: World, ring: V2[], which: Grid, n0: number, n1: number, dn: number, dv: number, v0: number, ok: (p: V2) => boolean, wide: number[]): void {
  const keep = (p: V2, f = frameOf(p)) => ok(p) && gridOf(f) === which && !parkIn(f);
  const bwayV = (n: number) => { for (let i = 0; i < BROADWAY_POINTS.length - 1; i++) { const [va, na] = BROADWAY_POINTS[i], [vb, nb] = BROADWAY_POINTS[i + 1]; if (n >= na && n <= nb) return va + ((vb - va) * (n - na)) / (nb - na); } return 1e9; };
  // Cross streets: from n1 down (the boundary streets wide, and two-way).
  for (let n = n1, k = 0; n >= n0 - 1e-6 || wide.some((x) => Math.abs(x - n) < 1e-6); n -= dn, k++) {
    const isWide = wide.some((x) => Math.abs(x - n) < 0.3);
    const a = at(-3600, n), b = at(3200, n);
    const line = (p: V2) => ({ v: frameOf(p).v, n });
    const pieces = keepWhere(a, b, insideRing(a, b, ring), (p) => ok(p) && (isWide ? gridOf(line(p)) !== 'main' || which !== 'lower' : keep(p, line(p))), 40);
    for (const [t0, t1] of pieces) {
      const p0 = lerp(a, b, t0), p1 = lerp(a, b, t1);
      if (isWide) lay(w, [p0, p1], 'avenue', 2); else lay(w, (k & 1) ? [p0, p1] : [p1, p0], 'street', 1, true);
    }
    if (n < n0 - 1e-6) break;
  }
  // N-S streets, keeping clear of Broadway and the avenues that carry on into this grid.
  const avs = AVENUES.filter((a) => a.n0 < n1);
  for (let k = -40; k <= 40; k++) {
    const v = v0 + k * dv;
    const a = at(v, n0 - 8), b = at(v, n1);
    const clear = (p: V2) => { const f = frameOf(p); return Math.abs(f.v - bwayV(f.n)) > 45 && !avs.some((av) => f.n > av.n0 && Math.abs(av.v - f.v) < 45); };
    const pieces = keepWhere(a, b, insideRing(a, b, ring), (p) => keep(p, { v, n: frameOf(p).n }) && clear(p), 40);
    for (const [t0, t1] of pieces) {
      const p0 = lerp(a, b, t0), p1 = lerp(a, b, t1);
      lay(w, (k & 1) ? [p0, p1] : [p1, p0], 'street', 1, true);
    }
  }
}

// ------------------------------------------------------------------ zoning and buildings

/**
 * What each side of a road is zoned, by neighbourhood: the CBD (towers) in Midtown, Hudson Yards and the
 * Financial District; shops and offices from 14th to 30th Street and in SoHo and on 125th Street; apartment
 * blocks on the avenues and brownstones on the side streets of the Upper East and West Sides and Harlem;
 * walk-ups and apartment blocks everywhere else.
 */
export function zoneFor(p: V2, avenue: boolean): ZoneId {
  const { v, n } = frameOf(p);
  if (n < -19) return 'com-high';
  if (n >= 30 && n <= 61 && v > -1100 && v < 1000) return 'com-high';
  if (n >= 29 && n <= 37 && v <= -1100) return 'com-high';
  if (n < -0.5) return v > -300 && v < 450 ? 'com-med' : 'res-high';
  if (n < 14) return avenue ? 'com-low' : 'res-high';
  if (n < 30) return avenue ? 'com-med' : 'res-high';
  if (Math.abs(n - 125) < 0.5) return 'com-med';
  if (n < 155) return avenue ? 'res-high' : 'res-med';
  return 'res-high';
}

/** The kind to build on a full lot in each zone, how wide a slot it takes, and what fills the gaps (flexible widths). */
const LOTS: Partial<Record<ZoneId, { kinds: BuildingKind[]; slot: number; fill: BuildingKind[] }>> = {
  'com-high': { kinds: ['tower'], slot: 60, fill: ['storefront', 'walkup'] },
  'com-med': { kinds: ['smalloffice', 'shops', 'apartments'], slot: 50, fill: ['storefront', 'walkup'] },
  'com-low': { kinds: [], slot: 0, fill: ['storefront', 'walkup', 'walkup'] },
  'res-high': { kinds: ['apartments'], slot: 56, fill: ['walkup', 'walkup', 'storefront'] },
  'res-med': { kinds: [], slot: 0, fill: ['rowhouse', 'walkup', 'rowhouse'] },
};

/**
 * Manhattan is drawn at its real density, but the game's city is a smaller one: each building counts this share
 * of the households and jobs its kind would elsewhere, and few households keep a car (Manhattan's own share is
 * about one in five, and the subway takes most of those to work). It keeps the simulation, the shared world's
 * utilities and the save the size of a big city rather than of eight million people.
 */
export const MANHATTAN_PEOPLE = { share: 0.25, cars: 0.08, spaces: 4 };

/** Lighten a building for Manhattan (see MANHATTAN_PEOPLE): fewer people, few cars, and little parking. */
function manhattanize(b: Building): void {
  b.households = Math.round(b.households * MANHATTAN_PEOPLE.share);
  b.jobs = Math.round(b.jobs * MANHATTAN_PEOPLE.share);
  if (b.households > 0) b.cars = MANHATTAN_PEOPLE.cars;
  // (trucks' docks stay: deliveries still come)
  const docks = b.spaces.filter((s) => s.truck);
  b.spaces = [...b.spaces.filter((s) => !s.truck && !s.hidden).slice(0, MANHATTAN_PEOPLE.spaces), ...docks];
}

/** Buildings by place (200 m cells), so a lot is checked against its neighbours only. */
class Near {
  private cells = new Map<number, Building[]>();
  private key = (x: number, y: number) => Math.floor(x / 200) * 100003 + Math.floor(y / 200);
  add(b: Building): void { const c = centreOf(b), k = this.key(c.x, c.y); (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(b); }
  around(p: V2, r = 1): Building[] {
    const out: Building[] = [];
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) out.push(...(this.cells.get(this.key(p.x + i * 200, p.y + j * 200)) ?? []));
    return out;
  }
}

const pair = ([style, form]: [number, number]) => ({ style, form });

/**
 * Zone and build Manhattan's frontage: every side of every street and avenue on the island inside the shore road
 * (not facing a park, not on land `keep` refuses), filled as the downtown is (deep lots wall to wall, the gaps
 * built on to fit), and parks along the edges of the parks. Returns how many buildings went up.
 */
export function buildManhattanBuildings(w: World, keep: (p: V2) => boolean = () => true): number {
  const net = w.net, idx = indexNet(net.snapshot()), ring = shoreRing().road;
  const near = new Near();
  for (const b of w.buildings.values()) near.add(b);
  let placed = 0, k = 0, towers = 0;
  const mix = <T,>(a: T[]) => a.map((x, i) => [x, (i * 7919 + 13) % 97] as const).sort((p, q) => p[1] - q[1]).map((p) => p[0]);
  const towerForms = mix(TOWER_FORMS), blockForms = mix(APARTMENT_FORMS);
  const put = (b: Building) => { manhattanize(b); w.buildings.set(b.id, b); near.add(b); placed++; };
  // (and clear of the subway's entrances: see nycTransit.ts)
  const stations = w.routes.filter((r) => r.metro).flatMap((r) => r.stops);
  const onStation = (b: Building) => stations.some((s) => {
    const dx = s.x - b.ox, dy = s.y - b.oy, u = dx * b.ux + dy * b.uy, v = dx * b.vx + dy * b.vy;
    return Math.abs(u) < b.w / 2 + 8 && v > -8 && v < b.d + 8;
  });
  const fits = (b: Building) => { const c = centreOf(b); return keep(c) && !parkAt(c) && inside(c, ring) && !onStation(b) && !blocked(net, b, near.around(c)); };
  // Schools first, on their campuses, facing the street before the ones left out.
  for (const c of campuses()) {
    const mid = at((c.v0 + c.v1) / 2, c.n), hit = net.nearestSeg(mid, 6, (s) => s.type !== 'highway' && s.type !== 'ramp');
    if (!hit || !keep(mid)) continue;
    const toward = at((c.v0 + c.v1) / 2, c.n + 1), tg = tangent(net.cubic(hit.seg), hit.t);
    const side: 1 | -1 = (toward.x - mid.x) * tg.y - (toward.y - mid.y) * tg.x > 0 ? 1 : -1;
    const b = planBuilding(net, c.kind, hit.seg, hit.t, side, 3000 + Math.round(c.n * 10 + c.v0));
    if (fits(b)) put(b);
  }
  const segs = [...net.segs.values()].filter((s) => zoneable(s) && !s.bridge && !s.tunnel && onManhattan(net.pointAt(s, 0.5)));
  for (const seg of segs) {
    const c = net.cubic(seg), mid = net.pointAt(seg, 0.5), tg = tangent(c, 0.5), off = net.halfWidth(seg) + 15;
    const avenue = seg.type !== 'street';
    for (const side of [1, -1] as const) {
      const p = { x: mid.x + tg.y * side * off, y: mid.y - tg.x * side * off };
      if (!inside(p, ring) || !keep(p)) continue;
      if (parkAt(p)) { placed += parkEdge(w, seg, side, near, (b) => keep(centreOf(b)) && !onStation(b)); continue; }
      const zone = zoneFor(p, avenue), lots = LOTS[zone]!;
      setZone(seg, side, zone);
      const f = frontageOf(net, seg, idx);
      // Full lots first, a slot at a time, then the gaps.
      if (lots.kinds.length && f.len > lots.slot) {
        const n = Math.max(1, Math.floor((f.len - 2 * GAP_EDGE) / lots.slot));
        const slot = (f.len - 2 * GAP_EDGE) / n;
        for (let i = 0; i < n; i++) {
          const kind = lots.kinds[k % lots.kinds.length], t = f.t0 + (f.t1 - f.t0) * ((GAP_EDGE + slot * (i + 0.5)) / f.len);
          const tower = kind === 'tower';
          forceNextStyle(tower ? (towers % 5 === 4 ? 'filler' : pair(towerForms[towers % towerForms.length])) : kind === 'apartments' ? pair(blockForms[k % blockForms.length]) : null);
          const b = deepLot(net, kind, seg, t, side, slot, 7000 + k++ * 7919, near.around(net.pointAt(seg, t)));
          forceNextStyle(null);
          if (b && fits(b)) { put(b); if (tower) towers++; }
        }
      }
      for (let d = GAP_EDGE; d < f.len - GAP_EDGE;) {
        const kind = lots.fill[k % lots.fill.length], here = net.pointAt(seg, f.t0 + (f.t1 - f.t0) * Math.min(1, d / f.len));
        const b = widestFit(net, kind, seg, side, f, d, 9000 + k++ * 7919, near.around(here));
        if (!b || !fits(b)) { d += 4; continue; }
        put(b);
        d += b.w + 0.5;
      }
    }
  }
  return placed;
}

/** Parks along a park's edge: one every 90 m or so of the road beside it, facing into the park. Returns how many. */
function parkEdge(w: World, seg: RSeg, side: 1 | -1, near: Near, ok: (b: Building) => boolean): number {
  const net = w.net, L = cubicLength(net.cubic(seg));
  let n = 0;
  for (let d = 50; d < L - 50; d += 90) {
    const b = planBuilding(net, 'park', seg, d / L, side, 5000 + seg.id * 31 + d);
    const c = centreOf(b);
    if (!ok(b) || blocked(net, b, near.around(c))) continue;
    w.buildings.set(b.id, b); near.add(b); n++;
  }
  return n;
}

/** Trees over the parks (scenery: see foliage.ts), in dabs about 100 m across. */
export function plantParks(keep: (p: V2) => boolean = () => true): void {
  for (const k of PARKS) {
    for (let n = k.n0 + 0.6; n < k.n1 - 0.3; n += 1.1) for (let v = k.v0 + 60; v < k.v1 - 40; v += 95) {
      const p = at(v + ((n * 37) % 30), n);
      if (!keep(p) || waterDepth(p.x, p.y) > -12) continue;
      addFoliage({ x: Math.round(p.x), y: Math.round(p.y), r: 48, kind: Math.round(n * 7 + v) % 5 === 0 ? 'pines' : 'woods' });
    }
  }
}

// ------------------------------------------------------------------ highways along the shore

/**
 * The highways: the FDR Drive up the East River from the Battery and on as the Harlem River Drive to Dyckman
 * Street, and the Henry Hudson Parkway up the Hudson from 60th Street to Inwood, each between the shore road
 * and the water. Each has ramps to the shore road at its ends and at the streets listed (exits and entrances
 * both ways, the far carriageway's crossing over the near one).
 */
const HIGHWAYS: { name: string; west: boolean; from: number; to: number; ramps: number[] }[] = [
  { name: 'FDR Drive', west: false, from: -33, to: 203, ramps: [-24, -1, 23, 42, 61, 79, 96, 116, 135, 155, 178] },
  { name: 'Henry Hudson Parkway', west: true, from: 60, to: 214, ramps: [79, 96, 125, 158, 181] },
];

function highwayRuns(): { name: string; pts: V2[]; ramps: number[] }[] {
  const hw = insetRing(() => HIGHWAY);
  const westOf = (p: V2) => { const f = frameOf(p); return f.v < frameOf(at(0, f.n)).v + westLine(f.n); };
  return HIGHWAYS.map((h) => {
    // The longest run of the ring on this side, within the streets given.
    const on = hw.map((p) => westOf(p) === h.west && frameOf(p).n >= h.from && frameOf(p).n <= h.to);
    let best: V2[] = [], cur: V2[] = [];
    const N = hw.length, start = on.findIndex((x) => !x);
    for (let k = 1; k <= N; k++) {
      const i = (start + k) % N;
      if (on[i]) cur.push(hw[i]); else { if (cur.length > best.length) best = cur; cur = []; }
    }
    if (cur.length > best.length) best = cur;
    // (south to north)
    if (best.length > 1 && frameOf(best[0]).n > frameOf(best[best.length - 1]).n) best.reverse();
    return { name: h.name, pts: resample(best, 160), ramps: h.ramps };
  });
}

/** The point on the shore road nearest p. */
function onShoreRoad(w: World, p: V2): V2 | null {
  const hit = w.net.nearestSeg(p, 140, (s) => s.type !== 'highway' && s.type !== 'ramp' && !s.bridge);
  return hit ? hit.pt : null;
}

function buildHighways(w: World, keep: (p: V2) => boolean): void {
  const net = w.net;
  for (const run of highwayRuns()) {
    if (run.pts.length < 3 || !run.pts.every(keep)) continue;
    for (const c of smooth(run.pts)) w.addRoad(c, 'highway', 0);
    // Ramps at each end: off the arriving carriageway to the shore road, and from the shore road onto the leaving one.
    for (const [end, back] of [[run.pts[0], run.pts[1]], [run.pts[run.pts.length - 1], run.pts[run.pts.length - 2]]] as const) {
      const e = w.highwayEnd(end);
      if (!e) continue;
      const out = { x: end.x - back.x, y: end.y - back.y }, l = Math.hypot(out.x, out.y) || 1;
      const ahead = { x: end.x + (out.x / l) * 90, y: end.y + (out.y / l) * 90 };
      const a = onShoreRoad(w, { x: ahead.x + (e.arrive.x - e.depart.x) * 2, y: ahead.y + (e.arrive.y - e.depart.y) * 2 });
      const d = onShoreRoad(w, { x: ahead.x - (e.arrive.x - e.depart.x) * 2, y: ahead.y - (e.arrive.y - e.depart.y) * 2 });
      if (a) w.addRoad(straight({ x: e.arrive.x, y: e.arrive.y }, a), 'ramp', 0);
      if (d) w.addRoad(straight(d, { x: e.depart.x, y: e.depart.y }), 'ramp', 0);
    }
    // Ramps along the way.
    for (const n of run.ramps) {
      const i = run.pts.reduce((b, p, k) => (Math.abs(frameOf(p).n - n) < Math.abs(frameOf(run.pts[b]).n - n) ? k : b), 0);
      // (between two of the points the highway was drawn through: its pieces end at them)
      const q = run.pts[Math.min(i + 1, run.pts.length - 1)], P = { x: (run.pts[i].x + q.x) / 2, y: (run.pts[i].y + q.y) / 2 };
      for (const cw of carriageways(w, P)) {
        // Each way's ramps on its own side of P (ahead of it, the way its traffic goes), so the two ways' never meet.
        const { seg, t } = cw, c = net.cubic(seg), dir = tangent(c, t), at0 = net.pointAt(seg, t);
        const along = (d: number) => ({ x: at0.x + dir.x * d, y: at0.y + dir.y * d });
        const off = onShoreRoad(w, along(170)), on = onShoreRoad(w, along(240));
        const exit = carriagewayPoint(w, seg, along(40)), entry = carriagewayPoint(w, seg, along(360));
        if (off && exit) w.addRoad(straight(exit, off), 'ramp', 0);
        if (on && entry) w.addRoad(straight(on, entry), 'ramp', 0);
      }
    }
  }
}

/** The two carriageways of the highway near p: a segment of each and where p is along it. */
function carriageways(w: World, p: V2): { seg: RSeg; t: number }[] {
  const out: { seg: RSeg; t: number }[] = [];
  for (const s of w.net.segsIn(p.x - 40, p.y - 40, p.x + 40, p.y + 40)) {
    if (s.type !== 'highway') continue;
    const h = w.net.nearestSeg(p, 30, (o) => o.id === s.id);
    if (!h || h.t < 0.05 || h.t > 0.95) continue;
    const dir = tangent(w.net.cubic(s), h.t);
    if (out.some((o) => { const d = tangent(w.net.cubic(o.seg), o.t); return d.x * dir.x + d.y * dir.y > 0; })) continue;
    out.push({ seg: s, t: h.t });
  }
  return out;
}

/** The point on a carriageway (the same way as `seg`) nearest p, on its centreline. */
function carriagewayPoint(w: World, seg: RSeg, p: V2): V2 | null {
  const dir = tangent(w.net.cubic(seg), 0.5);
  const h = w.net.nearestSeg(p, 25, (o) => o.type === 'highway' && (() => { const d = tangent(w.net.cubic(o), 0.5); return d.x * dir.x + d.y * dir.y > 0.5; })());
  return h ? h.pt : null;
}

// ------------------------------------------------------------------ bridges and tunnels

/**
 * The crossings to the other boroughs and New Jersey: each leaves along a Manhattan street (made an avenue as
 * far as the shore), then crosses to the far side, where it meets the shared roads (or ends, for players to
 * carry on). [v, n] grid points on Manhattan, then [lon, lat] beyond.
 */
export const CROSSINGS: { name: string; island: [number, number][]; far: [number, number][]; tunnel?: boolean; lanes: number; branch?: [number, number][] }[] = [
  { name: 'Brooklyn Bridge', island: [[300, -21.6], [1750, -21.6]], far: [[-73.99, 40.698]], lanes: 3 },
  { name: 'Manhattan Bridge', island: [[930, -9.74], [2450, -9.74]], far: [[-73.984, 40.6928]], lanes: 3 },
  { name: 'Williamsburg Bridge', island: [[1040, -4.46], [2500, -4.46]], far: [[-73.958, 40.7105], [-73.95, 40.708]], lanes: 3 },
  { name: 'Queensboro Bridge', island: [[830, 59], [1500, 59]], far: [[-73.9535, 40.7575], [-73.9405, 40.7505], [-73.93, 40.748]], lanes: 3 },
  { name: 'Queens-Midtown Tunnel', island: [[830, 36]], far: [[-73.9505, 40.7445]], tunnel: true, lanes: 2, branch: [[-73.9505, 40.7445], [-73.93, 40.748]] },
  { name: 'Triborough Bridge', island: [[1040, 125], [1300, 125]], far: [[-73.925, 40.797], [-73.915, 40.772]], lanes: 3, branch: [[-73.925, 40.797], [-73.918, 40.807]] },
  { name: 'Third Avenue Bridge', island: [[620, 128]], far: [[-73.926, 40.808]], lanes: 2 },
  { name: 'Macombs Dam Bridge', island: [[-850, 155], [-520, 155]], far: [[-73.928, 40.829], [-73.925, 40.835]], lanes: 2 },
  { name: 'George Washington Bridge', island: [[-1350, 181], [-2800, 181]], far: [[-73.9889, 40.8535]], lanes: 4 },
  { name: 'Washington Bridge', island: [[-1350, 181], [-1000, 181]], far: [[-73.9255, 40.8465]], lanes: 2 },
  { name: 'Lincoln Tunnel', island: [[-1350, 39]], far: [[-74.022, 40.7655]], tunnel: true, lanes: 3, branch: [[-74.022, 40.7655], [-74.04, 40.7563]] },
  { name: 'Holland Tunnel', island: [[-750, -9.74]], far: [[-74.034, 40.7275]], tunnel: true, lanes: 2, branch: [[-74.034, 40.7275], [-74.0479, 40.7275]] },
  { name: 'Brooklyn-Battery Tunnel', island: [[150, -32]], far: [[-74.008, 40.683]], tunnel: true, lanes: 2, branch: [[-74.008, 40.683], [-73.975, 40.685]] },
];

function buildCrossings(w: World, keep: (p: V2) => boolean): void {
  for (const x of CROSSINGS) {
    const pts = [...x.island.map(([v, n]) => at(v, n)), ...x.far.map(([lon, lat]) => ll(lon, lat))];
    if (!pts.every(keep)) continue;
    if (x.tunnel) {
      // Under everything, from the Manhattan street to the far side's portal.
      for (const id of w.addRoad(straight(pts[0], pts[pts.length - 1]), 'avenue', -1)) if (w.net.segs.has(id)) w.net.setLanes(id, x.lanes);
    } else lay(w, pts, 'avenue', x.lanes);
    if (x.branch) lay(w, x.branch.map(([lon, lat]) => ll(lon, lat)), 'avenue', x.lanes);
  }
}

/**
 * Where a road ends right on another (a street laid through the end of an avenue that stops there, before or
 * after it), join them: the other is cut there and the end moved onto the cut. Returns how many were joined.
 */
function joinLooseEnds(w: World): number {
  const net = w.net, through = (s: RSeg) => s.type !== 'highway' && s.type !== 'ramp' && !s.tunnel;
  let joined = 0;
  for (const n of [...net.nodes.values()]) {
    const here = net.segsAt(n.id);
    if (here.length !== 1 || !through(here[0]) || here[0].bridge || !onManhattan(n)) continue;
    const own = here[0];
    const hit = net.nearestSeg(n, 0, (s) => s.id !== own.id && through(s) && s.a !== n.id && s.b !== n.id);
    if (!hit || Math.hypot(hit.pt.x - n.x, hit.pt.y - n.y) > 3) continue;
    let to: number;
    if (hit.t < 0.03) to = hit.seg.a;
    else if (hit.t > 0.97) to = hit.seg.b;
    else { const r = net.splitAt(hit.seg.id, hit.t); if (!r) continue; to = net.segs.get(r[0])!.b; }
    if (to === n.id || to === (own.a === n.id ? own.b : own.a)) continue;
    net.moveEnd(own.id, own.a === n.id ? 'a' : 'b', to);
    joined++;
  }
  return joined;
}

// ------------------------------------------------------------------ all of it

/**
 * Build Manhattan into a New York world: its roads, the crossings to the other boroughs and New Jersey, the
 * highways along the shore, everything standing on its streets, its parks, and its subway and railways.
 * Nothing is built on land `keep` refuses (a player's).
 */
export function buildManhattan(w: World, keep: (p: V2) => boolean = () => true): ManhattanReport {
  const t = performance.now();
  buildManhattanRoads(w, keep);
  buildHighways(w, keep);
  buildCrossings(w, keep);
  joinLooseEnds(w);
  w.commit();
  buildNycTransit(w, keep);
  const buildings = buildManhattanBuildings(w, keep);
  plantParks(keep);
  w.manhattanDesign = MANHATTAN_FULL;
  w.commit();
  return { segments: w.net.segs.size, buildings, ms: Math.round(performance.now() - t) };
}
