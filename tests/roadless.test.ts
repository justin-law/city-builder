import { describe, expect, it } from 'vitest';
import { SIM_DT } from '../src/config';
import { TrafficSim } from '../src/sim/traffic';
import { waterDepth } from '../src/world/water';
import { World } from '../src/world/world';

/** A dry spot `away` metres or so from the water, near (x, y): walk east from the river until the ground has been dry that long. */
function bankSpot(away: number): { x: number; y: number } {
  for (let y = -2000; y <= 2000; y += 100) for (let x = -3000; x < 3000; x += 5) {
    if (waterDepth(x, y) > 0 && waterDepth(x + away, y) < -3 && waterDepth(x + away + 150, y) < -3) return { x: x + away, y };
  }
  throw new Error('no river found');
}

describe("buildings that need no road ('open' rules)", () => {
  it('wind farms, solar farms and parks stand in open country; others still need a road; classic needs one for all', () => {
    const w = new World(); // (a blank map: no roads anywhere)
    const field = { x: -2600, y: -3000 };
    for (const kind of ['wind', 'solar', 'park'] as const) {
      const plan = w.planAt(kind, field);
      expect(plan?.ok, kind).toBe(true);
      expect(plan!.b.access).toBeNull();
    }
    expect(w.planAt('factory', field)).toBeNull();
    w.place(w.planAt('wind', field)!.b);
    w.commit(); // (re-attaching leaves it without a road, and the building stays)
    expect([...w.buildings.values()].filter((b) => b.kind === 'wind' && !b.access).length).toBe(1);
    // The simulation runs with it (it simply has no trips to it).
    const sim = new TrafficSim();
    sim.setWorld(w.simData());
    for (let k = 0; k < 50; k++) sim.step(SIM_DT);
    expect(sim.stats().clock).toBeGreaterThan(0);
    w.zoningRules = 'classic';
    expect(w.planAt('wind', { x: field.x + 400, y: field.y })).toBeNull();
  });

  it('a dam finds the bank by itself, turned to back onto the water', () => {
    const w = new World();
    const near = bankSpot(120); // (dry land 120 m from the river, no road anywhere)
    const t0 = performance.now();
    const plan = w.planAt('hydro', near);
    const ms = performance.now() - t0;
    expect(plan?.ok).toBe(true);
    expect(Math.hypot(plan!.b.ox - near.x, plan!.b.oy - near.y)).toBeLessThan(260);
    expect(ms).toBeLessThan(500); // (it runs as the ghost follows the mouse)
    // Far from any water: a clear reason.
    const dry = w.planAt('hydro', { x: -2600, y: -3000 });
    expect(dry).toMatchObject({ ok: false, why: expect.stringMatching(/river or lake/) });
    // 'classic': a dam needs a road along the bank.
    w.zoningRules = 'classic';
    expect(w.planAt('hydro', near)).toBeNull();
  });
});
