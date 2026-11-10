import { joinRings, simplifyLine } from './clip';
import type { GeoBox } from './elevation';

/**
 * Water from OpenStreetMap, by the Overpass API: coastlines, water outlines and rivers in a box, read from its JSON.
 * Natural Earth (naturalEarth below) stands in when Overpass cannot be reached: far coarser, and no rivers.
 */
export type LonLat = [lon: number, lat: number];

export interface RawWater {
  /** Coastline ways, land on the left of the direction drawn. */
  coast: LonLat[][];
  /** Water outlines: each with the land standing in it. */
  polygons: { outer: LonLat[]; inner: LonLat[][] }[];
  /** Rivers that are only lines, with a half width in metres if the data has one. */
  rivers: { line: LonLat[]; halfWidth?: number }[];
  /** Multipolygon rings that did not close (the data is cut short, or the relation is broken). */
  brokenRings: number;
}

/** Longitudes run on past +-180 in a GeoBox; Overpass wants them in range, so a box across the antimeridian is two. */
function overpassBoxes(b: GeoBox): string[] {
  const box = (w: number, e: number) => `${b.south.toFixed(5)},${w.toFixed(5)},${b.north.toFixed(5)},${e.toFixed(5)}`;
  if (b.east > 180) return [box(b.west, 180), box(-180, b.east - 360)];
  if (b.west < -180) return [box(b.west + 360, 180), box(-180, b.east)];
  return [box(b.west, b.east)];
}

/** The query: everything that makes water in the box, with each way's and member's geometry. */
export function overpassQuery(box: GeoBox, timeoutSeconds = 120): string {
  const parts = overpassBoxes(box).flatMap((b) => [
    `way["natural"="coastline"](${b});`,
    `way["natural"="water"](${b});`,
    `relation["natural"="water"](${b});`,
    `way["waterway"="riverbank"](${b});`,
    `relation["waterway"="riverbank"](${b});`,
    `way["landuse"="reservoir"](${b});`,
    `relation["landuse"="reservoir"](${b});`,
    `way["waterway"="river"](${b});`,
  ]);
  return `[out:json][timeout:${timeoutSeconds}];(${parts.join('')});out geom;`;
}

interface OsmPoint { lat: number; lon: number }
interface OsmElement {
  type: string;
  tags?: Record<string, string>;
  geometry?: (OsmPoint | null)[];
  members?: { type: string; role?: string; geometry?: (OsmPoint | null)[] }[];
}

/** How far (metres) a way may be thinned: outlines.ts cuts lines into 24 m pieces anyway. */
const THIN = 6;
/**
 * A way as a line, thinned by itself: the same way comes out the same from any city's query, so neighbours draw the same
 * shore. Its ends stay, so ways still join.
 */
function toLine(g: (OsmPoint | null)[] | undefined): LonLat[] {
  return thinLine((g ?? []).flatMap((p) => (p ? [[p.lon, p.lat] as LonLat] : [])));
}
/** A line thinned by itself, as a way is (Overture's water too: terrain/overture.ts). */
export function thinLine(pts: readonly LonLat[]): LonLat[] {
  if (!pts.length) return [];
  const k = 111195 * Math.cos((pts[0][1] * Math.PI) / 180);
  return simplifyLine(pts.map((p) => ({ x: p[0] * k, y: p[1] * 111195, p })), THIN).map(({ p }) => [p[0], p[1]]);
}
const closes = (l: LonLat[]) => l.length > 3 && l[0][0] === l[l.length - 1][0] && l[0][1] === l[l.length - 1][1];

/** Water that isn't there most of the year, or isn't a body of water a map should show. */
export function leaveOut(t: Record<string, string>): boolean {
  return t.intermittent === 'yes' || t.seasonal === 'yes' || t.water === 'wastewater' || t.tunnel !== undefined && t.tunnel !== 'no' || t.covered === 'yes';
}

