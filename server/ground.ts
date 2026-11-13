import type http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { Worker } from 'node:worker_threads';
import { cellNamed } from '../src/world/plane';
import { cachedGround, type GroundData } from './terrain/cover';

/**
 * Making a cell's ground is seconds of decoding and drawing pictures, done once a cell: on the front's thread it held up every message to every
 * player meanwhile (a city's roads and buildings, arriving as a player flew into a place nobody had been, waited behind its ground). So it is
 * made on a thread of its own, one cell after another; what is in the cache is read here.
 */
let worker: Worker | null = null, asked = 0;
const waiting = new Map<number, { resolve(g: GroundData): void; reject(e: Error): void }>();
const making = new Map<string, Promise<GroundData>>();
function groundOffThread(id: string, cacheDir: string): Promise<GroundData> {
  let p = making.get(id);
  if (p) return p;
  if (!worker) {
    const w = (worker = new Worker(new URL('./groundWorker.ts', import.meta.url), { execArgv: ['--import', 'tsx'] }));
    w.unref();
    w.on('message', (m: { n: number; ok: boolean; g?: GroundData; error?: string }) => {
      const q = waiting.get(m.n);
      waiting.delete(m.n);
      if (m.ok && m.g) q?.resolve(m.g); else q?.reject(new Error(m.error ?? 'no ground'));
    });
    // (gone: what it was making is tried again on a new one when next asked for)
    const gone = (e: Error) => { if (worker === w) worker = null; for (const q of waiting.values()) q.reject(e); waiting.clear(); };
    w.on('error', gone);
    w.on('exit', () => gone(new Error('The ground thread stopped.')));
  }
  const n = ++asked;
  p = new Promise<GroundData>((resolve, reject) => { waiting.set(n, { resolve, reject }); worker!.postMessage({ n, cell: id, cacheDir }); })
    .finally(() => making.delete(id));
  making.set(id, p);
  return p;
}

/**
 * The colour of a cell's ground, for browsers (docs/LAND_COLOUR.md). GET /api/ground/<cell>: what it is made of and its climate
 * (server/terrain/cover.ts GroundData). It depends only on the place, so it is made on demand, kept in the terrain cache, and any server says the
 * same of a cell; it is cosmetic, so unlike a cell's water it isn't frozen with what is built on it.
 */
export function serveGround(req: http.IncomingMessage, res: http.ServerResponse, dataDir: string, id: string): void {
  const c = cellNamed(id);
  if (!c) { res.statusCode = 404; res.end('{}'); return; }
  const dir = path.join(dataDir, 'terrain-cache'), had = cachedGround(c, dir);
  (had ? Promise.resolve(had) : groundOffThread(id, dir))
    .then((g) => {
      const { report, ...sent } = g;
      void report;
      res.setHeader('Cache-Control', 'public, max-age=86400');
      const body = Buffer.from(JSON.stringify(sent));
      if (/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) { res.setHeader('Content-Encoding', 'gzip'); res.end(zlib.gzipSync(body)); } else res.end(body);
    })
    .catch((e: unknown) => { console.warn(`No ground for ${id}: ${e instanceof Error ? e.message : String(e)}`); res.statusCode = 503; res.end('{}'); });
}

/**
 * Which month the ground shows (docs/LAND_COLOUR.md), from the server's SEASON setting: 'auto' (the default) the real month, or 'summer' or
 * 'winter' the middle of that season wherever it is. Browsers are told on GET /api/world, with this month, so all of them show the same.
 */
export function seasonNow(env = process.env.SEASON, now = new Date()): { season: 'auto' | 'summer' | 'winter'; month: number } {
  const season = env === 'summer' || env === 'winter' ? env : 'auto';
  return { season, month: now.getUTCMonth() };
}
