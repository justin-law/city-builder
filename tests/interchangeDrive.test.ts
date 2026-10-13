import { describe, expect, it } from 'vitest';
import { SIM_DT } from '../src/config';
import { straight, type V2 } from '../src/net/geometry';
import { TrafficSim } from '../src/sim/traffic';
import { planConnection } from '../src/world/autoInterchange';
import { planBuilding } from '../src/world/buildings';
import { World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';

/**
 * The whole way through: two highways crossing, joined by the Connect tool;
 * a town at each end of each (homes north and south, offices east and west),
 * each joined to its highway's end by the tool as well; then a morning's
 * commuters. Every one of them has to turn at the interchange.
 */
function commute(loops: boolean) {
  const o = drySite(), w = new World(), L = 1100;
  const P = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  w.addRoad(straight(P(-L, 0), P(L, 0)), 'highway', 1);
  w.addRoad(straight(P(0, -L), P(0, L)), 'highway', 0);
  const main = planConnection(w.net, [P(-500, 0), P(0, -500)], loops);
  if (typeof main === 'string') throw new Error(main);
  w.buildInterchange(main.plan, false);
  const ramps = new Set([...w.net.segs.values()].filter((s) => s.type === 'ramp').map((s) => s.id));
  const towns: [V2, V2, V2, 'homes' | 'jobs'][] = [
    [P(-L - 170, -300), P(-L - 170, 300), P(-L + 100, 0), 'jobs'], [P(L + 170, -300), P(L + 170, 300), P(L - 100, 0), 'jobs'],
    [P(-300, -L - 170), P(300, -L - 170), P(0, -L + 100), 'homes'], [P(-300, L + 170), P(300, L + 170), P(0, L - 100), 'homes'],
  ];
  for (const [a, b, pick, kind] of towns) {
    w.addRoad(straight(a, b), 'avenue', 0);
    const c = planConnection(w.net, [pick, { x: a.x + (b.x - a.x) * 0.8, y: a.y + (b.y - a.y) * 0.8 }]);
    if (typeof c === 'string') throw new Error(`town link: ${c}`);
    expect(c.skipped).toEqual([]);
    w.buildInterchange(c.plan, false);
    for (const s of [...w.net.segs.values()].filter((q) => q.type === 'avenue')) {
      const m = w.net.pointAt(s, 0.5);
      if (Math.hypot(m.x - (a.x + b.x) / 2, m.y - (a.y + b.y) / 2) > 320) continue;
      for (const side of [1, -1] as const) for (let t = 0.15; t < 0.9; t += kind === 'homes' ? 0.12 : 0.4) w.place(planBuilding(w.net, kind === 'homes' ? 'rowhouse' : 'office', s, t, side, Math.round(t * 100)));
    }
  }
  w.commit();
  const sim = new TrafficSim();
  sim.walking = false;
  sim.setWorld(w.simData());
  sim.gameTime = 6.5 * 3600;
  const S = sim as unknown as { state: Uint8Array; piece: Int32Array; v: Float32Array; g: { pieces: { kind: number; edge: number; x: Float32Array; y: Float32Array }[]; edges: { seg: number }[] } };
  const used = new Set<number>();
  let stopped = 0, looked = 0;
  for (let k = 0; k < (3 * 3600) / 15 / SIM_DT; k++) {
    sim.step(SIM_DT);
    if (k % 20) continue;
    for (let i = 0; i < sim.nCars; i++) {
      if (S.state[i] !== 1) continue;
      const p = S.g.pieces[S.piece[i]];
      if (p.kind === 0 && ramps.has(S.g.edges[p.edge].seg)) used.add(S.g.edges[p.edge].seg);
      // Anyone at a standstill inside the interchange (no junctions there: nothing to wait for).
      if (Math.hypot(p.x[0] - o.x, p.y[0] - o.y) < 600) { looked++; if (S.v[i] < 0.2) stopped++; }
    }
  }
  return { ramps: main.plan.ramps.length, rampSegs: ramps.size, used: used.size, stats: sim.stats(), stopped, looked };
}

describe('driving through interchanges built by the Connect tool', () => {
  for (const loops of [false, true]) {
    it(`commuters cross a ${loops ? 'cloverleaf' : 'stack'} without stopping in it`, () => {
      const r = commute(loops);
      expect(r.ramps).toBe(8);
      expect(r.stats.employed).toBeGreaterThan(40);
      expect(r.stats.tripsToday).toBeGreaterThan(r.stats.employed * 0.55); // (by half past nine: the late shift has not left yet)
      expect(r.used).toBeGreaterThanOrEqual(r.rampSegs * 0.45); // the four ramps the morning needs (the other four are the way home)
      expect(r.looked).toBeGreaterThan(100);
      expect(r.stopped / r.looked).toBeLessThan(0.02);
    });
  }
});