/** A width tag in metres ("35", "35 m"), halved; nothing if it says something else. */
export function halfWidthOf(t: Record<string, string>): number | undefined {
  const w = parseFloat(t.width ?? '');
  return Number.isFinite(w) && w > 0 ? w / 2 : undefined;
}

/** What Overpass sent back, as water. */
export function parseOverpass(json: { elements?: OsmElement[] }): RawWater {
  const out: RawWater = { coast: [], polygons: [], rivers: [], brokenRings: 0 };
  for (const e of json.elements ?? []) {
    const t = e.tags ?? {};
    if (e.type === 'way') {
      const line = toLine(e.geometry);
      if (line.length < 2) continue;
      if (t.natural === 'coastline') out.coast.push(line);
      else if (leaveOut(t)) continue;
      else if (t.waterway === 'river') out.rivers.push({ line, halfWidth: halfWidthOf(t) });
      else if (closes(line)) out.polygons.push({ outer: line.slice(0, -1), inner: [] });
    } else if (e.type === 'relation' && !leaveOut(t)) {
      const members = e.members ?? [];
      if (!members.length) { out.brokenRings++; continue; }
      const outers = joinRings(members.filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => toLine(m.geometry)));
      const inners = joinRings(members.filter((m) => m.type === 'way' && m.role === 'inner').map((m) => toLine(m.geometry)));
      // (a relation of another type, such as a whole river's "site", needn't close: what does is still water)
      if (t.type === 'multipolygon') out.brokenRings += outers.open + inners.open;
      // (one relation can have several lakes: all its islands go with the first, since islands stand in any water)
      outers.rings.forEach((outer, k) => out.polygons.push({ outer, inner: k ? [] : inners.rings }));
    }
  }
  return out;
}

/** Natural Earth's land and lakes, as GeoJSON features. */
interface NeFeature { geometry: { type: string; coordinates: unknown } | null }
export interface NeWater { land: LonLat[]; holes: LonLat[]; lakes: LonLat[] }

const boxOf = (ring: LonLat[]) => {
  let w = Infinity, e = -Infinity, s = Infinity, n = -Infinity;
  for (const [lon, lat] of ring) { w = Math.min(w, lon); e = Math.max(e, lon); s = Math.min(s, lat); n = Math.max(n, lat); }
  return { w, e, s, n };
};

/** The polygons of a GeoJSON collection that reach a box: outer ring and holes. */
function polygonsIn(features: NeFeature[], box: GeoBox): LonLat[][][] {
  const out: LonLat[][][] = [];
  const overlaps = (w: number, e: number) => [-360, 0, 360].some((turn) => w + turn <= box.east && e + turn >= box.west);
  for (const f of features) {
    const g = f.geometry;
    if (!g) continue;
    const polys = (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []) as LonLat[][][];
    for (const p of polys) {
      const b = boxOf(p[0]);
      if (b.s <= box.north && b.n >= box.south && overlaps(b.w, b.e)) out.push(p);
    }
  }
  return out;
}

/** Natural Earth 10m cut down to the polygons that reach a box. Rings are open (first point not repeated). */
export function naturalEarth(land: { features: NeFeature[] }, lakes: { features: NeFeature[] } | null, box: GeoBox): RawWaterOutlines {
  const open = (r: LonLat[]) => (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r);
  const landPolys = polygonsIn(land.features, box), lakePolys = lakes ? polygonsIn(lakes.features, box) : [];
  return {
    land: landPolys.map((p) => open(p[0])),
    holes: landPolys.flatMap((p) => p.slice(1).map(open)),
    lakes: lakePolys.map((p) => open(p[0])),
    lakeIslands: lakePolys.flatMap((p) => p.slice(1).map(open)),
  };
}

export interface RawWaterOutlines { land: LonLat[][]; holes: LonLat[][]; lakes: LonLat[][]; lakeIslands: LonLat[][] }
