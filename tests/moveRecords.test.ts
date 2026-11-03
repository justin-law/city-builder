import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { moveActions, moveLogFile, movePhotos, moveRecordsTo, moveReports } from '../server/moveRecords';
import type { V2 } from '../src/net/geometry';
import type { PhotoMeta } from '../src/online/photos';
import { buildStart, buildTrueNYC } from '../src/world/region';
import { currentMap, MAPS, setMap } from '../src/world/maps';
import { moveToTrueScale, trueRecord } from '../src/world/nycScale';
import { buildNYC } from '../src/world/region';
import { hillStamps } from '../src/world/hills';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { setTerrain, waterDepth, waterSpans } from '../src/world/water';
import { World } from '../src/world/world';
import type { Report } from '../server/moderation';

const dirs: string[] = [];
const temp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'records-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const place = (p: V2): V2 => ({ x: p.x + 1000.4, y: p.y - 500.6 });
const photo = (over: Partial<PhotoMeta> = {}): PhotoMeta => ({ id: 'abc', by: 'p', name: 'n', at: 1, x: 10, y: 20, cam: { x: 11, y: 21, zoom: 15, yaw: 0.5, pitch: 0.2 }, w: 10, h: 10, ...over });

describe('moving what a world keeps about places', () => {
  it('moves the action log, and leaves out a half-written line', () => {
    const m = moveActions(`${JSON.stringify({ at: 5, who: 'a', t: 'road', x: 10, y: 20 })}\n{"at":6,"who"`, place);
    expect(m.moved).toBe(1);
    expect(m.skipped).toBe(1);
    expect(JSON.parse(m.text.trim())).toEqual({ at: 5, who: 'a', t: 'road', x: 1010, y: -481 });
  });

  it('moves reports, keeping everything else', () => {
    const r = { id: 3, at: 9, x: 1, y: 2, note: 'n', by: 'b', byName: 'B', suspects: [{ who: 'w', name: 'W', actions: 1, first: 1, last: 2 }] } as Report;
    expect(moveReports([r], place)[0]).toEqual({ ...r, x: 1001.4, y: -498.6 });
  });

  it('moves a photo\'s pin, camera and eye together, and keeps which way it looks', () => {
    const [p] = movePhotos([photo({ cam: { x: 11, y: 21, zoom: 15, yaw: 0.5, pitch: 0.2, street: { x: 12, y: 22, h: 1, pitch: 0.1 } } })], place);
    expect(p.x).toBeCloseTo(1010.4); expect(p.y).toBeCloseTo(-480.6);
    expect(p.cam.x).toBeCloseTo(1011.4); expect(p.cam.y).toBeCloseTo(-479.6);
    expect(p.cam.street!.x).toBeCloseTo(1012.4); expect(p.cam.street!.y).toBeCloseTo(-478.6);
    expect([p.cam.zoom, p.cam.yaw, p.cam.pitch, p.cam.street!.h, p.cam.street!.pitch]).toEqual([15, 0.5, 0.2, 1, 0.1]);
  });

  it('copies a folder\'s records, moved, and never touches the original', () => {
    const from = temp(), to = path.join(temp(), 'out'), log = JSON.stringify({ at: 5, who: 'a', t: 'road', x: 10, y: 20 }) + '\n';
    const mod = JSON.stringify({ reports: [{ id: 1, at: 1, x: 5, y: 6, note: '', by: '', byName: '', suspects: [] }], nextId: 2, ips: ['1.1.1.1'], devices: [], seen: [] }), pics = JSON.stringify([photo()]);
    fs.writeFileSync(path.join(from, 'actions.log'), log);
    fs.writeFileSync(path.join(from, 'moderation.json'), mod);
    fs.writeFileSync(path.join(from, 'photos.json'), pics);
    fs.mkdirSync(path.join(from, 'photos'));
    fs.writeFileSync(path.join(from, 'photos/abc.jpg'), 'jpg');
    expect(moveRecordsTo(from, to, place)).toEqual({ actions: 1, reports: 1, photos: 1, skipped: 0 });
    expect(fs.readFileSync(path.join(from, 'actions.log'), 'utf8')).toBe(log);
    expect(fs.readFileSync(path.join(from, 'moderation.json'), 'utf8')).toBe(mod);
    expect(fs.readFileSync(path.join(from, 'photos.json'), 'utf8')).toBe(pics);
    const out = JSON.parse(fs.readFileSync(path.join(to, 'moderation.json'), 'utf8')) as { reports: Report[]; ips: string[] };
    expect(out.reports[0].x).toBeCloseTo(1005.4);
    expect(out.ips).toEqual(['1.1.1.1']);
    expect(fs.readFileSync(path.join(to, 'photos/abc.jpg'), 'utf8')).toBe('jpg');
  });

  it('moves a long log a line at a time, and links pictures rather than copying them', () => {
    const d = temp(), from = path.join(d, 'a.log'), to = path.join(d, 'b.log'), N = 40000;
    const line = (k: number) => JSON.stringify({ at: k, who: 'élan', t: 'road', x: k, y: 0 });
    fs.writeFileSync(from, Array.from({ length: N }, (_, k) => line(k)).join('\n') + '\n{"half');
    expect(moveLogFile(from, to, (p) => ({ x: p.x + 1, y: p.y }))).toEqual({ moved: N, skipped: 1 });
    const out = fs.readFileSync(to, 'utf8').trim().split('\n');
    expect(out.length).toBe(N);
    expect(JSON.parse(out[N - 1])).toEqual({ at: N - 1, who: 'élan', t: 'road', x: N, y: 0 });
    const src = temp(), dst = path.join(temp(), 'out');
    fs.writeFileSync(path.join(src, 'photos.json'), '[]');
    fs.mkdirSync(path.join(src, 'photos'));
    fs.writeFileSync(path.join(src, 'photos/x.jpg'), 'jpg');
    moveRecordsTo(src, dst, place);
    expect(fs.statSync(path.join(dst, 'photos/x.jpg')).ino).toBe(fs.statSync(path.join(src, 'photos/x.jpg')).ino);
  });

  it('skips what isn\'t there, and refuses to write over itself', () => {
    const d = temp();
    expect(moveRecordsTo(d, path.join(d, 'out'), place)).toEqual({ actions: 0, reports: 0, photos: 0, skipped: 0 });
    expect(() => moveRecordsTo(d, d, place)).toThrow(/another folder/);
  });

  it('gets a migration\'s own offsets: a logged edit in a neighbourhood goes where its neighbourhood went', () => {
    setMap(MAPS.nyc);
    const w = new World();
    buildNYC(w);
    const d = JSON.parse(JSON.stringify(toSave(w, 'region', 0))) as SaveData, was = d.buildings[0], at = { x: was.ox, y: was.oy };
    const wasAt = { ...at }, report = moveToTrueScale(d);
    const q = report.place(wasAt), now = d.buildings[0];
    expect(Math.hypot(q.x - now.ox, q.y - now.oy)).toBeLessThan(2);
  }, 60000);
});

