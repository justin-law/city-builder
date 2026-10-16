import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { blocked, DEEP, KINDS, planBuilding, type Building } from '../src/world/buildings';
import { deepLot, depthFor } from '../src/world/infill';
import { coverage, FILL } from '../src/world/lotfill';
import { World } from '../src/world/world';
import { buildRegion, DOWNTOWN_DESIGN, rebuildDowntown } from '../src/world/region';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { setZone, zoneOf, type ZoneId } from '../src/world/zoning';

/** A grid of avenues, n x n blocks 150 m apart, with its south-west corner at (x0, y0). */
function grid(w: World, n: number, x0 = -1200, y0 = -300) {
  for (let k = 0; k <= n; k++) {
    w.addRoad(straight({ x: x0 + k * 150, y: y0 }, { x: x0 + k * 150, y: y0 + n * 150 }), 'avenue', 0);
    w.addRoad(straight({ x: x0, y: y0 + k * 150 }, { x: x0 + n * 150, y: y0 + k * 150 }), 'avenue', 0);
  }
  w.commit();
  return Array.from({ length: n * n }, (_, i) => ({ x0: x0 + (i % n) * 150, y0: y0 + Math.floor(i / n) * 150, x1: x0 + (i % n) * 150 + 150, y1: y0 + Math.floor(i / n) * 150 + 150 }));
}

/** Lot-frame coordinates of a world point. */
const local = (b: Building, x: number, y: number) => ({ u: (x - b.ox) * b.ux + (y - b.oy) * b.uy, v: (x - b.ox) * b.vx + (y - b.oy) * b.vy });

/** Build until developers find no more room. */
function saturate(w: World, place: () => unknown) { for (let miss = 0; miss < 25;) { if (place()) { miss = 0; w.commit(); } else miss++; } }

