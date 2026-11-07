import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import type { RoadNetwork } from '../src/net/network';
import { classOf, OVERVIEW_LODS, overviewLod, type OverviewPiece } from '../src/world/overview';
import type { PlaneCell } from '../src/world/plane';
import { NO_WATER_FILE } from './paintJob';

/**
 * A built cell's overview on disk beside its save (world/overview.ts), kept small and counted in the disk budget with everything else in the
 * data folder. The world writes it and the front only ever reads the files: drawing a cell from far off doesn't wake it.
 */
const fileOf = (dir: string, lod: number) => path.join(dir, `overview-${lod}.json.gz`);

/** Work it out: the sums only, for the world's thread. */
export function overviewOf(net: RoadNetwork, c: PlaneCell): string[] {
  const k = 1 / c.k, pieces: OverviewPiece[] = [];
  for (const s of net.segs.values()) {
    if (s.link) continue;
    const q = net.cubic(s), len = Math.hypot(q.p3.x - q.p0.x, q.p3.y - q.p0.y) * k, steps = Math.max(1, Math.min(10, Math.ceil(len / 80))), pts: { x: number; y: number }[] = [];
    for (let i = 0; i <= steps; i++) { const p = net.pointAt(s, i / steps); pts.push({ x: p.x * k, y: p.y * k }); }
    pieces.push({ a: s.a, b: s.b, cls: classOf(s.type), pts });
  }
  return OVERVIEW_LODS.map((_, level) => JSON.stringify(overviewLod(level, pieces)));
}

/** Where a city is and how much ground it covers (square metres of buildings), for the globe to show it by. */
export function cityOf(footprints: number[][]): { x: number; y: number; area: number } | null {
  if (!footprints.length) return null;
  let x = 0, y = 0, area = 0;
  for (const f of footprints) {
    x += (f[1] + f[3] + f[5] + f[7]) / 4;
    y += (f[2] + f[4] + f[6] + f[8]) / 4;
    area += Math.abs((f[3] - f[1]) * (f[8] - f[2]) - (f[7] - f[1]) * (f[4] - f[2]));
  }
  return { x: Math.round(x / footprints.length), y: Math.round(y / footprints.length), area: Math.round(area) };
}

/** Write it, a level at a time and each whole or not at all, off the world's thread. */
export async function writeOverview(dir: string, levels: string[], footprints?: number[][]): Promise<number> {
  let bytes = 0;
  // (what the painter goes on: server/painter.ts)
  if (footprints) {
    const input = path.join(dir, 'real-input.json.gz'), gz = await new Promise<Buffer>((done, fail) => zlib.gzip(JSON.stringify(footprints), (e, b) => (e ? fail(e) : done(b))));
    await fs.promises.writeFile(`${input}.tmp`, gz);
    await fs.promises.rename(`${input}.tmp`, input);
    await fs.promises.writeFile(path.join(dir, 'overview-city.json'), JSON.stringify(cityOf(footprints)));
    bytes += gz.length;
  }
  for (let lod = 0; lod < levels.length; lod++) {
    const gz = await new Promise<Buffer>((done, fail) => zlib.gzip(levels[lod], { level: 9 }, (e, b) => (e ? fail(e) : done(b))));
    const tmp = `${fileOf(dir, lod)}.tmp`;
    await fs.promises.writeFile(tmp, gz);
    await fs.promises.rename(tmp, fileOf(dir, lod));
    bytes += gz.length;
  }
  return bytes;
}

/** Nothing to show: no files either. */
export const clearOverview = (dir: string): void => { for (let lod = 0; lod < OVERVIEW_LODS.length; lod++) fs.rmSync(fileOf(dir, lod), { force: true }); };

export const hasOverview = (dir: string): boolean => fs.existsSync(fileOf(dir, OVERVIEW_LODS.length - 1));

/** A revision for what is on disk: it changes when the file does. */
const revOf = (st: fs.Stats) => `${Math.round(st.mtimeMs).toString(36)}-${st.size.toString(36)}`;

const revAt = (f: string): string => { try { return revOf(fs.statSync(f)); } catch { return ''; } };
/** A cell from far off. `noWater`: its picture has no water in it yet (paintJob.ts NO_WATER_FILE), so the tiles keep their own there. */
export interface OverviewEntry { id: string; rev: string; real: string; built: boolean; city: { x: number; y: number; area: number } | null; noWater?: true }

/** GET /api/overview: what there is to show of cells from far off: their roads, their pictures, and whether anything is built. */
export function overviewIndex(cells: { id: string; dir: string; built: boolean }[]): OverviewEntry[] {
  const out: OverviewEntry[] = [];
  for (const c of cells) {
    const rev = revAt(fileOf(c.dir, 0)), real = revAt(path.join(c.dir, 'real-2.png'));
    let city = null;
    try { city = JSON.parse(fs.readFileSync(path.join(c.dir, 'overview-city.json'), 'utf8')) as { x: number; y: number; area: number } | null; } catch { /* nothing built, or nothing written yet */ }
    if (rev || real) out.push({ id: c.id, rev, real, built: c.built && !!rev, city, ...(real && fs.existsSync(path.join(c.dir, NO_WATER_FILE)) ? { noWater: true as const } : {}) });
  }
  return out;
}

/** GET /api/real/<cell>?lod=n: a cell's picture. */
export function serveReal(req: http.IncomingMessage, res: http.ServerResponse, dir: string | null, lod: number): void {
  if (!dir || !Number.isInteger(lod) || lod < 0 || lod > 2) { res.statusCode = 404; res.end('{}'); return; }
  const file = path.join(dir, `real-${lod}.png`);
  let st: fs.Stats;
  try { st = fs.statSync(file); } catch { res.statusCode = 404; res.end('{}'); return; }
  const tag = `"${revOf(st)}"`;
  res.setHeader('ETag', tag);
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Content-Type', 'image/png');
  if (req.headers['if-none-match'] === tag) { res.statusCode = 304; res.end(); return; }
  res.setHeader('Content-Length', st.size);
  fs.createReadStream(file).pipe(res);
}

/** GET /api/overview/<cell>?lod=n: the file as it is, with an ETag. */
export function serveOverview(req: http.IncomingMessage, res: http.ServerResponse, dir: string | null, lod: number): void {
  if (!dir || !Number.isInteger(lod) || lod < 0 || lod >= OVERVIEW_LODS.length) { res.statusCode = 404; res.end('{}'); return; }
  const file = fileOf(dir, lod);
  let st: fs.Stats;
  try { st = fs.statSync(file); } catch { res.statusCode = 404; res.end('{}'); return; }
  const tag = `"${revOf(st)}"`;
  res.setHeader('ETag', tag);
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Vary', 'Accept-Encoding');
  if (req.headers['if-none-match'] === tag) { res.statusCode = 304; res.end(); return; }
  if (/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', st.size);
    fs.createReadStream(file).pipe(res);
  } else fs.createReadStream(file).pipe(zlib.createGunzip()).pipe(res);
}