/** No road on water without a bridge, and each new bridge in one style with those it runs into. (The old map's own crossings may mix, approach and span.) */
function crossingsAreWhole(w: World, old: World): void {
  let added = 0;
  for (const s of w.net.segs.values()) {
    if (s.tunnel) continue;
    if (!s.bridge) { expect(waterSpans(w.net.cubic(s)).length).toBe(0); continue; }
    if (old.net.segs.get(s.id)?.bridge) continue;
    added++;
    for (const n of [s.a, s.b]) for (const o of w.net.segsAt(n)) if (o.bridge) expect(o.bridge).toBe(s.bridge);
  }
  expect(added).toBeGreaterThan(0);
  // Splitting roads for bridges joins and cuts nothing.
  const parts = (x: World) => {
    const seen = new Set<number>();
    let n = 0;
    for (const start of x.net.nodes.keys()) {
      if (seen.has(start)) continue;
      n++; seen.add(start);
      for (const q = [start]; q.length;) for (const o of x.net.segsAt(q.pop()!)) for (const m of [o.a, o.b]) if (!seen.has(m)) { seen.add(m); q.push(m); }
    }
    return n;
  };
  expect(parts(w)).toBe(parts(old));
}

describe('single-player New York', () => {
  it('has bridges where the water reached its roads, not strips of land', () => {
    setMap(MAPS.nyc);
    const old = new World();
    buildNYC(old);
    const counts = [old.buildings.size, old.routes.length];
    const d = JSON.parse(JSON.stringify(toSave(old, 'region', 0))) as SaveData, filled = structuredClone(d);
    const had = (d.world.terrain ?? []).length;
    const report = moveToTrueScale(d, { bridges: true }), before = moveToTrueScale(filled);
    expect(before.toBridge).toEqual([]);
    expect(report.toBridge.length).toBeGreaterThan(0);
    expect(report.groundAdded).toBeLessThan(before.groundAdded);
    // Ground only where it is shallow, or a lot's door or a ramp needs it.
    setTerrain((d.world.terrain ?? []).slice(0, had));
    const deep = (d.world.terrain ?? []).slice(had).filter((s) => s.r === 30 && waterDepth(s.x, s.y) >= 5);
    const w = new World();
    buildTrueNYC(w);
    expect([w.buildings.size, w.routes.length]).toEqual(counts);
    crossingsAreWhole(w, old);
    expect(deep.length).toBeLessThan(report.toBridge.length);
  }, 120000);


  it('with the full Manhattan comes out at the Earth\'s scale too, with nothing lost', () => {
    setMap(MAPS.nyc);
    const old = new World();
    buildNYC(old, { fullManhattan: true });
    const counts = [old.buildings.size, old.routes.length], doors = [...old.buildings.values()].filter((b) => b.access).length;
    const w = new World();
    buildTrueNYC(w, { fullManhattan: true });
    expect(currentMap().scale).toBe(1);
    expect(currentMap().half).toBe(25000);
    expect([w.buildings.size, w.routes.length]).toEqual(counts);
    expect(w.net.segs.size).toBeGreaterThanOrEqual(old.net.segs.size);
    for (const b of w.buildings.values()) expect(waterDepth(b.ox, b.oy)).toBeLessThanOrEqual(0);
    expect([...w.buildings.values()].filter((b) => b.access).length).toBe(doors);
    crossingsAreWhole(w, old);
    // Saved in a browser and loaded again, it is the same world on the same map.
    const d = JSON.parse(JSON.stringify(toSave(w, 'blank', 0))) as SaveData;
    setMap(MAPS.region);
    const again = new World();
    fromSave(d, again);
    expect(again.buildings.size).toBe(w.buildings.size);
    expect(currentMap().water).toBe('nyc-true');
  }, 300000);

  it('saved at 0.8 still loads as it was', () => {
    setMap(MAPS.nyc);
    const w = new World();
    buildNYC(w);
    const d = JSON.parse(JSON.stringify(toSave(w, 'blank', 0))) as SaveData;
    setMap(MAPS.region);
    const again = new World();
    fromSave(d, again);
    expect(currentMap().scale).toBe(MAPS.nyc.scale);
    expect(again.buildings.size).toBe(w.buildings.size);
  }, 60000);
});

