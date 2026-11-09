/**
 * The server for a memory hold, watched from inside: the real front (in this process) with every city in its thread, offline
 * surveys, and once a minute a full collection in the front and in each awake city, written down with the process's RSS.
 * At the minutes in SNAP (default 2,20,40,60) it also writes a heap snapshot of each awake city and of the front, for
 * scripts/heap-diff.mts. The players come from elsewhere: scripts/stress/run.mts --server http://localhost:8790 --pid <pid>.
 *
 *   PORT=8790 DATA_DIR=<a copy of a data folder> MEMORY_MB=1024 OUT=<folder> [SNAP=2,20,40,60] node --expose-gc --import tsx scripts/hold-snap.mts
 *
 * It stops (saving) when OUT/stop appears.
 */
import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import type { Worker } from 'node:worker_threads';
import { startFront } from '../server/front';

const OUT = path.resolve(process.env.OUT ?? 'hold-out');
fs.mkdirSync(OUT, { recursive: true });
const SNAP = new Set((process.env.SNAP ?? '2,20,40,60').split(',').map(Number));
const gc = (globalThis as { gc?: () => void }).gc;
if (!gc) console.warn('Run with --expose-gc: the heap figures are not after a collection otherwise.');
const front = await startFront({
  port: Number(process.env.PORT ?? 8790), dataDir: process.env.DATA_DIR ?? '../stress-data-hold',
  terrain: { fetch: (async () => { throw new Error('offline (hold)'); }) as typeof fetch, sleep: async () => {} },
});
console.log(`HOLD SERVER READY port=${front.port} pid=${process.pid}`);
const workerOf = (id: string) => (front.shards.get(id) as unknown as { worker: Worker }).worker;
const mb = (n: number) => Math.round(n / 1048576);
const t0 = Date.now();

async function sample(min: number): Promise<void> {
  gc?.();
  const cities: Record<string, unknown> = {};
  for (const s of front.shards.values()) {
    if (s.state !== 'ready') continue;
    const h = await s.call<{ used: number; total: number }>('heap', undefined, 60_000).catch(() => null);
    const health = await s.call<{ buildings: number; vehicles: number; syncs: number; online?: number }>('health', undefined, 30_000).catch(() => null);
    cities[s.id] = { heapMb: h ? mb(h.used) : null, totalMb: h ? mb(h.total) : null, buildings: health?.buildings, vehicles: health?.vehicles, syncs: health?.syncs };
  }
  const m = process.memoryUsage();
  const line = { min, at: new Date().toISOString(), rssMb: mb(m.rss), frontHeapMb: mb(m.heapUsed), externalMb: mb(m.external), cities };
  fs.appendFileSync(path.join(OUT, 'memory.jsonl'), JSON.stringify(line) + '\n');
  console.log(`HOLD ${JSON.stringify(line)}`);
  if (SNAP.has(min)) {
    for (const s of front.shards.values()) {
      if (s.state !== 'ready') continue;
      const file = path.join(OUT, `${s.id}-${min}min.heapsnapshot`);
      const stream = await workerOf(s.id).getHeapSnapshot();
      await new Promise<void>((res, rej) => { const f = fs.createWriteStream(file); stream.pipe(f); f.on('finish', () => res()); f.on('error', rej); });
    }
    v8.writeHeapSnapshot(path.join(OUT, `front-${min}min.heapsnapshot`));
    console.log(`HOLD snapshots at ${min} min`);
  }
}
let min = 0, busy = false;
setInterval(() => {
  const now = Math.floor((Date.now() - t0) / 60_000);
  if (now <= min || busy) return;
  min = now; busy = true;
  void sample(now).catch((e: Error) => console.error(`HOLD sample failed: ${e.message}`)).finally(() => { busy = false; });
}, 1000);
let stopping = false;
setInterval(async () => {
  if (stopping || !fs.existsSync(path.join(OUT, 'stop'))) return;
  stopping = true;
  console.log('HOLD SERVER STOPPING');
  await front.shutdown();
  process.exit(0);
}, 500);
