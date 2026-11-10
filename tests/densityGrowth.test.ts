import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { KINDS, lotAt, lotOf, type BuildingKind } from '../src/world/buildings';
import { depthFor, fitSize } from '../src/world/infill';
import { densityOf, sizeOf } from '../src/world/sizes';
import { World } from '../src/world/world';
import { setZone, zoneAllows, zoneDensities, zoneOf, type ZoneId } from '../src/world/zoning';

/** A grid of avenues `B` metres apart, every side zoned `zone`. */
function grid(zone: ZoneId, n = 3, B = 150): World {
  const w = new World(), X0 = -1500, Y0 = -400;
  for (let k = 0; k <= n; k++) {
    w.addRoad(straight({ x: X0 + k * B, y: Y0 }, { x: X0 + k * B, y: Y0 + n * B }), 'avenue', 0);
    w.addRoad(straight({ x: X0, y: Y0 + k * B }, { x: X0 + n * B, y: Y0 + k * B }), 'avenue', 0);
  }
  w.commit();
  for (const s of w.net.segs.values()) setZone(s, 0, zone);
  w.commit();
  return w;
}
const saturate = (w: World, place: () => unknown, misses = 20) => { for (let m = 0; m < misses;) { if (place()) { m = 0; w.commit(); } else m++; } };
const zoneOfB = (w: World, b: { access: { seg: number; side: 1 | -1 } | null }) => (b.access ? zoneOf(w.net.segs.get(b.access.seg)!, b.access.side) : undefined);

describe('zoned growth by density and footprint', () => {
  it('each zone builds only models of its density', () => {
    for (const [zone, place] of [
      ['res-low', (w: World) => w.growth.placeHome()],
      ['res-med', (w: World) => w.growth.placeHome()],
      ['res-high', (w: World) => w.growth.placeCommercial('apartments')],
      ['com-med', (w: World) => w.growth.placeCommercial((['shops', 'strip', 'smalloffice', 'office'] as BuildingKind[])[w.buildings.size % 4])],
    ] as [ZoneId, (w: World) => unknown][]) {
      const w = grid(zone);
      saturate(w, () => place(w));
      const built = [...w.buildings.values()].filter((b) => zoneOfB(w, b) === zone);
      expect(built.length, zone).toBeGreaterThan(5);
      for (const b of built) {
        expect(zoneAllows(zone, b.kind, sizeOf(b)), `${b.kind} ${sizeOf(b)} on ${zone}`).toBe(true);
        expect(zoneDensities(zone), zone).toContain(densityOf(b.kind, sizeOf(b)));
      }
      // (a block the standard apartment block fills, wall to wall, gets that, not a high-rise in a plaza: see placeCommercial)
      if (zone === 'res-high') expect(built.filter((b) => sizeOf(b) === 'medium').length).toBeGreaterThan(built.length / 2);
    }
  }, 30_000); // (four zones built out)

  it('picks the model by how the land fits: the large one on a deep block, the deepest that fits a shallow one, the small one where only it fits', () => {
    const w = new World();
    w.addRoad(straight({ x: -1500, y: 0 }, { x: -500, y: 0 }), 'avenue', 0);
    w.addRoad(straight({ x: -1500, y: 260 }, { x: -500, y: 260 }), 'avenue', 0); // a deep block: about 125 m to its middle
    w.addRoad(straight({ x: -1500, y: -90 }, { x: -500, y: -90 }), 'avenue', 0); // a shallow one behind the other side
    w.commit();
    const seg = [...w.net.segs.values()].find((s) => Math.abs(w.net.pointAt(s, 0.5).y) < 1)!;
    // Which side faces the deep block?
    const deepSide = (([1, -1] as const).find((side) => { const l = fitSize(w.net, 'strip', seg, 0.5, side, []); return l && l.size === 'large'; }))!;
    expect(deepSide).toBeTruthy();
    expect(fitSize(w.net, 'strip', seg, 0.5, deepSide, [])!.size).toBe('large');
    // Without the large model on offer (a zone of another density), the standard one.
    expect(fitSize(w.net, 'strip', seg, 0.5, deepSide, [], ['small', 'medium'])!.size).toBe('medium');
    // The shallow side: about 40 m to the middle of the block, too shallow for two strip malls back to back. Empty,
    // it is one lot deep, the deepest that fits it whole: the standard one (70 m deep)...
    const shallowSide = -deepSide as 1 | -1, half = depthFor(w.net, seg, shallowSide, 0.5, KINDS.strip.w)!;
    expect(half).toBeLessThan(lotOf('strip', 'medium').d);
    expect(fitSize(w.net, 'strip', seg, 0.5, shallowSide, [])?.size).toBe('medium');
    // ...but with a lot already coming the other way, leaving room for the small one only, the small one.
    const back = [...w.net.segs.values()].find((s) => Math.abs(w.net.pointAt(s, 0.5).y + 90) < 1)!;
    const p = w.net.pointAt(seg, 0.5), t = w.net.nearestSeg({ x: p.x, y: -90 }, 5)!.t;
    const facing = ([1, -1] as const).find((side) => lotAt(w.net, 'house', back, t, side, 40, 10).oy > -90)!;
    const across = lotAt(w.net, 'house', back, t, facing, 120, 2 * half + 2 - lotOf('strip', 'small').d - 4);
    expect(fitSize(w.net, 'strip', seg, 0.5, shallowSide, [across])?.size).toBe('small');
  });

  it('house gardens reach back into a block, so its middle is not left empty', () => {
    const w = grid('res-low');
    saturate(w, () => w.growth.placeHome());
    const before = [...w.buildings.values()].reduce((m, b) => m + b.w * b.d, 0);
    saturate(w, () => w.growth.deepenGardens() || null);
    const houses = [...w.buildings.values()].filter((b) => b.kind === 'house');
    const after = houses.reduce((m, b) => m + b.w * b.d, 0);
    expect(after).toBeGreaterThan(before * 1.15);
    expect(houses.filter((b) => b.d > KINDS.house.d + 4).length).toBeGreaterThan(houses.length / 5); // (not the corner houses: the cross street's lots go there)
    // ...and no garden runs into another lot, or past the middle of the block.
    for (const b of houses) expect(b.d, `house ${b.id}`).toBeLessThanOrEqual(75);
  });

  it('says which houses it changed where they stand, once: a server has to send those again', () => {
    const w = grid('res-low');
    saturate(w, () => w.growth.placeHome());
    expect(w.growth.takeChanged()).toEqual([]);
    const depth = new Map([...w.buildings.values()].map((b) => [b.id, b.d]));
    saturate(w, () => w.growth.deepenGardens() || null);
    const deeper = [...w.buildings.values()].filter((b) => b.d !== depth.get(b.id)).map((b) => b.id).sort((a, b) => a - b);
    expect(deeper.length).toBeGreaterThan(0);
    expect(w.growth.takeChanged().sort((a, b) => a - b)).toEqual(deeper);
    expect(w.growth.takeChanged()).toEqual([]);
  });
});
