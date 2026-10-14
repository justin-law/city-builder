import { describe, expect, it } from 'vitest';
import { SIM_DT } from '../src/config';
import { straight, type V2 } from '../src/net/geometry';
import { TrafficSim } from '../src/sim/traffic';
import { planConnection } from '../src/world/autoInterchange';
import { planBuilding } from '../src/world/buildings';
import { World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';

/**
 * Two towns 3 km apart: homes in the west, offices in the east. A street runs
 * straight between them, with side streets every `block` metres; a highway
 * swings out of the way to the south (half as far again to drive). Who takes which?
 */
function twoWays(opts: { block: number; direct: 'street' | 'avenue'; signals?: boolean }) {
  const o = drySite(1700), w = new World(), X = 1470;
  const P = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  w.addRoad(straight(P(-1250, -700), P(1250, -700)), 'highway', 1);
  for (const sx of [-1, 1]) {
    w.addRoad(straight(P(sx * X, -1000), P(sx * X, 400)), 'avenue', 0);
    const c = planConnection(w.net, [P(sx * 1150, -700), P(sx * X, -640)]);
    if (typeof c === 'string') throw new Error(c);
    w.buildInterchange(c.plan, false);
  }
  w.addRoad(straight(P(-X, 200), P(X, 200)), opts.direct, 0);
  for (let x = -X + opts.block; x < X - 40; x += opts.block) w.addRoad(straight(P(x, 120), P(x, 280)), 'street', 0);
  if (opts.signals) for (const n of w.net.nodes.values()) if (Math.abs(n.y - o.y - 200) < 1 && Math.abs(n.x - o.x) < X - 10 && w.net.segsAt(n.id).length > 2) n.control = 'signal';
  for (const s of [...w.net.segs.values()].filter((q) => q.type === 'avenue')) {
    const m = w.net.pointAt(s, 0.5);
    if (Math.abs(Math.abs(m.x - o.x) - X) > 5 || m.y - o.y < -300) continue;
    const homes = m.x < o.x;
    for (const side of [1, -1] as const) for (let t = 0.1; t < 0.95; t += homes ? 0.1 : 0.3) w.place(planBuilding(w.net, homes ? 'rowhouse' : 'office', s, t, side, Math.round(t * 100)));
  }
  w.commit();
  const sim = new TrafficSim();
  sim.walking = false;
  sim.setWorld(w.simData());
  sim.gameTime = 6.5 * 3600;
  const S = sim as unknown as { state: Uint8Array; piece: Int32Array; g: { pieces: { kind: number; edge: number }[]; edges: { seg: number }[] } };
  const type = new Map([...w.net.segs.values()].map((s) => [s.id, s]));
  const via = new Map<number, 'highway' | 'direct'>();
  for (let k = 0; k < (3 * 3600) / 15 / SIM_DT; k++) {
    sim.step(SIM_DT);
    if (k % 20) continue;
    for (let i = 0; i < sim.nCars; i++) {
      if (S.state[i] !== 1) continue;
      const p = S.g.pieces[S.piece[i]];
      if (p.kind !== 0) continue;
      const s = type.get(S.g.edges[p.edge].seg)!, m = w.net.pointAt(s, 0.5);
      if (s.type === 'highway') via.set(i, 'highway');
      else if (Math.abs(m.y - o.y - 200) < 1 && Math.abs(m.x - o.x) < 600) via.set(i, 'direct');
    }
  }
  const all = [...via.values()], highway = all.filter((v) => v === 'highway').length;
  return { highway, direct: all.length - highway, stats: sim.stats() };
}

describe('which way drivers go', () => {
  it('the highway, when it is the quicker way, though it is the longer one', () => {
    const r = twoWays({ block: 150, direct: 'street' });
    expect(r.highway).toBeGreaterThan(20);
    expect(r.highway).toBeGreaterThan(r.direct * 4);
  });
  it('the highway, rather than a quiet avenue with a light every block', () => {
    const r = twoWays({ block: 200, direct: 'avenue', signals: true });
    expect(r.highway).toBeGreaterThan(20);
    expect(r.highway).toBeGreaterThan(r.direct * 4);
  });
  it('either, when a clear avenue is as quick as the highway', () => {
    const r = twoWays({ block: 3000, direct: 'avenue' });
    expect(r.highway).toBeGreaterThan(8);
    expect(r.direct).toBeGreaterThan(8);
  });
});
