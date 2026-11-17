import { describe, expect, it } from 'vitest';
import { GROWTH_PULSE, ONLINE_GROWTH } from '../src/config';
import { straight } from '../src/net/geometry';
import { applyCommand } from '../src/online/commands';
import { BURST, Growth, HOMES } from '../src/world/growth';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';
import type { ZoneId } from '../src/world/zoning';

/**
 * A district zoned at once in the shared world: ten avenues of 1.5 km, mostly high-density homes with tower zones
 * among them (about 35 km of frontage, like Jeorjiya's). Then `pulses` of the server's growth pulses: the apartment
 * blocks and towers that went up.
 */
function district(pulses: number): { built: number; worstMs: number } {
  const w = new World();
  buildRegion(w);
  w.unlocks = {};
  w.growth.boom = true;
  w.plots!.sharedWorld = true;
  w.plots!.as('ann');
  const zones: ZoneId[] = ['res-high', 'res-high', 'res-high', 'com-tower', 'res-high', 'res-tower', 'res-high', 'com-tower', 'res-high', 'res-high'];
  zones.forEach((zone, i) => {
    const x = -5200 + i * 90;
    for (let y = -600; y < 900; y += 375) expect(applyCommand(w, { t: 'road', c: straight({ x, y }, { x, y: y + 375 }), type: 'avenue', level: 0, bridge: 'auto' }).ok).toBe(true);
    for (let y = -500; y < 900; y += 200) for (const dx of [10, -10]) applyCommand(w, { t: 'zone', p: { x: x + dx, y }, zone });
  });
  w.commit();
  const before = new Set(w.buildings.keys());
  const inp = { drivers: 0, employed: 0, approval: 36, segVolume: new Map<number, number>() };
  let worstMs = 0;
  for (let k = 0; k < pulses; k++) {
    const t0 = performance.now();
    w.growth.pulse(inp, (ONLINE_GROWTH * GROWTH_PULSE) / 3600);
    worstMs = Math.max(worstMs, performance.now() - t0);
  }
  let built = 0;
  for (const b of w.buildings.values()) if (!before.has(b.id) && (b.kind === 'apartments' || b.kind === 'tower')) built++;
  return { built, worstMs };
}

describe('a big zoned district fills in minutes (BURST)', () => {
  it('builds apartment blocks and towers at least twice as fast as one a pulse did', () => {
    // Ten pulses: about two real minutes. One a pulse built 15; now about 40.
    // (no time limit here: on a busy test machine it would decide the count, not the land)
    const { most, ms } = BURST;
    let old, now;
    try {
      BURST.ms = Infinity;
      BURST.most = 1;
      old = district(10);
      BURST.most = most;
      now = district(10);
    } finally { Object.assign(BURST, { most, ms }); }
    expect(old.built).toBeGreaterThan(0);
    expect(now.built).toBeGreaterThanOrEqual(2 * old.built);
  }, 240000);
});

describe('a pulse keeps to its time when each build is slow (BURST.ms, HOMES.ms)', () => {
  /** Make a Growth method take at least `ms` a call, and count the calls made while `inside` is running. */
  function slow(name: string, ms: number) {
    const P = Growth.prototype as unknown as Record<string, (...a: unknown[]) => unknown>, f = P[name];
    const calls = { n: 0 };
    P[name] = function (this: unknown, ...a: unknown[]) {
      calls.n++;
      const end = performance.now() + ms;
      while (performance.now() < end) { /* a big map's search */ }
      return f.apply(this, a);
    };
    return { calls, undo: () => { P[name] = f; } };
  }

  it('does not start another burst build that would run past the budget', () => {
    // (each build 30 ms on a zone with room for six, the budget 40: the first goes ahead, and a second would end at 60
    // or more, so none follows it; before, only "is the time up?" was asked, and at 30 ms it wasn't)
    const w = new World();
    buildRegion(w);
    const g = w.growth as unknown as { pulseStart: number; freeByZone: Map<ZoneId, number>; burst(z: ZoneId[], place: () => unknown, built: (b: unknown) => void): number };
    const b = [...w.buildings.values()][0];
    const run = (ms: number) => {
      g.pulseStart = performance.now();
      g.freeByZone = new Map([['res-high', 50000]]);
      let calls = 0;
      const n = g.burst(['res-high'], () => { calls++; const end = performance.now() + ms; while (performance.now() < end) { /* a big map's search */ } return b; }, () => {});
      return { n, calls };
    };
    const quick = run(0);
    expect(quick.n).toBe(BURST.most); // (cheap builds: as many as the land allows)
    const slowOnes = run(30);
    expect(slowOnes.calls).toBe(1);
  });

  it('leaves the rest of a pulse\'s homes for the next once they would run past HOMES.ms', () => {
    // (each home 50 ms, the limit 120: one, then one more (ending about 100 ms in), then the third would end past 120)
    const s = slow('placeHome', 50), homes = HOMES.ms;
    try {
      HOMES.ms = 120;
      district(1);
    } finally { s.undo(); HOMES.ms = homes; }
    expect(s.calls.n).toBeGreaterThan(0);
    expect(s.calls.n).toBeLessThanOrEqual(2);
  }, 240000);
});
