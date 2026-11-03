import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { bridgeLiveStrips, stripsToBridges } from '../server/liveBridges';
import { MAPS, setMap } from '../src/world/maps';
import { moveToTrueScale } from '../src/world/nycScale';
import { buildNYC } from '../src/world/region';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { waterSpans } from '../src/world/water';
import { World } from '../src/world/world';

const dirs: string[] = [];
const temp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bridges-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

/** A world as the server's move left the live one: strips of land under the roads. */
let moved: SaveData;
beforeAll(() => {
  setMap(MAPS.nyc);
  const w = new World();
  buildNYC(w);
  moved = JSON.parse(JSON.stringify(toSave(w, 'region', 0))) as SaveData;
  moveToTrueScale(moved);
}, 120000);
const fresh = () => structuredClone(moved);
const load = (d: SaveData) => { const w = new World(); fromSave(structuredClone(d), w); return w; };
const put = (dir: string, d: SaveData) => { const f = path.join(dir, 'shards/nyc/region.json'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ save: d, extra: 'kept' })); return f; };

describe('strips of land become bridges', () => {
  it('opens the water, and loses nothing', () => {
    const d = fresh(), before = load(d), patches = d.world.terrain!.length, r = stripsToBridges(d);
    expect(r.converted).toBeGreaterThan(0);
    expect(r.removed).toBeGreaterThan(0);
    expect(d.world.terrain!.length).toBe(patches - r.removed);
    expect(r.bridgesAfter).toBeGreaterThan(r.bridgesBefore);
    const w = load(d);
    expect(w.buildings.size).toBe(before.buildings.size);
    expect(w.routes.length).toBe(before.routes.length);
    expect([...w.buildings.values()].filter((b) => b.access).length).toBe([...before.buildings.values()].filter((b) => b.access).length);
    for (const s of w.net.segs.values()) if (!s.bridge && !s.tunnel) expect(waterSpans(w.net.cubic(s)).length).toBe(0);
  }, 120000);

  it('gives a crossing it touches one style', () => {
    const d = fresh(), before = load(d), r = stripsToBridges(d), w = load(d);
    expect(r.converted).toBeGreaterThan(0);
    for (const s of w.net.segs.values()) {
      if (!s.bridge || before.net.segs.get(s.id)?.bridge) continue;
      for (const n of [s.a, s.b]) for (const o of w.net.segsAt(n)) if (o.bridge) expect(o.bridge).toBe(s.bridge);
    }
  }, 120000);

  it('leaves a run with zoning on it, and says so', () => {
    const d = fresh(), done = stripsToBridges(fresh());
    for (const s of d.net.segs) if (!s.bridge) s.zones = { l: 'res-low' };
    const r = stripsToBridges(d);
    expect(r.converted).toBe(0);
    expect(r.skipped).toBe(r.runs.length);
    expect(r.runs.some((x) => x.why === 'zoning on it')).toBe(true);
    expect(d.net.segs.filter((s) => s.bridge).length).toBe(r.bridgesBefore);
    expect(done.converted).toBeGreaterThan(0);
  }, 120000);

  it('never touches ground a player filled in', () => {
    const d = fresh(), mine = { x: 1234.5, y: -987.25, r: 30, fill: true };
    d.world.terrain!.unshift(mine);
    stripsToBridges(d);
    expect(d.world.terrain).toContainEqual(mine);
  }, 120000);
});

describe('the step on starting', () => {
  it('backs the world up, keeps the rest of the file, and runs once', () => {
    const dir = temp(), f = put(dir, fresh()), text = fs.readFileSync(f, 'utf8');
    bridgeLiveStrips(dir, 'shards/nyc/region.json');
    const marker = JSON.parse(fs.readFileSync(path.join(dir, 'shards/nyc/bridges-done.json'), 'utf8'));
    expect(marker.state).toBe('done');
    expect(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'shards/nyc/pre-bridges.json.gz'))).toString()).toBe(text);
    const after = fs.readFileSync(f, 'utf8');
    expect(after).not.toBe(text);
    expect(JSON.parse(after).extra).toBe('kept');
    expect(fs.existsSync(f + '.tmp')).toBe(false);
    // Again: nothing, even with its strips back.
    fs.writeFileSync(f, text);
    bridgeLiveStrips(dir, 'shards/nyc/region.json');
    expect(fs.readFileSync(f, 'utf8')).toBe(text);
  }, 120000);

  it('fails with the world as it was, and the server can start', () => {
    const dir = temp(), f = path.join(dir, 'shards/nyc/region.json');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '{ not a world');
    expect(() => bridgeLiveStrips(dir, 'shards/nyc/region.json')).not.toThrow();
    expect(fs.readFileSync(f, 'utf8')).toBe('{ not a world');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'shards/nyc/bridges-done.json'), 'utf8')).state).toBe('failed');
    expect(fs.existsSync(path.join(dir, 'shards/nyc/pre-bridges.json.gz'))).toBe(false);
  });

  it('leaves a world not at the Earth\'s scale alone', () => {
    setMap(MAPS.nyc);
    const w = new World();
    buildNYC(w);
    const dir = temp(), f = put(dir, JSON.parse(JSON.stringify(toSave(w, 'region', 0))) as SaveData), text = fs.readFileSync(f, 'utf8');
    bridgeLiveStrips(dir, 'shards/nyc/region.json');
    expect(fs.readFileSync(f, 'utf8')).toBe(text);
  }, 120000);

  it('does nothing without a world', () => {
    const dir = temp();
    expect(() => bridgeLiveStrips(dir, 'shards/nyc/region.json')).not.toThrow();
    expect(fs.existsSync(path.join(dir, 'shards/nyc/bridges-done.json'))).toBe(false);
  });
});
