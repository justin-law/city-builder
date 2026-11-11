/**
 * The thread the gazetteer of real places is kept and searched in (realPlaces.ts): read once when the thread starts.
 */
import { parentPort, workerData } from 'node:worker_threads';
import type { LatLon } from '../src/world/geo';
import { readRealPlaces } from './realPlaces';

const file = (workerData as { file: string }).file;
const places = readRealPlaces(file.startsWith('file:') ? new URL(file) : file);
parentPort!.on('message', (m: { id: number; q: string; near: LatLon | null; limit: number }) => {
  if (!places) { parentPort!.postMessage({ id: m.id, error: 'There is no list of places on this server.' }); return; }
  try { parentPort!.postMessage({ id: m.id, list: places.find(m.q, m.near, m.limit) }); }
  catch (e) { parentPort!.postMessage({ id: m.id, error: e instanceof Error ? e.message : String(e) }); }
});
