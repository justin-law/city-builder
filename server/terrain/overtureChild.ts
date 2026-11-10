/**
 * The process DuckDB runs in for terrain/overture.ts: it answers one box's water at a time, and goes when the server does.
 */
import type { GeoBox } from './elevation';
import { queryOvertureWater } from './overture';

let queue: Promise<unknown> = Promise.resolve();
process.on('message', (m: { id: number; box: GeoBox }) => {
  queue = queue.then(async () => {
    try { process.send!({ id: m.id, water: await queryOvertureWater(m.box) }); }
    catch (e) { process.send!({ id: m.id, error: e instanceof Error ? e.message : String(e) }); }
  });
});
process.on('disconnect', () => process.exit(0));
