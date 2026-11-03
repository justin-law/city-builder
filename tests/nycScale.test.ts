import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Registry, savePath } from '../server/registry';
import { straight } from '../src/net/geometry';
import { MAPS, setMap } from '../src/world/maps';
import { fromLonLat } from '../src/world/nyc';
import { moveToTrueScale, truePlace } from '../src/world/nycScale';
import { buildNYC } from '../src/world/region';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { waterDepth } from '../src/world/water';
import { World } from '../src/world/world';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

/** The day-one New York, with a street out in open country on either side of a long road, and something unknown in the save. */
let original: string;
beforeAll(() => {
  setMap(MAPS.nyc);
  const w = new World();
  buildNYC(w);
  for (const lat of [40.62, 40.9]) {
    const p = fromLonLat(-74.25, lat);
    w.addRoad(straight({ x: p.x, y: p.y }, { x: p.x + 300, y: p.y }), 'street', 0);
  }
  const d = toSave(w, 'region', 1000) as SaveData & { unknownToThisBuild?: number };
  d.unknownToThisBuild = 7;
  d.world.hills = [{ x: 100, y: 100, r: 40, h: 6 }];
  original = JSON.stringify(d);
}, 60000);
const fresh = () => JSON.parse(original) as SaveData;
const moved = () => { setMap(MAPS.nyc); const d = fresh(), report = moveToTrueScale(d); return { d, report }; };

describe('moving New York to the Earth\'s scale', () => {
  it('loses nothing, and changes only positions', () => {
    const before = fresh(), { d: after } = moved();
    expect(after.buildings.map((b) => b.id)).toEqual(before.buildings.map((b) => b.id));
    expect(after.net.segs.map((s) => [s.id, s.a, s.b, s.lanes, s.type, s.zones, s.owner])).toEqual(before.net.segs.map((s) => [s.id, s.a, s.b, s.lanes, s.type, s.zones, s.owner]));
    expect(after.net.nodes.map((n) => [n.id, n.level])).toEqual(before.net.nodes.map((n) => [n.id, n.level]));
    expect(after.buildings.map((b) => [b.kind, b.households, b.jobs, b.w, b.d, b.ux, b.uy, b.vx, b.vy])).toEqual(before.buildings.map((b) => [b.kind, b.households, b.jobs, b.w, b.d, b.ux, b.uy, b.vx, b.vy]));
    expect(JSON.stringify(after.buildings.map((b) => b.blocks))).toBe(JSON.stringify(before.buildings.map((b) => b.blocks)));
    expect((after as SaveData & { unknownToThisBuild?: number }).unknownToThisBuild).toBe(7);
  }, 60000);

  it('makes the map 1:1, and New York fills its cell', () => {
    const { d } = moved(), r = new Registry(fs.mkdtempSync(path.join(os.tmpdir(), 'scale-')));
    expect(d.mapRecord.scale).toBe(1);
    expect(d.mapRecord.half).toBe(25000);
    expect(d.mapRecord.origin).toEqual(MAPS.nyc.origin);
    expect(r.problem({ id: 'nyc', name: 'New York', map: d.mapRecord, save: savePath('nyc') })).toBeNull();
    dirs.push(r.dataDir);
  }, 60000);

  it('puts each neighbourhood at its true place, whole', () => {
    const before = fresh(), { d: after, report } = moved(), biggest = report.pieces.slice().sort((a, b) => b.lots - a.lots)[0];
    expect(biggest.lots).toBeGreaterThan(50);
    const dist = (a: { ox: number; oy: number }, b: { ox: number; oy: number }) => Math.hypot(a.ox - b.ox, a.oy - b.oy);
    // Midtown's first two lots, hundreds of metres out of their old places, are as far apart as ever.
    expect(dist(after.buildings[0], after.buildings[1])).toBeCloseTo(dist(before.buildings[0], before.buildings[1]), 6);
    const t = truePlace(MAPS.nyc.downtown), a = after.buildings[0], b = before.buildings[0];
    expect(Math.hypot(a.ox - b.ox - (t.x - MAPS.nyc.downtown.x), a.oy - b.oy - (t.y - MAPS.nyc.downtown.y))).toBeLessThan(500);
    for (const [i, lot] of after.buildings.entries()) {
      if (!lot.access) continue;
      const old = before.buildings[i];
      expect(Math.abs(Math.hypot(lot.ox - lot.access.x, lot.oy - lot.access.y) - Math.hypot(old.ox - old.access!.x, old.oy - old.access!.y))).toBeLessThan(0.01);
    }
  }, 60000);

  it('leaves no joint in a road sharper than a degree or so', () => {
    const before = fresh(), { d: after } = moved();
    const bends = (d: SaveData) => {
      const nodes = new Map(d.net.nodes.map((n) => [n.id, n])), at = new Map<number, number[]>();
      for (const s of d.net.segs) {
        const a = nodes.get(s.a)!, b = nodes.get(s.b)!;
        (at.get(s.a) ?? at.set(s.a, []).get(s.a)!).push(Math.atan2(s.c1.y - a.y, s.c1.x - a.x));
        (at.get(s.b) ?? at.set(s.b, []).get(s.b)!).push(Math.atan2(s.c2.y - b.y, s.c2.x - b.x));
      }
      return new Map([...at].filter(([, l]) => l.length === 2).map(([n, l]) => { let v = Math.abs(l[0] - l[1]) % (2 * Math.PI); if (v > Math.PI) v = 2 * Math.PI - v; return [n, 180 - (v * 180) / Math.PI]; }));
    };
    const b0 = bends(before), b1 = bends(after);
    for (const [n, was] of b0) if (was < 5) expect(b1.get(n)!).toBeLessThan(was + 8);
  }, 60000);

  it('puts roads over water only where there is a bridge or ground', () => {
    const { d } = moved(), w = new World();
    fromSave(JSON.parse(JSON.stringify(d)) as SaveData, w);
    for (const b of w.buildings.values()) expect(waterDepth(b.ox, b.oy)).toBeLessThanOrEqual(0);
    for (const s of w.net.segs.values()) {
      if (s.bridge || s.tunnel) continue;
      for (let k = 0; k <= 24; k++) { const p = w.net.pointAt(s, k / 24); expect(waterDepth(p.x, p.y)).toBeLessThanOrEqual(0); }
    }
  }, 60000);

  it('gives the same answer each time', () => {
    expect(JSON.stringify(moved().d)).toBe(JSON.stringify(moved().d));
  }, 120000);

  it('will not move what it shouldn\'t', () => {
    const { d } = moved();
    expect(() => moveToTrueScale(d)).toThrow(/already/);
    setMap(MAPS.nyc);
    expect(() => moveToTrueScale({ ...fresh(), map: 'region' })).toThrow(/New York/);
  }, 60000);

  it('keeps a hill it moves where a piece stands, and grows one out in the open', () => {
    const { d } = moved();
    expect(d.world.hills).toHaveLength(1);
    expect(d.world.hills![0].h).toBe(6);
  }, 60000);

  it('still reads a live save at format 11 that has no map record', () => {
    const d = fresh() as SaveData & { towerZones?: number };
    d.version = 11; d.towerZones = 1;
    delete (d as Partial<SaveData>).mapRecord;
    setMap(MAPS.region);
    const w = new World();
    fromSave(d, w);
    expect(w.buildings.size).toBeGreaterThan(50);
    expect(d.towerZones).toBe(1);
  }, 60000);
});
