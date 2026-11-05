import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { PaintJob } from './paintWorker';

/** How long after asking a cell is painted, so that a burst of edits or a run of surveys comes to one picture each. */
const WAIT_MS = 5000;

/** Paints cells one at a time, on a thread that ends with each: what is asked for twice is painted once. */
export class Painter {
  private queue = new Map<string, PaintJob>();
  private timer?: ReturnType<typeof setTimeout>;
  private worker: Worker | null = null;
  private stopped = false;
  /** The last one, for the figures. */
  last: { id: string; bytes: number; ms: number; buildings: number } | null = null;

  constructor(private readonly waitMs = WAIT_MS) {}

  /** `first`: ahead of what is waiting. What people have built goes before land nobody has touched. */
  ask(id: string, job: PaintJob, first = false): void {
    if (this.stopped) return;
    this.queue.delete(id);
    if (first) this.queue = new Map([[id, job], ...this.queue]);
    else this.queue.set(id, job);
    this.schedule();
  }

  /** What is waiting, in order. */
  get waiting(): string[] { return [...this.queue.keys()]; }

  private schedule(): void {
    if (this.timer || this.worker || this.stopped || !this.queue.size) return;
    this.timer = setTimeout(() => { this.timer = undefined; this.next(); }, this.waitMs);
    this.timer.unref?.();
  }

  private next(): void {
    const first = this.queue.entries().next().value;
    if (!first || this.stopped) return;
    const [id, job] = first;
    this.queue.delete(id);
    const w = new Worker(new URL('./paintWorker.ts', import.meta.url), { execArgv: ['--import', 'tsx'], workerData: job, resourceLimits: { maxOldGenerationSizeMb: 512 } });
    this.worker = w;
    w.unref();
    w.on('message', (m: { bytes: number; ms: number; buildings: number }) => { this.last = { id, ...m }; console.log(`Painted ${id}: ${Math.round(m.bytes / 1024)} KB, ${m.buildings} buildings, ${m.ms} ms.`); });
    w.on('error', (e) => console.error(`Could not paint ${id}.`, e));
    w.on('exit', () => { if (this.worker === w) this.worker = null; this.schedule(); });
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    void this.worker?.terminate();
  }
}

/** Is there a picture of this cell as it is now? (Its buildings as last written, or nothing to go on but its survey.) */
export function paintedUpToDate(dir: string): boolean {
  try {
    const pic = fs.statSync(path.join(dir, 'real-2.png')).mtimeMs, input = path.join(dir, 'real-input.json.gz');
    return !fs.existsSync(input) || fs.statSync(input).mtimeMs <= pic;
  } catch { return false; }
}
