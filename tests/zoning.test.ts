import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { setZone, zoneAllows, zoneOf, zoneStretch, ZONE_MAX } from '../src/world/zoning';
import { sizeOf } from '../src/world/sizes';
import { World } from '../src/world/world';

const hour = (w: World, h: number, drivers = 0) => w.growth.hour(h, { drivers, employed: 0, approval: 60, segVolume: new Map() });

describe('frontage zoning', () => {
  it('keeps zones when a road is split by a new junction', () => {
    const w = new World();
    w.addRoad(straight({ x: -1300, y: 300 }, { x: -300, y: 300 }), 'avenue', 0); // clear of the river
    const s = [...w.net.segs.values()][0];
    setZone(s, 1, 'com-med');
    setZone(s, -1, 'res-low');
    w.addRoad(straight({ x: -800, y: 0 }, { x: -800, y: 600 }), 'street', 0); // crosses it
    const parts = [...w.net.segs.values()].filter((x) => x.type === 'avenue');
    expect(parts.length).toBe(2);
    for (const p of parts) { expect(zoneOf(p, 1)).toBe('com-med'); expect(zoneOf(p, -1)).toBe('res-low'); }
  });

  it('zones a long road a stretch at a time', () => {
    const w = new World();
    w.addRoad(straight({ x: -1300, y: 300 }, { x: -300, y: 300 }), 'avenue', 0);
    const s = [...w.net.segs.values()][0];
    const part = zoneStretch(w.net, s, 0.47);
    setZone(part, 1, 'com-med');
    const len = (x: typeof s) => Math.abs(w.net.nodes.get(x.b)!.x - w.net.nodes.get(x.a)!.x);
    expect(len(part)).toBeLessThanOrEqual(ZONE_MAX * 1.25);
    const zoned = [...w.net.segs.values()].filter((x) => zoneOf(x, 1));
    expect(zoned).toEqual([part]);
    expect([...w.net.segs.values()].reduce((m, x) => m + len(x), 0)).toBeCloseTo(1000, 3);
    // The next stroke along takes the next stretch, with no slivers left between; a short road is zoned whole.
    const rest = [...w.net.segs.values()].find((x) => w.net.nodes.get(x.a)!.x > -800 && x !== part)!;
    expect(len(zoneStretch(w.net, rest, 0.1))).toBeCloseTo(200, 3);
    expect(zoneStretch(w.net, part, 0.5)).toBe(part);
  });

  it('builds retail on commercial frontage and offices on office frontage, nothing elsewhere', () => {
    const w = new World();
    w.addRoad(straight({ x: -1300, y: 300 }, { x: -200, y: 300 }), 'stroad', 0);
    w.addRoad(straight({ x: -1300, y: -300 }, { x: -200, y: -300 }), 'avenue', 0);
    w.addRoad(straight({ x: -1400, y: 700 }, { x: -1400, y: -700 }), 'avenue', 0);
    w.addRoad(straight({ x: -1300, y: 0 }, { x: -200, y: 0 }), 'avenue', 0);
    for (const s of w.net.segs.values()) {
      const y = w.net.pointAt(s, 0.5).y;
      setZone(s, 0, s.type === 'stroad' ? 'com-med' : Math.abs(y + 300) < 1 ? 'office' : 'res-med');
    }
    for (let k = 0; k < 400; k++) w.growth.placeHome(); // rowhouses: enough households for shops to follow
    // Plenty of houses (for retail) and plenty of workers (for offices).
    for (let h = 8; h < 8 + 24 * 6; h++) hour(w, h, 4000);
    const kinds = [...w.buildings.values()].map((b) => ({ kind: b.kind, size: sizeOf(b), zone: b.access ? zoneOf(w.net.segs.get(b.access.seg)!, b.access.side) : undefined }));
    expect(kinds.some((k) => k.kind === 'office' || k.kind === 'tower')).toBe(true);
    expect(kinds.some((k) => ['strip', 'burger', 'gas', 'shops'].includes(k.kind))).toBe(true);
    for (const k of kinds) {
      // (offices on office land, or in their medium-density models on medium-density commercial: see sizes.ts)
      if (k.kind === 'office' || k.kind === 'tower') { expect(['office', 'com-med']).toContain(k.zone); expect(zoneAllows(k.zone, k.kind, k.size)).toBe(true); }
      if (['strip', 'burger', 'gas'].includes(k.kind)) expect(k.zone).toBe('com-med');
      if (k.kind === 'house' || k.kind === 'rowhouse') expect(k.zone).toBe('res-med');
    }
  });
  it('rezoned land that is built up changes hands: developers buy out the old homes and build what it is zoned for now', () => {
    const w = new World();
    w.addRoad(straight({ x: -1300, y: 300 }, { x: -200, y: 300 }), 'avenue', 0);
    w.addRoad(straight({ x: -1300, y: -300 }, { x: -200, y: -300 }), 'avenue', 0);
    for (const s of w.net.segs.values()) setZone(s, 0, 'res-low');
    for (let k = 0; k < 400; k++) w.growth.placeHome(); // both avenues lined with houses
    const main = [...w.net.segs.values()].find((s) => w.net.pointAt(s, 0.5).y > 0)!;
    const onMain = () => [...w.buildings.values()].filter((b) => b.access?.seg === main.id && b.access.side === 1);
    const houses = onMain().length;
    expect(houses).toBeGreaterThan(5);
    setZone(main, 1, 'com-med');
    w.commit();
    expect(onMain().every((b) => w.growth.misfit(b) === 'com-med')).toBe(true);
    expect(w.growth.frontageReport(main).find((f) => f.side === 1)!.note).toMatch(/rezoned/);
    const news: string[] = [];
    for (let h = 8; h < 8 + 24 * 3; h++) news.push(...hour(w, h, 300));
    expect(news.some((n) => /bought out/.test(n))).toBe(true);
    const now = onMain();
    expect(now.some((b) => ['strip', 'burger', 'gas', 'shops', 'storefront'].includes(b.kind))).toBe(true);
    expect(now.filter((b) => b.kind === 'house').length).toBeLessThan(houses);
  });
});
