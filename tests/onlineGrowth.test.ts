import { describe, expect, it } from 'vitest';
import { GROWTH_PULSE, ONLINE_GROWTH } from '../src/config';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { centreOf } from '../src/world/buildings';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}

/** Ann's plot with three streets zoned for homes (about sixty lots), then `seconds` of game time of the server's pulses: what is new on it. */
function grow(pulse: number, speed: number, seconds: number): number {
  const w = new World();
  buildRegion(w);
  w.unlocks = {};
  run(w, 'ann', { t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) });
  for (const x of [-3900, -3750, -3600]) {
    run(w, 'ann', { t: 'road', c: straight({ x, y: 0 }, { x, y: 450 }), type: 'street', level: 0, bridge: 'auto' });
    run(w, 'ann', { t: 'zone', p: { x: x + 8, y: 200 }, zone: 'res-low' });
    run(w, 'ann', { t: 'zone', p: { x: x - 8, y: 200 }, zone: 'res-low' });
  }
  const before = new Set(w.buildings.keys());
  let drivers = 0;
  for (const b of w.buildings.values()) drivers += b.households * 1.3;
  const inp = { drivers, employed: drivers * 0.8, approval: 60, segVolume: new Map<number, number>() };
  for (let t = pulse; t <= seconds; t += pulse) w.growth.pulse(inp, (speed * pulse) / 3600);
  return [...w.buildings.values()].filter((b) => !before.has(b.id) && w.plots!.ownerAt(centreOf(b)) === 'ann').length;
}

describe('online zoned growth', () => {
  it('fills zoned land about three times faster than a pulse every ten game minutes did', () => {
    // Twenty game minutes (80 real seconds), before the land runs out: it was 16 new buildings, now about 49.
    const old = grow(600, 1, 1200), now = grow(GROWTH_PULSE, ONLINE_GROWTH, 1200);
    expect(old).toBeGreaterThan(0);
    expect(now).toBeGreaterThanOrEqual(2.5 * old);
    expect(grow(GROWTH_PULSE, ONLINE_GROWTH, GROWTH_PULSE)).toBeGreaterThan(0); // something within the first pulse (13 real seconds)
  }, 60000);
});
