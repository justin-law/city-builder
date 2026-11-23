import { describe, expect, it } from 'vitest';
import { GROWTH_PULSE, ONLINE_GROWTH } from '../src/config';
import { straight } from '../src/net/geometry';
import { FARMS } from '../src/world/growth';
import { World } from '../src/world/world';
import { setZone } from '../src/world/zoning';

/**
 * Three long country avenues zoned for farms on both sides (about 10 km of farmland frontage), in a town big enough
 * to want many more farms than that. Then `pulses` of the server's growth pulses: the farms that went up.
 */
function farmland(pulses: number): number {
  const w = new World();
  for (const x of [-3200, -2400, -1600]) w.addRoad(straight({ x, y: -3800 }, { x, y: -2100 }), 'avenue', 0);
  w.commit();
  for (const s of w.net.segs.values()) setZone(s, 0, 'farm');
  const g = w.growth, addFarm = g.addFarm.bind(g);
  g.addFarm = () => addFarm(100_000); // (how many farms the town supports is not what is measured here)
  const inp = { drivers: 0, employed: 0, approval: 60, segVolume: new Map<number, number>() };
  for (let k = 0; k < pulses; k++) g.pulse(inp, (ONLINE_GROWTH * GROWTH_PULSE) / 3600);
  let farms = 0;
  for (const b of w.buildings.values()) if (b.kind === 'farm') farms++;
  return farms;
}

describe('zoned farmland fills in minutes (FARMS)', () => {
  it('builds farms several times as fast as one farmer every dozen pulses did', () => {
    // Twenty pulses: about four and a half real minutes online. The old odds (a quarter, one farm a try) built one or
    // two; now most pulses build one or more.
    const now = { ...FARMS };
    let old, fast;
    try {
      Object.assign(FARMS, { odds: 0.25, most: 1 });
      old = farmland(20);
      Object.assign(FARMS, now);
      fast = farmland(20);
    } finally { Object.assign(FARMS, now); }
    expect(fast).toBeGreaterThanOrEqual(8);
    expect(fast).toBeGreaterThanOrEqual(3 * Math.max(1, old));
  }, 240000);

  it('still keeps to the number of farms the town supports', () => {
    const w = new World();
    w.addRoad(straight({ x: -3200, y: -3800 }, { x: -3200, y: -2100 }), 'avenue', 0);
    w.commit();
    for (const s of w.net.segs.values()) setZone(s, 0, 'farm');
    const inp = { drivers: 0, employed: 0, approval: 60, segVolume: new Map<number, number>() };
    for (let k = 0; k < 20; k++) w.growth.pulse(inp, (ONLINE_GROWTH * GROWTH_PULSE) / 3600);
    let farms = 0;
    for (const b of w.buildings.values()) if (b.kind === 'farm') farms++;
    expect(farms).toBe(2); // (no households: a couple of farms, as before)
  }, 240000);
});
