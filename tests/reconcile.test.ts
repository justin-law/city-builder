import { describe, expect, it } from 'vitest';
import { straight, bez } from '../src/net/geometry';
import { setMap, registerWater, type MapRecord } from '../src/world/maps';
import { reconcileNote, reconcileWater } from '../src/world/reconcile';
import { setWaterSource, waterDepth, waterSpans, type WaterSource } from '../src/world/water';
import { World } from '../src/world/world';
import { cell } from '../src/world/plane';
import { waterFromOutlines } from '../src/world/outlines';
import { toCell, fromCell } from '../src/world/plane';

const c = cell(3, 3);
const map: MapRecord = { id: 'r3_c3', name: 'r3_c3', origin: { lat: c.lat, lon: c.lon }, onGlobe: true, scale: 1, half: c.half, cell: { row: 3, col: 3 }, downtown: { x: 0, y: 0 }, rings: { core: 300, inner: 800 }, water: 'test-land', shared: 'none', sea: 'none' };
/** All land. */
const landOutline = (): [number, number][] => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const p = fromCell(c, { x: a * c.half * 1.05, y: b * c.half * 1.05 }); return [p.lon, p.lat]; });
const land = (): WaterSource => waterFromOutlines(map, { land: [landOutline()], exact: true });
/** A lake: a box of water, in the cell's metres. */
const withLake = (x0: number, x1: number, y0: number, y1: number): WaterSource => {
  const ll = (x: number, y: number): [number, number] => { const p = fromCell(c, { x, y }); return [p.lon, p.lat]; };
  return waterFromOutlines(map, { land: [landOutline()], water: [[ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1)]], exact: true });
};
void toCell;

function world(): World {
  registerWater('test-land', land);
  setMap(map);
  const w = new World();
  w.commit();
  return w;
}
const road = (w: World, x0: number, y0: number, x1: number, y1: number, owner = 'ann') => {
  const ids = w.net.addRoad(straight({ x: x0, y: y0 }, { x: x1, y: y1 }), 'street', 0);
  for (const id of ids) { const s = w.net.segs.get(id)!; s.owner = owner; s.made = 1; }
  return ids;
};

describe('when the real water comes in', () => {
  it('turns a road across a little water into a bridge', () => {
    const w = world();
    road(w, 0, 0, 400, 0);
    setWaterSource(withLake(150, 250, -100, 100));
    const r = reconcileWater(w);
    expect(r.bridged).toBe(1);
    expect(r.cutMetres).toBe(0);
    expect([...w.net.segs.values()].filter((s) => s.bridge).length).toBeGreaterThan(0);
    // No road on the water that isn't a bridge, and it still joins up.
    for (const s of w.net.segs.values()) if (!s.bridge) expect(waterSpans(w.net.cubic(s))).toEqual([]);
    expect(r.owners.get('ann')?.bridged).toBe(1);
    expect(r.owners.get('ann')?.energy).toBe(0);
  });

  it('cuts a road that runs out into the water back to the shore, and pays for what went', () => {
    const w = world();
    road(w, 0, 0, 400, 0);
    setWaterSource(withLake(200, 900, -300, 300));
    const r = reconcileWater(w);
    expect(r.bridged).toBe(0);
    expect(r.cutMetres).toBeGreaterThan(150);
    expect(r.cutMetres).toBeLessThan(250);
    for (const s of w.net.segs.values()) expect(waterSpans(w.net.cubic(s))).toEqual([]);
    expect(w.net.segs.size).toBeGreaterThan(0);
    const n = r.owners.get('ann')!;
    expect(n.energy).toBeGreaterThanOrEqual(2);
    expect(reconcileNote(n)).toMatch(/cut back to the shore.*energy is back/);
    // (energy off, the bar hidden: the note leaves the energy out)
    expect(reconcileNote(n, false)).toMatch(/cut back to the shore\.$/);
  });

  it('takes away a road wholly in the water', () => {
    const w = world();
    road(w, 300, 0, 500, 0);
    setWaterSource(withLake(100, 900, -300, 300));
    const r = reconcileWater(w);
    expect(w.net.segs.size).toBe(0);
    expect(r.owners.get('ann')!.energy).toBe(2);
  });

  it('cuts rather than bridges across more water than a bridge could span', () => {
    const w = world();
    road(w, 0, 0, 400, 0); road(w, 400, 0, 800, 0); road(w, 800, 0, 1200, 0); road(w, 1200, 0, 1600, 0); road(w, 1600, 0, 2000, 0); road(w, 2000, 0, 2400, 0);
    setWaterSource(withLake(200, 2200, -300, 300));
    const r = reconcileWater(w);
    expect(r.bridged).toBe(0);
    expect(r.cutMetres).toBeGreaterThan(1900);
    expect([...w.net.segs.values()].length).toBe(2);
  });

  it('counts a border end as land to come out on', () => {
    const w = world();
    road(w, c.half - 500, 0, c.half, 0);
    w.net.nearestNode({ x: c.half, y: 0 }, 1)!.border = true;
    setWaterSource(withLake(c.half - 300, c.half + 100, -200, 200));
    const r = reconcileWater(w);
    expect(r.bridged).toBe(1);
  });

  it('takes away buildings and zoning in the water, and pays for those placed by hand', () => {
    const w = world();
    const [id] = road(w, 0, 0, 400, 0);
    const s = w.net.segs.get(id)!;
    const north = straight({ x: 0, y: 0 }, { x: 400, y: 0 });
    const plan = w.planAt('park', bez(north, 0.5), 1, true);
    expect(plan?.ok).toBe(true);
    plan!.b.handPlaced = true; plan!.b.owner = 'bob';
    w.place(plan!.b);
    const side = plan!.b.vy > 0 ? 'l' : 'r', other = side === 'l' ? 'r' : 'l';
    s.zones = { [other]: 'res-low' };
    s.zoneBy = { [other]: ['ann', 1] };
    // Both sides of the road go under, and the road itself stays dry on a causeway of land between two lakes: only its sides are wet.
    const ll = (x: number, y: number): [number, number] => { const p = fromCell(c, { x, y }); return [p.lon, p.lat]; };
    setWaterSource(waterFromOutlines(map, { land: [landOutline()], water: [[ll(-50, 12), ll(450, 12), ll(450, 300), ll(-50, 300)], [ll(-50, -300), ll(450, -300), ll(450, -12), ll(-50, -12)]], exact: true }));
    expect(waterDepth(200, 0)).toBeLessThanOrEqual(0);
    const r = reconcileWater(w);
    expect(r.buildings).toBe(1);
    expect(w.buildings.size).toBe(0);
    expect(r.zones).toBe(1);
    expect(r.owners.get('bob')!.energy).toBeGreaterThan(0);
    expect(r.owners.get('ann')!.energy).toBe(1);
    expect(w.net.segs.get(id)!.zones?.[other as 'l' | 'r']).toBeUndefined();
  });

  it('makes a bridge over what turns out to be land a road again', () => {
    const w = world();
    const ids = road(w, 0, 0, 400, 0);
    w.net.setBridge(ids[0], 'beam');
    const r = reconcileWater(w);
    expect(r.unbridged).toBe(1);
    expect(w.net.segs.get(ids[0])!.bridge).toBeUndefined();
  });

  it('leaves alone what is on dry land, and has nothing to say', () => {
    const w = world();
    road(w, 0, 0, 400, 0);
    const r = reconcileWater(w);
    expect([r.bridged, r.cutMetres, r.buildings, r.zones, r.unbridged]).toEqual([0, 0, 0, 0, 0]);
    expect(r.owners.size).toBe(0);
  });
});
