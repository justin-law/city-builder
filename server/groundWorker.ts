import { parentPort } from 'node:worker_threads';
import { cellNamed } from '../src/world/plane';
import { cellGround } from './terrain/cover';

/** Works out a cell's ground (server/ground.ts) off the front's thread: asked by cell, answered by the asking's number. */
parentPort?.on('message', (m: { n: number; cell: string; cacheDir: string }) => {
  const c = cellNamed(m.cell);
  if (!c) { parentPort?.postMessage({ n: m.n, ok: false, error: `No such cell: ${m.cell}` }); return; }
  cellGround(c, m.cacheDir).then(
    (g) => parentPort?.postMessage({ n: m.n, ok: true, g }),
    (e: unknown) => parentPort?.postMessage({ n: m.n, ok: false, error: e instanceof Error ? e.message : String(e) }),
  );
});
