import fs from 'node:fs';
import v8 from 'node:v8';
import { Worker } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import { CITY_HEAP_MB, processHeapCap } from '../server/shardPool';

// New York stayed down from 2026-11-14 to 2026-11-17: the Dockerfile ran node with --max-old-space-size=256, which is V8's for
// the whole process and wins over each city thread's own limit (resourceLimits), so every city was held to 470 MB of heap
// whatever CITY_HEAP_MB said, and New York needed more a few seconds after each start.
describe("a city thread's memory", () => {
  it('is not capped for the whole process by the Dockerfile', () => {
    const cmd = fs.readFileSync('Dockerfile', 'utf8').split('\n').filter((l) => /^\s*(CMD|ENTRYPOINT)\b/.test(l) || /^\s*ENV\b.*NODE_OPTIONS/.test(l));
    expect(cmd.length).toBeGreaterThan(0);
    for (const l of cmd) expect(l).not.toMatch(/max[-_]old[-_]space[-_]size/);
  });

  it('notices a cap given to node, on its command line or in NODE_OPTIONS', () => {
    expect(processHeapCap(['--import', 'tsx'], '')).toBeNull();
    expect(processHeapCap(['--max-old-space-size=256', '--import', 'tsx'], '')).toBe(256);
    expect(processHeapCap([], '--enable-source-maps --max_old_space_size=512')).toBe(512);
  });

  it('gets the CITY_HEAP_MB it is started with when node has no cap', async () => {
    expect(processHeapCap()).toBeNull();
    const limit = await new Promise<number>((resolve, reject) => {
      const w = new Worker("require('node:worker_threads').parentPort.postMessage(require('node:v8').getHeapStatistics().heap_size_limit)", { eval: true, resourceLimits: { maxOldGenerationSizeMb: CITY_HEAP_MB } });
      w.once('message', (n: number) => { void w.terminate(); resolve(n); });
      w.once('error', reject);
    });
    expect(limit / 2 ** 20).toBeGreaterThanOrEqual(CITY_HEAP_MB);
    expect(v8.getHeapStatistics().heap_size_limit).toBeGreaterThan(0);
  });
});
