import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';
import { CATCH_UP, missedPulses, PULSE_REAL_S } from '../server/catchUp';

function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}

/** Ann's plot with a street zoned for homes (or not), and the inputs for a pulse. */
function town(zoned: boolean) {
  const w = new World();
  buildRegion(w);
  w.unlocks = {};
  run(w, 'ann', { t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) });
  run(w, 'ann', { t: 'road', c: straight({ x: -3750, y: 0 }, { x: -3750, y: 450 }), type: 'street', level: 0, bridge: 'auto' });
  if (zoned) for (const dx of [8, -8]) run(w, 'ann', { t: 'zone', p: { x: -3750 + dx, y: 200 }, zone: 'res-low' });
  let drivers = 0;
  for (const b of w.buildings.values()) drivers += b.households * 1.3;
  return { w, inp: { drivers, employed: drivers * 0.8, approval: 60, segVolume: new Map<number, number>() } };
}

/** placeHome, made to miss its first `misses` calls: counts the homes it went on to build. */
function missFirst(w: World, misses: number) {
  const g = w.growth as unknown as { placeHome(): unknown }, real = g.placeHome.bind(g), seen = { calls: 0, built: 0 };
  g.placeHome = () => {
    if (seen.calls++ < misses) return null;
    const b = real();
    if (b) seen.built++;
    return b;
  };
  return seen;
}
const carry = (w: World) => (w.growth as unknown as { homeCarry: number }).homeCarry;

describe('home growth in a pulse', () => {
  it('a lot that does not fit no longer throws the pulse away', () => {
    const { w, inp } = town(true);
    (w.growth as unknown as { homeCarry: number }).homeCarry = 5;
    const seen = missFirst(w, 1);
    w.growth.pulse(inp, 0.05);
    expect(seen.calls).toBeGreaterThan(1); // (it tried again after the miss)
    expect(seen.built).toBeGreaterThan(0);
  }, 60000);

  it('keeps what is left after a few misses for the next pulse', () => {
    const { w, inp } = town(true);
    (w.growth as unknown as { homeCarry: number }).homeCarry = 5;
    const seen = missFirst(w, 1000);
    w.growth.pulse(inp, 0.05);
    expect(seen.calls).toBe(4);
    expect(carry(w)).toBeGreaterThanOrEqual(5); // (nothing built, and the frontage is still there)
    expect(carry(w)).toBeLessThanOrEqual(12);
  }, 60000);

  it('lets the carry go where nothing is zoned for homes', () => {
    const { w, inp } = town(false);
    (w.growth as unknown as { homeCarry: number }).homeCarry = 5;
    w.growth.pulse(inp, 0.05);
    expect(carry(w)).toBe(0);
  }, 60000);
});

describe('growth missed while asleep', () => {
  it('a pulse for every 13 real seconds asleep, up to two hours', () => {
    expect(PULSE_REAL_S).toBeCloseTo(200 / 15, 5);
    expect(missedPulses(0)).toBe(0);
    expect(missedPulses(-5000)).toBe(0); // (a clock that went backwards)
    expect(missedPulses(NaN)).toBe(0);
    expect(missedPulses(12_000)).toBe(0);
    expect(missedPulses(60_000)).toBe(4);
    expect(missedPulses(3600_000)).toBe(270);
    expect(missedPulses(2 * 3600_000)).toBe(540);
    expect(missedPulses(30 * 24 * 3600_000)).toBe(missedPulses(CATCH_UP.maxMs));
  });
});
