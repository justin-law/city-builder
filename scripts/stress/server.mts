/**
 * The game server for a stress run: the same front as `npm start` (server/front.ts), with two differences.
 *
 *  - Offline surveys (default): a cell nobody has surveyed is never fetched from the internet (Overpass, Natural Earth). An edit
 *    there builds it on plain land, as one would before its survey came in. ONLINE_TERRAIN=1 asks the internet as the live server does.
 *  - It stops cleanly when the file STOP_FILE appears (Windows has no SIGTERM a child can catch), saving as it would on a deploy.
 *
 *   PORT=8790 DATA_DIR=../stress-data-run MEMORY_MB=1024 STOP_FILE=run/stop node --import tsx scripts/stress/server.mts
 *
 * MEMORY_MB and CITY_HEAP_MB are read by the server itself (front.ts, shardPool.ts): set them in the environment.
 */
import fs from 'node:fs';
import { startFront } from '../../server/front';

const offline = process.env.ONLINE_TERRAIN !== '1';
const stopFile = process.env.STOP_FILE;
const front = await startFront({
  port: Number(process.env.PORT ?? 8790),
  dataDir: process.env.DATA_DIR ?? '../stress-data-run',
  ...(offline ? { terrain: { fetch: (async () => { throw new Error('offline (stress run)'); }) as typeof fetch, sleep: async () => {} } } : {}),
});
console.log(`STRESS SERVER READY port=${front.port} pid=${process.pid} offline=${offline}`);

let stopping = false;
async function stop(why: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(`STRESS SERVER STOPPING (${why})`);
  const failed = await front.shutdown();
  console.log(`STRESS SERVER STOPPED${failed.length ? `, no save from ${failed.join(', ')}` : ''}`);
  process.exit(0);
}
if (stopFile) setInterval(() => { if (fs.existsSync(stopFile)) void stop('stop file'); }, 250);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => void stop(sig));
process.on('uncaughtException', (e) => { console.error('STRESS SERVER CRASHED', e); process.exit(1); });
