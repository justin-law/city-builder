import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ChunkLayer } from '../src/render/chunks';
import { UrbanGround, URBAN_CELL } from '../src/render/urban';
import { isCityBlock, isCityInfill, type Building } from '../src/world/buildings';
import { buildRegion } from '../src/world/region';
import { waterDepth } from '../src/world/water';
import { World } from '../src/world/world';

/** The paving worked out from scratch, as it was before it was kept up to date edit by edit. */
function pavedFromScratch(buildings: Iterable<Building>): Set<number> {
  const key = (i: number, j: number) => (i + 4096) * 8192 + (j + 4096);
  const r = Math.ceil(66 / URBAN_CELL), count = new Map<number, number>(), big = new Map<number, number>(), list = [...buildings];
  for (const b of list) {
    const small = isCityInfill(b.kind);
    if (!isCityBlock(b.kind) && !small) continue;
    const ci = Math.floor((b.ox + b.vx * b.d / 2) / URBAN_CELL), cj = Math.floor((b.oy + b.vy * b.d / 2) / URBAN_CELL);
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      if (di * di + dj * dj > r * r) continue;
      const k = key(ci + di, cj + dj);
      count.set(k, (count.get(k) ?? 0) + (small ? 0.5 : 1));
      if (!small) big.set(k, (big.get(k) ?? 0) + 1);
    }
  }
  const out = new Set<number>();
  for (const [k, n] of count) {
    if (n < 3 || !big.has(k)) continue;
    const i = Math.floor(k / 8192) - 4096, j = (k % 8192) - 4096;
    if (waterDepth((i + 0.5) * URBAN_CELL, (j + 0.5) * URBAN_CELL) > -4) continue;
    out.add(k);
  }
  for (const b of list) {
    if (b.kind !== 'house') continue;
    const x0 = Math.min(b.ox, b.ox + b.vx * b.d) - b.w / 2, x1 = Math.max(b.ox, b.ox + b.vx * b.d) + b.w / 2;
    const y0 = Math.min(b.oy, b.oy + b.vy * b.d) - b.w / 2, y1 = Math.max(b.oy, b.oy + b.vy * b.d) + b.w / 2;
    for (let j = Math.floor(y0 / URBAN_CELL); j <= Math.floor(y1 / URBAN_CELL); j++) for (let i = Math.floor(x0 / URBAN_CELL); i <= Math.floor(x1 / URBAN_CELL); i++) out.delete(key(i, j));
  }
  return out;
}
const same = (a: Set<number>, b: Set<number>) => a.size === b.size && [...a].every((k) => b.has(k));

