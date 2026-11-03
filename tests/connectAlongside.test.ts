import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { energyCost, SHARED_CONNECT_COST } from '../src/online/shared';
import { planConnection } from '../src/world/autoInterchange';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';
import { buildCategories } from '../src/ui/buildMenu';

const P = (x: number, y: number): V2 => ({ x, y });

/** A road running beside a highway: Connect builds slip ramps to it, meeting it at a junction, not merging into it. */
describe('connecting a highway to a road running alongside it', () => {
  it('builds four ramps that meet the road square on, the far side\'s passing under an elevated highway', () => {
    const w = new World();
    w.addRoad(straight(P(-1500, 0), P(1500, 0)), 'highway', 1);
    w.addRoad(straight(P(-1500, 150), P(1500, 150)), 'avenue', 0);
    const c = planConnection(w.net, [P(-300, 0), P(100, 150)]);
    if (typeof c === 'string') throw new Error(c);
    expect(c.skipped).toEqual([]);
    expect(c.plan.ramps.length).toBe(4);
    // Every ramp end on the avenue meets it at 55 degrees or more.
    for (const r of c.plan.ramps) for (const [pc, t] of [[r.pieces[0], 0], [r.pieces[r.pieces.length - 1], 1]] as const) {
      const p = t ? pc.c.p3 : pc.c.p0;
      if (Math.abs(p.y - 150) > 1) continue;
      const h = t ? { x: pc.c.p3.x - pc.c.p2.x, y: pc.c.p3.y - pc.c.p2.y } : { x: pc.c.p1.x - pc.c.p0.x, y: pc.c.p1.y - pc.c.p0.y };
      expect(Math.abs(h.y) / Math.hypot(h.x, h.y)).toBeGreaterThan(Math.sin((55 * Math.PI) / 180));
    }
  });

  it('says so when the road is too close beside the highway for ramps between them', () => {
    const w = new World();
    w.addRoad(straight(P(-1500, 0), P(1500, 0)), 'highway', 1);
    w.addRoad(straight(P(-1500, 30), P(1500, 30)), 'avenue', 0);
    expect(planConnection(w.net, [P(-300, 0), P(100, 30)])).toMatch(/too close beside the highway/);
  });

  it('still makes a diamond where a road crosses square on', () => {
    const w = new World();
    w.addRoad(straight(P(-1200, 0), P(1200, 0)), 'highway', 1);
    w.addRoad(straight(P(0, -800), P(0, 800)), 'avenue', 0);
    const c = planConnection(w.net, [P(-400, 0), P(0, 350)]);
    if (typeof c === 'string') throw new Error(c);
    expect(c.plan.ramps.length).toBe(4);
  });
});

describe('Connect in the shared world', () => {
  it('is in the Build menu, costs energy, and builds ramps that are the builder\'s own', () => {
    const roads = buildCategories().find((c) => c.id === 'roads')!;
    expect(roads.items.find((i) => i.id === 'connect')?.allowed).toBe(true);
    const cmd: Command = { t: 'connect', picks: [P(-300, 0), P(0, 150)], loops: false, scale: 1 };
    expect(energyCost(cmd)).toBe(SHARED_CONNECT_COST);

    const w = new World();
    buildRegion(w);
    w.plots!.sharedWorld = true;
    w.plots!.as('ann');
    // Somewhere empty, far out: a highway, and an avenue beside it.
    const y0 = 2600, x0 = -4200, run = (c: Command) => { const r = applyCommand(w, c); if (r.ok) w.commit(); return r; };
    for (let x = x0; x < x0 + 1600; x += 400) expect(run({ t: 'road', c: straight(P(x, y0), P(x + 400, y0)), type: 'highway', level: 1, bridge: 'auto' }).text).toMatch(/built/);
    for (let x = x0; x < x0 + 1600; x += 400) expect(run({ t: 'road', c: straight(P(x, y0 + 150), P(x + 400, y0 + 150)), type: 'avenue', level: 0, bridge: 'auto' }).text).toMatch(/built/);
    const before = new Set(w.net.segs.keys());
    w.plots!.as('bob');
    const r = run({ t: 'connect', picks: [P(x0 + 500, y0), P(x0 + 800, y0 + 150)], loops: false, scale: 1 });
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/^4 ramps built/);
    const ramps = [...w.net.segs.values()].filter((s) => s.type === 'ramp' && !before.has(s.id));
    expect(ramps.length).toBeGreaterThan(0);
    for (const s of ramps) expect(s.owner).toBe('bob');
    // (the avenue's pieces either side of each junction stay Ann's)
    for (const s of w.net.segs.values()) if (s.type === 'avenue' && Math.abs(w.net.pointAt(s, 0.5).y - (y0 + 150)) < 1) expect(s.owner).toBe('ann');
    // Undo takes the whole connection back, as one step.
    expect(r.ok && r.undo?.()).toBeNull();
    expect([...w.net.segs.values()].filter((s) => s.type === 'ramp' && !before.has(s.id))).toEqual([]);
    expect(w.net.segs.size).toBe(before.size);
  });
});
