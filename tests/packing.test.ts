import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { KINDS, planBuilding, type Building } from '../src/world/buildings';
import { cornerWing, frontRuns, packSite, buildPacked } from '../src/world/packing';
import { World } from '../src/world/world';
import { growOut, middleBlock, zonedGrid } from '../src/world/streetWall';

/** One long street with a cross street at each end. */
function street(): { w: World; seg: ReturnType<World['net']['segs']['get']> & object } {
  const w = new World();
  w.addRoad(straight({ x: -1500, y: 0 }, { x: -1300, y: 0 }), 'street', 0);
  w.addRoad(straight({ x: -1500, y: -100 }, { x: -1500, y: 100 }), 'street', 0);
  w.addRoad(straight({ x: -1300, y: -100 }, { x: -1300, y: 100 }), 'street', 0);
  w.commit();
  const seg = [...w.net.segs.values()].find((s) => Math.abs(w.net.pointAt(s, 0.5).y) < 1 && Math.abs(w.net.pointAt(s, 0.5).x + 1400) < 1)!;
  return { w, seg };
}

describe('lot packing', () => {
  it('a side of a street is free from one cross street to the other, and a lot cuts it in two', () => {
    const { w, seg } = street();
    const runs = frontRuns(w.net, seg, 1, []);
    expect(runs).toHaveLength(1);
    expect(runs[0].at0).toBe('road');
    expect(runs[0].at1).toBe('road');
    expect(runs[0].len).toBeGreaterThan(180);
    const b = planBuilding(w.net, 'walkup', seg, 0.5, 1, 3);
    const two = frontRuns(w.net, seg, 1, [b]);
    expect(two).toHaveLength(2);
    expect(two[0].at1).toBe('lot');
    expect(two[1].at0).toBe('lot');
    // (to the centimetre: the run stops where the lot starts)
    expect(two[0].len + two[1].len + b.w).toBeCloseTo(runs[0].len, 0);
  });

  it('a new lot goes against its neighbour, as wide as the gap, or an even share of a long one', () => {
    const { w, seg } = street();
    const first = buildPacked(w.net, packSite(w.net, 'walkup', seg, 0.5, 1, [])!, [], 1)!;
    // (a long run: an even share of it, against the cross street)
    expect(first.w).toBeGreaterThanOrEqual(12);
    expect(first.w).toBeLessThanOrEqual(40);
    const runs = frontRuns(w.net, seg, 1, [first]);
    expect(runs.length).toBe(1); // (it went to one end of the run: nothing left beyond it)
    const share = runs[0].len;
    // Lot after lot, each against the last: the side fills exactly, nothing left over wider than a centimetre or two.
    const all: Building[] = [first];
    for (let k = 0; k < 20; k++) {
      const p = packSite(w.net, 'walkup', seg, 0.5, 1, all);
      if (!p) break;
      const b = buildPacked(w.net, p, all, 10 + k);
      if (!b) break;
      all.push(b);
    }
    const left = frontRuns(w.net, seg, 1, all).reduce((n, r) => n + r.len, 0);
    expect(left).toBeLessThan(1);
    expect(share).toBeGreaterThan(0);
    for (const b of all) expect(b.w).toBeGreaterThanOrEqual(12 - 0.05);
  });

  it('a corner lot turns the corner: its end unit comes forward to it and a wing runs along the side street', () => {
    const { w, seg } = street();
    const p = packSite(w.net, 'walkup', seg, 0.02, 1, [])!;
    expect(p.corners.length).toBe(1);
    const b = buildPacked(w.net, p, [], 4)!;
    const standing = b.blocks.filter((k) => (k.y0 ?? 0) === 0 && k.h >= 2.5);
    const su = p.corners[0];
    // Something standing reaches the lot's corner at the front and at the back on that side.
    const reaches = (v: number) => standing.some((k) => su * (k.u + su * k.w / 2) > b.w / 2 - 0.5 && k.v - k.d / 2 <= v && k.v + k.d / 2 >= v);
    expect(reaches(0.5)).toBe(true);
    expect(reaches(b.d - 0.5)).toBe(true);
    // ...and nothing of what was there stands in the wing.
    const local = (sp: { x: number; y: number }) => ({ u: (sp.x - b.ox) * b.ux + (sp.y - b.oy) * b.uy, v: (sp.x - b.ox) * b.vx + (sp.y - b.oy) * b.vy });
    for (const sp of b.spaces) { const q = local(sp); expect(standing.some((k) => Math.abs(q.u - k.u) < k.w / 2 && Math.abs(q.v - k.v) < k.d / 2)).toBe(false); }
  });

  it('a wing only where there is room behind the building', () => {
    const { w, seg } = street();
    const b = planBuilding(w.net, 'storefront', seg, 0.5, 1, 3, { w: 20, d: 14 });
    const n = b.blocks.length;
    cornerWing(b, 1);
    expect(b.blocks.filter((k) => (k.y0 ?? 0) === 0 && k.h >= 2.5 && k.v > 10).length).toBe(0);
    expect(b.blocks.length).toBeLessThanOrEqual(n); // (the end unit may come forward; no wing)
  });

  it('terraces are as many houses of about 10 m as the lot holds, and the standard lot is drawn as it always was', () => {
    const { w, seg } = street();
    const std = planBuilding(w.net, 'rowhouse', seg, 0.5, 1, 7);
    expect(std.w).toBe(KINDS.rowhouse.w);
    expect(std.blocks.filter((k) => k.h >= 2.5).map((k) => k.u)).toEqual([-10, 0, 10]);
    expect(std.households).toBe(3);
    expect(std.paved[0]).toMatchObject({ u: 0, v: 21, w: 26, d: 8 });
    const wide = planBuilding(w.net, 'rowhouse', seg, 0.5, 1, 7, { w: 40, d: 34 });
    expect(wide.blocks.filter((k) => k.h >= 2.5)).toHaveLength(4);
    expect(wide.households).toBe(4);
  });

  it('a zoned medium-density block grows a street wall on all four sides, corners included: no gap over a metre', () => {
    const w = zonedGrid('res-med');
    growOut(w, 'res-med');
    const sides = middleBlock(w);
    expect(sides).toHaveLength(4);
    for (const s of sides) {
      expect(s.maxGap, s.side).toBeLessThanOrEqual(1);
      expect(s.built, s.side).toBeGreaterThan(90);
    }
  }, 60_000);

  it('buildings already standing are never moved: only new lots are packed', () => {
    const w = zonedGrid('res-med');
    const seg = [...w.net.segs.values()][3];
    const old = planBuilding(w.net, 'rowhouse', seg, 0.5, 1, 5);
    w.place(old);
    w.commit();
    const before = JSON.stringify(old);
    growOut(w, 'res-med');
    expect(JSON.stringify(w.buildings.get(old.id))).toBe(before);
  }, 60_000);
});
