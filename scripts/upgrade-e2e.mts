/**
 * An avenue drawn over a built-up street through the real server: a guest lays a grid of streets and zones it, waits for it
 * to fill up, then upgrades the long street through the middle (in strokes, as the road tool sends them, some
 * overlapping what is already avenue), undoes, and does it again, while /health is watched for tick errors.
 *
 *   node --import tsx scripts/upgrade-e2e.mts <empty data dir> [grow seconds=90]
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
  if (m.type === 'world' && Array.isArray((m as { buildings?: unknown[] }).buildings)) buildings = Math.max(buildings, (m as { buildings: unknown[] }).buildings.length);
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

// The town: a main street from x = -500 to 500 along y = 0, cut in pieces, with cross streets every 100 m, and back streets at y = +-120.
for (let x = -500; x < 500; x += 250) console.log('main', (await cmd(road({ x, y: 0 }, { x: x + 250, y: 0 }))).text);
for (const y of [-120, 120]) for (let x = -500; x < 500; x += 250) await cmd(road({ x, y }, { x: x + 250, y }));
for (let x = -500; x <= 500; x += 100) console.log('cross', x, (await cmd(road({ x, y: -120 }, { x, y: 120 }))).text.slice(0, 60));
for (let x = -450; x < 500; x += 100) for (const y of [-60, 60]) {
  await cmd({ t: 'zone', p: { x, y: y > 0 ? 8 : -8 }, zone: x % 200 ? 'res-med' : 'com-med' });
  await cmd({ t: 'zone', p: { x, y: y > 0 ? 112 : -112 }, zone: 'res-low' });
}
console.log('zoned; growing for', GROW, 's');
for (let k = 0; k < GROW; k += 10) { await sleep(10_000); ws.send(JSON.stringify({ type: 'resync' })); await sleep(200); console.log(`  ${k + 10}s: ${buildings} buildings`, JSON.stringify(await health()).slice(0, 200)); }

const h0 = await health();
console.log('before upgrading:', buildings, 'buildings; health', JSON.stringify(h0));
// Upgrade the main street: three strokes, each of 3 pieces, the later ones starting back over what is avenue already.
const strokes: [V2, V2[]][] = [
  [{ x: -500, y: 0 }, [{ x: -350, y: 0 }, { x: -200, y: 0 }, { x: -50, y: 0 }]],
  [{ x: -150, y: 0 }, [{ x: 0, y: 0 }, { x: 150, y: 0 }, { x: 300, y: 0 }]],
  [{ x: 200, y: 0 }, [{ x: 300, y: 0 }, { x: 400, y: 0 }, { x: 500, y: 0 }]],
];
for (const [a, rest] of strokes) {
  const r = await cmd(road(a, rest[0], 'avenue', rest.slice(1)));
  console.log(`avenue stroke from ${a.x}: ${r.ok ? 'ok' : 'REFUSED'} in ${r.ms.toFixed(0)} ms: ${r.text.slice(0, 120)}`);
  await sleep(1500);
}
console.log('undo:', (await cmd({ t: 'skip' })).text.slice(0, 40));
const from = got.length;
ws.send(JSON.stringify({ type: 'undo' }));
await sleep(1500);
console.log('undo said', JSON.stringify(got.slice(from).filter((m) => m.type === 'result')).slice(0, 200));
for (const [a, rest] of strokes) {
  const r = await cmd(road(a, rest[0], 'avenue', rest.slice(1)));
  console.log(`again from ${a.x}: ${r.ok ? 'ok' : 'REFUSED'} in ${r.ms.toFixed(0)} ms: ${r.text.slice(0, 120)}`);
}
await sleep(4000);
const h1 = await health();
console.log('after:', JSON.stringify(h1));
console.log(`tick errors ${h0.tickErrors} -> ${h1.tickErrors}; console errors: ${errors.length}`);
for (const e of errors.slice(0, 10)) console.log('  ', e);
ws.terminate();
await front.shutdown();
process.exit(0);
