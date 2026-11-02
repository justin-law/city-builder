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

let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    void front.shutdown().finally(() => process.exit(0));
  });
}
