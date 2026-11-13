/**
 * The game server: every city on one port (front.ts).
 *
 *   npm run build && npm start        (PORT, default 8787; DATA_DIR, default ./data)
 */
import { faults } from './faults';
import { startFront } from './front';

const front = await startFront({ port: Number(process.env.PORT ?? 8787), dataDir: process.env.DATA_DIR ?? 'data', lookUpRegions: true }).catch((e: unknown) => {
  console.error('The server could not start.', e);
  process.exit(1);
});

/** How the server stood, for its last words: the health line, and the last few slow ticks in any city. */
const lastWords = () => {
  let health: string;
  try { health = front.healthLine(); } catch { const m = process.memoryUsage(); health = `rss ${Math.round(m.rss / 1e6)} MB, heap ${Math.round(m.heapUsed / 1e6)} MB, up ${Math.round(process.uptime())} s`; }
  return `${health}${faults.slowTicks.length ? `\nThe last slow ticks:\n  ${faults.slowTicks.join('\n  ')}` : '\nNo slow ticks.'}`;
};
let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    console.log(`${sig}: saving and stopping. ${lastWords()}`);
    void front.shutdown().finally(() => process.exit(0));
  });
}
// A promise that failed with nothing to catch it: written down and counted (/health), and the server carries on. (Left to
// node, it would end the server, and every city with it, for what is nearly always one player's request gone wrong.)
process.on('unhandledRejection', (reason) => {
  faults.unhandledRejections++;
  console.error(`A promise failed with nothing to catch it (${faults.unhandledRejections} so far). ${lastWords()}`, reason instanceof Error ? reason.stack : reason);
});
// What brought the server down, with how it stood, before it goes (as it would have anyway: past this, nothing can be trusted).
process.on('uncaughtException', (e) => {
  console.error(`The server is stopping: an error nothing caught. ${lastWords()}`, e);
  process.exit(1);
});
