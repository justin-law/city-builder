import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import type { RoadNetwork } from '../src/net/network';
import { classOf, OVERVIEW_LODS, overviewLod, type OverviewPiece } from '../src/world/overview';
import type { PlaneCell } from '../src/world/plane';

/**
 * A built cell's overview on disk beside its save (world/overview.ts), kept small and counted in the disk budget with everything else in the
 * data folder. The world writes it and the front only ever reads the files: drawing a cell from far off doesn't wake it.
 */
const fileOf = (dir: string, lod: number) => path.join(dir, `overview-${lod}.json.gz`);

/** Work it out: the sums only, for the world's thread. */
export function overviewOf(net: RoadNetwork, buildings: Iterable<{ ox: number; oy: number }>, c: PlaneCell): string[] {
  const k = 1 / c.k, pieces: OverviewPiece[] = [];
  for (const s of net.segs.values()) {
    if (s.link) continue;
    const q = net.cubic(s), len = Math.hypot(q.p3.x - q.p0.x, q.p3.y - q.p0.y) * k, steps = Math.max(1, Math.min(10, Math.ceil(len / 80))), pts: { x: number; y: number }[] = [];
    for (let i = 0; i <= steps; i++) { const p = net.pointAt(s, i / steps); pts.push({ x: p.x * k, y: p.y * k }); }
    pieces.push({ a: s.a, b: s.b, cls: classOf(s.type), pts });
  }
  const homes: { x: number; y: number }[] = [];
  for (const b of buildings) homes.push({ x: b.ox * k, y: b.oy * k });
  return OVERVIEW_LODS.map((_, level) => JSON.stringify(overviewLod(level, pieces, homes, (c.half * 2) * k)));
}

/** Write it, a level at a time and each whole or not at all, off the world's thread. */
export async function writeOverview(dir: string, levels: string[]): Promise<number> {
  let bytes = 0;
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

/** GET /api/overview: which cells have an overview. `cells`: each with a place on the plane and its save's folder. */
export function overviewIndex(cells: { id: string; dir: string }[]): { id: string; rev: string }[] {
  const out: { id: string; rev: string }[] = [];
  for (const c of cells) {
    try { out.push({ id: c.id, rev: revOf(fs.statSync(fileOf(c.dir, 0))) }); } catch { /* nothing built, or nothing written yet */ }
  }
  return out;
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