describe('lot fill', () => {
  it('a tower stands on a podium built out to its lot, clear of its drive, its parking and its garage ramp', () => {
    const w = new World();
    grid(w, 1);
    const seg = [...w.net.segs.values()][0];
    let podiums = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const b = planBuilding(w.net, 'tower', seg, 0.5, 1, seed);
      const added = b.blocks.filter((k) => k.windows === 'bands' && k.glass === '#3f4f5c' && (k.y0 ?? 0) === 0);
      if (b.form) podiums += added.length ? 1 : 0;
      for (const k of added) {
        // Inside the lot...
        expect(Math.abs(k.u) + k.w / 2).toBeLessThanOrEqual(b.w / 2 + 1e-6);
        expect(k.v - k.d / 2).toBeGreaterThanOrEqual(0);
        expect(k.v + k.d / 2).toBeLessThanOrEqual(b.d + 1e-6);
      }
      for (const k of added) {
        // ...and never over a parked car, a driveway or a garage ramp.
        for (const s of b.spaces) { if (s.hidden) continue; const p = local(b, s.x, s.y); if (p.v > 0) expect(Math.abs(p.u - k.u) < k.w / 2 && Math.abs(p.v - k.v) < k.d / 2).toBe(false); }
        for (const p of b.paved) expect(Math.abs(p.u - k.u) < (p.w + k.w) / 2 && Math.abs(p.v - k.v) < (p.d + k.d) / 2).toBe(false);
        for (const c of b.clear ?? []) expect(Math.abs(c.u - k.u) < (c.w + k.w) / 2 && Math.abs(c.v - k.v) < (c.d + k.d) / 2).toBe(false);
      }
    }
    expect(podiums).toBeGreaterThan(15); // (most real towers; a filler lot of mid-rises or parking has none)
  });

  it('the same seed builds the same building (the server and every client agree)', () => {
    const w = new World();
    grid(w, 1);
    const seg = [...w.net.segs.values()][1];
    for (const kind of Object.keys(FILL) as (keyof typeof FILL)[]) {
      const a = planBuilding(w.net, kind, seg, 0.4, -1, 77, { w: DEEP[kind]!.maxW - 4, d: DEEP[kind]!.maxD - 4 });
      const b = planBuilding(w.net, kind, seg, 0.4, -1, 77, { w: DEEP[kind]!.maxW - 4, d: DEEP[kind]!.maxD - 4 });
      expect(JSON.stringify({ ...a, id: 0 })).toBe(JSON.stringify({ ...b, id: 0 }));
    }
  });

  it('a city lot reaches half way to the street behind, and takes its whole slot of frontage', () => {
    const w = new World();
    grid(w, 1, 0, 0);
    // The south avenue of a 150 m block, looking north into it.
    const seg = [...w.net.segs.values()].find((s) => Math.abs(w.net.pointAt(s, 0.5).y) < 1)!;
    const side = ([1, -1] as const).find((sd) => depthFor(w.net, seg, sd, 0.5, 40) !== null)!;
    const hw = w.net.halfWidth(seg);
    // Lot fronts at the avenue's edge plus 2 m, both ways: what is left between them, halved.
    const half = Math.floor((150 - 2 * (hw + 2)) / 2);
    expect(depthFor(w.net, seg, side, 0.5, 40)).toBe(half);
    const b = deepLot(w.net, 'tower', seg, 0.5, side, 65, 5, [])!;
    expect(b.d).toBe(Math.min(DEEP.tower!.maxD, half));
    expect(b.w).toBeCloseTo(64.8, 5);
    expect(b.jobs).toBeGreaterThan(0);
    // Facing open land (the other side), there is no road behind: the lot is as deep as a city lot comes.
    expect(deepLot(w.net, 'shops', seg, 0.5, side === 1 ? -1 : 1, 40, 5, [])!.d).toBe(DEEP.shops!.maxD);
  });

  it('a built-out CBD covers its blocks: lots meet across the block and wall to wall, and none overlap', () => {
    const w = new World();
    const blocks = grid(w, 2);
    for (const s of w.net.segs.values()) setZone(s, 0, 'com-high');
    w.commit();
    const g = w.growth;
    saturate(w, () => g.placeCommercial('tower', undefined, 500, undefined, 'com-high'));
    const all = [...w.buildings.values()];
    expect(all.length).toBeGreaterThanOrEqual(8);
    for (const b of all) expect(blocked(w.net, b, all.filter((o) => o !== b))).toBe(false);
    const cv = coverage(w.net, all, blocks);
    expect(cv.lot).toBeGreaterThan(0.7); // (standard lots, a few metres apart and 50 m deep, took 60%)
    expect(cv.roof).toBeGreaterThan(0.4); // (towers on their own, in a plaza: under 30%)
    // Neighbours along a street share a lot line.
    const bySide = new Map<string, Building[]>();
    for (const b of all) { const k = `${b.access!.seg}:${b.access!.side}`; (bySide.get(k) ?? bySide.set(k, []).get(k)!).push(b); }
    let pairs = 0;
    for (const list of bySide.values()) {
      list.sort((a, b) => a.access!.t - b.access!.t);
      for (let i = 1; i < list.length; i++) {
        const gap = Math.hypot(list[i].ox - list[i - 1].ox, list[i].oy - list[i - 1].oy) - (list[i].w + list[i - 1].w) / 2;
        if (list[i].w > KINDS.tower.w && list[i - 1].w > KINDS.tower.w) { expect(gap).toBeLessThan(0.5); pairs++; }
      }
    }
    expect(pairs).toBeGreaterThan(0);
  });

  it('shops fill deeper lots too, and the suburbs keep their standard house lots', () => {
    const w = new World();
    const blocks = grid(w, 2);
    const zones: ZoneId[] = ['com-med', 'res-low'];
    for (const s of w.net.segs.values()) setZone(s, 0, zones[w.net.pointAt(s, 0.5).x < -1050 ? 0 : 1]);
    w.commit();
    const g = w.growth;
    saturate(w, () => g.placeCommercial('shops') ?? g.placeCommercial('smalloffice'));
    saturate(w, () => g.placeHome());
    const all = [...w.buildings.values()];
    const shops = all.filter((b) => b.kind === 'shops' || b.kind === 'smalloffice');
    expect(shops.length).toBeGreaterThan(4);
    expect(shops.some((b) => b.d > KINDS[b.kind].d + 8)).toBe(true);
    for (const b of all.filter((o) => o.kind === 'house')) {
      expect(b.w).toBeLessThanOrEqual(KINDS.house.w);
      expect(b.d).toBe(KINDS.house.d);
      expect(zoneOf(w.net.segs.get(b.access!.seg)!, b.access!.side)).toBe('res-low');
    }
    for (const b of all) expect(blocked(w.net, b, all.filter((o) => o !== b))).toBe(false);
    expect(coverage(w.net, all, blocks).lot).toBeGreaterThan(0.3);
  });

  it('a region saved with the old downtown is rebuilt with the dense one, once: the same every time, and players keep their land', () => {
    const w = new World();
    buildRegion(w);
    const p = w.plots!;
    p.as('ann').claim(p.at({ x: -3750, y: 250 }));
    w.addRoad(straight({ x: -3750, y: 0 }, { x: -3750, y: 400 }), 'street', 0);
    w.commit();
    w.subdivide(w.net.nearestSeg({ x: -3750, y: 200 }, 5)!.seg);
    w.commit();
    const save = JSON.parse(JSON.stringify(toSave(w, 'region', 0))) as SaveData;
    save.world!.downtown = 4; // (saved before this design)
    const theirs = (x: World) => [...x.buildings.values()].filter((b) => b.ox < -3000).map((b) => JSON.stringify(b)).sort();
    const roads = (x: World) => [...x.net.segs.values()].filter((sg) => x.net.pointAt(sg, 0.5).x < -3000).map((sg) => JSON.stringify(x.net.cubic(sg))).sort();
    const downtown = (x: World) => [...x.buildings.values()].filter((b) => b.ox > -1000 && b.ox < 0 && Math.abs(b.oy) < 500).map((b) => JSON.stringify({ ...b, id: 0 })).sort();
    const load = () => { const x = new World(); fromSave(JSON.parse(JSON.stringify(save)) as SaveData, x); return x; };
    const a = load(), b = load();
    expect(a.downtownDesign).toBeLessThan(DOWNTOWN_DESIGN);
    expect(rebuildDowntown(a)).toBe(true);
    expect(rebuildDowntown(b)).toBe(true);
    expect(a.downtownDesign).toBe(DOWNTOWN_DESIGN);
    // The same downtown from the same save (whoever rebuilds it), and Ann's street and houses as they were.
    expect(downtown(a)).toEqual(downtown(b));
    expect(theirs(a)).toEqual(theirs(w));
    expect(theirs(a).length).toBeGreaterThan(10);
    expect(roads(a)).toEqual(roads(w));
    // Denser than the old plan of standard lots: towers on lots that meet in the middle of the block.
    const XS = [-950, -800, -650, -500, -350, -200, -50], YS = [-450, -300, -150, 0, 150, 300, 450];
    const rects = XS.slice(0, 6).flatMap((x0, i) => YS.slice(0, 6).map((y0, j) => ({ x0, y0, x1: XS[i + 1], y1: YS[j + 1] })));
    const all = [...a.buildings.values()];
    expect(coverage(a.net, all, rects).roof).toBeGreaterThan(0.45);
    expect(all.filter((o) => o.kind === 'tower' && o.d > KINDS.tower.d).length).toBeGreaterThan(10);
    for (const o of all.filter((x) => x.ox > -1000 && x.ox < 0 && Math.abs(x.oy) < 500)) expect(blocked(a.net, o, all.filter((x) => x !== o))).toBe(false);
  }, 30_000);
});
