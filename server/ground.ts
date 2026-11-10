import type http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { cellNamed } from '../src/world/plane';
import { cellGround } from './terrain/cover';

/**
 * The colour of a cell's ground, for browsers (docs/LAND_COLOUR.md). GET /api/ground/<cell>: what it is made of and its climate
 * (server/terrain/cover.ts GroundData). It depends only on the place, so it is made on demand, kept in the terrain cache, and any server says the
 * same of a cell; it is cosmetic, so unlike a cell's water it isn't frozen with what is built on it.
 */
export function serveGround(req: http.IncomingMessage, res: http.ServerResponse, dataDir: string, id: string): void {
  const c = cellNamed(id);
  if (!c) { res.statusCode = 404; res.end('{}'); return; }
  cellGround(c, path.join(dataDir, 'terrain-cache'))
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
