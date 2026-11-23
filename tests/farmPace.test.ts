import { describe, expect, it } from 'vitest';
import { GROWTH_PULSE, ONLINE_GROWTH } from '../src/config';
import { straight } from '../src/net/geometry';
import { buildingTax, cropMarket, farmsSupported, RATES } from '../src/world/economy';
import { farmScale } from '../src/world/buildings';
import { FARMS } from '../src/world/growth';
import { World } from '../src/world/world';
import { setZone } from '../src/world/zoning';

/**
 * Three long country avenues zoned for farms on both sides (about 10 km of farmland frontage), with no town at all.
 * Then `pulses` of the server's growth pulses: the farms that went up.
 */
function farmland(pulses: number, w = new World()): number {
  for (const x of [-3200, -2400, -1600]) w.addRoad(straight({ x, y: -3800 }, { x, y: -2100 }), 'avenue', 0);
  w.commit();
  for (const s of w.net.segs.values()) setZone(s, 0, 'farm');
  const g = w.growth;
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

  it('fills the farmland however small the town, and the crop money stays what the town supports', () => {
    // (Easthollow had 254 km of farmland and stopped at 124 farms, the most its 14,690 households allowed; the next town,
    // with no homes, at 2)
    const w = new World();
    const farms = farmland(20, w);
    expect(farms).toBeGreaterThan(farmsSupported(0) * 4);
    const all = [...w.buildings.values()], market = cropMarket(all);
    expect(market).toBeCloseTo(farmsSupported(0) / farms, 5);
    // What all the farms' crops earn together: the supported number's worth (at the average farm's size), no more.
    const crops = all.reduce((a, b) => a + buildingTax(b, market) - b.jobs * RATES.jobTax, 0);
    const average = all.reduce((a, b) => a + farmScale(b), 0) / farms;
    expect(crops).toBeCloseTo(RATES.farm * average * farmsSupported(0), 0);
    // While there are no more farms than the town eats from, each gets the full price, as before.
    expect(cropMarket(all.slice(0, farmsSupported(0)))).toBe(1);
  }, 240000);
});
