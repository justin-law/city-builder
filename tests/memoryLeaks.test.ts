import { describe, expect, it } from 'vitest';
import { Accounts } from '../server/accounts';
import { keptLine } from '../server/admin';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { indexNet, segShape } from '../src/net/shape';
import { VehicleIds } from '../src/online/vehicleIds';
import type { SimStats } from '../src/sim/traffic';
import { addHill, setHills, takeHillDirty } from '../src/world/hills';
import { Plots } from '../src/world/plots';
import { markDirty } from '../src/world/tiles';
import { Treasury } from '../src/world/treasury';
import { addStamp, takeDirty } from '../src/world/water';
import { World } from '../src/world/world';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';

v8.setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc') as () => void;

/**
 * What a server that runs for days must not keep growing (scripts/soak.mts is the long version): each of these used to
 * keep an entry for everything that ever existed.
 */
describe('memory on a long-running server', () => {
  it('a road shape kept from one lane graph to the next does not keep the index of the whole network it was made with', async () => {
    const net = new RoadNetwork();
    net.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'street', 0);
    net.addRoad(straight({ x: 150, y: -150 }, { x: 150, y: 150 }), 'street', 0);
    net.addRoad(straight({ x: 0, y: 200 }, { x: 300, y: 200 }), 'street', -1, undefined, { tunnel: true });
    let idx: ReturnType<typeof indexNet> | null = indexNet(net.snapshot());
    const ref = new WeakRef(idx);
    const shapes = [...net.segs.values()].map((sg) => segShape(idx!, sg));
    idx = null;
    for (let k = 0; k < 5 && ref.deref(); k++) { await new Promise((r) => setTimeout(r, 0)); gc(); }
    expect(ref.deref()).toBeUndefined();
    expect(shapes.every((sh) => Number.isFinite(sh.heightAt(0.5)))).toBe(true);
  });

  it('a line kept in the log does not keep the big message it was cut from', () => {
    gc();
    const before = process.memoryUsage().heapUsed, kept: string[] = [];
    for (let k = 0; k < 20; k++) {
      const big = JSON.stringify({ type: 'world', n: k, add: 'x'.repeat(3e6) });
      kept.push(keptLine(`Big message: ${Math.round(big.length / 1e3)} KB (${big.slice(0, 40)})`));
    }
    gc();
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(10e6); // (20 messages of 3 MB: 60 MB, were they kept)
    expect(kept[3].startsWith('Big message: 3000 KB ({"type":"world","n":3,')).toBe(true);
    expect(keptLine('y'.repeat(5000)).length).toBe(2003);
  });

  it('vehicle numbers: the vehicles of buildings gone are forgotten, and their numbers never come back', () => {
    const v = new VehicleIds(), seen = new Set<number>();
    let first: Int32Array | null = null;
    for (let gen = 0; gen < 50; gen++) {
      // 'kept:*' stay for good; the rest are new buildings' households each time
      const keys = [...Array.from({ length: 100 }, (_, k) => `kept:${k}`), ...Array.from({ length: 500 }, (_, k) => `${gen * 1000 + k}:0:0`)];
      const ids = v.of(keys);
      first ??= ids;
      expect([...ids.slice(0, 100)]).toEqual([...first.slice(0, 100)]); // the same vehicle keeps its number
      for (const id of ids.slice(100)) { expect(seen.has(id)).toBe(false); seen.add(id); }
      expect(v.size).toBeLessThanOrEqual(2 * keys.length + 1000 + keys.length);
    }
  });

  it('the hills and the water changed (for the renderer, which the server has none of) stay a few boxes', () => {
    const list: [number, number, number, number][] = [];
    for (let k = 0; k < 1000; k++) markDirty(list, [k, k, k + 2, k + 3]);
    expect(list.length).toBeLessThanOrEqual(65);
    // (whatever was marked is still inside a box)
    for (let k = 0; k < 1000; k++) expect(list.some(([i0, j0, i1, j1]) => i0 <= k && j0 <= k && i1 >= k + 2 && j1 >= k + 3)).toBe(true);

    takeHillDirty(); takeDirty();
    for (let k = 0; k < 500; k++) addHill({ x: (k % 20) * 30, y: 0, r: 20, h: 1 });
    for (let k = 0; k < 20; k++) setHills([]);
    for (let k = 0; k < 500; k++) addStamp({ x: (k % 20) * 30, y: 500, r: 15, fill: k % 2 === 0 });
    expect(takeHillDirty().length).toBeLessThanOrEqual(65);
    expect(takeDirty().length).toBeLessThanOrEqual(65);
    setHills([]);
  });

  it('the books forget buildings and lines that are gone', () => {
    const w = new World();
    // Economy: a city where every building is new each time it reports.
    const stats = (clock: number) => ({ clock, metres: 0, buses: 0, trams: 0, trains: 0, rides: 0, freeRides: 0 }) as unknown as SimStats;
    w.economy.update(stats(0), new Int32Array(0), new Int32Array(0), new Int32Array(0), w.net, w.buildings, w.version);
    for (let k = 1; k <= 30; k++) {
      const ids = Int32Array.from({ length: 200 }, (_, i) => k * 1000 + i);
      w.economy.update(stats(k * 60), new Int32Array(200).fill(3), ids, new Int32Array(200), w.net, w.buildings, w.version);
    }
    expect((w.economy as unknown as { lastVisits: Map<number, number> }).lastVisits.size).toBeLessThanOrEqual(2 * 200 + 1000 + 200);

    w.plots = new Plots();
    const t = new Treasury(w);
    for (let k = 1; k <= 30; k++) t.step(60, 4, new Set(), Array.from({ length: 200 }, (_, i): [number, number] => [k * 1000 + i, 5]), Array.from({ length: 50 }, (_, i): [number, number] => [k * 100 + i, 1]));
    const tr = t as unknown as { lastVisits: Map<number, number>; lastRides: Map<number, number> };
    expect(tr.lastVisits.size).toBeLessThanOrEqual(1000 + 200);
    expect(tr.lastRides.size).toBeLessThanOrEqual(100 + 50);
  });

  it('growth forgets road sides and gardens that are gone', () => {
    const w = new World(), g = w.growth as unknown as { noGap: Map<number, number>; gardens: Map<number, number> };
    for (let k = 0; k < 3000; k++) { g.noGap.set(k * 2, 40); g.gardens.set(k, 20); }
    w.growth.infill();
    w.growth.deepenGardens();
    expect(g.noGap.size).toBe(0);
    expect(g.gardens.size).toBe(0);
  });

  it('sign-in tries are forgotten a minute later, whatever the number of addresses', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tries-'));
    try {
      const a = new Accounts(path.join(dir, 'accounts.json')), throttled = (from: string) => (a as unknown as { throttled(f: string): boolean }).throttled(from);
      const real = Date.now;
      let now = real();
      Date.now = () => now;
      try {
        for (let k = 0; k < 5000; k++) { throttled(`10.0.${k >> 8}.${k & 255}`); now += 100; }
      } finally { Date.now = real; }
      expect((a as unknown as { tries: Map<string, unknown> }).tries.size).toBeLessThanOrEqual(1001);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