describe('a new New York', () => {
  const fresh = () => { setMap(trueRecord()); const w = new World(); buildStart(w); return w; };

  it('comes out at the Earth\'s scale', () => {
    const w = fresh();
    expect(currentMap().scale).toBe(1);
    expect(currentMap().half).toBe(25000);
    expect(currentMap().water).toBe('nyc-true');
    expect(w.buildings.size).toBeGreaterThan(200);
    expect(w.net.segs.size).toBeGreaterThan(200);
    expect(hillStamps().length).toBe(0);
  }, 60000);

  it('has as much in it as the 0.8 one, with nothing in the water', () => {
    setMap(MAPS.nyc);
    const old = new World();
    buildNYC(old);
    const w = fresh();
    expect(w.buildings.size).toBe(old.buildings.size);
    expect(w.net.segs.size).toBeGreaterThanOrEqual(old.net.segs.size);
    for (const b of w.buildings.values()) expect(waterDepth(b.ox, b.oy)).toBeLessThanOrEqual(0);
    for (const s of w.net.segs.values()) {
      if (s.bridge || s.tunnel) continue;
      for (let k = 0; k <= 12; k++) { const p = w.net.pointAt(s, k / 12); expect(waterDepth(p.x, p.y)).toBeLessThanOrEqual(0); }
    }
  }, 60000);

  it('saves and loads as what it is, the same as a migrated world', () => {
    const w = fresh(), d = JSON.parse(JSON.stringify(toSave(w, 'region', 0))) as SaveData;
    expect(d.mapRecord).toEqual(trueRecord());
    setMap(MAPS.region);
    const again = new World();
    fromSave(d, again);
    expect(again.buildings.size).toBe(w.buildings.size);
    expect(currentMap().water).toBe('nyc-true');
  }, 60000);
});
