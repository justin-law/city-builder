import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import { unpackVehicles, type FromServer, type VehicleMessage } from '../src/online/protocol';

/**
 * Where every vehicle is gets worked out only while somebody is close enough to see cars (worldHost.ts tickBody). A player who
 * zooms out is told once to clear them, hears no more of them, and has them all again on zooming back in.
 */
describe('vehicles, sent only to those close enough to see them', () => {
  let dir: string, front: Front;
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cars-'));
    process.env.WORLD_MAP = 'region';
    front = await startFront({ port: 0, dataDir: dir, energy: new Energy(true), shutdownMs: 15000, awake: true });
    delete process.env.WORLD_MAP;
  }, 120000);
  afterAll(async () => {
    await front.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('clears them once on zooming out, and sends them afresh on zooming back in', async () => {
    const g = (await (await fetch(`http://127.0.0.1:${front.port}/api/guest`, { method: 'POST', body: '{}' })).json()) as { token: string };
    const ws = new WebSocket(`ws://127.0.0.1:${front.port}/`), frames: VehicleMessage[] = [];
    let welcome: Extract<FromServer, { type: 'welcome' }> | undefined;
    ws.on('message', (data, binary) => {
      if (binary) { const b = data as Buffer; frames.push(unpackVehicles(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)); return; }
      const m = JSON.parse(String(data)) as FromServer;
      if (m.type === 'welcome') welcome = m;
    });
    await new Promise((r) => ws.on('open', r));
    ws.send(JSON.stringify({ type: 'hello', token: g.token }));
    const until = async (ok: () => boolean) => { for (let k = 0; k < 600 && !ok(); k++) await new Promise((r) => setTimeout(r, 50)); expect(ok()).toBe(true); };
    await until(() => !!welcome);
    const d = welcome!.mapRecord!.downtown, look = (half: number) => ws.send(JSON.stringify({ type: 'view', x0: d.x - half, x1: d.x + half, y0: d.y - half, y1: d.y + half }));
    const count = (m: VehicleMessage) => [...m.moving, ...m.standing, ...m.far].reduce((n, l) => n + l.length, 0);

    // Close in on downtown: the first frame starts from nothing, and there are vehicles in it before long.
    look(500);
    await until(() => frames.some((m) => count(m) > 0));
    expect(frames[0].reset).toBe(true);

    // Out past where cars can be seen: one frame to clear them, and then nothing.
    frames.length = 0;
    look(5000);
    await until(() => frames.some((m) => m.reset && count(m) === 0));
    const cleared = frames.findIndex((m) => m.reset && count(m) === 0);
    await new Promise((r) => setTimeout(r, 600));
    expect(frames.length).toBe(cleared + 1);

    // And back in: from nothing again, the cars that stand there with it (a standing car is only ever sent once).
    frames.length = 0;
    look(500);
    await until(() => frames.some((m) => count(m) > 0));
    expect(frames[0].reset).toBe(true);
    expect(frames.slice(0, 3).some((m) => m.standing.some((l) => l.length > 0))).toBe(true);
    ws.terminate();
  }, 120000);
});
