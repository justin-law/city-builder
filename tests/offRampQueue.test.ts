import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SIM_DT } from '../src/config';
import { straight, type V2 } from '../src/net/geometry';
import { TrafficSim } from '../src/sim/traffic';
import { planConnection } from '../src/world/autoInterchange';
import { planBuilding } from '../src/world/buildings';
import { World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';

type Pc = { kind: number; edge: number; lane: number; len: number; speed: number; from: number; to: number; out: number[]; x: Float32Array; y: Float32Array };
type Goal = { edge: number; lane: number; s: number; penalty: number };
interface Inside {
  n: number; nCars: number; dest: Int32Array; state: Uint8Array; piece: Int32Array; s: Float32Array; v: Float32Array; nextT: Float64Array;
  route: (Int32Array | null)[]; ri: Int32Array; destLane: Int32Array; destS: Float32Array; plan: Int32Array; laneCool: Float32Array; stuck: Float32Array;
  g: { pieces: Pc[]; edges: { seg: number; lanes: number[]; len: number }[] };
  gateOpen(c: number, toEnd: number, v: number): number;
  findRoute(starts: { lane: number; s: number; penalty: number }[], goals: Goal[]): { route: Int32Array; goal: Goal } | null;
  gapAt(lane: number, s: number, behind: number, ahead: number): boolean;
  chooseWant(i: number): void;
  insertCar(i: number): void;
  step(dt: number): void;
}

/**
 * A three-lane highway with a diamond exit whose ramp ends at a light that never turns green, so the exit queue fills the
 * ramp and its speed-change lane and backs up the highway's outer lane. Cars are put on the highway 1.1 km before the exit:
 * a steady stream going straight on in every lane, and a smaller one bound for the exit. Returns how the ones going straight
 * on fare on the way to the exit, by lane, and whether the ones bound for it wait in the lanes going straight on.
 */
function offRampQueue(minutes: number) {
  const o = drySite(), w = new World(), L = 1150;
  const P = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  w.addRoad(straight(P(-L, 0), P(L, 0)), 'highway', 1, 'auto', false, undefined, 3);
  w.addRoad(straight(P(0, -700), P(0, 700)), 'avenue', 0);
  const main = planConnection(w.net, [P(-400, 0), P(0, -350)]);
  if (typeof main === 'string') throw new Error(main);
  w.buildInterchange(main.plan, false);
  // Somewhere for the cars to come from (they never leave home of their own accord: see nextT below).
  for (const s of [...w.net.segs.values()].filter((q) => q.type === 'avenue')) {
    const m = w.net.pointAt(s, 0.5);
    if (Math.abs(m.y - o.y) < 250) continue;
    for (const side of [1, -1] as const) for (let t = 0.1; t < 0.95; t += 0.07) w.place(planBuilding(w.net, 'apartments', s, t, side, Math.round(t * 100)));
  }
  w.commit();
  const sim = new TrafficSim();
  sim.walking = false;
  sim.setWorld(w.simData());
  const S = sim as unknown as Inside, Pz = S.g.pieces;
  const segType = (e: number) => w.net.segs.get(S.g.edges[e].seg)?.type;
  const first = (e: number) => Pz[S.g.edges[e].lanes[0]];
  const east = (e: number) => { const l = first(e); return l.x[l.x.length - 1] > l.x[0]; };
  // The ways off the diamond's ramps onto the avenue: held at red for good.
  const held = new Set<number>();
  for (let id = 0; id < Pz.length; id++) {
    const p = Pz[id];
    if (p.kind === 1 && segType(Pz[p.from].edge) === 'ramp' && segType(Pz[p.to].edge) === 'avenue') held.add(id);
  }
  const gate = S.gateOpen.bind(sim);
  S.gateOpen = (c, toEnd, v) => (held.has(c) ? 3 : gate(c, toEnd, v));
  // Eastbound highway edges, west to east: cars start on the first; those going straight on are taken off past the junction.
  const hw = [...S.g.edges.keys()].filter((e) => segType(e) === 'highway' && east(e)).sort((a, b) => first(a).x[0] - first(b).x[0]);
  const start = hw[0], far = hw[hw.length - 1];
  const north = [...S.g.edges.keys()].find((e) => {
    const l = first(e);
    return segType(e) === 'avenue' && Math.abs(l.x[0] - o.x) < 40 && l.y[l.y.length - 1] - o.y < -400 && l.y[l.y.length - 1] < l.y[0];
  });
  if (north === undefined) throw new Error('no northbound avenue');
  const goal = (e: number): Goal[] => S.g.edges[e].lanes.map((lane) => ({ edge: e, lane, s: S.g.edges[e].len * 0.5, penalty: 0 }));
  const routes = S.g.edges[start].lanes.map((lane) => ({
    thru: S.findRoute([{ lane, s: 0, penalty: 0 }], goal(far)),
    exit: S.findRoute([{ lane, s: 0, penalty: 0 }], goal(north)),
  }));
  if (routes.some((r) => !r.thru || !r.exit)) throw new Error('no route');
  const rampSegs = new Set([...S.g.edges.keys()].filter((e) => segType(e) === 'ramp').map((e) => S.g.edges[e].seg));
  if (!routes[0].exit!.route.some((e) => rampSegs.has(S.g.edges[e].seg))) throw new Error('the exit route misses the ramp');
  const exiting = new Uint8Array(S.n);
  let seed = 12345;
  const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  /** Put a parked car on the highway's first edge, in a lane picked at random, bound for the exit or straight on. */
  const launch = (exit: boolean) => {
    const k = Math.floor(random() * routes.length), lane = S.g.edges[start].lanes[k];
    if (!S.gapAt(lane, 0, 0, 20)) return;
    let i = -1;
    for (let q = 0; q < S.nCars; q++) if (S.state[q] === 0) { i = q; break; }
    if (i < 0) throw new Error(`out of cars (${S.nCars}, driving ${[...S.state.slice(0, S.nCars)].filter((q) => q === 1).length})`);
    const r = exit ? routes[k].exit! : routes[k].thru!;
    S.state[i] = 1; S.piece[i] = lane; S.s[i] = 0; S.v[i] = Pz[lane].speed * 0.9;
    S.route[i] = r.route; S.ri[i] = 0; S.destLane[i] = r.goal.lane; S.destS[i] = r.goal.s;
    S.plan[i] = -1; S.laneCool[i] = 0; S.stuck[i] = 0; S.dest[i] = 0;
    exiting[i] = exit ? 1 : 0;
    S.chooseWant(i);
    S.insertCar(i);
  };
  // The lanes that lead to the ramp (the speed-change lane, and the outer lane feeding it): the exit queue belongs in those.
  const toRamp = (l: number) => Pz[l].out.some((c) => segType(Pz[Pz[c].to].edge) === 'ramp');
  const feeds = new Set(Pz.map((_, l) => l).filter((l) => Pz[l].kind === 0 && segType(Pz[l].edge) === 'highway' && (toRamp(l) || Pz[l].out.some((c) => toRamp(Pz[c].to)))));
  const t = { n: 0, v: 0, slow: 0, passed: 0, cutIn: 0, exitSamples: 0 };
  const byLane: Record<string, [number, number, number]> = {};
  const steps = (minutes * 60) / SIM_DT;
  for (let k = 0; k < steps; k++) {
    for (let i = 0; i < S.nCars; i++) if (S.state[i] === 0) S.nextT[i] = Infinity; // (only the cars launched here drive)
    if (k % 12 === 0) launch(false); // a car going straight on every 1.2 s
    if (k % 40 === 12) launch(true); // and one for the exit every 4 s
    S.step(SIM_DT);
    for (let i = 0; i < S.nCars; i++) {
      if (S.state[i] !== 1) continue;
      const p = Pz[S.piece[i]];
      if (p.kind !== 0 || segType(p.edge) !== 'highway' || !east(p.edge)) continue;
      const x = p.x[0] - o.x + S.s[i];
      if (!exiting[i] && x > 300) { S.state[i] = 0; t.passed++; continue; } // (going straight on: done with)
      if (k < steps / 3 || k % 10 || x < -900 || x > -150) continue; // (once the queue has built up, every second, up to the exit)
      const feeding = feeds.has(S.piece[i]);
      if (exiting[i]) {
        // Bound for the exit, but standing at the end of a lane that only goes straight on: waiting there to cut in.
        t.exitSamples++;
        if (!feeding && S.v[i] < 2 && p.len - S.s[i] < 40) t.cutIn++;
        continue;
      }
      if (feeding) continue; // (stuck behind the exit queue in its lane: may well be slow)
      t.n++; t.v += S.v[i];
      if (S.v[i] < 15) t.slow++;
      const b = (byLane[p.lane] ??= [0, 0, 0]);
      b[0] += S.v[i]; b[1]++; if (S.v[i] < 15) b[2]++;
    }
  }
  let queued = 0;
  for (let i = 0; i < S.nCars; i++) if (S.state[i] === 1 && exiting[i] && S.v[i] < 2) queued++;
  const r = {
    held: held.size, queued, passed: t.passed, thruN: t.n, thru: t.v / Math.max(1, t.n), thruSlow: t.slow / Math.max(1, t.n), cutIn: t.cutIn / Math.max(1, t.exitSamples),
    byLane: Object.fromEntries(Object.entries(byLane).map(([l, [v, n, slow]]) => [l, `${(v / n).toFixed(1)} m/s, ${((100 * slow) / n).toFixed(1)}% under 15 m/s, x${n}`])),
  };
  if (process.env.OFFRAMP_OUT) writeFileSync(process.env.OFFRAMP_OUT, JSON.stringify(r, null, 1));
  return r;
}

describe('a queue for an exit on a highway', () => {
  it('holds up the exit lane, not the lanes going straight on', () => {
    const r = offRampQueue(12);
    expect(r.held).toBeGreaterThan(0);
    expect(r.queued).toBeGreaterThan(60); // the exit really is backed up onto the highway
    expect(r.thruN).toBeGreaterThan(5000);
    // Going straight on, in the lanes beside the queue: near highway speed (it was 22.9 m/s, 12% of the time under 15 m/s).
    expect(r.thru).toBeGreaterThan(25.5);
    expect(r.thruSlow).toBeLessThan(0.02);
    // Nobody bound for the exit stands at the end of a lane going straight on, waiting to cut in.
    expect(r.cutIn).toBeLessThan(0.005);
  }, 120000);
});
