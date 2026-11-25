/**
 * A built-up street moved with the Move tool through the real server (world/moveRoad.ts): a guest lays a few streets, zones
 * them and waits for houses, moves a stretch of the main street 40 m with its houses, checks what players are sent, undoes it
 * and checks it is back, while /health is watched for tick errors.
 *
 *   node --import tsx scripts/move-e2e.mts <empty data dir> [grow seconds=90]
 */
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { startFront } from '../server/front';
import { Registry, savePath, type ShardEntry } from '../server/registry';
import { straight, type V2 } from '../src/net/geometry';
import type { FromServer } from '../src/online/protocol';
import { nearestCell } from '../src/world/grid';
import type { MapRecord } from '../src/world/maps';

const dir = path.resolve(process.argv[2]), GROW = Number(process.argv[3] ?? 90);
const origin = nearestCell({ lat: 12, lon: 12 });
const MAP: MapRecord = { id: 'town', name: 'TOWN', origin: { lat: origin.lat, lon: origin.lon }, onGlobe: true, scale: 1, half: 25000, downtown: { x: 0, y: 0 }, rings: { core: 300, inner: 800 }, water: 'town-water', shared: 'none', sea: 'none' };
{
  const r = new Registry(dir), d = 0.4, o = MAP.origin;
  const e: ShardEntry = { id: MAP.id, name: MAP.name, map: MAP, save: savePath(MAP.id), terrain: `shards/${MAP.id}/terrain.json` };
  fs.mkdirSync(path.join(dir, 'shards', MAP.id), { recursive: true });
  fs.writeFileSync(path.join(dir, e.terrain!), JSON.stringify({ map: MAP, outlines: { land: [[[o.lon - d, o.lat - d], [o.lon + d, o.lat - d], [o.lon + d, o.lat + d], [o.lon - d, o.lat + d]]] }, sea: false }));
  r.add(e);
}
const errors: string[] = [];
const err0 = console.error;
console.error = (...a: unknown[]) => { errors.push(a.map(String).join(' ').slice(0, 400)); err0(...a); };
const front = await startFront({ port: 0, dataDir: dir, energy: new Energy(true), shutdownMs: 15000, awake: true });
const api = `http://127.0.0.1:${front.port}`;
for (const s of front.shards.values()) while (s.state !== 'ready') await new Promise((r) => setTimeout(r, 50));
const health = async () => (await (await fetch(`${api}/health?shard=town`)).json()) as Record<string, number>;
const token = ((await (await fetch(`${api}/api/guest`, { method: 'POST', headers: { 'X-Forwarded-For': '10.9.0.1' }, body: '{}' })).json()) as { token: string }).token;
const ws = new WebSocket(`ws://127.0.0.1:${front.port}/?shard=town`);
const got: FromServer[] = [];
let buildings = 0;
ws.on('message', (data, binary) => {
  if (binary) return;
  const m = JSON.parse(String(data)) as FromServer;
  got.push(m);
  if (m.type === 'world' && Array.isArray((m as { add?: unknown[] }).add)) buildings += (m as { add: unknown[] }).add.length;
});
await new Promise<void>((r) => ws.once('open', () => r()));
ws.send(JSON.stringify({ type: 'hello', token }));
ws.send(JSON.stringify({ type: 'view', x0: -600, x1: 600, y0: -400, y1: 400 }));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function cmd(c: unknown): Promise<{ ok: boolean; text: string; ms: number }> {
  const from = got.length, t = performance.now();
  ws.send(JSON.stringify({ type: 'cmd', cmd: c }));
  for (;;) {
    const m = got.slice(from).find((x) => x.type === 'result') as { ok: boolean; text: string } | undefined;
    if (m) return { ok: m.ok, text: m.text, ms: performance.now() - t };
    await sleep(5);
  }
}
const road = (a: V2, b: V2, type = 'street', then?: V2[]) => ({ t: 'road', type, level: 0, bridge: 'auto', c: straight(a, b), ...(then ? { then: then.map((p, k) => straight(k ? then[k - 1] : b, p)) } : {}) });
// (each building as players last heard of it, by id)
const seen = new Map<number, { ox: number; oy: number }>();
ws.on('message', (data, binary) => {
  if (binary) return;
  const m = JSON.parse(String(data)) as { type: string; add?: { id: number; ox: number; oy: number }[] };
  for (const b of m.add ?? []) if (b && typeof b.id === 'number') seen.set(b.id, { ox: b.ox, oy: b.oy });
});
// The town: a main street along y = 0 with cross streets every 100 m, zoned both sides.
for (let x = -300; x < 300; x += 200) await cmd(road({ x, y: 0 }, { x: x + 200, y: 0 }));
for (let x = -300; x <= 300; x += 200) console.log('cross', x, (await cmd(road({ x, y: -150 }, { x, y: 150 }))).text.slice(0, 60));
for (let x = -250; x < 300; x += 50) for (const y of [8, -8]) await cmd({ t: 'zone', p: { x, y }, zone: 'res-low' });
console.log('zoned; growing for', GROW, 's');
for (let k = 0; k < GROW; k += 10) { await sleep(10_000); ws.send(JSON.stringify({ type: 'resync' })); await sleep(200); console.log(`  ${k + 10}s: ${buildings} buildings`); }
const h0 = await health();
ws.send(JSON.stringify({ type: 'resync' }));
await sleep(1000);
const along = [...seen].filter(([, b]) => Math.abs(b.oy) < 30 && b.ox > -100 && b.ox < 100).map(([id]) => id);
const was = new Map(along.map((id) => [id, { ...seen.get(id)! }]));
console.log('buildings along the stretch from x -100 to 100:', along.length);
const r = await cmd({ t: 'move', p: { x: 0, y: 0 }, d: { x: 0, y: 40 } });
console.log(`move: ${r.ok ? 'ok' : 'REFUSED'} in ${r.ms.toFixed(0)} ms: ${r.text}`);
await sleep(2000);
const shifted = along.filter((id) => seen.get(id) && Math.abs(seen.get(id)!.oy - was.get(id)!.oy - 40) < 0.01).length;
console.log(`players were told ${shifted} of ${along.length} moved 40 m`);
const from = got.length;
ws.send(JSON.stringify({ type: 'undo' }));
await sleep(2000);
console.log('undo said', JSON.stringify(got.slice(from).filter((m) => m.type === 'result')).slice(0, 200));
const back = along.filter((id) => seen.get(id) && Math.abs(seen.get(id)!.oy - was.get(id)!.oy) < 0.01).length;
console.log(`players were told ${back} of ${along.length} are back`);
await sleep(3000);
const h1 = await health();
console.log(`tick errors ${h0.tickErrors} -> ${h1.tickErrors}; console errors: ${errors.length}`);
for (const e of errors.slice(0, 10)) console.log('  ', e);
ws.terminate();
await front.shutdown();
process.exit(0);
