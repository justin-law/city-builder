import { describe, expect, it } from 'vitest';
import { TrafficSim } from '../src/sim/traffic';

/**
 * Giving drivers jobs (TrafficSim.assignJobs), on the simulation's insides alone: homes and workplaces at points, and drivers
 * living in the homes. Before, each driver weighed every workplace in the city: New York's first rebuild after waking spent
 * 10 s there, and Jeorjiya's (433k vehicles) over three minutes, with players waiting on the loading screen.
 */
type B = { x: number; y: number; jobs: number; gate?: boolean };
function insides(buildings: B[], homes: number[], seed = 1) {
  let s = seed;
  const rnd = () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296;
  const n = homes.length;
  return {
    buildings, nCars: n, home: Int32Array.from(homes), work: new Int32Array(n).fill(-1), bLane: new Int32Array(buildings.length).fill(1),
    newcomers: [] as number[], rnd,
  };
}
const assign = (o: ReturnType<typeof insides>) => (TrafficSim.prototype as unknown as { assignJobs(this: unknown): void }).assignJobs.call(o);
const workers = (o: ReturnType<typeof insides>) => { const c = new Map<number, number>(); for (const w of o.work) if (w >= 0) c.set(w, (c.get(w) ?? 0) + 1); return c; };

describe('giving drivers jobs', () => {
  it('never gives a workplace more workers than it has jobs, and gives out every job when there are more drivers', () => {
    const bs: B[] = [{ x: 0, y: 0, jobs: 0 }, { x: 500, y: 0, jobs: 0 }, { x: 0, y: 300, jobs: 7 }, { x: 900, y: 900, jobs: 3 }, { x: -2000, y: 0, jobs: 5 }];
    const o = insides(bs, Array.from({ length: 200 }, (_, k) => k % 2));
    assign(o);
    const c = workers(o);
    expect(c.get(2)).toBe(7);
    expect(c.get(3)).toBe(3);
    expect(c.get(4)).toBe(5);
    expect(o.newcomers.length).toBe(15);
    // (the rest: about 15% never commute, and the others found nothing free)
    const none = [...o.work].filter((w) => w === -2).length;
    expect(none).toBeGreaterThan(10);
    expect(none).toBeLessThan(55);
  });

  it('mostly finds work near home, in proportion to the jobs and how far away they are', () => {
    // Plenty of jobs at both: the near one (100 m) should take about 1 / (1 + e^-(2800-100)/900) = 95% of the drivers.
    const bs: B[] = [{ x: 0, y: 0, jobs: 0 }, { x: 100, y: 0, jobs: 100000 }, { x: 2800, y: 0, jobs: 100000 }];
    const o = insides(bs, new Array(20000).fill(0), 7);
    assign(o);
    const c = workers(o), near = c.get(1) ?? 0, far = c.get(2) ?? 0, share = near / (near + far);
    expect(near + far).toBeGreaterThan(16000);
    expect(share).toBeGreaterThan(0.94);
    expect(share).toBeLessThan(0.96);
  });

  it('keeps on weighing a workplace by the jobs it has left as they are taken', () => {
    // Two workplaces as near as each other, one with 3 jobs and one with 1000: the small one fills, but not first every time.
    const bs: B[] = [{ x: 0, y: 0, jobs: 0 }, { x: 100, y: 0, jobs: 3 }, { x: -100, y: 0, jobs: 1000 }];
    let firstSmall = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const o = insides(bs, new Array(40).fill(0), seed);
      assign(o);
      const first = o.newcomers[0];
      if (o.work[first] === 1) firstSmall++;
      expect(workers(o).get(1) ?? 0).toBeLessThanOrEqual(3);
    }
    // (3 jobs of 1003: the first driver takes the small one about 0.3% of the time)
    expect(firstSmall).toBeLessThan(6);
  });

  it("does not send someone to work in a gated building they live in", () => {
    const bs: B[] = [{ x: 0, y: 0, jobs: 50, gate: true }, { x: 5000, y: 0, jobs: 50 }];
    const o = insides(bs, new Array(40).fill(0), 3);
    assign(o);
    expect(workers(o).get(0) ?? 0).toBe(0);
    expect(workers(o).get(1) ?? 0).toBeGreaterThan(20);
  });

  it('gives a big city its jobs quickly (it took 10 s on this before)', () => {
    // 3,000 homes and 2,000 workplaces over 20 km, 150,000 drivers: before, 150,000 x 2,000 exps (several seconds).
    let s = 11;
    const r = () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296;
    const bs: B[] = [];
    for (let k = 0; k < 3000; k++) bs.push({ x: r() * 20000 - 10000, y: r() * 20000 - 10000, jobs: 0 });
    for (let k = 0; k < 2000; k++) bs.push({ x: r() * 20000 - 10000, y: r() * 20000 - 10000, jobs: 60 });
    // (a home's drivers one after another, as the simulation has them)
    const o = insides(bs, Array.from({ length: 150000 }, (_, k) => Math.floor(k / 50)));
    const t0 = performance.now();
    assign(o);
    const ms = performance.now() - t0;
    const c = workers(o);
    for (const [j, n] of c) expect(n).toBeLessThanOrEqual(bs[j].jobs);
    expect(o.newcomers.length).toBe(120000);
    expect(ms).toBeLessThan(3000);
  });
});
