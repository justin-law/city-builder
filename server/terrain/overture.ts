import { fork, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import type { DuckDBConnection } from '@duckdb/node-api';
import type { GeoBox } from './elevation';
import { halfWidthOf, leaveOut, thinLine, type LonLat, type RawWater } from './osm';

/**
 * Water from Overture Maps: OpenStreetMap's water in one schema, read straight from Overture's public GeoParquet release on S3
 * with DuckDB. The files are sorted by place, so a box only downloads the row groups that reach it, and nothing waits on
 * a busy Overpass server. It comes out as the same RawWater osm.ts makes, so everything after it is the same.
 *
 *   coast    from base/land's "land" polygons (OpenStreetMap's coastlines, closed into land and cut into 1° tiles that overlap),
 *            joined, cut to the box, and their outlines broken where they run along its edge: land on the left, as a coastline is.
 *   polygons base/water's polygons that OpenStreetMap tags as water as osm.ts asks for them (natural=water, waterway=riverbank,
 *            landuse=reservoir), with the same left out (intermittent, wastewater, covered...): Overture keeps the tags.
 *   rivers   base/water's lines tagged waterway=river.
 *
 * DuckDB runs in a child process of its own (overtureChild.ts), started when a survey wants it and stopped a minute after the last:
 * it takes 150-200 MB while it works, which the server's 1 GB can lend for a while but not keep, and if it crashes the game doesn't.
 *
 * Data © OpenStreetMap contributors (ODbL) and Overture Maps Foundation (CDLA Permissive 2.0).
 */

/** The release read: one, so every cell reads the same Earth. A newer one changes only cells surveyed after it. */
export const OVERTURE_RELEASE = process.env.OVERTURE_RELEASE ?? '2026-10-21.0';
export const OVERTURE_BASE = `s3://overturemaps-us-west-2/release/${OVERTURE_RELEASE}`;
/** How long one cell's water may take before Overpass is asked instead (a cold one takes 5-25 s, Overpass 35-40). */
export const OVERTURE_TIMEOUT_MS = 90_000;
/** The child is stopped this long after its last query: the files it has read stay cached while surveys keep coming. */
const IDLE_MS = 60_000;

let conn: Promise<DuckDBConnection> | null = null;

/**
 * This process's one DuckDB: loading its extensions and the files' footers once makes every query after the first faster.
 * Its memory is capped: past the cap a query spills or fails rather than growing.
 */
export function overtureDb(): Promise<DuckDBConnection> {
  return (conn ??= (async () => {
    const { DuckDBInstance } = await import('@duckdb/node-api');
    const db = await DuckDBInstance.create(':memory:', { memory_limit: process.env.DUCKDB_MEMORY ?? '96MB', threads: process.env.DUCKDB_THREADS ?? '2' });
    const c = await db.connect();
    // (the Dockerfile installs both when the image is built; here it is only a check, or a download on a machine without them)
    await c.run(`INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2'; SET enable_object_cache=true;`);
    return c;
  })().catch((e: unknown) => { conn = null; throw e; }));
}

/**
 * Each file of a type and the box its rows reach, so a query opens only the files that reach its box. Without this DuckDB
 * reads every file's footer first (80 of them, half a minute the first time a server asks). Made by scripts/overture-index.mts,
 * for one release: for another, every file is read.
 */
export type OvertureIndex = { release: string; types: Record<string, [file: string, west: number, east: number, south: number, north: number][]> };
const INDEX_FILE = new URL('./overtureFiles.json', import.meta.url);
let index: OvertureIndex | null | undefined;

/** The files of a type that reach a box, as read_parquet's argument. */
export function overtureFiles(theme: string, type: string, b: { west: number; east: number; south: number; north: number }): string {
  if (index === undefined) { try { index = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8')) as OvertureIndex; } catch { index = null; } }
  const files = index?.release === OVERTURE_RELEASE ? index.types[`${theme}/${type}`] : undefined;
  if (!files) return `'${OVERTURE_BASE}/theme=${theme}/type=${type}/*'`;
  const near = files.filter(([, w, e, s, n]) => w < b.east && e > b.west && s < b.north && n > b.south).map(([f]) => `'${OVERTURE_BASE}/theme=${theme}/type=${type}/${f}'`);
  // (none: a box with nothing in it still needs a file to read nothing from)
  return `[${(near.length ? near : [`'${OVERTURE_BASE}/theme=${theme}/type=${type}/${files[0][0]}'`]).join(', ')}]`;
}

/** Each file of a type and the box its rows reach, from the release's own statistics (for scripts/overture-index.mts). */
export async function indexType(c: DuckDBConnection, theme: string, type: string): Promise<OvertureIndex['types'][string]> {
  const r = await c.runAndReadAll(`
    SELECT file_name, path_in_schema AS p, min(TRY_CAST(stats_min AS DOUBLE)) AS lo, max(TRY_CAST(stats_max AS DOUBLE)) AS hi
    FROM parquet_metadata('${OVERTURE_BASE}/theme=${theme}/type=${type}/*')
    WHERE path_in_schema IN ('bbox, xmin', 'bbox, xmax', 'bbox, ymin', 'bbox, ymax') GROUP BY ALL`);
  const by = new Map<string, Record<string, number>>();
  for (const row of r.getRowObjectsJS() as { file_name: string; p: string; lo: number; hi: number }[]) {
    const f = row.file_name.slice(row.file_name.lastIndexOf('/') + 1), m = by.get(f) ?? by.set(f, {}).get(f)!;
    m[row.p] = row.p.endsWith('min') ? row.lo : row.hi;
  }
  return [...by].sort(([a], [b]) => (a < b ? -1 : 1)).map(([f, m]) => [f, m['bbox, xmin'], m['bbox, xmax'], m['bbox, ymin'], m['bbox, ymax']]);
}

/** A box's longitudes in range: a box across the antimeridian is two, each with the turn that puts it back in the box's own frame. */
export function overtureBoxes(b: GeoBox): { west: number; east: number; south: number; north: number; turn: number }[] {
  const box = (west: number, east: number, turn: number) => ({ west, east, south: b.south, north: b.north, turn });
  if (b.east > 180) return [box(b.west, 180, 0), box(-180, b.east - 360, 360)];
  if (b.west < -180) return [box(b.west + 360, 180, -360), box(-180, b.east, 0)];
  return [box(b.west, b.east, 0)];
}

/** The tags of OpenStreetMap's that say what water is and whether to keep it (as osm.ts reads them). */
const TAGS = ['natural', 'waterway', 'landuse', 'water', 'intermittent', 'seasonal', 'tunnel', 'covered', 'width'] as const;

/** A row of base/water as the query gives it. */
export interface OvertureWaterRow {
  /** GeoJSON of the geometry. */
  geom: string;
  is_intermittent?: boolean | null;
  tags: Partial<Record<(typeof TAGS)[number], string | null>>;
}

/** GeoJSON geometries, as much of them as is read here. */
type Geometry = { type: string; coordinates: unknown; geometries?: Geometry[] };

const polygonsOf = (g: Geometry | null): LonLat[][][] =>
  !g ? [] : g.type === 'Polygon' ? [g.coordinates as LonLat[][]] : g.type === 'MultiPolygon' ? (g.coordinates as LonLat[][][]) : g.type === 'GeometryCollection' ? (g.geometries ?? []).flatMap(polygonsOf) : [];
const linesOf = (g: Geometry | null): LonLat[][] =>
  !g ? [] : g.type === 'LineString' ? [g.coordinates as LonLat[]] : g.type === 'MultiLineString' ? (g.coordinates as LonLat[][]) : [];

const signed = (r: readonly LonLat[]) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return a / 2; };
const open = (r: LonLat[]) => (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r);

/**
 * The land's outlines as coastlines: each ring turned so land is on its left (outer rings anticlockwise, holes clockwise), then
 * broken wherever it runs along the edge of the box it was cut to. What is left is OpenStreetMap's coast: a ring that never
 * touches the edge stays closed (an island, or a lake behind the coast), the rest are lines from edge to edge.
 */
export function coastFromLand(land: Geometry | null, box: { west: number; east: number; south: number; north: number }): LonLat[][] {
  const eps = 1e-9;
  const side = (p: LonLat) => (Math.abs(p[0] - box.west) <= eps ? 1 : 0) | (Math.abs(p[0] - box.east) <= eps ? 2 : 0) | (Math.abs(p[1] - box.south) <= eps ? 4 : 0) | (Math.abs(p[1] - box.north) <= eps ? 8 : 0);
  const out: LonLat[][] = [];
  for (const poly of polygonsOf(land)) poly.forEach((ring0, k) => {
    let ring = open(ring0);
    if (ring.length < 3) return;
    if ((signed(ring) > 0) !== (k === 0)) ring = [...ring].reverse();
    // (a stretch along one side of the box is where the cut was, not a coast)
    const cut = ring.map((p, i) => (side(p) & side(ring[(i + 1) % ring.length])) !== 0);
    const first = cut.indexOf(true);
    if (first < 0) { out.push([...ring, ring[0]]); return; }
    let cur: LonLat[] = [];
    for (let n = 0; n < ring.length; n++) {
      const i = (first + 1 + n) % ring.length;
      cur.push(ring[i]);
      if (cut[i]) { if (cur.length > 1) out.push(cur); cur = []; }
    }
  });
  return out;
}

/**
 * Overture's water as osm.ts's: the land (one geometry, already joined and cut to the box) and the rows of base/water. Every line
 * is thinned by itself, as a way is; outlines are kept whole, as Overpass gives them, so neighbours judge them the same.
 */
export function overtureWater(land: Geometry | null, rows: readonly OvertureWaterRow[], box: { west: number; east: number; south: number; north: number; turn?: number }): RawWater {
  const turn = box.turn ?? 0, moved = (l: LonLat[]) => (turn ? l.map(([lon, lat]) => [lon + turn, lat] as LonLat) : l);
  const out: RawWater = { coast: coastFromLand(land, box).map((l) => moved(thinLine(l))).filter((l) => l.length > 1), polygons: [], rivers: [], brokenRings: 0 };
  for (const row of rows) {
    const t: Record<string, string> = {};
    for (const [k, v] of Object.entries(row.tags)) if (typeof v === 'string') t[k] = v;
    if (row.is_intermittent || leaveOut(t)) continue;
    let g: Geometry;
    try { g = JSON.parse(row.geom) as Geometry; } catch { out.brokenRings++; continue; }
    if (t.waterway === 'river') {
      for (const l of linesOf(g)) { const line = moved(thinLine(l)); if (line.length > 1) out.rivers.push({ line, halfWidth: halfWidthOf(t) }); }
    } else if (t.natural === 'water' || t.waterway === 'riverbank' || t.landuse === 'reservoir') {
      for (const [outer, ...inner] of polygonsOf(g)) {
        const o = open(thinLine(outer));
        if (o.length < 3) continue;
        out.polygons.push({ outer: moved(o), inner: inner.map((r) => moved(open(thinLine(r)))).filter((r) => r.length >= 3) });
      }
    }
  }
  return out;
}

/** Degrees of the box as SQL: what reaches it, by the bbox columns the files are sorted and summarised by. */
const reaches = (b: { west: number; east: number; south: number; north: number }) =>
  `bbox.xmin < ${b.east} AND bbox.xmax > ${b.west} AND bbox.ymin < ${b.north} AND bbox.ymax > ${b.south}`;

const rows = async (c: DuckDBConnection, sql: string) => (await c.runAndReadAll(sql)).getRowObjectsJS() as Record<string, unknown>[];

/** A box's water from Overture, as RawWater, in this process: the network and S3, so never in tests. */
export async function queryOvertureWater(box: GeoBox): Promise<RawWater> {
  const c = await overtureDb();
  const out: RawWater = { coast: [], polygons: [], rivers: [], brokenRings: 0 };
  for (const b of overtureBoxes(box)) {
    const env = `ST_MakeEnvelope(${b.west}, ${b.south}, ${b.east}, ${b.north})`;
    // (each tile thinned by itself before they are joined, about the 6 m osm.ts thins to: the same tile comes out the same for any box)
    const [land] = await rows(c, `
      SELECT ST_AsGeoJSON(ST_Intersection(ST_Union_Agg(ST_Intersection(ST_SimplifyPreserveTopology(geometry, ${6 / 111195} * cos(radians((bbox.ymin + bbox.ymax) / 2))), ${env})), ${env})) AS geom
      FROM read_parquet(${overtureFiles('base', 'land', b)})
      WHERE subtype = 'land' AND class = 'land' AND ${reaches(b)}`);
    const water = await rows(c, `
      SELECT ST_AsGeoJSON(geometry) AS geom, is_intermittent, ${TAGS.map((k) => `source_tags['${k}'] AS "${k}"`).join(', ')}
      FROM read_parquet(${overtureFiles('base', 'water', b)})
      WHERE subtype IN ('lake', 'pond', 'reservoir', 'river', 'water', 'canal', 'stream') AND ${reaches(b)}
        AND (source_tags['natural'] = 'water' OR source_tags['waterway'] IN ('river', 'riverbank') OR source_tags['landuse'] = 'reservoir')`);
    const geom = typeof land?.geom === 'string' ? (JSON.parse(land.geom) as Geometry) : null;
    const part = overtureWater(geom, water.map((r) => ({ geom: String(r.geom), is_intermittent: r.is_intermittent as boolean | null, tags: Object.fromEntries(TAGS.map((k) => [k, r[k] as string | null])) })), b);
    out.coast.push(...part.coast); out.polygons.push(...part.polygons); out.rivers.push(...part.rivers); out.brokenRings += part.brokenRings;
  }
  return out;
}

/** The country (ISO 3166-1) and subdivision (ISO 3166-2) at a place, as Overture's divisions have them. */
export interface Division { country?: string; division?: string }

/**
 * The country and subdivision at a place, in this process: the network and S3, so never in tests. From the nearest named places
 * (towns, neighbourhoods, counties: Overture's division points, which carry both codes) within half a degree, by majority of the
 * nearest five, then within three degrees for empty country; nothing found is {}. Division points rather than their areas: the
 * areas' outlines take ~600 MB to test a point against, the points 1-2 s and the memory this process has. Right but for a few
 * kilometres either side of a border.
 */
export async function queryDivision(at: { lat: number; lon: number }): Promise<Division> {
  const c = await overtureDb();
  for (const d of [0.5, 3]) {
    const b = { west: at.lon - d, east: at.lon + d, south: at.lat - d, north: at.lat + d };
    const near = await rows(c, `
      SELECT country, region FROM read_parquet(${overtureFiles('divisions', 'division', b)}, hive_partitioning=0)
      WHERE bbox.xmin BETWEEN ${b.west} AND ${b.east} AND bbox.ymin BETWEEN ${b.south} AND ${b.north} AND country IS NOT NULL
        AND subtype IN ('locality', 'localadmin', 'county', 'region', 'macrohood', 'neighborhood')
      ORDER BY (bbox.xmin - ${at.lon}) ** 2 + (bbox.ymin - ${at.lat}) ** 2 LIMIT 5`);
    if (!near.length) continue;
    const votes = new Map<string, number>();
    for (const r of near) { const k = `${r.country}|${r.region ?? ''}`; votes.set(k, (votes.get(k) ?? 0) + 1); }
    const [country, division] = [...votes].sort((a, b) => b[1] - a[1])[0][0].split('|');
    return { country, ...(division ? { division } : {}) };
  }
  return {};
}

/** The child, while there is one, and what it has been asked and not answered. */
let child: ChildProcess | null = null, idle: ReturnType<typeof setTimeout> | undefined, asked = 0;
const waiting = new Map<number, { ok: (w: never) => void; no: (e: Error) => void }>();

function stopChild(why: Error): void {
  const c = child;
  child = null;
  clearTimeout(idle);
  c?.kill();
  for (const w of waiting.values()) w.no(why);
  waiting.clear();
}

function theChild(): ChildProcess {
  if (child) return child;
  // (with tsx, as the server runs: the child is TypeScript too)
  const execArgv = process.execArgv.some((a) => a.includes('tsx')) ? process.execArgv : [...process.execArgv, '--import', 'tsx'];
  const c = fork(new URL('./overtureChild.ts', import.meta.url), [], { execArgv, serialization: 'advanced' });
  c.on('message', (m: { id: number; water?: RawWater; division?: Division; error?: string }) => {
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    const got = m.water ?? m.division;
    if (got) w?.ok(got as never); else w?.no(new Error(m.error ?? 'no answer'));
  });
  c.on('exit', (code) => { if (child === c) stopChild(new Error(`Overture's process stopped (${code})`)); });
  c.on('error', (e) => { if (child === c) stopChild(e); });
  return (child = c);
}

/**
 * A box's water from Overture, as RawWater, asked of the child (one query at a time there). Late, the child is stopped and the
 * survey goes on to Overpass: a query can't be stopped any other way that frees its memory.
 */
export function fetchOvertureWater(box: GeoBox, timeoutMs = OVERTURE_TIMEOUT_MS): Promise<RawWater> {
  return ask<RawWater>({ box }, timeoutMs);
}

/** The country and subdivision at a place (queryDivision), asked of the child. */
export function fetchDivision(at: { lat: number; lon: number }, timeoutMs = 30_000): Promise<Division> {
  return ask<Division>({ at }, timeoutMs);
}

function ask<T>(q: { box: GeoBox } | { at: { lat: number; lon: number } }, timeoutMs: number): Promise<T> {
  clearTimeout(idle);
  const c = theChild(), id = ++asked;
  let late: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((ok, no) => {
    late = setTimeout(() => stopChild(new Error(`timed out after ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
    waiting.set(id, { ok: ok as (w: never) => void, no });
    c.send({ id, ...q });
  }).finally(() => {
    clearTimeout(late);
    if (!waiting.size && child) { idle = setTimeout(() => stopChild(new Error('idle')), IDLE_MS); idle.unref?.(); }
  });
}
