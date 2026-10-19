import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { centreOf, isSchool, isUtility } from '../src/world/buildings';
import { INFLUENCE, Plots, PLOT, splitAtPlotBorders } from '../src/world/plots';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';
import { setZone } from '../src/world/zoning';

describe('plots', () => {
  it('classes land by distance from downtown', () => {
    const p = new Plots();
    expect(p.classOf(p.at({ x: -250, y: 250 }))).toBe('core');
    expect(p.classOf(p.at({ x: -1750, y: 250 }))).toBe('inner');
    expect(p.classOf(p.at({ x: -3750, y: 2250 }))).toBe('suburb');
    expect(p.at({ x: 9000, y: 0 })).toBe(-1);
  });

  it('gives the first plot free, charges more for each one after, and wants new land to touch old land or a shared road', () => {
    const p = new Plots();
    const far = p.at({ x: -3750, y: 2250 }), byRoad = p.at({ x: -3750, y: 250 }), next = p.at({ x: -3750, y: 750 });
    expect(p.claimError(far)).toMatch(/border one you hold, or lie along a shared road \(the long avenues .*orange on the map while claiming; roads players build do not count/);
    expect(p.claimCost(byRoad)).toBe(0);
    expect(p.claim(byRoad)).toBeNull();
    expect(p.influence).toBe(INFLUENCE.start);
    expect(p.claimCost(next)).toBe(INFLUENCE.plot);
    expect(p.claim(next)).toBeNull(); // touches the first
    expect(p.influence).toBe(INFLUENCE.start - INFLUENCE.plot);
    expect(p.claim(p.at({ x: -3750, y: 1250 }))).toMatch(/influence/); // can't afford the third yet
    for (let h = 0; h < 30; h++) p.hour();
    expect(p.claim(p.at({ x: -3750, y: 1250 }))).toBeNull();
    expect(p.claimError(byRoad)).toMatch(/already/);
    expect(p.claimError(p.at({ x: 4900, y: 250 })) ?? '').not.toMatch(/water/); // (out at sea: yours to fill in, or bridge)
  });

  it('keeps roads on your own land, but lets them reach the shared road on the edge', () => {
    const p = new Plots();
    p.claim(p.at({ x: -3750, y: 250 }));
    expect(p.roadError(straight({ x: -3750, y: 0 }, { x: -3750, y: 400 }))).toBeNull(); // from the shared avenue into the plot
    expect(p.roadError(straight({ x: -3750, y: 100 }, { x: -3750, y: 900 }))).toMatch(/leaves your land/);
    expect(p.landError({ x: -3750, y: 250 })).toBeNull();
    expect(p.landError({ x: -3750, y: -250 })).toMatch(/not your land/);
    expect(p.shared({ x: -3000, y: 5 })).toBe(true);
    expect(p.shared({ x: -3000, y: 200 })).toBe(false);
  });

  it("'open' zoning rules: any zone on any road, in any plot", () => {
    const p = new Plots();
    const core = { x: -250, y: 250 }, inner = { x: -1750, y: 250 }, suburb = { x: -3750, y: 2250 };
    for (const at of [core, inner, suburb]) for (const zone of ['res-low', 'res-med', 'res-high', 'com-low', 'com-med', 'com-high', 'office', 'industrial', 'farm'] as const) for (const road of ['street', 'avenue', 'stroad'] as const) expect(p.zoneError(at, zone, road), `${zone} on a ${road}`).toBeNull();
  });

  it("'classic' zoning rules: anything downtown, medium density in the inner ring, houses, shops and industry beyond", () => {
    const p = new Plots(), c = 'classic' as const;
    const core = { x: -250, y: 250 }, inner = { x: -1750, y: 250 }, suburb = { x: -3750, y: 2250 };
    expect(p.zoneError(core, 'res-high', 'street', c)).toBeNull();
    expect(p.zoneError(inner, 'res-med', 'street', c)).toBeNull();
    expect(p.zoneError(inner, 'res-high', 'avenue', c)).toMatch(/medium density/);
    expect(p.zoneError(inner, 'farm', 'street', c)).toMatch(/out in the country/);
    expect(p.zoneError(suburb, 'res-low', 'street', c)).toBeNull();
    expect(p.zoneError(suburb, 'res-med', 'street', c)).toMatch(/single-family/);
    expect(p.zoneError(suburb, 'com-med', 'avenue', c)).toBeNull();
    expect(p.zoneError(suburb, 'com-med', 'street', c)).toBeNull(); // (small shop rows: a new town's first jobs)
    expect(p.zoneError(suburb, 'industrial', 'street', c)).toMatch(/avenues and stroads/);
    expect(p.zoneError(suburb, 'industrial', 'avenue', c)).toBeNull();
    expect(p.zoneError(suburb, 'office', 'avenue', c)).toMatch(/single-family/);
  });

  it('charges influence for changes downtown only', () => {
    const p = new Plots();
    expect(p.downtownFee({ x: -3750, y: 250 })).toBeNull();
    expect(p.influence).toBe(INFLUENCE.start);
    expect(p.downtownFee({ x: -250, y: 250 })).toBeNull();
    expect(p.influence).toBe(INFLUENCE.start - INFLUENCE.downtownChange);
    p.influence = 0;
    expect(p.downtownFee({ x: -250, y: 250 })).toMatch(/influence/);
  });

  it('cuts roads at plot borders and clears zoning that spilled onto land nobody holds', () => {
    // A world from before roads were cut: one 2 km avenue along the plots' edge, zoned as a single piece.
    const w = new World();
    w.plots = new Plots();
    w.addRoad(straight({ x: -4200, y: 3000 }, { x: -2300, y: 3000 }), 'avenue', 0);
    const whole = [...w.net.segs.values()];
    expect(whole.length).toBe(1);
    setZone(whole[0], 0, 'res-low');
    w.plots.owner.set(w.plots.at({ x: -3750, y: 3250 }), 'ann'); // Ann holds one plot north of it

    expect(splitAtPlotBorders(w.net)).toBe(4); // borders at x = -4000, -3500, -3000, -2500
    expect(splitAtPlotBorders(w.net)).toBe(0); // and nothing more the second time
    expect(w.net.segs.size).toBe(5);
    expect(w.plots.clearUnheldZones(w.net)).toBe(9); // ten sides were zoned; one fronts Ann's plot
    const zoned = [...w.net.segs.values()].filter((s) => s.zones);
    expect(zoned.length).toBe(1);
    const c = w.net.cubic(zoned[0]);
    expect(Math.min(c.p0.x, c.p3.x)).toBeGreaterThan(-4010);
    expect(Math.max(c.p0.x, c.p3.x)).toBeLessThan(-3490);
    expect(Object.keys(zoned[0].zones!).length).toBe(1); // the north side only
  });

  it('in the region, the city only grows on land you hold (and downtown), and claims survive a save', () => {
    const w = new World();
    buildRegion(w);
    const plots = w.plots!;
    // Zone the shared avenue's frontage along a suburban plot, without holding it: nothing may be built.
    const at = { x: -3750, y: 0 };
    const seg = w.net.nearestSeg(at, 5)!.seg;
    setZone(seg, 0, 'res-low');
    const before = w.buildings.size;
    for (let k = 0; k < 40; k++) w.growth.placeHome();
    const outside = [...w.buildings.values()].filter((b) => !isUtility(b.kind) && !isSchool(b.kind) && plots.classOf(plots.at({ x: b.ox, y: b.oy })) !== 'core').length;
    expect(outside).toBe(0);
    // Hold the plot north of the avenue: now homes go up there, and only there.
    expect(plots.claim(plots.at({ x: -3750, y: 250 }))).toBeNull();
    for (let k = 0; k < 200; k++) w.growth.placeHome();
    const homes = [...w.buildings.values()].filter((b) => b.kind === 'house');
    expect(homes.length).toBeGreaterThan(0);
    expect(w.buildings.size).toBeGreaterThan(before);
    for (const b of homes) expect(plots.owns(centreOf(b))).toBe(true);

    const again = new World();
    again.loadState(JSON.parse(JSON.stringify(w.saveState())));
    expect(again.plots!.owned.has(plots.at({ x: -3750, y: 250 }))).toBe(true);
    expect(PLOT).toBe(500);
  });
});
