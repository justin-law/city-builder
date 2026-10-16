import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/** Houses at the closed end of a street (reported lost on the live build, 2026-10-16: kept here so it stays fixed). */
describe('houses at the end of a cul-de-sac', () => {
  const near = (b: { ox: number; oy: number }, p: { x: number; y: number }) => Math.hypot(b.ox - p.x, b.oy - p.y) < 40;

  it('a subdivision fans pie lots round the turning circle, and a house can be put at an empty end by hand', () => {
    const w = new World(), end = { x: -1000, y: 300 };
    w.addRoad(straight({ x: -1300, y: 300 }, end), 'street', 0);
    w.commit();
    for (const p of [{ x: end.x + 20, y: end.y }, { x: end.x + 12, y: end.y + 16 }, { x: end.x + 12, y: end.y - 16 }]) expect(w.planAt('house', p)?.ok, JSON.stringify(p)).toBe(true);
    for (const s of w.net.segs.values()) w.subdivide(s);
    expect([...w.buildings.values()].filter((b) => b.kind === 'house' && near(b, end)).length).toBeGreaterThanOrEqual(5);
  });

  it('online too: the Subdivision command fills the turning circle, and a house goes at an empty end', () => {
    const w = new World();
    buildRegion(w);
    w.unlocks = {};
    const run = (cmd: Command) => { w.plots!.as('ann'); const r = applyCommand(w, cmd); if (r.ok) w.commit(); return r; };
    run({ t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) });
    const a = { x: -3600, y: 250 }, b = { x: -3600, y: 100 };
    expect(run({ t: 'road', c: straight({ x: -3900, y: 250 }, a), type: 'street', level: 0, bridge: 'auto' }).ok).toBe(true);
    expect(run({ t: 'road', c: straight({ x: -3900, y: 100 }, b), type: 'street', level: 0, bridge: 'auto' }).ok).toBe(true);
    expect(run({ t: 'place', kind: 'house', p: { x: b.x + 22, y: b.y } })).toMatchObject({ ok: true });
    expect(run({ t: 'subdivide', p: { x: -3750, y: 250 } }).ok).toBe(true);
    expect([...w.buildings.values()].filter((h) => h.kind === 'house' && near(h, a)).length).toBeGreaterThanOrEqual(5);
  });

  it('a house placed by hand past the end goes at the end cap, facing back down the street; over the turning circle, on a pie lot', () => {
    const w = new World(), end = { x: -1000, y: 300 }; // (the street runs east to its end)
    w.addRoad(straight({ x: -1300, y: 300 }, end), 'street', 0);
    w.commit();
    const cap = w.planAt('house', { x: end.x + 30, y: end.y + 2 }, 7, true)!;
    expect(cap.ok).toBe(true);
    expect(cap.b.vx).toBeCloseTo(1, 1); // its lot runs on east, so it faces back west down the street
    expect(Math.abs(cap.b.vy)).toBeLessThan(0.1);
    expect(cap.b.access).toMatchObject({ x: end.x, y: end.y }); // (its frontage is the road's end)
    w.place(cap.b);
    // The next one, over the circle's north-east side, takes the angled pie lot beside it.
    const pie = w.planAt('house', { x: end.x + 16, y: end.y + 22 }, 8, true)!;
    expect(pie.ok).toBe(true);
    expect(pie.b.vy).toBeGreaterThan(0.5);
    // Back along the street, placing goes on as before: a lot beside the street.
    const side = w.planAt('house', { x: end.x - 120, y: end.y + 25 }, 9, true)!;
    expect(Math.abs(side.b.vy)).toBeCloseTo(1, 1);
  });

  it('online, the server takes a house at the end cap', () => {
    const w = new World();
    buildRegion(w);
    w.unlocks = {};
    const run = (cmd: Command) => { w.plots!.as('ann'); const r = applyCommand(w, cmd); if (r.ok) w.commit(); return r; };
    run({ t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) });
    const end = { x: -3600, y: 250 };
    run({ t: 'road', c: straight({ x: -3900, y: 250 }, end), type: 'street', level: 0, bridge: 'auto' });
    expect(run({ t: 'place', kind: 'house', p: { x: end.x + 30, y: end.y } })).toMatchObject({ ok: true });
    const h = [...w.buildings.values()].find((b) => b.kind === 'house')!;
    expect(h.vx).toBeCloseTo(1, 1);
    expect(h.access).toMatchObject({ x: end.x, y: end.y });
  });
});
