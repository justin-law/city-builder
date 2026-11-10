import { afterEach, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { setMap, registerWater, type MapRecord } from '../src/world/maps';
import { waterFromOutlines } from '../src/world/outlines';
import { cell, fromCell } from '../src/world/plane';
import { reconcileWater } from '../src/world/reconcile';
import { setWaterGuessed, setWaterSource, type WaterSource } from '../src/world/water';
import { World } from '../src/world/world';

/*
 * Online, a cell built on before its survey (or surveyed without OpenStreetMap) has Natural Earth's coarse water, while the browser
 * draws the map tiles' water there. In Greenland Natural Earth's fjords run kilometres into what is really land, so roads the player
 * drew on land came out as bridges. Over water that is only a guess, nothing is a bridge; the real survey's reconcile bridges real water.
 */
const c = cell(63, 41);
const map: MapRecord = { id: 'r63_c41', name: 'r63_c41', origin: { lat: c.lat, lon: c.lon }, onGlobe: true, scale: 1, half: c.half, cell: { row: 63, col: 41 }, downtown: { x: 0, y: 0 }, rings: { core: 300, inner: 800 }, water: 'test-guess', shared: 'none', sea: 'none' };
const ll = (x: number, y: number): [number, number] => { const p = fromCell(c, { x, y }); return [p.lon, p.lat]; };
const landOutline = () => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ll(a * c.half * 1.05, b * c.half * 1.05));
/** A box of water, in the cell's metres. */
const withLake = (x0: number, x1: number, y0: number, y1: number): WaterSource =>
  waterFromOutlines(map, { land: [landOutline()], water: [[ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1)]], exact: true });

function world(): World {
  registerWater('test-guess', () => withLake(150, 250, -100, 100));
  setMap(map);
  const w = new World();
  w.commit();
  return w;
}
const bridges = (w: World) => [...w.net.segs.values()].filter((s) => s.bridge).length;

afterEach(() => setWaterGuessed(false));

describe('water that is only a guess', () => {
  it('a road across surveyed water is a bridge', () => {
    const w = world();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 400, y: 0 }), 'street', 0);
    expect(bridges(w)).toBeGreaterThan(0);
  });

  it('a road across coarse water is not, until the survey comes in and bridges the real water', () => {
    const w = world();
    setWaterGuessed(true);
    w.addRoad(straight({ x: 0, y: 0 }, { x: 400, y: 0 }), 'street', 0);
    expect(bridges(w)).toBe(0);
    // The survey: the same lake, real now.
    setWaterGuessed(false);
    setWaterSource(withLake(150, 250, -100, 100));
    const r = reconcileWater(w);
    expect(r.bridged).toBe(1);
    expect(bridges(w)).toBeGreaterThan(0);
  });

  it('a guessed fjord that the survey finds is land leaves a plain road', () => {
    const w = world();
    setWaterGuessed(true);
    w.addRoad(straight({ x: 0, y: 0 }, { x: 400, y: 0 }), 'street', 0);
    setWaterGuessed(false);
    setWaterSource(waterFromOutlines(map, { land: [landOutline()], exact: true }));
    const r = reconcileWater(w);
    expect(r.bridged).toBe(0);
    expect(r.cutMetres).toBe(0);
    expect(bridges(w)).toBe(0);
  });
});
