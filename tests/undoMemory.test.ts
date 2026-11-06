import v8 from 'node:v8';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import type { Command } from '../src/online/commands';
import { applyShared } from '../src/online/shared';
import { World } from '../src/world/world';

// The server keeps each player's last twenty undos. A highway drawn with ramps used to keep, through its undo, a copy of
// every road, junction and building in the world (2.5 MB an edit on New York): with a few players building highways for an
// hour, the server ran out of memory and the host killed it (Railway, 5 November 2026).
v8.setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc') as () => void;
const heap = () => { gc(); gc(); return process.memoryUsage().heapUsed; };

const P = (x: number, y: number): V2 => ({ x, y });

describe('what an undo keeps', () => {
  it('a highway with ramps keeps its own pieces, not a copy of the whole world', () => {
    const w = new World();
    // A town of streets well away from where the highways go: what a copy of the world would be a copy of.
    for (let k = 0; k <= 60; k++) {
      w.net.addRoad(straight(P(-30_000, -30_000 + k * 100), P(-24_000, -30_000 + k * 100)), 'street', 0);
      w.net.addRoad(straight(P(-30_000 + k * 100, -30_000), P(-30_000 + k * 100, -24_000)), 'street', 0);
    }
    w.commit();
    expect(w.net.segs.size).toBeGreaterThan(5000);
    const undos: (() => string | null)[] = [];
    const before = heap();
    for (let k = 0; k < 10; k++) {
      const y = k * 600;
      const r = applyShared(w, { t: 'road', c: straight(P(0, y), P(350, y)), type: 'highway', level: 0, bridge: 'auto', ramps: 'ramps' } as Command, 'ann', 1000);
      expect(r.ok, r.text).toBe(true);
      if (r.ok) { w.commit(); undos.push(r.undo!); }
    }
    const kept = (heap() - before) / undos.length;
    // (a copy of this town's roads and junctions is ~0.7 MB; a highway's own pieces a few KB)
    expect(kept).toBeLessThan(150_000);
    // And the undos still work.
    for (const u of undos.reverse()) expect(u()).toBe(null);
    w.commit();
    expect([...w.net.segs.values()].some((s) => s.type === 'highway')).toBe(false);
  }, 120_000);
});
