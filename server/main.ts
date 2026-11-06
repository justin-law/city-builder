/**
 * The game server: every city on one port (front.ts).
 *
 *   npm run build && npm start        (PORT, default 8787; DATA_DIR, default ./data)
 */
import { startFront } from './front';

const front = await startFront({ port: Number(process.env.PORT ?? 8787), dataDir: process.env.DATA_DIR ?? 'data' }).catch((e: unknown) => {
  console.error('The server could not start.', e);
  process.exit(1);
});

const memory = () => { const m = process.memoryUsage(); return `rss ${Math.round(m.rss / 1e6)} MB, heap ${Math.round(m.heapUsed / 1e6)} MB, up ${Math.round(process.uptime())} s`; };
let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    console.log(`${sig}: saving and stopping (${memory()})`);
    void front.shutdown().finally(() => process.exit(0));
  });
}
// What brought the server down, with how it stood, before it goes (as it would have anyway: past this, nothing can be trusted).
process.on('uncaughtException', (e, origin) => {
  console.error(`The server is stopping: ${origin === 'unhandledRejection' ? 'a promise failed with nothing to catch it' : 'an error nothing caught'} (${memory()})`, e);
  process.exit(1);
});
