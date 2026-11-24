import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';

const dirs: string[] = [], fronts: Front[] = [];
afterEach(async () => {
  for (const f of fronts.splice(0)) await f.shutdown();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("City Hall's save download", () => {
  // (on 2026-11-14 New York ran out of memory on every start and stayed down for days: the copy of its save needed to find
  // out why could only be had from a city that was up)
  it('gives the save on the disk of a city that is not running', async () => {
    delete process.env.WORLD_MAP;
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'savedown-'));
    dirs.push(d);
    const f = await startFront({ port: 0, dataDir: d, energy: new Energy(true), shutdownMs: 15000, idleMs: 60_000 });
    fronts.push(f);
    const reg = JSON.parse(fs.readFileSync(path.join(d, 'shards.json'), 'utf8')) as { shards?: { id: string; save: string }[] } | { id: string; save: string }[];
    const list = Array.isArray(reg) ? reg : reg.shards ?? [];
    const first = list[0];
    expect(first).toBeTruthy();
    const file = path.resolve(d, first.save);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{"save":"as it was on the disk"}');
    const r = await fetch(`http://127.0.0.1:${f.port}/api/admin/save.json?shard=${first.id}`);
    expect(r.status).toBe(200);
    expect(await r.text()).toBe('{"save":"as it was on the disk"}');
    const none = await fetch(`http://127.0.0.1:${f.port}/api/admin/save.json?shard=nowhere`);
    expect(none.status).toBe(503);
  });

  // (a city asleep or down left the whole page empty, its named places and their guest owners with it: nothing to give away)
  it("still gives the named places and the cities when the city isn't running", async () => {
    delete process.env.WORLD_MAP;
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'statedown-'));
    dirs.push(d);
    const f = await startFront({ port: 0, dataDir: d, energy: new Energy(true), shutdownMs: 15000, idleMs: 60_000 });
    fronts.push(f);
    const r = await fetch(`http://127.0.0.1:${f.port}/api/admin/state?shard=nowhere`);
    expect(r.status).toBe(200);
    const s = (await r.json()) as { error?: string; pins?: unknown[]; cities?: unknown[]; server?: unknown };
    expect(s.error).toBe('No such city.');
    expect(s.server).toBeUndefined();
    expect(Array.isArray(s.pins)).toBe(true);
    expect(s.cities?.length).toBeGreaterThan(0);
  });
});