describe('scenery kept up to date edit by edit', () => {
  it('the paving, kept up to date, is what working it out afresh gives', () => {
    const w = new World();
    buildRegion(w);
    const g = new UrbanGround();
    expect(same(g.update(w.buildings.values()), pavedFromScratch(w.buildings.values()))).toBe(true);
    expect(g.cells.size).toBeGreaterThan(100);
    // Nothing changed: nothing to do, and the same cells.
    const v = g.version;
    g.update(w.buildings.values());
    expect(g.version).toBe(v);
    // Downtown loses a third of its buildings, then gets them back.
    const gone = [...w.buildings.values()].filter((b, k) => k % 3 === 0);
    for (const b of gone) w.buildings.delete(b.id);
    expect(same(g.update(w.buildings.values()), pavedFromScratch(w.buildings.values()))).toBe(true);
    expect(g.version).toBeGreaterThan(v);
    for (const b of gone) w.buildings.set(b.id, b);
    expect(same(g.update(w.buildings.values()), pavedFromScratch(w.buildings.values()))).toBe(true);
    // A building redeveloped in place (same id, another kind) is stamped afresh.
    const tower = [...w.buildings.values()].find((b) => isCityBlock(b.kind))!;
    w.buildings.set(tower.id, { ...tower, kind: 'house' });
    expect(same(g.update(w.buildings.values()), pavedFromScratch(w.buildings.values()))).toBe(true);
  });

  it('the paving a little at a time (as buildings stream in online) comes out the same as all at once', () => {
    const w = new World();
    buildRegion(w);
    const g = new UrbanGround();
    let calls = 0;
    do { g.update(w.buildings.values(), 0); calls++; } while (!g.done && calls < 10_000);
    expect(calls).toBeGreaterThan(3);
    expect(same(g.cells, pavedFromScratch(w.buildings.values()))).toBe(true);
    // ...and buildings leaving partway through one of those runs still go.
    const gone = [...w.buildings.values()].filter((b, k) => k % 4 === 0);
    for (const b of gone) w.buildings.delete(b.id);
    for (const b of gone.slice(0, 50)) w.buildings.set(b.id + 1e6, { ...b, id: b.id + 1e6, ox: b.ox + 3 });
    calls = 0;
    do { g.update(w.buildings.values(), 0); calls++; } while (!g.done && calls < 10_000);
    expect(same(g.cells, pavedFromScratch(w.buildings.values()))).toBe(true);
  });

  it("a shadow twin's bounds hold the shadow, wherever the sun is", () => {
    const shadows = new THREE.Group();
    const layer = new ChunkLayer([{ material: new THREE.MeshBasicMaterial(), shadow: { group: shadows, make: (m) => new THREE.Mesh(m.geometry) } }]);
    // A 200 m tower in the middle of a chunk.
    const tower = new THREE.BoxGeometry(20, 200, 20).translate(250, 100, -250);
    layer.update(new Map([[0, { sig: 1, build: () => [tower] }]]));
    const twin = shadows.children[0] as THREE.Mesh;
    for (const deg of [16, 36, 70]) for (const az of [0, 1, 2, 3, 4, 5]) {
      const e = THREE.MathUtils.degToRad(deg), light = new THREE.Vector3(-Math.cos(az) * Math.cos(e), -Math.sin(e), -Math.sin(az) * Math.cos(e));
      layer.sun(light);
      // Where the top corners' shadows fall, on the ground.
      for (const [x, z] of [[240, -240], [260, -260], [240, -260], [260, -240]]) {
        const k = 200 / -light.y, p = new THREE.Vector3(x + light.x * k, 0.3, z + light.z * k);
        expect(twin.geometry.boundingSphere!.containsPoint(p)).toBe(true);
      }
    }
    // A low sun throws a long shadow, but the bounds no longer reach 400 m round every chunk whatever is in it.
    layer.sun(new THREE.Vector3(0, -1, 0));
    expect(twin.geometry.boundingSphere!.radius).toBeLessThan(200);
  });
});

describe('trees keep off the roads, kept up to date road by road', () => {
  it('after roads come and go, the cells marked are those a fresh start marks', async () => {
    const { Trees } = await import('../src/render/trees');
    const { straight } = await import('../src/net/geometry');
    const w = new World();
    buildRegion(w);
    const kept = new Trees();
    const marked = (t: InstanceType<typeof Trees>) => {
      const m = (t as unknown as { roadMask: { at(c: number): boolean } }).roadMask, out: number[] = [];
      // (every cell of a strip across the new road and along the old ones near it)
      const N = Math.ceil((5000 * 2) / 7);
      for (let j = Math.floor((-200 + 5000) / 7); j < Math.floor((400 + 5000) / 7); j++) for (let i = Math.floor((1800 + 5000) / 7); i < Math.floor((2600 + 5000) / 7); i++) if (m.at(j * N + i)) out.push(j * N + i);
      return out;
    };
    kept.update(w.net, w.buildings, 'a');
    w.addRoad(straight({ x: 2000, y: 100 }, { x: 2400, y: 100 }), 'avenue', 0);
    kept.update(w.net, w.buildings, 'b');
    const fresh = new Trees();
    fresh.update(w.net, w.buildings, 'b');
    expect(marked(kept).length).toBeGreaterThan(50);
    expect(marked(kept)).toEqual(marked(fresh));
    // Knocked down again: its cells are free once more.
    const seg = [...w.net.segs.values()].find((s) => s.type === 'avenue' && Math.abs(w.net.nodes.get(s.a)!.y - 100) < 1)!;
    w.net.removeSeg(seg.id);
    kept.update(w.net, w.buildings, 'c');
    const again = new Trees();
    again.update(w.net, w.buildings, 'c');
    expect(marked(kept)).toEqual(marked(again));
  });
});
