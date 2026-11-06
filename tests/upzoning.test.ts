import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { setZone } from '../src/world/zoning';
import { World } from '../src/world/world';

const hour = (w: World, h: number, drivers = 0) => w.growth.hour(h, { drivers, employed: 0, approval: 60, segVolume: new Map() });

describe('upzoning', () => {
  const town = () => {
    const w = new World();
    w.addRoad(straight({ x: -1300, y: 300 }, { x: -200, y: 300 }), 'avenue', 0);
    w.addRoad(straight({ x: -1300, y: -300 }, { x: -200, y: -300 }), 'avenue', 0);
    for (const s of w.net.segs.values()) setZone(s, 0, 'res-low');
    for (let k = 0; k < 400; k++) w.growth.placeHome(); // both avenues lined with houses
    const main = [...w.net.segs.values()].find((s) => w.net.pointAt(s, 0.5).y > 0)!;
    const onMain = () => [...w.buildings.values()].filter((b) => b.access?.seg === main.id && b.access.side === 1);
    w.growth.noticeUpzoning(); // (what stands, on the zones it was built on)
    return { w, main, onMain };
  };

  it('houses on land upzoned to high-density residential are bought out a run at a time and apartments go up', () => {
    const { w, main, onMain } = town();
    const houses = onMain().length;
    expect(houses).toBeGreaterThan(5);
    setZone(main, 1, 'res-high');
    w.commit();
    expect(w.growth.noticeUpzoning()).toBe(houses);
    expect(onMain().every((b) => w.growth.underbuilt(b) === 'res-high' && !w.growth.misfit(b))).toBe(true);
    expect(w.growth.frontageReport(main).find((f) => f.side === 1)!.note).toMatch(/Upzoned/);
    const news: string[] = [];
    for (let h = 8; h < 8 + 24 * 4; h++) news.push(...hour(w, h, 300));
    expect(news.some((n) => /upzoned/.test(n))).toBe(true);
    const now = onMain();
    expect(now.some((b) => b.kind === 'apartments')).toBe(true);
    expect(now.filter((b) => b.kind === 'house').length).toBeLessThan(houses);
    // (the other avenue, still low density, is left alone)
    expect([...w.buildings.values()].filter((b) => b.access?.seg !== main.id && b.kind === 'house').length).toBeGreaterThan(5);
  });

  it('a map\'s own older buildings, standing on denser zoning from the start, are left alone', () => {
    const w = new World();
    w.addRoad(straight({ x: -1300, y: 300 }, { x: -200, y: 300 }), 'avenue', 0);
    for (const s of w.net.segs.values()) setZone(s, 0, 'res-low');
    for (let k = 0; k < 100; k++) w.growth.placeHome();
    for (const s of w.net.segs.values()) setZone(s, 0, 'res-high'); // (as a map is laid out: before growth has ever looked)
    expect(w.growth.noticeUpzoning()).toBe(0);
    const before = [...w.buildings.values()].filter((b) => b.kind === 'house').length;
    for (let h = 8; h < 8 + 24; h++) hour(w, h, 300);
    expect([...w.buildings.values()].filter((b) => b.kind === 'house').length).toBe(before);
  });

  it('downzoning leaves what stands, and so does a building a player placed by hand online', () => {
    const { w, main, onMain } = town();
    const [mine] = onMain();
    mine.owner = 'p1';
    setZone(main, 1, 'res-high');
    w.growth.noticeUpzoning();
    expect(onMain().filter((b) => w.growth.underbuilt(b)).length).toBe(onMain().length - 1);
    expect(w.growth.underbuilt(mine)).toBeNull();
    setZone(main, 1, 'res-low');
    expect(onMain().every((b) => !w.growth.underbuilt(b))).toBe(true);
  });
});
