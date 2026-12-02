import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildingChunk, buildingParts, buildSigns, lotChunk } from '../src/render/buildingMesh';
import { chunkCentre, ChunkLayer } from '../src/render/chunks';
import { Constructions } from '../src/render/construction';
import type { Building } from '../src/world/buildings';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/**
 * A rooftop sign is drawn only over a building that is drawn ("I still see building signs randomly rendering on non built
 * terrain", 30 November). The buildings are drawn chunk by chunk, and not every chunk held is drawn: a phone draws those near the
 * view, new chunks go up a few a frame, a building going up is drawn by construction.ts. The signs were drawn for every building held.
 */
beforeAll(() => {
  // (the sign textures are drawn on a canvas: none in node)
  const ctx = new Proxy({}, { get: () => () => {}, set: () => true });
  (globalThis as { document?: unknown }).document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
});

/** How many signs a group draws (each two quads back to back). */
const signCount = (g: THREE.Group) => {
  let n = 0;
  g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && (m.material as THREE.Material).type === 'MeshBasicMaterial') n += m.geometry.getAttribute('position').count / 8; });
  return Math.round(n);
};

describe('rooftop signs', () => {
  const w = new World();
  buildRegion(w);
  const sign = { text: 'CORNER MART', bg: '#204080', fg: '#ffffff' };
  const all: Building[] = [...w.buildings.values()].filter((b) => b.blocks.length).map((b) => ({ ...b, sign }));

  it('are drawn for every building given none to leave out, as before', () => {
    expect(signCount(buildSigns(all))).toBe(all.length);
  });

  it("on a phone, aren't drawn over the land beyond the chunks it has built", () => {
    const lots = new ChunkLayer([{ material: new THREE.MeshBasicMaterial(), lod: true }]);
    lots.quick = true;
    const parts = buildingParts(all);
    expect(parts.size).toBeGreaterThan(3);
    // (a phone builds round the view only: here, one chunk's worth)
    const c = chunkCentre(lotChunk(all[0])), box = { x0: c.x - 100, x1: c.x + 100, y0: c.y - 100, y1: c.y + 100 };
    lots.frame(box, box, Infinity);
    lots.update(parts);
    lots.frame(box, box, Infinity);
    const near = all.filter((b) => lots.isLive(lotChunk(b)));
    expect(near.length).toBeGreaterThan(0);
    expect(near.length).toBeLessThan(all.length);
    expect(signCount(buildSigns(all, (b) => lots.isLive(lotChunk(b))))).toBe(near.length);
  });

  it('come and go with the chunks: liveVersion moves when a chunk is built or let go, not when the layer is only shifted', () => {
    const lots = new ChunkLayer([{ material: new THREE.MeshBasicMaterial(), lod: true }]);
    const v0 = lots.liveVersion;
    lots.update(buildingParts(all));
    const v1 = lots.liveVersion;
    expect(v1).toBeGreaterThan(v0);
    lots.shift(512, 0);
    expect(lots.liveVersion).toBe(v1);
    lots.update(buildingParts(all.slice(0, 1).map((b) => ({ ...b, ox: b.ox - 512 }))));
    expect(lots.liveVersion).toBeGreaterThan(v1); // (the rest let go)
  });

  it("aren't drawn over a building still going up", () => {
    const sites = new Constructions();
    const going = all.slice(0, 3);
    sites.add(going, buildingChunk, 0);
    expect(going.every((b) => sites.building.has(b.id))).toBe(true);
    expect(signCount(buildSigns(all, (b) => !sites.building.has(b.id)))).toBe(all.length - going.length);
    sites.tick(1e9); // (all finished)
    expect(signCount(buildSigns(all, (b) => !sites.building.has(b.id)))).toBe(all.length);
  });

  it('follow a building renamed in place, and one that has gone', () => {
    const b = { ...all[0] };
    const mat = (g: THREE.Group) => (g.children[0] as THREE.Mesh).material;
    const before = buildSigns([b]);
    expect(signCount(before)).toBe(1);
    b.sign = { ...sign, text: 'NEW NAME' };
    const after = buildSigns([b]);
    expect(signCount(after)).toBe(1);
    expect(mat(after)).not.toBe(mat(before)); // (the new name, not the old one kept with the building)
    expect(signCount(buildSigns([]))).toBe(0);
  });
});
