import { parentPort, workerData } from 'node:worker_threads';
import { paintPictures, type PaintJob } from './paintJob';

export type { PaintJob } from './paintJob';

const t0 = performance.now(), done = paintPictures(workerData as PaintJob);
parentPort?.postMessage({ ...done, ms: Math.round(performance.now() - t0) });
